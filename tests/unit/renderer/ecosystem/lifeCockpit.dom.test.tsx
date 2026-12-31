/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createStarterLifeCockpitState,
  resetDockedOrgChatStoreForTest,
  resetLifeCockpitStoreForTest,
  resetLifeLayoutStoreForTest,
  resetOrgCardContextForTest,
} from '@renderer/pages/organization/ecosystem/store';
import { LifeEcosystemView } from '@renderer/pages/organization/ecosystem/dashboards/Life';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      _key: string,
      opts?: {
        defaultValue?: string;
        count?: number;
        done?: number;
        total?: number;
        taken?: number;
        days?: number;
        goal?: number;
        current?: number;
        page?: number;
        streak?: number;
      }
    ) => {
      let text = opts?.defaultValue ?? _key;
      if (opts?.count !== undefined) text = text.replace('{{count}}', String(opts.count));
      if (opts?.done !== undefined) text = text.replace('{{done}}', String(opts.done));
      if (opts?.total !== undefined) text = text.replace('{{total}}', String(opts.total));
      if (opts?.taken !== undefined) text = text.replace('{{taken}}', String(opts.taken));
      if (opts?.days !== undefined) text = text.replace('{{days}}', String(opts.days));
      if (opts?.goal !== undefined) text = text.replace('{{goal}}', String(opts.goal));
      if (opts?.current !== undefined) text = text.replace('{{current}}', String(opts.current));
      if (opts?.page !== undefined) text = text.replace('{{page}}', String(opts.page));
      if (opts?.streak !== undefined) text = text.replace('{{streak}}', String(opts.streak));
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
    getOverview: vi.fn().mockResolvedValue({ success: true, data: { stepsToday: 7200, socialChannelsCount: 1 } }),
    buildMorningBriefing: vi.fn().mockResolvedValue({
      success: true,
      data: { snapshot: { verdictHeadline: 'Ready', overnightSpendUsd: 0, nightlyBudgetUsd: 5 }, waitingForYou: [] },
    }),
    getLifeHealthDashboard: vi.fn().mockResolvedValue({ success: true, data: {} }),
    listMountainHabits: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getSocialGrowthSummary: vi.fn().mockResolvedValue({ success: true, data: { channels: [], totalViews: 0 } }),
    listSheetBindings: vi.fn().mockResolvedValue({ success: true, data: [] }),
    listCompanionDevices: vi.fn().mockResolvedValue({ success: true, data: [] }),
    listConnectorStates: vi.fn().mockResolvedValue({ success: true, data: [] }),
    listJobQueue: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getPauseAll: vi.fn().mockResolvedValue({ success: true, data: false }),
  },
}));

vi.mock('@renderer/pages/organization/components/OrgChatView', () => ({
  OrgChatView: () => <div data-testid='mock-docked-org-chat-view'>Chat</div>,
}));

const MOCK_HIERARCHY = {
  rootCeo: {
    id: 'root-ceo',
    ceoAgent: {
      id: 'ceo-1',
      name: 'CEO',
      role: 'ceo',
      status: 'idle',
      assignedTeamIds: [],
      canonicalAgentId: 'ceo-1',
      lastActiveAt: null,
    },
  },
  departments: [],
};
const MOCK_CONVERSATIONS = [
  { id: 'conv-ceo-1', type: 'ceo_directive', targetNodeId: 'root-ceo', timestamp: 1, messages: [] },
];
const MOCK_EMPTY: never[] = [];
const MOCK_ORG_STORE = {
  hierarchy: MOCK_HIERARCHY,
  projects: MOCK_EMPTY,
  members: MOCK_EMPTY,
  conversations: MOCK_CONVERSATIONS,
  organizationConversations: MOCK_CONVERSATIONS,
  nodeStatuses: {},
  workingConversationIds: MOCK_EMPTY,
  setOrgViewMode: vi.fn(),
  setSelectedConversationId: vi.fn(),
  openChat: vi.fn(() => ({ ok: true, conversationId: 'conv-ceo-1' })),
};

vi.mock('@renderer/pages/organization/store/useOrgStore', () => ({
  getOrganizationBackendTeamIds: () => new Set<string>(),
  useOrgStore: () => MOCK_ORG_STORE,
}));

