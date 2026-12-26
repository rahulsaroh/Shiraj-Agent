/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process Organization automation scheduler (Phase R2): the 30s tick
 * owns due cron jobs and due recurring planned tasks with every window
 * closed, dispatching through the durable execution engine with stable
 * idempotency keys so a tick never double-dispatches the same schedule.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrgCronJob, OrgTask } from '@/types/organization';

const harness = vi.hoisted(() => ({
  executeDirective: vi.fn(),
  triggerReady: vi.fn(async () => [] as string[]),
  backendFetch: vi.fn(),
  cronJobs: [] as OrgCronJob[],
  tasks: [] as OrgTask[],
  savedKv: new Map<string, string>(),
  updatedTasks: [] as Array<Record<string, unknown>>,
  timeoutSweep: vi.fn(async () => [] as Array<{ taskId: string; outcome: string }>),
}));

vi.mock('@/process/services/org/orgTimeoutRuntime', () => ({
  runOrgAssignmentTimeoutSweep: (now: number) => harness.timeoutSweep(now),
}));

vi.mock('@/process/services/org/orgExecutionEngine', () => ({
  executeDirective: (params: unknown) => harness.executeDirective(params),
  MAX_DELEGATION_DEPTH: 6,
}));

vi.mock('@/process/services/org/orgStateToolExecutor', () => ({
  triggerReadyDependentTasksInMain: (taskId: string) => harness.triggerReady(taskId),
}));

vi.mock('@/process/services/org/orgBackendClient', () => ({
  orgBackendFetch: (route: string, init?: unknown) => harness.backendFetch(route, init),
  orgBackendJson: vi.fn(async () => ({})),
  orgBackendUrl: (route: string) => `http://127.0.0.1:13400${route}`,
  getOrgBackendPort: () => 13400,
  setOrgBackendPortProviderForTests: vi.fn(),
}));

vi.mock('@/process/services/org/orgExecutionService', () => ({
  runOrgDirectiveStep: vi.fn(async () => ({ success: true, summary: 'ok' })),
}));

vi.mock('@/process/services/org/orgStorageService', () => ({
  orgStorageService: {
    getFullBundle: vi.fn(async () => ({ cronJobs: harness.cronJobs })),
    saveData: vi.fn(async (key: string, value: string) => {
      harness.savedKv.set(key, value);
      return true;
    }),
    loadData: vi.fn(async () => null),
  },
}));

vi.mock('@/process/services/org/orgTaskService', () => ({
  orgTaskService: {
    listTasks: vi.fn(async () => ({ tasks: harness.tasks })),
    updateTask: vi.fn(async (patch: Record<string, unknown>) => {
      harness.updatedTasks.push(patch);
      return {};
    }),
    createTask: vi.fn(async () => ({ id: 'task-created' })),
  },
}));

import { runOrgMainSchedulerTick, stopOrgMainSchedulerForTests } from '@/process/services/org/orgMainScheduler';

const NOW = Date.parse('2026-12-11T09:00:00');

function cronJob(overrides: Partial<OrgCronJob> = {}): OrgCronJob {
  return {
    id: 'cron-1',
    departmentId: 'dept-eng',
    name: 'Daily check',
    taskDirective: 'Review health',
    cronExpression: '0 9 * * *',
    enabled: true,
    nextRunAt: NOW - 60_000,
    lastRunAt: NOW - 86_400_000,
    ...overrides,
  } as OrgCronJob;
}

function recurringTask(overrides: Partial<OrgTask> = {}): OrgTask {
  return {
    id: 'task-rec-1',
    title: 'Weekly report',
    status: 'planned',
    recurrenceParentId: 'task-parent-1',
    dependsOnTaskIds: [],
    scheduledStartAt: NOW - 1000,
    ...overrides,
  } as OrgTask;
}

beforeEach(() => {
  harness.executeDirective.mockReset();
  harness.executeDirective.mockResolvedValue({ success: true, summary: 'done' });
  harness.triggerReady.mockClear();
  harness.backendFetch.mockReset();
  harness.backendFetch.mockResolvedValue({ ok: true, status: 200 });
  harness.cronJobs = [];
  harness.tasks = [];
  harness.savedKv.clear();
  harness.updatedTasks = [];
  harness.timeoutSweep.mockReset();
  harness.timeoutSweep.mockResolvedValue([]);
});

afterEach(() => {
  stopOrgMainSchedulerForTests();
  vi.restoreAllMocks();
});

