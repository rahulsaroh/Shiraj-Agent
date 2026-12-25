/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'path';
import type {
  VoiceSettings,
  VoiceTranscribeRequest,
  VoiceTranscribeResult,
  VoiceWhisperStatus,
} from '@/common/voice/types';
import { DEFAULT_VOICE_SETTINGS } from '@/common/voice/types';
import { ensureDirectory, getDataPath } from '@process/utils';
import { encodePcm16WavBuffer, SidecarSttService } from './SidecarSttService';
import { WhisperWorkerClient } from './WhisperWorkerClient';

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

const SILENCE_HALLUCINATION = /^(?:you|thank you\.?|thanks for watching\.?|bye\.?|okay\.?)$/i;
const SIDECAR_BACKOFF_MS = 5 * 60_000;
const SIDECAR_PROBE_TIMEOUT_MS = 500;

function normalizePcm(samples: Float32Array): Float32Array {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) {
      peak = abs;
    }
  }
  if (peak < 0.005 || peak >= 0.85) {
    return samples;
  }
  const gain = 0.9 / peak;
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = samples[i] * gain;
  }
  return out;
}

function encodePcm16WavBase64(samples: Float32Array, sampleRate = 16000): string {
  return encodePcm16WavBuffer(samples, sampleRate).toString('base64');
}

type AsrPipeline = (
  audio: Float32Array,
  options?: { language?: string; task?: string; chunk_length_s?: number; stride_length_s?: number }
) => Promise<{ text?: string } | Array<{ text?: string }>>;

/**
 * Normalize IPC audio payloads (binary Float32Array/ArrayBuffer or legacy number[])
 * into a Float32Array for STT processing.
 */
export function normalizeAudioSamples(audio: Float32Array | ArrayBuffer | number[]): Float32Array {
  if (audio instanceof Float32Array) {
    return audio;
  }
  if (audio instanceof ArrayBuffer) {
    const alignedLength = audio.byteLength - (audio.byteLength % Float32Array.BYTES_PER_ELEMENT);
    return new Float32Array(audio, 0, alignedLength / Float32Array.BYTES_PER_ELEMENT);
  }
  return new Float32Array(audio);
}

export class LocalWhisperService {
  private model: string = DEFAULT_VOICE_SETTINGS.whisperModel;
  private state: VoiceWhisperStatus['state'] = 'unloaded';
  private lastError: string | undefined;
  private transcriber: AsrPipeline | null = null;
  private loadingPromise: Promise<AsrPipeline> | null = null;
  private readonly sidecar: SidecarSttService;
  private readonly worker: WhisperWorkerClient;
  private sidecarUnreachableUntil = 0;
  private sidecarReachable: boolean | null = null;
  private sidecarProbeEndpoint: string | null = null;
  private sidecarProbeInFlight: Promise<boolean> | null = null;

  constructor(sidecar?: SidecarSttService, worker?: WhisperWorkerClient) {
    this.sidecar = sidecar ?? new SidecarSttService();
    this.worker = worker ?? new WhisperWorkerClient();
  }

  getStatus(): VoiceWhisperStatus {
    return {
      state: this.state,
      model: this.model,
      ...(this.lastError ? { error: this.lastError } : {}),
    };
  }

  setModel(model: string): void {
    const trimmed = model.trim();
    if (!trimmed || trimmed === this.model) {
      return;
    }
    this.model = trimmed;
    this.transcriber = null;
    this.loadingPromise = null;
    this.state = 'unloaded';
    this.lastError = undefined;
  }

