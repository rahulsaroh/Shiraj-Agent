/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { StreamingAsrAdapter, StreamingAsrStartOptions, VoiceStreamEventEmitter } from './StreamingAsrAdapter';

type LoadedModelLike = {
  createSession: () => SessionLike;
  dispose: () => void;
};

type SessionLike = {
  stream: (opts?: { commitPolicy?: string; language?: string }) => Promise<StreamLike>;
  dispose: () => void;
};

type StreamLike = {
  feed: (pcm: Float32Array) => Promise<unknown>;
  finalize: () => Promise<unknown>;
  text: { full?: string; committed: string; tentative: string };
  reset: () => void;
};

type TranscribeModuleLike = {
  TranscribeModel: {
    load: (modelPath: string) => Promise<LoadedModelLike>;
  };
};

let cachedModelPath: string | null = null;
let cachedModel: LoadedModelLike | null = null;
let cachedModelPromise: Promise<LoadedModelLike> | null = null;

async function loadTranscribeModule(): Promise<TranscribeModuleLike> {
  // Dynamic import keeps non-native test environments and bundler checks safe
  const mod = (await import('transcribe-cpp')) as unknown as TranscribeModuleLike;
  return mod;
}

/**
 * Load (or reuse) a cached native `transcribe-cpp` model instance.
 */
export async function getOrLoadTranscribeModel(
  modelPath: string,
  loader?: (path: string) => Promise<LoadedModelLike>
): Promise<LoadedModelLike> {
  if (cachedModel && cachedModelPath === modelPath) {
    return cachedModel;
  }
  if (cachedModelPromise && cachedModelPath === modelPath) {
    return await cachedModelPromise;
  }

  if (cachedModel && cachedModelPath !== modelPath) {
    try {
      cachedModel.dispose();
    } catch {
      // Ignore disposal errors when switching models
    }
    cachedModel = null;
  }

  cachedModelPath = modelPath;
  cachedModelPromise = (async () => {
    const model = loader
      ? await loader(modelPath)
      : await (await loadTranscribeModule()).TranscribeModel.load(modelPath);
    cachedModel = model;
    return model;
  })();

  try {
    return await cachedModelPromise;
  } catch (err) {
    if (cachedModelPath === modelPath) {
      cachedModelPath = null;
      cachedModelPromise = null;
    }
    throw err;
  }
}

export type TranscribeCppStreamingAdapterOptions = {
  modelPath: string;
  loadModel?: (modelPath: string) => Promise<LoadedModelLike>;
};

function extractStreamText(text: { full?: string; committed?: string; tentative?: string }): string {
  const combined = `${text.committed ?? ''}${text.tentative ?? ''}`.trim();
  const full = (text.full ?? '').trim();
  if (full.length > combined.length) {
    return full;
  }
  return combined || full;
}

