/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrgDepartmentNode, OrgProject } from '@/types/organization';
import type { FreelanceMessageItem, SocialChannelSnapshot } from '@renderer/pages/organization/dashboards/types';
import type { OrgHomePin, OrgHomeSourceEvent } from '@renderer/pages/organization/home/types';

const orgHomeCssPath = resolve(
  __dirname,
  '../../../../packages/desktop/src/renderer/pages/organization/home/OrgHome.module.css'
);
const ecosystemCssPath = resolve(
  __dirname,
  '../../../../packages/desktop/src/renderer/pages/organization/ecosystem/EcosystemHub.module.css'
);

const getExactRuleBody = (css: string, selector: string): string => {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = withoutComments.match(/[^{}]+\{[^}]+\}/g) ?? [];
  const rule = rules.find((candidate) =>
    candidate
      .slice(0, candidate.indexOf('{'))
      .split(',')
      .some((part) => part.trim() === selector)
  );
  return rule?.slice(rule.indexOf('{') + 1, -1) ?? '';
};

const { mockDepartments, mockProjects, mockPins, mockEvents, mockSocialSnapshots, mockFreelanceMessages } = vi.hoisted(
  () => ({
    mockDepartments: [
      {
        id: 'dept-yt',
        name: 'YouTube',
        description: 'Video channels',
        status: 'idle',
        teams: [],
      },
      {
        id: 'dept-app',
        name: 'App Development',
        description: 'Flutter and desktop builds',
        status: 'idle',
        teams: [],
      },
    ] as unknown as OrgDepartmentNode[],
    mockProjects: [
      {
        id: 'proj-1',
        name: 'Gym Mentor',
        departmentId: 'dept-app',
        description: 'Workout tracker',
        status: 'idle',
        teamIds: [],
        memberIds: [],
        createdAt: 0,
        updatedAt: 0,
      },
    ] as OrgProject[],
    mockPins: [
      {
        id: 'project:proj-1',
        kind: 'project',
        departmentId: 'dept-app',
        projectId: 'proj-1',
        title: 'Gym Mentor',
      },
    ] as OrgHomePin[],
    mockEvents: [
      {
        dedupeKey: 'evt-1',
        departmentId: 'dept-app',
        projectId: 'proj-1',
        sourceId: 'src-1',
        kind: 'sync',
        title: 'Workout log synced',
        summary: '3 new sessions imported',
        timestamp: 1_700_000_000_000,
      },
    ] as OrgHomeSourceEvent[],
    mockSocialSnapshots: [
      {
        accountId: 'acc-1',
        channelId: 'ch-1',
        channelName: 'Shiraj Tech',
        platform: 'youtube',
        windowDays: 30,
        views: 42_000,
        watchHours: 1_850,
        subscriberDelta: 620,
        capturedAt: 1_700_000_000_000,
      },
    ] as unknown as SocialChannelSnapshot[],
    mockFreelanceMessages: [
      {
        id: 'msg-1',
        threadId: 'thread-1',
        platform: 'upwork',
        kind: 'inquiry',
        subject: 'React + Electron dashboard build',
        senderName: 'Alex Rivera',
        accountLabel: 'Primary Upwork',
        snippet: 'Looking to ship a responsive desktop workspace.',
        timestamp: 1_700_000_000_000,
        read: false,
        dismissed: false,
      },
    ] as FreelanceMessageItem[],
  })
);

let mockRoute:
  | { level: 'home'; tab: 'departments' | 'active' }
  | { level: 'department'; departmentId: string }
  | { level: 'project'; departmentId: string; projectId: string } = { level: 'home', tab: 'departments' };

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

vi.mock('@/common/costs', () => ({
  formatCost: (amount: number) => `$${amount.toFixed(2)}`,
  getLedgerEntries: () => [],
  useCostLedger: () => ({ runs: [] }),
}));

vi.mock('@renderer/pages/team/hooks/useTeamList', () => ({
  useTeamList: () => ({ teams: [] }),
}));

vi.mock('@renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => ({
    hierarchy: { departments: mockDepartments },
    projects: mockProjects,
    conversations: [],
    nodeStatuses: {},
    setOrgViewMode: vi.fn(),
    setSelectedConversationId: vi.fn(),
    openChat: vi.fn().mockReturnValue({ ok: true }),
  }),
}));

vi.mock('@renderer/pages/organization/home/useOrgHomeStore', () => ({
  useOrgHomeStore: () => ({
    route: mockRoute,
    pins: mockPins,
    events: mockEvents,
    dateRange: '30d',
    connectionsByProject: {},
    setActiveTab: (tab: 'departments' | 'active') => {
      mockRoute = { level: 'home', tab };
    },
    openDepartment: (departmentId: string) => {
      mockRoute = { level: 'department', departmentId };
    },
    openProject: (departmentId: string, projectId: string) => {
      mockRoute = { level: 'project', departmentId, projectId };
    },
    setDateRange: vi.fn(),
    pinItem: vi.fn(),
    unpinItem: vi.fn(),
    reorderPins: vi.fn(),
    isPinned: () => false,
    recordSourceEvents: () => 0,
    setProjectConnection: vi.fn(),
  }),
}));

