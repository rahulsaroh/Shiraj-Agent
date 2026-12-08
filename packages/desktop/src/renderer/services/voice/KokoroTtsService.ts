/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

type KokoroVoiceId = string;

type KokoroInstance = {
  generate: (
    text: string,
    options?: { voice?: KokoroVoiceId; speed?: number }
  ) => Promise<{ audio: Float32Array; sampling_rate: number }>;
};

const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

export const KOKORO_VOICE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'bm_george', label: 'George (British Male · Jarvis)' },
  { value: 'bm_lewis', label: 'Lewis (British Male)' },
  { value: 'bf_emma', label: 'Emma (British Female)' },
  { value: 'af_heart', label: 'Heart (American Female)' },
  { value: 'am_adam', label: 'Adam (American Male)' },
];

/**
 * Strip markdown code blocks, URLs, and formatting symbols so TTS sounds natural.
 */
export function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>-]{1,3}/g, ' ')
    .replace(/\s+/g, ' ')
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
    .filter((s) => s.length > 0);
}

class KokoroTtsService {
  private instance: KokoroInstance | null = null;
  private loadingPromise: Promise<KokoroInstance> | null = null;
  private kokoroFailed = false;
  private loadedDtype: 'q8' | 'q4' | 'fp32' = 'q8';
  private audioCtx: AudioContext | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private queue: Array<{ text: string; voice: string }> = [];
  private isProcessing = false;
  private generationToken = 0;
  private speakingListeners = new Set<(speaking: boolean) => void>();

  onSpeakingChange(listener: (speaking: boolean) => void): () => void {
    this.speakingListeners.add(listener);
    return () => {
      this.speakingListeners.delete(listener);
    };
  }

  private emitSpeaking(speaking: boolean): void {
    for (const listener of this.speakingListeners) {
      listener(speaking);
    }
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

  private async ensureModel(dtype: 'q8' | 'q4' | 'fp32' = 'q8'): Promise<KokoroInstance> {
    if (this.instance && this.loadedDtype === dtype) {
      return this.instance;
    }
    if (this.loadingPromise && this.loadedDtype === dtype) {
      return this.loadingPromise;
    }

    this.loadedDtype = dtype;
    this.instance = null;
    this.loadingPromise = (async () => {
      const { KokoroTTS } = await import('kokoro-js');
      const tts = (await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
        dtype,
        device: 'wasm',
      })) as unknown as KokoroInstance;
      this.instance = tts;
      return tts;
    })();

    return this.loadingPromise;
  }

  async warmup(dtype: 'q8' | 'q4' | 'fp32' = 'q8'): Promise<void> {
    await this.ensureModel(dtype);
  }

  enqueue(text: string, voice = 'bm_george', dtype: 'q8' | 'q4' | 'fp32' = 'q8'): void {
    const sentences = splitIntoSentences(text);
    if (sentences.length === 0) {
      return;
    }
    for (const sentence of sentences) {
      this.queue.push({ text: sentence, voice });
    }
    if (!this.isProcessing) {
      void this.drainQueue(dtype);
    }
  }

  stop(): void {
    this.generationToken += 1;
    this.queue = [];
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
    this.isProcessing = false;
    this.emitSpeaking(false);
  }

  private async drainQueue(dtype: 'q8' | 'q4' | 'fp32'): Promise<void> {
    if (this.isProcessing) {
      return;
    }
    this.isProcessing = true;
    const token = this.generationToken;
    this.emitSpeaking(true);

    try {
      let tts: KokoroInstance | null = this.instance;
      if (!tts && !this.kokoroFailed) {
        // Kick off Kokoro background load once, but don't block the current reply
        // on an 82MB download — use instant system speech until Kokoro is ready.
        void this.ensureModel(dtype).catch((err) => {
          this.kokoroFailed = true;
          console.warn('[KokoroTtsService] Kokoro WASM unavailable, using system voice:', err);
        });
      }

      while (this.queue.length > 0 && token === this.generationToken) {
        const item = this.queue.shift();
        if (!item) {
          continue;
        }
        const hasDevanagari = /[\u0900-\u097F]/.test(item.text);
        if (tts && !hasDevanagari) {
          const generated = await tts.generate(item.text, { voice: item.voice });
          if (token !== this.generationToken) {
            break;
          }
          await this.playPcm(generated.audio, generated.sampling_rate, token);
        } else {
          await this.speakWithBrowserSynthesis(item.text, token);
        }
      }
    } catch (error) {
      console.warn('[KokoroTtsService] Speech synthesis failed:', error);
    } finally {
      if (token === this.generationToken) {
        this.isProcessing = false;
        this.emitSpeaking(false);
      }
    }
  }

  private playPcm(samples: Float32Array, sampleRate: number, token: number): Promise<void> {
    return new Promise((resolve) => {
      if (token !== this.generationToken || samples.length === 0) {
        resolve();
        return;
      }

      const ctx = this.getAudioContext();
      const buffer = ctx.createBuffer(1, samples.length, sampleRate);
      buffer.copyToChannel(new Float32Array(samples), 0);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      this.activeSource = source;

      source.onended = () => {
        if (this.activeSource === source) {
          this.activeSource = null;
        }
        resolve();
      };

      source.start();
    });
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
      utterance.onend = () => resolve();
      utterance.onerror = () => resolve();
      window.speechSynthesis.speak(utterance);
    });
  }
}

export const kokoroTtsService = new KokoroTtsService();
