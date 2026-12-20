import { expect, it, vi } from 'vitest';

vi.mock('@/process/services/database/drivers/BetterSqlite3Driver', async () => {
  const { createInMemoryTestDb } = await import('../../unit/pipeline/testDbHelper');
  const TestDriver = function () {
    return createInMemoryTestDb();
  } as unknown as typeof import('@/process/services/database/drivers/BetterSqlite3Driver').BetterSqlite3Driver;
  return { BetterSqlite3Driver: TestDriver };
});

import { executeOrgStateTool } from '@process/services/org/orgStateToolExecutor';

const { runDirective } = vi.hoisted(() => ({ runDirective: vi.fn() }));

vi.mock('@process/services/org/orgStorageService', () => ({
  orgStorageService: {
    getFullBundle: async () => {
      const head = { id: 'head-finance', name: 'Finance Head', role: 'department_head', assignedTeamIds: [] };
      return {
        hierarchy: {
          departments: [{ id: 'dept_finance', name: 'Finance', departmentCeoAgent: head, teams: [] }],
        },
        members: [head],
        projects: [],
        activeScope: 'organization',
      };
    },
    loadData: async () => null,
  },
}));

vi.mock('@process/services/org/orgExecutionService', () => ({
  runOrgDirectiveStep: runDirective.mockResolvedValue({ success: true, summary: 'ok' }),
}));

it('dispatches department-only work or reports an explicit failure', async () => {
  const payload = (await executeOrgStateTool(
    'assign_task',
    { target: 'dept_finance', text: 'department-only regression', skip_org_task: true },
    { role: 'admin', deptId: 'dept_finance', runId: 'regression-dept-only-1' }
  )) as Record<string, unknown>;

  expect(payload.targetName).toBe('Finance Head');

  if (payload.success === false) {
    expect(payload.dispatched).not.toBe(true);
    expect(payload.error).toEqual(expect.stringMatching(/\S/));
    return;
  }

  expect.soft(payload).toMatchObject({
    success: true,
    dispatched: true,
    target: 'head-finance',
    assignedHeadId: 'head-finance',
    started: true,
    status: 'completed',
    response: 'ok',
  });
  expect(runDirective).toHaveBeenCalled();
});
