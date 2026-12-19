/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 2 acceptance follow-up: the durable task → run → conversation identity
 * a CEO/team assignment must leave behind, and the guards that keep a restored
 * pane from duplicating a run that already reached the backend.
 *
 * Real here: the production `assign_task` route (`executeOrgStateTool` →
 * `executeDirective` → `runOrgDirectiveStep`), `orgTaskService`, `orgRunManager`,
 * the SQLite schema and migrations, the folder boundary service, and the
 * fail-closed dispatch eligibility gate.
 *
 * Disposable here: a temporary data dir (electron `app.getPath` and
 * `getDataPath` point at it) and a temporary SQLite file. The SQLite driver is
 * the one implementation detail replaced, because better-sqlite3 cannot load
 * under this sandbox's Node ABI.
 *
 * Diagnostic only: no backend confines native file/shell tools to the team
 * folder, so a real team run is refused by the gate. One test below stands in a
 * *mocked step* for a confined backend to exercise the durable
 * conversation-linkage write; that stand-in proves the persistence path, and is
 * explicitly not evidence that a real backend executes safely. The gate itself
 * is never bypassed or relaxed in this file.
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
  // Created while the mocks load, before any service resolves its database path:
  // orgRunManager computes `getDataPath()/aionui.db` at module scope, so a later
  // assignment would strand it on a relative path outside the temp dir.
  harness.dataDir = mkdtempSync(join(tmpdir(), 'aionui-phase2-ceo-'));
  return { ...original, getDataPath: () => harness.dataDir };
});

vi.mock('@/process/services/database/drivers/BetterSqlite3Driver', async () => {
  const { createTestDatabase } = await import('../../unit/pipeline/testDbHelper');
  const TestDriver = function (dbPath: string) {
    return createTestDatabase(dbPath);
  } as unknown as typeof import('@/process/services/database/drivers/BetterSqlite3Driver').BetterSqlite3Driver;
  return { BetterSqlite3Driver: TestDriver };
});

/**
 * The dispatch step is overridden only while a test opts in: the default and the
 * captured `real` both route to the production implementation, which the
 * duplicate-work tests call directly.
 */
const stepOverride = vi.hoisted(() => ({
  current: undefined as undefined | ((params: unknown) => Promise<unknown>),
  real: undefined as undefined | ((params: unknown) => Promise<unknown>),
}));

vi.mock('@process/services/org/orgExecutionService', async (importOriginal) => {
  const original = await importOriginal<typeof import('@process/services/org/orgExecutionService')>();
  const real = original.runOrgDirectiveStep as unknown as (params: unknown) => Promise<unknown>;
  stepOverride.real = real;
  return {
    ...original,
    runOrgDirectiveStep: (params: unknown) => (stepOverride.current ? stepOverride.current(params) : real(params)),
  };
});

import { executeOrgStateTool, triggerReadyDependentTasksInMain } from '@process/services/org/orgStateToolExecutor';
import { executeDirective } from '@process/services/org/orgExecutionEngine';
import { orgFolderBoundaryService } from '@process/services/org/orgFolderBoundaryService';
import { orgRunManager } from '@process/services/org/orgRunManager';
import { orgStorageService } from '@process/services/org/orgStorageService';
import { orgTaskService } from '@process/services/org/orgTaskService';
import { resetMasterRoot, setMasterRootForTesting } from '@process/services/org/orgScope';
import { migration_v42 } from '@process/services/database/migrations/migrationsV42';
import { migration_v43 } from '@process/services/database/migrations/migrationsV43';
import { migration_v47 } from '@process/services/database/migrations/migrationsV47';

const TEAM_ID = 'team-billing';
const DEPT_ID = 'dept-revenue';
const CEO = { agentId: 'ceo', role: 'ceo' };
const TEAM_LEAD = { id: 'billing-head', name: 'Billing Head', role: 'team_lead', status: 'idle' };
const RECEIVING_CONVERSATION_ID = 'conv-billing-runbook';
const DEPENDENT_CONVERSATION_ID = 'conv-pricing-page';

let workspace = '';
let teamFolder = '';

const evidence: Record<string, unknown> = {};

async function assign(directive: string) {
  return (await executeOrgStateTool('assign_task', { text: directive, team_id: TEAM_ID }, CEO)) as {
    success: boolean;
    error: string;
    summary: string;
    target: string;
    orgTaskId: string;
    runId: string;
    conversationId?: string;
  };
}

