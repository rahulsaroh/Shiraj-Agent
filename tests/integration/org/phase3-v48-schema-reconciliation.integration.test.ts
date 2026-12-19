/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 3: the V48 reconciliation of the operational-control tables, on a real
 * SQLite file that was built by the real V42/V43 migrations.
 *
 * V43 shipped `org_task_cancellations` without `status`/`result` and
 * `org_task_concurrency` as one row per team, while the services that own those
 * tables write the outcome columns and address a slot by (team_id,
 * slot_number). This test upgrades a seeded V43 database, checks that the
 * existing configuration, counters and in-flight slot ownership survive, and
 * then drives the real `OrgTaskExecutionServiceV2` against the upgraded file so
 * the schema is proven by actual execution and cancellation, not by DDL alone.
 *
 * Disposable here: the SQLite file lives in a temporary directory. The driver
 * implementation is the one substitution, because better-sqlite3 cannot load
 * under this sandbox's Node ABI; the SQL, the migrations and the services are
 * the production ones.
 */

import fs from 'node:fs';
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
  harness.dataDir = mkdtempSync(join(tmpdir(), 'aionui-phase3-v48-'));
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
import { getOrgTaskExecutionServiceV2 } from '@process/services/org/orgTaskExecutionServiceV2';
import { OrgFolderBoundaryService } from '@process/services/org/orgFolderBoundaryService';

const LEGACY_TEAM = 'team-billing';
const LEGACY_MAX_CONCURRENCY = 3;
const LEGACY_ACTIVE_SLOTS = 2;
const LEGACY_RUNNING_TASK = 'task-legacy-running';
const LEGACY_STARTED_AT = 1_700_000_000_000;
const LEGACY_PROCESSED_REQUEST = 'cancel-legacy-processed';
const LEGACY_PENDING_REQUEST = 'cancel-legacy-pending';
const EXEC_TASK = 'task-v2-exec';
const LEGACY_PENDING_TASK = 'task-legacy-pending';
const LEGACY_RESULT_NOTE = 'Reconciled from legacy record; outcome not recorded';

let driver: ISqliteDriver;
let teamFolder = '';

const evidence: Record<string, unknown> = {};

