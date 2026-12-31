/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Chaos tests (R6).
 *
 * Deterministic failure injection for the three chaos scenarios:
 *  1. Network loss during streaming — a server that severs the socket mid-stream.
 *     The consumer must surface a typed error (not hang, not silently truncate)
 *     and keep the partial payload so callers can resume/retry.
 *  2. Process termination mid-run — a shell command killed on timeout. The runner
 *     must return a structured result (`timedOut: true`), log telemetry, and stay
 *     usable for the next command.
 *  3. Corrupt conversation data — invalid JSON persisted in org_state. Reads must
 *     recover (null / typed failure) instead of crashing the caller.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { OrgFolderTools } from '../../../packages/desktop/src/process/services/org/folderTools';
import { setMasterRoot, resetMasterRoot } from '../../../packages/desktop/src/process/services/org/orgScope';
import {
  getShellExecutionLogs,
  _resetShellExecutionLogs,
} from '../../../packages/desktop/src/process/services/org/orgTelemetry';
import {
  OrgStorageService,
  validateBundleShape,
} from '../../../packages/desktop/src/process/services/org/orgStorageService';
import { createInMemoryTestDb } from '../pipeline/testDbHelper';

/** Typed error surfaced when a stream is severed mid-flight. */
class StreamInterruptedError extends Error {
  readonly code = 'STREAM_INTERRUPTED' as const;
  constructor(
    readonly partialText: string,
    cause: unknown
  ) {
    super('Stream interrupted before completion');
    this.name = 'StreamInterruptedError';
    this.cause = cause;
  }
}

/**
 * Consume a fetch streaming body to text. Any network failure while reading is
 * normalized into a typed StreamInterruptedError carrying the partial text so
 * the caller can resume from where the connection died.
 */
async function consumeStreamToText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Response has no readable body');
  const decoder = new TextDecoder();
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
  } catch (err) {
    throw new StreamInterruptedError(text, err);
  }
  return text;
}

describe('chaos: network loss during streaming', () => {
  let server: http.Server;
  let port: number;
  let healthy = false;

  beforeEach(async () => {
    healthy = false;
    server = http.createServer((req, res) => {
      if (healthy) {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('chunk-1-chunk-2-chunk-3-complete');
        return;
      }
      // Stream two chunks, then sever the socket mid-flight (network loss).
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('chunk-1-');
      res.write('chunk-2-');
      // Flush before destroying so the client reliably observes the partials.
      setTimeout(() => {
        req.socket.destroy();
      }, 30);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('surfaces a typed StreamInterruptedError and preserves partial text', async () => {
    const response = await fetch(`http://127.0.0.1:${port}/stream`);

    await expect(consumeStreamToText(response)).rejects.toMatchObject({
      name: 'StreamInterruptedError',
      code: 'STREAM_INTERRUPTED',
    });

    // Partial payload retained for resume: both chunks arrived before the cut.
    let partial = '';
    try {
      await consumeStreamToText(await fetch(`http://127.0.0.1:${port}/stream`));
    } catch (err) {
      partial = err instanceof StreamInterruptedError ? err.partialText : '';
    }
    expect(partial).toContain('chunk-1-');
    expect(partial).toContain('chunk-2-');
  });

  it('recovers on retry once the network is healthy again', async () => {
    healthy = true;
    const response = await fetch(`http://127.0.0.1:${port}/stream`);
    const text = await consumeStreamToText(response);
    expect(text).toBe('chunk-1-chunk-2-chunk-3-complete');
  });
});

describe('chaos: process termination mid-run', () => {
  let tempRoot: string;
  let workspaceDir: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-chaos-proc-'));
    workspaceDir = path.join(tempRoot, 'org_workspace');
    fs.mkdirSync(workspaceDir, { recursive: true });
    setMasterRoot(workspaceDir);
    _resetShellExecutionLogs();
  });

  afterEach(() => {
    resetMasterRoot();
    _resetShellExecutionLogs();
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {}
  });

  it('killing a long-running command returns a structured timeout result and stays usable', async () => {
    const sleepCmd = process.platform === 'win32' ? 'Start-Sleep -Seconds 30' : 'sleep 30';

    const res = await OrgFolderTools.runShell(sleepCmd, workspaceDir, workspaceDir, { timeoutMs: 1200 });
    // Structured outcome, not an unhandled crash or a hang.
    expect(res.timedOut).toBe(true);

    const logs = getShellExecutionLogs();
    const entry = logs.find((l) => l.command === sleepCmd);
    expect(entry).toBeDefined();
    expect(entry!.timedOut).toBe(true);

    // The runner is not wedged: a fast command still succeeds immediately after.
    const echoCmd = process.platform === 'win32' ? 'Write-Output chaos-ok' : 'echo chaos-ok';
    const after = await OrgFolderTools.runShell(echoCmd, workspaceDir, workspaceDir, { timeoutMs: 10000 });
    expect(after.timedOut).toBe(false);
    expect(after.stdout).toContain('chaos-ok');
  }, 30_000);
});

describe('chaos: corrupt conversation data', () => {
  it('getFullBundle recovers (null) instead of throwing on corrupt stored JSON', async () => {
    const service = new OrgStorageService(createInMemoryTestDb());

    // Seed a valid hierarchy so getFullBundle reaches the conversations parse.
    const hierarchy = {
      rootCeo: {
        id: 'root-ceo',
        name: 'Global Executive HQ',
        parentId: null,
        ceoAgent: { id: 'agent-root', name: 'Root CEO', role: 'ceo', status: 'idle' },
        lastActiveAt: null,
        status: 'idle',
      },
      departments: [],
      lastUpdated: Date.now(),
    };
    expect(await service.saveData('aionui:org-hierarchy', JSON.stringify(hierarchy))).toBe(true);

    // Corrupt the conversations payload (truncated/invalid JSON).
    expect(await service.saveData('aionui:org-conversations', '{"id":"c1","messages":[{"role":"user"')).toBe(true);

    // loadData returns the raw stored string without throwing...
    const raw = await service.loadData('aionui:org-conversations');
    expect(raw).toContain('"id":"c1"');
    expect(() => JSON.parse(raw as string)).toThrow(SyntaxError);

    // ...and the bundle reader recovers with null instead of crashing the caller.
    await expect(service.getFullBundle()).resolves.toBeNull();

    // Shape validation also rejects the corrupt payload (defense at write time).
    expect(validateBundleShape({ conversations: 'not-an-array' } as unknown)).toBe(false);
  });

  it('sensor: loadData on an unwhitelisted key fails closed with null', async () => {
    const service = new OrgStorageService(createInMemoryTestDb());
    expect(await service.loadData('evil_key')).toBeNull();
    expect(await service.saveData('evil_key', 'x')).toBe(false);
  });
});
