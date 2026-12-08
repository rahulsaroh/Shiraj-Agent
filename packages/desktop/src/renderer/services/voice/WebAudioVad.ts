/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { resampleLinear } from '@/renderer/services/speech/pcmRecorder';

export type WebAudioVadOptions = {
  onSpeechStart: () => void;
  onSpeechEnd: (audio16k: Float32Array) => void;
  onVADMisfire?: () => void;
  /** RMS amplitude threshold to trigger speech (default 0.015). */
  speechThreshold?: number;
  /** Silence duration in ms before finalizing utterance (default 900). */
  silenceTimeoutMs?: number;
  /** Minimum utterance duration in ms to avoid noise blips (default 350). */
  minSpeechMs?: number;
};

const TARGET_SAMPLE_RATE = 16000;
const BUFFER_SIZE = 4096;
const PRE_ROLL_FRAMES = 5;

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
  private readonly options: Required<WebAudioVadOptions>;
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
  private destroyed = false;

  constructor(options: WebAudioVadOptions) {
    this.options = {
      onSpeechStart: options.onSpeechStart,
      onSpeechEnd: options.onSpeechEnd,
      onVADMisfire: options.onVADMisfire ?? (() => {}),
      speechThreshold: options.speechThreshold ?? 0.012,
      silenceTimeoutMs: options.silenceTimeoutMs ?? 1100,
      minSpeechMs: options.minSpeechMs ?? 350,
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
        autoGainControl: true,
      },
    });

    if (this.destroyed) {
      this.stopStream();
      return;
    }

    const ctx = new AudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.audioCtx = ctx;

    const source = ctx.createMediaStreamSource(this.stream);
    const processor = ctx.createScriptProcessor(BUFFER_SIZE, 1, 1);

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
    this.source = source;
    this.processor = processor;
  }

  private processFrame(frame: Float32Array, sampleRate: number): void {
    const rms = computeRms(frame);
    const now = performance.now();

    if (!this.isSpeaking) {
      this.preRoll.push(frame);
      if (this.preRoll.length > PRE_ROLL_FRAMES) {
        this.preRoll.shift();
      }

      if (rms >= this.options.speechThreshold) {
        this.speechFrames += 1;
        if (this.speechFrames >= 2) {
          this.isSpeaking = true;
          this.speechStartedAt = now;
          this.lastSpeechAt = now;
          this.speechChunks = [...this.preRoll];
          this.preRoll = [];
          this.options.onSpeechStart();
        }
      } else {
        this.speechFrames = 0;
      }
      return;
    }

    this.speechChunks.push(frame);
    if (rms >= this.options.speechThreshold) {
      this.lastSpeechAt = now;
      return;
    }

    if (now - this.lastSpeechAt >= this.options.silenceTimeoutMs) {
      const durationMs = now - this.speechStartedAt;
      const chunks = this.speechChunks;
      this.isSpeaking = false;
      this.speechFrames = 0;
      this.speechChunks = [];

      if (durationMs < this.options.minSpeechMs) {
        this.options.onVADMisfire();
        return;
      }

      const raw = concatFloat32(chunks);
      const resampled = downsampleTo16k(raw, sampleRate);
      this.options.onSpeechEnd(resampled);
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
    this.isSpeaking = false;
    this.speechChunks = [];
    this.preRoll = [];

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
