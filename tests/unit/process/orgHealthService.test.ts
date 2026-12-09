/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { OrgRunManager } from '../../../packages/desktop/src/process/services/org/orgRunManager';
import { createInMemoryTestDb } from '../pipeline/testDbHelper';
import { OrgHealthService } from '@/process/services/org/orgHealthService';

function newManager(): OrgRunManager {
  return new OrgRunManager(createInMemoryTestDb());
}

async function seedInterruptedRun(mgr: OrgRunManager): Promise<void> {
  await mgr.createDirective({
    directiveId: 'dir-interrupted',
    fromNodeId: 'root-ceo',
    toNodeId: 'dept-1',
    directive: 'Crashed run',
    depth: 0,
  });
  await mgr.startRun({
    runId: 'run-interrupted',
    directiveId: 'dir-interrupted',
    directive: 'Crashed run',
    depth: 0,
    idempotencyKey: 'idem-interrupted',
  });
  // Leave it running (will be reported as interrupted after recovery mark).
  await mgr.markRunningInterrupted();
}

describe('OrgHealthService', () => {
  let mgr: OrgRunManager;
  let svc: OrgHealthService;

  beforeEach(async () => {
    mgr = newManager();
    svc = new OrgHealthService(mgr);
  });

  it('produces a red/green health report with remediation hints for every subsystem', async () => {
    const report = await svc.checkHealth();
    expect(report.generatedAt).toBeGreaterThan(0);
    expect(['ok', 'warn', 'error']).toContain(report.overall);
    const subsystems = report.checks.map((c) => c.subsystem);
    expect(subsystems).toContain('Database');
    expect(subsystems).toContain('Scheduler');
    expect(subsystems).toContain('Runs');
    expect(subsystems).toContain('Budget');
    expect(subsystems).toContain('MCP Servers');
    expect(subsystems).toContain('Gateway');
    expect(subsystems).toContain('Browser Automation');
    // Every check has a remediation hint.
    for (const c of report.checks) {
      expect(c.remediation.length).toBeGreaterThan(0);
    }
  });

  it('reports Runs as warn when interrupted runs exist, with a remediation hint', async () => {
    await seedInterruptedRun(mgr);
    const report = await svc.checkHealth();
    const runs = report.checks.find((c) => c.subsystem === 'Runs')!;
    expect(runs.status).toBe('warn');
    expect(runs.message).toContain('interrupted');
    expect(runs.remediation).toContain('Resume');
  });

  it('overall is warn when any subsystem is warn', async () => {
    await seedInterruptedRun(mgr);
    const report = await svc.checkHealth();
    expect(report.overall).toBe('warn');
  });
});
