/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 3: cancelling a task stops the work it commissioned, exactly.
 *
 * A task that commissions another one does not have to make the commissioned
 * task depend on it, so the declared dependency list is not enough to find the
 * work a cancellation has to stop. The dispatch writes the link instead: a run
 * is stored under the task id that keys it and names the directive it executes,
 * and every directive names the directive it came from. That chain is durable —
 * it lives in the columns, not in a JSON blob or in memory — so the walk
 * survives a restart. It is also exact: only directives storage holds a real
 * task for are reported, a dispatch that passes through a non-task delegation is
 * still followed, and a run that never was a task (a cron tick) contributes
 * nothing.
 *
 * Everything below runs the real cancellation service against a disposable
 * SQLite file at the current schema. The driver implementation is the only
 * substitution, because better-sqlite3 cannot load under this sandbox's Node ABI.
 */

import fs from 'node:fs';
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
  harness.dataDir = mkdtempSync(join(tmpdir(), 'aionui-phase3-parent-'));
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
import { OrgTaskCancellationService } from '@process/services/org/orgTaskCancellationService';
import { lineageChildIds } from '@process/services/org/orgTaskTree';
import { orgStorageService } from '@process/services/org/orgStorageService';

const TEAM_ID = 'team-billing';
const PARENT_TASK = 'task-hire-parent';
const CHILD_TASK = 'task-hire-child';
const GRANDCHILD_TASK = 'task-hire-grandchild';
const DELEGATED_TASK = 'task-hire-delegated';
const DELEGATION_DIRECTIVE = 'assign-9f3c';
const DECLARED_DEPENDENT = 'task-hire-declared';
const DECOY_TASK = 'task-hire-decoy';
const CYCLE_A = 'task-hire-cycle-a';
const CYCLE_B = 'task-hire-cycle-b';
const UP_PARENT = 'task-hire-up-parent';
const UP_CHILD = 'task-hire-up-child';
const CRON_KEY = 'cron:nightly:billing';
const REASON = 'Superseded by the new plan';

let driver: ISqliteDriver;

function createTask(id: string, dependsOn: string[] = []): void {
  const now = Date.now();
  driver
    .prepare(
      `INSERT INTO org_tasks (id, title, status, team_id, depends_on_task_ids, run_state, created_at, updated_at)
       VALUES (?, ?, 'planned', ?, ?, 'running', ?, ?)`
    )
    .run(id, `Work for ${id}`, TEAM_ID, JSON.stringify(dependsOn), now, now);
}

function createDirective(directiveId: string, parentDirectiveId: string | null): void {
  const now = Date.now();
  driver
    .prepare(
      `INSERT OR REPLACE INTO org_directives
         (directive_id, from_node_id, to_node_id, directive, depth, status, created_at, parent_directive_id)
       VALUES (?, 'node-a', 'node-b', 'work', 1, 'planned', ?, ?)`
    )
    .run(directiveId, now, parentDirectiveId);
}

/**
 * A task dispatch, in the shape the engine writes it: the run is keyed by the
 * task id and its directive carries the same id, so the directive of the run
 * that commissioned this one is the parent link.
 */
function seedDispatch(taskId: string, parentDirectiveId?: string): void {
  const now = Date.now();
  driver
    .prepare(
      `INSERT OR REPLACE INTO org_run_state
         (run_id, directive_id, directive, status, started_at, updated_at, idempotency_key)
       VALUES (?, ?, 'dispatch', 'running', ?, ?, ?)`
    )
    .run(`run-${taskId}`, taskId, now, now, taskId);
  createDirective(taskId, parentDirectiveId ?? null);
}

/** A delegation that is not a task: a hop between two dispatches, with no run of its own. */
function seedDelegation(directiveId: string, parentDirectiveId: string): void {
  createDirective(directiveId, parentDirectiveId);
}

/** A run that never was a task, hanging off a task's directive. */
function seedNonTaskRun(idempotencyKey: string, parentDirectiveId: string): void {
  const now = Date.now();
  driver
    .prepare(
      `INSERT OR REPLACE INTO org_run_state
         (run_id, directive_id, directive, status, started_at, updated_at, idempotency_key)
       VALUES (?, ?, 'cron', 'running', ?, ?, ?)`
    )
    .run(`run-${idempotencyKey}`, idempotencyKey, now, now, idempotencyKey);
  createDirective(idempotencyKey, parentDirectiveId);
}

