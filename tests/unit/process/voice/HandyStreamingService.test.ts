/**
 * @vitest-environment node
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HandyStreamingService,
  resolveHandySelectedModel,
  type HandyStreamEvent,
} from '@process/services/voice/HandyStreamingService';

describe('resolveHandySelectedModel', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handy-stream-cfg-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('reads selected GGUF model and language read-only and finds local file', () => {
    const modelsDir = path.join(tempDir, 'models');
    fs.mkdirSync(modelsDir, { recursive: true });
    const ggufPath = path.join(modelsDir, 'nemotron-3.5-asr-streaming-0.6b-Q8_0.gguf');
    fs.writeFileSync(ggufPath, 'gguf');
    fs.writeFileSync(
      path.join(tempDir, 'settings_store.json'),
      JSON.stringify({
        settings: {
          selected_model:
            'handy-computer/nemotron-3.5-asr-streaming-0.6b-gguf/nemotron-3.5-asr-streaming-0.6b-Q8_0.gguf',
          selected_language: 'en',
        },
      })
    );

    const cfg = resolveHandySelectedModel({ dataDir: tempDir, hfCacheDir: path.join(tempDir, 'empty-hf') });
    expect(cfg.language).toBe('en');
    expect(cfg.modelPath).toBe(ggufPath);
    expect(cfg.accelerator).toBe('auto');
  });

  it('reads Handy transcribe_accelerator preference read-only', () => {
    const modelsDir = path.join(tempDir, 'models');
    fs.mkdirSync(modelsDir, { recursive: true });
    fs.writeFileSync(path.join(modelsDir, 'nemotron.gguf'), 'gguf');
    fs.writeFileSync(
      path.join(tempDir, 'settings_store.json'),
      JSON.stringify({
        settings: {
          selected_model: 'handy-computer/repo/nemotron.gguf',
          selected_language: 'en',
          transcribe_accelerator: 'vulkan',
        },
      })
    );

    const cfg = resolveHandySelectedModel({ dataDir: tempDir, hfCacheDir: path.join(tempDir, 'empty-hf') });
    expect(cfg.accelerator).toBe('vulkan');
  });

  it('fails explicitly when selected model is not a streaming GGUF', () => {
    fs.writeFileSync(
      path.join(tempDir, 'settings_store.json'),
      JSON.stringify({ settings: { selected_model: 'whisper-large-v3-turbo', selected_language: 'en' } })
    );
    expect(() => resolveHandySelectedModel({ dataDir: tempDir })).toThrow('not a streaming GGUF model');
  });

  it('fails explicitly when selected GGUF file is missing locally', () => {
    fs.writeFileSync(
      path.join(tempDir, 'settings_store.json'),
      JSON.stringify({
        settings: { selected_model: 'handy-computer/repo/missing-model.gguf', selected_language: 'en' },
      })
    );
    expect(() => resolveHandySelectedModel({ dataDir: tempDir, hfCacheDir: path.join(tempDir, 'empty-hf') })).toThrow(
      'was not found locally'
    );
  });
});

describe('HandyStreamingService', () => {
  it('streams numbered PCM chunks, emits live partials, finalizes once, and cleans up', async () => {
    let textState = { committed: '', tentative: '' };
    const feed = vi.fn(async () => {
      if (!textState.committed) {
        textState = { committed: 'hello ', tentative: 'world' };
      } else {
        textState = { committed: 'hello world ', tentative: 'live' };
      }
      return textState;
    });
    const finalize = vi.fn(async () => {
      textState = { committed: 'hello world live', tentative: '' };
      return textState;
    });
    const reset = vi.fn();
    const dispose = vi.fn();
    const streamFn = vi.fn(async () => ({
      feed,
      finalize,
      reset,
      get text() {
        return textState;
      },
    }));

    const service = new HandyStreamingService({
      readSelectedConfig: () => ({
        selectedModel: 'nemotron.gguf',
        language: 'en',
        modelPath: '/fake/nemotron.gguf',
      }),
      loadModel: vi.fn(async () => ({
        capabilities: { supportsStreaming: true },
        backend: 'Vulkan1',
        createSession: () => ({
          stream: streamFn,
          dispose,
        }),
        dispose: vi.fn(),
      })),
    });

    const events: HandyStreamEvent[] = [];
    const startRes = await service.start({ sessionId: 'sess-1', ownerId: 7 }, (e) => events.push(e));
    expect(startRes.backend).toBe('Vulkan1');
    expect(streamFn).toHaveBeenCalledWith({ commitPolicy: 'auto', language: 'en' });

    // Out-of-order / wrong-owner chunks rejected safely
    expect(service.pushChunk({ sessionId: 'sess-1', seq: 0, pcm: new Float32Array(10), ownerId: 99 })).toBe(false);
    expect(service.pushChunk({ sessionId: 'sess-1', seq: 0, pcm: new Float32Array(160), ownerId: 7 })).toBe(true);
    expect(service.pushChunk({ sessionId: 'sess-1', seq: 0, pcm: new Float32Array(160), ownerId: 7 })).toBe(false);
    expect(service.pushChunk({ sessionId: 'sess-1', seq: 1, pcm: new Float32Array(160), ownerId: 7 })).toBe(true);

    // Wrong owner cannot cancel or finalize
    expect(service.cancel('sess-1', 99)).toBe(false);
    await expect(service.finalize('sess-1', 99)).rejects.toThrow('another window');

    const finalRes = await service.finalize('sess-1', 7);
    expect(finalRes.text).toBe('hello world live');
    expect(events.map((e) => e.type)).toEqual(['ready', 'partial', 'partial', 'final', 'done']);
    expect(events[1]).toMatchObject({ type: 'partial', text: 'hello world' });
    expect(reset).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('rejects non-streaming models explicitly without silent fallback', async () => {
    const service = new HandyStreamingService({
      readSelectedConfig: () => ({
        selectedModel: 'offline-only.gguf',
        language: 'en',
        modelPath: '/fake/offline-only.gguf',
      }),
      loadModel: vi.fn(async () => ({
        capabilities: { supportsStreaming: false },
        createSession: () => ({ stream: vi.fn(), dispose: vi.fn() }),
        dispose: vi.fn(),
      })),
    });

    await expect(service.start({ sessionId: 'sess-nostream', ownerId: 1 }, vi.fn())).rejects.toThrow(
      'does not support live streaming'
    );
  });

  it('rejects oversized streaming chunks', async () => {
    const service = new HandyStreamingService({
      readSelectedConfig: () => ({
        selectedModel: 'nemotron.gguf',
        language: 'en',
        modelPath: '/fake/nemotron.gguf',
      }),
      loadModel: vi.fn(async () => ({
        capabilities: { supportsStreaming: true },
        createSession: () => ({
          stream: vi.fn(async () => ({
            feed: vi.fn(),
            finalize: vi.fn(),
            reset: vi.fn(),
            text: { committed: '', tentative: '' },
          })),
          dispose: vi.fn(),
        }),
        dispose: vi.fn(),
      })),
    });

    await service.start({ sessionId: 'sess-bound', ownerId: 1 }, vi.fn());
    expect(() =>
      service.pushChunk({ sessionId: 'sess-bound', seq: 0, pcm: new Float32Array(16_000 * 6), ownerId: 1 })
    ).toThrow('exceeds maximum allowed size');
    service.cancel('sess-bound', 1);
  });

  it('handles cancel() while start() is awaiting model load without leaking session', async () => {
    let resolveLoad!: (model: {
      capabilities: { supportsStreaming: boolean };
      createSession: () => { stream: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> };
      dispose: ReturnType<typeof vi.fn>;
    }) => void;
    const disposeModel = vi.fn();
    const createSession = vi.fn();

    const service = new HandyStreamingService({
      readSelectedConfig: () => ({
        selectedModel: 'nemotron.gguf',
        language: 'en',
        modelPath: '/fake/nemotron.gguf',
        accelerator: 'vulkan',
      }),
      loadModel: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveLoad = resolve;
          })
      ),
    });

    const startPromise = service.start({ sessionId: 'sess-pending', ownerId: 42 }, vi.fn());
    // Wrong owner cannot cancel pending start
    expect(service.cancel('sess-pending', 99)).toBe(false);
    // Real owner cancels before loadModel resolves
    expect(service.cancel('sess-pending', 42)).toBe(true);

    resolveLoad({
      capabilities: { supportsStreaming: true },
      createSession,
      dispose: disposeModel,
    });

    await expect(startPromise).rejects.toThrow('cancelled');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('keeps model A alive while session A holds a lease during switch to model B', async () => {
    let activeModelPath = '/fake/model-a.gguf';
    const disposeA = vi.fn();
    const disposeB = vi.fn();

    const loadModel = vi.fn(async (modelPath: string, opts?: { backend?: string }) => {
      if (modelPath.includes('model-a')) {
        expect(opts).toEqual({ backend: 'vulkan' });
      }
      return {
        capabilities: { supportsStreaming: true },
        backend: modelPath.includes('model-a') ? 'Vulkan1' : 'CPU',
        createSession: () => ({
          stream: vi.fn(async () => ({
            feed: vi.fn(),
            finalize: vi.fn(),
            reset: vi.fn(),
            text: { committed: 'ok', tentative: '' },
          })),
          dispose: vi.fn(),
        }),
        dispose: modelPath.includes('model-a') ? disposeA : disposeB,
      };
    });

    const service = new HandyStreamingService({
      readSelectedConfig: () => ({
        selectedModel: path.basename(activeModelPath),
        language: 'en',
        modelPath: activeModelPath,
        accelerator: 'vulkan',
      }),
      loadModel,
    });

    await service.start({ sessionId: 'sess-a', ownerId: 1 }, vi.fn());
    activeModelPath = '/fake/model-b.gguf';
    await service.start({ sessionId: 'sess-b', ownerId: 2 }, vi.fn());

    // Model A must NOT be disposed while session A is still active
    expect(disposeA).not.toHaveBeenCalled();
    expect(disposeB).not.toHaveBeenCalled();

    await service.finalize('sess-a', 1);
    // Now that session A released its lease, model A is safely disposed
    expect(disposeA).toHaveBeenCalledTimes(1);
    expect(disposeB).not.toHaveBeenCalled();

    service.disposeAll();
    expect(disposeB).toHaveBeenCalledTimes(1);
  });
});
