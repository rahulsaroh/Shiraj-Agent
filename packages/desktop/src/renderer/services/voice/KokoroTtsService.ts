/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { VoiceComputePreference, VoiceSettings, VoiceTtsEngine } from '@/common/voice/types';

type Dtype = VoiceSettings['kokoroDtype'];
type Device = 'webgpu' | 'wasm';
type KokoroVoiceId = string;

type KokoroInstance = {
  generate: (
    text: string,
    options?: { voice?: KokoroVoiceId; speed?: number }
  ) => Promise<{ audio: Float32Array; sampling_rate: number }>;
};

const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

export const EDGE_VOICE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'en-US-AndrewMultilingualNeural', label: 'Andrew (Multilingual · English + Hindi)' },
  { value: 'en-US-AvaMultilingualNeural', label: 'Ava (Multilingual · English + Hindi)' },
  { value: 'en-US-BrianMultilingualNeural', label: 'Brian (Multilingual Deep · English + Hindi)' },
  { value: 'hi-IN-MadhurNeural', label: 'Madhur (Hindi Male · Natural)' },
  { value: 'hi-IN-SwaraNeural', label: 'Swara (Hindi Female · Natural)' },
  { value: 'en-IN-PrabhatNeural', label: 'Prabhat (Indian English Male)' },
  { value: 'en-IN-NeerjaExpressiveNeural', label: 'Neerja (Indian English Female · Expressive)' },
  { value: 'en-GB-OliverNeural', label: 'Oliver (British Male · Jarvis)' },
  { value: 'en-GB-HollieNeural', label: 'Hollie (British Female)' },
];

export const KOKORO_VOICE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'bm_george', label: 'George (British Male · Jarvis)' },
  { value: 'bm_lewis', label: 'Lewis (British Male)' },
  { value: 'bf_emma', label: 'Emma (British Female)' },
  { value: 'af_heart', label: 'Heart (American Female)' },
  { value: 'am_adam', label: 'Adam (American Male)' },
];

/**
 * Remove all text inside parentheses `()`, square brackets `[]`, and curly braces `{}`,
 * including nested or mixed bracket pairs, so TTS never speaks parenthetical/annotated text.
 */
export function stripBracketedText(text: string): string {
  let result = text;
  let previous: string;
  do {
    previous = result;
    result = result.replace(/\([^()[\]{}]*\)|\[[^()[\]{}]*\]|\{[^()[\]{}]*\}/g, ' ');
  } while (result !== previous);
  return result;
}

/**
 * Strip markdown code blocks, URLs, bracketed text, and formatting symbols so TTS sounds natural.
 */
export function cleanTextForSpeech(raw: string): string {
  return stripBracketedText(
    raw
      .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/\bwww\.\S+/gi, '')
      .replace(/<\/?[a-z][^>]*>/gi, ' ')
  )
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/([^\s.?!:;,\n])\s*\n+(?=\s*\S)/g, '$1. ')
    .replace(/[|/\\]+/g, ' ')
    .replace(/[#*_~^`(){}[\]<>+=@$]/g, ' ')
    .replace(/\s+([.?!,:;])/g, '$1')
    .replace(/(^|\s)[.?!,:;-]+(?=\s|$)/g, ' ')
    .replace(/([.?!]){2,}/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/([.?!])\s*(?=[.?!])/g, '')
    .trim();
}

export function splitIntoSentences(text: string): string[] {
  const cleaned = cleanTextForSpeech(text);
  if (!cleaned) {
    return [];
  }
  return cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
}

const EDGE_PREFETCH_LOOKAHEAD = 2;
const SILENCE_TRIM_THRESHOLD = 0.004;
const KEEP_LEADING_SILENCE_SEC = 0.02;
const KEEP_TRAILING_SILENCE_SEC = 0.08;

/**
 * Trim dead leading/trailing silence from decoded TTS clips so consecutive
 * lines transition naturally instead of stalling with long encoder padding.
 */
export function trimAudioBufferSilence(ctx: AudioContext, buffer: AudioBuffer): AudioBuffer {
  if (buffer.length === 0 || buffer.numberOfChannels === 0) {
    return buffer;
  }
  const sampleRate = buffer.sampleRate || 24000;
  const channel = buffer.getChannelData(0);
  let start = 0;
  while (start < channel.length && Math.abs(channel[start]) < SILENCE_TRIM_THRESHOLD) {
    start += 1;
  }
  if (start >= channel.length) {
    return buffer;
  }
  let end = channel.length - 1;
  while (end > start && Math.abs(channel[end]) < SILENCE_TRIM_THRESHOLD) {
    end -= 1;
  }
  const trimStart = Math.max(0, start - Math.floor(sampleRate * KEEP_LEADING_SILENCE_SEC));
  const trimEnd = Math.min(channel.length, end + 1 + Math.floor(sampleRate * KEEP_TRAILING_SILENCE_SEC));
  const trimmedLength = trimEnd - trimStart;
  if (trimmedLength <= 0 || trimmedLength >= channel.length - Math.floor(sampleRate * 0.04)) {
    return buffer;
  }
  const out = ctx.createBuffer(buffer.numberOfChannels, trimmedLength, sampleRate);
  for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
    out.copyToChannel(buffer.getChannelData(ch).subarray(trimStart, trimEnd), ch);
  }
  return out;
}

