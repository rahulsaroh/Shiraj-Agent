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

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

const SILENCE_HALLUCINATION = /^(?:you|thank you\.?|thanks for watching\.?|bye\.?|okay\.?)$/i;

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
  const dataBytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff), 44 + i * 2);
  }
  return buffer.toString('base64');
}

type AsrPipeline = (
  audio: Float32Array,
  options?: { language?: string; task?: string }
) => Promise<{ text?: string } | Array<{ text?: string }>>;

export class LocalWhisperService {
  private model: string = DEFAULT_VOICE_SETTINGS.whisperModel;
  private state: VoiceWhisperStatus['state'] = 'unloaded';
  private lastError: string | undefined;
  private transcriber: AsrPipeline | null = null;
  private loadingPromise: Promise<AsrPipeline> | null = null;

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
          : undefined;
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

  async warmup(model?: string): Promise<VoiceWhisperStatus> {
    if (model) {
      this.setModel(model);
    }
    await this.ensureLoaded();
    return this.getStatus();
  }

  async transcribe(request: VoiceTranscribeRequest, settings?: VoiceSettings): Promise<VoiceTranscribeResult> {
    if (!request.audio || request.audio.length === 0) {
      return { text: '', durationMs: 0, model: this.model };
    }

    const startedAt = Date.now();
    const rawSamples = new Float32Array(request.audio);
    const rms = computeRms(rawSamples);
    if (rms < 0.004) {
      return { text: '', durationMs: 0, model: this.model };
    }
    const pcm = normalizePcm(rawSamples);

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

    const asr = await this.ensureLoaded();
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
    const options = isEnglishOnly
      ? undefined
      : mappedLang
        ? { language: mappedLang, task: 'transcribe' }
        : { task: 'transcribe' };
    const output = await asr(pcm, options);

    const rawText = Array.isArray(output) ? (output[0]?.text ?? '') : (output?.text ?? '');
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
