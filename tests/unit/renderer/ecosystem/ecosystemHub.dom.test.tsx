/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EcosystemCommandHub } from '@renderer/pages/organization/ecosystem';
import { TodayPage } from '@renderer/pages/today/TodayPage';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

const mockRecordDailyCheckin = vi.fn().mockResolvedValue({ success: true, data: {} });
const mockRefreshMorningBriefing = vi.fn().mockResolvedValue({ success: true, data: {} });

vi.mock('@/common/adapter/ipcBridge', () => ({
  org: {
    saveData: vi.fn().mockResolvedValue(true),
    loadData: vi.fn().mockResolvedValue(null),
    onOrgEvent: vi.fn(() => () => {}),
  },
  ecosystem: {
    recordDailyCheckin: (...args: unknown[]) => mockRecordDailyCheckin(...args),
    refreshMorningBriefing: (...args: unknown[]) => mockRefreshMorningBriefing(...args),
    getOverview: vi.fn().mockResolvedValue({
      success: true,
      data: { pausedAll: false, waitingApprovalsCount: 2 },
    }),
  },
}));

vi.mock('@/common/digest', () => ({
  useLatestDigest: () => ({
    digest: {
      dateString: '2026-12-25',
      runs: { completed: 3, failed: 0, waiting: 1 },
      spend: { costText: '$1.10' },
      outputs: [],
    },
    refresh: vi.fn(),
  }),
  generateMorningDigest: () => ({
    dateString: '2026-12-25',
    runs: { completed: 3, failed: 0, waiting: 1 },
    spend: { costText: '$1.10' },
    outputs: [],
  }),
  deliverDigest: vi.fn().mockResolvedValue({ deliveredChannels: ['telegram'] }),
}));

vi.mock('@renderer/pages/organization/ecosystem/briefing', () => ({
  MorningBriefingView: () => <div data-testid='mock-morning-briefing'>Morning Briefing View</div>,
}));

vi.mock('@renderer/pages/organization/ecosystem/planner', () => ({
  Planner2027View: () => <div data-testid='mock-planner-2027'>Planner 2027 View</div>,
}));

vi.mock('@renderer/pages/organization/ecosystem/dashboards', () => ({
  SocialGrowthDashboard: () => <div data-testid='mock-social-growth'>Social Growth Dashboard</div>,
  AppDevDashboard: () => <div data-testid='mock-app-dev'>App Dev Dashboard</div>,
  FreelanceCrmDashboard: () => <div data-testid='mock-freelance-crm'>Freelance CRM Dashboard</div>,
  LifeHealthDashboard: () => <div data-testid='mock-life-health'>Life Health Dashboard</div>,
}));

vi.mock('@renderer/pages/organization/ecosystem/connectors', () => ({
  ConnectorsHubView: () => <div data-testid='mock-connectors-hub'>Connectors Hub View</div>,
}));

describe('Unified 2027 Ecosystem Command Hub & TodayPage Wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders Briefing by default and switches cleanly across all 7 ecosystem tabs', () => {
    const onTabChange = vi.fn();
    render(<EcosystemCommandHub onTabChange={onTabChange} />);

    expect(screen.getByTestId('ecosystem-command-hub')).toBeTruthy();
    expect(screen.getByTestId('mock-morning-briefing')).toBeTruthy();

    fireEvent.click(screen.getByText('Planner 2027'));
    expect(screen.getByTestId('mock-planner-2027')).toBeTruthy();
    expect(onTabChange).toHaveBeenCalledWith('planner');

    fireEvent.click(screen.getByText('Growth (YT/IG)'));
    expect(screen.getByTestId('mock-social-growth')).toBeTruthy();

    fireEvent.click(screen.getByText('Apps & Web'));
    expect(screen.getByTestId('mock-app-dev')).toBeTruthy();

    fireEvent.click(screen.getByText('Freelance'));
    expect(screen.getByTestId('mock-freelance-crm')).toBeTruthy();

    fireEvent.click(screen.getByText('Life & Health'));
    expect(screen.getByTestId('mock-life-health')).toBeTruthy();

    fireEvent.click(screen.getByText('Apps & Sync'));
    expect(screen.getByTestId('mock-connectors-hub')).toBeTruthy();
  });

  it('honors initialTab="planner" and routes Ask Jarvis omnibox for both inline check-ins and Jarvis prompts', async () => {
    const onAskJarvis = vi.fn();
    render(<EcosystemCommandHub initialTab='planner' onAskJarvis={onAskJarvis} />);

    expect(screen.getByTestId('mock-planner-2027')).toBeTruthy();

    const omnibox = screen.getByLabelText('Ask Jarvis omnibox');
    const sendBtn = screen.getByLabelText('Send to Jarvis');

    // 1. Inline mood check-in persists directly to SQLite
    fireEvent.change(omnibox, { target: { value: 'mood 5' } });
    fireEvent.click(sendBtn);
    await waitFor(() => {
      expect(mockRecordDailyCheckin).toHaveBeenCalledWith({ moodScore: 5, source: 'jarvis_omnibox' });
    });

    // 2. General prompt routes to Jarvis callback
    fireEvent.change(omnibox, { target: { value: 'Status of YouTube channels' } });
    fireEvent.click(sendBtn);
    await waitFor(() => {
      expect(onAskJarvis).toHaveBeenCalledWith('Status of YouTube channels');
    });
  });

  it('unifies TodayPage (/today) around the shared MorningBriefingView', () => {
    render(
      <MemoryRouter>
        <TodayPage />
      </MemoryRouter>
    );

    expect(screen.getByTestId('today-page')).toBeTruthy();
    expect(screen.getByTestId('mock-morning-briefing')).toBeTruthy();
  });
});