type SpeechBackend = Device | 'edge' | 'system' | 'fallback' | 'idle';

class KokoroTtsService {
  private backend: SpeechBackend = 'idle';
  private backendListeners = new Set<() => void>();
  private config?: string;

  getBackend = (): SpeechBackend => this.backend;

  subscribeBackend = (listener: () => void): (() => void) => {
    this.backendListeners.add(listener);
    return () => {
      this.backendListeners.delete(listener);
    };
  };

  private setBackend(backend: SpeechBackend): void {
    if (this.backend === backend) return;
    this.backend = backend;
    for (const listener of this.backendListeners) listener();
  }

  private model?: { key: string; promise: Promise<KokoroInstance>; instance?: KokoroInstance };
  private gpuFailed = false;
  private adapter?: Promise<boolean>;
  private failedKey?: string;
  private audioCtx: AudioContext | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private queue: Array<{
    text: string;
    voice: string;
    dtype: Dtype;
    preference: VoiceComputePreference;
    ttsEngine: VoiceTtsEngine;
    edgeVoice: string;
  }> = [];
  private isProcessing = false;
  private generationToken = 0;
  private finishPlayback?: () => void;
  private prefetchedEdge = new Map<
    KokoroTtsService['queue'][number],
    { token: number; promise: Promise<AudioBuffer | null> }
  >();
  private speakingListeners = new Set<(speaking: boolean) => void>();
  private speaking = false;
  private suppressMicUntil = 0;
  private playbackStartedAt = 0;

  onSpeakingChange(listener: (speaking: boolean) => void): () => void {
    this.speakingListeners.add(listener);
    listener(this.speaking);
    return () => {
      this.speakingListeners.delete(listener);
    };
  }

  private emitSpeaking(speaking: boolean): void {
    if (this.speaking === speaking) {
      return;
    }
    this.speaking = speaking;
    if (!speaking) {
      // Speaker output can still reach the microphone after playback ends.
      this.suppressMicUntil = performance.now() + 350;
    }
    for (const listener of this.speakingListeners) {
      listener(speaking);
    }
  }

  /** Whether Jarvis should discard microphone input while its reply plays or decays. */
  isMicrophoneSuppressed(): boolean {
    return this.speaking || performance.now() < this.suppressMicUntil;
  }

  /** Raises the interruption threshold while recent speaker output is loud. */
  getInterruptionThreshold(): number | undefined {
    if (!this.speaking) {
      return undefined;
    }
    const buffer = this.activeSource?.buffer;
    if (!buffer || !this.audioCtx) {
      // The OS speech fallback does not expose its PCM output.
      return 0.065;
    }
    const samples = buffer.getChannelData(0);
    const played = this.audioCtx.currentTime - this.playbackStartedAt;
    const start = Math.max(0, Math.floor((played - 0.25) * buffer.sampleRate));
    const end = Math.min(samples.length, Math.ceil(played * buffer.sampleRate));
    let energy = 0;
    let count = 0;
    for (let i = start; i < end; i += 8) {
      energy += samples[i] ** 2;
      count += 1;
    }
    return Math.max(0.045, 0.35 * Math.sqrt(energy / Math.max(1, count)));
  }

