/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { resampleLinear } from '@/renderer/services/speech/pcmRecorder';

export type WebAudioVadOptions = {
  onSpeechStart: () => void;
  /** Optional callback receiving resampled 16kHz mono PCM chunks while speech is active. */
  onAudioChunk?: (chunk16k: Float32Array) => void;
  onSpeechEnd: (audio16k: Float32Array, meta?: { reason: 'silence' | 'max-duration' }) => void;
  onVADMisfire?: () => void;
  shouldIgnoreAudio?: () => boolean;
  /** Minimum microphone RMS for interrupting the current playback, if allowed. */
  interruptionThreshold?: () => number | undefined;
  onInterruptPlayback?: () => void;
  /** RMS amplitude threshold to trigger speech (default 0.015). */
  speechThreshold?: number;
  /** Silence duration in ms before finalizing the utterance (default 1100). */
  silenceTimeoutMs?: number | (() => number);
  /** Minimum utterance duration in ms to avoid noise blips (default 350). */
  minSpeechMs?: number;
  /** Maximum utterance duration in ms before forcing finalize under constant noise (default 15000). */
  maxSpeechMs?: number;
};

const TARGET_SAMPLE_RATE = 16000;
const BUFFER_SIZE = 2048;
const PRE_ROLL_FRAMES = 5;
const INTERRUPTION_MS = 160;

let liveMicLevel = 0;

/** Read the latest smoothed microphone amplitude (0..1) for real-time HUD visualizers. */
export function getLiveMicAudioLevel(): number {
  return liveMicLevel;
}

/**
 * Anti-aliased box-averaged downsampler to 16kHz mono.
 * Prevents high-frequency aliasing when downsampling from 44.1kHz/48kHz.
 */
function downsampleTo16k(samples: Float32Array, fromRate: number): Float32Array {
  if (fromRate <= TARGET_SAMPLE_RATE) {
    return resampleLinear(samples, fromRate, TARGET_SAMPLE_RATE);
  }
  const ratio = fromRate / TARGET_SAMPLE_RATE;
  const outLength = Math.floor(samples.length / ratio);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += samples[j];
      count += 1;
    }
    out[i] = count > 0 ? sum / count : 0;
  }
  return out;
}

function computeRms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sum += v * v;
  }
  return Math.sqrt(sum / Math.max(1, samples.length));
}

function concatFloat32(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) {
    total += c.length;
  }
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * Pure Web Audio API Voice Activity Detector (zero WASM/ONNX dependencies).
 * Captures microphone audio, detects speech start/end via RMS energy + hangover,
 * and emits 16kHz mono Float32Array segments ready for Whisper STT.
 */
export class WebAudioVad {
  private readonly options: Required<Omit<WebAudioVadOptions, 'interruptionThreshold'>> &
    Pick<WebAudioVadOptions, 'interruptionThreshold'>;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private isSpeaking = false;
  private speechFrames = 0;
  private lastSpeechAt = 0;
  private speechStartedAt = 0;
  private preRoll: Float32Array[] = [];
  private speechChunks: Float32Array[] = [];
  private lastVoicedChunkCount = 0;
  private interruptionFrames: Float32Array[] = [];
  private awaitingSpeechAfterInterrupt = false;
  private echoCancellationEnabled = false;
  private destroyed = false;

  constructor(options: WebAudioVadOptions) {
    this.options = {
      onSpeechStart: options.onSpeechStart,
      onAudioChunk: options.onAudioChunk ?? (() => {}),
      onSpeechEnd: options.onSpeechEnd,
      onVADMisfire: options.onVADMisfire ?? (() => {}),
      shouldIgnoreAudio: options.shouldIgnoreAudio ?? (() => false),
      interruptionThreshold: options.interruptionThreshold,
      onInterruptPlayback: options.onInterruptPlayback ?? (() => {}),
      speechThreshold: options.speechThreshold ?? 0.012,
      silenceTimeoutMs: options.silenceTimeoutMs ?? 1100,
      minSpeechMs: options.minSpeechMs ?? 350,
      maxSpeechMs: options.maxSpeechMs ?? 120_000,
    };
  }

  async start(): Promise<void> {
    if (this.destroyed || this.stream) {
      return;
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
    });

    if (this.destroyed) {
      this.stopStream();
      return;
    }
    const echoCancellation: unknown = this.stream.getAudioTracks()[0]?.getSettings().echoCancellation;
    this.echoCancellationEnabled = echoCancellation === true || echoCancellation === 'all';

    const ctx = new AudioContext();
    this.audioCtx = ctx;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (this.destroyed) {
      return;
    }

    const source = ctx.createMediaStreamSource(this.stream);
    this.source = source;
    const processor = ctx.createScriptProcessor(BUFFER_SIZE, 1, 1);
    this.processor = processor;

    processor.onaudioprocess = (event: AudioProcessingEvent) => {
      if (this.destroyed) {
        return;
      }
      const input = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      this.processFrame(copy, ctx.sampleRate);
    };

