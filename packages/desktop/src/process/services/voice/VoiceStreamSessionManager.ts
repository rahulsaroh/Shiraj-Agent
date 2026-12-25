/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { randomUUID } from 'node:crypto';
import type {
  VoiceSettings,
  VoiceStreamChunkRequest,
  VoiceStreamStartRequest,
  VoiceStreamStartResult,
} from '@/common/voice/types';
import { normalizeAudioSamples, type LocalWhisperService } from './LocalWhisperService';
import { LocalWhisperRollingAdapter, type LocalWhisperRollingAdapterOptions } from './LocalWhisperRollingAdapter';
import {
  probeSidecarWsReachable,
  resolveSidecarWsEndpoint,
  SidecarWsAdapter,
  type SidecarWebSocketLike,
} from './SidecarWsAdapter';
import type { StreamingAsrAdapter, VoiceStreamEventEmitter } from './StreamingAsrAdapter';
import { TranscribeCppStreamingAdapter } from './TranscribeCppStreamingAdapter';

export type { VoiceStreamEventEmitter } from './StreamingAsrAdapter';

export type VoiceStreamSessionManagerOptions = LocalWhisperRollingAdapterOptions & {
  /** Resolve an installed local Handy GGUF model path for in-process `transcribe-cpp` streaming. */
  resolveHandyModelPath?: () => string | null;
  /** Override WS reachability probe (used in tests). */
  probeWsReachable?: (endpoint: string, timeoutMs?: number) => Promise<boolean>;
  /** Override WS constructor (used in tests). */
  createWebSocket?: (url: string) => SidecarWebSocketLike;
  /** Backoff window after an unreachable WS sidecar endpoint (default: 5m). */
  wsBackoffMs?: number;
  /** Timeout for background WS reachability probe (default: 500ms). */
  wsProbeTimeoutMs?: number;
};

type ManagedSession = {
  sessionId: string;
  sampleRate: number;
  language?: string;
  adapter: StreamingAsrAdapter;
  isSidecarWs: boolean;
  ready: boolean;
  stopped: boolean;
  aborted: boolean;
  bufferedChunks: Float32Array[];
  emit: VoiceStreamEventEmitter;
};

const DEFAULT_WS_BACKOFF_MS = 5 * 60_000;
const DEFAULT_WS_PROBE_TIMEOUT_MS = 500;

/**
 * Session-scoped streaming STT manager.
 *
 * Selects `SidecarWsAdapter` when the user's engine is `'sidecar'`/`'handy'` and
 * the WebSocket streaming endpoint is confirmed reachable; otherwise falls back
 * immediately (0ms stall) to `LocalWhisperRollingAdapter` while refreshing the
 * WS reachability probe in the background. If a WS sidecar dies before becoming
 * ready, seamlessly replays buffered audio onto `LocalWhisperRollingAdapter`.
 */
export class VoiceStreamSessionManager {
  private readonly sessions = new Map<string, ManagedSession>();
  private readonly whisper: Pick<LocalWhisperService, 'transcribe'> &
    Partial<Pick<LocalWhisperService, 'probeSidecarInBackground'>>;
  private readonly getSettings: () => VoiceSettings;
  private readonly options?: VoiceStreamSessionManagerOptions;
  private readonly probeWs: (endpoint: string, timeoutMs?: number) => Promise<boolean>;
  private readonly wsBackoffMs: number;
  private readonly wsProbeTimeoutMs: number;

  private wsEndpoint: string | null = null;
  private wsReachable: boolean | null = null;
  private wsUnreachableUntil = 0;
  private wsProbeInFlight: Promise<boolean> | null = null;

  constructor(
    whisper: Pick<LocalWhisperService, 'transcribe'> & Partial<Pick<LocalWhisperService, 'probeSidecarInBackground'>>,
    getSettings: () => VoiceSettings,
    options?: VoiceStreamSessionManagerOptions
  ) {
    this.whisper = whisper;
    this.getSettings = getSettings;
    this.options = options;
    this.probeWs = options?.probeWsReachable ?? probeSidecarWsReachable;
    this.wsBackoffMs = options?.wsBackoffMs ?? DEFAULT_WS_BACKOFF_MS;
    this.wsProbeTimeoutMs = options?.wsProbeTimeoutMs ?? DEFAULT_WS_PROBE_TIMEOUT_MS;
  }

  get activeSessionCount(): number {
    return this.sessions.size;
  }

  /**
   * Kick off a non-blocking TCP reachability probe for the sidecar WS endpoint
   * so the first streaming dictation session never stalls on a dead port.
   */
  probeSidecarWsInBackground(endpoint?: string): void {
    const target = endpoint?.trim() || resolveSidecarWsEndpoint(this.getSettings());
    if (this.wsEndpoint !== target) {
      this.wsEndpoint = target;
      this.wsReachable = null;
      this.wsUnreachableUntil = 0;
    }
    if (this.wsProbeInFlight) {
      return;
    }
    if (this.wsReachable === false && Date.now() < this.wsUnreachableUntil) {
      return;
    }

    this.wsProbeInFlight = this.probeWs(target, this.wsProbeTimeoutMs)
      .then((reachable) => {
        if (this.wsEndpoint !== target) {
          return reachable;
        }
        this.wsReachable = reachable;
        this.wsUnreachableUntil = reachable ? 0 : Date.now() + this.wsBackoffMs;
        return reachable;
      })
      .catch(() => {
        if (this.wsEndpoint === target) {
          this.wsReachable = false;
          this.wsUnreachableUntil = Date.now() + this.wsBackoffMs;
        }
        return false;
      })
      .finally(() => {
        this.wsProbeInFlight = null;
      });
  }

