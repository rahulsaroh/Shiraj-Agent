/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildOvernightClockGeometry, buildPolarBalanceWheel, buildRollingWeeksHeatmap } from '@/common/ecosystem';
import { MorningBriefingView, ApprovalGuardrailDrawer } from '@renderer/pages/organization/ecosystem/briefing';
import { Planner2027View, TodayHorizonBoard } from '@renderer/pages/organization/ecosystem/planner';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

const mockSetMorningEnergy = vi.fn().mockResolvedValue({ success: true, data: {} });
const mockCloseTheDay = vi.fn().mockResolvedValue({ success: true, data: {} });
const mockTogglePauseAll = vi.fn().mockResolvedValue({ success: true, data: true });
const mockRunJobNow = vi.fn().mockResolvedValue({ success: true, data: {} });
const mockLogHabitCompletion = vi.fn().mockResolvedValue({ success: true, data: {} });
const mockLoadWeeklyMentorLetter = vi.fn();

const startMs = Date.parse('2026-12-24T22:00:00Z');
const endMs = Date.parse('2026-12-25T07:00:00Z');

const sampleClock = buildOvernightClockGeometry(
  [
    {
      id: 'arc-yt-1',
      departmentId: 'dept-yt',
      departmentName: 'YouTube',
      agentName: 'Script Agent',
      category: 'youtube',
      title: 'Drafted Flutter 2027 script',
      status: 'auto_completed',
      startedAt: Date.parse('2026-12-25T01:00:00Z'),
      endedAt: Date.parse('2026-12-25T02:00:00Z'),
      runId: 'run-1',
      artifactPath: null,
      costUsd: 0.45,
    },
  ],
  startMs,
  endMs
);

const sampleBriefingData = {
  snapshot: {
    id: 'brief-1',
    dateKey: '2026-12-25',
    kind: 'morning',
    sleepWindowStart: startMs,
    sleepWindowEnd: endMs,
    verdictHeadline: 'Overnight agents completed 1 job, with 1 item waiting for your review.',
    verdictSubtext: 'Spend $1.20 of $5.00 cap · Yesterday 18 of 20 habits',
    autoActionsCount: 1,
    waitingApprovalsCount: 1,
    alertsCount: 0,
    overnightSpendUsd: 1.2,
    nightlyBudgetUsd: 5.0,
    clockSegments: [],
    aiPlanTaskIds: ['ai-1'],
    humanPlanTaskIds: ['h-1'],
    morningEnergyPct: 75,
    yesterdayGymMinutes: 50,
    yesterdaySteps: 9240,
    yesterdayHabitsCompleted: 18,
    yesterdayHabitsTotal: 20,
    yesterdayMoodScore: 4,
    spokenSummary: 'Good morning. Overnight agents completed 1 job (internal) [ok].',
    acknowledgedAt: null,
    createdAt: endMs,
    updatedAt: endMs,
  },
  clockGeometry: sampleClock,
  waitingForYou: [
    {
      id: 'pub-ig-1',
      kind: 'publish_record',
      title: 'Review instagram draft before publishing',
      platform: 'instagram',
      projectId: 'proj-ig',
      previewBindingHash: 'sha256:abc123preview',
      waitingSinceMs: endMs - 45 * 60000,
      guardrailsPassed: 4,
      guardrailsTotal: 4,
      guardrailChecks: [
        { name: 'Preview hash bound', passed: true, detail: 'Payload bound to preview.' },
        { name: 'Content integrity', passed: true, detail: 'Content hash verified.' },
        { name: 'Overnight spend cap', passed: true, detail: 'Within nightly USD budget.' },
        { name: 'Human approval gate', passed: true, detail: 'Explicit owner confirmation required.' },
      ],
    },
  ],
  todaySplit: {
    humanTop3: [
      {
        id: 'h-1',
        title: 'Record YouTube launch intro',
        status: 'todo',
        executionOwner: 'human',
        departmentId: 'youtube',
        timeBlockStart: '09:30',
      },
    ],
    humanLater: [],
    humanQuickWins: [
      {
        id: 'h-q1',
        title: 'Reply to Flutter client',
        status: 'todo',
        executionOwner: 'human',
        departmentId: 'freelance',
        estimatedMinutes: 10,
      },
    ],
    aiAutonomous: [
      {
        id: 'ai-1',
        title: 'Generate IG carousel captions',
        status: 'todo',
        executionOwner: 'ai',
        departmentId: 'social',
      },
    ],
    shared: [],
    suggestedDelegations: [],
    effectiveTop3Cap: 3,
    buckets: {
      morning: [
        {
          id: 'h-1',
          title: 'Record YouTube launch intro',
          status: 'todo',
          executionOwner: 'human',
          timeBlockStart: '09:30',
        },
      ],
      afternoon: [],
      evening: [],
      unscheduled: [],
    },
  },
};

