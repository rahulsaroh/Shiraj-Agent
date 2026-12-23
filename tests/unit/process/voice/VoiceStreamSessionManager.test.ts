/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_VOICE_SETTINGS, type VoiceStreamEvent } from '@/common/voice/types';
import { VoiceStreamSessionManager } from '@/process/services/voice/VoiceStreamSessionManager';

describe('VoiceStreamSessionManager', () => {
  it('emits ready -> final -> done and concatenates Float32Array + ArrayBuffer chunks', async () => {
    const transcribe = vi.fn().mockResolvedValue({ text: '  hello world  ', durationMs: 12, model: 'test' });
    const probeSidecarInBackground = vi.fn();
    const manager = new VoiceStreamSessionManager({ transcribe, probeSidecarInBackground }, () => ({
      ...DEFAULT_VOICE_SETTINGS,
      sttEngine: 'handy',
    }));

    const events: VoiceStreamEvent[] = [];
    const { sessionId } = manager.startSession({ sessionId: 's-1', sampleRate: 16000 }, (event) => {
      events.push(event);
    });

    expect(sessionId).toBe('s-1');
    expect(probeSidecarInBackground).toHaveBeenCalledTimes(1);
    expect(manager.activeSessionCount).toBe(1);

    const chunk1 = new Float32Array([0.1, 0.2]);
    const chunk2 = new Float32Array([0.3, 0.4]);
    expect(manager.pushChunk({ sessionId, pcm: chunk1 })).toBe(true);
    expect(manager.pushChunk({ sessionId, pcm: chunk2.buffer.slice(0) })).toBe(true);

    const completed = await manager.stopSession(sessionId);
    expect(completed).toBe(true);
    expect(manager.activeSessionCount).toBe(0);

    expect(transcribe).toHaveBeenCalledTimes(1);
    const passedAudio = transcribe.mock.calls[0][0].audio as Float32Array;
    expect(Array.from(passedAudio)).toEqual(Array.from(new Float32Array([0.1, 0.2, 0.3, 0.4])));

    expect(events).toEqual([
      { sessionId: 's-1', type: 'ready' },
      { sessionId: 's-1', type: 'final', text: 'hello world' },
      { sessionId: 's-1', type: 'done' },
    ]);
  });

  it('emits ready -> done without final when transcript is empty', async () => {
    const transcribe = vi.fn().mockResolvedValue({ text: '   ', durationMs: 5, model: 'test' });
    const manager = new VoiceStreamSessionManager({ transcribe }, () => ({
      ...DEFAULT_VOICE_SETTINGS,
      sttEngine: 'local',
    }));

    const events: VoiceStreamEvent[] = [];
    const { sessionId } = manager.startSession(undefined, (event) => events.push(event));
    await manager.stopSession(sessionId);

    expect(events).toEqual([
      { sessionId, type: 'ready' },
      { sessionId, type: 'done' },
    ]);
  });

  it('emits error event when transcription fails', async () => {
    const transcribe = vi.fn().mockRejectedValue(new Error('worker boom'));
    const manager = new VoiceStreamSessionManager({ transcribe }, () => ({
      ...DEFAULT_VOICE_SETTINGS,
      sttEngine: 'local',
    }));

    const events: VoiceStreamEvent[] = [];
    const { sessionId } = manager.startSession({ sessionId: 'err-1' }, (event) => events.push(event));
    const ok = await manager.stopSession(sessionId);

    expect(ok).toBe(false);
    expect(events).toEqual([
      { sessionId: 'err-1', type: 'ready' },
      {
        sessionId: 'err-1',
        type: 'error',
        code: 'VOICE_STREAM_TRANSCRIBE_FAILED',
        msg: 'worker boom',
      },
    ]);
  });

  it('ignores chunks after abort and handles duplicate sessionId cleanly', async () => {
    const transcribe = vi.fn().mockResolvedValue({ text: 'ignored', durationMs: 5, model: 'test' });
    const manager = new VoiceStreamSessionManager({ transcribe }, () => ({
      ...DEFAULT_VOICE_SETTINGS,
      sttEngine: 'local',
    }));

    const events: VoiceStreamEvent[] = [];
    manager.startSession({ sessionId: 'dup' }, (event) => events.push(event));
    expect(manager.abortSession('dup')).toBe(true);
    expect(manager.pushChunk({ sessionId: 'dup', pcm: new Float32Array([0.1]) })).toBe(false);
    expect(await manager.stopSession('dup')).toBe(false);
    expect(transcribe).not.toHaveBeenCalled();

    manager.startSession({ sessionId: 'dup' }, (event) => events.push(event));
    manager.startSession({ sessionId: 'dup' }, (event) => events.push(event));
    expect(manager.activeSessionCount).toBe(1);
    manager.disposeAll();
    expect(manager.activeSessionCount).toBe(0);
  });

  it('emits rolling-window partial transcripts and deduplicates unchanged text', async () => {
    const flush = async () => {
      for (let i = 0; i < 5; i++) {
        await Promise.resolve();
      }
    };
    const transcribe = vi
      .fn()
      .mockResolvedValueOnce({ text: '  hello  ', durationMs: 5, model: 'test' })
      .mockResolvedValueOnce({ text: 'hello', durationMs: 5, model: 'test' })
      .mockResolvedValueOnce({ text: 'hello world', durationMs: 5, model: 'test' });
    const manager = new VoiceStreamSessionManager(
      { transcribe },
      () => ({ ...DEFAULT_VOICE_SETTINGS, sttEngine: 'local' }),
      { enablePartials: true, minPartialSamples: 4, partialIntervalMs: 0 }
    );

    const events: VoiceStreamEvent[] = [];
    const { sessionId } = manager.startSession({ sessionId: 'p-1' }, (event) => events.push(event));

    // Below minPartialSamples — no partial yet
    manager.pushChunk({ sessionId, pcm: new Float32Array([0.1, 0.2]) });
    expect(transcribe).not.toHaveBeenCalled();

    // First partial ("hello")
    manager.pushChunk({ sessionId, pcm: new Float32Array([0.3, 0.4]) });
    await flush();

    // Second partial returns same text ("hello") — suppressed
    manager.pushChunk({ sessionId, pcm: new Float32Array([0.5]) });
    await flush();

    // Third partial returns updated text ("hello world")
    manager.pushChunk({ sessionId, pcm: new Float32Array([0.6]) });
    await flush();

    expect(events).toEqual([
      { sessionId: 'p-1', type: 'ready' },
      { sessionId: 'p-1', type: 'partial', text: 'hello' },
      { sessionId: 'p-1', type: 'partial', text: 'hello world' },
    ]);
  });

  it('enforces non-overlapping in-flight guard for partial inference', async () => {
    let resolveFirst!: (value: { text: string; durationMs: number; model: string }) => void;
    const firstPromise = new Promise<{ text: string; durationMs: number; model: string }>((resolve) => {
      resolveFirst = resolve;
    });
    const transcribe = vi
      .fn()
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce({ text: 'second partial', durationMs: 5, model: 'test' });

    const manager = new VoiceStreamSessionManager(
      { transcribe },
      () => ({ ...DEFAULT_VOICE_SETTINGS, sttEngine: 'local' }),
      { enablePartials: true, minPartialSamples: 2, partialIntervalMs: 0 }
    );

    const events: VoiceStreamEvent[] = [];
    const { sessionId } = manager.startSession({ sessionId: 'guard-1' }, (event) => events.push(event));

    manager.pushChunk({ sessionId, pcm: new Float32Array([0.1, 0.2]) });
    expect(transcribe).toHaveBeenCalledTimes(1);

    // Pushing more chunks while first partial is in flight must not overlap
    manager.pushChunk({ sessionId, pcm: new Float32Array([0.3, 0.4]) });
    manager.pushChunk({ sessionId, pcm: new Float32Array([0.5, 0.6]) });
    expect(transcribe).toHaveBeenCalledTimes(1);

    resolveFirst({ text: 'first partial', durationMs: 5, model: 'test' });
    await firstPromise;
    await Promise.resolve();
    await Promise.resolve();

    // Next chunk after completion starts the second partial
    manager.pushChunk({ sessionId, pcm: new Float32Array([0.7, 0.8]) });
    await Promise.resolve();
    await Promise.resolve();

    expect(transcribe).toHaveBeenCalledTimes(2);
    expect(events).toEqual([
      { sessionId: 'guard-1', type: 'ready' },
      { sessionId: 'guard-1', type: 'partial', text: 'first partial' },
      { sessionId: 'guard-1', type: 'partial', text: 'second partial' },
    ]);
  });

  it('suppresses stale partial results that resolve after stop or abort', async () => {
    let resolveStopPartial!: (value: { text: string; durationMs: number; model: string }) => void;
    let resolveAbortPartial!: (value: { text: string; durationMs: number; model: string }) => void;

    const stopPartialPromise = new Promise<{ text: string; durationMs: number; model: string }>((resolve) => {
      resolveStopPartial = resolve;
    });
    const abortPartialPromise = new Promise<{ text: string; durationMs: number; model: string }>((resolve) => {
      resolveAbortPartial = resolve;
    });

    const transcribe = vi
      .fn()
      .mockReturnValueOnce(stopPartialPromise)
      .mockResolvedValueOnce({ text: 'final text', durationMs: 5, model: 'test' })
      .mockReturnValueOnce(abortPartialPromise);

    const manager = new VoiceStreamSessionManager(
      { transcribe },
      () => ({ ...DEFAULT_VOICE_SETTINGS, sttEngine: 'local' }),
      { enablePartials: true, minPartialSamples: 2, partialIntervalMs: 0 }
    );

    const stopEvents: VoiceStreamEvent[] = [];
    manager.startSession({ sessionId: 'stop-race' }, (event) => stopEvents.push(event));
    manager.pushChunk({ sessionId: 'stop-race', pcm: new Float32Array([0.1, 0.2]) });

    const stopDone = manager.stopSession('stop-race');
    resolveStopPartial({ text: 'stale after stop', durationMs: 5, model: 'test' });
    await stopDone;
    await Promise.resolve();

    expect(stopEvents).toEqual([
      { sessionId: 'stop-race', type: 'ready' },
      { sessionId: 'stop-race', type: 'final', text: 'final text' },
      { sessionId: 'stop-race', type: 'done' },
    ]);

    const abortEvents: VoiceStreamEvent[] = [];
    manager.startSession({ sessionId: 'abort-race' }, (event) => abortEvents.push(event));
    manager.pushChunk({ sessionId: 'abort-race', pcm: new Float32Array([0.1, 0.2]) });
    manager.abortSession('abort-race');
    resolveAbortPartial({ text: 'stale after abort', durationMs: 5, model: 'test' });
    await abortPartialPromise;
    await Promise.resolve();

    expect(abortEvents).toEqual([{ sessionId: 'abort-race', type: 'ready' }]);
  });

  it('skips partial inference when enablePartials is false', async () => {
    const transcribe = vi.fn().mockResolvedValue({ text: 'final only', durationMs: 5, model: 'test' });
    const manager = new VoiceStreamSessionManager(
      { transcribe },
      () => ({ ...DEFAULT_VOICE_SETTINGS, sttEngine: 'local' }),
      { enablePartials: false, minPartialSamples: 1, partialIntervalMs: 0 }
    );

    const events: VoiceStreamEvent[] = [];
    manager.startSession({ sessionId: 'no-partials' }, (event) => events.push(event));
    manager.pushChunk({ sessionId: 'no-partials', pcm: new Float32Array([0.1, 0.2, 0.3]) });
    expect(transcribe).not.toHaveBeenCalled();

    await manager.stopSession('no-partials');
    expect(events).toEqual([
      { sessionId: 'no-partials', type: 'ready' },
      { sessionId: 'no-partials', type: 'final', text: 'final only' },
      { sessionId: 'no-partials', type: 'done' },
    ]);
  });

  it('selects SidecarWsAdapter when WS probe confirms reachable and falls back when unreachable', async () => {
    const mockSocket = {
      readyState: 0,
      binaryType: 'arraybuffer',
      sent: [] as Array<string | ArrayBuffer | Uint8Array>,
      onopen: null as ((event: unknown) => void) | null,
      onmessage: null as ((event: { data: unknown }) => void) | null,
      onclose: null as ((event: unknown) => void) | null,
      onerror: null as ((event: unknown) => void) | null,
      send(data: string | ArrayBuffer | Uint8Array) {
        this.sent.push(data);
      },
      close() {
        this.readyState = 3;
      },
    };
    const transcribe = vi.fn().mockResolvedValue({ text: 'fallback local', durationMs: 5, model: 'test' });
    const probeWsReachable = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    const manager = new VoiceStreamSessionManager(
      { transcribe },
      () => ({ ...DEFAULT_VOICE_SETTINGS, sttEngine: 'sidecar', sidecarWsEndpoint: 'ws://127.0.0.1:8178/stream' }),
      { probeWsReachable, createWebSocket: () => mockSocket, enablePartials: false, wsBackoffMs: 0 }
    );

    // First session: unprobed -> immediate fallback (0ms stall) to LocalWhisperRollingAdapter
    const fallbackEvents: VoiceStreamEvent[] = [];
    manager.startSession({ sessionId: 'fb-1' }, (event) => fallbackEvents.push(event));
    await manager.stopSession('fb-1');
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(fallbackEvents).toEqual([
      { sessionId: 'fb-1', type: 'ready' },
      { sessionId: 'fb-1', type: 'final', text: 'fallback local' },
      { sessionId: 'fb-1', type: 'done' },
    ]);

    // Trigger background probe returning true
    manager.probeSidecarWsInBackground('ws://127.0.0.1:8178/stream');
    await Promise.resolve();
    await Promise.resolve();

    // Next session: WS confirmed reachable -> uses SidecarWsAdapter
    const wsEvents: VoiceStreamEvent[] = [];
    manager.startSession({ sessionId: 'ws-live' }, (event) => wsEvents.push(event));
    mockSocket.readyState = 1;
    mockSocket.onopen?.({});
    mockSocket.onmessage?.({ data: JSON.stringify({ type: 'ready' }) });
    mockSocket.onmessage?.({ data: JSON.stringify({ type: 'partial', text: 'live word' }) });
    const stopWs = manager.stopSession('ws-live');
    mockSocket.onmessage?.({ data: JSON.stringify({ type: 'final', text: 'live word.' }) });
    mockSocket.onmessage?.({ data: JSON.stringify({ type: 'done' }) });
    await stopWs;

    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(wsEvents).toEqual([
      { sessionId: 'ws-live', type: 'ready' },
      { sessionId: 'ws-live', type: 'partial', text: 'live word' },
      { sessionId: 'ws-live', type: 'final', text: 'live word.' },
      { sessionId: 'ws-live', type: 'done' },
    ]);
  });

  it('seamlessly falls back to LocalWhisperRollingAdapter if SidecarWsAdapter dies before ready', async () => {
    const mockSocket = {
      readyState: 0,
      binaryType: 'arraybuffer',
      sent: [] as Array<string | ArrayBuffer | Uint8Array>,
      onopen: null as ((event: unknown) => void) | null,
      onmessage: null as ((event: { data: unknown }) => void) | null,
      onclose: null as ((event: unknown) => void) | null,
      onerror: null as ((event: unknown) => void) | null,
      send(data: string | ArrayBuffer | Uint8Array) {
        this.sent.push(data);
      },
      close() {
        this.readyState = 3;
      },
    };
    const transcribe = vi.fn().mockResolvedValue({ text: 'replayed audio', durationMs: 5, model: 'test' });
    const probeWsReachable = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);

    const manager = new VoiceStreamSessionManager(
      { transcribe },
      () => ({ ...DEFAULT_VOICE_SETTINGS, sttEngine: 'handy', sidecarWsEndpoint: 'ws://127.0.0.1:8178/stream' }),
      { probeWsReachable, createWebSocket: () => mockSocket, enablePartials: false }
    );

    manager.probeSidecarWsInBackground('ws://127.0.0.1:8178/stream');
    await Promise.resolve();
    await Promise.resolve();

    const events: VoiceStreamEvent[] = [];
    manager.startSession({ sessionId: 'ws-die' }, (event) => events.push(event));
    manager.pushChunk({ sessionId: 'ws-die', pcm: new Float32Array([0.1, 0.2, 0.3]) });

    // Sidecar drops before sending `ready`
    mockSocket.onclose?.({});
    await manager.stopSession('ws-die');

    expect(transcribe).toHaveBeenCalledTimes(1);
    const replayed = transcribe.mock.calls[0][0].audio as Float32Array;
    expect(Array.from(replayed)).toEqual(Array.from(new Float32Array([0.1, 0.2, 0.3])));
    expect(events).toEqual([
      { sessionId: 'ws-die', type: 'ready' },
      { sessionId: 'ws-die', type: 'final', text: 'replayed audio' },
      { sessionId: 'ws-die', type: 'done' },
    ]);
  });
});
