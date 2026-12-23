/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import net from 'node:net';
import type { VoiceSettings } from '@/common/voice/types';
import { DEFAULT_VOICE_SETTINGS } from '@/common/voice/types';
import type { StreamingAsrAdapter, StreamingAsrStartOptions, VoiceStreamEventEmitter } from './StreamingAsrAdapter';

export const DEFAULT_SIDECAR_WS_ENDPOINT = 'ws://127.0.0.1:8178/stream';
const DEFAULT_CONNECT_TIMEOUT_MS = 500;
const DEFAULT_DONE_TIMEOUT_MS = 30_000;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const WS_CONNECTING = 0;
const WS_OPEN = 1;

/** Minimal structural WebSocket type so tests can inject deterministic mocks. */
export type SidecarWebSocketLike = {
  readyState: number;
  binaryType: string;
  send(data: string | ArrayBuffer | Uint8Array): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
};

export type SidecarWsAdapterOptions = {
  endpoint: string;
  connectTimeoutMs?: number;
  doneTimeoutMs?: number;
  createSocket?: (url: string) => SidecarWebSocketLike;
  onUnreachable?: (endpoint: string) => void;
};

type ServerFrame = {
  type?: unknown;
  text?: unknown;
  code?: unknown;
  msg?: unknown;
};

/**
 * Derive the WebSocket streaming endpoint from explicit `sidecarWsEndpoint`
 * or from `sidecarEndpoint` host/port (replacing path with `/stream`).
 */
export function resolveSidecarWsEndpoint(
  settings?: Pick<VoiceSettings, 'sidecarEndpoint' | 'sidecarWsEndpoint'>
): string {
  const explicit = settings?.sidecarWsEndpoint?.trim();
  if (explicit) {
    return explicit;
  }
  const httpRaw = settings?.sidecarEndpoint?.trim() || DEFAULT_VOICE_SETTINGS.sidecarEndpoint;
  if (!httpRaw) {
    return DEFAULT_SIDECAR_WS_ENDPOINT;
  }
  try {
    const parsed = new URL(httpRaw);
    const proto = parsed.protocol === 'https:' || parsed.protocol === 'wss:' ? 'wss:' : 'ws:';
    return `${proto}//${parsed.host}/stream`;
  } catch {
    return DEFAULT_SIDECAR_WS_ENDPOINT;
  }
}

/**
 * Fast TCP reachability probe for loopback WebSocket sidecar endpoints.
 * Non-loopback URLs return true so remote endpoints use normal WS handling.
 */