vi.mock('@renderer/pages/organization/dashboards/useDashboardsStore', () => ({
  useDashboardsStore: () => ({
    socialSnapshots: mockSocialSnapshots,
    freelanceMessages: mockFreelanceMessages,
    gymSheetLink: { spreadsheetId: '', accountLabel: '', lastSyncedAt: null },
    importedGymRows: [],
    habits: [],
    openModesByProject: {},
    syncMerged: [],
    syncConflicts: [],
    draftSharedLayouts: {},
    editHistory: [],
    embeddedTab: null,
    markMessageRead: vi.fn(),
    dismissMessage: vi.fn(),
    reprocessFreelanceFixture: () => 0,
    setGymSheetLink: vi.fn(),
    setImportedGymRows: vi.fn(),
    addHabit: vi.fn(),
    toggleHabitCheckIn: vi.fn(),
    setProjectOpenMode: vi.fn(),
    resolveSyncConflict: vi.fn(),
    getPersonalLayout: () => ({
      panelOrder: ['workouts', 'cost', 'chats'],
      hiddenPanels: [],
      chartRange: null,
      chatFilter: '',
    }),
    editPersonalDashboard: vi.fn(),
    undoPersonalDashboard: vi.fn(),
    stageSharedDraft: vi.fn(),
    publishSharedDraft: vi.fn(),
    openEmbeddedTab: vi.fn(),
    closeEmbeddedTab: vi.fn(),
  }),
}));

vi.mock('@renderer/pages/organization/ecosystem', () => ({
  EcosystemCommandHub: () => (
    <div className='flex flex-col gap-4 w-full min-w-0' data-testid='ecosystem-command-hub'>
      2027 OS Hub
    </div>
  ),
  resolveEcosystemTabFromLocation: () => null,
}));

import { OrgHomeView } from '@renderer/pages/organization/home/OrgHomeView';
import orgHomeStyles from '@renderer/pages/organization/home/OrgHome.module.css';

