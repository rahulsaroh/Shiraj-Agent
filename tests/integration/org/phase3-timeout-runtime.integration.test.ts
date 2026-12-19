/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 3: the production assignment deadline, driven end to end.
 *
 * The deadline is wall-clock — an attempt that has been busy for 30 minutes is
 * out of time whatever its last update says — and an operator can move it through
 * the stored override. Before a timed-out attempt is requeued, parked or has its
 * slot handed back, the production driver has to prove two things: the attempt's
 * executor has really stopped (in-process run unwound *and* the backend reporting
 * the turn ended, because an abort alone proves nothing), and the attempt left no
 * durable trace of a side effect. Anything unproven keeps the slot and spends no
 * retry. The backend half is exercised against a real HTTP server, so the poll,
 * the cancel request and the JSON parsing are the production ones.
 *
 * Disposable here: the SQLite file lives in a temporary directory. The driver
 * implementation is the only substitution, because better-sqlite3 cannot load
 * under this sandbox's Node ABI.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({ dataDir: '' }));

vi.mock('electron', () => ({
  app: { getPath: () => harness.dataDir },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { on: () => undefined, handle: () => undefined, removeHandler: () => undefined },
}));

vi.mock('@process/utils', async (importOriginal) => {
  const original = await importOriginal<typeof import('@process/utils')>();
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  harness.dataDir = mkdtempSync(join(tmpdir(), 'aionui-phase3-timeout-'));
  return { ...original, getDataPath: () => harness.dataDir };
});

vi.mock('@/process/services/database/drivers/BetterSqlite3Driver', async () => {
  const { createTestDatabase } = await import('../../unit/pipeline/testDbHelper');
  const TestDriver = function (dbPath: string) {
    return createTestDatabase(dbPath);
  } as unknown as typeof import('@/process/services/database/drivers/BetterSqlite3Driver').BetterSqlite3Driver;
  return { BetterSqlite3Driver: TestDriver };
});

import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { migration_v42 } from '@process/services/database/migrations/migrationsV42';
import { migration_v43 } from '@process/services/database/migrations/migrationsV43';
import { migration_v48 } from '@process/services/database/migrations/migrationsV48';
import { appendAuditEntry } from '@process/services/org/orgAuditLog';
import { setOrgBackendPortProviderForTests } from '@process/services/org/orgBackendClient';
import { OrgTaskConcurrencyService } from '@process/services/org/orgTaskConcurrencyService';
import { verifyTurnTerminated } from '@process/services/org/orgDispatchReconciliation';
import { setMasterRoot } from '@process/services/org/orgScope';
import { orgStorageService } from '@process/services/org/orgStorageService';
import { OrgTaskTimeoutService, type TimeoutHandlingResult } from '@process/services/org/orgTaskTimeoutService';
import {
  ASSIGNMENT_TIMEOUT_KEY,
  attemptMayHaveSideEffects,
  confirmTimedOutAttemptStopped,
  readAssignmentTimeoutMs,
  runOrgAssignmentTimeoutSweep,
  type TimedOutAssignment,
} from '@process/services/org/orgTimeoutRuntime';

const TEAM_ID = 'team-billing';
const MINUTE_MS = 60_000;

let driver: ISqliteDriver;
let teamFolder = '';
let concurrency: OrgTaskConcurrencyService;
const evidence: Record<string, unknown> = {};

/** The wall clock the sweeps are told to use; no test depends on the real one. */
function baseNow(): number {
  return Date.now();
}

function insertRunningTask(
  id: string,
  options: {
    runStartedAt: number;
    updatedAt: number;
    conversationId?: string;
    folderPath?: string | null;
    projectId?: string | null;
  }
): void {
  driver
    .prepare(
      `INSERT INTO org_tasks
         (id, title, status, team_id, conversation_id, folder_path, project_id, run_state, run_started_at, created_at, updated_at)
       VALUES (?, ?, 'in_progress', ?, ?, ?, ?, 'running', ?, ?, ?)`
    )
    .run(
      id,
      `Work for ${id}`,
      TEAM_ID,
      options.conversationId ?? null,
      options.folderPath ?? null,
      options.projectId ?? null,
      options.runStartedAt,
      options.runStartedAt,
      options.updatedAt
    );
}

/** The durable dispatch checkpoint a live attempt leaves in its run row. */
function seedDispatchCheckpoint(taskId: string, conversationId: string, turnId: string): void {
  const now = Date.now();
  driver
    .prepare(
      `INSERT OR REPLACE INTO org_run_state
         (run_id, directive_id, directive, status, started_at, updated_at, result_payload, idempotency_key)
       VALUES (?, ?, 'dispatch', 'running', ?, ?, ?, ?)`
    )
    .run(
      `run-${taskId}`,
      `dir-${taskId}`,
      now,
      now,
      JSON.stringify({ stage: 'acknowledged', conversationId, turnId }),
      taskId
    );
}