function mergeChunks(chunks: Float32Array[]): Float32Array {
  if (chunks.length === 1) {
    return chunks[0];
  }
  let totalLength = 0;
  for (const chunk of chunks) {
    totalLength += chunk.length;
  }
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

/**
 * Real-time in-process streaming ASR adapter powered by Handy's official
 * `transcribe-cpp` native library (CPU + Vulkan GPU acceleration).
 *
 * Emits `partial` events immediately as speech chunks are fed using
 * `commitPolicy: "stable_prefix"` so words appear live as you speak.
 */
export class TranscribeCppStreamingAdapter implements StreamingAsrAdapter {
  readonly id = 'transcribe-cpp';

  private readonly modelPath: string;
  private readonly loadModel?: (modelPath: string) => Promise<LoadedModelLike>;

  private sessionId = '';
  private emit: VoiceStreamEventEmitter | null = null;
  private session: SessionLike | null = null;
  private stream: StreamLike | null = null;
  private queue: Float32Array[] = [];
  private draining = false;
  private ready = false;
  private stopped = false;
  private aborted = false;
  private lastPartial = '';
  private stopResolve: ((ok: boolean) => void) | null = null;

  constructor(options: TranscribeCppStreamingAdapterOptions) {
    this.modelPath = options.modelPath;
    this.loadModel = options.loadModel;
  }

  async start(options: StreamingAsrStartOptions): Promise<void> {
    this.sessionId = options.sessionId;
    this.emit = options.emit;
    this.stopped = false;
    this.aborted = false;
    this.lastPartial = '';

    try {
      const model = await getOrLoadTranscribeModel(this.modelPath, this.loadModel);
      if (this.aborted) {
        return;
      }
      const session = model.createSession();
      this.session = session;
      const lang = options.language?.trim() || 'auto';
      const stream = await session.stream({
        commitPolicy: 'stable_prefix',
        language: lang,
      });
      if (this.aborted) {
        stream.reset();
        session.dispose();
        return;
      }
      this.stream = stream;
      this.ready = true;
      this.emit?.({ sessionId: this.sessionId, type: 'ready' });
      void this.drain();
    } catch (err) {
      if (this.aborted) {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.emit?.({ sessionId: this.sessionId, type: 'error', code: 'transcribe_cpp_init_failed', msg });
      this.cleanup();
      this.stopResolve?.(false);
      this.stopResolve = null;
    }
  }

  pushChunk(pcm: Float32Array): boolean {
    if (this.aborted || this.stopped || pcm.length === 0) {
      return false;
    }
    const copy = new Float32Array(pcm.length);
    copy.set(pcm);
    this.queue.push(copy);
    if (this.ready && !this.draining) {
      void this.drain();
    }
    return true;
  }

  private async drain(): Promise<void> {
    if (this.draining || !this.stream || this.aborted) {
      return;
    }
    this.draining = true;
    try {
      while (this.queue.length > 0 && !this.aborted && this.stream) {
        // Coalesce all queued PCM frames into a single contiguous feed() call so
        // fast 42ms mic callbacks never build an unbounded backlog behind inference.
        const pending = this.queue.splice(0);
        const batch = mergeChunks(pending);
        if (batch.length === 0) continue;
        await this.stream.feed(batch);
        const combined = extractStreamText(this.stream.text);
        if (combined && combined !== this.lastPartial) {
          this.lastPartial = combined;
          this.emit?.({
            sessionId: this.sessionId,
            type: 'partial',
            text: combined,
          });
        }
      }

      if (this.stopped && !this.aborted && this.stream) {
        await this.stream.finalize();
        const extracted = extractStreamText(this.stream.text);
        const finalText = extracted.length >= this.lastPartial.length ? extracted : this.lastPartial;
        if (finalText) {
          this.emit?.({ sessionId: this.sessionId, type: 'final', text: finalText });
        }
        this.emit?.({ sessionId: this.sessionId, type: 'done' });
        this.cleanup();
        this.stopResolve?.(true);
        this.stopResolve = null;
      }
    } catch (err) {
      if (!this.aborted) {
        const msg = err instanceof Error ? err.message : String(err);
        this.emit?.({ sessionId: this.sessionId, type: 'error', code: 'transcribe_cpp_stream_failed', msg });
      }
      this.cleanup();
      this.stopResolve?.(false);
      this.stopResolve = null;
    } finally {
      this.draining = false;
      if (!this.aborted && this.stream && (this.queue.length > 0 || this.stopped)) {
        void this.drain();
      }
    }
  }

  async stop(): Promise<boolean> {
    if (this.aborted || this.stopped) {
      return false;
    }
    this.stopped = true;
    if (!this.ready || !this.stream) {
      this.cleanup();
      return false;
    }
    return await new Promise<boolean>((resolve) => {
      this.stopResolve = resolve;
      if (!this.draining) {
        void this.drain();
      }
    });
  }

  abort(): boolean {
    if (this.aborted) {
      return false;
    }
    this.aborted = true;
    this.queue = [];
    this.cleanup();
    this.stopResolve?.(false);
    this.stopResolve = null;
    return true;
  }

  private cleanup(): void {
    if (this.stream) {
      try {
        this.stream.reset();
      } catch {
        // Ignore cleanup errors
      }
      this.stream = null;
    }
    if (this.session) {
      try {
        this.session.dispose();
      } catch {
        // Ignore cleanup errors
      }
      this.session = null;
    }
    this.ready = false;
  }
}
