/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockListCostLedgerEntries, mockListCostRuns, mockGetBudgets, mockGetRoiAnalytics, mockUseOrgStore } =
  vi.hoisted(() => ({
    mockListCostLedgerEntries: vi.fn(),
    mockListCostRuns: vi.fn(),
    mockGetBudgets: vi.fn(),
    mockGetRoiAnalytics: vi.fn(),
    mockUseOrgStore: vi.fn(),
  }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
    i18n: { language: 'en-US' },
  }),
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  ecosystem: {
    listCostLedgerEntries: (...args: unknown[]) => mockListCostLedgerEntries(...args),
    listCostRuns: (...args: unknown[]) => mockListCostRuns(...args),
    getBudgets: (...args: unknown[]) => mockGetBudgets(...args),
    getRoiAnalytics: (...args: unknown[]) => mockGetRoiAnalytics(...args),
  },
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      get: { invoke: vi.fn().mockResolvedValue(null) },
    },
  },
}));

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => mockUseOrgStore(),
}));

vi.mock('@/renderer/pages/organization/store/useOrgTelemetryStore', () => ({
  initTelemetryBridge: vi.fn(),
}));

vi.mock('@/renderer/pages/team/hooks/useTeamList', () => ({
  useTeamList: () => ({ teams: [] }),
}));

vi.mock('@/renderer/components/costs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/renderer/components/costs')>();
  return {
    ...actual,
    TokenOptimizationPanel: () => <div data-testid='token-opt-panel' />,
  };
});

vi.mock('@renderer/pages/organization/ecosystem/charts/ProfitCostWaterfall', () => ({
  ProfitCostWaterfall: () => <div data-testid='profit-cost-waterfall' />,
}));

vi.mock('@renderer/pages/organization/ecosystem/charts/DualOverlayChart', () => ({
  DualOverlayChart: () => <div data-testid='dual-overlay-chart' />,
}));

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({
    setOption: vi.fn(),
    resize: vi.fn(),
    dispose: vi.fn(),
  })),
}));

vi.mock('echarts/charts', () => ({
  BarChart: {},
  LineChart: {},
  PieChart: {},
  CustomChart: {},
}));

vi.mock('echarts/components', () => ({
  GridComponent: {},
  TooltipComponent: {},
  LegendComponent: {},
  MarkLineComponent: {},
  MarkPointComponent: {},
}));

vi.mock('echarts/renderers', () => ({
  CanvasRenderer: {},
}));

vi.mock('@/renderer/pages/organization/OrganizationCanvasView', () => ({
  default: () => <div data-testid='mock-org-canvas'>Organization Canvas View</div>,
}));

vi.mock('@/renderer/pages/organization/home/OrgHomeView', () => ({
  OrgHomeView: () => <div data-testid='mock-org-home'>Organization Home View</div>,
}));

vi.mock('@/renderer/pages/organization/commandCenter', () => ({
  OrgCommandCenter: () => <div data-testid='mock-org-command-center' />,
}));

vi.mock('@/renderer/pages/organization/components/OrgChatView', () => ({
  default: () => <div data-testid='mock-org-chat' />,
  OrgChatErrorPanel: () => null,
}));

vi.mock('@/renderer/pages/organization/components/OrgMasterFolderModal', () => ({
  OrgMasterFolderModal: () => null,
}));

vi.mock('@/renderer/pages/organization/components/teamChat/OrgParallelTeamModal', () => ({
  OrgParallelTeamModal: () => null,
}));

import { CostsPage, mapSqliteCostLedgerRow } from '@renderer/pages/costs/CostsPage';
import { OrganizationPage } from '@renderer/pages/organization';