describe('runOrgMainSchedulerTick', () => {
  it('dispatches a due cron job through the durable engine with a stable idempotency key', async () => {
    harness.cronJobs = [cronJob()];
    await runOrgMainSchedulerTick(NOW);
    expect(harness.executeDirective).toHaveBeenCalledTimes(1);
    expect(harness.executeDirective).toHaveBeenCalledWith(
      expect.objectContaining({
        directive: 'Review health',
        departmentId: 'dept-eng',
        targetType: 'department_head',
        targetId: 'dept-eng',
        idempotencyKey: `cron:cron-1:${NOW - 60_000}`,
      })
    );
    expect(harness.cronJobs[0].lastRunAt).toBe(NOW);
    expect(harness.savedKv.has('aionui:org-cron-jobs')).toBe(true);
  });

  it('skips disabled and not-yet-due cron jobs', async () => {
    harness.cronJobs = [
      cronJob({ id: 'cron-off', enabled: false }),
      cronJob({ id: 'cron-future', nextRunAt: NOW + 60_000 }),
    ];
    await runOrgMainSchedulerTick(NOW);
    expect(harness.executeDirective).not.toHaveBeenCalled();
    expect(harness.backendFetch).not.toHaveBeenCalled();
  });

  it('dispatches backend-backed cron jobs directly to the backend team', async () => {
    harness.cronJobs = [cronJob({ backendJobId: 'team-backend-9' })];
    await runOrgMainSchedulerTick(NOW);
    expect(harness.executeDirective).not.toHaveBeenCalled();
    expect(harness.backendFetch).toHaveBeenCalledWith(
      '/api/teams/team-backend-9/messages',
      expect.objectContaining({ method: 'POST' })
    );
    expect(harness.cronJobs[0].lastRunAt).toBe(NOW);
  });

  it('dispatches a due recurring planned task, completes it, and triggers dependents', async () => {
    harness.tasks = [recurringTask({ ownerMemberId: 'spec-1', projectId: 'proj-1' })];
    await runOrgMainSchedulerTick(NOW);
    expect(harness.executeDirective).toHaveBeenCalledTimes(1);
    expect(harness.executeDirective).toHaveBeenCalledWith(
      expect.objectContaining({
        targetType: 'member',
        targetId: 'spec-1',
        projectId: 'proj-1',
        directive: expect.stringContaining('[org-task:task-rec-1]'),
        idempotencyKey: expect.stringMatching(/^rectask:task-rec-1:/),
      })
    );
    expect(harness.updatedTasks).toEqual([expect.objectContaining({ id: 'task-rec-1', status: 'completed' })]);
    expect(harness.triggerReady).toHaveBeenCalledWith('task-rec-1');
  });

  it('does not complete a recurring task whose dispatch failed', async () => {
    harness.tasks = [recurringTask()];
    harness.executeDirective.mockResolvedValue({ success: false, summary: 'boom' });
    await runOrgMainSchedulerTick(NOW);
    expect(harness.updatedTasks).toHaveLength(0);
    expect(harness.triggerReady).not.toHaveBeenCalled();
  });

  it('ignores non-recurring planned tasks', async () => {
    harness.tasks = [recurringTask({ recurrenceParentId: undefined })];
    await runOrgMainSchedulerTick(NOW);
    expect(harness.executeDirective).not.toHaveBeenCalled();
  });

  it('records lastStatus and lastError when fallback cron dispatch fails', async () => {
    harness.cronJobs = [cronJob()];
    harness.executeDirective.mockResolvedValue({ success: false, summary: 'backend down' });
    await runOrgMainSchedulerTick(NOW);
    const saved = JSON.parse(harness.savedKv.get('aionui:org-cron-jobs') ?? '[]') as Array<{
      lastStatus?: string;
      lastError?: string;
    }>;
    expect(saved[0]?.lastStatus).toBe('error');
    expect(saved[0]?.lastError).toBe('backend down');
  });

  it('does not let a slow assignment timeout sweep block subsequent scheduler ticks', async () => {
    let resolveSweep!: () => void;
    harness.timeoutSweep.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSweep = () => resolve([]);
      })
    );

    harness.cronJobs = [cronJob({ id: 'cron-a', nextRunAt: NOW - 1000 })];
    await runOrgMainSchedulerTick(NOW);
    expect(harness.executeDirective).toHaveBeenCalledTimes(1);

    // Second tick fires while the first timeout sweep is still pending
    harness.cronJobs = [cronJob({ id: 'cron-b', nextRunAt: NOW - 1000 })];
    await runOrgMainSchedulerTick(NOW + 30_000);
    expect(harness.executeDirective).toHaveBeenCalledTimes(2);
    // Timeout sweep must not overlap itself
    expect(harness.timeoutSweep).toHaveBeenCalledTimes(1);

    resolveSweep();
  });
});