function taskState(id: string) {
  return driver
    .prepare(
      'SELECT status, run_state, run_error, blocker_reason, run_started_at, run_ended_at, concurrency_slot FROM org_tasks WHERE id = ?'
    )
    .get(id) as
    | {
        status: string;
        run_state: string;
        run_error: string | null;
        blocker_reason: string | null;
        run_started_at: number | null;
        run_ended_at: number | null;
        concurrency_slot: number | null;
      }
    | undefined;
}

/** Put a task on a real slot row and return that slot's number. */
function holdSlot(taskId: string): number {
  const slot = concurrency.acquireSlot(TEAM_ID, taskId);
  if (slot === null) throw new Error(`No concurrency slot available for ${taskId}`);
  driver.prepare('UPDATE org_tasks SET concurrency_slot = ? WHERE id = ?').run(slot, taskId);
  return slot;
}

function slotRow(slotNumber: number) {
  return driver
    .prepare('SELECT task_id, released_at FROM org_task_concurrency WHERE team_id = ? AND slot_number = ?')
    .get(TEAM_ID, slotNumber) as { task_id: string | null; released_at: number | null } | undefined;
}

/** Result for one task: earlier fixtures may still be running and appear too. */
function resultFor(results: TimeoutHandlingResult[], taskId: string): TimeoutHandlingResult {
  const found = results.find((result) => result.taskId === taskId);
  if (!found) throw new Error(`No sweep result for ${taskId}: ${results.map((r) => r.taskId).join(', ')}`);
  return found;
}

function evidenceRows(taskId: string, result?: string) {
  return (
    driver
      .prepare(
        `SELECT COUNT(*) AS total FROM org_task_cancellations WHERE task_id = ?${result ? ' AND result = ?' : ''}`
      )
      .get(...(result ? [taskId, result] : [taskId])) as { total: number }
  ).total;
}

function assignment(overrides: Partial<TimedOutAssignment> = {}): TimedOutAssignment {
  return {
    taskId: 'task-evidence',
    teamId: TEAM_ID,
    conversationId: null,
    folderPath: null,
    projectId: null,
    runStartedAt: baseNow(),
    status: 'in_progress',
    ...overrides,
  };
}

