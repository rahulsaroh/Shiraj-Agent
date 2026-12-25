/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';

type WorkerPending = {
  resolve: (value: { ok: true; text?: string; model?: string }) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const WARMUP_TIMEOUT_MS = 180_000;
const TRANSCRIBE_TIMEOUT_MS = 120_000;

/**
 * Self-contained Node script executed in a separate child process so
 * `@huggingface/transformers` + `onnxruntime-node` never block Electron's
 * main-process event loop (which freezes UI clicks and spins the cursor).
 */
const WHISPER_WORKER_SCRIPT = `
const readline = require('node:readline');
const fs = require('node:fs');
let currentModel = '';
let transcriber = null;
let transformersMod = null;

async function ensureModel(model, cacheDir) {
  if (transcriber && currentModel === model) {
    return transcriber;
  }
  if (!transformersMod) {
    transformersMod = await import('@huggingface/transformers');
  }
  if (cacheDir) {
    fs.mkdirSync(cacheDir, { recursive: true });
    transformersMod.env.cacheDir = cacheDir;
  }
  const useQuantizedLarge = model.includes('large-v3-turbo') || model.includes('medium');
  const pipelineOptions = useQuantizedLarge
    ? { dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } }
    : { dtype: 'q8' };
  transcriber = await transformersMod.pipeline('automatic-speech-recognition', model, pipelineOptions);
  currentModel = model;
  return transcriber;
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  const id = req.id || '';
  try {
    if (req.type === 'warmup') {
      await ensureModel(req.model, req.cacheDir);
      process.stdout.write(JSON.stringify({ id, ok: true, model: currentModel }) + '\\n');
      return;
    }
    if (req.type === 'transcribe') {
      const asr = await ensureModel(req.model, req.cacheDir);
      const rawBuf = Buffer.from(req.audioBase64 || '', 'base64');
      const pcm = new Float32Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength / 4);
      const output = await asr(pcm, req.options || undefined);
      const text = Array.isArray(output) ? (output[0]?.text || '') : (output?.text || '');
      process.stdout.write(JSON.stringify({ id, ok: true, text, model: currentModel }) + '\\n');
      return;
    }
    throw new Error('Unknown whisper worker command: ' + String(req.type));
  } catch (err) {
    const error = err && err.message ? String(err.message) : String(err);
    process.stdout.write(JSON.stringify({ id, ok: false, error }) + '\\n');
  }
});
`;

/**
 * Persistent out-of-process Whisper ONNX worker backed by Node JSONL stdio.
 * Uses `ELECTRON_RUN_AS_NODE=1` when hosted inside Electron so no separate
 * bundled script or binary is required.
 */
export class WhisperWorkerClient {
  private worker: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<string, WorkerPending>();
  private nextId = 0;

  private rejectAll(error: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(error);
      this.pending.delete(id);
    }
  }

  private ensureWorker(): ChildProcessWithoutNullStreams {
    if (this.worker && !this.worker.killed) {
      return this.worker;
    }

    const child = spawn(process.execPath, ['-e', WHISPER_WORKER_SCRIPT], {
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      },
    });
    this.worker = child;

    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return;
      let msg: { id?: string; ok?: boolean; text?: string; model?: string; error?: string };
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (!msg.id) return;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve({ ok: true, text: msg.text, model: msg.model });
      } else {
        entry.reject(new Error(msg.error || 'Whisper worker error'));
      }
    });

    // Drain stderr so the worker pipe never stalls
    child.stderr.on('data', () => {});

    child.on('error', (err) => {
      if (this.worker === child) {
        this.worker = null;
      }
      this.rejectAll(err instanceof Error ? err : new Error(String(err)));
    });

    child.on('exit', (code) => {
      if (this.worker === child) {
        this.worker = null;
      }
      if (this.pending.size > 0) {
        this.rejectAll(new Error(`Whisper worker exited unexpectedly (code ${code ?? 'unknown'})`));
      }
    });

    return child;
  }

  private send(
    payload: Record<string, unknown>,
    timeoutMs: number
  ): Promise<{ ok: true; text?: string; model?: string }> {
    const child = this.ensureWorker();
    const id = String(++this.nextId);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Whisper worker request timed out'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ id, ...payload })}\n`, (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  async warmup(model: string, cacheDir: string): Promise<void> {
    await this.send({ type: 'warmup', model, cacheDir }, WARMUP_TIMEOUT_MS);
  }

  async transcribe(
    model: string,
    cacheDir: string,
    pcm: Float32Array,
    options?: { language?: string; task?: string; chunk_length_s?: number; stride_length_s?: number }
  ): Promise<string> {
    const copy = new Float32Array(pcm);
    const audioBase64 = Buffer.from(copy.buffer).toString('base64');
    const res = await this.send({ type: 'transcribe', model, cacheDir, audioBase64, options }, TRANSCRIBE_TIMEOUT_MS);
    return res.text ?? '';
  }

  dispose(): void {
    const child = this.worker;
    this.worker = null;
    if (child && !child.killed) {
      try {
        child.kill();
      } catch {
        // Ignore shutdown errors
      }
    }
    this.rejectAll(new Error('Whisper worker disposed'));
  }
}