vi.mock('@renderer/pages/organization/store/useOrgTasksStore', () => ({
  useOrgTasksStore: () => ({
    goals: [],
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
  LifeHealthDashboard: () => <div data-testid='mock-health-dashboard'>Health Telemetry</div>,
}));
vi.mock('@renderer/pages/organization/ecosystem/planner', () => ({
  Planner2027View: () => <div data-testid='mock-planner-2027'>Planner 2027</div>,
}));
vi.mock('@renderer/pages/organization/commandCenter/OrgGoalsView', () => ({
  OrgGoalsView: () => <div data-testid='mock-org-goals'>Org Goals</div>,
}));
vi.mock('@renderer/pages/organization/ecosystem/dashboards/SocialGrowthDashboard', () => ({
  SocialGrowthDashboard: () => <div>Social</div>,
}));
vi.mock('@renderer/pages/organization/ecosystem/briefing', () => ({
  MorningBriefingView: () => <div>Briefing</div>,
}));
vi.mock('@renderer/pages/organization/ecosystem/dashboards/AppDevDashboard', () => ({
  AppDevDashboard: () => <div>Apps</div>,
}));
vi.mock('@renderer/pages/organization/ecosystem/dashboards/FreelanceCrmDashboard', () => ({
  FreelanceCrmDashboard: () => <div>Freelance</div>,
}));
vi.mock('@renderer/pages/organization/ecosystem/connectors', () => ({
  ConnectorsHubView: () => <div>Connectors</div>,
}));
vi.mock('@renderer/pages/organization/OrgHealthDashboard', () => ({
  OrgHealthDashboard: () => <div>Ops</div>,
}));

describe('Futuristic Life OS Cockpit (Phase 1 + Phase 2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetLifeCockpitStoreForTest({
      ...createStarterLifeCockpitState(),
      supplements: [{ id: 'sup-zinc', name: 'Zinc', timing: 'evening', doseLabel: '', takenToday: false }],
      books: [
        {
          id: 'book-1',
          title: 'Book',
          author: 'Test',
          currentPage: 10,
          totalPages: 300,
          status: 'reading',
          pagesReadToday: 0,
          quotes: [],
          updatedAt: Date.now(),
        },
      ],
      people: [{ id: 'person-mom', name: 'Mom', relation: 'family', cadenceDays: 3, contactedToday: false }],
    });
    resetLifeLayoutStoreForTest();
    resetDockedOrgChatStoreForTest({ collapsed: false, side: 'right' });
    resetOrgCardContextForTest();
  });

  it('renders Today bento grid with hero ring, timeline, workout, supplements, reading, and water', () => {
    render(
      <MemoryRouter initialEntries={['/organization']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    expect(screen.getByTestId('cockpit-rail')).toBeTruthy();
    expect(screen.getByTestId('cockpit-today-bento')).toBeTruthy();
    expect(screen.getByTestId('cockpit-hero-ring')).toBeTruthy();
    expect(screen.getByTestId('cockpit-timeline')).toBeTruthy();
    expect(screen.getByTestId('cockpit-timeline-now')).toBeTruthy();
    expect(screen.getByTestId('cockpit-workout-card')).toBeTruthy();
    expect(screen.getByTestId('cockpit-supplements-card')).toBeTruthy();
    expect(screen.getByTestId('cockpit-reading-card')).toBeTruthy();
    expect(screen.getByTestId('cockpit-water-card')).toBeTruthy();
  });

  it('live-parses multi-intent Smart Capture, applies atomically, and supports Undo', () => {
    render(
      <MemoryRouter initialEntries={['/organization']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    const input = screen.getByTestId('cockpit-capture-input');
    fireEvent.change(input, { target: { value: 'took zinc, read 20 pages, call Mom' } });

    const preview = screen.getByTestId('cockpit-capture-preview');
    expect(preview.textContent).toContain('Zinc');
    expect(preview.textContent).toContain('20');
    expect(preview.textContent).toContain('Mom');

    fireEvent.click(screen.getByTestId('cockpit-capture-submit'));
    expect(screen.getByTestId('cockpit-supplement-sup-zinc').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByTestId('cockpit-capture-undo'));
    expect(screen.getByTestId('cockpit-supplement-sup-zinc').getAttribute('aria-pressed')).toBe('false');
  });

  it('adds water with quick-add pill and undoes last water log', () => {
    render(
      <MemoryRouter initialEntries={['/organization']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    expect(screen.getByTestId('cockpit-water-amount').textContent).toBe('0');
    fireEvent.click(screen.getByTestId('cockpit-water-add-18'));
    expect(screen.getByTestId('cockpit-water-amount').textContent).toBe('18');

    fireEvent.click(screen.getByTestId('cockpit-water-undo'));
    expect(screen.getByTestId('cockpit-water-amount').textContent).toBe('0');
  });

  it('opens warm ivory Book Spread modal and saves a quote', () => {
    render(
      <MemoryRouter initialEntries={['/organization']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByTestId('cockpit-reading-open-spread'));
    expect(screen.getByTestId('cockpit-book-modal')).toBeTruthy();

    fireEvent.click(screen.getByText('Quotes & Notes'));
    const quoteInput = screen.getByTestId('cockpit-book-quote-input');
    fireEvent.change(quoteInput, { target: { value: 'Systems beat goals every time.' } });
    fireEvent.click(screen.getByTestId('cockpit-book-quote-save'));
    expect(screen.getByTestId('cockpit-book-modal').textContent).toContain('Systems beat goals every time.');
  });

  it('navigates across all Phase 2 rail views (Week, Body, Reading, Goals, People, Org)', () => {
    render(
      <MemoryRouter initialEntries={['/organization']}>
        <LifeEcosystemView />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByTestId('cockpit-rail-week'));
    expect(screen.getByTestId('cockpit-week-view')).toBeTruthy();

    fireEvent.click(screen.getByTestId('cockpit-rail-body'));
    expect(screen.getByTestId('cockpit-body-view')).toBeTruthy();
    expect(screen.getByTestId('mock-health-dashboard')).toBeTruthy();

    fireEvent.click(screen.getByTestId('cockpit-rail-reading'));
    expect(screen.getByTestId('cockpit-reading-view')).toBeTruthy();

    fireEvent.click(screen.getByTestId('cockpit-rail-goals'));
    expect(screen.getByTestId('cockpit-goals-view')).toBeTruthy();

    fireEvent.click(screen.getByTestId('cockpit-rail-people'));
    expect(screen.getByTestId('cockpit-people-view')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cockpit-person-person-mom-called'));
    expect(screen.getByTestId('cockpit-person-person-mom').textContent).toContain('Contacted today');

    fireEvent.click(screen.getByTestId('cockpit-rail-org'));
    expect(screen.getByTestId('life-widget-grid')).toBeTruthy();
  });
});
