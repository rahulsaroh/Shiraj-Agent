/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrgDepartmentNode, OrgProject } from '@/types/organization';

const {
  loadDataMock,
  saveDataMock,
  runOrgCronJobMock,
  listJobQueueMock,
  mockHierarchy,
  mockAllTasks,
  mockTeams,
  mockCronJobs,
  messageSuccessMock,
  messageWarningMock,
  messageInfoMock,
  messageErrorMock,
} = vi.hoisted(() => ({
  loadDataMock: vi.fn().mockResolvedValue(null),
  saveDataMock: vi.fn().mockResolvedValue(undefined),
  runOrgCronJobMock: vi.fn().mockResolvedValue(undefined),
  listJobQueueMock: vi.fn().mockResolvedValue({ success: true, data: [] }),
  mockHierarchy: {
    departments: [{ id: 'dept-1', name: 'YouTube Studio', teams: [] }],
  },
  mockAllTasks: [] as unknown[],
  mockTeams: [] as unknown[],
  mockCronJobs: [
    {
      id: 'cron-overnight-1',
      name: 'Overnight YT Draft',
      departmentId: 'dept-1',
      cronExpression: '0 3 * * *',
      enabled: true,
      directive: 'Draft script',
      createdAt: 1000,
    },
  ],
  messageSuccessMock: vi.fn(),
  messageWarningMock: vi.fn(),
  messageInfoMock: vi.fn(),
  messageErrorMock: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      loadData: loadDataMock,
      saveData: saveDataMock,
    },
    ecosystem: {
      listJobQueue: listJobQueueMock,
    },
  },
}));

vi.mock('@arco-design/web-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@arco-design/web-react')>();
  return {
    ...actual,
    Message: {
      ...actual.Message,
      success: messageSuccessMock,
      warning: messageWarningMock,
      info: messageInfoMock,
      error: messageErrorMock,
    },
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && typeof opts.name === 'string' ? `${key}:${opts.name}` : key,
    i18n: { language: 'en-US' },
  }),
}));

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => ({
    hierarchy: mockHierarchy,
    cronJobs: mockCronJobs,
    runOrgCronJob: runOrgCronJobMock,
  }),
}));

vi.mock('@/renderer/pages/organization/store/useOrgTasksStore', () => ({
  useOrgTasksStore: () => ({
    allTasks: mockAllTasks,
  }),
}));

vi.mock('@/renderer/pages/organization/components/OrgCronJobManager', () => ({
  OrgCronJobManager: () => null,
}));

vi.mock('@renderer/pages/team/hooks/useTeamList', () => ({
  useTeamList: () => ({ teams: mockTeams }),
}));

import {
  resetDashboardsStoreForTest,
  useDashboardsStore,
} from '@renderer/pages/organization/dashboards/useDashboardsStore';
import { SocialAnalyticsView } from '@renderer/pages/organization/dashboards/SocialAnalyticsView';
import { FreelanceInboxView } from '@renderer/pages/organization/dashboards/FreelanceInboxView';
import { HabitsDashboardPanel } from '@renderer/pages/organization/dashboards/HabitsAndGymPanel';
import { OrgProjectDashboard } from '@renderer/pages/organization/home/OrgProjectDashboard';
import { AutomationDashboard } from '@renderer/pages/organization/AutomationDashboard';