function recordFetchCalls(): { urls: string[]; restore: () => void } {
  const urls: string[] = [];
  const realFetch = globalThis.fetch.bind(globalThis);
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init?: unknown) => {
      urls.push(typeof input === 'string' ? input : String((input as { url?: string })?.url ?? input));
      return realFetch(input as never, init as never);
    })
  );
  return { urls, restore: () => vi.unstubAllGlobals() };
}

async function runRow(runId: string) {
  const driver = await orgStorageService.getDriver();
  return driver
    .prepare('SELECT run_id, status, idempotency_key, result_payload FROM org_run_state WHERE run_id = ?')
    .get(runId) as
    | { run_id: string; status: string; idempotency_key: string; result_payload: string | null }
    | undefined;
}

beforeAll(async () => {
  workspace = path.join(harness.dataDir, 'workspace');
  teamFolder = path.join(workspace, 'billing');
  fs.mkdirSync(teamFolder, { recursive: true });
  setMasterRootForTesting(workspace);

  const driver = await orgStorageService.getDriver();
  await migration_v42.up(driver);
  await migration_v43.up(driver);
  await migration_v47.up(driver);

  await orgFolderBoundaryService.setBoundary(TEAM_ID, teamFolder);
  await orgStorageService.saveData(
    'aionui:org-hierarchy',
    JSON.stringify({
      rootCeo: { id: 'root', ceoAgent: { id: 'ceo', name: 'CEO', role: 'ceo' }, workspacePath: workspace },
      departments: [
        {
          id: DEPT_ID,
          name: 'Revenue',
          departmentCeoAgent: { id: 'revenue-head', name: 'Revenue Head', role: 'department_head' },
          teams: [
            {
              id: TEAM_ID,
              departmentId: DEPT_ID,
              name: 'Billing',
              workspacePath: teamFolder,
              teamLeadAgent: TEAM_LEAD,
              specialistMembers: [],
              status: 'idle',
            },
          ],
        },
      ],
    })
  );
});

afterAll(async () => {
  stepOverride.current = undefined;
  resetMasterRoot();
  (await orgStorageService.getDriver()).close();
  console.log('[phase2 ceo receiving chat evidence]', JSON.stringify(evidence));
  // Keep the isolated directory on disk so the persisted rows stay reviewable.
});

describe('CEO assignment: durable identity and truthful refusal', () => {
  it('refuses the dispatch on the unconfined backend with the task and run identity it recorded', async () => {
    const fetch = recordFetchCalls();
    let result: Awaited<ReturnType<typeof assign>> | undefined;
    try {
      result = await assign('Write the revenue runbook');
    } finally {
      fetch.restore();
    }
    if (!result) throw new Error('assign did not return');

    const task = await orgTaskService.getTask(result.orgTaskId);
    const run = await runRow(result.runId);

    evidence.refusedCeoDispatch = {
      result,
      task: task && {
        id: task.id,
        status: task.status,
        blockerReason: task.blockerReason,
        conversationId: task.conversationId,
      },
      run,
      fetchCalls: fetch.urls,
    };

    expect(result.success).toBe(false);
    expect(result.error).toContain(`Refusing to dispatch team "${TEAM_ID}" work`);
    expect(result.error).toContain('does not provide a verified team-folder sandbox');
    // The refusal is the gate's, not an infrastructure failure hiding it.
    expect(result.error).not.toContain('backend port');

    // The refused assignment still leaves a durable, truthful audit trail.
    expect(result.orgTaskId).toBeTruthy();
    expect(result.runId).toBe(`run-${result.orgTaskId}`);
    expect(task).toMatchObject({ status: 'blocked', conversationId: null });
    expect(task?.blockerReason).toContain('Refusing to dispatch team');
    expect(run).toMatchObject({ status: 'failed', idempotency_key: result.orgTaskId });
    // No conversation was created, so nothing fabricated a receiving chat.
    expect(result.conversationId).toBeUndefined();
    expect(fetch.urls).toEqual([]);
  });

  it('persists the run conversation as the task receiving chat once a run completes', async () => {
    // Diagnostic stand-in for a confined backend: the product has none, so the
    // step is mocked here to exercise the durable write. The gate itself, the
    // task service, the run manager and the schema below are all real.
    stepOverride.current = async () => ({
      success: true,
      summary: 'Team lead finished the revenue runbook.',
      resultPayload: {
        stage: 'finished',
        conversationId: RECEIVING_CONVERSATION_ID,
        turnId: 'turn-receiving-1',
        workspace: teamFolder,
        assistantId: 'aionrs',
        targetType: 'team_lead',
        targetId: TEAM_LEAD.id,
        summary: 'Team lead finished the revenue runbook.',
      },
    });
    let result: Awaited<ReturnType<typeof assign>> | undefined;
    try {
      result = await assign('Write the revenue runbook');
    } finally {
      stepOverride.current = undefined;
    }
    if (!result) throw new Error('assign did not return');

    const persisted = await orgTaskService.getTask(result.orgTaskId);
    const run = await runRow(result.runId);

    evidence.completedRunLinkage = {
      result,
      persisted: persisted && {
        id: persisted.id,
        status: persisted.status,
        conversationId: persisted.conversationId,
      },
      run,
    };

    expect(result.success).toBe(true);
    expect(result.conversationId).toBe(RECEIVING_CONVERSATION_ID);
    // Durable receiving chat: this is the column the reopened pane reads
    // (OrgCommandCenter → openExistingOrTargetChat) after a restart.
    expect(persisted?.conversationId).toBe(RECEIVING_CONVERSATION_ID);
    expect(persisted?.status).toBe('ready_for_review');
    // task → run → conversation agree in persisted storage.
    expect(run?.status).toBe('completed');
    expect(run?.idempotency_key).toBe(result.orgTaskId);
    expect(JSON.parse(String(run?.result_payload)).conversationId).toBe(RECEIVING_CONVERSATION_ID);
  });
});

