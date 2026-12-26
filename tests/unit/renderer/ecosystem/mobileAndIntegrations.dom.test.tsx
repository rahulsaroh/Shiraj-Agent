/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusMindMap2027 } from '@renderer/pages/organization/ecosystem/canvas';
import { MobileCompanionApp, MobileOfflineQueue } from '@renderer/pages/organization/ecosystem/mobile';
import { OrgHealthDashboard } from '@renderer/pages/organization/OrgHealthDashboard';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

const mockGetLiveSubsystemHealth = vi.fn();

vi.mock('@/common/adapter/ipcBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/common/adapter/ipcBridge')>();
  return {
    ...actual,
    ecosystem: {
      ...actual.ecosystem,
      getLiveSubsystemHealth: () => mockGetLiveSubsystemHealth(),
    },
  };
});

vi.mock('@renderer/pages/organization/ecosystem/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@renderer/pages/organization/ecosystem/store')>();
  return {
    ...actual,
    useEcosystemOverview: () => ({
      data: {
        socialChannelsCount: 4,
        appProductsCount: 6,
        freelanceLeadsActiveCount: 3,
        dailySpendUsd: 1.35,
      },
      loading: false,
      error: null,
      refresh: vi.fn(),
    }),
    useMorningBriefing: () => ({
      data: {
        snapshot: {
          verdictHeadline: 'Overnight agents finished 3 jobs cleanly.',
          autoActionsCount: 3,
          waitingApprovalsCount: 1,
          overnightSpendUsd: 1.35,
          nightlyBudgetUsd: 5.0,
          yesterdaySteps: 9400,
          yesterdayGymMinutes: 45,
          morningEnergyPct: 80,
          spokenSummary: 'Good morning. Overnight agents finished 3 jobs.',
        },
        waitingForYou: [
          {
            id: 'pub-yt-1',
            kind: 'publish_record',
            title: 'Publish YouTube Tutorial Draft',
            platform: 'youtube',
            previewBindingHash: 'sha256:yt-preview-99',
          },
        ],
        todaySplit: {
          humanTop3: [{ id: 't1', title: 'Ship Gym Mentor v2.2', status: 'todo' }],
        },
      },
      loading: false,
      error: null,
      refresh: vi.fn(),
      setMorningEnergy: vi.fn().mockResolvedValue({ success: true, data: {} }),
      closeTheDay: vi.fn(),
      refreshSnapshotOnly: vi.fn(),
    }),
    useLifeHealthDashboard: () => ({
      dashboard: { data: null, loading: false, error: null, refresh: vi.fn() },
      mountainHabits: {
        data: [
          {
            habitId: 'h-walk',
            name: 'Morning Walk',
            category: 'Fitness',
            goalId: null,
            altitudeSteps: 12,
            peakMilestone: 7,
            nextMilestone: 14,
            progressToNextMilestonePct: 71,
            lastAction: 'held_ground',
            completedToday: false,
            completionRate30dPct: 80,
            recent7d: [],
            encouragementNote: 'Holding steady at step 12.',
          },
        ],
        loading: false,
        error: null,
        refresh: vi.fn(),
      },
      logHabitCompletion: vi.fn().mockResolvedValue({ success: true, data: {} }),
      recordDailyCheckin: vi.fn(),
      loadWeeklyMentorLetter: vi.fn(),
    }),
    useEcosystemConnectorsAndJobs: () => ({
      sheetBindings: [],
      devices: [],
      connectors: [],
      jobs: [],
      pauseAll: false,
      loading: false,
      error: null,
      refresh: vi.fn(),
      togglePauseAll: vi.fn().mockResolvedValue({ success: true, data: true }),
      runJobNow: vi.fn(),
    }),
  };
});

