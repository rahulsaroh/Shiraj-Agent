/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type HandyStreamEvent =
  | { sessionId: string; type: 'ready'; model: string }
  | { sessionId: string; type: 'partial'; text: string; model: string }
  | { sessionId: string; type: 'final'; text: string; model: string }
  | { sessionId: string; type: 'done'; model: string }
  | { sessionId: string; type: 'error'; code: string; message: string; model?: string };

export type HandyStreamStartRequest = {
  sessionId: string;
  ownerId?: number;
};

export type HandyStreamStartResult = {
  sessionId: string;
  model: string;
  modelPath: string;
  language: string;
  backend?: string;
};

export type HandyStreamChunkRequest = {
  sessionId: string;
  seq: number;
  pcm: Float32Array | ArrayBuffer | number[];
  ownerId?: number;
};

export type HandyStreamFinalizeResult = {
  sessionId: string;
  text: string;
  model: string;
  backend?: string;
  durationMs: number;
};

export type HandyAccelerator = 'auto' | 'cpu' | 'cpu_accel' | 'cuda' | 'rocm' | 'vulkan' | 'metal';

export type HandySelectedModelConfig = {
  selectedModel: string;
  language: string;
  modelPath: string;
  accelerator?: HandyAccelerator;
};

type LoadedModelLike = {
  capabilities?: { supportsStreaming?: boolean };
  backend?: string;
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
    load: (modelPath: string, opts?: { backend?: HandyAccelerator }) => Promise<LoadedModelLike>;
  };
};

export type HandyStreamingServiceOptions = {
  dataDir?: string;
  hfCacheDir?: string;
  extraModelDirs?: string[];
  loadModel?: (modelPath: string, opts?: { backend?: HandyAccelerator }) => Promise<LoadedModelLike>;
  readSelectedConfig?: () => HandySelectedModelConfig;
};

const MAX_SESSION_ID_LENGTH = 128;
const SAFE_SESSION_ID = /^[A-Za-z0-9_-]+$/;
// Max 5s of 16kHz mono PCM per IPC chunk (bounded against malformed payloads).
const MAX_CHUNK_SAMPLES = 16_000 * 5;
// Max 125s total audio per streaming session (~8 MB Float32).
const MAX_SESSION_SAMPLES = 16_000 * 125;
const VALID_ACCELERATORS = new Set<HandyAccelerator>(['auto', 'cpu', 'cpu_accel', 'cuda', 'rocm', 'vulkan', 'metal']);

function normalizeAccelerator(value: unknown): HandyAccelerator {
  if (typeof value !== 'string') return 'auto';
  const lower = value.trim().toLowerCase() as HandyAccelerator;
  return VALID_ACCELERATORS.has(lower) ? lower : 'auto';
}

function defaultHandyDataDir(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'com.pais.handy');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'com.pais.handy');
  }
  return path.join(os.homedir(), '.local', 'share', 'com.pais.handy');
}

function defaultHfCacheDir(): string {
  return path.join(process.env.HF_HOME || path.join(os.homedir(), '.cache', 'huggingface'), 'hub');
}

function normalizeSamples(audio: Float32Array | ArrayBuffer | number[]): Float32Array {
  if (audio instanceof Float32Array) {
    return audio;
  }
  if (audio instanceof ArrayBuffer) {
    const aligned = audio.byteLength - (audio.byteLength % Float32Array.BYTES_PER_ELEMENT);
    return new Float32Array(audio, 0, aligned / Float32Array.BYTES_PER_ELEMENT);
  }
  return new Float32Array(audio);
}

function findFileRecursively(dir: string, targetLower: string, maxDepth = 5): string | undefined {
  if (!dir || !fs.existsSync(dir)) return undefined;
  const stack: Array<{ current: string; depth: number }> = [{ current: dir, depth: 0 }];
  while (stack.length > 0) {
    const next = stack.pop();
    if (!next) continue;
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(next.current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const item of items) {
      const fullPath = path.join(next.current, item.name);
      if (item.name.toLowerCase() === targetLower) {
        if (item.isFile()) {
          return fullPath;
        }
        if (item.isSymbolicLink()) {
          try {
            if (fs.statSync(fullPath).isFile()) {
              return fullPath;
            }
          } catch {
            // Ignore broken symlinks
          }
        }
      }
      if (item.isDirectory() && next.depth < maxDepth) {
        stack.push({ current: fullPath, depth: next.depth + 1 });
      }
    }
  }
  return undefined;
}

