/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { VoiceSynthesizeRequest, VoiceSynthesizeResult } from '@/common/voice/types';

type PendingRequest = {
  voice: string;
  resolve: (result: VoiceSynthesizeResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const WORKER_SCRIPT = [
  'import asyncio, base64, json, sys',
  'import edge_tts',
  'async def handle_line(line):',
  '    req = json.loads(line)',
  '    req_id = req.get("id", "")',
  '    text = str(req.get("text", "")).strip()',
  '    voice = str(req.get("voice", "en-US-AndrewMultilingualNeural")).strip()',
  '    rate = str(req.get("rate", "+0%")).strip() or "+0%"',
  '    try:',
  '        if not text:',
  '            out = {"id": req_id, "audioBase64": ""}',
  '        else:',
  '            buf = bytearray()',
  '            for attempt in range(3):',
  '                buf.clear()',
  '                try:',
  '                    async for chunk in edge_tts.Communicate(text, voice, rate=rate).stream():',
  '                        if chunk.get("type") == "audio" and chunk.get("data"):',
  '                            buf.extend(chunk["data"])',
  '                    if buf:',
  '                        break',
  '                except Exception:',
  '                    if attempt == 2:',
  '                        raise',
  '                await asyncio.sleep(0.25 * (attempt + 1))',
  '            if not buf:',
  '                raise RuntimeError("Edge TTS returned empty audio.")',
  '            out = {"id": req_id, "audioBase64": base64.b64encode(bytes(buf)).decode("ascii")}',
  '    except Exception as exc:',
  '        out = {"id": req_id, "error": str(exc)}',
  '    sys.stdout.write(json.dumps(out) + "\\n")',
  '    sys.stdout.flush()',
  'async def main():',
  '    loop = asyncio.get_running_loop()',
  '    tasks = set()',
  '    while True:',
  '        line = await loop.run_in_executor(None, sys.stdin.readline)',
  '        if not line:',
  '            break',
  '        line = line.strip()',
  '        if not line:',
  '            continue',
  '        task = asyncio.create_task(handle_line(line))',
  '        tasks.add(task)',
  '        task.add_done_callback(tasks.discard)',
  '    if tasks:',
  '        await asyncio.gather(*tasks, return_exceptions=True)',
  'asyncio.run(main())',
].join('\n');

const REQUEST_TIMEOUT_MS = 20_000;

/**
 * Free Microsoft Edge Neural TTS worker backed by Python `edge_tts` over stdin/stdout JSONL.
 * Keeps a single worker process alive so subsequent sentences synthesize without cold-start delay.
 */
export class EdgeTtsService {
  private worker: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<string, PendingRequest>();
  private nextId = 0;
  private pythonBin = 'python';
  private triedFallback = false;

  private rejectAllPending(error: Error): void {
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

    const args = this.pythonBin === 'py' ? ['-3', '-u', '-c', WORKER_SCRIPT] : ['-u', '-c', WORKER_SCRIPT];
    const child = spawn(this.pythonBin, args, {
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
      },
    });
    this.worker = child;

    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      try {
        const msg = JSON.parse(line) as { id?: string; audioBase64?: string; error?: string };
        if (!msg.id) return;
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(msg.error));
        } else {
          entry.resolve({
            audioBase64: msg.audioBase64 ?? '',
            mimeType: 'audio/mpeg',
            voice: entry.voice,
          });
        }
      } catch {
        // Ignore malformed worker stdout lines
      }
    });

    child.stderr.on('data', () => {
      // Drain stderr so the worker pipe never blocks
    });

    child.on('error', (err) => {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' && this.pythonBin === 'python' && !this.triedFallback) {
        this.triedFallback = true;
        this.pythonBin = 'py';
      }
      if (this.worker === child) {
        this.worker = null;
      }
      this.rejectAllPending(err instanceof Error ? err : new Error(String(err)));
    });

    child.on('exit', (code) => {
      rl.close();
      if (this.worker === child) {
        this.worker = null;
      }
      this.rejectAllPending(new Error(`Edge TTS worker exited (code ${code ?? 'null'})`));
    });

    return child;
  }

  warmup(): void {
    try {
      this.ensureWorker();
    } catch {
      // Best-effort prewarm; actual synthesize calls will report errors if unavailable.
    }
  }

  async synthesize(request: VoiceSynthesizeRequest): Promise<VoiceSynthesizeResult> {
    const text = request.text?.trim() ?? '';
    const voice = request.voice?.trim() || 'en-US-AndrewMultilingualNeural';
    const rate = request.rate?.trim() || '+0%';
    if (!text) {
      return { audioBase64: '', mimeType: 'audio/mpeg', voice };
    }

    const child = this.ensureWorker();
    const id = `edge-${++this.nextId}`;

    return await new Promise<VoiceSynthesizeResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Edge TTS synthesis timed out'));
      }, REQUEST_TIMEOUT_MS);

      this.pending.set(id, { voice, resolve, reject, timer });

      const payload = JSON.stringify({ id, text, voice, rate }) + '\n';
      child.stdin.write(payload, 'utf8', (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  dispose(): void {
    const child = this.worker;
    this.worker = null;
    this.rejectAllPending(new Error('Edge TTS worker disposed'));
    if (child && !child.killed) {
      try {
        child.kill();
      } catch {
        // Ignore already-exited worker
      }
    }
  }
}
