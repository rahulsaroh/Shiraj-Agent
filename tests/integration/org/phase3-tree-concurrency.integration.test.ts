/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 3: a task's concurrency budget belongs to its tree, not only to its team.
 *
 * The tree is read from the authoritative task table: dependency edges
 * (`depends_on_task_ids`, matched as whole JSON elements) and recurrence lineage
 * (`recurrence_parent_id`), walked upwards so that a task admitted in the middle
 * of a tree is charged against the same budget as its root, then downwards so a
 * sibling branch cannot run past it either. The count spans every team the tree
 * reaches, is capped by an operator-settable limit (default 3), and is enforced
 * by both admission gates: the SQL execution service and the durable engine's
 * state machine. Everything below runs the real services against a disposable
 * SQLite file at the current schema.
 *
 * Disposable here: the driver implementation is the only substitution, because
 * better-sqlite3 cannot load under this sandbox's Node ABI.
 */

import fs from 'node:fs';
import path from 'node:path';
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
  harness.dataDir = mkdtempSync(join(tmpdir(), 'aionui-phase3-treeconc-'));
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
import { OrgFolderBoundaryService as SqlFolderBoundaryService } from '@process/services/org/orgFolderBoundaryService';
import { orgFolderBoundaryService } from '@process/services/org/orgFolderBoundaryService';
import { orgStorageService } from '@process/services/org/orgStorageService';
import { OrgTaskExecutionServiceV2 } from '@process/services/org/orgTaskExecutionServiceV2';
import { OrgTaskStateMachine as LegacyTaskStateMachine } from '@process/services/org/orgTaskExecutionService';
import {
  DEFAULT_TREE_CONCURRENCY,
  TREE_CONCURRENCY_KEY,
  countRunningInTree,
  hasTreeCapacity,
  readTreeConcurrency,
  taskTreeMemberIds,
} from '@process/services/org/orgTaskTree';

const TEAM_A = 'team-billing';
const TEAM_B = 'team-support';
const ROOT = 'tree-root';
const CHILD_1 = 'tree-child-1';
const CHILD_2 = 'tree-child-2';
const GRANDCHILD = 'tree-child-1-1';
const SERIES = 'tree-series';
const OCCURRENCE = 'tree-series-occurrence';
const SERIES_CHILD = 'tree-series-child';
const CROSS_TEAM = 'tree-cross-team';
const DECOY = 'tree-root-decoy';
const DECOY_CHILD = 'tree-decoy-child';
const COMMISSION_ROOT = 'tree-commission-root';
const COMMISSION_CHILD = 'tree-commission-child';
const COMMISSION_GRANDCHILD = 'tree-commission-grandchild';
const COMMISSION_DELEGATED = 'tree-commission-delegated';
const COMMISSION_HOP = 'assign-commission-hop';
const COMMISSION_CRON = 'cron:commission-sync';
const COMMISSION_DECOY = 'tree-commission-decoy';
const COMMISSION_CYCLE_A = 'tree-commission-cycle-a';
const COMMISSION_CYCLE_B = 'tree-commission-cycle-b';

let driver: ISqliteDriver;
let teamFolderA = '';
let teamFolderB = '';

function createTask(id: string, teamId: string, dependsOn: string[] = [], recurrenceParentId?: string): void {
  const now = Date.now();
  driver
    .prepare(
      `INSERT INTO org_tasks (id, title, status, team_id, depends_on_task_ids, recurrence_parent_id, run_state, created_at, updated_at)
       VALUES (?, ?, 'planned', ?, ?, ?, 'queued', ?, ?)`
    )
    .run(id, `Work for ${id}`, teamId, JSON.stringify(dependsOn), recurrenceParentId ?? null, now, now);
}