  private getAudioContext(): AudioContext {
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.audioCtx = new AudioContext();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  private canUseGpu(): Promise<boolean> {
    const gpu = globalThis.navigator as (Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }) | undefined;
    const api = gpu?.gpu;
    if (!api) return Promise.resolve(false);
    return (this.adapter ??= new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 3000);
      void Promise.resolve()
        .then(() => api.requestAdapter())
        .then(
          (adapter) => resolve(Boolean(adapter)),
          () => resolve(false)
        )
        .finally(() => clearTimeout(timer));
    }));
  }

  private load(device: Device, dtype: Dtype) {
    const key = `${device}:${dtype}`;
    if (this.model?.key === key) return this.model;
    const entry: NonNullable<KokoroTtsService['model']> = {
      key,
      promise: import('kokoro-js').then(async ({ KokoroTTS }) => {
        const instance = (await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
          dtype,
          device,
        })) as unknown as KokoroInstance;
        entry.instance = instance;
        return instance;
      }),
    };
    this.model = entry;
    return entry;
  }

  enqueue(
    text: string,
    voice = 'bm_george',
    dtype: Dtype = 'q8',
    preference: VoiceComputePreference = 'cpu',
    ttsEngine: VoiceTtsEngine = 'edge',
    edgeVoice = 'en-US-AndrewMultilingualNeural'
  ): void {
    for (const sentence of splitIntoSentences(text)) {
      this.queue.push({ text: sentence, voice, dtype, preference, ttsEngine, edgeVoice });
    }
    if (this.queue.length && !this.isProcessing) {
      void this.drainQueue();
    } else if (this.queue.length && this.isProcessing && this.speaking) {
      this.startEdgePrefetch(this.generationToken);
    }
  }

  stop(): void {
    this.generationToken += 1;
    this.queue = [];
    this.prefetchedEdge.clear();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (this.activeSource) {
      try {
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      this.activeSource = null;
    }
    this.finishPlayback?.();
    this.emitSpeaking(false);
  }

  private resolveEdgeVoice(_text: string, edgeVoice: string): string {
    return edgeVoice;
  }

  private async synthesizeEdgeBuffer(item: KokoroTtsService['queue'][number]): Promise<AudioBuffer | null> {
    if (item.ttsEngine !== 'edge' || typeof window === 'undefined' || !window.electronAPI?.voiceSynthesizeEdge) {
      return null;
    }
    const targetVoice = this.resolveEdgeVoice(item.text, item.edgeVoice);
    try {
      const res = await window.electronAPI.voiceSynthesizeEdge({ text: item.text, voice: targetVoice });
      if (!res?.success || !res.data?.audioBase64) {
        if (res?.error) {
          console.warn(`[KokoroTtsService] Edge TTS synthesis failed for "${targetVoice}":`, res.error);
        }
        return null;
      }
      const binary = atob(res.data.audioBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const ctx = this.getAudioContext();
      const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
      return trimAudioBufferSilence(ctx, decoded);
    } catch {
      return null;
    }
  }

  private startEdgePrefetch(token: number): void {
    if (typeof window === 'undefined' || !window.electronAPI?.voiceSynthesizeEdge) {
      return;
    }
    const lookahead = Math.min(EDGE_PREFETCH_LOOKAHEAD, this.queue.length);
    for (let i = 0; i < lookahead; i += 1) {
      const next = this.queue[i];
      if (!next || next.ttsEngine !== 'edge') {
        continue;
      }
      const existing = this.prefetchedEdge.get(next);
      if (existing && existing.token === token) {
        continue;
      }
      this.prefetchedEdge.set(next, {
        token,
        promise: this.synthesizeEdgeBuffer(next),
      });
    }
  }

  private async drainQueue(): Promise<void> {
    this.isProcessing = true;
    const token = this.generationToken;
    this.emitSpeaking(true);
    try {
      while (this.queue.length && token === this.generationToken) {
        const item = this.queue.shift()!;
        const { text, voice, dtype, preference, ttsEngine } = item;
        if (ttsEngine === 'edge' && typeof window !== 'undefined' && window.electronAPI?.voiceSynthesizeEdge) {
          const prefetchedEntry = this.prefetchedEdge.get(item);
          this.prefetchedEdge.delete(item);
          const prefetched = prefetchedEntry && prefetchedEntry.token === token ? prefetchedEntry.promise : undefined;
          let audioBuffer: AudioBuffer | null;
          if (prefetched) {
            // Item is already in flight or ready; overlap synthesis of upcoming lines.
            this.startEdgePrefetch(token);
            audioBuffer = await prefetched;
          } else {
            // First unprefetched line: prioritize it before launching lookahead requests
            // so concurrent Edge TTS WebSocket calls do not delay time-to-first-audio.
            audioBuffer = await this.synthesizeEdgeBuffer(item);
          }
          if (token !== this.generationToken) break;
          if (!audioBuffer) {
            // Retry Edge TTS once and never silently fall back to a different voice mid-reply.
            audioBuffer = await this.synthesizeEdgeBuffer(item);
            if (token !== this.generationToken) break;
          }
          if (audioBuffer) {
            this.setBackend('edge');
            this.startEdgePrefetch(token);
            await this.playAudioBuffer(audioBuffer, token);
          } else {
            console.warn(
              `[KokoroTtsService] Edge TTS failed after retry for "${item.edgeVoice}"; skipping segment to keep a single consistent voice.`
            );
          }
          continue;
        }
        if (/[\u0900-\u097F]/.test(text)) {
          await this.speakWithBrowserSynthesis(text, token);
          continue;
        }
        const config = `${preference}:${dtype}`;
        if (config !== this.config) {
          if (this.model && (this.gpuFailed || this.failedKey === this.model.key)) this.model = undefined;
          this.config = config;
          this.gpuFailed = false;
          this.failedKey = undefined;
          this.adapter = undefined;
        }
        const useGpu = preference !== 'cpu' && !this.gpuFailed && (await this.canUseGpu());
        if (token !== this.generationToken) break;
        const device = useGpu ? 'webgpu' : 'wasm';
        const precision = useGpu ? 'fp32' : dtype;
        const key = `${device}:${precision}`;
        if (this.failedKey === key) {
          await this.speakWithBrowserSynthesis(text, token);
          continue;
        }
        const entry = this.load(device, precision);
        if (!entry.instance) {
          // Speak immediately while the model downloads. Never replay this item.
          void entry.promise.catch(() => {
            if (this.model !== entry) return;
            this.model = undefined;
            if (useGpu) this.gpuFailed = true;
            else this.failedKey = key;
          });
          await this.speakWithBrowserSynthesis(text, token);
          continue;
        }
        let activeDevice: Device = device;
        let generated: Awaited<ReturnType<KokoroInstance['generate']>>;
        try {
          generated = await entry.instance.generate(text, { voice });
        } catch {
          if (useGpu) this.gpuFailed = true;
          else this.failedKey = key;
          if (token !== this.generationToken) break;
          const fallback = useGpu && this.failedKey !== `wasm:${dtype}` ? this.load('wasm', dtype) : undefined;
          try {
            if (!fallback) throw new Error('Kokoro unavailable');
            const cpu = await fallback.promise;
            if (token !== this.generationToken) break;
            generated = await cpu.generate(text, { voice });
            activeDevice = 'wasm';
          } catch {
            if (fallback) this.failedKey = fallback.key;
            await this.speakWithBrowserSynthesis(text, token);
            continue;
          }
        }
        if (token === this.generationToken) {
          this.setBackend(activeDevice === 'wasm' && preference !== 'cpu' ? 'fallback' : activeDevice);
          await this.playPcm(generated.audio, generated.sampling_rate, token);
        }
      }
    } catch (error) {
      console.warn('[KokoroTtsService] Speech playback failed:', error);
    } finally {
      this.isProcessing = false;
      if (this.queue.length) void this.drainQueue();
      else this.emitSpeaking(false);
    }
  }

  private playAudioBuffer(buffer: AudioBuffer, token: number): Promise<void> {
    return new Promise((resolve) => {
      if (token !== this.generationToken || buffer.length === 0) {
        resolve();
        return;
      }

      const ctx = this.getAudioContext();
      if (this.activeSource) {
        try {
          this.activeSource.stop();
          this.activeSource.disconnect();
        } catch {
          // Ignore already-stopped source
        }
        this.activeSource = null;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      this.activeSource = source;

      let settled = false;
      const safetyTimer = setTimeout(() => finish(), Math.max(5_000, Math.ceil((buffer.duration || 0) * 1000) + 3_000));
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(safetyTimer);
        if (this.finishPlayback === finish) this.finishPlayback = undefined;
        if (this.activeSource === source) {
          this.activeSource = null;
        }
        resolve();
      };

      this.finishPlayback = source.onended = finish;
      this.playbackStartedAt = ctx.currentTime;
      source.start(this.playbackStartedAt);
    });
  }

  private playPcm(samples: Float32Array, sampleRate: number, token: number): Promise<void> {
    if (token !== this.generationToken || samples.length === 0) {
      return Promise.resolve();
    }
    const ctx = this.getAudioContext();
    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(new Float32Array(samples), 0);
    return this.playAudioBuffer(buffer, token);
  }

  private speakWithBrowserSynthesis(text: string, token: number): Promise<void> {
    return new Promise((resolve) => {
      if (token !== this.generationToken || typeof window === 'undefined' || !('speechSynthesis' in window)) {
        resolve();
        return;
      }
      const utterance = new SpeechSynthesisUtterance(text);
      const hasDevanagari = /[\u0900-\u097F]/.test(text);
      const voices = window.speechSynthesis.getVoices();
      const preferredVoice = hasDevanagari
        ? (voices.find((v) => v.lang.startsWith('hi')) ?? voices[0])
        : (voices.find((v) => /natural|george|ryan|guy|aria|david/i.test(v.name) && v.lang.startsWith('en')) ??
          voices.find((v) => v.lang.startsWith('en')));
      if (preferredVoice) {
        utterance.voice = preferredVoice;
      }
      utterance.lang = hasDevanagari ? 'hi-IN' : 'en-US';
      utterance.rate = 1.02;
      const safetyTimer = setTimeout(() => finish(), Math.max(12_000, text.length * 140));
      const finish = () => {
        clearTimeout(safetyTimer);
        if (this.finishPlayback === finish) this.finishPlayback = undefined;
        resolve();
      };
      this.finishPlayback = utterance.onend = utterance.onerror = finish;
      this.setBackend('system');
      window.speechSynthesis.speak(utterance);
    });
  }
}

export const kokoroTtsService = new KokoroTtsService();