describe('Phase 4C/5C/6C UI — MobileCompanionApp, FocusMindMap2027 & Live OrgHealthDashboard', () => {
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
  });

  it('renders MobileCompanionApp across all 5 tabs, queues offline logs, and enforces 2-step guardrail confirmation', async () => {
    const queue = new MobileOfflineQueue();
    render(<MobileCompanionApp queue={queue} />);

    // Tab 1: Briefing (persisted 80% energy reflected cleanly)
    expect(screen.getByText('Overnight agents finished 3 jobs cleanly.')).toBeInTheDocument();
    expect(screen.getByText('9,400')).toBeInTheDocument();
    expect(screen.getByText(/80%/)).toBeInTheDocument();

    // Tab 2: Today
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getByText('Ship Gym Mentor v2.2')).toBeInTheDocument();
    expect(screen.getByText('Morning Walk')).toBeInTheDocument();

    // Tab 3: Jarvis
    fireEvent.click(screen.getByRole('button', { name: 'Jarvis' }));
    expect(screen.getByRole('button', { name: /Talk to Jarvis/i })).toBeInTheDocument();

    // Tab 4: Log -> save gym entry into offline queue
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    fireEvent.click(screen.getByRole('button', { name: /Save & Sync/i }));
    await waitFor(async () => {
      expect(await queue.getPendingCount()).toBeGreaterThanOrEqual(1);
    });
    expect(await screen.findByText(/1 queued/i)).toBeInTheDocument();

    // Tab 5: Org -> Guardrail-safe 2-step approval confirmation (never 1-tap publish)
    fireEvent.click(screen.getByRole('button', { name: 'Org' }));
    expect(screen.getByText('Publish YouTube Tutorial Draft')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Review & Confirm/i }));
    expect(await screen.findByText(/Guardrail Confirmation Required/i)).toBeInTheDocument();
    expect(screen.getByText(/sha256:yt-preview-99/)).toBeInTheDocument();
  });

  it('renders FocusMindMap2027 radial nodes and opens Ask Root CEO drawer on selection', async () => {
    const onAskRootCeo = vi.fn();
    render(
      <FocusMindMap2027
        departments={[
          {
            id: 'dept-apps',
            name: 'App Development',
            projects: [{ id: 'p-gym', name: 'AI Gym Mentor', goal: 'Launch v2.2 on Play Store' }],
          },
          {
            id: 'dept-life',
            name: 'Life & Health',
            projects: [{ id: 'p-habits', name: 'Habit Tracker', goal: '85% consistency in 2027' }],
          },
        ]}
        onAskRootCeo={onAskRootCeo}
      />
    );

    const svg = screen.getByRole('img', { name: /2027 Root CEO Focus Mind-Map/i });
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute('viewBox', '0 0 860 600');
    fireEvent.click(screen.getByRole('button', { name: 'App Development' }));
    expect(await screen.findByText('Launch v2.2 on Play Store')).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/Ask Root CEO about this focus branch/i);
    fireEvent.change(input, { target: { value: 'What is our launch bottleneck?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onAskRootCeo).toHaveBeenCalledWith('[Focus: App Development] What is our launch bottleneck?');
  });

  it('renders OrgHealthDashboard from live getLiveSubsystemHealth telemetry with zero DEMO_REPORT strings', async () => {
    mockGetLiveSubsystemHealth.mockResolvedValue({
      success: true,
      data: {
        checkedAt: Date.now(),
        overallStatus: 'healthy',
        sqlite: { ok: true, latencyMs: 3, error: null },
        jobQueue: {
          pausedAll: false,
          pauseReason: null,
          queued: 2,
          running: 0,
          retryWait: 0,
          deadLetter: 0,
          completed: 9,
          failed: 0,
        },
        budget: {
          overnightSpendUsd: 1.15,
          nightlyCapUsd: 5.0,
          remainingUsd: 3.85,
          utilizationPct: 23,
          hardStopped: false,
        },
        connectors: {
          total: 4,
          healthy: 4,
          openCircuits: 0,
          authRequired: 0,
        },
        tailscale: {
          installed: true,
          running: true,
          serveActive: true,
          httpsBaseUrl: 'https://pc.tailnet.ts.net',
          mobilePwaUrl: 'https://pc.tailnet.ts.net/m',
        },
      },
    });

    const { container } = render(<OrgHealthDashboard />);

    await waitFor(() => {
      expect(screen.getByText('SQLite Database')).toBeInTheDocument();
    });
    expect(screen.getByText('Overnight Job Queue')).toBeInTheDocument();
    expect(screen.getByText('Budget Guard (SQLite)')).toBeInTheDocument();
    expect(screen.getByText('Connector Runtime')).toBeInTheDocument();
    expect(screen.getByText('Tailscale HTTPS & Mobile PWA')).toBeInTheDocument();
    expect(screen.getByText(/https:\/\/pc\.tailnet\.ts\.net\/m/)).toBeInTheDocument();
    expect(container.textContent).not.toContain('1 interrupted run(s) detected from a prior crash');
  });
});
