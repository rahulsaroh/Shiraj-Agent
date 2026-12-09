/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { OrgRunManager } from '../../../packages/desktop/src/process/services/org/orgRunManager';
import { createInMemoryTestDb } from '../pipeline/testDbHelper';
import { OrgTimelineService } from '@/process/services/org/orgTimelineService';
import { clearCostLedgerForTesting, recordUsage } from '@/common/costs/costLedgerStore';

function newManager(): OrgRunManager {
  return new OrgRunManager(createInMemoryTestDb());
}

describe('OrgTimelineService', () => {
  let mgr: OrgRunManager;
  let svc: OrgTimelineService;

  beforeEach(async () => {
    clearCostLedgerForTesting();
    mgr = newManager();
    svc = new OrgTimelineService(mgr);

    await mgr.createDirective({
      directiveId: 'dir-1',
      fromNodeId: 'root-ceo',
      toNodeId: 'dept-1',
      directive: 'Analyze the master folder',
      depth: 0,
      projectId: 'proj-1',
      departmentId: 'dept-1',
      teamId: 'team-1',
    });
    await mgr.startRun({
      runId: 'run-1',
      directiveId: 'dir-1',
      directive: 'Analyze the master folder',
      targetNodeId: 'dept-1',
      projectId: 'proj-1',
      departmentId: 'dept-1',
      teamId: 'team-1',
      depth: 0,
      idempotencyKey: 'key-1',
    });
    await mgr.completeRun('run-1', 'completed', JSON.stringify({ ok: true }));

    await mgr.createDirective({
      directiveId: 'dir-2',
      fromNodeId: 'dept-1',
      toNodeId: 'proj-1',
      directive: 'Build the login screen',
      depth: 1,
      projectId: 'proj-1',
      departmentId: 'dept-1',
      teamId: 'team-1',
    });
    await mgr.startRun({
      runId: 'run-2',
      directiveId: 'dir-2',
      directive: 'Build the login screen',
      targetNodeId: 'proj-1',
      projectId: 'proj-1',
      departmentId: 'dept-1',
      teamId: 'team-1',
      depth: 1,
      idempotencyKey: 'key-2',
    });
    await mgr.completeRun('run-2', 'failed', JSON.stringify({ error: 'boom' }));

    recordUsage({
      run_id: 'run-1',
      agent_role: 'developer',
      provider: 'anthropic',
      model: 'claude-3-5-sonnet',
      input_tokens: 100_000,
      output_tokens: 13_333,
      estimated_cost: 0.5,
    });
  });

  it('builds a timeline with run and tool-call entries', async () => {
    const tl = await svc.getTimeline();
    expect(tl.length).toBeGreaterThanOrEqual(4);
    const runStarted = tl.find((e) => e.runId === 'run-1' && e.type === 'run_completed');
    expect(runStarted).toBeDefined();
    const toolCall = tl.find((e) => e.type === 'tool_call' && e.runId === 'run-1');
    expect(toolCall).toBeDefined();
    expect(toolCall!.cost).toBe(0.5);
  });

  it('filters timeline by project', async () => {
    const tl = await svc.getTimeline({ projectId: 'proj-1' });
    const runIds = new Set(tl.filter((e) => e.type !== 'tool_call').map((e) => e.runId));
    expect(runIds.has('run-1')).toBe(true);
    expect(runIds.has('run-2')).toBe(true);
  });

  it('getRunTimeline returns entries ordered chronologically for one run', async () => {
    const tl = await svc.getRunTimeline('run-2');
    expect(tl.length).toBeGreaterThanOrEqual(2);
    expect(tl[0].runId).toBe('run-2');
    expect(tl[tl.length - 1].type).toBe('run_failed');
  });

  it('exports timeline to JSON and Markdown', async () => {
    const tl = await svc.getTimeline();
    const json = svc.exportToJSON(tl);
    const parsed = JSON.parse(json);
    expect(parsed.count).toBe(tl.length);
    expect(Array.isArray(parsed.entries)).toBe(true);

    const md = svc.exportToMarkdown(tl);
    expect(md).toContain('# Org Run Timeline');
    expect(md).toContain('run-1');
  });
});
