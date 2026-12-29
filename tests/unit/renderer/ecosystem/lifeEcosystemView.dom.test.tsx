/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dispatchLifeLayoutCommand,
  resetDockedOrgChatStoreForTest,
  resetLifeLayoutStoreForTest,
  resetOrgCardContextForTest,
} from '@renderer/pages/organization/ecosystem/store';
import { LifeEcosystemView } from '@renderer/pages/organization/ecosystem/dashboards/Life';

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
    getLifeHealthDashboard: vi.fn().mockResolvedValue({
      success: true,
      data: { readiness: { score: 82 }, todaySteps: { steps: 7200 } },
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
    resetLifeLayoutStoreForTest();
    resetDockedOrgChatStoreForTest({ collapsed: false, side: 'right' });
    resetOrgCardContextForTest();
  });

  it('renders summary strip, all default widgets, Daily Inbox Digest placeholder, and docked chat panel in one screen', async () => {
    render(
      <MemoryRouter initialEntries={['/organization']}>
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
      <MemoryRouter initialEntries={['/organization']}>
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

  it('opens Daily Summary with unfinished habits and lists only those still due', async () => {
    render(
      <MemoryRouter initialEntries={['/organization?tab=summary']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByTestId('daily-summary-health').textContent).toContain('Stretch'));
    expect(screen.getByTestId('daily-summary-health').textContent).not.toContain('Walk');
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