/**
 * Read Handy's selected model, language, and accelerator preference read-only
 * from `settings_store.json` and resolve the matching local `.gguf` file.
 */
export function resolveHandySelectedModel(options?: {
  dataDir?: string;
  hfCacheDir?: string;
  extraModelDirs?: string[];
}): HandySelectedModelConfig {
  const dataDir = options?.dataDir ?? defaultHandyDataDir();
  const hfCacheDir = options?.hfCacheDir ?? defaultHfCacheDir();
  const settingsFile = path.join(dataDir, 'settings_store.json');

  if (!fs.existsSync(settingsFile)) {
    throw new Error('Handy settings were not found. Open Handy and select a streaming GGUF model first.');
  }

  let selectedModel = '';
  let language = 'auto';
  let accelerator: HandyAccelerator = 'auto';
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as {
      settings?: Record<string, unknown>;
      selected_model?: unknown;
      selected_language?: unknown;
      transcribe_accelerator?: unknown;
    };
    const st = (parsed.settings ?? parsed) as Record<string, unknown>;
    selectedModel = typeof st.selected_model === 'string' ? st.selected_model.trim() : '';
    language =
      typeof st.selected_language === 'string' && st.selected_language.trim() ? st.selected_language.trim() : 'auto';
    accelerator = normalizeAccelerator(st.transcribe_accelerator);
  } catch {
    throw new Error('Could not read Handy settings_store.json.');
  }

  if (!selectedModel) {
    throw new Error('No model is selected in Handy. Open Handy and select a streaming GGUF model.');
  }
  if (!selectedModel.toLowerCase().endsWith('.gguf')) {
    throw new Error(
      `Handy's selected model (${selectedModel}) is not a streaming GGUF model. Select a streaming GGUF model in Handy.`
    );
  }

  const fileName = path.posix.basename(selectedModel.replace(/\\/g, '/'));
  const fileLower = fileName.toLowerCase();
  const searchDirs = [path.join(dataDir, 'models'), hfCacheDir, ...(options?.extraModelDirs ?? [])];
  for (const dir of searchDirs) {
    const hit = findFileRecursively(dir, fileLower);
    if (hit) {
      return { selectedModel, language, modelPath: hit, accelerator };
    }
  }

  throw new Error(`Handy's selected model file (${fileName}) was not found locally. Download it in Handy first.`);
}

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
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.length;
  }
  const merged = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

async function defaultLoadTranscribeModel(
  modelPath: string,
  opts?: { backend?: HandyAccelerator }
): Promise<LoadedModelLike> {
  const mod = (await import('transcribe-cpp')) as unknown as TranscribeModuleLike;
  return await mod.TranscribeModel.load(modelPath, opts);
}

type ModelLeaseHolder = {
  key: string;
  model: LoadedModelLike;
  refCount: number;
  pendingDispose: boolean;
  disposed: boolean;
};

type PendingStart = {
  ownerId?: number;
  cancelled: boolean;
};

type ManagedStream = {
  sessionId: string;
  ownerId?: number;
  modelName: string;
  backend?: string;
  startedAt: number;
  lease: ModelLeaseHolder;
  session: SessionLike;
  stream: StreamLike;
  emit: (event: HandyStreamEvent) => void;
  queue: Float32Array[];
  expectedSeq: number;
  totalSamples: number;
  draining: boolean;
  finalizing: boolean;
  aborted: boolean;
  lastPartial: string;
  finalizePromise: Promise<HandyStreamFinalizeResult> | null;
  resolveFinalize: ((result: HandyStreamFinalizeResult) => void) | null;
  rejectFinalize: ((err: Error) => void) | null;
};

/**
 * True incremental streaming ASR service reusing the exact GGUF model,
 * language, and accelerator preference selected in the official installed
 * Handy desktop application via `transcribe-cpp`.
 *
 * Uses reserved pending-start tokens (cancel-safe before any await) and
 * refcounted model leases (never disposes a model while active sessions use it).
 */
export class HandyStreamingService {
  private readonly options: HandyStreamingServiceOptions;
  private readonly sessions = new Map<string, ManagedStream>();
  private readonly pendingStarts = new Map<string, PendingStart>();