describe('restored panes cannot duplicate an existing run', () => {
  it('answers a repeated dispatch of the same task from the existing run without executing anything', async () => {
    const taskId = 'task-restored-pane';
    const runId = `run-${taskId}`;
    const directive = 'Write the revenue runbook\n\n[org-task:task-restored-pane]';
    await orgRunManager.createDirective({
      directiveId: taskId,
      fromNodeId: 'ceo',
      toNodeId: TEAM_ID,
      directive,
      depth: 1,
      targetType: 'team_lead',
      targetId: TEAM_LEAD.id,
    });
    await orgRunManager.startRun({
      runId,
      directiveId: taskId,
      directive,
      targetNodeId: TEAM_ID,
      departmentId: DEPT_ID,
      teamId: TEAM_ID,
      depth: 1,
      idempotencyKey: taskId,
    });
    await orgRunManager.completeRun(runId, 'completed', { conversationId: RECEIVING_CONVERSATION_ID });

    const steps: string[] = [];
    const fetch = recordFetchCalls();
    const dispatched = {
      fromNodeId: 'ceo',
      toNodeId: TEAM_ID,
      directive,
      depth: 1,
      departmentId: DEPT_ID,
      teamId: TEAM_ID,
      folderPath: teamFolder,
      idempotencyKey: taskId,
    };
    let restored: Awaited<ReturnType<typeof executeDirective>> | undefined;
    let teamShapedReplay: Awaited<ReturnType<typeof executeDirective>> | undefined;
    let collisionRefusal = '';
    const countingStep = async (params: { runId: string }) => {
      steps.push(params.runId);
      return { success: true, summary: 'unreachable' };
    };
    try {
      // Identity-aligned replay: the persisted run owns the key, so the engine
      // returns its state instead of executing the directive again.
      restored = await executeDirective({ ...dispatched, runStep: countingStep });
      // Production-shaped replay: team dispatch always carries an explicit
      // target, which the persisted identity now includes, so the same work is
      // recognized rather than refused.
      teamShapedReplay = await executeDirective({
        ...dispatched,
        targetType: 'team_lead',
        targetId: TEAM_LEAD.id,
        runStep: countingStep,
      });
      // The same key bound to a different target is still a collision.
      try {
        await executeDirective({
          ...dispatched,
          targetType: 'team_lead',
          targetId: 'other-head',
          runStep: countingStep,
        });
      } catch (error) {
        collisionRefusal = error instanceof Error ? error.message : String(error);
      }
    } finally {
      fetch.restore();
    }
    if (!restored || !teamShapedReplay) throw new Error('replay did not return');

    const driver = await orgStorageService.getDriver();
    const runs = driver
      .prepare('SELECT COUNT(*) AS total FROM org_run_state WHERE idempotency_key = ?')
      .get(taskId) as { total: number };

    evidence.duplicateDispatchReplay = {
      restored,
      teamShapedReplay,
      collisionRefusal,
      steps,
      runCount: runs.total,
      fetchCalls: fetch.urls,
    };

    expect(teamShapedReplay).toMatchObject({ success: true, status: 'completed' });
    expect(collisionRefusal).toBe('Organization directive key is already bound to different work');
    expect(restored).toMatchObject({
      success: true,
      status: 'completed',
      summary: 'Existing directive state restored.',
    });
    expect(steps).toEqual([]);
    expect(runs.total).toBe(1);
    expect(fetch.urls).toEqual([]);
  });

  it('refuses to re-dispatch an interrupted run whose backend turn cannot be reconciled', async () => {
    const taskId = 'task-interrupted-run';
    const runId = `run-${taskId}`;
    const directive = 'Write the revenue runbook\n\n[org-task:task-interrupted-run]';
    const checkpoint = {
      stage: 'dispatching',
      conversationId: 'conv-interrupted',
      workspace: teamFolder,
      assistantId: 'aionrs',
      targetType: 'team_lead',
      targetId: TEAM_LEAD.id,
    };
    await orgRunManager.startRun({
      runId,
      directiveId: taskId,
      directive,
      targetNodeId: TEAM_ID,
      departmentId: DEPT_ID,
      teamId: TEAM_ID,
      depth: 1,
      idempotencyKey: taskId,
    });
    await orgRunManager.updateRun(runId, { status: 'interrupted', resultPayload: JSON.stringify(checkpoint) });

    const fetch = recordFetchCalls();
    let refusal = '';
    try {
      if (!stepOverride.real) throw new Error('production step missing');
      await stepOverride.real({
        runId,
        signal: new AbortController().signal,
        directive,
        depth: 1,
        departmentId: DEPT_ID,
        teamId: TEAM_ID,
        folderPath: teamFolder,
        targetType: 'team_lead',
        targetId: TEAM_LEAD.id,
      });
    } catch (error) {
      refusal = error instanceof Error ? error.message : String(error);
    } finally {
      fetch.restore();
    }

    const run = await runRow(runId);
    evidence.interruptedRunRefusal = { refusal, run, fetchCalls: fetch.urls };

    expect(refusal).toContain('refusing to dispatch duplicate work');
    // The checkpoint is untouched: no new conversation, no replayed turn.
    expect(JSON.parse(String(run?.result_payload))).toEqual(checkpoint);
    expect(fetch.urls).toEqual([]);
  });
});