describe('Phase 1C · Zero-Mock Dashboards & Automation Pause-All / Run-Now', () => {
  beforeEach(() => {
    localStorage.clear();
    resetDashboardsStoreForTest();
    vi.clearAllMocks();
    loadDataMock.mockResolvedValue(null);
    saveDataMock.mockResolvedValue(undefined);
    runOrgCronJobMock.mockResolvedValue(undefined);
    listJobQueueMock.mockResolvedValue({ success: true, data: [] });
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  afterAll(async () => {
    // Allow Arco DatePicker's internal 100ms blur/panel reset timer to finish before jsdom tears down window.
    await new Promise((resolve) => setTimeout(resolve, 150));
  });

  it('initializes useDashboardsStore with zero mock fixtures', () => {
    const { result } = renderHook(() => useDashboardsStore());
    expect(result.current.habits).toEqual([]);
    expect(result.current.socialSnapshots).toEqual([]);
    expect(result.current.freelanceMessages).toEqual([]);
    expect(result.current.importedGymRows).toEqual([]);
    expect(result.current.syncMerged).toEqual([]);
    expect(result.current.syncConflicts).toEqual([]);
  });

  it('renders clean zero-mock empty state for SocialAnalyticsView with no fixture badge', () => {
    const onConnect = vi.fn();
    render(<SocialAnalyticsView snapshots={[]} onPinChannel={vi.fn()} onConnectSource={onConnect} />);

    expect(screen.getByTestId('org-social-empty-state')).toBeTruthy();
    expect(screen.getByText('ecosystem.empty.social.title')).toBeTruthy();
    expect(screen.queryByText(/Sanitized fixture/i)).toBeNull();

    fireEvent.click(screen.getByText('ecosystem.empty.social.action'));
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it('renders clean zero-mock empty state for FreelanceInboxView with no fixture badge', () => {
    const onConnect = vi.fn();
    render(
      <FreelanceInboxView
        messages={[]}
        onMarkRead={vi.fn()}
        onDismiss={vi.fn()}
        onReprocess={() => 0}
        onConnectSource={onConnect}
      />
    );

    expect(screen.getByTestId('org-freelance-empty-state')).toBeTruthy();
    expect(screen.getByText('ecosystem.empty.freelance.title')).toBeTruthy();
    expect(screen.queryByText(/Sanitized fixture/i)).toBeNull();

    fireEvent.click(screen.getByText('ecosystem.empty.freelance.action'));
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it('renders zero-mock empty state for HabitsDashboardPanel and supports quick-add', () => {
    const onAddHabit = vi.fn();
    render(<HabitsDashboardPanel habits={[]} onToggleCheckIn={vi.fn()} onAddHabit={onAddHabit} />);

    expect(screen.getByTestId('org-habits-empty-state')).toBeTruthy();
    expect(screen.queryByText(/Sanitized fixture/i)).toBeNull();

    const input = screen.getByPlaceholderText('ecosystem.habits.quickAddPlaceholder');
    fireEvent.change(input, { target: { value: 'Move 30 minutes' } });
    fireEvent.click(screen.getByText('ecosystem.habits.addHabit'));
    expect(onAddHabit).toHaveBeenCalledWith('Move 30 minutes');
  });

  it('does not fall back to SANITIZED_GYM_MENTOR_FIXTURE in OrgProjectDashboard', () => {
    const dept = {
      id: 'dept-life',
      name: 'Life',
      status: 'idle',
      teams: [],
    } as unknown as OrgDepartmentNode;
    const project = {
      id: 'proj-gym',
      name: 'Gym Mentor',
      departmentId: 'dept-life',
      description: '',
      status: 'idle',
      teamIds: [],
      memberIds: [],
      createdAt: 0,
      updatedAt: 0,
    } as OrgProject;

    render(
      <OrgProjectDashboard
        department={dept}
        project={project}
        departments={[dept]}
        projects={[project]}
        conversations={[]}
        dateRange='30d'
        onUpdateConnection={vi.fn()}
        onRecordEvents={() => 0}
        onBackHome={vi.fn()}
        onBackDepartment={vi.fn()}
        onOpenProjectChat={vi.fn()}
        onOpenConversation={vi.fn()}
        isPinned={() => false}
        onTogglePinProject={vi.fn()}
        onTogglePinPanel={vi.fn()}
      />
    );

    expect(screen.getByTestId('org-project-gym-empty')).toBeTruthy();
    expect(screen.queryByTestId('org-project-gym-panel')).toBeNull();
    expect(screen.queryByText(/Sanitized fixture/i)).toBeNull();
  });

  it('toggles global Pause All / Resume All with confirmation and guards Run Now in AutomationDashboard', async () => {
    render(<AutomationDashboard />);

    expect(screen.getByTestId('automation-global-status-badge').textContent).toContain(
      'ecosystem.automation.activeBadge'
    );
    expect(screen.queryByTestId('automation-paused-banner')).toBeNull();

    // Open Popconfirm and confirm Pause All
    fireEvent.click(screen.getByTestId('automation-pause-all-btn'));
    const okBtn = await screen.findByRole('button', { name: /ok|confirm|确定/i });
    fireEvent.click(okBtn);

    await waitFor(() => {
      expect(screen.getByTestId('automation-paused-banner')).toBeTruthy();
    });
    expect(screen.getByTestId('automation-global-status-badge').textContent).toContain(
      'ecosystem.automation.pausedBadge'
    );
    expect(messageWarningMock).toHaveBeenCalledWith('ecosystem.automation.pausedToast');

    // Run Now should be blocked while paused
    const runButtons = screen.getAllByText('ecosystem.automation.runNow');
    fireEvent.click(runButtons[0]);
    expect(runOrgCronJobMock).not.toHaveBeenCalled();
    expect(messageWarningMock).toHaveBeenCalledWith('ecosystem.automation.pausedCannotRun');

    // Resume All via Popconfirm
    fireEvent.click(screen.getByTestId('automation-pause-all-btn'));
    const resumeOkBtn = await screen.findByRole('button', { name: /ok|confirm|确定/i });
    fireEvent.click(resumeOkBtn);

    await waitFor(() => {
      expect(screen.queryByTestId('automation-paused-banner')).toBeNull();
    });

    // Now Run Now invokes real runOrgCronJob
    const activeRunButtons = screen.getAllByText('ecosystem.automation.runNow');
    fireEvent.click(activeRunButtons[0]);
    await waitFor(() => {
      expect(runOrgCronJobMock).toHaveBeenCalledWith('cron-overnight-1');
    });
    expect(messageSuccessMock).toHaveBeenCalledWith('ecosystem.automation.runNowSuccess:Overnight YT Draft');
  });

  it('hydrates AutomationDashboard KPIs and timeline from SQLite org_job_queue and renders dark-safe heading', async () => {
    const now = Date.now();
    listJobQueueMock.mockResolvedValue({
      success: true,
      data: [
        {
          id: 'q-done-1',
          idempotencyKey: 'k1',
          sourceType: 'cron',
          sourceId: 'cron-1',
          name: 'Overnight Reel Draft',
          departmentId: 'dept-1',
          projectId: null,
          teamId: null,
          directive: 'Draft reel',
          timezone: 'UTC',
          category: 'autonomous_safe',
          autonomyPolicy: 'approval_required',
          status: 'completed',
          attempt: 1,
          maxAttempts: 3,
          sideEffectPossible: false,
          scheduledAt: now - 3600_000,
          nextAttemptAt: now - 3600_000,
          startedAt: now - 3600_000,
          finishedAt: now - 3500_000,
          runId: 'run-1',
          lastError: null,
          createdAt: now - 3600_000,
          updatedAt: now - 3500_000,
        },
        {
          id: 'q-dead-1',
          idempotencyKey: 'k2',
          sourceType: 'connector_sync',
          sourceId: 'yt-pull',
          name: 'Nightly YouTube Analytics Pull',
          departmentId: 'dept-1',
          projectId: null,
          teamId: null,
          directive: 'Sync YT',
          timezone: 'UTC',
          category: 'autonomous_safe',
          autonomyPolicy: 'approval_required',
          status: 'dead_letter',
          attempt: 3,
          maxAttempts: 3,
          sideEffectPossible: false,
          scheduledAt: now - 1800_000,
          nextAttemptAt: now - 1800_000,
          startedAt: now - 1800_000,
          finishedAt: now - 1790_000,
          runId: null,
          lastError: 'HTTP 401 Token refresh needed',
          createdAt: now - 1800_000,
          updatedAt: now - 1790_000,
        },
      ],
    });

    render(<AutomationDashboard />);

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.className).toContain('text-t-primary');

    await waitFor(() => {
      expect(screen.getByText('Overnight Reel Draft')).toBeTruthy();
      expect(screen.getByText('Nightly YouTube Analytics Pull')).toBeTruthy();
    });
  });
});
