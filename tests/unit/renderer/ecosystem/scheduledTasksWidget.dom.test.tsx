/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ICronJob } from '@/common/adapter/ipcBridge';
import {
  buildUnifiedScheduledTasks,
  detectDuplicateScheduledTasks,
} from '@renderer/pages/organization/ecosystem/dashboards/Life/scheduledTasksUtils';
import { ScheduledTasksWidget } from '@renderer/pages/organization/ecosystem/dashboards/Life/ScheduledTasksWidget';
import type { OrgDepartmentNode, OrgProject } from '@/types/organization';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string; count?: number; name?: string }) => {
      let text = opts?.defaultValue ?? _key;
      if (opts?.count !== undefined) text = text.replace('{{count}}', String(opts.count));
      if (opts?.name !== undefined) text = text.replace('{{name}}', opts.name);
      return text;
    },
  }),
}));

const mockListJobs = vi.fn<() => Promise<ICronJob[]>>();
const mockUpdateJob = vi.fn();
const mockRunNow = vi.fn();
const mockRemoveJob = vi.fn();

vi.mock('@/common', () => ({
  ipcBridge: {
    cron: {
      listJobs: { invoke: () => mockListJobs() },
      updateJob: { invoke: (args: unknown) => mockUpdateJob(args) },
      runNow: { invoke: (args: unknown) => mockRunNow(args) },
      removeJob: { invoke: (args: unknown) => mockRemoveJob(args) },
      onJobCreated: { on: vi.fn(() => () => {}) },
      onJobUpdated: { on: vi.fn(() => () => {}) },
      onJobRemoved: { on: vi.fn(() => () => {}) },
      onJobExecuted: { on: vi.fn(() => () => {}) },
    },
  },
}));

vi.mock('@renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => ({
    cronJobs: [],
    toggleCronJob: vi.fn(),
    removeOrgCronJob: vi.fn(),
    runOrgCronJob: vi.fn(),
  }),
}));

vi.mock('@renderer/pages/organization/store/useOrgTasksStore', () => ({
  useOrgTasksStore: () => ({
    allTasks: [],
  }),
}));

vi.mock('@renderer/pages/organization/ecosystem/store', () => ({
  useEcosystemConnectorsAndJobs: () => ({
    pauseAll: false,
    jobs: [],
    refresh: vi.fn(),
  }),
}));

const sampleDepartments: OrgDepartmentNode[] = [
  {
    id: 'dept-yt',
    name: 'Youtube',
    parentDepartmentId: null,
    status: 'idle',
    lastActiveAt: null,
    teams: [],
    linkedProjects: [],
    departmentCeoAgent: {
      id: 'head-yt',
      name: 'YT Lead',
      role: 'department_head',
      status: 'idle',
      assignedTeamIds: [],
      canonicalAgentId: 'head-yt',
      lastActiveAt: null,
    },
  },
  {
    id: 'dept-social',
    name: 'Social Media',
    parentDepartmentId: null,
    status: 'idle',
    lastActiveAt: null,
    teams: [],
    linkedProjects: [],
    workspacePath: 'G:\\Fixture Workspace\\Life\\Money\\Social Media',
    departmentCeoAgent: {
      id: 'head-social',
      name: 'Social Lead',
      role: 'department_head',
      status: 'idle',
      assignedTeamIds: [],
      canonicalAgentId: 'head-social',
      lastActiveAt: null,
    },
  },
];

const sampleProjects: OrgProject[] = [
  {
    id: 'proj-techie',
    name: 'Techie Guy',
    departmentId: 'dept-yt',
    teamIds: [],
    workspacePath: 'G:\\Fixture Workspace\\Life\\Money\\Youtube Projects\\Techie Guy',
  },
  {
    id: 'proj-ig',
    name: 'Instagram Automation',
    departmentId: 'dept-social',
    teamIds: [],
    workspacePath: 'G:\\Fixture Workspace\\Life\\Money\\Social Media\\automation',
  },
];