function taskRow(id: string) {
  return driver.prepare('SELECT status, run_state FROM org_tasks WHERE id = ?').get(id) as
    | { status: string; run_state: string }
    | undefined;
}

beforeAll(async () => {
  fs.mkdirSync(harness.dataDir, { recursive: true });
  driver = await orgStorageService.getDriver();
  await migration_v42.up(driver);
  await migration_v43.up(driver);
  await migration_v48.up(driver);

  // The commissioned chain: parent -> child -> grandchild, none of them declaring
  // a dependency, so only the dispatch links connect them.
  createTask(PARENT_TASK);
  createTask(CHILD_TASK);
  createTask(GRANDCHILD_TASK);
  seedDispatch(PARENT_TASK);
  seedDispatch(CHILD_TASK, PARENT_TASK);
  seedDispatch(GRANDCHILD_TASK, CHILD_TASK);

  // A dispatch commissioned through a delegation that is not itself a task.
  createTask(DELEGATED_TASK);
  seedDelegation(DELEGATION_DIRECTIVE, CHILD_TASK);
  seedDispatch(DELEGATED_TASK, DELEGATION_DIRECTIVE);

  createTask(UP_PARENT);
  createTask(UP_CHILD);
  seedDispatch(UP_PARENT);
  seedDispatch(UP_CHILD, UP_PARENT);

  // Declared dependency only: no dispatch link to the parent.
  createTask(DECLARED_DEPENDENT, [PARENT_TASK]);

  // A dispatch on an unrelated directive chain.
  createTask(DECOY_TASK);
  seedDispatch(DECOY_TASK, 'assign-elsewhere');

  // A run that is not a task but hangs off the parent's directive.
  seedNonTaskRun(CRON_KEY, PARENT_TASK);

  // A lineage cycle: storage does not prove the links are acyclic.
  createTask(CYCLE_A);
  createTask(CYCLE_B);
  seedDispatch(CYCLE_A, CYCLE_B);
  seedDispatch(CYCLE_B, CYCLE_A);
});

afterAll(() => {
  driver?.close();
  try {
    fs.rmSync(harness.dataDir, { recursive: true, force: true });
  } catch {
    // Windows keeps handles on the SQLite file briefly; the temp dir is disposable.
  }
});

describe('exact parent cancellation', () => {
  it('reports the task and the work it commissioned, and nothing else', () => {
    // The delegation hop is followed, and neither the unrelated dispatch nor the
    // cron run is a task that hangs off this one.
    expect(lineageChildIds(driver, PARENT_TASK).toSorted()).toEqual([CHILD_TASK, DELEGATED_TASK, GRANDCHILD_TASK]);

    const cancelled = new OrgTaskCancellationService(driver).cancelTaskTree(PARENT_TASK, 'operator', REASON);

    // The grandchild is two dispatch hops away and the delegated task is three,
    // so finding them proves the walk closes the lineage rather than one hop.
    expect(cancelled.toSorted()).toEqual([
      CHILD_TASK,
      DECLARED_DEPENDENT,
      DELEGATED_TASK,
      GRANDCHILD_TASK,
      PARENT_TASK,
    ]);
    for (const id of [PARENT_TASK, CHILD_TASK, GRANDCHILD_TASK, DELEGATED_TASK, DECLARED_DEPENDENT]) {
      expect(taskRow(id)).toEqual({ status: 'cancelled', run_state: 'cancelled' });
    }

    // A task on an unrelated dispatch chain keeps its work.
    expect(taskRow(DECOY_TASK)).toEqual({ status: 'planned', run_state: 'running' });
  });

  it('does not walk up the lineage: cancelling a child leaves its parent running', () => {
    const cancelled = new OrgTaskCancellationService(driver).cancelTaskTree(UP_CHILD, 'operator', REASON);

    expect(cancelled).toEqual([UP_CHILD]);
    expect(taskRow(UP_PARENT)).toEqual({ status: 'planned', run_state: 'running' });
  });

  it('terminates on a lineage cycle and reports each task once', () => {
    const cancelled = new OrgTaskCancellationService(driver).cancelTaskTree(CYCLE_A, 'operator', REASON);

    expect(cancelled.toSorted()).toEqual([CYCLE_A, CYCLE_B]);
    expect(taskRow(CYCLE_A)).toEqual({ status: 'cancelled', run_state: 'cancelled' });
    expect(taskRow(CYCLE_B)).toEqual({ status: 'cancelled', run_state: 'cancelled' });
  });
});
