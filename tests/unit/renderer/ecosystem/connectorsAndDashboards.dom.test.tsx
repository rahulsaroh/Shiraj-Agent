/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildRollingWeeksHeatmap,
  calculateLaunchReadinessScore,
  calculatePaceVelocityGauge,
} from '@/common/ecosystem';
import {
  ConnectorsHubView,
  DeviceQrPairingModal,
  SheetMappingWizard,
} from '@renderer/pages/organization/ecosystem/connectors';
import {
  AppDevDashboard,
  FreelanceCrmDashboard,
  LifeHealthDashboard,
  SocialGrowthDashboard,
} from '@renderer/pages/organization/ecosystem/dashboards';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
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

const mockSetChannelAutonomy = vi.fn().mockResolvedValue({ success: true, data: {} });
const mockRecordLaunchCheck = vi.fn().mockResolvedValue({ success: true, data: {} });
const mockReadLocalGit = vi.fn().mockResolvedValue({ success: true, data: { available: false, recentCommits: [] } });
const mockDraftProposal = vi.fn().mockResolvedValue({ success: true, data: {} });
const mockMarkProposalCopied = vi.fn().mockResolvedValue({ success: true, data: {} });
const mockMarkSubmitted = vi.fn().mockResolvedValue({ success: true, data: {} });
const mockRecordCheckin = vi.fn().mockResolvedValue({ success: true, data: {} });
const mockRefresh = vi.fn().mockResolvedValue(undefined);

vi.mock('@/common/adapter/ipcBridge', () => ({
  ecosystem: {
    getTailscaleHttpsStatus: vi.fn().mockResolvedValue({
      success: true,
      data: {
        installed: true,
        running: true,
        serving: true,
        httpsBaseUrl: 'https://shiraj-pc.tail99.ts.net',
        mobilePwaUrl: 'https://shiraj-pc.tail99.ts.net/m',
      },
    }),
    enableTailscaleHttps: vi.fn().mockResolvedValue({
      success: true,
      data: {
        installed: true,
        running: true,
        serving: true,
        httpsBaseUrl: 'https://shiraj-pc.tail99.ts.net',
        mobilePwaUrl: 'https://shiraj-pc.tail99.ts.net/m',
      },
    }),
    disableTailscaleHttps: vi.fn().mockResolvedValue({
      success: true,
      data: { installed: true, running: true, serving: false, httpsBaseUrl: null, mobilePwaUrl: null },
    }),
    createQrPairingCode: vi.fn().mockResolvedValue({
      success: true,
      data: {
        code: 'ABCD-1234',
        expiresAt: Date.now() + 300_000,
        grantId: 'grant-comp-1',
        httpsBaseUrl: 'https://shiraj-pc.tail99.ts.net',
        qrUri: 'aionui-companion://v1?url=https%3A%2F%2Fshiraj-pc.tail99.ts.net&code=ABCD-1234',
        scopes: ['telemetry:write', 'briefing:read'],
      },
    }),
    revokeCompanionDevice: vi.fn().mockResolvedValue({ success: true, data: true }),
    previewSheetRows: vi.fn().mockResolvedValue({
      success: true,
      data: {
        spreadsheetId: 'sheet-1',
        tabName: 'Steps_Log',
        headers: ['Date', 'Steps', 'Goal Steps'],
        sampleRows: [['2026-12-25', '9400', '10000']],
        suggestedAdapterKind: 'generic_table_v1',
        suggestedColumnMapping: { date: 'Date', steps: 'Steps' },
      },
    }),
    upsertSheetBinding: vi.fn().mockResolvedValue({ success: true, data: { id: 'sb-1' } }),
    syncGoogleSheetBinding: vi.fn().mockResolvedValue({ success: true, data: { skipped: false } }),
    createSheetTemplate: vi.fn().mockResolvedValue({
      success: true,
      data: { spreadsheetId: 'tpl-1', url: 'https://docs.google.com/spreadsheets/d/tpl-1/edit' },
    }),
  },
}));

