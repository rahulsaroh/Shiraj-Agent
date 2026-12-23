/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VoiceStreamEvent } from '@/common/voice/types';
import {
  resolveSidecarWsEndpoint,
  SidecarWsAdapter,
  type SidecarWebSocketLike,
} from '@/process/services/voice/SidecarWsAdapter';

class MockWebSocket implements SidecarWebSocketLike {
  readyState = 0; // CONNECTING
  binaryType = 'arraybuffer';
  sent: Array<string | ArrayBuffer | Uint8Array> = [];
  closed = false;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  send(data: string | ArrayBuffer | Uint8Array): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.readyState = 3; // CLOSED
  }

  open(): void {
    this.readyState = 1; // OPEN
    this.onopen?.({});
  }

  serverFrame(frame: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe('resolveSidecarWsEndpoint', () => {
  it('prefers explicit sidecarWsEndpoint and otherwise derives from sidecarEndpoint', () => {
    expect(
      resolveSidecarWsEndpoint({
        sidecarEndpoint: 'http://127.0.0.1:8178/inference',
        sidecarWsEndpoint: 'ws://127.0.0.1:9000/custom',
      })
    ).toBe('ws://127.0.0.1:9000/custom');

    expect(
      resolveSidecarWsEndpoint({
        sidecarEndpoint: 'https://asr.local:8443/v1/audio/transcriptions',
      })
    ).toBe('wss://asr.local:8443/stream');

    expect(resolveSidecarWsEndpoint({})).toBe('ws://127.0.0.1:8178/stream');
  });
});

describe('SidecarWsAdapter', () => {
  it('streams start JSON, buffers chunks before ready, emits partial/final/done on stop', async () => {
    const socket = new MockWebSocket();
    const events: VoiceStreamEvent[] = [];
    const adapter = new SidecarWsAdapter({
      endpoint: 'ws://127.0.0.1:8178/stream',
      createSocket: () => socket,
    });

    adapter.start({
      sessionId: 'ws-1',
      sampleRate: 16000,
      language: 'en',
      emit: (event) => events.push(event),
    });

    // Chunk pushed before open/ready is buffered and sent once ready arrives
    expect(adapter.pushChunk(new Float32Array([0.5, -0.5]))).toBe(true);
    expect(socket.sent).toHaveLength(0);

    socket.open();
    expect(JSON.parse(socket.sent[0] as string)).toEqual({
      type: 'start',
      format: 'pcm16',
      sampleRate: 16000,
      channels: 1,
      language: 'en',
    });
    expect(socket.sent).toHaveLength(1);

    socket.serverFrame({ type: 'ready' });
    expect(socket.sent[1]).toBeInstanceOf(ArrayBuffer);
    const pcmView = new DataView(socket.sent[1] as ArrayBuffer);
    expect(pcmView.getInt16(0, true)).toBe(Math.round(0.5 * 0x7fff));
    expect(pcmView.getInt16(2, true)).toBe(Math.round(-0.5 * 0x8000));

    socket.serverFrame({ type: 'partial', text: '  hello  ' });
    socket.serverFrame({ type: 'partial', text: 'hello world' });

    const stopPromise = adapter.stop();
    expect(JSON.parse(socket.sent[2] as string)).toEqual({ type: 'stop' });

    socket.serverFrame({ type: 'final', text: 'hello world.' });
    socket.serverFrame({ type: 'done' });

    expect(await stopPromise).toBe(true);
    expect(socket.closed).toBe(true);
    expect(events).toEqual([
      { sessionId: 'ws-1', type: 'ready' },
      { sessionId: 'ws-1', type: 'partial', text: 'hello' },
      { sessionId: 'ws-1', type: 'partial', text: 'hello world' },
      { sessionId: 'ws-1', type: 'final', text: 'hello world.' },
      { sessionId: 'ws-1', type: 'done' },
    ]);
  });

  it('triggers onUnreachable and emits error on connect timeout', () => {
    vi.useFakeTimers();
    const socket = new MockWebSocket();
    const onUnreachable = vi.fn();
    const events: VoiceStreamEvent[] = [];

    const adapter = new SidecarWsAdapter({
      endpoint: 'ws://127.0.0.1:8178/stream',
      connectTimeoutMs: 500,
      createSocket: () => socket,
      onUnreachable,
    });

    adapter.start({
      sessionId: 'ws-timeout',
      sampleRate: 16000,
      emit: (event) => events.push(event),
    });

    vi.advanceTimersByTime(500);
    expect(onUnreachable).toHaveBeenCalledWith('ws://127.0.0.1:8178/stream');
    expect(socket.closed).toBe(true);
    expect(events).toEqual([
      {
        sessionId: 'ws-timeout',
        type: 'error',
        code: 'SIDECAR_WS_TIMEOUT',
        msg: 'Sidecar WebSocket connect timed out after 500ms',
      },
    ]);
  });

  it('closes socket quietly on abort', () => {
    const socket = new MockWebSocket();
    const events: VoiceStreamEvent[] = [];
    const adapter = new SidecarWsAdapter({
      endpoint: 'ws://127.0.0.1:8178/stream',
      createSocket: () => socket,
    });

    adapter.start({
      sessionId: 'ws-abort',
      sampleRate: 16000,
      emit: (event) => events.push(event),
    });
    expect(adapter.abort()).toBe(true);
    expect(adapter.abort()).toBe(false);
    expect(socket.closed).toBe(true);
    expect(events).toEqual([]);
  });
});