  startSession(request: VoiceStreamStartRequest | undefined, emit: VoiceStreamEventEmitter): VoiceStreamStartResult {
    const sessionId = request?.sessionId?.trim() || randomUUID();
    if (this.sessions.has(sessionId)) {
      this.abortSession(sessionId);
    }

    const settings = this.getSettings();
    const { adapter, isSidecarWs } = this.createAdapter(settings);
    const managed: ManagedSession = {
      sessionId,
      sampleRate: request?.sampleRate || 16_000,
      language: request?.language,
      adapter,
      isSidecarWs,
      ready: false,
      stopped: false,
      aborted: false,
      bufferedChunks: [],
      emit,
    };
    this.sessions.set(sessionId, managed);

    this.attachAdapter(managed, adapter, isSidecarWs);
    return { sessionId };
  }

  pushChunk(request: VoiceStreamChunkRequest): boolean {
    const managed = this.sessions.get(request?.sessionId);
    if (!managed || managed.stopped || managed.aborted || !request?.pcm) {
      return false;
    }
    const samples = normalizeAudioSamples(request.pcm);
    if (samples.length === 0) {
      return true;
    }
    if (managed.isSidecarWs && !managed.ready) {
      const copy = new Float32Array(samples.length);
      copy.set(samples);
      managed.bufferedChunks.push(copy);
    }
    return managed.adapter.pushChunk(samples);
  }

  async stopSession(sessionId: string): Promise<boolean> {
    const managed = this.sessions.get(sessionId);
    if (!managed || managed.stopped || managed.aborted) {
      return false;
    }
    managed.stopped = true;
    this.sessions.delete(sessionId);
    return managed.adapter.stop();
  }

  abortSession(sessionId: string): boolean {
    const managed = this.sessions.get(sessionId);
    if (!managed) {
      return false;
    }
    managed.aborted = true;
    managed.bufferedChunks = [];
    this.sessions.delete(sessionId);
    return managed.adapter.abort();
  }

  disposeAll(): void {
    for (const sessionId of Array.from(this.sessions.keys())) {
      this.abortSession(sessionId);
    }
  }

  private attachAdapter(managed: ManagedSession, adapter: StreamingAsrAdapter, isSidecarWs: boolean): void {
    void adapter.start({
      sessionId: managed.sessionId,
      sampleRate: managed.sampleRate,
      language: managed.language,
      emit: (event) => {
        if (managed.aborted || managed.adapter !== adapter) {
          return;
        }
        if (event.type === 'ready') {
          managed.ready = true;
          managed.bufferedChunks = [];
          managed.emit(event);
          return;
        }
        if (event.type === 'error' && isSidecarWs && !managed.ready) {
          // Sidecar WS died before establishing — transparently replay buffered
          // audio into LocalWhisperRollingAdapter so the user never sees a stall.
          this.fallbackToLocalAdapter(managed);
          return;
        }
        if (event.type === 'done' || event.type === 'error') {
          if (this.sessions.get(managed.sessionId) === managed) {
            this.sessions.delete(managed.sessionId);
          }
        }
        managed.emit(event);
      },
    });
  }

  private fallbackToLocalAdapter(managed: ManagedSession): void {
    const fallback = this.createLocalFallbackAdapter();
    const replay = managed.bufferedChunks;
    managed.bufferedChunks = [];
    managed.adapter = fallback;
    managed.isSidecarWs = false;

    this.attachAdapter(managed, fallback, false);
    for (const chunk of replay) {
      fallback.pushChunk(chunk);
    }
    if (managed.stopped) {
      void fallback.stop();
    }
  }

  private createLocalFallbackAdapter(): LocalWhisperRollingAdapter {
    return new LocalWhisperRollingAdapter(this.whisper, this.getSettings, {
      enablePartials: this.options?.enablePartials,
      minPartialSamples: this.options?.minPartialSamples,
      partialIntervalMs: this.options?.partialIntervalMs,
    });
  }

  private createAdapter(settings: VoiceSettings): { adapter: StreamingAsrAdapter; isSidecarWs: boolean } {
    if (settings.sttEngine === 'handy') {
      const localGgufPath = this.options?.resolveHandyModelPath?.() ?? null;
      if (localGgufPath) {
        return {
          isSidecarWs: true,
          adapter: new TranscribeCppStreamingAdapter({ modelPath: localGgufPath }),
        };
      }
    }

    const supportsWsSidecar = settings.sttEngine === 'sidecar' || settings.sttEngine === 'handy';
    if (supportsWsSidecar) {
      const targetEndpoint = resolveSidecarWsEndpoint(settings);
      if (this.wsEndpoint !== targetEndpoint) {
        this.wsEndpoint = targetEndpoint;
        this.wsReachable = null;
        this.wsUnreachableUntil = 0;
      }

      if (this.wsReachable === true) {
        return {
          isSidecarWs: true,
          adapter: new SidecarWsAdapter({
            endpoint: targetEndpoint,
            connectTimeoutMs: this.wsProbeTimeoutMs,
            createSocket: this.options?.createWebSocket,
            onUnreachable: (endpoint) => {
              if (this.wsEndpoint === endpoint) {
                this.wsReachable = false;
                this.wsUnreachableUntil = Date.now() + this.wsBackoffMs;
              }
            },
          }),
        };
      }

      if (this.wsReachable === null || Date.now() >= this.wsUnreachableUntil) {
        this.probeSidecarWsInBackground(targetEndpoint);
      }
    }

    return {
      isSidecarWs: false,
      adapter: this.createLocalFallbackAdapter(),
    };
  }
}
