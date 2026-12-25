/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  adaptWorkloadForEnergy,
  assignTimeBucket,
  buildAutomationRoiWaterfall,
  buildOvernightClockGeometry,
  buildPolarBalanceWheel,
  buildProfitVsHatchedCostSeries,
  buildRollingWeeksHeatmap,
  buildSundayResetRollup,
  buildYearCountdownSparkline,
  buildYearInPixelsGrid,
  calculateDailyExecutionScore,
  calculateLaunchReadinessScore,
  calculateMountainClimbHabit,
  calculatePaceVelocityGauge,
  calculateReadinessScore,
  calculateShameFreeRecovery,
  computeOvernightWindow,
  formatJarvisSpokenBriefing,
  generateNarrativeVerdict,
  getHorizonDateBounds,
  humanizeEntityId,
  isTaskCompleted,
  normalizeLaunchCheckCategory,
  splitTasksByOwnerAndTop3,
  stripSpokenBrackets,
} from '@/common/ecosystem';
import type { EcoAppLaunchCheck, EcoHabit, EcoHabitLog, EcoRoiEntry, OvernightClockSegment } from '@/common/ecosystem';

describe('plannerRules', () => {
  it('computes 4-horizon bounds cleanly (today, ISO week, month, 2027)', () => {
    // 2026-12-25 is a Friday -> ISO week is Mon 2026-12-21 to Sun 2026-12-27
    expect(getHorizonDateBounds('today', '2026-12-25')).toMatchObject({
      startDateKey: '2026-12-25',
      endDateKey: '2026-12-25',
      totalDays: 1,
    });
    expect(getHorizonDateBounds('week', '2026-12-25')).toMatchObject({
      startDateKey: '2026-12-21',
      endDateKey: '2026-12-27',
      totalDays: 7,
    });
    expect(getHorizonDateBounds('month', '2027-02-14')).toMatchObject({
      startDateKey: '2027-02-01',
      endDateKey: '2027-02-28',
      totalDays: 28,
    });
    expect(getHorizonDateBounds('year_2027', '2027-02-14')).toMatchObject({
      startDateKey: '2027-01-01',
      endDateKey: '2027-12-31',
      totalDays: 365,
    });
  });

  it('enforces strict Top 3 cap, splits AI vs Human, and adapts to low Morning Energy', () => {
    const tasks = [
      {
        id: 't1',
        title: 'Approve release',
        status: 'todo',
        priority: 'urgent' as const,
        executionOwner: 'human' as const,
        timeBlockStart: '09:30',
      },
      {
        id: 't2',
        title: 'Record script',
        status: 'todo',
        priority: 'high' as const,
        executionOwner: 'human' as const,
        timeBlockStart: '14:00',
      },
      {
        id: 't3',
        title: 'Draft client outline',
        status: 'todo',
        priority: 'medium' as const,
        executionOwner: 'shared' as const,
        timeBlockStart: '18:30',
      },
      {
        id: 't4',
        title: 'Reply to comment',
        status: 'todo',
        priority: 'low' as const,
        executionOwner: 'human' as const,
        estimatedMinutes: 10,
      },
      {
        id: 't5',
        title: 'Deep refactor',
        status: 'todo',
        priority: 'low' as const,
        executionOwner: 'human' as const,
        estimatedMinutes: 60,
      },
      {
        id: 't6',
        title: 'Generate IG carousel',
        status: 'todo',
        priority: 'high' as const,
        executionOwner: 'ai' as const,
      },
    ];

    const normal = splitTasksByOwnerAndTop3(tasks, { energyPct: 80 });
    expect(normal.effectiveTop3Cap).toBe(3);
    expect(normal.humanTop3.map((t) => t.id)).toEqual(['t1', 't2', 't3']);
    expect(normal.humanQuickWins.map((t) => t.id)).toEqual(['t4']);
    expect(normal.humanLater.map((t) => t.id)).toEqual(['t5']);
    expect(normal.aiAutonomous.map((t) => t.id)).toEqual(['t6']);
    expect(normal.buckets.morning.map((t) => t.id)).toEqual(['t1']);
    expect(normal.buckets.afternoon.map((t) => t.id)).toEqual(['t2']);
    expect(normal.buckets.evening.map((t) => t.id)).toEqual(['t3']);

    const lowEnergy = splitTasksByOwnerAndTop3(tasks, { energyPct: 20 });
    expect(adaptWorkloadForEnergy(20)).toMatchObject({
      mode: 'recovery',
      recommendedTop3Cap: 1,
      shiftDelegatableToAi: true,
    });
    expect(lowEnergy.effectiveTop3Cap).toBe(1);
    expect(lowEnergy.humanTop3).toHaveLength(1);
    expect(lowEnergy.suggestedDelegations.map((t) => t.id)).toEqual(['t3']);
    expect(assignTimeBucket('11:45')).toBe('morning');
    expect(assignTimeBucket(null)).toBe('unscheduled');
  });

  it('calculates 80/20 Daily Execution Score, 2027 countdown sparkline, and Sunday Reset rollup', () => {
    const score = calculateDailyExecutionScore({ top3Completed: 2, top3Total: 3, habitsCompleted: 4, habitsTotal: 4 });
    // round(2/3 * 80) = 53 + 20 = 73
    expect(score.top3Contribution).toBe(53);
    expect(score.habitsContribution).toBe(20);
    expect(score.score).toBe(73);
    expect(score.band).toBe('solid');

    const countdown = buildYearCountdownSparkline('2027-01-10', 2027, { '2027-01-01': 80, '2027-01-02': 90 });
    expect(countdown.daysElapsed).toBe(10);
    expect(countdown.daysLeft).toBe(355);
    expect(countdown.weeksLeft).toBe(51);
    expect(countdown.sparkline).toHaveLength(52);
    expect(countdown.sparkline[0].score).toBe(85);
    expect(countdown.footerLabel).toContain('2027 · 355 days left');

    const sunday = buildSundayResetRollup({
      weekStartDate: '2026-12-21',
      weekEndDate: '2026-12-27',
      tasks: [
        { id: '1', title: 'A', status: 'done', executionOwner: 'human' },
        { id: '2', title: 'B', status: 'done', executionOwner: 'ai' },
        { id: '3', title: 'C', status: 'todo', executionOwner: 'human' },
      ],
      habits: [
        {
          id: 'h1',
          departmentId: 'dept-life',
          projectId: null,
          goalId: null,
          appId: null,
          externalSheetId: null,
          name: 'Gym',
          category: 'Health',
          cadence: 'daily',
          targetValue: null,
          targetUnit: null,
          targetPerWeek: 5,
          active: true,
          colorToken: null,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      habitLogs: [
        {
          id: 'l1',
          habitId: 'h1',
          dateKey: '2026-12-21',
          completed: true,
          value: 1,
          unit: null,
          notes: null,
          source: 'aionui',
          syncId: 's1',
          updatedAt: 0,
        },
        {
          id: 'l2',
          habitId: 'h1',
          dateKey: '2026-12-22',
          completed: true,
          value: 1,
          unit: null,
          notes: null,
          source: 'aionui',
          syncId: 's2',
          updatedAt: 0,
        },
        {
          id: 'l3',
          habitId: 'h1',
          dateKey: '2026-12-24',
          completed: true,
          value: 1,
          unit: null,
          notes: null,
          source: 'aionui',
          syncId: 's3',
          updatedAt: 0,
        },
        {
          id: 'l4',
          habitId: 'h1',
          dateKey: '2026-12-25',
          completed: true,
          value: 1,
          unit: null,
          notes: null,
          source: 'aionui',
          syncId: 's4',
          updatedAt: 0,
        },
      ],
      healthLogs: [
        {
          dateKey: '2026-12-24',
          exerciseMinutes: 160,
          steps: 9500,
          activeCalories: 400,
          sleepHours: 7.5,
          waterGlasses: 8,
          moodScore: 4,
          energyScore: 4,
          stressScore: 2,
          emotionTags: [],
          journalNote: null,
          source: 'aionui',
          syncId: 'hl1',
          updatedAt: 0,
        },
      ],
      workouts: [],
    });

    expect(sunday.taskCompletionPct).toBe(67);
    expect(sunday.habitCompletionPct).toBe(80);
    expect(sunday.totalExerciseMinutes).toBe(160);

    // P1-08: 'completed' status counts identically to 'done'
    expect(isTaskCompleted('completed')).toBe(true);
    expect(isTaskCompleted('done')).toBe(true);
    expect(isTaskCompleted('todo')).toBe(false);
    const completedRollup = buildSundayResetRollup({
      weekStartDate: '2026-12-21',
      weekEndDate: '2026-12-27',
      tasks: [
        { id: '1', title: 'A', status: 'completed', executionOwner: 'human' },
        { id: '2', title: 'B', status: 'done', executionOwner: 'ai' },
        { id: '3', title: 'C', status: 'in_progress', executionOwner: 'human' },
      ],
      habits: [],
      habitLogs: [],
      healthLogs: [],
      workouts: [],
    });
    expect(completedRollup.taskCompletionPct).toBe(67);

    // P2-04: raw dept-* and goal-* IDs humanize cleanly
    expect(humanizeEntityId('dept-youtube', { 'dept-youtube': 'YouTube Empire' })).toBe('YouTube Empire');
    expect(humanizeEntityId('dept-youtube')).toBe('YouTube');
    expect(humanizeEntityId('goal-life-2027')).toBe('Life 2027');

    // P2-09: 'distribution' category maps into Launch Marketing rubric bucket
    expect(normalizeLaunchCheckCategory('distribution')).toBe('marketing');
    const readiness = calculateLaunchReadinessScore([
      {
        id: 'c1',
        productId: 'p1',
        category: 'distribution',
        label: 'Play Store listing live',
        weight: 1,
        completed: true,
        evidenceUrl: null,
        updatedAt: 0,
      },
    ]);
    const marketingBucket = readiness.breakdown.find((b) => b.category === 'marketing');
    expect(marketingBucket?.completedChecks).toBe(1);
    expect(marketingBucket?.totalChecks).toBe(1);
    expect(sunday.wins.length).toBeGreaterThanOrEqual(2);
  });
});

describe('briefingRules', () => {
  it('computes overnight window, Kestrel radial clock geometry, verdict, and strictly bracket-free TTS', () => {
    const nowMs = Date.parse('2026-12-25T07:00:00Z');
    const lastNight = Date.parse('2026-12-24T22:30:00Z');
    const win = computeOvernightWindow(nowMs, lastNight);
    expect(win.usedFallback).toBe(false);
    expect(win.durationHours).toBe(8.5);

    const fallbackWin = computeOvernightWindow(nowMs, null);
    expect(fallbackWin.usedFallback).toBe(true);
    expect(fallbackWin.durationHours).toBe(14);

    const segments: OvernightClockSegment[] = [
      {
        id: 's1',
        departmentId: 'dept-yt',
        departmentName: 'YouTube',
        agentName: 'Script Agent',
        category: 'youtube',
        title: 'Drafted AI Gym Mentor reel script',
        status: 'auto_completed',
        startedAt: Date.parse('2026-12-25T00:00:00Z'),
        endedAt: Date.parse('2026-12-25T01:30:00Z'),
        runId: 'run-1',
        artifactPath: '/tmp/script.md',
        costUsd: 0.42,
      },
      {
        id: 's2',
        departmentId: 'dept-fl',
        departmentName: 'Freelance',
        agentName: 'Proposal Agent',
        category: 'freelance',
        title: 'Drafted Upwork Flutter proposal',
        status: 'waiting_approval',
        startedAt: Date.parse('2026-12-25T03:00:00Z'),
        endedAt: Date.parse('2026-12-25T03:20:00Z'),
        runId: 'run-2',
        artifactPath: null,
        costUsd: 0.18,
      },
    ];

    const clock = buildOvernightClockGeometry(segments, win.startMs, win.endMs);
    expect(clock.rings).toHaveLength(2);
    expect(clock.arcs).toHaveLength(2);
    expect(clock.counts.autoCompleted).toBe(1);
    expect(clock.counts.waitingApproval).toBe(1);
    expect(clock.arcs[0].sweepDeg).toBeGreaterThan(0);

    const verdict = generateNarrativeVerdict({
      autoActionsCount: 4,
      waitingApprovalsCount: 2,
      alertsCount: 0,
      overnightSpendUsd: 1.35,
      nightlyBudgetUsd: 5.0,
      yesterdayGymMinutes: 55,
      yesterdaySteps: 9120,
      yesterdayHabitsCompleted: 18,
      yesterdayHabitsTotal: 20,
      yesterdayMoodScore: 4,
    });
    expect(verdict.tone).toBe('action_needed');
    expect(verdict.headline).toContain('4 jobs');
    expect(verdict.headline).toContain('2 items');

    // Bracket-free TTS enforcement (must NEVER contain (), [], or {})
    expect(stripSpokenBrackets('Hello (internal note) [meta] {json} world!')).toBe('Hello world!');
    const spoken = formatJarvisSpokenBriefing({
      kind: 'morning',
      verdictHeadline: 'Overnight agents completed 4 jobs (YouTube + IG) [ok] {cap 5}.',
      autoActionsCount: 4,
      waitingApprovalsCount: 2,
      alertsCount: 0,
      overnightSpendUsd: 1.35,
      nightlyBudgetUsd: 5.0,
      yesterdayGymMinutes: 55,
      yesterdaySteps: 9120,
      yesterdayHabitsCompleted: 18,
      yesterdayHabitsTotal: 20,
      humanPlanTaskIds: ['h1', 'h2', 'h3'],
      aiPlanTaskIds: ['a1', 'a2'],
    });
    expect(spoken).not.toMatch(/[()[\]{}]/);
    expect(spoken).not.toContain('YouTube + IG');
    expect(spoken).toContain('Good morning.');
    expect(spoken).toContain('1.35 dollars');
  });
});

describe('dashboardMetrics', () => {
  it('computes 220deg Pace Velocity Gauge, 0-100 App Launch-Readiness Rubric, ROI Waterfall & Profit vs Hatched Cost', () => {
    const pace = calculatePaceVelocityGauge({ current: 18, target: 30, elapsedDays: 15, totalDays: 30 });
    expect(pace.percentOfTarget).toBe(60);
    expect(pace.paceStatus).toBe('ahead');
    expect(pace.neededPerDay).toBe(0.8);
    expect(pace.projectedAtThisPace).toBe(36);
    expect(pace.gaugeSweepDeg).toBe(220);
    expect(pace.gaugeFillDeg).toBeCloseTo(132, 1);

    const checks: EcoAppLaunchCheck[] = [
      {
        id: 'c1',
        productId: 'p1',
        category: 'features',
        label: 'Offline sync',
        weight: 2,
        completed: true,
        evidenceUrl: null,
        updatedAt: 0,
      },
      {
        id: 'c2',
        productId: 'p1',
        category: 'qa',
        label: 'Crash-free tests',
        weight: 1,
        completed: true,
        evidenceUrl: null,
        updatedAt: 0,
      },
      {
        id: 'c3',
        productId: 'p1',
        category: 'store',
        label: 'Play Store screenshots',
        weight: 1,
        completed: false,
        evidenceUrl: null,
        updatedAt: 0,
      },
      {
        id: 'c4',
        productId: 'p1',
        category: 'analytics',
        label: 'Firebase events',
        weight: 1,
        completed: true,
        evidenceUrl: null,
        updatedAt: 0,
      },
      {
        id: 'c5',
        productId: 'p1',
        category: 'marketing',
        label: 'Launch reel',
        weight: 1,
        completed: true,
        evidenceUrl: null,
        updatedAt: 0,
      },
      {
        id: 'c6',
        productId: 'p1',
        category: 'infra',
        label: 'Signed AAB build',
        weight: 1,
        completed: true,
        evidenceUrl: null,
        updatedAt: 0,
      },
    ];
    const readiness = calculateLaunchReadinessScore(checks);
    expect(readiness.score).toBe(80);
    expect(readiness.readyForLaunch).toBe(false);
    expect(readiness.singleBottleneck).toMatchObject({
      category: 'store',
      missingImpactPoints: 20,
      nextActionLabel: 'Play Store screenshots',
    });
    expect(readiness.coachingCallout).toContain('Play Store screenshots');

    const roiEntries: EcoRoiEntry[] = [
      {
        id: 'r1',
        departmentId: 'Freelance',
        projectId: null,
        label: 'Flutter App Client',
        kind: 'revenue',
        amount: 1200,
        currency: 'USD',
        dateKey: '2026-12-20',
        notes: null,
        createdAt: 0,
      },
      {
        id: 'r2',
        departmentId: 'YouTube',
        projectId: null,
        label: 'AdSense',
        kind: 'revenue',
        amount: 300,
        currency: 'USD',
        dateKey: '2026-12-22',
        notes: null,
        createdAt: 0,
      },
      {
        id: 'r3',
        departmentId: 'Infra',
        projectId: null,
        label: 'Domain + API',
        kind: 'cost',
        amount: 50,
        currency: 'USD',
        dateKey: '2026-12-21',
        notes: null,
        createdAt: 0,
      },
    ];
    const waterfall = buildAutomationRoiWaterfall(roiEntries, [{ dateKey: '2026-12-24', costUsd: 25 }], {
      windowDays: 30,
      referenceDateKey: '2026-12-25',
    });
    expect(waterfall.totalRevenueUsd).toBe(1500);
    expect(waterfall.totalAiCostUsd).toBe(25);
    expect(waterfall.totalOtherCostUsd).toBe(50);
    expect(waterfall.netImpactUsd).toBe(1425);
    expect(waterfall.roiMultiple).toBe(20);
    expect(waterfall.steps[waterfall.steps.length - 1]).toMatchObject({ kind: 'net_total', endValue: 1425 });

    const monthly = buildProfitVsHatchedCostSeries(
      roiEntries,
      { '2026-12': 25 },
      { months: 3, referenceDateKey: '2026-12-25' }
    );
    expect(monthly).toHaveLength(3);
    expect(monthly[2]).toMatchObject({
      monthKey: '2026-12',
      grossRevenueUsd: 1500,
      hatchedAiCostUsd: 25,
      hatchedOtherCostUsd: 50,
      solidProfitUsd: 1425,
    });
  });
});

describe('habitHealthRules', () => {
  it('enforces non-punitive Mountain Climb (miss a day, stay put — never slide back)', () => {
    const habit: EcoHabit = {
      id: 'h-med',
      departmentId: 'dept-life',
      projectId: null,
      goalId: 'goal-2027-calm',
      appId: 'habit_tracker',
      externalSheetId: null,
      name: 'Meditation',
      category: 'Mind',
      cadence: 'daily',
      targetValue: 15,
      targetUnit: 'min',
      targetPerWeek: 7,
      active: true,
      colorToken: null,
      createdAt: 0,
      updatedAt: 0,
    };
    const logs: EcoHabitLog[] = [
      {
        id: '1',
        habitId: 'h-med',
        dateKey: '2026-12-20',
        completed: true,
        value: 15,
        unit: 'min',
        notes: null,
        source: 'aionui',
        syncId: 's1',
        updatedAt: 0,
      },
      {
        id: '2',
        habitId: 'h-med',
        dateKey: '2026-12-21',
        completed: true,
        value: 15,
        unit: 'min',
        notes: null,
        source: 'aionui',
        syncId: 's2',
        updatedAt: 0,
      },
      {
        id: '3',
        habitId: 'h-med',
        dateKey: '2026-12-22',
        completed: true,
        value: 15,
        unit: 'min',
        notes: null,
        source: 'aionui',
        syncId: 's3',
        updatedAt: 0,
      },
      // Missed Dec 23 and Dec 24!
    ];

    const onDay3 = calculateMountainClimbHabit(habit, logs, '2026-12-22');
    const afterTwoMissedDays = calculateMountainClimbHabit(habit, logs, '2026-12-24');
    expect(onDay3.altitudeSteps).toBe(3);
    expect(afterTwoMissedDays.altitudeSteps).toBe(3); // Stayed put — NEVER slid back!
    expect(afterTwoMissedDays.lastAction).toBe('held_ground');
    expect(afterTwoMissedDays.goalId).toBe('goal-2027-calm');

    const recovery = calculateShameFreeRecovery([{ dateKey: '2026-12-23', slipped: true }], '2026-12-20', '2026-12-25');
    expect(recovery.totalTrackedDays).toBe(6);
    expect(recovery.totalCleanDays).toBe(5);
    expect(recovery.cleanRatePct).toBe(83);
    expect(recovery.longestCleanSpan).toBe(3);
    expect(recovery.currentCleanSpan).toBe(2);
  });

  it('builds 38w/52w heatmaps, 12x31 Year-in-Pixels, Polar Balance Wheel, and Readiness Score', () => {
    const h38 = buildRollingWeeksHeatmap({ '2026-12-25': 10, '2026-12-24': 5 }, 38, '2026-12-25');
    expect(h38.cells).toHaveLength(38 * 7);
    expect(h38.cells[h38.cells.length - 1]).toMatchObject({ dateKey: '2026-12-25', level: 4 });

    const h52 = buildRollingWeeksHeatmap({ '2027-12-31': 8 }, 52, '2027-12-31');
    expect(h52.cells).toHaveLength(52 * 7);

    const pixels = buildYearInPixelsGrid({ '2027-02-28': 5 }, 2027);
    expect(pixels.rows).toHaveLength(12);
    expect(pixels.rows[0]).toHaveLength(31);
    expect(pixels.rows[1][27]).toMatchObject({ dateKey: '2027-02-28', valid: true, level: 4 });
    expect(pixels.rows[1][28]).toMatchObject({ dateKey: null, valid: false }); // 2027 is not a leap year

    const wheel = buildPolarBalanceWheel([
      { id: 'health', label: 'Health', currentScore: 84, previousScore: 76 },
      { id: 'apps', label: 'Apps', currentScore: 78, previousScore: 70 },
      { id: 'yt', label: 'YouTube', currentScore: 62, previousScore: 68 },
      { id: 'freelance', label: 'Freelance', currentScore: 90, previousScore: 80 },
      { id: 'mind', label: 'Mind', currentScore: 72, previousScore: 72 },
    ]);
    expect(wheel.slices).toHaveLength(5);
    expect(wheel.strongestPillar?.id).toBe('freelance');
    expect(wheel.weakestPillar?.id).toBe('yt');
    expect(wheel.slices[2].delta).toBe(-6);

    const readiness = calculateReadinessScore({
      sleepHours: 7.6,
      exerciseMinutes: 45,
      steps: 8500,
      moodScore: 4,
      energyScore: 5,
      stressScore: 2,
      habitsRatio: 0.9,
    });
    expect(readiness.score).toBeGreaterThanOrEqual(85);
    expect(readiness.band).toBe('optimal');
  });
});
