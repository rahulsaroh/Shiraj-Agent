/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { OrgRunManager } from '../../../packages/desktop/src/process/services/org/orgRunManager';
import { createInMemoryTestDb } from '../pipeline/testDbHelper';

function newManager(): OrgRunManager {
  return new OrgRunManager(createInMemoryTestDb());
}

describe('OrgRunManager', () => {
  let mgr: OrgRunManager;

  beforeEach(() => {
    mgr = newManager();
  });

  it('creates and retrieves a directive', async () => {
    const ok = await mgr.createDirective({
      directiveId: 'dir-1',
      fromNodeId: 'root-ceo',
      toNodeId: 'dept-1',
      directive: 'Analyze the master folder',
      depth: 0,
      priority: 'high',
    });
    expect(ok).toBe(true);

    const dir = await mgr.getDirective('dir-1');
    expect(dir).not.toBeNull();
    expect(dir!.directive).toBe('Analyze the master folder');
    expect(dir!.depth).toBe(0);
    expect(dir!.status).toBe('planned');
  });

  it('createDirective is idempotent by directiveId', async () => {
    await mgr.createDirective({ directiveId: 'dir-1', fromNodeId: 'a', toNodeId: 'b', directive: 'x', depth: 0 });
    const again = await mgr.createDirective({
      directiveId: 'dir-1',
      fromNodeId: 'a',
      toNodeId: 'b',
      directive: 'x',
      depth: 0,
    });
    expect(again).toBe(true);
    const list = await mgr.listDirectives();
    expect(list.filter((d) => d.directiveId === 'dir-1').length).toBe(1);
  });

  it('startRun inserts a running run and startRun with the same idempotency key is a no-op', async () => {
    const run = await mgr.startRun({
      runId: 'run-1',
      directiveId: 'dir-1',
      directive: 'do it',
      targetNodeId: 'dept-1',
      depth: 1,
      idempotencyKey: 'key-1',
    });
    expect(run).not.toBeNull();
    expect(run!.status).toBe('running');
    expect(run!.idempotencyKey).toBe('key-1');

    const dup = await mgr.startRun({
      runId: 'run-2',
      directiveId: 'dir-2',
      directive: 'do it again',
      depth: 1,
      idempotencyKey: 'key-1',
    });
    expect(dup).not.toBeNull();
    expect(dup!.runId).toBe('run-1'); // same run returned, not duplicated
  });

  it('getRun returns null for missing run', async () => {
    expect(await mgr.getRun('nope')).toBeNull();
  });

  it('lists failed runs ahead of completed runs', async () => {
    await mgr.startRun({ runId: 'failed', directiveId: 'd1', directive: 'x', depth: 0, idempotencyKey: 'k1' });
    await mgr.completeRun('failed', 'failed');
    await mgr.startRun({ runId: 'done', directiveId: 'd2', directive: 'y', depth: 0, idempotencyKey: 'k2' });
    await mgr.completeRun('done', 'completed');

    expect((await mgr.listRuns()).map(({ runId }) => runId)).toEqual(['failed', 'done']);
  });

  it('lists no runs in an empty database', async () => {
    expect(await mgr.listRuns()).toEqual([]);
  });

  it('listRunningRuns returns only running runs', async () => {
    await mgr.startRun({ runId: 'run-1', directiveId: 'd1', directive: 'x', depth: 0, idempotencyKey: 'k1' });
    await mgr.startRun({ runId: 'run-2', directiveId: 'd2', directive: 'y', depth: 0, idempotencyKey: 'k2' });
    await mgr.completeRun('run-2', 'completed');

    const running = await mgr.listRunningRuns();
    expect(running.map((r) => r.runId)).toEqual(['run-1']);
  });

  it('markRunningInterrupted marks all running runs as interrupted (crash recovery)', async () => {
    await mgr.startRun({ runId: 'run-1', directiveId: 'd1', directive: 'x', depth: 0, idempotencyKey: 'k1' });
    await mgr.startRun({ runId: 'run-2', directiveId: 'd2', directive: 'y', depth: 0, idempotencyKey: 'k2' });
    await mgr.completeRun('run-2', 'completed');

    const count = await mgr.markRunningInterrupted();
    expect(count).toBe(1);

    const r1 = await mgr.getRun('run-1');
    const r2 = await mgr.getRun('run-2');
    expect(r1!.status).toBe('interrupted');
    expect(r1!.recovered).toBe(1);
    expect(r2!.status).toBe('completed');
  });

  it('updateRun and completeRun transition status', async () => {
    await mgr.startRun({ runId: 'run-1', directiveId: 'd1', directive: 'x', depth: 0, idempotencyKey: 'k1' });
    await mgr.updateRun('run-1', { status: 'running' });
    await mgr.completeRun('run-1', 'failed', JSON.stringify({ error: 'boom' }));

    const run = await mgr.getRun('run-1');
    expect(run!.status).toBe('failed');
    expect(run!.resultPayload).toBe('{"error":"boom"}');
    expect(run!.completedAt).not.toBeUndefined();
  });

  it('updateDirectiveStatus transitions a directive', async () => {
    await mgr.createDirective({ directiveId: 'dir-1', fromNodeId: 'a', toNodeId: 'b', directive: 'x', depth: 0 });
    await mgr.updateDirectiveStatus('dir-1', 'completed');

    const dir = await mgr.getDirective('dir-1');
    expect(dir!.status).toBe('completed');
    expect(dir!.completedAt).not.toBeUndefined();
  });
});