const sampleHabits = [
  {
    habitId: 'h-med',
    name: 'Morning Meditation',
    category: 'Mind',
    goalId: 'goal-2027-calm',
    altitudeSteps: 14,
    peakMilestone: 14,
    nextMilestone: 30,
    progressToNextMilestonePct: 46,
    lastAction: 'held_ground' as const,
    completedToday: false,
    completionRate30dPct: 80,
    recent7d: [],
    encouragementNote: 'Holding steady at step 14.',
  },
];

vi.mock('@renderer/pages/organization/ecosystem/store', () => ({
  useMorningBriefing: () => ({
    data: sampleBriefingData,
    loading: false,
    error: null,
    refresh: vi.fn().mockResolvedValue(undefined),
    setMorningEnergy: mockSetMorningEnergy,
    closeTheDay: mockCloseTheDay,
    refreshSnapshotOnly: vi.fn(),
  }),
  useEcosystemConnectorsAndJobs: () => ({
    sheetBindings: [],
    devices: [],
    connectors: [],
    jobs: [],
    pauseAll: false,
    loading: false,
    error: null,
    refresh: vi.fn().mockResolvedValue(undefined),
    togglePauseAll: mockTogglePauseAll,
    runJobNow: mockRunJobNow,
  }),
  useEcosystemOverview: () => ({
    data: {
      habitsCount: 1,
      workoutsCount7d: 4,
      appProductsCount: 5,
      socialChannelsCount: 3,
      stepsToday: 8400,
      freelanceLeadsActiveCount: 2,
    },
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
  useLifeHealthDashboard: () => ({
    dashboard: {
      data: {
        heatmap38w: buildRollingWeeksHeatmap({ '2026-12-25': 4 }, 38, '2026-12-25'),
        abstinence: [],
      },
      loading: false,
      error: null,
      refresh: vi.fn(),
    },
    mountainHabits: {
      data: sampleHabits,
      loading: false,
      error: null,
      refresh: vi.fn(),
    },
    logHabitCompletion: mockLogHabitCompletion,
    recordDailyCheckin: vi.fn(),
    loadWeeklyMentorLetter: mockLoadWeeklyMentorLetter,
  }),
  useEntityNameMaps: () => ({
    data: {
      departments: { 'dept-yt': 'YouTube Empire', 'dept-life': 'Life & Health' },
      goals: { 'goal-2027-calm': 'Calm Mind 2027' },
    },
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
  useOrgTasksByHorizon: (horizon: string) => ({
    data:
      horizon === 'week'
        ? [
            {
              id: 'wk-1',
              title: 'Weekly YouTube batch shoot',
              status: 'todo',
              executionOwner: 'human',
              horizon: 'week',
            },
          ]
        : horizon === 'month'
          ? [
              {
                id: 'mo-1',
                title: 'December Play Store launch milestone',
                status: 'completed',
                executionOwner: 'human',
                horizon: 'month',
              },
            ]
          : [],
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
}));

describe('Phase 3B & 4A UI — MorningBriefingView & Planner2027View', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLoadWeeklyMentorLetter.mockResolvedValue({
      success: true,
      data: {
        weekStartDate: '2026-12-21',
        weekEndDate: '2026-12-27',
        headline: 'Strong execution week: 82% tasks and 4 Gym Mentor workouts.',
        letterMarkdown: '# Weekly Mentor Letter',
        recommendedNextWeekActions: ['Ship AI Gym Mentor Play Store screenshots'],
        balanceWheel: buildPolarBalanceWheel([
          { id: 'health', label: 'Health', currentScore: 88, previousScore: 80 },
          { id: 'apps', label: 'Apps', currentScore: 76, previousScore: 70 },
          { id: 'youtube', label: 'YouTube', currentScore: 68, previousScore: 60 },
          { id: 'freelance', label: 'Freelance', currentScore: 82, previousScore: 75 },
          { id: 'mind', label: 'Mind', currentScore: 85, previousScore: 82 },
        ]),
      },
    });
  });

  it('renders MorningBriefingView with Radial Clock, Approval Guardrail 2-step flow, Pause All, Speak Briefing, and Close the Day', async () => {
    const onSpeak = vi.fn();
    const onAskJarvis = vi.fn();
    const onApproveQueue = vi.fn();

    render(
      <MorningBriefingView
        dateKey='2026-12-25'
        onSpeakBriefing={onSpeak}
        onAskJarvis={onAskJarvis}
        onApproveQueueItem={onApproveQueue}
      />
    );

    expect(screen.getByText(/Overnight agents completed 1 job/i)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Overnight agent clock/i })).toBeInTheDocument();
    expect(screen.getByText('9,240')).toBeInTheDocument(); // Yesterday steps
    expect(screen.getByText('50m')).toBeInTheDocument(); // Yesterday Gym Mentor workout

    // Speak Briefing strips all bracketed content
    fireEvent.click(screen.getByRole('button', { name: /Speak Briefing/i }));
    expect(onSpeak).toHaveBeenCalledTimes(1);
    expect(onSpeak.mock.calls[0][0]).not.toMatch(/[()[\]{}]/);

    // Pause All switch
    fireEvent.click(screen.getByRole('switch', { name: /Pause All/i }));
    expect(mockTogglePauseAll).toHaveBeenCalledWith(true);

    // Open Approval Guardrail Drawer -> verify 4/4 guardrails & 2-step confirmation modal
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(await screen.findByText(/sha256:abc123preview/)).toBeInTheDocument();
    expect(screen.getByText(/4\/4\s*passed/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirm Public Publish/i }));
    expect(await screen.findByText(/Final confirmation before public publish/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Publish Now/i }));
    await waitFor(() => {
      expect(onApproveQueue).toHaveBeenCalledTimes(1);
    });

    // AI Specialist quick trigger
    fireEvent.click(screen.getByRole('button', { name: /YouTube Strategist/i }));
    expect(onAskJarvis).toHaveBeenCalledWith(expect.stringContaining('YouTube'));

    // Close the Day modal
    fireEvent.click(screen.getByRole('button', { name: /Close the day/i }));
    expect(await screen.findByText(/Close the Day & Hand Off to Overnight Agents/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Close Day & Arm Overnight Queue/i }));
    await waitFor(() => {
      expect(mockCloseTheDay).toHaveBeenCalledTimes(1);
    });
  });

  it('renders Planner2027View across all 4 horizons, Mountain Climb goal-lineage habits, 2027 Polar Wheel & Mentor Letter', async () => {
    const onAskJarvis = vi.fn();
    render(<Planner2027View referenceDateKey='2027-01-10' onAskJarvis={onAskJarvis} />);

    // Today horizon default + Mountain Climb habits + 2027 countdown sparkline
    expect(screen.getByText(/Your Top 3 Focus/i)).toBeInTheDocument();
    expect(screen.getAllByText('Record YouTube launch intro').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('→ Calm Mind 2027')).toBeInTheDocument();
    expect(screen.queryByText(/goal-2027-calm/)).not.toBeInTheDocument();
    expect(screen.getByText(/2027 · 355 days left/)).toBeInTheDocument();

    // 1-tap Mountain Climb habit check-off
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Morning Meditation' }));
    await waitFor(() => {
      expect(mockLogHabitCompletion).toHaveBeenCalledWith({
        habitId: 'h-med',
        dateKey: '2027-01-10',
        completed: true,
      });
    });

    // Switch to Week -> shows real week horizon tasks & opens Sunday Reset drawer with Close button (not Back to Chat)
    fireEvent.click(screen.getByText('Week'));
    expect(screen.getByText(/This Week: Events by Kind/i)).toBeInTheDocument();
    expect(screen.getAllByText('Weekly YouTube batch shoot').length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole('button', { name: /Sunday Reset/i }));
    expect(await screen.findByText(/Sunday Reset · Weekly Review/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();

    // Switch to Month -> shows real month horizon tasks and dynamic year
    fireEvent.click(screen.getByText('Month'));
    expect(screen.getByText(/Active Target-Month Milestones/i)).toBeInTheDocument();
    expect(screen.getByText('December Play Store launch milestone')).toBeInTheDocument();

    // Switch to 2027 Year -> 52w matrix + Polar Wheel + 2027 IN NUMBERS + Weekly Mentor Letter
    fireEvent.click(screen.getByText('2027'));
    expect(screen.getByText(/52-Week Energy Matrix/i)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /balance wheel/i })).toBeInTheDocument();
    expect(screen.getByText('2027 IN NUMBERS')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText(/Ship AI Gym Mentor Play Store screenshots/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Let Jarvis plan it/i }));
    expect(onAskJarvis).toHaveBeenCalledWith(expect.stringContaining('Weekly Mentor Letter'));
  });

  it('enforces Retry Job on dead_letter_job (P2-07) and excludes time-blocked tasks from Unscheduled (P2-03)', async () => {
    const onRetryJob = vi.fn();
    render(
      <>
        <ApprovalGuardrailDrawer
          visible
          item={{
            id: 'job-dl-1',
            kind: 'dead_letter_job',
            title: 'Nightly YouTube Analytics Pull',
            platform: 'youtube',
            projectId: null,
            previewBindingHash: null,
            waitingSinceMs: Date.now() - 120000,
            guardrailsPassed: 1,
            guardrailsTotal: 2,
            guardrailChecks: [
              { name: 'Budget check', passed: true, detail: 'Within cap' },
              { name: 'Execution health', passed: false, detail: 'Token refresh needed (HTTP 401)' },
            ],
          }}
          onClose={vi.fn()}
          onApprove={vi.fn()}
          onRetryJob={onRetryJob}
          onReject={vi.fn()}
        />
        <TodayHorizonBoard
          tasks={[
            { id: 't1', title: 'Priority 1', status: 'completed', executionOwner: 'human', priority: 'urgent' },
            { id: 't2', title: 'Priority 2', status: 'todo', executionOwner: 'human', priority: 'high' },
            { id: 't3', title: 'Priority 3', status: 'todo', executionOwner: 'human', priority: 'high' },
            {
              id: 't-eve',
              title: 'Evening Push Day Strength Session (50 min)',
              status: 'todo',
              executionOwner: 'human',
              priority: 'low',
              timeBlockStart: '19:00',
              departmentId: 'dept-life',
            },
          ]}
          habitsCompletedToday={2}
          habitsTotal={4}
          departmentNames={{ 'dept-life': 'Life & Health' }}
        />
      </>
    );

    // P2-07: Retry Job CTA shown instead of Approve on dead_letter_job
    const retryBtn = screen.getByRole('button', { name: /Retry Job/i });
    expect(retryBtn).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approve$/i })).not.toBeInTheDocument();
    fireEvent.click(retryBtn);
    await waitFor(() => expect(onRetryJob).toHaveBeenCalledTimes(1));

    // P2-03: Evening scheduled task appears ONLY once (in Evening bucket, NOT duplicated in Unscheduled)
    expect(screen.getAllByText('Evening Push Day Strength Session (50 min)')).toHaveLength(1);
    expect(screen.getByText(/Nothing parked in your unscheduled list/i)).toBeInTheDocument();
  });
});