const sampleHeatmap = buildRollingWeeksHeatmap({ '2026-12-25': 4, '2026-12-24': 3 }, '2026-12-25', 38);
const samplePace = calculatePaceVelocityGauge({ current: 10, target: 12, elapsedDays: 20, totalDays: 30 });
const sampleReadiness = calculateLaunchReadinessScore([
  {
    id: 'c1',
    productId: 'p1',
    category: 'features',
    label: 'SyncSchemaV2',
    weight: 25,
    completed: true,
    evidenceUrl: null,
    updatedAt: 1,
  },
  {
    id: 'c2',
    productId: 'p1',
    category: 'store',
    label: 'Play Store listing',
    weight: 25,
    completed: false,
    evidenceUrl: null,
    updatedAt: 1,
  },
]);

vi.mock('@renderer/pages/organization/ecosystem/store', () => ({
  useEcosystemConnectorsAndJobs: () => ({
    sheetBindings: [
      {
        id: 'sb-gym',
        appId: 'gym_mentor',
        label: 'Gym Mentor Data',
        adapterKind: 'gym_mentor_v2',
        spreadsheetId: 'sheet-gm-1',
        driveFolderId: null,
        sheetTabName: null,
        departmentId: 'dept-life',
        goalId: null,
        columnMapping: {},
        direction: 'pull_only',
        conflictPolicy: 'sheet_wins',
        cadenceMinutes: 30,
        headRevisionId: 'rev-9901',
        lastSyncedAt: Date.now(),
        lastStatus: 'live',
        lastError: null,
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    devices: [
      {
        id: 'dev-1',
        deviceId: 'pixel-watch-3',
        appId: 'gym_mentor',
        name: 'Pixel Watch 3',
        platform: 'wearos',
        transport: 'tailscale',
        scopes: ['telemetry:write'],
        tokenHash: null,
        lastSeenAt: Date.now(),
        revokedAt: null,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    connectors: [
      {
        connectorId: 'google_sheets:sb-gym',
        connectorType: 'google_sheets',
        label: 'Gym Mentor Data',
        status: 'live',
        circuitState: 'closed',
        lastSyncedAt: Date.now(),
        lastError: null,
        consecutiveFailures: 0,
        cooldownUntil: null,
        quotaUsed: 12,
        quotaLimit: 3000,
        recordCount: 40,
        updatedAt: Date.now(),
      },
      {
        connectorId: 'youtube:main',
        connectorType: 'youtube',
        label: 'Tech Builder',
        status: 'live',
        circuitState: 'closed',
        lastSyncedAt: Date.now(),
        lastError: null,
        consecutiveFailures: 0,
        cooldownUntil: null,
        quotaUsed: 1200,
        quotaLimit: 10000,
        recordCount: 14,
        updatedAt: Date.now(),
      },
    ],
    jobs: [],
    pauseAll: false,
    loading: false,
    error: null,
    refresh: mockRefresh,
    togglePauseAll: vi.fn(),
    runJobNow: vi.fn(),
  }),
  useSocialGrowth: () => ({
    data: {
      channels: [
        {
          channel: {
            id: 'ch-1',
            departmentId: 'dept-yt',
            projectId: null,
            platform: 'youtube',
            accountId: 'UC_1',
            handle: '@shirajtech',
            displayName: 'Shiraj Tech',
            status: 'live',
            autonomyPolicy: 'approval_required',
            lastSyncedAt: Date.now(),
            createdAt: 1,
            updatedAt: 1,
          },
          latestSnapshot: {
            id: 'sm-1',
            channelId: 'ch-1',
            dateKey: '2026-12-25',
            windowDays: 30,
            videosPosted: 10,
            views: 42500,
            watchHours: 320,
            likes: 1800,
            comments: 140,
            shares: 95,
            subscribersTotal: 8900,
            subscriberDelta: 420,
            velocityScore: 84,
            topContentTitle: 'AionUi 2027 Tour',
            topContentViews: 15000,
            analyticsAsOf: '2026-12-23',
            recordedAt: Date.now(),
          },
          scheduledCount: 2,
          publishedCount: 1,
          paceGauge: samplePace,
        },
      ],
      combinedPaceGauge: samplePace,
      totalViews: 42500,
      totalSubscribers: 8900,
      totalVideosPosted: 10,
      contentItems: [
        {
          id: 'cnt-1',
          channelId: 'ch-1',
          channelName: 'Shiraj Tech',
          projectId: null,
          platform: 'youtube',
          format: 'long_video',
          title: 'Wear OS 3-Tile Sync Walkthrough',
          stage: 'scheduled',
          scriptPath: null,
          artifactPath: null,
          scheduledAt: Date.now() + 86_400_000,
          publishedAt: null,
          publishRecordId: null,
          postUrl: null,
          views: 0,
          comments: 0,
          autoGenerated: true,
          autonomyPolicy: 'approval_required',
          updatedAt: Date.now(),
        },
      ],
    },
    loading: false,
    error: null,
    refresh: mockRefresh,
    setChannelAutonomyPolicy: mockSetChannelAutonomy,
  }),
  useAppDevReadiness: () => ({
    data: [
      {
        product: {
          id: 'p1',
          projectId: null,
          departmentId: 'dept-apps',
          appId: 'gym_mentor',
          name: 'AI Gym Mentor',
          kind: 'mobile_app',
          platforms: ['android', 'wearos'],
          status: 'active',
          activeVersion: '2.1.0',
          isFeaturedActive: true,
          exePath: null,
          uriScheme: null,
          webUrl: null,
          repoUrl: null,
          driveFolderId: null,
          spreadsheetId: 'sheet-gm-1',
          allowedActions: [],
          updatedAt: Date.now(),
        },
        latestMetrics: {
          id: 'am-1',
          productId: 'p1',
          dateKey: '2026-12-25',
          downloadsTotal: 1450,
          downloadsDelta: 85,
          activeUsers: 610,
          featuresAddedCount: 7,
          bugsOpenCount: 2,
          revenueUsd: 120,
          recordedAt: Date.now(),
        },
        readiness: sampleReadiness,
        checks: [
          {
            id: 'c1',
            productId: 'p1',
            category: 'features',
            label: 'SyncSchemaV2',
            weight: 25,
            completed: true,
            evidenceUrl: null,
            updatedAt: 1,
          },
          {
            id: 'c2',
            productId: 'p1',
            category: 'store',
            label: 'Play Store listing',
            weight: 25,
            completed: false,
            evidenceUrl: null,
            updatedAt: 1,
          },
        ],
      },
    ],
    loading: false,
    error: null,
    refresh: mockRefresh,
    recordLaunchCheck: mockRecordLaunchCheck,
    readLocalGitSummary: mockReadLocalGit,
  }),
  useFreelancePipeline: () => ({
    data: {
      totalLeads: 1,
      stageCounts: { lead: 1 },
      spotlightLead: {
        id: 'lead-1',
        contactId: null,
        projectId: null,
        platform: 'upwork',
        title: 'Build Flutter Wear OS Companion App',
        budgetMin: 1500,
        budgetMax: 3000,
        currency: 'USD',
        stage: 'proposal_drafted',
        matchScore: 92,
        sourceUrl: 'https://www.upwork.com/jobs/~01test',
        unreadMessagesCount: 1,
        nextFollowupAt: null,
        dedupeKey: 'upwork:abc',
        updatedAt: Date.now(),
      },
      draftProposalsCount: 1,
      pendingFollowupsCount: 0,
      leads: [
        {
          id: 'lead-1',
          contactId: null,
          projectId: null,
          platform: 'upwork',
          title: 'Build Flutter Wear OS Companion App',
          budgetMin: 1500,
          budgetMax: 3000,
          currency: 'USD',
          stage: 'proposal_drafted',
          matchScore: 92,
          sourceUrl: 'https://www.upwork.com/jobs/~01test',
          unreadMessagesCount: 1,
          nextFollowupAt: null,
          dedupeKey: 'upwork:abc',
          updatedAt: Date.now(),
        },
      ],
      proposals: [
        {
          id: 'prop-1',
          leadId: 'lead-1',
          version: 1,
          bidAmount: 2400,
          currency: 'USD',
          coverLetterMd: 'Hi, I ship production Flutter + Wear OS companion apps.',
          draftedBy: 'ai',
          status: 'draft',
          submittedAt: null,
          updatedAt: Date.now(),
        },
      ],
    },
    loading: false,
    error: null,
    refresh: mockRefresh,
    draftProposal: mockDraftProposal,
    markProposalCopied: mockMarkProposalCopied,
    markProposalSubmittedByHuman: mockMarkSubmitted,
  }),
  useLifeHealthDashboard: () => ({
    dashboard: {
      data: {
        dateKey: '2026-12-25',
        todayHealth: {
          dateKey: '2026-12-25',
          exerciseMinutes: 55,
          steps: 9420,
          activeCalories: 480,
          sleepHours: 7.5,
          waterGlasses: 5,
          moodScore: 4,
          energyScore: 4,
          stressScore: 2,
          emotionTags: ['focused'],
          journalNote: 'Strong morning workout',
          source: 'gym_mentor',
          syncId: 'health:2026-12-25',
          updatedAt: Date.now(),
        },
        todaySteps: {
          dateKey: '2026-12-25',
          steps: 9420,
          goalSteps: 10000,
          distanceKm: 7.1,
          activeMinutes: 55,
          calories: 480,
          hourlySteps: [],
          sourceDevice: 'wearos',
          syncId: 'steps:2026-12-25',
          updatedAt: Date.now(),
        },
        readiness: {
          score: 84,
          band: 'optimal',
          factors: { sleepPct: 88, movementPct: 84, moodEnergyPct: 80, habitsPct: 80 },
          summary: 'Optimal readiness: push progressive overload on Push Day.',
        },
        habits: [],
        heatmap38w: sampleHeatmap,
        recentWorkoutsCount7d: 5,
      },
      loading: false,
      error: null,
      refresh: mockRefresh,
    },
    mountainHabits: { data: [], loading: false, error: null, refresh: mockRefresh },
    logHabitCompletion: vi.fn(),
    recordDailyCheckin: mockRecordCheckin,
    loadWeeklyMentorLetter: vi.fn(),
  }),
}));

describe('Phase 5B/6B UI: Connected Custom Apps Hub & 4 Visual Dashboards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders ConnectorsHubView, SheetMappingWizard, and DeviceQrPairingModal with live Tailscale URL and provenance footers', async () => {
    render(<ConnectorsHubView />);

    expect(screen.getByText(/Sources\. One View\./i)).toBeTruthy();
    expect(screen.getByText('AI Gym Mentor (Google Sheets V2)')).toBeTruthy();
    expect(screen.getByText('Wear OS Smartwatch Bridge')).toBeTruthy();
    expect(screen.getByText('YouTube Data & Analytics')).toBeTruthy();
    expect(screen.getByText(/Gym Mentor Sheet/i)).toBeTruthy();
    // P2-11: Unmapped Habit Flow must NOT falsely inherit 'live' from Gym Mentor's google_sheets connector
    expect(screen.getByText(/Habit Flow Sheet · Not Connected/i)).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByText('https://shiraj-pc.tail99.ts.net/m')).toBeTruthy();
    });

    render(<SheetMappingWizard visible onClose={vi.fn()} />);
    expect(screen.getByText('Connect Custom App / Google Sheet Wizard')).toBeTruthy();

    render(
      <DeviceQrPairingModal
        visible
        onClose={vi.fn()}
        devices={[
          {
            id: 'dev-1',
            deviceId: 'pixel-watch-3',
            appId: 'gym_mentor',
            name: 'Pixel Watch 3',
            platform: 'wearos',
            transport: 'tailscale',
            scopes: ['telemetry:write'],
            tokenHash: null,
            lastSeenAt: Date.now(),
            revokedAt: null,
            createdAt: 1,
            updatedAt: 1,
          },
        ]}
      />
    );
    await waitFor(() => {
      expect(screen.getByText('ABCD-1234')).toBeTruthy();
    });
    // P1-04: Real ISO/IEC 18004 SVG QR code rendered
    const qrSvg = screen.getByLabelText('Companion device pairing QR code');
    expect(qrSvg.getAttribute('data-qr-standard')).toBe('ISO-IEC-18004');
    expect(screen.getByText(/Hard-blocked \(403\) on filesystem, shell, and external publishing/i)).toBeTruthy();
  });

  it('renders SocialGrowthDashboard with graduated autonomy notice, reconciled channel posted counts, and provenance footers', () => {
    render(<SocialGrowthDashboard />);

    expect(screen.getByText('YouTube & Instagram Growth')).toBeTruthy();
    expect(screen.getByText(/Graduated Autonomy Guardrail/i)).toBeTruthy();
    expect(screen.getAllByText(/Shiraj Tech/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/YouTube Data v3 & Meta Graph v22/i)).toBeTruthy();
    // P2-08: Reconciles snapshot videosPosted (10) with tracked items (1 tracked)
    expect(screen.getByText('10')).toBeTruthy();
    expect(screen.getByText('1 tracked')).toBeTruthy();
  });

  it('renders AppDevDashboard with Launch-Readiness score, bottleneck coaching banner, and rubric disclosure', () => {
    render(<AppDevDashboard />);

    expect(screen.getByText('App & Website Launch-Readiness')).toBeTruthy();
    expect(screen.getByText('Top Launch Bottleneck')).toBeTruthy();
    expect(screen.getByText('How it is measured (Rubric & Checks)')).toBeTruthy();
    expect(screen.getByText('AI Gym Mentor')).toBeTruthy();
    expect(screen.getByText(/Git \/ Store CSV \/ Launch Rubric SQLite/i)).toBeTruthy();
  });

  it('renders FreelanceCrmDashboard with Green-Zone compliance tag and Copy Proposal & Open Job human workflow', async () => {
    render(<FreelanceCrmDashboard />);

    expect(screen.getByText('Freelance Green-Zone CRM')).toBeTruthy();
    expect(screen.getByText(/Green-Zone Compliant · Human Submission Only/i)).toBeTruthy();
    const copyBtn = screen.getByRole('button', { name: /Copy Proposal & Open Job/i });
    expect(copyBtn).toBeTruthy();
    expect(screen.getByText('Live Proposal Paper Preview')).toBeTruthy();

    fireEvent.click(copyBtn);
    await waitFor(() => {
      expect(mockMarkProposalCopied).toHaveBeenCalledWith('prop-1');
    });
  });

  it('renders LifeHealthDashboard with readiness prescription, hydration micro-widget, 4-7-8 breathing pacer, and AI Team strip', () => {
    render(<LifeHealthDashboard />);

    expect(screen.getByText('Life & Health Department OS')).toBeTruthy();
    expect(screen.getByText(/Optimal readiness: push progressive overload/i)).toBeTruthy();
    expect(screen.getByText('+ Pour a glass')).toBeTruthy();
    expect(screen.getByText('4-7-8 Breathing Reset Pacer')).toBeTruthy();
    expect(screen.getAllByText(/Gym Mentor Sheet · Watch Steps/i).length).toBeGreaterThan(0);
    expect(screen.getByText('Coach')).toBeTruthy();
    expect(screen.getByText('Recovery')).toBeTruthy();
    expect(screen.getByText('Mindset')).toBeTruthy();

    fireEvent.click(screen.getByText('+ Pour a glass'));
    expect(mockRecordCheckin).toHaveBeenCalled();
  });
});
