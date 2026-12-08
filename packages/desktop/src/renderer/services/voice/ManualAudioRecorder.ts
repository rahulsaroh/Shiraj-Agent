/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { resampleLinear } from '@/renderer/services/speech/pcmRecorder';

const TARGET_SAMPLE_RATE = 16000;
const BUFFER_SIZE = 4096;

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

function concatFloat32(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.length;
  }
  const out = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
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

export type ManualAudioRecorderOptions = {
  onLevel?: (level: number) => void;
};

/**
 * Push-to-talk / toggle microphone recorder that captures 16kHz mono PCM
 * immediately on start and returns the full audio buffer on stop.
 */
export class ManualAudioRecorder {
  private readonly onLevel?: (level: number) => void;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private sampleRate = 48000;
  private active = false;

  constructor(options?: ManualAudioRecorderOptions) {
    this.onLevel = options?.onLevel;
  }

  async start(): Promise<void> {
    if (this.active) {
      return;
    }
    this.chunks = [];
    this.active = true;

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    if (!this.active) {
      this.cleanup();
      return;
    }

    const ctx = new AudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.audioCtx = ctx;
    this.sampleRate = ctx.sampleRate;

    const source = ctx.createMediaStreamSource(this.stream);
    const processor = ctx.createScriptProcessor(BUFFER_SIZE, 1, 1);

    processor.onaudioprocess = (event: AudioProcessingEvent) => {
      if (!this.active) {
        return;
      }
      const input = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      this.chunks.push(copy);

      if (this.onLevel) {
        const rms = computeRms(copy);
        this.onLevel(Math.min(1, rms * 6));
      }
    };

    source.connect(processor);
    processor.connect(ctx.destination);
    this.source = source;
    this.processor = processor;
  }

  stop(): Float32Array {
    this.active = false;
    const raw = concatFloat32(this.chunks);
    const rate = this.sampleRate;
    this.chunks = [];
    this.cleanup();

    if (raw.length === 0) {
      return new Float32Array(0);
    }
    return downsampleTo16k(raw, rate);
  }

  cancel(): void {
    this.active = false;
    this.chunks = [];
    this.cleanup();
  }

  private cleanup(): void {
    if (this.processor) {
      this.processor.onaudioprocess = null;
      this.processor.disconnect();
      this.processor = null;
    }
    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
  }
}