function setRunState(id: string, runState: string, status = 'in_progress'): void {
  driver.prepare('UPDATE org_tasks SET run_state = ?, status = ? WHERE id = ?').run(runState, status, id);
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

/** A delegation that is not a task: a directive with no run of its own. */
function seedDelegation(directiveId: string, parentDirectiveId: string): void {
  createDirective(directiveId, parentDirectiveId);
}

/** A cron run that never became a task: the directive exists, the task does not. */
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

beforeAll(async () => {
  teamFolderA = path.join(harness.dataDir, 'billing');
  teamFolderB = path.join(harness.dataDir, 'support');
  fs.mkdirSync(teamFolderA, { recursive: true });
  fs.mkdirSync(teamFolderB, { recursive: true });
  driver = await orgStorageService.getDriver();
  await migration_v42.up(driver);
  await migration_v43.up(driver);
  await migration_v48.up(driver);

  const now = Date.now();
  driver
    .prepare('INSERT INTO org_departments (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run('dept-ops', 'Operations', now, now);
  for (const [id, name, folder] of [
    [TEAM_A, 'Billing', teamFolderA],
    [TEAM_B, 'Support', teamFolderB],
  ]) {
    driver
      .prepare(
        'INSERT INTO org_teams (id, name, department_id, folder, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(id, name, 'dept-ops', folder, now, now);
  }
  const boundaries = new SqlFolderBoundaryService(driver);
  await boundaries.setBoundary(TEAM_A, teamFolderA);
  await boundaries.setBoundary(TEAM_B, teamFolderB);
  await orgFolderBoundaryService.setBoundary(TEAM_A, teamFolderA);

  // One tree with two branches, an occurrence that belongs to a series through
  // lineage rather than dependencies, and a member that reaches into team B.
  createTask(ROOT, TEAM_A);
  createTask(CHILD_1, TEAM_A, [ROOT]);
  createTask(CHILD_2, TEAM_A, [ROOT]);
  createTask(GRANDCHILD, TEAM_A, [CHILD_1]);
  createTask(CROSS_TEAM, TEAM_B, [ROOT]);
  createTask(SERIES, TEAM_A);
  createTask(SERIES_CHILD, TEAM_A, [SERIES]);
  createTask(OCCURRENCE, TEAM_A, [ROOT], SERIES);
  // A decoy whose id merely starts with the others', and its own child.
  createTask(DECOY, TEAM_A);
  createTask(DECOY_CHILD, TEAM_A, [DECOY]);

  // A commissioned chain: nothing below declares a dependency, so only the
  // dispatch edge ties these tasks into one tree. The delegation hop is a
  // directive without a run, and the cron run never became a task at all.
  createTask(COMMISSION_ROOT, TEAM_A);
  createTask(COMMISSION_CHILD, TEAM_A);
  createTask(COMMISSION_GRANDCHILD, TEAM_A);
  createTask(COMMISSION_DELEGATED, TEAM_A);
  createTask(COMMISSION_DECOY, TEAM_B);
  createTask(COMMISSION_CYCLE_A, TEAM_B);
  createTask(COMMISSION_CYCLE_B, TEAM_B);
  seedDispatch(COMMISSION_ROOT);
  seedDispatch(COMMISSION_CHILD, COMMISSION_ROOT);
  seedDispatch(COMMISSION_GRANDCHILD, COMMISSION_CHILD);
  seedDelegation(COMMISSION_HOP, COMMISSION_CHILD);
  seedDispatch(COMMISSION_DELEGATED, COMMISSION_HOP);
  seedNonTaskRun(COMMISSION_CRON, COMMISSION_CHILD);
  seedDispatch(COMMISSION_DECOY, 'assign-elsewhere');
  seedDispatch(COMMISSION_CYCLE_A, COMMISSION_CYCLE_B);
  seedDispatch(COMMISSION_CYCLE_B, COMMISSION_CYCLE_A);
});

afterAll(() => {
  driver?.close();
  try {
    fs.rmSync(harness.dataDir, { recursive: true, force: true });
  } catch {
    // Windows keeps handles on the SQLite file briefly; the temp dir is disposable.
  }
});

describe('task tree membership', () => {
  it('walks up to the root and down every branch, through dependency and recurrence lineage', () => {
    const members = taskTreeMemberIds(driver, GRANDCHILD).toSorted();

    expect(members).toEqual(
      [ROOT, CHILD_1, CHILD_2, GRANDCHILD, CROSS_TEAM, SERIES, SERIES_CHILD, OCCURRENCE].toSorted()
    );
    // The decoy tree is a different tree, even though its id starts the same way.
    expect(members).not.toContain(DECOY);
    expect(taskTreeMemberIds(driver, DECOY_CHILD).toSorted()).toEqual([DECOY, DECOY_CHILD].toSorted());
    // Asked about the series, the same tree comes back.
    expect(taskTreeMemberIds(driver, SERIES).toSorted()).toEqual(members);
  });
});

describe('tree concurrency budget', () => {
  it('counts running members across teams and stops admitting a fourth without touching other trees', () => {
    expect(readTreeConcurrency(driver)).toBe(DEFAULT_TREE_CONCURRENCY);

    setRunState(CHILD_1, 'running');
    setRunState(CROSS_TEAM, 'running');
    setRunState(OCCURRENCE, 'running');
    setRunState(DECOY, 'running');

    expect(countRunningInTree(driver, GRANDCHILD)).toBe(3);
    expect(hasTreeCapacity(driver, GRANDCHILD)).toBe(false);
    expect(countRunningInTree(driver, DECOY_CHILD)).toBe(1);
    expect(hasTreeCapacity(driver, DECOY_CHILD)).toBe(true);
  });

  it('honours the stored operator override', () => {
    driver
      .prepare('INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)')
      .run(TREE_CONCURRENCY_KEY, '1', Date.now());
    expect(readTreeConcurrency(driver)).toBe(1);
    expect(hasTreeCapacity(driver, DECOY_CHILD)).toBe(false);

    driver.prepare('DELETE FROM org_state WHERE key = ?').run(TREE_CONCURRENCY_KEY);
    expect(hasTreeCapacity(driver, DECOY_CHILD)).toBe(true);
  });
});

describe('admission gates', () => {
  it('keeps the SQL execution service from starting a task whose tree is full', async () => {
    const service = new OrgTaskExecutionServiceV2(driver);
    const blocked = await service.prepareExecution({ taskId: GRANDCHILD, teamId: TEAM_A, folderPath: teamFolderA });

    expect(blocked).toMatchObject({ success: false, state: 'queued' });
    expect(blocked.error).toContain('concurrency limit (3 running)');
    expect(driver.prepare('SELECT run_state FROM org_tasks WHERE id = ?').get(GRANDCHILD)).toMatchObject({
      run_state: 'queued',
    });

    // One member finishing frees exactly one place in the tree.
    setRunState(CHILD_1, 'completed', 'completed');
    const admitted = await service.prepareExecution({ taskId: GRANDCHILD, teamId: TEAM_A, folderPath: teamFolderA });

    expect(admitted).toMatchObject({ success: true, state: 'running' });
    expect(admitted.concurrencySlot).toBeGreaterThan(0);
    expect(driver.prepare('SELECT run_state FROM org_tasks WHERE id = ?').get(GRANDCHILD)).toMatchObject({
      run_state: 'running',
    });
  });

  it('keeps the engine state machine from starting a run whose tree is full', async () => {
    const machine = new LegacyTaskStateMachine();
    const blocked = await machine.transitionToRunning(`run-${SERIES_CHILD}`, TEAM_A, teamFolderA);

    expect(blocked).toMatchObject({ success: false });
    expect(blocked.error).toContain('concurrency limit');

    // A run outside any known task is not stopped by the tree budget.
    const untracked = await machine.transitionToRunning('run-not-a-task', TEAM_A, teamFolderA);
    expect(untracked).toMatchObject({ success: true });
  });
});

describe('commissioned tasks in the tree budget', () => {
  it('finds the dispatch lineage in both directions, through delegations, without leaking into other trees', () => {
    const commissioned = [COMMISSION_ROOT, COMMISSION_CHILD, COMMISSION_GRANDCHILD, COMMISSION_DELEGATED].toSorted();

    expect(taskTreeMemberIds(driver, COMMISSION_ROOT).toSorted()).toEqual(commissioned);
    // Asked from the leaf the same tree comes back — up through the delegation hop.
    expect(taskTreeMemberIds(driver, COMMISSION_DELEGATED).toSorted()).toEqual(commissioned);
    expect(taskTreeMemberIds(driver, COMMISSION_GRANDCHILD).toSorted()).toEqual(commissioned);
    // A run that never became a task is traversed but never reported.
    expect(commissioned).not.toContain(COMMISSION_CRON);
    // A dispatch into an unrelated tree stays there, and the declared trees are
    // untouched by the commissions.
    expect(taskTreeMemberIds(driver, COMMISSION_DECOY)).toEqual([COMMISSION_DECOY]);
    const declared = taskTreeMemberIds(driver, ROOT);
    expect(declared).toEqual(
      expect.arrayContaining([ROOT, CHILD_1, CHILD_2, GRANDCHILD, CROSS_TEAM, SERIES, SERIES_CHILD, OCCURRENCE])
    );
    expect(declared).not.toEqual(expect.arrayContaining([COMMISSION_ROOT, COMMISSION_CHILD, COMMISSION_DELEGATED]));
  });

  it('charges commissioned work to the commissioner and holds a fourth member at the cap, both directions', async () => {
    const service = new OrgTaskExecutionServiceV2(driver);
    // Reset the team's slots so the tree budget, not the team budget, binds here.
    driver
      .prepare(
        'UPDATE org_task_concurrency SET task_id = NULL, acquired_at = NULL, released_at = NULL WHERE team_id = ?'
      )
      .run(TEAM_A);

    // Nothing in this tree runs yet, and a full tree elsewhere is not charged to it.
    expect(countRunningInTree(driver, COMMISSION_ROOT)).toBe(0);
    expect(hasTreeCapacity(driver, COMMISSION_DELEGATED)).toBe(true);

    // The commissioner running holds the commissioned child: asked from the
    // leaf, the tree already counts one.
    setRunState(COMMISSION_ROOT, 'running');
    expect(countRunningInTree(driver, COMMISSION_GRANDCHILD)).toBe(1);

    // Once the tree is full, the commissioned leaf is refused at the gate...
    setRunState(COMMISSION_CHILD, 'running');
    setRunState(COMMISSION_GRANDCHILD, 'running');
    expect(countRunningInTree(driver, COMMISSION_DELEGATED)).toBe(3);
    expect(hasTreeCapacity(driver, COMMISSION_DELEGATED)).toBe(false);
    const blockedLeaf = await service.prepareExecution({
      taskId: COMMISSION_DELEGATED,
      teamId: TEAM_A,
      folderPath: teamFolderA,
    });
    expect(blockedLeaf).toMatchObject({ success: false, state: 'queued' });
    expect(blockedLeaf.error).toContain('concurrency limit (3 running)');

    // ...and one member finishing frees exactly one place for it.
    setRunState(COMMISSION_CHILD, 'queued', 'planned');
    const admitted = await service.prepareExecution({
      taskId: COMMISSION_DELEGATED,
      teamId: TEAM_A,
      folderPath: teamFolderA,
    });
    expect(admitted).toMatchObject({ success: true, state: 'running' });
    expect(admitted.concurrencySlot).toBeGreaterThan(0);

    // The reverse direction: with the root queued, commissioned members alone
    // hold it out.
    setRunState(COMMISSION_ROOT, 'queued', 'planned');
    setRunState(COMMISSION_CHILD, 'running');
    expect(countRunningInTree(driver, COMMISSION_ROOT)).toBe(3);
    expect(hasTreeCapacity(driver, COMMISSION_ROOT)).toBe(false);
    const blockedRoot = await service.prepareExecution({
      taskId: COMMISSION_ROOT,
      teamId: TEAM_A,
      folderPath: teamFolderA,
    });
    expect(blockedRoot).toMatchObject({ success: false, state: 'queued' });
    expect(blockedRoot.error).toContain('concurrency limit (3 running)');
  });

  it('terminates on a dispatch cycle and counts each member once', () => {
    expect(taskTreeMemberIds(driver, COMMISSION_CYCLE_A).toSorted()).toEqual(
      [COMMISSION_CYCLE_A, COMMISSION_CYCLE_B].toSorted()
    );
    expect(countRunningInTree(driver, COMMISSION_CYCLE_A)).toBe(0);
    expect(hasTreeCapacity(driver, COMMISSION_CYCLE_A)).toBe(true);
  });
});
