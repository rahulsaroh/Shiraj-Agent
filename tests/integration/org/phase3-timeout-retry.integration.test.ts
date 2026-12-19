/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 3: assignment timeout and safe retry, on a real SQLite file built by
 * the real V42/V43/V48 migrations.
 *
 * The working plan gives every assignment 30 minutes and at most one automatic
 * retry, and only for work that is safe to redo: when the timed-out attempt may
 * have changed files or caused an external side effect, the retry must stay a
 * deliberate operator action. These tests drive the real `OrgTaskTimeoutService`
 * against real rows — including a real concurrency slot — and check that the
 * earlier attempt's slot is released, that the retry budget is enforced across
 * two timed-out attempts, and that the timeout evidence lands durably in
 * `org_task_cancellations`.
 *
 * Disposable here: the SQLite file lives in a temporary directory. The driver
 * implementation is the one substitution, because better-sqlite3 cannot load
 * under this sandbox's Node ABI; the SQL, the migrations and the services are
 * the production ones.
 */

import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

import { createTestDatabase } from '../../unit/pipeline/testDbHelper';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { migration_v42 } from '@process/services/database/migrations/migrationsV42';
import { migration_v43 } from '@process/services/database/migrations/migrationsV43';
import { migration_v48 } from '@process/services/database/migrations/migrationsV48';
import { OrgTaskConcurrencyService } from '@process/services/org/orgTaskConcurrencyService';
import { DEFAULT_ASSIGNMENT_TIMEOUT_MS, OrgTaskTimeoutService } from '@process/services/org/orgTaskTimeoutService';

const TEAM = 'team-timeout';
const NOW = 1_800_000_000_000;
const MINUTE = 60_000;

let driver: ISqliteDriver;
let timeout: OrgTaskTimeoutService;
let concurrency: OrgTaskConcurrencyService;