  private async ensureLoaded(): Promise<AsrPipeline> {
    if (this.transcriber) {
      return this.transcriber;
    }
    if (this.loadingPromise) {
      return this.loadingPromise;
    }

    this.state = 'loading';
    this.lastError = undefined;

    this.loadingPromise = (async () => {
      try {
        const transformers = await import('@huggingface/transformers');
        const cacheDir = path.join(getDataPath(), 'voice-models');
        ensureDirectory(cacheDir);
        transformers.env.cacheDir = cacheDir;

        const useQuantizedLarge = this.model.includes('large-v3-turbo') || this.model.includes('medium');
        const pipelineOptions = useQuantizedLarge
          ? ({ dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } } as const)
          : ({ dtype: 'q8' } as const);
        const loaded = (await transformers.pipeline(
          'automatic-speech-recognition',
          this.model,
          pipelineOptions
        )) as unknown as AsrPipeline;

        this.transcriber = loaded;
        this.state = 'ready';
        return loaded;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.state = 'error';
        this.lastError = message;
        this.loadingPromise = null;
        throw error;
      }
    })();

    return this.loadingPromise;
  }

  /**
   * Kick off a non-blocking TCP reachability probe for the Handy HTTP sidecar
   * so first dictation never stalls waiting for a 500ms timeout.
   */
  probeSidecarInBackground(endpoint?: string): void {
    const target = endpoint?.trim() || DEFAULT_VOICE_SETTINGS.sidecarEndpoint || '';
    if (this.sidecarProbeEndpoint !== target) {
      this.sidecarProbeEndpoint = target;
      this.sidecarReachable = null;
      this.sidecarUnreachableUntil = 0;
    }
    if (this.sidecarProbeInFlight) {
      return;
    }
    if (this.sidecarReachable === false && Date.now() < this.sidecarUnreachableUntil) {
      return;
    }

    this.sidecarProbeInFlight = this.sidecar
      .probeReachable(target, SIDECAR_PROBE_TIMEOUT_MS)
      .then((reachable) => {
        if (this.sidecarProbeEndpoint !== target) {
          return reachable;
        }
        this.sidecarReachable = reachable;
        if (reachable) {
          this.sidecarUnreachableUntil = 0;
        } else {
          this.sidecarUnreachableUntil = Date.now() + SIDECAR_BACKOFF_MS;
        }
        return reachable;
      })
      .catch(() => {
        if (this.sidecarProbeEndpoint === target) {
          this.sidecarReachable = false;
          this.sidecarUnreachableUntil = Date.now() + SIDECAR_BACKOFF_MS;
        }
        return false;
      })
      .finally(() => {
        this.sidecarProbeInFlight = null;
      });
  }

  async warmup(model?: string, settings?: VoiceSettings): Promise<VoiceWhisperStatus> {
    if (settings?.sttEngine === 'handy') {
      this.probeSidecarInBackground(settings.sidecarEndpoint);
    }
    if (model) {
      this.setModel(model);
    }
    if (this.transcriber) {
      this.state = 'ready';
      return this.getStatus();
    }
    this.state = 'loading';
    this.lastError = undefined;
    try {
      const cacheDir = path.join(getDataPath(), 'voice-models');
      ensureDirectory(cacheDir);
      await this.worker.warmup(this.model, cacheDir);
      this.state = 'ready';
      return this.getStatus();
    } catch (error) {
      this.state = 'error';
      this.lastError = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  async transcribe(request: VoiceTranscribeRequest, settings?: VoiceSettings): Promise<VoiceTranscribeResult> {
    if (!request.audio) {
      return { text: '', durationMs: 0, model: this.model };
    }

    const startedAt = Date.now();
    const rawSamples = normalizeAudioSamples(request.audio);
    if (rawSamples.length === 0) {
      return { text: '', durationMs: 0, model: this.model };
    }
    const rms = computeRms(rawSamples);
    if (rms < 0.004) {
      return { text: '', durationMs: 0, model: this.model };
    }
    const pcm = normalizePcm(rawSamples);

    if (settings?.sttEngine === 'sidecar') {
      return this.sidecar.transcribe(pcm, request, settings);
    }

    if (settings?.sttEngine === 'handy') {
      const targetEndpoint = settings.sidecarEndpoint?.trim() || DEFAULT_VOICE_SETTINGS.sidecarEndpoint || '';
      if (this.sidecarProbeEndpoint !== targetEndpoint) {
        this.sidecarProbeEndpoint = targetEndpoint;
        this.sidecarReachable = null;
        this.sidecarUnreachableUntil = 0;
      }

      if (this.sidecarReachable === true) {
        try {
          const result = await this.sidecar.transcribe(pcm, request, settings);
          this.sidecarUnreachableUntil = 0;
          return result;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const isFallbackableSidecarError =
            /unreachable/i.test(message) || /HTTP (?:400|404|405|426)\b/i.test(message);
          if (!isFallbackableSidecarError) {
            throw error;
          }
          // Desktop Handy does not expose an HTTP server on 127.0.0.1:8178, and a
          // WebSocket-only streaming sidecar on 8178 rejects HTTP POST /inference
          // (400/404/405/426). Back off and transcribe locally so voice never stalls.
          this.sidecarReachable = false;
          this.sidecarUnreachableUntil = Date.now() + SIDECAR_BACKOFF_MS;
          console.warn(
            `[LocalWhisperService] Handy HTTP sidecar unavailable, falling back to local Whisper: ${message}`
          );
        }
      } else if (this.sidecarReachable === null || Date.now() >= this.sidecarUnreachableUntil) {
        // Never block first dictation on a 500ms dead loopback probe — refresh in background
        // and immediately proceed with local Whisper on this utterance.
        this.probeSidecarInBackground(settings.sidecarEndpoint);
      }
    }

    if (settings?.sttEngine === 'gemini') {
      const apiKey = settings.geminiApiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
      if (!apiKey) {
        throw new Error('Gemini API key is required for Google Gemini Audio mode.');
      }
      const { GoogleGenAI } = await import('@google/genai');
      const ai = new GoogleGenAI({ apiKey });
      const wavBase64 = encodePcm16WavBase64(pcm, request.sampleRate || 16000);
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: 'Transcribe the spoken audio accurately. The speaker may speak English, Hindi, or Hinglish (mixed Hindi and English). Output ONLY the exact transcript text with natural punctuation, nothing else. If there is no speech, output an empty string.',
              },
              {
                inlineData: {
                  mimeType: 'audio/wav',
                  data: wavBase64,
                },
              },
            ],
          },
        ],
      });
      const text = (response.text ?? '').trim();
      return {
        text,
        durationMs: Date.now() - startedAt,
        model: 'gemini-2.5-flash',
      };
    }

    const isEnglishOnly = this.model.endsWith('.en');
    const rawLang = request.language?.trim().toLowerCase();
    const mappedLang =
      rawLang === 'hi' || rawLang === 'hindi' || rawLang === 'hinglish'
        ? 'hindi'
        : rawLang === 'en' || rawLang === 'english'
          ? 'english'
          : rawLang && rawLang !== 'auto'
            ? rawLang
            : undefined;
    const chunkOptions = { chunk_length_s: 30, stride_length_s: 5 };
    const options = isEnglishOnly
      ? chunkOptions
      : mappedLang
        ? { ...chunkOptions, language: mappedLang, task: 'transcribe' }
        : { ...chunkOptions, task: 'transcribe' };

    let rawText: string;
    if (this.transcriber) {
      const output = await this.transcriber(pcm, options);
      rawText = Array.isArray(output) ? (output[0]?.text ?? '') : (output?.text ?? '');
    } else {
      const cacheDir = path.join(getDataPath(), 'voice-models');
      ensureDirectory(cacheDir);
      this.state = 'ready';
      rawText = await this.worker.transcribe(this.model, cacheDir, pcm, options);
    }
    const cleaned = rawText.replace(/\[BLANK_AUDIO\]/gi, '').trim();
    const sampleRate = request.sampleRate || 16000;
    const text =
      rms < 0.015 && rawSamples.length < sampleRate * 1.8 && SILENCE_HALLUCINATION.test(cleaned) ? '' : cleaned;

    return {
      text,
      durationMs: Date.now() - startedAt,
      model: this.model,
    };
  }
}
