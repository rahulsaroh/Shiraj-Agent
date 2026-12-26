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
      data: [{ habit: { id: 'h1', name: 'Walk' }, completedToday: true }],
    }),
    getSocialGrowthSummary: vi.fn().mockResolvedValue({
      success: true,
      data: { channels: [{ channel: { id: 'yt1' } }], totalViews: 14500 },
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
    expect(screen.getByTestId('life-summary-strip')).toBeTruthy();
    expect(screen.getByTestId('life-widget-health_readiness')).toBeTruthy();
    expect(screen.getByTestId('life-widget-planner_today')).toBeTruthy();
    expect(screen.getByTestId('life-widget-goals_milestones')).toBeTruthy();
    expect(screen.getByTestId('life-widget-youtube_social')).toBeTruthy();
    expect(screen.getByTestId('life-widget-departments_projects')).toBeTruthy();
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
});
