/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { OrgRunManager } from '../../../packages/desktop/src/process/services/org/orgRunManager';
import { createInMemoryTestDb } from '../pipeline/testDbHelper';
import { OrgNotificationCenter } from '@/process/services/org/orgNotificationCenter';
import { OrgTodayDigestService } from '@/process/services/org/orgTodayDigest';
import { clearCostLedgerForTesting, recordUsage } from '@/common/costs/costLedgerStore';

function newManager(): OrgRunManager {
  return new OrgRunManager(createInMemoryTestDb());
}

async function seedRun(
  mgr: OrgRunManager,
  directiveId: string,
  runId: string,
  directive: string,
  deptId: string,
  status: 'completed' | 'failed' | 'paused' | 'interrupted',
  idem: string,
  payload?: string
): Promise<void> {
  await mgr.createDirective({
    directiveId,
    fromNodeId: 'root-ceo',
    toNodeId: deptId,
    directive,
    depth: 0,
    projectId: 'proj-1',
    departmentId: deptId,
    teamId: 'team-1',
  });
  await mgr.startRun({
    runId,
    directiveId,
    directive,
    targetNodeId: deptId,
    projectId: 'proj-1',
    departmentId: deptId,
    teamId: 'team-1',
    depth: 0,
    idempotencyKey: idem,
  });
  await mgr.completeRun(runId, status, payload);
}

describe('OrgTodayDigestService', () => {
  let mgr: OrgRunManager;
  let center: OrgNotificationCenter;
  let svc: OrgTodayDigestService;

  beforeEach(async () => {
    clearCostLedgerForTesting();
    mgr = newManager();
    center = new OrgNotificationCenter();
    svc = new OrgTodayDigestService({
      runManager: mgr,
      notificationCenter: center,
      departmentNames: { 'dept-eng': 'Engineering', 'dept-mkt': 'Marketing' },
    });

    await seedRun(mgr, 'dir-1', 'run-1', 'Analyze master folder', 'dept-eng', 'completed', 'idem-1');
    await seedRun(mgr, 'dir-2', 'run-2', 'Build login screen', 'dept-eng', 'failed', 'idem-2', 'boom');
    await seedRun(mgr, 'dir-3', 'run-3', 'Draft campaign', 'dept-mkt', 'interrupted', 'idem-3');

    recordUsage({
      run_id: 'run-1',
      agent_role: 'developer',
      provider: 'anthropic',
      model: 'claude-3-5-sonnet',
      input_tokens: 100_000,
      output_tokens: 13_333,
      estimated_cost: 0.5,
    });
    await center.notifyRunFailed({ orgId: 'org-1', runId: 'run-2' });
    await center.notify('approval_requested', 'Approval needed', 'Run shell command', {
      orgId: 'org-1',
      runId: 'run-1',
    });
  });

  it('generates an org-aware digest with departments, spend and pending approvals', async () => {
    const digest = await svc.generateTodayDigest('org-1');
    expect(digest.orgId).toBe('org-1');
    expect(digest.totalSpend).toBeGreaterThanOrEqual(0.5);
    expect(digest.pendingApprovals).toBe(1);
    const eng = digest.departments.find((d) => d.departmentId === 'dept-eng');
    expect(eng).toBeDefined();
    expect(eng!.departmentName).toBe('Engineering');
    expect(eng!.runs).toBe(2);
    expect(eng!.completed).toBe(1);
    expect(eng!.failed).toBe(1);
    expect(digest.blockedItems.length).toBe(2); // run-2 failed + run-3 interrupted
  });

  it('renders markdown containing departments, blocked items and pending approvals', async () => {
    const digest = await svc.generateTodayDigest('org-1');
    const md = svc.renderMarkdown(digest);
    expect(md).toContain('# Today Digest');
    expect(md).toContain('Engineering');
    expect(md).toContain('Marketing');
    expect(md).toContain('blocked');
    expect(md).toContain('Pending Approvals');
  });

  it('summary mentions run counts and approval count', async () => {
    const digest = await svc.generateTodayDigest('org-1');
    expect(digest.summary).toContain('3 run(s) today');
    expect(digest.summary).toContain('1 completed');
    expect(digest.summary).toContain('1 failed');
    expect(digest.summary).toContain('2 department(s)');
    expect(digest.summary).toContain('2 blocked item(s)');
    expect(digest.summary).toContain('1 pending approval');
  });
});