export function probeSidecarWsReachable(endpoint?: string, timeoutMs = DEFAULT_CONNECT_TIMEOUT_MS): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(endpoint?.trim() || DEFAULT_SIDECAR_WS_ENDPOINT);
  } catch {
    return Promise.resolve(false);
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    return Promise.resolve(false);
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    return Promise.resolve(true);
  }
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'wss:' ? 443 : 80;
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  return new Promise<boolean>((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const done = (reachable: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(reachable);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

function encodeFloat32ToPcm16(samples: Float32Array): ArrayBuffer {
  const out = new ArrayBuffer(samples.length * 2);
  const view = new DataView(out);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(i * 2, int16, true);
  }
  return out;
}

function defaultCreateSocket(url: string): SidecarWebSocketLike {
  const WebSocketCtor = (globalThis as unknown as { WebSocket?: new (u: string) => SidecarWebSocketLike }).WebSocket;
  if (!WebSocketCtor) {
    throw new Error('WebSocket runtime is unavailable in this environment');
  }
  const socket = new WebSocketCtor(url);
  socket.binaryType = 'arraybuffer';
  return socket;
}

/**
 * WebSocket streaming adapter for a native local ASR sidecar (e.g., `transcribe-rs`
 * Nemotron / `whisper.cpp` streaming WS server / Python WS prototype).
 *
 * Wire protocol:
 * - C→S text: `{"type":"start","format":"pcm16","sampleRate":16000,"channels":1,"language"?}`
 * - C→S binary: raw little-endian PCM16 frames
 * - C→S text: `{"type":"stop"}`
 * - S→C text: `{"type":"ready"|"partial"|"final"|"done"|"error", "text"?, "code"?, "msg"?}`
 */
export class SidecarWsAdapter implements StreamingAsrAdapter {
  readonly id = 'sidecar-ws';

  private readonly endpoint: string;
  private readonly connectTimeoutMs: number;
  private readonly doneTimeoutMs: number;
  private readonly createSocket: (url: string) => SidecarWebSocketLike;
  private readonly onUnreachable?: (endpoint: string) => void;

  private socket: SidecarWebSocketLike | null = null;
  private sessionId = '';
  private emit: VoiceStreamEventEmitter | null = null;
  private ready = false;
  private stopSent = false;
  private pendingStop = false;
  private terminal = false;
  private pendingChunks: ArrayBuffer[] = [];
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private doneTimer: ReturnType<typeof setTimeout> | null = null;
  private resolveStop: ((ok: boolean) => void) | null = null;

  constructor(options: SidecarWsAdapterOptions) {
    this.endpoint = options.endpoint;
    this.connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    this.doneTimeoutMs = options.doneTimeoutMs ?? DEFAULT_DONE_TIMEOUT_MS;
    this.createSocket = options.createSocket ?? defaultCreateSocket;
    this.onUnreachable = options.onUnreachable;
  }

  start(options: StreamingAsrStartOptions): void {
    this.sessionId = options.sessionId;
    this.emit = options.emit;
    this.ready = false;
    this.stopSent = false;
    this.pendingStop = false;
    this.terminal = false;
    this.pendingChunks = [];

    let socket: SidecarWebSocketLike;
    try {
      socket = this.createSocket(this.endpoint);
    } catch (error) {
      this.onUnreachable?.(this.endpoint);
      this.fail('SIDECAR_WS_CONNECT_FAILED', error instanceof Error ? error.message : String(error));
      return;
    }

    this.socket = socket;

    socket.onopen = () => {
      if (this.terminal) return;
      this.clearConnectTimer();
      const startFrame: Record<string, string | number> = {
        type: 'start',
        format: 'pcm16',
        sampleRate: options.sampleRate || 16_000,
        channels: 1,
      };
      const lang = options.language?.trim();
      if (lang && lang !== 'auto') {
        startFrame.language = lang;
      }
      socket.send(JSON.stringify(startFrame));
      if (this.pendingStop) {
        this.pendingStop = false;
        this.sendStopFrame();
      }
    };

    socket.onmessage = (event) => {
      if (this.terminal || typeof event.data !== 'string') return;
      let frame: ServerFrame;
      try {
        frame = JSON.parse(event.data) as ServerFrame;
      } catch {
        return;
      }
      switch (frame.type) {
        case 'ready':
          this.ready = true;
          this.flushPendingChunks();
          this.emit?.({ sessionId: this.sessionId, type: 'ready' });
          break;
        case 'partial':
          if (typeof frame.text === 'string' && frame.text.trim()) {
            this.emit?.({ sessionId: this.sessionId, type: 'partial', text: frame.text.trim() });
          }
          break;
        case 'final':
          if (typeof frame.text === 'string' && frame.text.trim()) {
            this.emit?.({ sessionId: this.sessionId, type: 'final', text: frame.text.trim() });
          }
          break;
        case 'done':
          this.complete(true);
          this.emit?.({ sessionId: this.sessionId, type: 'done' });
          break;
        case 'error':
          this.fail(
            typeof frame.code === 'string' && frame.code ? frame.code : 'SIDECAR_WS_ERROR',
            typeof frame.msg === 'string' ? frame.msg : 'Sidecar streaming error'
          );
          break;
        default:
          break;
      }
    };

    socket.onclose = () => {
      if (this.terminal) return;
      if (!this.ready) {
        this.onUnreachable?.(this.endpoint);
      }
      this.fail('SIDECAR_WS_INTERRUPTED', 'Sidecar WebSocket closed before completion');
    };

    socket.onerror = () => {
      if (this.terminal) return;
      if (!this.ready) {
        this.onUnreachable?.(this.endpoint);
      }
      this.fail('SIDECAR_WS_ERROR', 'Sidecar WebSocket error');
    };

    this.connectTimer = setTimeout(() => {
      if (!this.terminal) {
        this.onUnreachable?.(this.endpoint);
        this.fail('SIDECAR_WS_TIMEOUT', `Sidecar WebSocket connect timed out after ${this.connectTimeoutMs}ms`);
      }
    }, this.connectTimeoutMs);
  }

  pushChunk(pcm: Float32Array): boolean {
    if (this.terminal || this.stopSent || !this.socket) {
      return false;
    }
    if (pcm.length === 0) {
      return true;
    }
    const payload = encodeFloat32ToPcm16(pcm);
    if (this.ready && this.socket.readyState === WS_OPEN) {
      this.socket.send(payload);
    } else {
      this.pendingChunks.push(payload);
    }
    return true;
  }

  stop(): Promise<boolean> {
    if (this.terminal || this.stopSent || !this.socket) {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      this.resolveStop = resolve;
      if (this.socket && this.socket.readyState === WS_OPEN) {
        this.sendStopFrame();
      } else {
        this.pendingStop = true;
      }
    });
  }

  abort(): boolean {
    if (this.terminal) {
      return false;
    }
    this.complete(false);
    return true;
  }

  private sendStopFrame(): void {
    if (this.stopSent || !this.socket) return;
    this.stopSent = true;
    this.flushPendingChunks();
    this.socket.send(JSON.stringify({ type: 'stop' }));
    this.doneTimer = setTimeout(() => {
      if (!this.terminal) {
        this.fail('SIDECAR_WS_DONE_TIMEOUT', `No done/error within ${this.doneTimeoutMs}ms after stop`);
      }
    }, this.doneTimeoutMs);
  }

  private flushPendingChunks(): void {
    if (!this.socket || this.socket.readyState !== WS_OPEN) return;
    while (this.pendingChunks.length > 0) {
      const next = this.pendingChunks.shift();
      if (next) {
        this.socket.send(next);
      }
    }
  }

  private clearConnectTimer(): void {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private clearDoneTimer(): void {
    if (this.doneTimer !== null) {
      clearTimeout(this.doneTimer);
      this.doneTimer = null;
    }
  }

  private closeSocket(): void {
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    if (socket.readyState === WS_CONNECTING || socket.readyState === WS_OPEN) {
      try {
        socket.close();
      } catch {
        // Ignore close errors during teardown.
      }
    }
  }

  private complete(ok: boolean): void {
    this.terminal = true;
    this.clearConnectTimer();
    this.clearDoneTimer();
    this.pendingChunks = [];
    this.closeSocket();
    const resolve = this.resolveStop;
    this.resolveStop = null;
    resolve?.(ok);
  }

  private fail(code: string, msg: string): void {
    if (this.terminal) return;
    const emit = this.emit;
    const sessionId = this.sessionId;
    this.complete(false);
    emit?.({ sessionId, type: 'error', code, msg });
  }
}