describe('dependent task dispatch: durable receiving chat', () => {
  it('persists the dispatched run conversation on the dependent task', async () => {
    const parent = await orgTaskService.createTask({
      id: 'task-dep-parent',
      title: 'Ship the pricing copy',
      status: 'completed',
      departmentId: DEPT_ID,
    });
    const dependent = await orgTaskService.createTask({
      id: 'task-dep-child',
      title: 'Publish the pricing page',
      status: 'planned',
      departmentId: DEPT_ID,
      ownerMemberId: 'member-publisher',
      ownerName: 'Publisher',
      dependsOnTaskIds: [parent.id],
    });

    const dispatchedTo: string[] = [];
    stepOverride.current = async (params) => {
      dispatchedTo.push(String((params as { targetId?: string }).targetId));
      return {
        success: true,
        summary: 'Publisher finished the pricing page.',
        resultPayload: {
          stage: 'finished',
          conversationId: DEPENDENT_CONVERSATION_ID,
          turnId: 'turn-dep-1',
          workspace: teamFolder,
          assistantId: 'aionrs',
          targetType: 'member',
          targetId: 'member-publisher',
        },
      };
    };
    let dispatched: string[] = [];
    try {
      dispatched = await triggerReadyDependentTasksInMain(parent.id);
    } finally {
      stepOverride.current = undefined;
    }

    const persisted = await orgTaskService.getTask(dependent.id);
    evidence.dependentDispatchLinkage = {
      dispatched,
      dispatchedTo,
      persisted: persisted && {
        id: persisted.id,
        status: persisted.status,
        conversationId: persisted.conversationId,
      },
    };

    expect(dispatched).toEqual([dependent.id]);
    expect(dispatchedTo).toEqual(['member-publisher']);
    expect(persisted?.status).toBe('in_progress');
    expect(persisted?.conversationId).toBe(DEPENDENT_CONVERSATION_ID);
  });
});
