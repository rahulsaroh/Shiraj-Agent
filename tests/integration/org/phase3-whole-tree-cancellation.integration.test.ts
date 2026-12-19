/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 3: cancelling a task cancels the work that can no longer start because
 * of it, and only that work.
 *
 * `depends_on_task_ids` is a JSON array, so the dependent search has to match
 * whole elements — an id like `task-tree-1` must not sweep up a task that
 * depends on `task-tree-10`. Dependency edges are not the only way a task hangs
 * off another: a recurring task's generated occurrences point back at their
 * series through `recurrence_parent_id`. A task that already completed keeps its
 * outcome, yet the walk passes through it, because work that became runnable
 * beneath it is still part of the tree being stopped. Cancelling a task that has
 * a live executor run goes through the real run cancellation and waits for the
 * executor to leave the run — storage alone never proves the work stopped.
 * Everything below runs the real cancellation service, the real execution engine
 * and the real `OrgTaskExecutionServiceV2` against a disposable SQLite file at
 * the current schema, with the driver implementation the only substitution
 * (better-sqlite3 cannot load under this sandbox's Node ABI).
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
  harness.dataDir = mkdtempSync(join(tmpdir(), 'aionui-phase3-tree-'));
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
import { OrgTaskCancellationService } from '@process/services/org/orgTaskCancellationService';
import { OrgFolderBoundaryService } from '@process/services/org/orgFolderBoundaryService';
import { setTimeout as delay } from 'node:timers/promises';
import { executeDirective, stopTaskRun, type OrgEngineResult } from '@process/services/org/orgExecutionEngine';
import { getOrgTaskExecutionServiceV2 } from '@process/services/org/orgTaskExecutionServiceV2';

const TEAM_ID = 'team-billing';
const ROOT_TASK = 'task-tree-1';
const CHILD_TASK = 'task-tree-2';
const GRANDCHILD_TASK = 'task-tree-3';
const DECOY_TASK = 'task-tree-decoy';
const DONE_TASK = 'task-tree-done';
const AFTER_DONE_TASK = 'task-tree-after-done';
const RECURRING_TASK = 'task-tree-recurring';
const RECURRING_OCCURRENCE = 'task-tree-recurring-occurrence';
const V2_ROOT_TASK = 'task-v2-tree-root';
const V2_CHILD_TASK = 'task-v2-tree-child';
const LIVE_TASK = 'task-live-confirmed';
const UNCONFIRMED_TASK = 'task-live-unconfirmed';
const UNCONFIRMED_CHILD = 'task-live-unconfirmed-child';
const G2_PARENT = 'task-g2-parent';
const G2_QUEUED_CHILD = 'task-g2-queued-child';
const G2_RUNNING_CHILD = 'task-g2-running-child';
const REPEAT_PARENT = 'task-repeat-parent';
const REPEAT_CHILD = 'task-repeat-child';
const REASON = 'Superseded by the new plan';

let driver: ISqliteDriver;
let teamFolder = '';
let now = 0;

const evidence: Record<string, unknown> = {};

function createTask(id: string, dependsOn: string[], status = 'planned', recurrenceParentId?: string) {
  driver
    .prepare(
      `INSERT INTO org_tasks (id, title, status, team_id, depends_on_task_ids, recurrence_parent_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, `Work for ${id}`, status, TEAM_ID, JSON.stringify(dependsOn), recurrenceParentId ?? null, now, now);
}

function slotRow(slotNumber: number) {
  return driver
    .prepare('SELECT task_id, released_at FROM org_task_concurrency WHERE team_id = ? AND slot_number = ?')
    .get(TEAM_ID, slotNumber) as { task_id: string | null; released_at: number | null } | undefined;
}

function pendingCancellations(taskId: string) {
  return (
    driver
      .prepare(
        `SELECT COUNT(*) AS total FROM org_task_cancellations
         WHERE task_id = ? AND status IN ('pending', 'processing')`
      )
      .get(taskId) as { total: number }
  ).total;
}

function taskState(id: string) {
  return driver
    .prepare('SELECT status, run_state, cancel_reason, concurrency_slot FROM org_tasks WHERE id = ?')
    .get(id) as
    | { status: string; run_state: string; cancel_reason: string | null; concurrency_slot: number | null }
    | undefined;
}

function cancellationCount(id: string) {
  const row = driver
    .prepare('SELECT COUNT(*) AS total FROM org_task_cancellations WHERE task_id = ? AND status = ?')
    .get(id, 'completed') as { total: number };
  return row.total;
}

beforeAll(async () => {
  teamFolder = path.join(harness.dataDir, 'billing');
  fs.mkdirSync(teamFolder, { recursive: true });
  driver = createTestDatabase(path.join(harness.dataDir, 'aionui.db'));

  await migration_v42.up(driver);
  await migration_v43.up(driver);
  await migration_v48.up(driver);

  now = Date.now();
  driver
    .prepare('INSERT INTO org_departments (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run('dept-revenue', 'Revenue', now, now);
  driver
    .prepare(
      'INSERT INTO org_teams (id, name, department_id, folder, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(TEAM_ID, 'Billing', 'dept-revenue', teamFolder, now, now);
  await new OrgFolderBoundaryService(driver).setBoundary(TEAM_ID, teamFolder);

  // The tree: root → child → grandchild, plus a recurring series whose generated
  // occurrence points back at its template instead of depending on it. Off to the
  // side, a decoy whose only dependency id merely starts with the root's, and a
  // completed branch whose own outcome must survive.
  createTask(ROOT_TASK, []);
  createTask(CHILD_TASK, [ROOT_TASK]);
  createTask(GRANDCHILD_TASK, [CHILD_TASK]);
  createTask(RECURRING_TASK, [CHILD_TASK]);
  createTask(RECURRING_OCCURRENCE, [], 'planned', RECURRING_TASK);
  createTask(DECOY_TASK, ['task-tree-10']);
  createTask(DONE_TASK, [ROOT_TASK], 'completed');
  createTask(AFTER_DONE_TASK, [DONE_TASK]);
  driver.prepare('UPDATE org_tasks SET run_state = ? WHERE id = ?').run('completed', DONE_TASK);

  // Put the root in flight through the real service, so it holds a real slot.
  const runnable = await getOrgTaskExecutionServiceV2(driver).prepareExecution({
    taskId: ROOT_TASK,
    teamId: TEAM_ID,
    folderPath: teamFolder,
  });
  if (!runnable.success) throw new Error(`root task did not start: ${JSON.stringify(runnable)}`);
});

afterAll(() => {
  console.log('[phase3 whole-tree cancellation evidence]', JSON.stringify(evidence));
  driver?.close();
});

describe('cancelling a task cancels the work that can no longer start', () => {
  it('walks exactly the tree and reports only what storage holds as cancelled', () => {
    const service = new OrgTaskCancellationService(driver);

    const cancelled = service.cancelTaskTree(ROOT_TASK, 'operator', REASON);

    const stopped = [ROOT_TASK, CHILD_TASK, GRANDCHILD_TASK, RECURRING_TASK, RECURRING_OCCURRENCE, AFTER_DONE_TASK];
    const states = Object.fromEntries([...stopped, DECOY_TASK, DONE_TASK].map((id) => [id, taskState(id)]));
    const slot = slotRow(1);

    evidence.treeCancellation = { cancelled, states, slot };

    expect(cancelled.toSorted()).toEqual(stopped.toSorted());
    for (const id of stopped) {
      expect(states[id]).toMatchObject({ status: 'cancelled', run_state: 'cancelled', cancel_reason: REASON });
      expect(cancellationCount(id)).toBe(1);
    }
    // `task-tree-10` is a different dependency, not a child of `task-tree-1`.
    expect(states[DECOY_TASK]).toMatchObject({ status: 'planned', run_state: 'queued' });
    expect(cancellationCount(DECOY_TASK)).toBe(0);
    // The completed intermediary keeps its outcome, but the walk passes through it:
    // a descendant that became runnable because it finished belongs to the tree.
    expect(states[DONE_TASK]).toMatchObject({ status: 'completed', run_state: 'completed' });
    expect(cancellationCount(DONE_TASK)).toBe(0);
    // The cancelled root gives its concurrency slot back.
    expect(slot).toMatchObject({ task_id: null });
    expect(slot?.released_at).not.toBeNull();
    expect(taskState(ROOT_TASK)?.concurrency_slot).toBeNull();
  });

  it('is idempotent: a second cancellation reports nothing new', () => {
    const service = new OrgTaskCancellationService(driver);
    const again = service.cancelTaskTree(ROOT_TASK, 'operator', REASON);

    evidence.repeatCancellation = { again, rows: cancellationCount(ROOT_TASK) };

    expect(again).toEqual([]);
    expect(cancellationCount(ROOT_TASK)).toBe(1);
  });
});

describe('the V2 execution path cancels the tree too', () => {
  it('cancels a dependent of the task the operator cancelled', async () => {
    createTask(V2_ROOT_TASK, []);
    createTask(V2_CHILD_TASK, [V2_ROOT_TASK]);
    const service = getOrgTaskExecutionServiceV2(driver);

    const started = await service.prepareExecution({ taskId: V2_ROOT_TASK, teamId: TEAM_ID, folderPath: teamFolder });
    const cancelled = await service.cancelExecution(V2_ROOT_TASK, TEAM_ID, REASON, 'operator');

    const states = { root: taskState(V2_ROOT_TASK), child: taskState(V2_CHILD_TASK) };
    const slot = driver
      .prepare('SELECT task_id FROM org_task_concurrency WHERE team_id = ? AND slot_number = 1')
      .get(TEAM_ID);

    evidence.v2TreeCancellation = { started, cancelled, states, slot };

    expect(started).toMatchObject({ success: true, state: 'running' });
    expect(cancelled).toMatchObject({ success: true, state: 'cancelled' });
    expect(states.root).toMatchObject({ status: 'cancelled', run_state: 'cancelled' });
    expect(states.child).toMatchObject({ status: 'cancelled', run_state: 'cancelled', cancel_reason: REASON });
    expect(cancellationCount(V2_CHILD_TASK)).toBe(1);
    expect(slot).toMatchObject({ task_id: null });
  });
});

describe('a task with a live executor run is stopped through the real run cancellation', () => {
  it('waits for the executor to leave the run before recording the task as cancelled', async () => {
    createTask(LIVE_TASK, []);
    const service = getOrgTaskExecutionServiceV2(driver);
    const prepared = await service.prepareExecution({ taskId: LIVE_TASK, teamId: TEAM_ID, folderPath: teamFolder });
    const slot = prepared.concurrencySlot as number;

    let stepStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      stepStarted = resolve;
    });
    const run = executeDirective({
      fromNodeId: 'root-ceo',
      toNodeId: TEAM_ID,
      directive: 'Ship the report',
      depth: 0,
      teamId: TEAM_ID,
      targetType: 'team_lead',
      targetId: TEAM_ID,
      folderPath: teamFolder,
      idempotencyKey: LIVE_TASK,
      runStep: async ({ signal }: { signal: AbortSignal }) => {
        stepStarted();
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
        return { success: false, summary: 'stopped by the operator' };
      },
    });
    await started;
    const whileRunning = taskState(LIVE_TASK);

    const cancelled = await service.cancelExecution(LIVE_TASK, TEAM_ID, REASON, 'operator');
    const engineResult = await run;

    evidence.liveRunCancellation = { prepared, whileRunning, cancelled, engineResult, slot: slotRow(slot) };

    expect(prepared).toMatchObject({ success: true, state: 'running' });
    // Before the stop is delivered the task is demonstrably still running.
    expect(whileRunning).toMatchObject({ run_state: 'running' });
    expect(whileRunning?.concurrency_slot).toBe(slot);
    expect(cancelled).toMatchObject({ success: true, state: 'cancelled' });
    // The run itself reports the cancelled exit, so the service could not have
    // recorded the outcome from storage alone.
    expect(engineResult).toMatchObject({ success: false, status: 'cancelled' });
    expect(taskState(LIVE_TASK)).toMatchObject({ status: 'cancelled', run_state: 'cancelled', cancel_reason: REASON });
    expect(cancellationCount(LIVE_TASK)).toBe(1);
    expect(pendingCancellations(LIVE_TASK)).toBe(0);
    expect(slotRow(slot)).toMatchObject({ task_id: null });
    expect(slotRow(slot)?.released_at).not.toBeNull();
  });

  it('holds the request open and keeps the capacity while the executor has not exited', async () => {
    createTask(UNCONFIRMED_TASK, []);
    createTask(UNCONFIRMED_CHILD, [UNCONFIRMED_TASK]);
    const service = getOrgTaskExecutionServiceV2(driver);
    const prepared = await service.prepareExecution({
      taskId: UNCONFIRMED_TASK,
      teamId: TEAM_ID,
      folderPath: teamFolder,
    });
    const slot = prepared.concurrencySlot as number;

    let stepStarted!: () => void;
    let finishStep!: () => void;
    const started = new Promise<void>((resolve) => {
      stepStarted = resolve;
    });
    const stuck = new Promise<void>((resolve) => {
      finishStep = resolve;
    });
    const run = executeDirective({
      fromNodeId: 'root-ceo',
      toNodeId: TEAM_ID,
      directive: 'Reconcile the ledger',
      depth: 0,
      teamId: TEAM_ID,
      targetType: 'team_lead',
      targetId: TEAM_ID,
      folderPath: teamFolder,
      idempotencyKey: UNCONFIRMED_TASK,
      // An executor that ignores the abort: the run stays live past the stop window.
      runStep: async () => {
        stepStarted();
        await stuck;
        return { success: true, summary: 'finished late' };
      },
    });
    await started;

    const refused = await service.cancelExecution(UNCONFIRMED_TASK, TEAM_ID, REASON, 'operator', 50);
    const heldTask = taskState(UNCONFIRMED_TASK);
    const child = taskState(UNCONFIRMED_CHILD);

    evidence.unconfirmedStop = {
      prepared,
      refused,
      heldTask,
      child,
      slot: slotRow(slot),
      pending: pendingCancellations(UNCONFIRMED_TASK),
    };

    expect(refused).toMatchObject({ success: false, state: 'running' });
    // The stop was requested, but until the executor leaves the run nothing is
    // cancelled and the concurrency slot is not handed back.
    expect(heldTask).toMatchObject({ run_state: 'running' });
    expect(heldTask?.concurrency_slot).toBe(slot);
    expect(slotRow(slot)).toMatchObject({ task_id: UNCONFIRMED_TASK, released_at: null });
    expect(pendingCancellations(UNCONFIRMED_TASK)).toBe(1);
    // No descendant is stopped on an unconfirmed stop.
    expect(child).toMatchObject({ status: 'planned', run_state: 'queued' });
    expect(cancellationCount(UNCONFIRMED_CHILD)).toBe(0);

    // Once the executor does leave, the same request can be carried through.
    finishStep();
    const engineResult = await run;
    const settled = await service.cancelExecution(UNCONFIRMED_TASK, TEAM_ID, REASON, 'operator', 50);

    evidence.unconfirmedStopRecovery = {
      engineResult,
      settled,
      task: taskState(UNCONFIRMED_TASK),
      slot: slotRow(slot),
    };

    expect(engineResult).toMatchObject({ status: 'cancelled' });
    expect(settled).toMatchObject({ success: true, state: 'cancelled' });
    expect(taskState(UNCONFIRMED_TASK)).toMatchObject({ status: 'cancelled', run_state: 'cancelled' });
    expect(pendingCancellations(UNCONFIRMED_TASK)).toBe(0);
    expect(slotRow(slot)).toMatchObject({ task_id: null });
    expect(slotRow(slot)?.released_at).not.toBeNull();
    expect(taskState(UNCONFIRMED_CHILD)).toMatchObject({ status: 'cancelled', run_state: 'cancelled' });
  });

  it('reaches a descendant whose stop was never confirmed when the cancelled parent is cancelled again', async () => {
    createTask(REPEAT_PARENT, []);
    createTask(REPEAT_CHILD, [REPEAT_PARENT]);
    const service = getOrgTaskExecutionServiceV2(driver);
    const parentPrepared = await service.prepareExecution({
      taskId: REPEAT_PARENT,
      teamId: TEAM_ID,
      folderPath: teamFolder,
    });
    const childPrepared = await service.prepareExecution({
      taskId: REPEAT_CHILD,
      teamId: TEAM_ID,
      folderPath: teamFolder,
    });
    const parentSlot = parentPrepared.concurrencySlot as number;
    const childSlot = childPrepared.concurrencySlot as number;

    let parentStarted!: () => void;
    let childStarted!: () => void;
    let finishChild!: () => void;
    const parentRunning = new Promise<void>((resolve) => {
      parentStarted = resolve;
    });
    const childRunning = new Promise<void>((resolve) => {
      childStarted = resolve;
    });
    const stubborn = new Promise<void>((resolve) => {
      finishChild = resolve;
    });

    const parentRun = executeDirective({
      fromNodeId: 'root-ceo',
      toNodeId: TEAM_ID,
      directive: 'Ship the parent work',
      depth: 0,
      teamId: TEAM_ID,
      targetType: 'team_lead',
      targetId: TEAM_ID,
      folderPath: teamFolder,
      idempotencyKey: REPEAT_PARENT,
      runStep: async ({ signal }: { signal: AbortSignal }) => {
        parentStarted();
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
        return { success: false, summary: 'stopped by the operator' };
      },
    });
    const childRun = executeDirective({
      fromNodeId: 'root-ceo',
      toNodeId: TEAM_ID,
      directive: 'Ship the child work',
      depth: 0,
      teamId: TEAM_ID,
      targetType: 'team_lead',
      targetId: TEAM_ID,
      folderPath: teamFolder,
      idempotencyKey: REPEAT_CHILD,
      // An executor that ignores the abort: the child stays live past the stop window.
      runStep: async () => {
        childStarted();
        await stubborn;
        return { success: true, summary: 'finished late' };
      },
    });
    await Promise.all([parentRunning, childRunning]);

    // The parent's stop is confirmed, but the child's is not: the parent is
    // cancelled while the child keeps its request open and its slot.
    const first = await service.cancelExecution(REPEAT_PARENT, TEAM_ID, REASON, 'operator', 50);
    const parentEngine = await parentRun;

    evidence.repeatCancelHeldDescendant = {
      first,
      parentEngine,
      parent: taskState(REPEAT_PARENT),
      parentSlot: slotRow(parentSlot),
      heldChild: taskState(REPEAT_CHILD),
      heldChildSlot: slotRow(childSlot),
      heldChildPending: pendingCancellations(REPEAT_CHILD),
    };

    expect(first).toMatchObject({ success: true, state: 'cancelled' });
    expect(parentEngine).toMatchObject({ status: 'cancelled' });
    expect(taskState(REPEAT_PARENT)).toMatchObject({ status: 'cancelled', run_state: 'cancelled' });
    expect(slotRow(parentSlot)).toMatchObject({ task_id: null });
    expect(slotRow(parentSlot)?.released_at).not.toBeNull();
    // The unconfirmed descendant stays live: nothing is cancelled and the
    // concurrency slot is not handed back.
    expect(taskState(REPEAT_CHILD)).toMatchObject({ status: 'blocked', run_state: 'running' });
    expect(taskState(REPEAT_CHILD)?.concurrency_slot).toBe(childSlot);
    expect(slotRow(childSlot)).toMatchObject({ task_id: REPEAT_CHILD, released_at: null });
    expect(pendingCancellations(REPEAT_CHILD)).toBe(1);
    expect(cancellationCount(REPEAT_CHILD)).toBe(0);

    // Once the child's executor finally leaves, cancelling the already
    // cancelled parent again must still walk the tree to that descendant.
    finishChild();
    const childEngine = await childRun;
    const again = await service.cancelExecution(REPEAT_PARENT, TEAM_ID, REASON, 'operator', 50);

    evidence.repeatCancelReachesDescendant = {
      childEngine,
      again,
      child: taskState(REPEAT_CHILD),
      childSlot: slotRow(childSlot),
      childPending: pendingCancellations(REPEAT_CHILD),
      childCancellations: cancellationCount(REPEAT_CHILD),
    };

    expect(childEngine).toMatchObject({ status: 'cancelled' });
    expect(taskState(REPEAT_CHILD)).toMatchObject({
      status: 'cancelled',
      run_state: 'cancelled',
      cancel_reason: REASON,
    });
    expect(slotRow(childSlot)).toMatchObject({ task_id: null });
    expect(slotRow(childSlot)?.released_at).not.toBeNull();
    expect(pendingCancellations(REPEAT_CHILD)).toBe(0);
    // The repeat reuses the open request instead of piling up a second one.
    expect(cancellationCount(REPEAT_CHILD)).toBe(1);
    // The repeat reports the state that actually results: the tree is cancelled.
    expect(again).toMatchObject({ success: true, state: 'cancelled' });
  });
});

describe('cancelling a parent clears its queued child and stops its running child', () => {
  it('confirms both final states, the running stop, and the return of both slots', async () => {
    const service = getOrgTaskExecutionServiceV2(driver);
    createTask(G2_PARENT, []);
    createTask(G2_QUEUED_CHILD, [G2_PARENT]);
    driver.prepare('UPDATE org_tasks SET run_state = ? WHERE id = ?').run('queued', G2_QUEUED_CHILD);
    createTask(G2_RUNNING_CHILD, [G2_PARENT]);

    const preparedParent = await service.prepareExecution({
      taskId: G2_PARENT,
      teamId: TEAM_ID,
      folderPath: teamFolder,
    });
    const preparedChild = await service.prepareExecution({
      taskId: G2_RUNNING_CHILD,
      teamId: TEAM_ID,
      folderPath: teamFolder,
    });
    const parentSlot = preparedParent.concurrencySlot as number;
    const childSlot = preparedChild.concurrencySlot as number;

    let parentStarted!: () => void;
    let childStarted!: () => void;
    const parentInFlight = new Promise<void>((resolve) => {
      parentStarted = resolve;
    });
    const childInFlight = new Promise<void>((resolve) => {
      childStarted = resolve;
    });
    const liveRun = (taskId: string, started: () => void) =>
      executeDirective({
        fromNodeId: 'root-ceo',
        toNodeId: TEAM_ID,
        directive: 'Run the assignment',
        depth: 0,
        teamId: TEAM_ID,
        targetType: 'team_lead',
        targetId: TEAM_ID,
        folderPath: teamFolder,
        idempotencyKey: taskId,
        runStep: async ({ signal }: { signal: AbortSignal }) => {
          started();
          await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
          return { success: false, summary: 'stopped by the operator' };
        },
      });

    const parentRun = liveRun(G2_PARENT, () => parentStarted());
    const childRun = liveRun(G2_RUNNING_CHILD, () => childStarted());
    await Promise.all([parentInFlight, childInFlight]);

    // Before the cancellation: the parent and one child hold live runs and
    // slots, the other child is queued work that has not started.
    const whileRunning = {
      parent: taskState(G2_PARENT),
      runningChild: taskState(G2_RUNNING_CHILD),
      queuedChild: taskState(G2_QUEUED_CHILD),
      parentSlot: slotRow(parentSlot),
      childSlot: slotRow(childSlot),
    };

    const cancelled = await service.cancelExecution(G2_PARENT, TEAM_ID, REASON, 'operator', 200);

    // The running child is stopped by the same cancellation, not left to finish:
    // wait for its executor to leave the run. Bounded, so a regression reports
    // the still-running child instead of hanging the suite.
    let childResult: OrgEngineResult | undefined;
    const childSettled = childRun.then((result) => {
      childResult = result;
      return result;
    });
    const childStoppedInTime = await Promise.race([
      childSettled.then(() => true as const),
      delay(750).then(() => false as const),
    ]);
    if (!childStoppedInTime) await stopTaskRun(G2_RUNNING_CHILD, 100);
    const parentResult = await parentRun;
    await childSettled;

    const final = {
      parent: taskState(G2_PARENT),
      queuedChild: taskState(G2_QUEUED_CHILD),
      runningChild: taskState(G2_RUNNING_CHILD),
      queuedCancellations: cancellationCount(G2_QUEUED_CHILD),
      childCancellations: cancellationCount(G2_RUNNING_CHILD),
      parentSlot: slotRow(parentSlot),
      childSlot: slotRow(childSlot),
    };
    evidence.parentCancellation = { whileRunning, cancelled, parentResult, childResult, childStoppedInTime, final };

    expect(whileRunning.parent).toMatchObject({ run_state: 'running' });
    expect(whileRunning.runningChild).toMatchObject({ run_state: 'running' });
    expect(whileRunning.queuedChild).toMatchObject({ run_state: 'queued' });
    expect(whileRunning.parentSlot).toMatchObject({ task_id: G2_PARENT });
    expect(whileRunning.childSlot).toMatchObject({ task_id: G2_RUNNING_CHILD });

    expect(cancelled).toMatchObject({ success: true, state: 'cancelled' });
    // Both children reach a cancelled final state...
    expect(final.parent).toMatchObject({ status: 'cancelled', run_state: 'cancelled' });
    expect(final.queuedChild).toMatchObject({ status: 'cancelled', run_state: 'cancelled' });
    expect(final.runningChild).toMatchObject({ status: 'cancelled', run_state: 'cancelled', cancel_reason: REASON });
    // ...the running child's executor provably left its run...
    expect(childStoppedInTime).toBe(true);
    expect(childResult).toMatchObject({ success: false, status: 'cancelled' });
    expect(parentResult).toMatchObject({ success: false, status: 'cancelled' });
    // ...no cancellation is left dangling...
    expect(pendingCancellations(G2_QUEUED_CHILD)).toBe(0);
    expect(pendingCancellations(G2_RUNNING_CHILD)).toBe(0);
    // ...and both slots are handed back.
    expect(final.parentSlot).toMatchObject({ task_id: null });
    expect(final.parentSlot?.released_at).not.toBeNull();
    expect(final.childSlot).toMatchObject({ task_id: null });
    expect(final.childSlot?.released_at).not.toBeNull();
  });
});
