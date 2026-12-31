/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dispatchLifeLayoutCommand,
  resetDockedOrgChatStoreForTest,
  resetLifeCockpitStoreForTest,
  resetLifeLayoutStoreForTest,
  resetOrgCardContextForTest,
} from '@renderer/pages/organization/ecosystem/store';
import { dailyAutomation } from '@renderer/pages/organization/ecosystem/dashboards/Life/scheduledTasksUtils';
import type { ICronJob } from '@/common/adapter/ipcBridge';
import { LifeEcosystemView } from '@renderer/pages/organization/ecosystem/dashboards/Life';
import { createStarterLifeCockpitState } from '@renderer/pages/organization/ecosystem/store/useLifeCockpitStore';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string; count?: number; pct?: number }) => {
      let text = opts?.defaultValue ?? _key;
      if (opts?.count !== undefined) text = text.replace('{{count}}', String(opts.count));
      if (opts?.pct !== undefined) text = text.replace('{{pct}}', String(opts.pct));
      return text;
    },
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      saveData: vi.fn().mockResolvedValue(true),
      loadData: vi.fn().mockResolvedValue(null),
      onOrgEvent: vi.fn(() => () => {}),
    },
    team: {
      list: vi.fn().mockResolvedValue([]),
      listChanged: { on: vi.fn(() => () => {}) },
    },
  },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  ecosystem: {
    getOverview: vi.fn().mockResolvedValue({ success: true, data: { stepsToday: 7200, socialChannelsCount: 2 } }),
    buildMorningBriefing: vi.fn().mockResolvedValue({
      success: true,
      data: {
        snapshot: { verdictHeadline: 'Steady morning ahead', overnightSpendUsd: 0.42, nightlyBudgetUsd: 5 },
        waitingForYou: [],
      },
    }),
    getLifeHealthDashboard: vi.fn().mockImplementation(async () => ({
      success: true,
      data: {
        readiness: { score: 82 },
        dailySources: {
          dateKey: createStarterLifeCockpitState().dateKey,
          habitSource: 'bridge',
          habits: [
            { habitId: 'flow1', name: 'Walk', completedToday: true },
            { habitId: 'flow2', name: 'Stretch', completedToday: false },
          ],
          gymPlan: { savedAt: '2026-12-22', name: 'Leg day', exercises: ['Front squat'] },
          gymLogs: ['Lunges'],
        },

        todaySteps: { steps: 7200, goalSteps: 9000 },
        recentDays: [
          { dateKey: '2026-12-29', steps: 3000 },
          { dateKey: '2026-12-30', steps: 7200 },
        ],
      },
    })),
    listOrgTasks: vi.fn().mockResolvedValue({
      success: true,
      data: [
        { title: 'Current plan', status: 'planned' },
        { title: 'Past work', status: 'completed' },
      ],
    }),
    listMountainHabits: vi.fn().mockResolvedValue({
      success: true,
      data: [
        { habitId: 'h1', name: 'Walk', completedToday: true },
        { habitId: 'h2', name: 'Stretch', completedToday: false },
      ],
    }),
    getSocialGrowthSummary: vi.fn().mockResolvedValue({
      success: true,
      data: {
        channels: [
          {
            channel: { id: 'yt1', displayName: 'Weekly Tech Brief', platform: 'youtube' },
            latestSnapshot: {
              views: 14500,
              subscribersTotal: 280,
              subscriberDelta: -2,
              comments: 24,
              unrepliedComments: 5,
            },
            dailyDelta: {
              baselineDateKey: '2026-12-27',
              viewsDelta: 423,
              subscribersDelta: -2,
              commentsDelta: 3,
              unrepliedCommentsDelta: -1,
            },
            scheduledCount: 2,
            publishedCount: 4,
          },
        ],
        totalViews: 14500,
        totalSubscribers: 280,
        totalVideosPosted: 4,
        totalComments: 24,
        totalUnrepliedComments: 5,
        dailyDelta: {
          baselineDateKey: '2026-12-27',
          viewsDelta: 423,
          subscribersDelta: -2,
          commentsDelta: 3,
          unrepliedCommentsDelta: -1,
        },
      },
    }),
    listSheetBindings: vi.fn().mockResolvedValue({ success: true, data: [] }),
    listCompanionDevices: vi.fn().mockResolvedValue({ success: true, data: [] }),
    listConnectorStates: vi.fn().mockResolvedValue({ success: true, data: [] }),
    listJobQueue: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getPauseAll: vi.fn().mockResolvedValue({ success: true, data: false }),
  },
}));

