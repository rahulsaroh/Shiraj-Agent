/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  executeDirective,
  ORG_RUNAWAY_CAPS,
  resetOrgRunManager,
  resumeRun,
  setOrgRunManagerForTests,
  type OrgEngineResult,
} from '../../../packages/desktop/src/process/services/org/orgExecutionEngine';
import { OrgRunManager } from '../../../packages/desktop/src/process/services/org/orgRunManager';
import { createInMemoryTestDb } from '../pipeline/testDbHelper';

function newManager(): OrgRunManager {
  return new OrgRunManager(createInMemoryTestDb());
}

const ctx = (
  overrides: Partial<Parameters<typeof executeDirective>[0]> = {}
): Parameters<typeof executeDirective>[0] => ({
  fromNodeId: 'root-ceo',
  toNodeId: 'dept-1',
  directive: 'Analyze the master folder',
  depth: 0,
  idempotencyKey: 'key-default',
  ...overrides,
});

describe('OrgExecutionEngine', () => {
  beforeEach(() => {
    resetOrgRunManager();
    setOrgRunManagerForTests(newManager());
  });

  afterEach(() => {
    resetOrgRunManager();
  });

  it('executes a directive through a runStep and marks the run completed', async () => {
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'done' });
    const result = await executeDirective(ctx({ idempotencyKey: 'key-1', runStep }));

    expect(result.success).toBe(true);
    expect(result.status).toBe('completed');
    expect(result.stoppedByDepthLimit).toBe(false);
    expect(result.summary).toBe('done');
    expect(runStep).toHaveBeenCalledTimes(1);
    expect(runStep).toHaveBeenCalledWith({
      runId: 'run-key-1',
      directive: 'Analyze the master folder',
      depth: 0,
      projectId: undefined,
      departmentId: undefined,
      teamId: undefined,
    });
  });

  it('enforces MAX_DELEGATION_DEPTH (6): deeper directives halt', async () => {
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'should not run' });
    const result = await executeDirective(
      ctx({ depth: ORG_RUNAWAY_CAPS.MAX_DELEGATION_DEPTH + 1, idempotencyKey: 'key-deep', runStep })
    );

    expect(result.success).toBe(false);
    expect(result.stoppedByDepthLimit).toBe(true);
    expect(runStep).not.toHaveBeenCalled();
  });

  it('is idempotent: same idempotencyKey returns the existing result and does not re-run', async () => {
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'first' });
    const first = await executeDirective(ctx({ idempotencyKey: 'key-idem', runStep }));
    const second = await executeDirective(ctx({ idempotencyKey: 'key-idem', runStep }));

    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    expect(second.runId).toBe(first.runId);
    expect(runStep).toHaveBeenCalledTimes(1);
  });

  it('records a failed run when runStep throws', async () => {
    const runStep = vi.fn().mockRejectedValue(new Error('boom'));
    const result = await executeDirective(ctx({ idempotencyKey: 'key-fail', runStep }));

    expect(result.success).toBe(false);
    expect(result.status).toBe('failed');
    expect(result.summary).toBe('boom');
  });

  it('records a failure when no agent-turn executor is registered', async () => {
    const result = await executeDirective(ctx({ idempotencyKey: 'key-no-executor' }));

    expect(result).toMatchObject({
      success: false,
      status: 'failed',
      summary: 'No Organization directive executor is registered.',
    });
  });

  it('shares an in-flight result when two callers deliver the same directive concurrently', async () => {
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'finished once' });
    const input = ctx({ idempotencyKey: 'key-concurrent', runStep });

    const [first, second] = await Promise.all([executeDirective(input), executeDirective(input)]);

    expect(first.status).toBe('completed');
    expect(second).toEqual(first);
    expect(runStep).toHaveBeenCalledTimes(1);
  });

  it('resumeRun re-executes an interrupted run idempotently', async () => {
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'resumed' });
    const mgr = new OrgRunManager(createInMemoryTestDb());
    setOrgRunManagerForTests(mgr);
    const runId = 'run-key-resume';
    await mgr.createDirective({
      directiveId: 'key-resume',
      fromNodeId: 'a',
      toNodeId: 'b',
      directive: 'resume me',
      depth: 0,
    });
    await mgr.startRun({
      runId,
      directiveId: 'key-resume',
      directive: 'resume me',
      depth: 0,
      idempotencyKey: 'key-resume',
    });
    await mgr.updateRun(runId, { status: 'interrupted' });

    const withoutExecutor = await resumeRun(runId);
    expect(withoutExecutor).toMatchObject({ success: false, status: 'interrupted' });
    expect((await mgr.getRun(runId))?.status).toBe('interrupted');

    const [result, duplicate] = await Promise.all([resumeRun(runId, runStep), resumeRun(runId, runStep)]);
    expect(result).toMatchObject({
      success: true,
      status: 'completed',
      logs: [{ fromNodeId: 'a', toNodeId: 'b' }],
    });
    expect(duplicate).toEqual(result);
    expect(runStep).toHaveBeenCalledTimes(1);
  });

  it('exposes ORG_RUNAWAY_CAPS with MAX_DELEGATION_DEPTH 6', () => {
    expect(ORG_RUNAWAY_CAPS.MAX_DELEGATION_DEPTH).toBe(6);
  });
});