describe('Organization home full-width & responsive layout', () => {
  beforeEach(() => {
    mockRoute = { level: 'home', tab: 'departments' };
  });

  it('removes the fixed max-width centered container and uses fluid CSS grids in OrgHome.module.css', () => {
    const css = readFileSync(orgHomeCssPath, 'utf8');
    const shellRule = getExactRuleBody(css, '.shell');
    const containerRule = getExactRuleBody(css, '.container');
    const headerRule = getExactRuleBody(css, '.header');
    const headerNavRule = getExactRuleBody(css, '.headerNav');
    const scrollBodyRule = getExactRuleBody(css, '.scrollBody');
    const cardGridRule = getExactRuleBody(css, '.cardGrid');
    const panelGridRule = getExactRuleBody(css, '.panelGrid');
    const threadGridRule = getExactRuleBody(css, '.threadGrid');
    const statRowRule = getExactRuleBody(css, '.statRow');
    const statBoxRule = getExactRuleBody(css, '.statBox');
    const trendChartRule = getExactRuleBody(css, '.trendChart');

    expect(shellRule).toContain('container-type: inline-size');
    expect(containerRule).toContain('width: 100%');
    expect(containerRule).not.toContain('max-width');
    expect(containerRule).not.toContain('margin: 0 auto');

    expect(headerRule).toContain('width: 100%');
    expect(headerRule).not.toContain('max-width');
    expect(headerNavRule).toContain('flex-wrap: wrap');
    expect(scrollBodyRule).toContain('width: 100%');

    expect(cardGridRule).toContain('repeat(auto-fill, minmax(min(260px, 100%), 1fr))');
    expect(cardGridRule).toContain('width: 100%');
    expect(cardGridRule).toContain('align-items: stretch');

    expect(panelGridRule).toContain('repeat(auto-fit, minmax(min(320px, 100%), 1fr))');
    expect(threadGridRule).toContain('repeat(auto-fill, minmax(min(340px, 100%), 1fr))');
    expect(statRowRule).toContain('repeat(auto-fit, minmax(min(160px, 100%), 1fr))');
    expect(statBoxRule).toContain('min-width: 0');
    expect(trendChartRule).toContain('overflow-x: auto');

    // Uses container query instead of viewport-only media query so side panels reflow cleanly
    expect(css).toContain('@container (max-width: 680px)');
    expect(css).not.toContain('@media');

    // No hardcoded hex colors in OrgHome.module.css
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('defines container-responsive fluid grids without hardcoded colors in EcosystemHub.module.css', () => {
    const css = readFileSync(ecosystemCssPath, 'utf8');
    const viewRootRule = getExactRuleBody(css, '.viewRoot');
    const fluidCardRule = getExactRuleBody(css, '.fluidCardGrid');
    const fluidFitRule = getExactRuleBody(css, '.fluidFitGrid');
    const fluidTwoColRule = getExactRuleBody(css, '.fluidTwoColGrid');
    const fluidWeekRule = getExactRuleBody(css, '.fluidWeekGrid');
    const fluidMiniStatsRule = getExactRuleBody(css, '.fluidMiniStatsGrid');

    expect(viewRootRule).toContain('container-type: inline-size');
    expect(fluidCardRule).toContain('repeat(auto-fill, minmax(min(260px, 100%), 1fr))');
    expect(fluidCardRule).toContain('width: 100%');
    expect(fluidFitRule).toContain('repeat(auto-fit, minmax(min(260px, 100%), 1fr))');
    expect(fluidTwoColRule).toContain('repeat(auto-fit, minmax(min(400px, 100%), 1fr))');
    expect(fluidWeekRule).toContain('repeat(auto-fit, minmax(min(150px, 100%), 1fr))');
    expect(fluidMiniStatsRule).toContain('repeat(auto-fit, minmax(min(68px, 100%), 1fr))');
    expect(css).toContain('@container (min-width: 900px)');
    expect(css).toContain('@container (min-width: 960px)');
    expect(css).not.toContain('@media');
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('avoids viewport-only grid breakpoints across 2027 OS dashboard and planner components', () => {
    const ecosystemDir = resolve(__dirname, '../../../../packages/desktop/src/renderer/pages/organization/ecosystem');
    const filesToCheck = [
      'index.tsx',
      'briefing/MorningBriefingView.tsx',
      'connectors/ConnectorsHubView.tsx',
      'connectors/TemplateExportPanel.tsx',
      'dashboards/AppDevDashboard.tsx',
      'dashboards/FreelanceCrmDashboard.tsx',
      'dashboards/LifeHealthDashboard.tsx',
      'dashboards/SocialGrowthDashboard.tsx',
      'planner/MountainHabitsPanel.tsx',
      'planner/TodayHorizonBoard.tsx',
      'planner/WeekMonthHorizonView.tsx',
      'planner/Year2027HorizonView.tsx',
    ];

    for (const relPath of filesToCheck) {
      const source = readFileSync(resolve(ecosystemDir, relPath), 'utf8');
      expect(source, `${relPath} should not use viewport grid-cols-* breakpoints`).not.toMatch(
        /\b(?:sm|md|lg|xl|2xl):grid-cols-/
      );
      expect(source, `${relPath} should not use centered max-w-* containers`).not.toMatch(
        /\bmax-w-\d+px\b.*\bmx-auto\b/
      );
    }
  });

  it('renders full-width container and fluid grids across 2027 OS, Departments, Active, Social, Inbox, and drill-downs', () => {
    const { rerender } = render(
      <MemoryRouter>
        <OrgHomeView />
      </MemoryRouter>
    );

    const header = screen.getByTestId('org-home-header');
    const container = screen.getByTestId('org-home-container');
    expect(header.className).toContain(orgHomeStyles.header);
    expect(container.className).toContain(orgHomeStyles.container);
    expect(container.className).not.toMatch(/max-w-/);

    // 1. Departments tab
    const deptGrid = screen.getByTestId('org-home-departments-grid');
    expect(deptGrid.className).toContain(orgHomeStyles.cardGrid);
    expect(screen.getByTestId('org-home-dept-card-dept-yt')).toBeTruthy();
    expect(screen.getByTestId('org-home-dept-card-dept-app')).toBeTruthy();

    // 2. 2027 OS tab
    fireEvent.click(screen.getByText('2027 OS'));
    expect(screen.getByTestId('ecosystem-command-hub')).toBeTruthy();

    // 3. Social tab
    fireEvent.click(screen.getByText('Social'));
    const socialGrid = screen.getByTestId('org-social-cards-grid');
    expect(socialGrid.className).toContain(orgHomeStyles.cardGrid);

    // 4. Inbox tab
    fireEvent.click(screen.getByText('Inbox'));
    const inboxGrid = screen.getByTestId('org-freelance-threads-grid');
    expect(inboxGrid.className).toContain(orgHomeStyles.threadGrid);

    // 5. Active tab
    fireEvent.click(screen.getByText('Active'));
    rerender(
      <MemoryRouter>
        <OrgHomeView />
      </MemoryRouter>
    );
    expect(screen.getByTestId('org-home-pins-grid').className).toContain(orgHomeStyles.cardGrid);
    expect(screen.getByTestId('org-home-events-list').className).toContain(orgHomeStyles.threadGrid);

    // 6. Department overview drill-down
    mockRoute = { level: 'department', departmentId: 'dept-app' };
    rerender(
      <MemoryRouter>
        <OrgHomeView />
      </MemoryRouter>
    );
    const deptOverview = screen.getByTestId('org-department-overview');
    expect(deptOverview.className).toContain('w-full');
    expect(deptOverview.className).toContain('min-w-0');
    expect(deptOverview.className).not.toMatch(/max-w-/);

    // 7. Project dashboard drill-down
    mockRoute = { level: 'project', departmentId: 'dept-app', projectId: 'proj-1' };
    rerender(
      <MemoryRouter>
        <OrgHomeView />
      </MemoryRouter>
    );
    const projDashboard = screen.getByTestId('org-project-dashboard');
    expect(projDashboard.className).toContain('w-full');
    expect(projDashboard.className).toContain('min-w-0');
    expect(projDashboard.className).not.toMatch(/max-w-/);
  });
});