vi.mock('@renderer/pages/organization/components/OrgChatView', () => ({
  OrgChatView: ({ conversationId, variant }: { conversationId?: string; variant?: string }) => (
    <div data-testid='mock-docked-org-chat-view' data-conv={conversationId} data-variant={variant}>
      Docked Chat Body
    </div>
  ),
}));

vi.mock('@renderer/pages/organization/store/useOrgStore', () => ({
  getOrganizationBackendTeamIds: () => new Set<string>(),
  useOrgStore: () => ({
    hierarchy: {
      rootCeo: {
        id: 'root-ceo',
        ceoAgent: {
          id: 'ceo-1',
          name: 'Shiraj CEO',
          role: 'ceo',
          status: 'idle',
          assignedTeamIds: [],
          canonicalAgentId: 'ceo-1',
          lastActiveAt: null,
        },
      },
      departments: [
        {
          id: 'dept-life',
          name: 'Life Dept',
          status: 'idle',
          lastActiveAt: null,
          departmentCeoAgent: {
            id: 'head-life',
            name: 'Life Lead',
            role: 'department_head',
            status: 'idle',
            assignedTeamIds: [],
            canonicalAgentId: 'head-life',
            lastActiveAt: null,
          },
          teams: [],
        },
      ],
    },
    projects: [{ id: 'proj-gym', name: 'Gym Mentor', departmentId: 'dept-life', status: 'active' }],
    members: [],
    conversations: [{ id: 'conv-ceo-1', type: 'ceo_directive', targetNodeId: 'root-ceo', timestamp: 1, messages: [] }],
    organizationConversations: [
      { id: 'conv-ceo-1', type: 'ceo_directive', targetNodeId: 'root-ceo', timestamp: 1, messages: [] },
    ],
    nodeStatuses: {},
    workingConversationIds: [],
    setOrgViewMode: vi.fn(),
    setSelectedConversationId: vi.fn(),
    openChat: vi.fn(() => ({ ok: true, conversationId: 'conv-ceo-1' })),
  }),
}));

vi.mock('@renderer/pages/organization/store/useOrgTasksStore', () => ({
  useOrgTasksStore: () => ({
    goals: [{ id: 'g1', name: 'Run 10K', status: 'active', linkedProjectIds: [], milestones: [] }],
    allTasks: [],
    refreshGoals: vi.fn(),
    refreshAllTasks: vi.fn(),
  }),
}));

vi.mock('@renderer/pages/organization/home/useOrgHomeStore', () => ({
  useOrgHomeStore: () => ({
    pins: [],
    events: [],
    dateRange: '30d',
    connectionsByProject: {},
    setDateRange: vi.fn(),
    pinItem: vi.fn(),
    unpinItem: vi.fn(),
    reorderPins: vi.fn(),
    isPinned: vi.fn(() => false),
    recordSourceEvents: vi.fn(() => 0),
    setProjectConnection: vi.fn(),
  }),
}));

vi.mock('@/renderer/components/onboarding', () => ({
  useOnboardingChat: () => ({
    showHero: false,
    showResumeBanner: false,
    drawerOpen: false,
    progress: { percent: 100 },
    currentStep: { id: 'done' },
    openDrawer: vi.fn(),
    closeDrawer: vi.fn(),
  }),
  OnboardingChatPanel: () => null,
  OnboardingResumeBanner: () => null,
}));