    source.connect(processor);
    processor.connect(ctx.destination);
  }

  private processFrame(frame: Float32Array, sampleRate: number): void {
    const rms = computeRms(frame);
    const normalized = Math.min(1, rms * 14);
    liveMicLevel = liveMicLevel * 0.65 + normalized * 0.35;
    const now = performance.now();

    if (this.options.shouldIgnoreAudio()) {
      this.processPlaybackFrame(frame, sampleRate, rms);
      return;
    }

    if (this.awaitingSpeechAfterInterrupt) {
      this.awaitingSpeechAfterInterrupt = false;
      const onset = this.interruptionFrames;
      this.interruptionFrames = [];
      if (rms >= this.options.speechThreshold) {
        this.beginSpeech([...onset, frame], now, sampleRate);
        return;
      }
    }
    this.interruptionFrames.length = 0;

    if (!this.isSpeaking) {
      this.preRoll.push(frame);
      if (this.preRoll.length > PRE_ROLL_FRAMES) {
        this.preRoll.shift();
      }

      if (rms >= this.options.speechThreshold) {
        this.speechFrames += 1;
        if (this.speechFrames >= 2) {
          this.beginSpeech(this.preRoll, now, sampleRate);
          this.preRoll = [];
        }
      } else {
        this.speechFrames = 0;
      }
      return;
    }

    this.speechChunks.push(frame);
    this.options.onAudioChunk(downsampleTo16k(frame, sampleRate));
    const utteranceDurationMs = now - this.speechStartedAt;
    if (rms >= this.options.speechThreshold) {
      this.lastSpeechAt = now;
      this.lastVoicedChunkCount = this.speechChunks.length;
      if (utteranceDurationMs < this.options.maxSpeechMs) {
        return;
      }
    }

    const { silenceTimeoutMs } = this.options;
    const endOfTurnPause = typeof silenceTimeoutMs === 'function' ? silenceTimeoutMs() : silenceTimeoutMs;
    if (now - this.lastSpeechAt >= endOfTurnPause || utteranceDurationMs >= this.options.maxSpeechMs) {
      const durationMs = utteranceDurationMs;
      const chunks = this.speechChunks.slice(0, this.lastVoicedChunkCount + 1);
      this.isSpeaking = false;
      this.speechFrames = 0;
      this.speechChunks = [];

      if (durationMs < this.options.minSpeechMs) {
        this.options.onVADMisfire();
        return;
      }

      const raw = concatFloat32(chunks);
      const resampled = downsampleTo16k(raw, sampleRate);
      const reachedMaxDuration =
        utteranceDurationMs >= this.options.maxSpeechMs && now - this.lastSpeechAt < endOfTurnPause;
      this.options.onSpeechEnd(resampled, { reason: reachedMaxDuration ? 'max-duration' : 'silence' });
    }
  }

  private processPlaybackFrame(frame: Float32Array, sampleRate: number, rms: number): void {
    const threshold = this.echoCancellationEnabled ? this.options.interruptionThreshold?.() : undefined;
    if (this.awaitingSpeechAfterInterrupt && threshold === undefined) {
      // Ignore the speaker's trailing echo while retaining the detected onset.
      return;
    }
    this.awaitingSpeechAfterInterrupt = false;
    const wasSpeaking = this.isSpeaking;
    this.isSpeaking = false;
    this.speechFrames = 0;
    this.preRoll.length = 0;
    this.speechChunks.length = 0;
    if (wasSpeaking) {
      this.options.onVADMisfire();
    }
    if (threshold === undefined || rms < threshold) {
      this.interruptionFrames.length = 0;
      return;
    }
    this.interruptionFrames.push(frame);
    if ((this.interruptionFrames.length * frame.length * 1000) / sampleRate >= INTERRUPTION_MS) {
      this.awaitingSpeechAfterInterrupt = true;
      this.options.onInterruptPlayback();
    }
  }

  private beginSpeech(chunks: Float32Array[], now: number, sampleRate: number): void {
    this.isSpeaking = true;
    this.speechStartedAt = now;
    this.lastSpeechAt = now;
    this.speechChunks = chunks;
    this.lastVoicedChunkCount = chunks.length;
    this.options.onSpeechStart();
    for (const chunk of chunks) {
      this.options.onAudioChunk(downsampleTo16k(chunk, sampleRate));
    }
  }

  private stopStream(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
  }

  pause(): void {
    this.destroy();
  }

  destroy(): void {
    this.destroyed = true;
    liveMicLevel = 0;
    this.isSpeaking = false;
    this.speechChunks = [];
    this.preRoll = [];
    this.interruptionFrames = [];

    if (this.processor) {
      this.processor.onaudioprocess = null;
      this.processor.disconnect();
      this.processor = null;
    }
    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    if (this.audioCtx && this.audioCtx.state !== 'closed') {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
    this.stopStream();
  }
}