function insertTask(
  id: string,
  options: {
    runState?: string;
    runStartedAt?: number | null;
    status?: string;
    teamId?: string | null;
  } = {}
): void {
  driver
    .prepare(
      `INSERT INTO org_tasks (id, title, team_id, status, run_state, run_started_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      id,
      options.teamId === undefined ? TEAM : options.teamId,
      options.status ?? 'planned',
      options.runState ?? 'queued',
      options.runStartedAt ?? null,
      NOW,
      NOW
    );
}

function taskRow(taskId: string) {
  return driver
    .prepare(
      `SELECT id, status, run_state, run_started_at, run_ended_at, run_error, concurrency_slot, blocker_reason
       FROM org_tasks WHERE id = ?`
    )
    .get(taskId) as
    | {
        status: string;
        run_state: string;
        run_started_at: number | null;
        run_ended_at: number | null;
        run_error: string | null;
        concurrency_slot: number | null;
        blocker_reason: string | null;
      }
    | undefined;
}

function lastEvidence(taskId: string) {
  return driver
    .prepare(
      `SELECT requested_by, result, status, reason FROM org_task_cancellations
       WHERE task_id = ? ORDER BY requested_at DESC LIMIT 1`
    )
    .get(taskId) as { requested_by: string; result: string; status: string; reason: string } | undefined;
}

beforeAll(async () => {
  // Resolve the temp data dir through the mocked module so the directory is
  // guaranteed to exist before the database file is created inside it.
  const { getDataPath } = await import('@process/utils');
  driver = createTestDatabase(path.join(getDataPath(), 'aionui.db'));

  // The org schema as the released migrations build it, up to the V48
  // reconciliation the timeout evidence rows depend on (status/result).
  await migration_v42.up(driver);
  await migration_v43.up(driver);
  await migration_v48.up(driver);

  driver
    .prepare('INSERT INTO org_departments (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run('dept-qa', 'Quality', NOW, NOW);
  driver
    .prepare(
      'INSERT INTO org_teams (id, name, department_id, folder, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(TEAM, 'Timeout QA', 'dept-qa', harness.dataDir, NOW, NOW);

  timeout = new OrgTaskTimeoutService(driver);
  concurrency = new OrgTaskConcurrencyService(driver);
});

afterAll(() => {
  driver?.close();
});

describe('Phase 3 assignment timeout', () => {
  it('uses the 30-minute window and finds only running assignments past it', () => {
    expect(DEFAULT_ASSIGNMENT_TIMEOUT_MS).toBe(30 * MINUTE);
    expect(timeout.getTimeoutMs()).toBe(DEFAULT_ASSIGNMENT_TIMEOUT_MS);

    insertTask('task-boundary-hit', { runState: 'running', runStartedAt: NOW - 30 * MINUTE });
    insertTask('task-overdue', { runState: 'running', runStartedAt: NOW - 31 * MINUTE });
    insertTask('task-fresh', { runState: 'running', runStartedAt: NOW - 29 * MINUTE });
    insertTask('task-queued-old', { runState: 'queued', runStartedAt: NOW - 60 * MINUTE });

    const found = timeout.findTimedOutAssignments(NOW).map((assignment) => assignment.taskId);

    expect(found).toEqual(['task-overdue', 'task-boundary-hit']);
  });

  it('auto-retries a safely retryable attempt exactly once, releasing the earlier slot', () => {
    insertTask('task-safe-retry', { runState: 'running', runStartedAt: NOW - 31 * MINUTE });
    const slot = concurrency.acquireSlot(TEAM, 'task-safe-retry');
    expect(slot).not.toBeNull();

    const first = timeout.handleTimedOutAssignment('task-safe-retry', { sideEffectsPossible: false, now: NOW });

    expect(first.outcome).toBe('requeued');
    expect(first.attempt).toBe(1);
    expect(first.slotReleased).toBe(true);
    expect(concurrency.getTaskInSlot(TEAM, slot as number)).toBeNull();

    const row = taskRow('task-safe-retry');
    expect(row?.run_state).toBe('queued');
    expect(row?.run_started_at).toBeNull();
    expect(row?.status).toBe('planned');
    expect(row?.concurrency_slot).toBeNull();
    expect(row?.run_error).toBe('timed_out_after_30m');

    const evidence = lastEvidence('task-safe-retry');
    expect(evidence?.result).toBe('timeout');
    expect(evidence?.status).toBe('completed');
    expect(evidence?.requested_by).toBe('timeout-sweeper');

    // The retry itself times out: the budget is spent, so the second timeout
    // must park the assignment instead of retrying again.
    driver
      .prepare(`UPDATE org_tasks SET run_state = 'running', run_started_at = ?, status = 'in_progress' WHERE id = ?`)
      .run(NOW - 31 * MINUTE, 'task-safe-retry');

    const second = timeout.handleTimedOutAssignment('task-safe-retry', { sideEffectsPossible: false, now: NOW });

    expect(second.outcome).toBe('blocked_for_retry');
    expect(second.attempt).toBe(2);
    expect(second.reason).toContain('automatic retry budget');
    expect(timeout.getTimedOutAttemptCount('task-safe-retry')).toBe(2);
    expect(taskRow('task-safe-retry')?.run_state).toBe('blocked');
  });

  it('parks an attempt that may have changed files for a deliberate retry', () => {
    insertTask('task-risky-timeout', { runState: 'running', runStartedAt: NOW - 45 * MINUTE });
    const slot = concurrency.acquireSlot(TEAM, 'task-risky-timeout');
    expect(slot).not.toBeNull();

    const result = timeout.handleTimedOutAssignment('task-risky-timeout', { now: NOW });

    expect(result.outcome).toBe('blocked_for_retry');
    expect(result.attempt).toBe(1);
    expect(result.slotReleased).toBe(true);
    expect(result.reason).toContain('may have changed files');
    expect(result.reason).toContain('deliberate retry required');

    const row = taskRow('task-risky-timeout');
    expect(row?.run_state).toBe('blocked');
    expect(row?.status).toBe('blocked');
    expect(row?.blocker_reason).toBe(result.reason);
    expect(row?.run_ended_at).toBe(NOW);
    expect(row?.concurrency_slot).toBeNull();
    expect(concurrency.getTaskInSlot(TEAM, slot as number)).toBeNull();
  });

  it('sweeps a batch: safe work requeues, risky work parks, fresh work is untouched', () => {
    insertTask('task-sweep-safe', { runState: 'running', runStartedAt: NOW - 40 * MINUTE });
    insertTask('task-sweep-risky', { runState: 'running', runStartedAt: NOW - 40 * MINUTE });
    insertTask('task-sweep-fresh', { runState: 'running', runStartedAt: NOW - 5 * MINUTE });

    const results = timeout.sweepTimedOutAssignments({
      now: NOW,
      sideEffectsPossible: (assignment) => assignment.taskId !== 'task-sweep-safe',
    });

    const byTask = new Map(results.map((result) => [result.taskId, result.outcome]));
    expect(byTask.get('task-sweep-safe')).toBe('requeued');
    expect(byTask.get('task-sweep-risky')).toBe('blocked_for_retry');
    expect(byTask.has('task-sweep-fresh')).toBe(false);
    expect(taskRow('task-sweep-fresh')?.run_state).toBe('running');
  });

  it('requeues a parked assignment only on a deliberate retry, and records it', () => {
    insertTask('task-manual-retry', { runState: 'running', runStartedAt: NOW - 50 * MINUTE });
    const parked = timeout.handleTimedOutAssignment('task-manual-retry', { now: NOW });
    expect(parked.outcome).toBe('blocked_for_retry');
    expect(taskRow('task-manual-retry')?.run_state).toBe('blocked');

    const retried = timeout.retryAssignment('task-manual-retry', { actorId: 'operator-1', now: NOW + MINUTE });

    expect(retried.outcome).toBe('requeued');
    const row = taskRow('task-manual-retry');
    expect(row?.run_state).toBe('queued');
    expect(row?.status).toBe('planned');
    expect(row?.blocker_reason).toBeNull();
    expect(row?.run_error).toBeNull();
    expect(row?.run_ended_at).toBeNull();

    const evidence = lastEvidence('task-manual-retry');
    expect(evidence?.result).toBe('timeout_retry');
    expect(evidence?.requested_by).toBe('operator-1');

    // A retry is rejected while the assignment is already in flight.
    driver
      .prepare(`UPDATE org_tasks SET run_state = 'running', run_started_at = ? WHERE id = ?`)
      .run(NOW, 'task-manual-retry');
    expect(timeout.retryAssignment('task-manual-retry', { now: NOW }).outcome).toBe('stale');
    expect(timeout.retryAssignment('task-does-not-exist', { now: NOW }).outcome).toBe('not_found');
  });

  it('leaves an assignment that finished between discovery and handling alone', () => {
    insertTask('task-stale-race', { runState: 'running', runStartedAt: NOW - 31 * MINUTE });
    const discovered = timeout
      .findTimedOutAssignments(NOW)
      .some((assignment) => assignment.taskId === 'task-stale-race');
    expect(discovered).toBe(true);

    // The run completes before the handler gets to it.
    driver
      .prepare(`UPDATE org_tasks SET run_state = 'completed', status = 'completed' WHERE id = ?`)
      .run('task-stale-race');

    const result = timeout.handleTimedOutAssignment('task-stale-race', { now: NOW });

    expect(result.outcome).toBe('stale');
    expect(taskRow('task-stale-race')?.status).toBe('completed');
    expect(timeout.getTimedOutAttemptCount('task-stale-race')).toBe(0);
    expect(lastEvidence('task-stale-race')).toBeUndefined();
  });
});