vi.mock('@renderer/pages/organization/ecosystem/dashboards/LifeHealthDashboard', () => ({
  LifeHealthDashboard: () => <div data-testid='mock-health-widget'>Health Content</div>,
}));
vi.mock('@renderer/pages/organization/ecosystem/planner', () => ({
  Planner2027View: () => <div data-testid='mock-planner-widget'>Planner Content</div>,
}));
vi.mock('@renderer/pages/organization/commandCenter/OrgGoalsView', () => ({
  OrgGoalsView: () => <div data-testid='mock-goals-widget'>Goals Content</div>,
}));
vi.mock('@renderer/pages/organization/ecosystem/dashboards/SocialGrowthDashboard', () => ({
  SocialGrowthDashboard: () => <div data-testid='mock-social-widget'>Social Content</div>,
}));
vi.mock('@renderer/pages/organization/ecosystem/briefing', () => ({
  MorningBriefingView: () => <div data-testid='mock-briefing-widget'>Briefing Content</div>,
}));
vi.mock('@renderer/pages/organization/ecosystem/dashboards/AppDevDashboard', () => ({
  AppDevDashboard: () => <div data-testid='mock-apps-widget'>Apps Content</div>,
}));
vi.mock('@renderer/pages/organization/ecosystem/dashboards/FreelanceCrmDashboard', () => ({
  FreelanceCrmDashboard: () => <div data-testid='mock-freelance-widget'>Freelance Content</div>,
}));
vi.mock('@renderer/pages/organization/ecosystem/connectors', () => ({
  ConnectorsHubView: () => <div data-testid='mock-connectors-widget'>Connectors Content</div>,
}));
vi.mock('@renderer/pages/organization/OrgHealthDashboard', () => ({
  OrgHealthDashboard: () => <div data-testid='mock-ops-widget'>Ops Health Content</div>,
}));