beforeAll(async () => {
  teamFolder = path.join(harness.dataDir, 'billing');
  fs.mkdirSync(teamFolder, { recursive: true });
  driver = await orgStorageService.getDriver();
  await migration_v42.up(driver);
  await migration_v43.up(driver);
  await migration_v48.up(driver);
  await setMasterRoot(harness.dataDir);
  const now = baseNow();
  driver
    .prepare('INSERT INTO org_departments (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run('dept-revenue', 'Revenue', now, now);
  driver
    .prepare(
      'INSERT INTO org_teams (id, name, department_id, folder, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(TEAM_ID, 'Billing', 'dept-revenue', teamFolder, now, now);
  concurrency = new OrgTaskConcurrencyService(driver);
  concurrency.setMaxConcurrency(TEAM_ID, 3);
  concurrency.initializeSlots(TEAM_ID, 3);
});

afterAll(() => {
  setOrgBackendPortProviderForTests(null);
  driver?.close();
  try {
    fs.rmSync(harness.dataDir, { recursive: true, force: true });
  } catch {
    // Windows keeps handles on the SQLite file briefly; the temp dir is disposable.
  }
});

describe('assignment deadline', () => {
  it('measures wall-clock time since the attempt started, not inactivity, and defaults to 30 minutes', async () => {
    const now = baseNow();
    expect(readAssignmentTimeoutMs(driver)).toBe(30 * MINUTE_MS);

    // Busy right up to the sweep: `updated_at` is now, but the deadline counts
    // from when the attempt started.
    insertRunningTask('task-deadline', {
      runStartedAt: now - 31 * MINUTE_MS,
      updatedAt: now,
    });
    insertRunningTask('task-inside-deadline', {
      runStartedAt: now - MINUTE_MS,
      updatedAt: now - 5 * MINUTE_MS,
    });

    const results = await runOrgAssignmentTimeoutSweep(now);
    evidence.deadline = results.map((result) => `${result.taskId}=${result.outcome}`);

    expect(resultFor(results, 'task-deadline')).toMatchObject({ outcome: 'blocked_for_retry', slotReleased: false });
    expect(taskState('task-deadline')).toMatchObject({ run_state: 'blocked', run_error: 'timed_out_after_30m' });
    expect(taskState('task-inside-deadline')).toMatchObject({ run_state: 'running' });
  });

  it('honours the stored operator override', async () => {
    const now = baseNow();
    driver
      .prepare('INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)')
      .run(ASSIGNMENT_TIMEOUT_KEY, '120', now);
    expect(readAssignmentTimeoutMs(driver)).toBe(120_000);

    insertRunningTask('task-overridden', {
      runStartedAt: now - 3 * MINUTE_MS,
      updatedAt: now,
    });

    const timeoutService = new OrgTaskTimeoutService(driver, { timeoutMs: readAssignmentTimeoutMs(driver) });
    const due = timeoutService.findTimedOutAssignments(now).map((item) => item.taskId);
    evidence.override = { due };

    // Under the 2-minute override the 3-minute attempt is out of time; the
    // 1-minute one is not, and the shorter deadline is what decided it.
    expect(due).toContain('task-overridden');
    expect(due).not.toContain('task-inside-deadline');

    driver.prepare('DELETE FROM org_state WHERE key = ?').run(ASSIGNMENT_TIMEOUT_KEY);
    expect(readAssignmentTimeoutMs(driver)).toBe(30 * MINUTE_MS);
  });
});

describe('side-effect evidence', () => {
  it('withholds the retry when the attempt left a durable trace, and allows it when it did not', async () => {
    const runStartedAt = baseNow() - 31 * MINUTE_MS;
    const clean = assignment({ folderPath: teamFolder, projectId: 'proj-clean', runStartedAt });

    expect(await attemptMayHaveSideEffects(clean, harness.dataDir)).toBe(false);

    appendAuditEntry(harness.dataDir, {
      id: 'audit-1',
      timestamp: runStartedAt + 1000,
      projectId: 'proj-clean',
      kind: 'command',
      summary: 'ran a build',
      command: 'bun run build',
    });
    expect(await attemptMayHaveSideEffects(clean, harness.dataDir)).toBe(true);

    const otherProject = assignment({ folderPath: teamFolder, projectId: 'proj-other', runStartedAt });
    expect(await attemptMayHaveSideEffects(otherProject, harness.dataDir)).toBe(false);

    // A change the ledger never saw (a native tool writing straight into the
    // folder) still counts: the folder is the second witness.
    fs.writeFileSync(path.join(teamFolder, 'output.txt'), 'written by the attempt');
    expect(await attemptMayHaveSideEffects(otherProject, harness.dataDir)).toBe(true);

    // Missing evidence is never a licence to retry.
    expect(await attemptMayHaveSideEffects(clean, null)).toBe(true);
    expect(await attemptMayHaveSideEffects(assignment({ projectId: 'proj-clean' }), harness.dataDir)).toBe(true);
  });

  it('does not retry an attempt whose stop cannot be proven, and keeps its slot', async () => {
    const now = baseNow();
    const taskId = 'task-unconfirmed';
    insertRunningTask(taskId, {
      runStartedAt: now - 31 * MINUTE_MS,
      updatedAt: now,
      // A conversation exists but the backend cannot be reached, so the turn's
      // end is unverifiable — the attempt may still be running out there.
      conversationId: 'conv-unreachable',
    });
    const slot = holdSlot(taskId);
    setOrgBackendPortProviderForTests(() => 1); // nothing listens on port 1

    const results = await runOrgAssignmentTimeoutSweep(now);
    evidence.unconfirmed = results.map((result) => `${result.taskId}=${result.outcome}`);

    expect(resultFor(results, taskId)).toMatchObject({
      outcome: 'blocked_unconfirmed',
      slotReleased: false,
      attempt: 0,
    });
    expect(taskState(taskId)).toMatchObject({ run_state: 'running', run_error: 'turn_stop_unconfirmed' });
    expect(slotRow(slot)).toMatchObject({ task_id: taskId, released_at: null });
    expect(evidenceRows(taskId)).toBe(1);
    expect(evidenceRows(taskId, 'timeout')).toBe(0); // no retry budget was spent

    // A second sweep repeats no evidence and still releases nothing.
    const again = await runOrgAssignmentTimeoutSweep(now);
    expect(resultFor(again, taskId)).toMatchObject({ outcome: 'blocked_unconfirmed', slotReleased: false });
    expect(evidenceRows(taskId)).toBe(1);
    expect(slotRow(slot)).toMatchObject({ task_id: taskId, released_at: null });

    setOrgBackendPortProviderForTests(null);
  });
});

describe('backend stop evidence', () => {
  let server: http.Server;
  let processing = false;
  const requests: string[] = [];
  /** Bodies of the cancel requests, in order — a stop that does not name its turn is a no-op. */
  const cancelRequests: string[] = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      requests.push(`${req.method} ${req.url}`);
      if ((req.url ?? '').endsWith('/cancel')) {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          cancelRequests.push(body);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end('{}');
        });
        return;
      }
      const match = /^\/api\/conversations\/([^/?]+)$/.exec(req.url ?? '');
      if (!match) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end('{}');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: decodeURIComponent(match[1]), runtime: { is_processing: processing } }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    setOrgBackendPortProviderForTests(() => (server.address() as AddressInfo).port);
  });

  afterAll(async () => {
    setOrgBackendPortProviderForTests(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('only calls a turn stopped when the backend says it stopped', async () => {
    processing = true;
    expect(await verifyTurnTerminated('conv-live', 1)).toBe('still_processing');

    processing = false;
    expect(await verifyTurnTerminated('conv-live', 5_000)).toBe('terminated');
  });

  it('treats an unreachable backend and a missing conversation as unverifiable, never as stopped', async () => {
    setOrgBackendPortProviderForTests(() => 1);
    expect(await verifyTurnTerminated('conv-live', 1)).toBe('unverifiable');
    setOrgBackendPortProviderForTests(() => (server.address() as AddressInfo).port);
    expect(await verifyTurnTerminated(null, 1)).toBe('unverifiable');
  });

  it('cancels the turn, waits for the backend, and only then frees the attempt', async () => {
    const now = baseNow();
    const taskId = 'task-confirmed';
    processing = false;
    insertRunningTask(taskId, {
      runStartedAt: now - 31 * MINUTE_MS,
      updatedAt: now,
      conversationId: 'conv-confirmed',
      folderPath: teamFolder,
      projectId: 'proj-confirmed',
    });
    const slot = holdSlot(taskId);
    // The live attempt's turn only exists in the dispatch checkpoint; a real
    // AionCore rejects a cancel that does not name it, so the request must carry it.
    seedDispatchCheckpoint(taskId, 'conv-confirmed', 'turn-confirmed');
    requests.length = 0;
    cancelRequests.length = 0;

    expect(await confirmTimedOutAttemptStopped(assignment({ taskId, conversationId: 'conv-confirmed' }))).toBe(
      'confirmed'
    );
    expect(requests).toContain('POST /api/conversations/conv-confirmed/cancel');
    expect(cancelRequests.at(-1)).toContain('"turn_id":"turn-confirmed"');

    // The trace the attempt left behind in its own folder.
    fs.writeFileSync(path.join(teamFolder, 'confirmed-output.txt'), 'written by the attempt');

    const results = await runOrgAssignmentTimeoutSweep(now);
    evidence.confirmed = results.map((result) => `${result.taskId}=${result.outcome}`);

    expect(resultFor(results, taskId)).toMatchObject({ outcome: 'blocked_for_retry', attempt: 1, slotReleased: true });
    expect(taskState(taskId)).toMatchObject({
      run_state: 'blocked',
      run_error: 'timed_out_after_30m',
      run_ended_at: expect.any(Number),
      concurrency_slot: null,
    });
    expect(slotRow(slot)).toMatchObject({ task_id: null, released_at: expect.any(Number) });
    expect(evidenceRows(taskId, 'timeout')).toBe(1);
  });

  it('requeues a proven-stopped attempt that left nothing behind', async () => {
    const now = baseNow();
    const taskId = 'task-requeued';
    const cleanFolder = path.join(harness.dataDir, 'clean-team');
    fs.mkdirSync(cleanFolder, { recursive: true });
    processing = false;
    insertRunningTask(taskId, {
      runStartedAt: now - 31 * MINUTE_MS,
      updatedAt: now,
      conversationId: 'conv-requeued',
      folderPath: cleanFolder,
      projectId: 'proj-requeued',
    });
    const slot = holdSlot(taskId);

    const results = await runOrgAssignmentTimeoutSweep(now);
    evidence.requeued = results.map((result) => `${result.taskId}=${result.outcome}`);

    expect(resultFor(results, taskId)).toMatchObject({ outcome: 'requeued', attempt: 1, slotReleased: true });
    expect(taskState(taskId)).toMatchObject({
      run_state: 'queued',
      status: 'planned',
      run_error: 'timed_out_after_30m',
      run_started_at: null,
      run_ended_at: expect.any(Number),
      concurrency_slot: null,
    });
    expect(slotRow(slot)?.released_at).toEqual(expect.any(Number));
    expect(evidenceRows(taskId, 'timeout')).toBe(1);

    console.log('[phase3-timeout-runtime evidence]', JSON.stringify(evidence, null, 2));
  });
});