function tableColumns(table: string): string[] {
  return (driver.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((row) => row.name);
}

function slots() {
  return driver
    .prepare(
      `SELECT slot_number, max_concurrency, task_id, acquired_at, released_at
       FROM org_task_concurrency WHERE team_id = ? ORDER BY slot_number`
    )
    .all(LEGACY_TEAM) as Array<{
    slot_number: number;
    max_concurrency: number;
    task_id: string | null;
    acquired_at: number | null;
  }>;
}

function taskRow(taskId: string) {
  return driver
    .prepare(
      'SELECT id, status, run_state, team_id, folder_path, concurrency_slot, cancel_reason FROM org_tasks WHERE id = ?'
    )
    .get(taskId) as
    | {
        status: string;
        run_state: string;
        team_id: string | null;
        folder_path: string | null;
        concurrency_slot: number | null;
        cancel_reason: string | null;
      }
    | undefined;
}

function cancellationRow(taskId: string) {
  return driver
    .prepare(
      `SELECT status, result, processed_at FROM org_task_cancellations
       WHERE task_id = ? ORDER BY requested_at DESC LIMIT 1`
    )
    .get(taskId) as { status: string | null; result: string | null; processed_at: number | null } | undefined;
}

beforeAll(async () => {
  teamFolder = path.join(harness.dataDir, 'billing');
  fs.mkdirSync(teamFolder, { recursive: true });
  driver = createTestDatabase(path.join(harness.dataDir, 'aionui.db'));

  // A V43 database: the org schema as the released migration built it.
  await migration_v42.up(driver);
  await migration_v43.up(driver);

  const now = LEGACY_STARTED_AT;
  driver
    .prepare('INSERT INTO org_departments (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run('dept-revenue', 'Revenue', now, now);
  driver
    .prepare(
      'INSERT INTO org_teams (id, name, department_id, folder, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(LEGACY_TEAM, 'Billing', 'dept-revenue', teamFolder, now, now);
  driver
    .prepare(
      `INSERT INTO org_tasks (id, title, status, team_id, run_state, concurrency_slot, run_started_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(LEGACY_RUNNING_TASK, 'Legacy runbook', 'in_progress', LEGACY_TEAM, 'running', 1, now, now, now);
  driver
    .prepare('INSERT INTO org_tasks (id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(EXEC_TASK, 'Ship the invoice export', 'planned', now, now);
  driver
    .prepare('INSERT INTO org_tasks (id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(LEGACY_PENDING_TASK, 'Reconcile the ledger', 'planned', now, now);
  // Two legacy requests: one that was processed before outcome tracking existed,
  // one that never was.
  driver
    .prepare(
      `INSERT INTO org_task_cancellations (id, task_id, requested_by, requested_at, reason, processed_at)
       VALUES (?, ?, 'operator', ?, 'superseded', ?)`
    )
    .run(LEGACY_PROCESSED_REQUEST, LEGACY_RUNNING_TASK, now, now + 1);
  driver
    .prepare(
      `INSERT INTO org_task_cancellations (id, task_id, requested_by, requested_at, reason, processed_at)
       VALUES (?, ?, 'operator', ?, 'stop', NULL)`
    )
    .run(LEGACY_PENDING_REQUEST, LEGACY_PENDING_TASK, now);
  driver
    .prepare('INSERT INTO org_task_concurrency (team_id, max_concurrent, active_slots, updated_at) VALUES (?, ?, ?, ?)')
    .run(LEGACY_TEAM, LEGACY_MAX_CONCURRENCY, LEGACY_ACTIVE_SLOTS, now);

  await migration_v48.up(driver);
  // The team's authorized folder, in the same driver the service under test reads.
  await new OrgFolderBoundaryService(driver).setBoundary(LEGACY_TEAM, teamFolder);
});

afterAll(() => {
  console.log('[phase3 v48 reconciliation evidence]', JSON.stringify(evidence));
  driver?.close();
});

describe('V48 reconciles the cancellation and concurrency tables in place', () => {
  it('adds cancellation outcome columns and closes out already-processed legacy requests', () => {
    const columns = tableColumns('org_task_cancellations');
    const processed = cancellationRow(LEGACY_RUNNING_TASK);
    const pending = cancellationRow(LEGACY_PENDING_TASK);

    evidence.cancellationOutcomes = { columns, processed, pending };

    expect(columns).toEqual(expect.arrayContaining(['status', 'result']));
    // A request handled before status existed must not read as still-pending work.
    expect(processed).toMatchObject({ status: 'completed', result: LEGACY_RESULT_NOTE });
    expect(processed?.processed_at).not.toBeNull();
    // A request that was never processed stays genuinely pending.
    expect(pending).toMatchObject({ status: 'pending', result: null, processed_at: null });
  });

  it('rebuilds one concurrency row per slot while keeping the configured limit and slot ownership', () => {
    const rows = slots();
    const archived = driver
      .prepare('SELECT team_id, max_concurrent, active_slots FROM org_task_concurrency_v43 WHERE team_id = ?')
      .get(LEGACY_TEAM);

    evidence.concurrencySlots = { columns: tableColumns('org_task_concurrency'), rows, archived };

    expect(tableColumns('org_task_concurrency')).toEqual(
      expect.arrayContaining([
        'id',
        'team_id',
        'slot_number',
        'max_concurrency',
        'task_id',
        'acquired_at',
        'released_at',
      ])
    );
    // Config row (slot 0) keeps the team's limit; slots cover the wider of the
    // configured limit and the count of work that was in flight.
    expect(rows[0]).toMatchObject({ slot_number: 0, max_concurrency: LEGACY_MAX_CONCURRENCY });
    expect(rows.map((row) => row.slot_number)).toEqual([0, 1, 2, 3]);
    // The running task keeps the slot it was counted under.
    expect(rows[1]).toMatchObject({ task_id: LEGACY_RUNNING_TASK, acquired_at: LEGACY_STARTED_AT });
    expect(rows[2].task_id).toBeNull();
    expect(rows[3].task_id).toBeNull();
    // Legacy rows are archived, not dropped.
    expect(archived).toMatchObject({ max_concurrent: LEGACY_MAX_CONCURRENCY, active_slots: LEGACY_ACTIVE_SLOTS });
  });

  it('can be re-run on an already reconciled database without changing anything', () => {
    const before = {
      slots: slots(),
      cancellations: driver.prepare('SELECT COUNT(*) AS total FROM org_task_cancellations').get(),
      archive: driver.prepare('SELECT COUNT(*) AS total FROM org_task_concurrency_v43').get(),
    };
    const columnsBefore = tableColumns('org_task_concurrency');

    expect(() => migration_v48.up(driver)).not.toThrow();

    const after = {
      slots: slots(),
      cancellations: driver.prepare('SELECT COUNT(*) AS total FROM org_task_cancellations').get(),
      archive: driver.prepare('SELECT COUNT(*) AS total FROM org_task_concurrency_v43').get(),
    };
    evidence.rerunIdempotence = { before, after };

    expect(after).toEqual(before);
    expect(tableColumns('org_task_concurrency')).toEqual(columnsBefore);
  });
});

describe('the real V2 service runs on the reconciled schema', () => {
  it('acquires a free slot for a task and releases it again on cancellation', async () => {
    const service = getOrgTaskExecutionServiceV2(driver);

    const prepared = await service.prepareExecution({
      taskId: EXEC_TASK,
      teamId: LEGACY_TEAM,
      folderPath: teamFolder,
    });

    const claimed = slots();
    const running = taskRow(EXEC_TASK);

    evidence.v2Execution = { prepared, claimed, running };

    expect(prepared).toMatchObject({ success: true, state: 'running', concurrencySlot: 2 });
    // Slot 1 is the legacy task's; the new task takes the next free one.
    expect(claimed[1]).toMatchObject({ task_id: LEGACY_RUNNING_TASK, released_at: null });
    expect(claimed[2].task_id).toBe(EXEC_TASK);
    expect(running).toMatchObject({
      run_state: 'running',
      team_id: LEGACY_TEAM,
      folder_path: teamFolder,
      concurrency_slot: 2,
    });

    const cancelled = await service.cancelExecution(EXEC_TASK, LEGACY_TEAM, 'Operator stopped the export');

    const cancellation = cancellationRow(EXEC_TASK);
    const status = service.getExecutionStatus(EXEC_TASK);
    const released = slots();

    evidence.v2Cancellation = { cancelled, cancellation, status, released };

    expect(cancelled).toMatchObject({ success: true, state: 'cancelled' });
    // The request reaches a terminal outcome, so it stops gating the task.
    expect(cancellation).toMatchObject({ status: 'completed', result: 'Operator stopped the export' });
    expect(cancellation?.processed_at).not.toBeNull();
    expect(status).toMatchObject({ state: 'cancelled', cancellationPending: false });
    expect(released[2].task_id).toBeNull();
    expect(released[2].released_at).not.toBeNull();
    expect(taskRow(EXEC_TASK)).toMatchObject({ run_state: 'cancelled', cancel_reason: 'Operator stopped the export' });
  });

  it('holds the reconciled limit: the two remaining slots fill, the third request is queued', async () => {
    const service = getOrgTaskExecutionServiceV2(driver);
    const now = Date.now();
    const createTask = (id: string, title: string) =>
      driver
        .prepare('INSERT INTO org_tasks (id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, title, 'planned', now, now);

    // Slot 1 still belongs to the legacy in-flight task, so two of the three
    // slots are free.
    const fillers = ['task-v2-fill-a', 'task-v2-fill-b'];
    const accepted: unknown[] = [];
    for (const id of fillers) {
      createTask(id, `Export ${id}`);
      accepted.push(await service.prepareExecution({ taskId: id, teamId: LEGACY_TEAM, folderPath: teamFolder }));
    }

    const third = 'task-v2-over-limit';
    createTask(third, 'Third export');
    const refused = await service.prepareExecution({ taskId: third, teamId: LEGACY_TEAM, folderPath: teamFolder });

    evidence.v2ConcurrencyLimit = { accepted, refused, slots: slots() };

    expect(accepted).toEqual([
      expect.objectContaining({ success: true, concurrencySlot: 2 }),
      expect.objectContaining({ success: true, concurrencySlot: 3 }),
    ]);
    expect(refused).toMatchObject({ success: false, state: 'queued' });
    expect(taskRow(third)?.concurrency_slot).toBeNull();
  });

  it('still gates a task whose pre-existing request was never processed', async () => {
    const service = getOrgTaskExecutionServiceV2(driver);
    const status = service.getExecutionStatus(LEGACY_PENDING_TASK);
    const refused = await service.prepareExecution({
      taskId: LEGACY_PENDING_TASK,
      teamId: LEGACY_TEAM,
      folderPath: teamFolder,
    });

    evidence.v2LegacyPendingRequest = { status, refused };

    // The backfill left this one pending on purpose: nothing ever handled it, so
    // it must keep blocking the task rather than be optimistically closed.
    expect(status).toMatchObject({ cancellationPending: true });
    expect(refused).toMatchObject({ success: false, state: 'cancelled' });
  });
});