describe('LifeEcosystemView unified cockpit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetLifeCockpitStoreForTest();
    resetLifeLayoutStoreForTest();
    resetDockedOrgChatStoreForTest({ collapsed: false, side: 'right' });
    resetOrgCardContextForTest();
  });

  it('prioritizes flagged tasks, keeps one summary and does not offer sample workouts', () => {
    render(
      <MemoryRouter initialEntries={['/organization']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );
    expect(screen.getAllByTestId('life-daily-summary-view')).toHaveLength(1);
    expect(screen.getByTestId('cockpit-rail-today').getAttribute('aria-current')).toBe('page');
    expect(screen.getByTestId('cockpit-water-amount').textContent).toBe('0');
    expect(screen.queryByTestId('workout-template')).toBeNull();
    fireEvent.change(screen.getByTestId('supplement-name'), { target: { value: 'Test item' } });
    fireEvent.click(screen.getByTestId('supplement-add'));
    expect(screen.getByText('Test item')).toBeTruthy();
    fireEvent.click(screen.getByTestId('task-priority'));
    for (const value of ['Priority item', 'Normal item']) {
      fireEvent.change(screen.getByTestId('cockpit-timeline-add-input'), { target: { value } });
      fireEvent.click(screen.getByTestId('cockpit-timeline-add-btn'));
    }
    const timeline = within(screen.getByTestId('cockpit-timeline'));
    expect(timeline.getAllByRole('checkbox')[0]).toBe(timeline.getByRole('checkbox', { name: 'Priority item' }));
    fireEvent.click(screen.getByTestId('cockpit-rail-org'));
    fireEvent.click(screen.getByTestId('cockpit-rail-today'));
    expect(screen.getAllByTestId('life-daily-summary-view')).toHaveLength(1);
  });

  it('defaults to the futuristic Today Life OS cockpit and switches cleanly to Org grid', () => {
    render(
      <MemoryRouter initialEntries={['/organization']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    expect(screen.getByTestId('cockpit-rail')).toBeTruthy();
    expect(screen.getByTestId('cockpit-today-bento')).toBeTruthy();
    expect(screen.getByTestId('docked-org-chat-panel')).toBeTruthy();

    fireEvent.click(screen.getByTestId('cockpit-rail-org'));
    expect(screen.getByTestId('life-widget-grid')).toBeTruthy();
  });

  it('renders summary strip, all default widgets, Daily Inbox Digest placeholder, and docked chat panel in one screen', async () => {
    render(
      <MemoryRouter initialEntries={['/organization?rail=org']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    expect(screen.getByTestId('org-life-view')).toBeTruthy();
    expect(screen.queryByTestId('life-summary-strip')).toBeNull();
    expect(screen.getByTestId('life-widget-health_readiness')).toBeTruthy();
    expect(screen.getByTestId('life-widget-planner_today')).toBeTruthy();
    expect(screen.getByTestId('life-widget-goals_milestones')).toBeTruthy();
    expect(screen.getByTestId('life-widget-youtube_social')).toBeTruthy();
    expect(screen.getByTestId('life-widget-departments_projects')).toBeTruthy();
    expect(screen.getByTestId('life-widget-scheduled_tasks')).toBeTruthy();
    expect(screen.getByTestId('life-daily-inbox-digest-placeholder')).toBeTruthy();
    expect(screen.getByTestId('docked-org-chat-panel')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByTestId('mock-docked-org-chat-view').getAttribute('data-variant')).toBe('docked');
    });
  });

  it('supports layout mutations, hiding a widget, and 1-click Undo', () => {
    render(
      <MemoryRouter initialEntries={['/organization']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_visibility', widgetId: 'youtube_social', visible: false }, 'agent');
    });
    expect(screen.queryByTestId('life-widget-youtube_social')).toBeNull();

    fireEvent.click(screen.getByTestId('life-undo-layout-btn'));
    expect(screen.getByTestId('life-widget-youtube_social')).toBeTruthy();
  });

  it('opens in-place LifeDrilldownDrawer when clicking a department without leaving Life', () => {
    render(
      <MemoryRouter initialEntries={['/organization?rail=org']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByTestId('org-home-dept-card-dept-life'));
    expect(screen.getByTestId('life-drilldown-header')).toBeTruthy();
    expect(screen.getByTestId('life-drilldown-header').textContent).toContain('Life Dept');
    expect(screen.getByTestId('docked-org-chat-panel')).toBeTruthy();
  });

  it('strictly filters both KPI summary cards and widgets for every focus tab', () => {
    render(
      <MemoryRouter initialEntries={['/organization']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    // Enable summary strip explicitly to verify focus-filter synchronization when toggled on
    act(() => {
      dispatchLifeLayoutCommand({ op: 'toggle_summary_strip', visible: true }, 'user');
      dispatchLifeLayoutCommand({ op: 'set_focus_filter', focusFilter: 'org' }, 'user');
    });
    expect(screen.getByTestId('life-summary-pill-departments_projects')).toBeTruthy();
    expect(screen.getByTestId('life-summary-pill-scheduled_tasks')).toBeTruthy();
    expect(screen.getByTestId('life-summary-pill-org_ops_health')).toBeTruthy();
    expect(screen.queryByTestId('life-summary-pill-health_readiness')).toBeNull();
    expect(screen.queryByTestId('life-summary-pill-planner_today')).toBeNull();
    expect(screen.queryByTestId('life-summary-pill-goals_milestones')).toBeNull();
    expect(screen.queryByTestId('life-summary-pill-youtube_social')).toBeNull();

    expect(screen.getByTestId('life-widget-departments_projects')).toBeTruthy();
    expect(screen.getByTestId('life-widget-scheduled_tasks')).toBeTruthy();
    expect(screen.getByTestId('life-widget-apps_freelance')).toBeTruthy();
    expect(screen.getByTestId('life-widget-org_ops_health')).toBeTruthy();
    expect(screen.queryByTestId('life-widget-briefing_approvals')).toBeNull();
    expect(screen.queryByTestId('life-widget-health_readiness')).toBeNull();
    expect(screen.queryByTestId('life-widget-youtube_social')).toBeNull();

    // 2. YouTube & Social -> only social KPI pill + social widgets
    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_focus_filter', focusFilter: 'social' }, 'user');
    });
    expect(screen.getByTestId('life-summary-pill-youtube_social')).toBeTruthy();
    expect(screen.queryByTestId('life-summary-pill-departments_projects')).toBeNull();
    expect(screen.queryByTestId('life-summary-pill-health_readiness')).toBeNull();
    expect(screen.getByTestId('life-widget-youtube_social')).toBeTruthy();
    expect(screen.getByTestId('life-widget-daily_inbox_digest')).toBeTruthy();
    expect(screen.queryByTestId('life-widget-departments_projects')).toBeNull();

    // 3. Health & Habits -> only health KPI pill + health widgets
    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_focus_filter', focusFilter: 'health' }, 'user');
    });
    expect(screen.getByTestId('life-summary-pill-health_readiness')).toBeTruthy();
    expect(screen.queryByTestId('life-summary-pill-goals_milestones')).toBeNull();
    expect(screen.getByTestId('life-widget-health_readiness')).toBeTruthy();
    expect(screen.getByTestId('life-widget-connectors_sync')).toBeTruthy();
    expect(screen.queryByTestId('life-widget-planner_today')).toBeNull();

    // 4. Plans & Goals -> only plans/goals KPI pills + planner/goals/briefing widgets
    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_focus_filter', focusFilter: 'plans' }, 'user');
    });
    expect(screen.getByTestId('life-summary-pill-planner_today')).toBeTruthy();
    expect(screen.getByTestId('life-summary-pill-goals_milestones')).toBeTruthy();
    expect(screen.queryByTestId('life-summary-pill-youtube_social')).toBeNull();
    expect(screen.getByTestId('life-widget-planner_today')).toBeTruthy();
    expect(screen.getByTestId('life-widget-goals_milestones')).toBeTruthy();
    expect(screen.getByTestId('life-widget-briefing_approvals')).toBeTruthy();
    expect(screen.queryByTestId('life-widget-departments_projects')).toBeNull();
  });

  it('uses current source values for the focused metric cards and hides details with their widget', async () => {
    render(
      <MemoryRouter initialEntries={['/organization?rail=org']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );
    act(() => {
      dispatchLifeLayoutCommand({ op: 'toggle_summary_strip', visible: true }, 'user');
      dispatchLifeLayoutCommand({ op: 'set_focus_filter', focusFilter: 'social' }, 'user');
    });
    await waitFor(() => expect(screen.getByTestId('life-summary-pill-subscribers').textContent).toContain('280'));
    expect(screen.getByTestId('life-summary-pill-comments').textContent).toContain('24');
    act(() => dispatchLifeLayoutCommand({ op: 'set_visibility', widgetId: 'youtube_social', visible: false }, 'user'));
    expect(screen.queryByTestId('life-summary-strip')).toBeNull();
  });

  it('keeps today’s steps separate from the timeframe total and shows completed habits', async () => {
    render(
      <MemoryRouter initialEntries={['/organization?rail=org']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );
    act(() => {
      dispatchLifeLayoutCommand({ op: 'toggle_summary_strip', visible: true }, 'user');
      dispatchLifeLayoutCommand({ op: 'set_focus_filter', focusFilter: 'health' }, 'user');
    });
    await waitFor(() => expect(screen.getByTestId('life-summary-pill-steps').textContent).toContain('7,200'));
    expect(screen.getByTestId('life-summary-pill-habits').textContent).toContain('1/2');
    expect(screen.getByTestId('life-summary-pill-health_readiness').textContent).toContain('10,200');
  });

  it('shows an unavailable social total separately from a measured zero', async () => {
    const { ecosystem } = await import('@/common/adapter/ipcBridge');
    vi.mocked(ecosystem.getSocialGrowthSummary).mockResolvedValueOnce({
      success: true,
      data: { channels: [], totalComments: 0 },
    });
    render(
      <MemoryRouter initialEntries={['/organization?rail=org']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );
    act(() => {
      dispatchLifeLayoutCommand({ op: 'toggle_summary_strip', visible: true }, 'user');
      dispatchLifeLayoutCommand({ op: 'set_focus_filter', focusFilter: 'social' }, 'user');
    });
    await waitFor(() => expect(screen.getByTestId('life-summary-pill-comments').textContent).toContain('0'));
    expect(screen.getByTestId('life-summary-pill-subscribers').textContent).toContain('—');
  });

  it('auto-expands solo active health widget to full 12-column canvas and exposes interactive resize handles', () => {
    render(
      <MemoryRouter initialEntries={['/organization']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    // Even if health_readiness was explicitly set to half width, focusing Health with connectors collapsed auto-fits it to full width
    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_span', widgetId: 'health_readiness', span: 'half' }, 'user');
      dispatchLifeLayoutCommand({ op: 'set_focus_filter', focusFilter: 'health' }, 'user');
    });

    const healthWidget = screen.getByTestId('life-widget-health_readiness');
    expect(healthWidget.getAttribute('data-widget-span')).toBe('full');
    expect(healthWidget.getAttribute('data-widget-col-span')).toBe('12');
    expect(screen.getByTestId('life-widget-resize-width-health_readiness')).toBeTruthy();
    expect(screen.getByTestId('life-widget-resize-height-health_readiness')).toBeTruthy();
    expect(screen.getByTestId('life-widget-resize-corner-health_readiness')).toBeTruthy();
  });

  it('shows synced daily sources and excludes historical planner items', async () => {
    render(
      <MemoryRouter initialEntries={['/organization?tab=summary']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByTestId('daily-flow').textContent).toContain('Current plan'));
    expect(screen.getByTestId('daily-flow').textContent).not.toContain('Past work');
    expect(screen.getByTestId('daily-flow').textContent).toContain('Walk');
    expect(screen.getByTestId('cockpit-workout-card').textContent).toContain('Front squat');
    expect(screen.getByTestId('cockpit-workout-card').textContent).toContain('Lunges');
    expect(screen.getByTestId('daily-youtube').textContent).toContain('Weekly Tech Brief');
    expect(screen.getByTestId('daily-automations')).toBeTruthy();
  });

  it('counts linked automations once and separates success from errors, paused and future schedules', () => {
    const now = new Date(2026, 11, 30, 10).getTime();
    const job = (id: string, status: string, ts: number, enabled = true) =>
      ({
        id,
        name: id,
        enabled,
        state: { last_status: status, last_run_at_ms: ts, next_run_at_ms: now + 60000 },
      }) as ICronJob;
    const summary = dailyAutomation(
      {
        appCronJobs: [job('a', 'ok', now), job('b', 'error', now, false), job('c', 'ok', now - 86400000, false)],
        orgCronJobs: [
          {
            id: 'org',
            name: 'a',
            backendJobId: 'a',
            departmentId: 'd',
            enabled: true,
            cronExpression: '* * * * *',
            taskDirective: '',
          },
        ],
        queueJobs: [],
        orgTasks: [],
        departments: [],
        projects: [],
        conversations: [],
        now,
      },
      '2026-12-30'
    );
    expect(summary.configured).toHaveLength(3);
    expect(summary.done).toEqual(['a']);
    expect(summary.pending).toEqual(['a']);
    expect(summary.failed).toEqual(['b']);
  });

  it('opens Daily Summary with unfinished habits and lists only those still due', async () => {
    render(
      <MemoryRouter initialEntries={['/organization?tab=summary']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByTestId('daily-summary-health').textContent).toContain('Stretch'));
    expect(screen.getByTestId('daily-summary-health').textContent).not.toContain('Walk');
  });

  it('shares task edits between Daily Summary and the Today rail and shows prior-day achievements', async () => {
    resetLifeCockpitStoreForTest({
      ...createStarterLifeCockpitState(),
      tasks: [],
      yesterdayAchievements: [{ id: 'finished', title: 'Finished yesterday' }],
    });
    render(
      <MemoryRouter initialEntries={['/organization?tab=summary']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    const summary = await screen.findByTestId('life-daily-summary-view');
    const dashboard = within(summary).getByTestId('cockpit-today-bento');
    for (const card of ['hero-ring', 'workout-card', 'supplements-card', 'reading-card', 'water-card']) {
      expect(within(dashboard).getByTestId(`cockpit-${card}`)).toBeTruthy();
    }
    const timeline = within(dashboard).getByTestId('cockpit-timeline');
    expect(timeline.nextElementSibling?.textContent).toContain('Finished yesterday');
    fireEvent.change(screen.getByTestId('cockpit-timeline-add-input'), { target: { value: 'Review today' } });
    fireEvent.click(screen.getByTestId('cockpit-timeline-add-btn'));

    fireEvent.click(screen.getByTestId('cockpit-rail-today'));
    fireEvent.click(screen.getByTestId('achievements-toggle'));
    expect(screen.getByTestId('achievements-toggle').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByTestId('daily-reports-toggle'));
    expect(screen.getByTestId('daily-reports-toggle').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByTestId('daily-reports-toggle'));
    fireEvent.click(screen.getByTestId('cockpit-water-add-18'));
    const task = screen.getByRole('checkbox', { name: 'Review today' });
    expect((task as HTMLInputElement).checked).toBe(false);
    fireEvent.click(task);
    fireEvent.click(screen.getByTestId('cockpit-water-undo'));
    expect(screen.getByTestId('cockpit-water-amount').textContent).toBe('0');

    fireEvent.click(screen.getByTestId('cockpit-rail-org'));
    expect(screen.getByTestId('life-widget-grid')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cockpit-rail-today'));
    expect(screen.getByTestId('life-daily-summary-view')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Review today' })).toBeNull();
    fireEvent.click(screen.getByTestId('completed-toggle'));
    expect((screen.getByRole('checkbox', { name: 'Review today' }) as HTMLInputElement).checked).toBe(true);
  });

  it('renders a single-page Daily Summary tab showing Health, YouTube/Social (views & unreplied comments), Plans, Inbox, Org, and Ops summaries', async () => {
    render(
      <MemoryRouter initialEntries={['/organization']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_focus_filter', focusFilter: 'summary' }, 'user');
    });

    expect(screen.getByTestId('life-daily-summary-view')).toBeTruthy();
    expect(screen.queryByTestId('life-widget-grid')).toBeNull();
    expect(screen.queryByTestId('life-summary-strip')).toBeNull();

    // All single-page summary cards are rendered
    const healthCard = screen.getByTestId('daily-summary-health');
    const socialCard = screen.getByTestId('daily-summary-social');
    await waitFor(() => {
      expect(healthCard.textContent).toContain('82/100');
      expect(healthCard.textContent).toContain('7,200');
      expect(socialCard.textContent).toContain('14,500');
      expect(socialCard.textContent).toContain('Weekly Tech Brief');
      expect(socialCard.textContent).toContain('5 unreplied');
      expect(screen.getByTestId('daily-social-views-delta').textContent).toBe('+423');
      expect(screen.getByTestId('daily-social-subs-delta').textContent).toBe('-2');
      expect(screen.getByTestId('daily-social-comments-delta').textContent).toBe('+3');
      expect(screen.getByTestId('daily-social-unreplied-delta').textContent).toBe('-1');
    });

    expect(screen.getByTestId('daily-summary-plans').textContent).toContain('Run 10K');
    expect(screen.getByTestId('daily-summary-inbox')).toBeTruthy();
    expect(screen.getByTestId('daily-summary-org').textContent).toContain('Gym Mentor');
    expect(screen.getByTestId('daily-summary-ops')).toBeTruthy();

    // Clicking a pulse stat jumps directly into that full tab
    fireEvent.click(screen.getByTestId('daily-pulse-views'));
    expect(screen.queryByTestId('life-daily-summary-view')).toBeNull();
    expect(screen.getByTestId('life-widget-youtube_social')).toBeTruthy();
  });
});