  private activeLease: ModelLeaseHolder | null = null;
  private loadingKey: string | null = null;
  private loadingPromise: Promise<ModelLeaseHolder> | null = null;

  constructor(options?: HandyStreamingServiceOptions) {
    this.options = options ?? {};
  }

  private getSelectedConfig(): HandySelectedModelConfig {
    return this.options.readSelectedConfig
      ? this.options.readSelectedConfig()
      : resolveHandySelectedModel({
          dataDir: this.options.dataDir,
          hfCacheDir: this.options.hfCacheDir,
          extraModelDirs: this.options.extraModelDirs,
        });
  }

  private releaseLease(lease: ModelLeaseHolder): void {
    lease.refCount = Math.max(0, lease.refCount - 1);
    if (lease.pendingDispose && lease.refCount === 0 && !lease.disposed) {
      lease.disposed = true;
      try {
        lease.model.dispose();
      } catch {
        // Ignore disposal errors
      }
    }
  }

  private retireActiveLeaseIfDifferent(nextKey: string): void {
    if (this.activeLease && this.activeLease.key !== nextKey) {
      const old = this.activeLease;
      this.activeLease = null;
      old.pendingDispose = true;
      if (old.refCount === 0 && !old.disposed) {
        old.disposed = true;
        try {
          old.model.dispose();
        } catch {
          // Ignore disposal errors
        }
      }
    }
  }

  private async acquireModelLease(config: HandySelectedModelConfig): Promise<ModelLeaseHolder> {
    const backend = normalizeAccelerator(config.accelerator);
    const key = `${config.modelPath}::${backend}`;

    if (this.activeLease && this.activeLease.key === key && !this.activeLease.disposed) {
      this.activeLease.refCount += 1;
      return this.activeLease;
    }

    if (this.loadingPromise && this.loadingKey === key) {
      const lease = await this.loadingPromise;
      if (!lease.disposed && !lease.pendingDispose) {
        lease.refCount += 1;
        return lease;
      }
    }

    this.retireActiveLeaseIfDifferent(key);

    this.loadingKey = key;
    const loader = this.options.loadModel ?? defaultLoadTranscribeModel;
    this.loadingPromise = (async () => {
      const model = await loader(config.modelPath, backend === 'auto' ? undefined : { backend });
      if (model.capabilities && model.capabilities.supportsStreaming === false) {
        try {
          model.dispose();
        } catch {
          // Ignore disposal errors
        }
        throw new Error('Handy selected model does not support live streaming.');
      }
      const holder: ModelLeaseHolder = {
        key,
        model,
        refCount: 0,
        pendingDispose: false,
        disposed: false,
      };
      this.activeLease = holder;
      return holder;
    })();

    try {
      const lease = await this.loadingPromise;
      lease.refCount += 1;
      return lease;
    } catch (err) {
      if (this.loadingKey === key) {
        this.loadingKey = null;
        this.loadingPromise = null;
      }
      throw err;
    } finally {
      if (this.loadingKey === key) {
        this.loadingKey = null;
        this.loadingPromise = null;
      }
    }
  }