describe('P1 Surgical Fixes — CostsPage estimatedCostUsd (P1-03) & OrganizationPage ?tab= switch (P1-07)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    if (typeof window !== 'undefined' && !window.matchMedia) {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        })),
      });
    }
    mockGetRoiAnalytics.mockResolvedValue({ success: true, data: {} });
  });

  it('maps estimatedCostUsd from SQLite usage_ledger rows and renders real USD totals in CostsPage (P1-03)', async () => {
    const mappedUsd = mapSqliteCostLedgerRow({
      id: 'ledger-1',
      runId: 'run-1',
      agentRole: 'youtube',
      provider: 'google',
      model: 'gemini-2.5-pro',
      inputTokens: 12000,
      outputTokens: 2500,
      estimatedCostUsd: 31.0,
      createdAt: 1798200000000,
    });
    expect(mappedUsd.estimated_cost).toBe(31.0);
    expect(mappedUsd.input_tokens).toBe(12000);
    expect(mappedUsd.output_tokens).toBe(2500);

    expect(mapSqliteCostLedgerRow({ id: 'l2', runId: 'r2', estimatedCost: 4.25 }).estimated_cost).toBe(4.25);
    expect(mapSqliteCostLedgerRow({ id: 'l3', runId: 'r3', estimated_cost: 1.5 }).estimated_cost).toBe(1.5);

    const now = Date.now();
    mockListCostLedgerEntries.mockResolvedValue({
      success: true,
      data: [
        {
          id: 'sqlite-entry-1',
          runId: 'run-overnight-42',
          agentRole: 'youtube_strategist',
          provider: 'google',
          model: 'gemini-2.5-pro',
          inputTokens: 15000,
          outputTokens: 3200,
          estimatedCostUsd: 31.0,
          createdAt: now,
        },
      ],
    });
    mockListCostRuns.mockResolvedValue({
      success: true,
      data: [
        {
          id: 'run-overnight-42',
          projectId: null,
          teamId: null,
          trigger: 'cron',
          startedAt: now - 5000,
          endedAt: now,
          status: 'completed',
        },
      ],
    });
    mockGetBudgets.mockResolvedValue({
      success: true,
      data: [
        {
          id: 'budget-nightly',
          scopeType: 'nightly',
          scopeId: 'org',
          amountUsd: 5.0,
          enabled: true,
          createdAt: now,
          updatedAt: now,
        },
      ],
    });
    mockUseOrgStore.mockReturnValue({
      hierarchy: { departments: [], rootCeo: { workspacePath: '/org' } },
      projects: [],
      conversations: [],
    });

    render(
      <MemoryRouter initialEntries={['/costs']}>
        <CostsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText('$31.00').length).toBeGreaterThanOrEqual(2);
    });
    expect(screen.getByText('run-overnight-42')).toBeInTheDocument();
    expect(screen.queryByText(/^unknown$/i)).not.toBeInTheDocument();
  });

  it('switches from #/organization?tab=briefing to Canvas without bouncing back and re-enters Home on new ?tab= (P1-07)', async () => {
    let currentMode: 'home' | 'canvas' | 'chat' = 'canvas';
    let forceRender: (() => void) | null = null;
    const setOrgViewMode = vi.fn((next: 'home' | 'canvas' | 'chat') => {
      currentMode = next;
      forceRender?.();
    });

    mockUseOrgStore.mockImplementation(() => ({
      orgViewMode: currentMode,
      setOrgViewMode,
      hierarchy: {
        departments: [],
        rootCeo: { id: 'root-ceo', name: 'Root CEO', workspacePath: '/org' },
      },
      projects: [],
      members: [],
      conversations: [],
      selectedProjectId: null,
      selectedTeamId: null,
      selectedConversationId: null,
      openConversationIds: [],
      workingConversationIds: [],
      setSelectedConversationId: vi.fn(),
      closeOpenConversation: vi.fn(),
      recordTeamChatPrompt: vi.fn(),
      saveTeamCliDefaults: vi.fn(),
      openProjectTeamChat: vi.fn(),
      openDepartmentTeamChat: vi.fn(),
      openChatError: null,
      clearOpenChatError: vi.fn(),
    }));

    const Harness: React.FC = () => {
      const [, setTick] = React.useState(0);
      const location = useLocation();
      const navigate = useNavigate();
      forceRender = () => setTick((n) => n + 1);

      return (
        <div>
          <div data-testid='current-search'>{location.search}</div>
          <div data-testid='current-mode'>{currentMode}</div>
          <button type='button' onClick={() => setOrgViewMode('canvas')}>
            Org chart
          </button>
          <button type='button' onClick={() => navigate('/organization?tab=planner')}>
            Go Planner
          </button>
          <OrganizationPage />
        </div>
      );
    };

    render(
      <MemoryRouter initialEntries={['/organization?tab=briefing']}>
        <Harness />
      </MemoryRouter>
    );

    // 1. Deep-linking to /organization?tab=briefing switches canvas -> life
    await waitFor(() => {
      expect(screen.getByTestId('current-mode')).toHaveTextContent('life');
    });
    expect(screen.getByTestId('current-search')).toHaveTextContent('?tab=briefing');

    // 2. Clicking "Org chart" switches to canvas, strips ?tab=, and DOES NOT bounce back to life
    await act(async () => {
      fireEvent.click(screen.getByText('Org chart'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('current-mode')).toHaveTextContent('canvas');
      expect(screen.getByTestId('current-search')).toHaveTextContent('');
    });
    expect(screen.getByTestId('mock-org-canvas')).toBeInTheDocument();

    // 3. Clicking a fresh ?tab=planner link switches cleanly back to life
    await act(async () => {
      fireEvent.click(screen.getByText('Go Planner'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('current-mode')).toHaveTextContent('life');
      expect(screen.getByTestId('current-search')).toHaveTextContent('?tab=planner');
    });
  });
});
