/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { VoiceSettings } from '@/common/voice/types';
import type { LocalWhisperService } from './LocalWhisperService';
import type { StreamingAsrAdapter, StreamingAsrStartOptions, VoiceStreamEventEmitter } from './StreamingAsrAdapter';

export type LocalWhisperRollingAdapterOptions = {
  /** Emit rolling-window partial transcripts while audio streams (default: true). */
  enablePartials?: boolean;
  /** Minimum accumulated samples before the first partial runs (default: 16000 = 1s at 16kHz). */
  minPartialSamples?: number;
  /** Minimum elapsed ms between consecutive partial inference starts (default: 1000). */
  partialIntervalMs?: number;
};

const DEFAULT_ENABLE_PARTIALS = true;
const DEFAULT_MIN_PARTIAL_SAMPLES = 16_000;
const DEFAULT_PARTIAL_INTERVAL_MS = 1000;

function concatFloat32(chunks: Float32Array[], totalSamples: number): Float32Array {
  const out = new Float32Array(totalSamples);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Rolling-window streaming adapter backed by `LocalWhisperService`.
 *
 * Provides immediate `ready -> partial* -> final -> done` behavior on top of
 * batch local Whisper / sidecar HTTP / Gemini backends when no native WebSocket
 * streaming ASR sidecar is reachable.
 */
export class LocalWhisperRollingAdapter implements StreamingAsrAdapter {
  readonly id = 'local-whisper-rolling';

  private readonly whisper: Pick<LocalWhisperService, 'transcribe'> &
    Partial<Pick<LocalWhisperService, 'probeSidecarInBackground'>>;
  private readonly getSettings: () => VoiceSettings;
  private readonly enablePartials: boolean;
  private readonly minPartialSamples: number;
  private readonly partialIntervalMs: number;

  private sessionId = '';
  private sampleRate = 16_000;
  private language: string | undefined;
  private emit: VoiceStreamEventEmitter | null = null;
  private chunks: Float32Array[] = [];
  private totalSamples = 0;
  private lastPartialSamples = 0;
  private lastPartialAt = 0;
  private lastPartialText = '';
  private partialInFlight = false;
  private started = false;
  private stopped = false;
  private aborted = false;

  constructor(
    whisper: Pick<LocalWhisperService, 'transcribe'> & Partial<Pick<LocalWhisperService, 'probeSidecarInBackground'>>,
    getSettings: () => VoiceSettings,
    options?: LocalWhisperRollingAdapterOptions
  ) {
    this.whisper = whisper;
    this.getSettings = getSettings;
    this.enablePartials = options?.enablePartials ?? DEFAULT_ENABLE_PARTIALS;
    this.minPartialSamples = options?.minPartialSamples ?? DEFAULT_MIN_PARTIAL_SAMPLES;
    this.partialIntervalMs = options?.partialIntervalMs ?? DEFAULT_PARTIAL_INTERVAL_MS;
  }

  start(options: StreamingAsrStartOptions): void {
    this.sessionId = options.sessionId;
    this.sampleRate = options.sampleRate || 16_000;
    this.language = options.language;
    this.emit = options.emit;
    this.chunks = [];
    this.totalSamples = 0;
    this.lastPartialSamples = 0;
    this.lastPartialAt = 0;
    this.lastPartialText = '';
    this.partialInFlight = false;
    this.started = true;
    this.stopped = false;
    this.aborted = false;

    const settings = this.getSettings();
    if (settings.sttEngine === 'handy') {
      this.whisper.probeSidecarInBackground?.(settings.sidecarEndpoint);
    }

    this.emit({ sessionId: this.sessionId, type: 'ready' });
  }

  pushChunk(pcm: Float32Array): boolean {
    if (!this.started || this.stopped || this.aborted) {
      return false;
    }
    if (pcm.length === 0) {
      return true;
    }

    const copy = new Float32Array(pcm.length);
    copy.set(pcm);
    this.chunks.push(copy);
    this.totalSamples += copy.length;

    this.maybeTriggerPartial();
    return true;
  }

  async stop(): Promise<boolean> {
    if (!this.started || this.stopped || this.aborted) {
      return false;
    }

    this.stopped = true;
    const audio = concatFloat32(this.chunks, this.totalSamples);
    this.chunks = [];
    this.totalSamples = 0;

    try {
      const settings = this.getSettings();
      const result = await this.whisper.transcribe(
        {
          audio,
          sampleRate: this.sampleRate,
          language: this.language ?? settings.language,
        },
        settings
      );

      if (this.aborted) {
        return false;
      }

      const text = result.text.trim();
      if (text) {
        this.emit?.({ sessionId: this.sessionId, type: 'final', text });
      }
      this.emit?.({ sessionId: this.sessionId, type: 'done' });
      return true;
    } catch (error) {
      if (this.aborted) {
        return false;
      }
      this.emit?.({
        sessionId: this.sessionId,
        type: 'error',
        code: 'VOICE_STREAM_TRANSCRIBE_FAILED',
        msg: toErrorMessage(error),
      });
      return false;
    }
  }

  abort(): boolean {
    if (!this.started || this.aborted) {
      return false;
    }
    this.aborted = true;
    this.chunks = [];
    this.totalSamples = 0;
    return true;
  }

  private maybeTriggerPartial(): void {
    if (!this.enablePartials || this.partialInFlight || this.stopped || this.aborted) {
      return;
    }
    if (this.totalSamples < this.minPartialSamples || this.totalSamples <= this.lastPartialSamples) {
      return;
    }
    const now = Date.now();
    if (this.lastPartialAt > 0 && now - this.lastPartialAt < this.partialIntervalMs) {
      return;
    }

    this.partialInFlight = true;
    this.lastPartialAt = now;
    this.lastPartialSamples = this.totalSamples;

    const audioSnapshot = concatFloat32(this.chunks, this.totalSamples);
    const settings = this.getSettings();
    const sessionId = this.sessionId;

    void this.whisper
      .transcribe(
        {
          audio: audioSnapshot,
          sampleRate: this.sampleRate,
          language: this.language ?? settings.language,
        },
        settings
      )
      .then((result) => {
        if (this.stopped || this.aborted) {
          return;
        }
        const text = result.text.trim();
        if (!text || text === this.lastPartialText) {
          return;
        }
        this.lastPartialText = text;
        this.emit?.({ sessionId, type: 'partial', text });
      })
      .catch(() => {
        // Transient partial failures must not disrupt an active dictation session;
        // stop() performs the authoritative final transcription.
      })
      .finally(() => {
        this.partialInFlight = false;
      });
  }
}