  /**
   * Non-blocking async warmup of Handy's currently selected streaming model.
   */
  public async warmup(): Promise<{ ready: boolean; model?: string; error?: string }> {
    try {
      const config = this.getSelectedConfig();
      const lease = await this.acquireModelLease(config);
      this.releaseLease(lease);
      return { ready: true, model: config.selectedModel };
    } catch (err) {
      return { ready: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  public async start(
    request: HandyStreamStartRequest,
    emit: (event: HandyStreamEvent) => void
  ): Promise<HandyStreamStartResult> {
    const sessionId = request.sessionId?.trim();
    if (!sessionId || sessionId.length > MAX_SESSION_ID_LENGTH || !SAFE_SESSION_ID.test(sessionId)) {
      throw new Error('Invalid streaming sessionId.');
    }

    if (this.sessions.has(sessionId) || this.pendingStarts.has(sessionId)) {
      this.cancel(sessionId, request.ownerId);
    }

    // Reserve cancellation token BEFORE any await so cancel() during model load/init never leaks.
    const token: PendingStart = { ownerId: request.ownerId, cancelled: false };
    this.pendingStarts.set(sessionId, token);

    let lease: ModelLeaseHolder | null = null;
    let session: SessionLike | null = null;
    let stream: StreamLike | null = null;

    try {
      const config = this.getSelectedConfig();
      lease = await this.acquireModelLease(config);
      if (token.cancelled) {
        this.releaseLease(lease);
        lease = null;
        throw new Error('Streaming session cancelled.');
      }

      session = lease.model.createSession();
      stream = await session.stream({
        commitPolicy: 'auto',
        language: config.language || 'auto',
      });

      if (token.cancelled) {
        try {
          stream.reset();
        } catch {
          // Ignore cleanup errors
        }
        try {
          session.dispose();
        } catch {
          // Ignore cleanup errors
        }
        this.releaseLease(lease);
        lease = null;
        session = null;
        stream = null;
        throw new Error('Streaming session cancelled.');
      }

      this.pendingStarts.delete(sessionId);

      const managed: ManagedStream = {
        sessionId,
        ownerId: request.ownerId,
        modelName: config.selectedModel,
        backend: lease.model.backend,
        startedAt: Date.now(),
        lease,
        session,
        stream,
        emit,
        queue: [],
        expectedSeq: 0,
        totalSamples: 0,
        draining: false,
        finalizing: false,
        aborted: false,
        lastPartial: '',
        finalizePromise: null,
        resolveFinalize: null,
        rejectFinalize: null,
      };

      this.sessions.set(sessionId, managed);
      emit({ sessionId, type: 'ready', model: config.selectedModel });

      return {
        sessionId,
        model: config.selectedModel,
        modelPath: config.modelPath,
        language: config.language,
        ...(lease.model.backend ? { backend: lease.model.backend } : {}),
      };
    } catch (err) {
      this.pendingStarts.delete(sessionId);
      if (stream) {
        try {
          stream.reset();
        } catch {
          // Ignore cleanup errors
        }
      }
      if (session) {
        try {
          session.dispose();
        } catch {
          // Ignore cleanup errors
        }
      }
      if (lease) {
        this.releaseLease(lease);
      }
      throw err;
    }
  }

  public pushChunk(request: HandyStreamChunkRequest): boolean {
    const managed = this.sessions.get(request.sessionId);
    if (!managed || managed.aborted || managed.finalizing) {
      return false;
    }
    if (request.ownerId !== undefined && managed.ownerId !== request.ownerId) {
      return false;
    }
    if (!Number.isInteger(request.seq) || request.seq < managed.expectedSeq) {
      return false;
    }
    const raw = normalizeSamples(request.pcm);
    if (raw.length === 0) {
      managed.expectedSeq = request.seq + 1;
      return true;
    }
    if (raw.length > MAX_CHUNK_SAMPLES) {
      throw new Error('Streaming audio chunk exceeds maximum allowed size.');
    }
    if (managed.totalSamples + raw.length > MAX_SESSION_SAMPLES) {
      throw new Error('Streaming audio session exceeds maximum allowed duration.');
    }

    const copy = new Float32Array(raw.length);
    copy.set(raw);
    managed.expectedSeq = request.seq + 1;
    managed.totalSamples += copy.length;
    managed.queue.push(copy);

    if (!managed.draining) {
      void this.drain(managed);
    }
    return true;
  }

  public finalize(sessionId: string, ownerId?: number): Promise<HandyStreamFinalizeResult> {
    const managed = this.sessions.get(sessionId);
    if (!managed) {
      return Promise.reject(new Error('Streaming session not found.'));
    }
    if (ownerId !== undefined && managed.ownerId !== ownerId) {
      return Promise.reject(new Error('Streaming session belongs to another window.'));
    }
    if (managed.finalizePromise) {
      return managed.finalizePromise;
    }

    managed.finalizing = true;
    managed.finalizePromise = new Promise<HandyStreamFinalizeResult>((resolve, reject) => {
      managed.resolveFinalize = resolve;
      managed.rejectFinalize = reject;
      if (!managed.draining) {
        void this.drain(managed);
      }
    });
    return managed.finalizePromise;
  }

  public cancel(sessionId: string, ownerId?: number): boolean {
    const pending = this.pendingStarts.get(sessionId);
    if (pending) {
      if (ownerId !== undefined && pending.ownerId !== ownerId) {
        return false;
      }
      pending.cancelled = true;
      this.pendingStarts.delete(sessionId);
      return true;
    }

    const managed = this.sessions.get(sessionId);
    if (!managed) {
      return false;
    }
    if (ownerId !== undefined && managed.ownerId !== ownerId) {
      return false;
    }
    managed.aborted = true;
    managed.queue = [];
    this.sessions.delete(sessionId);
    this.cleanupManaged(managed);
    managed.rejectFinalize?.(new Error('Streaming session cancelled.'));
    managed.resolveFinalize = null;
    managed.rejectFinalize = null;
    return true;
  }

  public disposeAll(): void {
    for (const [sessionId, pending] of Array.from(this.pendingStarts.entries())) {
      pending.cancelled = true;
      this.pendingStarts.delete(sessionId);
    }
    for (const sessionId of Array.from(this.sessions.keys())) {
      this.cancel(sessionId);
    }
    if (this.activeLease) {
      const lease = this.activeLease;
      this.activeLease = null;
      lease.pendingDispose = true;
      if (lease.refCount === 0 && !lease.disposed) {
        lease.disposed = true;
        try {
          lease.model.dispose();
        } catch {
          // Ignore disposal errors
        }
      }
    }
    this.loadingKey = null;
    this.loadingPromise = null;
  }

  private async drain(managed: ManagedStream): Promise<void> {
    if (managed.draining || managed.aborted) {
      return;
    }
    managed.draining = true;
    try {
      while (managed.queue.length > 0 && !managed.aborted) {
        const pending = managed.queue.splice(0);
        const batch = mergeChunks(pending);
        if (batch.length === 0) continue;
        await managed.stream.feed(batch);
        if (managed.aborted) return;
        const partial = extractStreamText(managed.stream.text);
        if (partial && partial !== managed.lastPartial) {
          managed.lastPartial = partial;
          managed.emit({
            sessionId: managed.sessionId,
            type: 'partial',
            text: partial,
            model: managed.modelName,
          });
        }
      }

      if (managed.finalizing && !managed.aborted) {
        await managed.stream.finalize();
        if (managed.aborted) return;
        const extracted = extractStreamText(managed.stream.text);
        const finalText = extracted || managed.lastPartial;
        const durationMs = Date.now() - managed.startedAt;
        console.info(
          `[HandyStreaming] session=${managed.sessionId.slice(0, 8)} model=${managed.modelName} backend=${managed.backend || 'unknown'} durationMs=${durationMs} chars=${finalText.length}`
        );
        if (finalText) {
          managed.emit({ sessionId: managed.sessionId, type: 'final', text: finalText, model: managed.modelName });
        }
        managed.emit({ sessionId: managed.sessionId, type: 'done', model: managed.modelName });
        this.sessions.delete(managed.sessionId);
        this.cleanupManaged(managed);
        managed.resolveFinalize?.({
          sessionId: managed.sessionId,
          text: finalText,
          model: managed.modelName,
          ...(managed.backend ? { backend: managed.backend } : {}),
          durationMs,
        });
        managed.resolveFinalize = null;
        managed.rejectFinalize = null;
      }
    } catch (err) {
      if (!managed.aborted) {
        const message = err instanceof Error ? err.message : String(err);
        managed.emit({
          sessionId: managed.sessionId,
          type: 'error',
          code: 'HANDY_STREAM_FAILED',
          message,
          model: managed.modelName,
        });
        this.sessions.delete(managed.sessionId);
        this.cleanupManaged(managed);
        managed.rejectFinalize?.(err instanceof Error ? err : new Error(message));
        managed.resolveFinalize = null;
        managed.rejectFinalize = null;
      }
    } finally {
      managed.draining = false;
      if (
        !managed.aborted &&
        (managed.queue.length > 0 || managed.finalizing) &&
        this.sessions.has(managed.sessionId)
      ) {
        void this.drain(managed);
      }
    }
  }

  private cleanupManaged(managed: ManagedStream): void {
    try {
      managed.stream.reset();
    } catch {
      // Ignore cleanup errors
    }
    try {
      managed.session.dispose();
    } catch {
      // Ignore cleanup errors
    }
    this.releaseLease(managed.lease);
  }
}
