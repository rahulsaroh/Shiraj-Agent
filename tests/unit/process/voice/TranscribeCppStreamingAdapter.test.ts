/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import type { VoiceStreamEvent } from '@/common/voice/types';
import { TranscribeCppStreamingAdapter } from '@/process/services/voice/TranscribeCppStreamingAdapter';

describe('TranscribeCppStreamingAdapter', () => {
  it('streams live partial events and finalizes cleanly using stable_prefix', async () => {
    let textState = { committed: '', tentative: '' };
    const feed = vi.fn(async () => {
      if (!textState.committed) {
        textState = { committed: 'open ', tentative: 'chrome' };
      } else {
        textState = { committed: 'open chrome ', tentative: 'now' };
      }
      return textState;
    });
    const finalize = vi.fn(async () => {
      textState = { committed: 'open chrome now', tentative: '' };
      return textState;
    });
    const reset = vi.fn();
    const dispose = vi.fn();

    const stream = {
      feed,
      finalize,
      reset,
      get text() {
        return textState;
      },
    };
    const session = {
      stream: vi.fn(async () => stream),
      dispose,
    };
    const loadModel = vi.fn(async () => ({
      createSession: () => session,
      dispose: vi.fn(),
    }));

    const adapter = new TranscribeCppStreamingAdapter({
      modelPath: '/fake/nemotron-3.5-asr-streaming-0.6b-Q8_0.gguf',
      loadModel,
    });

    const events: VoiceStreamEvent[] = [];
    await adapter.start({
      sessionId: 'sess-1',
      sampleRate: 16_000,
      language: 'en-US',
      emit: (e) => events.push(e),
    });

    expect(loadModel).toHaveBeenCalledWith('/fake/nemotron-3.5-asr-streaming-0.6b-Q8_0.gguf');
    expect(session.stream).toHaveBeenCalledWith({ commitPolicy: 'stable_prefix', language: 'en-US' });

    adapter.pushChunk(new Float32Array([0.1, 0.2]));
    adapter.pushChunk(new Float32Array([0.3, 0.4]));
    const stopped = await adapter.stop();

    expect(stopped).toBe(true);
    expect(events.map((e) => e.type)).toEqual(['ready', 'partial', 'partial', 'final', 'done']);
    expect(events[1].text).toBe('open chrome');
    expect(events[2].text).toBe('open chrome now');
    expect(events[3].text).toBe('open chrome now');
    expect(reset).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('coalesces queued PCM frames into a single feed batch to prevent backlog stalls', async () => {
    let textState = { committed: '', tentative: '' };
    let releaseFirstFeed!: () => void;
    const firstFeedGate = new Promise<void>((resolve) => {
      releaseFirstFeed = resolve;
    });
    const receivedSizes: number[] = [];

    const feed = vi.fn(async (pcm: Float32Array) => {
      receivedSizes.push(pcm.length);
      if (receivedSizes.length === 1) {
        await firstFeedGate;
        textState = { committed: 'hello ', tentative: 'world' };
      } else {
        textState = { committed: 'hello world ', tentative: 'testing' };
      }
      return textState;
    });
    const finalize = vi.fn(async () => {
      textState = { committed: 'hello world testing', tentative: '' };
      return textState;
    });

    const adapter = new TranscribeCppStreamingAdapter({
      modelPath: '/fake/model.gguf',
      loadModel: vi.fn(async () => ({
        createSession: () => ({
          stream: vi.fn(async () => ({
            feed,
            finalize,
            reset: vi.fn(),
            get text() {
              return textState;
            },
          })),
          dispose: vi.fn(),
        }),
        dispose: vi.fn(),
      })),
    });

    const events: VoiceStreamEvent[] = [];
    await adapter.start({
      sessionId: 'sess-batch',
      sampleRate: 16_000,
      language: 'en-US',
      emit: (e) => events.push(e),
    });

    adapter.pushChunk(new Float32Array(2));
    adapter.pushChunk(new Float32Array(3));
    adapter.pushChunk(new Float32Array(4));
    adapter.pushChunk(new Float32Array(5));
    releaseFirstFeed();

    const stopped = await adapter.stop();
    expect(stopped).toBe(true);
    expect(receivedSizes).toEqual([2, 12]);
    expect(events.at(-2)).toMatchObject({ type: 'final', text: 'hello world testing' });
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });
});