const sampleCronJobs: ICronJob[] = [
  {
    id: 'cron-yt-1',
    name: 'Techie Shiraj Daily Queue Upload & Schedule',
    enabled: true,
    schedule: { kind: 'cron', expr: '35 13 * * *', tz: 'Asia/Calcutta', description: 'Every day at 1:35 PM IST' },
    target: {
      payload: {
        kind: 'message',
        text: 'Run python youtube_uploader.py inside G:\\Fixture Workspace\\Life\\Money\\Youtube Projects\\Techie Guy',
      },
      execution_mode: 'existing',
    },
    metadata: {
      conversation_id: 'conv-ceo',
      conversation_title: 'Org: Global Organization CEO',
      agent_type: 'acp',
      created_by: 'agent',
      created_at: 1_700_000_000_000,
      updated_at: 1_700_000_000_000,
      agent_config: {
        name: 'Antigravity',
        model_id: 'claude-opus-5-5-medium',
        workspace: 'G:\\Fixture Workspace\\Life',
      },
    },
    state: {
      next_run_at_ms: Date.now() + 15 * 60_000,
      run_count: 0,
      retry_count: 0,
      max_retries: 3,
      queue_enabled: false,
    },
  },
  {
    id: 'cron-ig-1',
    name: 'Daily AI News Instagram Post',
    enabled: true,
    schedule: { kind: 'cron', expr: '0 11 * * *', tz: 'Asia/Calcutta', description: 'Every day at 11:00 AM' },
    target: {
      payload: {
        kind: 'message',
        text: 'Run python "G:\\Fixture Workspace\\Life\\Money\\Social Media\\automation\\daily_ai_news_post.py"',
      },
      execution_mode: 'existing',
    },
    metadata: {
      conversation_id: 'conv-ig',
      conversation_title: 'Org: Global Organization CEO',
      agent_type: 'aionrs',
      created_by: 'agent',
      created_at: 1_700_000_000_000,
      updated_at: 1_700_000_000_000,
    },
    state: {
      next_run_at_ms: Date.now() + 22 * 60 * 60_000,
      last_run_at_ms: Date.now() - 2 * 60 * 60_000,
      last_status: 'error',
      last_error: 'Provider error 400',
      run_count: 25,
      retry_count: 0,
      max_retries: 3,
      queue_enabled: false,
    },
  },
];

describe('scheduledTasksUtils & ScheduledTasksWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListJobs.mockResolvedValue(sampleCronJobs);
    mockUpdateJob.mockImplementation(async ({ job_id, updates }) => {
      const target = sampleCronJobs.find((j) => j.id === job_id)!;
      return { ...target, ...updates };
    });
    mockRunNow.mockResolvedValue({ conversation_id: 'conv-ceo' });
    mockRemoveJob.mockResolvedValue(undefined);
  });

  it('infers department & project scope from workspace paths in instructions and verifies uniqueness', () => {
    const agg = buildUnifiedScheduledTasks({
      appCronJobs: sampleCronJobs,
      orgCronJobs: [],
      orgTasks: [],
      queueJobs: [],
      departments: sampleDepartments,
      projects: sampleProjects,
      conversations: [],
    });

    expect(agg.items).toHaveLength(2);
    expect(agg.activeCount).toBe(2);
    expect(agg.errorCount).toBe(1);
    expect(agg.duplicateCount).toBe(0);

    const ytItem = agg.items.find((i) => i.rawId === 'cron-yt-1');
    const igItem = agg.items.find((i) => i.rawId === 'cron-ig-1');
    expect(ytItem?.scopeLabel).toBe('Youtube › Techie Guy');
    expect(igItem?.scopeLabel).toBe('Social Media › Instagram Automation');
    expect(agg.nextUpcoming?.rawId).toBe('cron-yt-1');
  });

  it('flags duplicate scheduled tasks sharing the same script across different projects/chats', () => {
    const duplicateJob: ICronJob = {
      ...sampleCronJobs[0],
      id: 'cron-yt-dup',
      name: 'Techie Guy Video Uploader Daily',
      metadata: { ...sampleCronJobs[0].metadata, conversation_id: 'conv-other' },
    };

    const agg = buildUnifiedScheduledTasks({
      appCronJobs: [sampleCronJobs[0], duplicateJob],
      orgCronJobs: [],
      orgTasks: [],
      queueJobs: [],
      departments: sampleDepartments,
      projects: sampleProjects,
      conversations: [],
    });

    const dup = detectDuplicateScheduledTasks(agg.items);
    expect(dup.duplicateGroupCount).toBe(1);
    expect(dup.duplicateCount).toBe(2);
  });

  it('renders KPI sub-cards, upcoming timeline, scoped task cards, error details, and filters cleanly', async () => {
    const onOpenDrilldown = vi.fn();
    render(
      <ScheduledTasksWidget
        departments={sampleDepartments}
        projects={sampleProjects}
        conversations={[]}
        onOpenDrilldown={onOpenDrilldown}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('scheduled-task-card-cron-yt-1')).toBeTruthy();
    });

    expect(screen.getByTestId('scheduled-tasks-kpi-cards')).toBeTruthy();
    expect(screen.getByTestId('scheduled-tasks-upcoming-timeline')).toBeTruthy();
    expect(screen.getByTestId('scheduled-kpi-duplicates').textContent).toContain('All Unique');
    expect(screen.getByTestId('scheduled-task-error-cron-ig-1').textContent).toContain('Provider error 400');

    // Click Errors KPI card to filter strictly to errored jobs
    fireEvent.click(screen.getByTestId('scheduled-kpi-errors'));
    expect(screen.queryByTestId('scheduled-task-card-cron-yt-1')).toBeNull();
    expect(screen.getByTestId('scheduled-task-card-cron-ig-1')).toBeTruthy();

    // Clicking scope link opens project drill-down
    fireEvent.click(screen.getByText('Social Media › Instagram Automation'));
    expect(onOpenDrilldown).toHaveBeenCalledWith({
      kind: 'project',
      departmentId: 'dept-social',
      id: 'proj-ig',
      title: 'Instagram Automation',
    });
  });
});
