/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  buildPolarBalanceWheel,
  buildRollingWeeksHeatmap,
  buildSundayResetRollup,
  calculateMountainClimbHabit,
  calculateReadinessScore,
  calculateShameFreeRecovery,
  getHorizonDateBounds,
  type MountainClimbHabitStatus,
  type PolarBalanceWheelResult,
  type PolarPillarInput,
  type ReadinessScoreResult,
  type RollingWeeksHeatmap,
  type ShameFreeRecoveryStats,
  type SundayResetRollup,
} from '@/common/ecosystem';
import type { EcoHabit, EcoHabitLog, EcoHealthDailyLog, EcoStepsDaily } from '@/common/ecosystem/types';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { EcosystemRepository } from './ecosystemRepository';

const ABSTINENCE_STATE_KEY = 'aionui:eco-abstinence-trackers';
const MEDICINE_STATE_KEY_PREFIX = 'aionui:eco-medicine-log:';

export type AbstinenceTrackerRecord = {
  id: string;
  label: string;
  startDateKey: string;
  slipDates: string[];
};

export type DailyCheckinInput = {
  dateKey?: string;
  moodScore?: number | null;
  energyScore?: number | null;
  stressScore?: number | null;
  sleepHours?: number | null;
  waterGlasses?: number;
  exerciseMinutes?: number;
  steps?: number;
  stepsGoal?: number;
  emotionTags?: string[];
  journalNote?: string | null;
  medicinesTaken?: string[];
  source?: string;
};

export type WeeklyMentorLetterContext = {
  weekStartDate: string;
  weekEndDate: string;
  generatedAt: number;
  headline: string;
  rollup: SundayResetRollup;
  balanceWheel: PolarBalanceWheelResult;
  habitHighlights: Array<{ name: string; altitudeSteps: number; completionRate30dPct: number; goalId: string | null }>;
  letterMarkdown: string;
  recommendedNextWeekActions: string[];
};

export type LifeHealthDashboardPayload = {
  dateKey: string;
  todayHealth: EcoHealthDailyLog | null;
  todaySteps: EcoStepsDaily | null;
  readiness: ReadinessScoreResult;
  habits: MountainClimbHabitStatus[];
  abstinence: Array<AbstinenceTrackerRecord & { stats: ShameFreeRecoveryStats }>;
  medicinesTakenToday: string[];
  heatmap38w: RollingWeeksHeatmap;
  recentWorkoutsCount7d: number;
};

function todayDateKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function tableExists(db: ISqliteDriver, name: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1").get(name));
}

function readJsonState<T>(db: ISqliteDriver, key: string, fallback: T): T {
  if (!tableExists(db, 'org_state')) return fallback;
  const row = db.prepare('SELECT value FROM org_state WHERE key = ?').get(key) as { value?: string } | undefined;
  if (!row?.value) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

function writeJsonState(db: ISqliteDriver, key: string, payload: unknown, nowMs: number): void {
  if (!tableExists(db, 'org_state')) return;
  db.prepare(
    `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, JSON.stringify(payload), nowMs);
}

export class HabitHealthService {
  private readonly customRepo?: EcosystemRepository;

  constructor(repo?: EcosystemRepository) {
    this.customRepo = repo;
  }

  private get repo(): EcosystemRepository {
    return this.customRepo ?? EcosystemRepository.getInstance();
  }

  /**
   * Lists all active habits paired with non-punitive Mountain Climb progress & goal-lineage IDs.
   */
  async listMountainHabits(referenceDateKey = todayDateKey()): Promise<MountainClimbHabitStatus[]> {
    const [habits, logs] = await Promise.all([this.repo.listHabits(false), this.repo.listHabitLogs({})]);
    return habits.map((habit) => calculateMountainClimbHabit(habit, logs, referenceDateKey));
  }

  /**
   * Logs a habit completion and, when linked to an `org_goals` row via `goalId`,
   * increments that parent goal's `metric_current` monotonically.
   */
  async logHabitCompletion(input: {
    habitId: string;
    dateKey?: string;
    completed: boolean;
    value?: number | null;
    unit?: string | null;
    notes?: string | null;
    source?: string;
  }): Promise<{ log: EcoHabitLog; climb: MountainClimbHabitStatus | null; goalIncremented: boolean }> {
    const dateKey = input.dateKey ?? todayDateKey();
    const existingLogs = await this.repo.listHabitLogs({
      habitId: input.habitId,
      fromDate: dateKey,
      toDate: dateKey,
    });
    const wasAlreadyCompleted = existingLogs.some((l) => l.completed);

    const log = await this.repo.upsertHabitLog({
      habitId: input.habitId,
      dateKey,
      completed: input.completed,
      value: input.value ?? (input.completed ? 1 : 0),
      unit: input.unit ?? null,
      notes: input.notes ?? null,
      source: input.source ?? 'aionui',
    });

    const habit = await this.repo.findHabitByNameOrId(input.habitId);
    let goalIncremented = false;

    if (habit?.goalId && input.completed && !wasAlreadyCompleted) {
      const db = await this.repo.getDriver();
      if (tableExists(db, 'org_goals')) {
        const delta = input.value && input.value > 0 ? input.value : 1;
        const res = db
          .prepare('UPDATE org_goals SET metric_current = COALESCE(metric_current, 0) + ? WHERE id = ?')
          .run(delta, habit.goalId);
        goalIncremented = res.changes > 0;
      }
    }

    const allHabitLogs = habit ? await this.repo.listHabitLogs({ habitId: habit.id }) : [];
    const climb = habit ? calculateMountainClimbHabit(habit, allHabitLogs, dateKey) : null;

    return { log, climb, goalIncremented };
  }

  /**
   * Records a daily Life & Health check-in (mood 1-5, energy, stress, sleep, water, exercise, steps, medicine)
   * and returns the updated daily record with a live Readiness Score.
   */
  async recordDailyCheckin(input: DailyCheckinInput): Promise<{
    health: EcoHealthDailyLog;
    steps: EcoStepsDaily | null;
    medicinesTaken: string[];
    readiness: ReadinessScoreResult;
  }> {
    const nowMs = Date.now();
    const dateKey = input.dateKey ?? todayDateKey(nowMs);
    const existing = await this.repo.getHealthDailyLog(dateKey);

    const health = await this.repo.upsertHealthDailyLog({
      dateKey,
      exerciseMinutes: input.exerciseMinutes ?? existing?.exerciseMinutes ?? 0,
      steps: input.steps ?? existing?.steps ?? 0,
      activeCalories: existing?.activeCalories ?? 0,
      sleepHours: input.sleepHours !== undefined ? input.sleepHours : (existing?.sleepHours ?? null),
      waterGlasses: input.waterGlasses ?? existing?.waterGlasses ?? 0,
      moodScore: input.moodScore !== undefined ? input.moodScore : (existing?.moodScore ?? null),
      energyScore: input.energyScore !== undefined ? input.energyScore : (existing?.energyScore ?? null),
      stressScore: input.stressScore !== undefined ? input.stressScore : (existing?.stressScore ?? null),
      emotionTags: input.emotionTags ?? existing?.emotionTags ?? [],
      journalNote: input.journalNote !== undefined ? input.journalNote : (existing?.journalNote ?? null),
      source: input.source ?? 'aionui',
      updatedAt: nowMs,
    });

    let stepsRecord = await this.repo.getStepsDaily(dateKey);
    if (input.steps !== undefined) {
      stepsRecord = await this.repo.upsertStepsDaily({
        dateKey,
        steps: input.steps,
        goalSteps: input.stepsGoal ?? stepsRecord?.goalSteps ?? 8000,
        distanceKm: stepsRecord?.distanceKm ?? Number((input.steps * 0.00075).toFixed(2)),
        activeMinutes: input.exerciseMinutes ?? stepsRecord?.activeMinutes ?? 0,
        calories: stepsRecord?.calories ?? Math.round(input.steps * 0.04),
        hourlySteps: stepsRecord?.hourlySteps ?? [],
        sourceDevice: input.source ?? 'aionui',
        updatedAt: nowMs,
      });
    }

    const db = await this.repo.getDriver();
    let medicinesTaken = readJsonState<string[]>(db, `${MEDICINE_STATE_KEY_PREFIX}${dateKey}`, []);
    if (input.medicinesTaken) {
      medicinesTaken = Array.from(new Set(input.medicinesTaken.map((m) => m.trim()).filter(Boolean)));
      writeJsonState(db, `${MEDICINE_STATE_KEY_PREFIX}${dateKey}`, medicinesTaken, nowMs);
    }

    const [habits, todayLogs] = await Promise.all([
      this.repo.listHabits(false),
      this.repo.listHabitLogs({ fromDate: dateKey, toDate: dateKey }),
    ]);
    const habitsRatio = habits.length > 0 ? todayLogs.filter((l) => l.completed).length / habits.length : null;

    const readiness = calculateReadinessScore({
      sleepHours: health.sleepHours,
      exerciseMinutes: health.exerciseMinutes,
      steps: Math.max(health.steps, stepsRecord?.steps ?? 0),
      stepsGoal: stepsRecord?.goalSteps ?? 8000,
      moodScore: health.moodScore,
      energyScore: health.energyScore,
      stressScore: health.stressScore,
      habitsRatio,
    });

    return { health, steps: stepsRecord, medicinesTaken, readiness };
  }

  /**
   * Creates or updates a shame-free abstinence/recovery tracker (optionally recording a slip date).
   */
  async recordAbstinenceEvent(input: {
    id: string;
    label: string;
    startDateKey: string;
    slippedDateKey?: string;
    referenceDateKey?: string;
  }): Promise<AbstinenceTrackerRecord & { stats: ShameFreeRecoveryStats }> {
    const db = await this.repo.getDriver();
    const list = readJsonState<AbstinenceTrackerRecord[]>(db, ABSTINENCE_STATE_KEY, []);
    const existing = list.find((t) => t.id === input.id);
    const slipSet = new Set(existing?.slipDates ?? []);
    if (input.slippedDateKey) slipSet.add(input.slippedDateKey);

    const updated: AbstinenceTrackerRecord = {
      id: input.id,
      label: input.label,
      startDateKey: existing?.startDateKey ?? input.startDateKey,
      slipDates: Array.from(slipSet).toSorted(),
    };
    const nextList = existing ? list.map((t) => (t.id === input.id ? updated : t)) : [...list, updated];
    writeJsonState(db, ABSTINENCE_STATE_KEY, nextList, Date.now());

    const refDate = input.referenceDateKey ?? todayDateKey();
    const stats = calculateShameFreeRecovery(
      updated.slipDates.map((d) => ({ dateKey: d, slipped: true })),
      updated.startDateKey,
      refDate
    );
    return { ...updated, stats };
  }

  /**
   * Aggregates the complete Life & Health visual cockpit payload (Readiness, Mountain Climb habits,
   * 38-week heatmap, abstinence counters, medicines, and 7-day workouts).
   */
  async getLifeHealthDashboard(referenceDateKey = todayDateKey()): Promise<LifeHealthDashboardPayload> {
    const db = await this.repo.getDriver();
    const weekAgo = new Date(Date.parse(`${referenceDateKey}T00:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10);

    const [todayHealth, todaySteps, habits, allLogs, allHealthLogs, recentWorkouts] = await Promise.all([
      this.repo.getHealthDailyLog(referenceDateKey),
      this.repo.getStepsDaily(referenceDateKey),
      this.repo.listHabits(false),
      this.repo.listHabitLogs({}),
      this.repo.listHealthDailyLogs(),
      this.repo.listWorkouts(weekAgo, referenceDateKey, 200),
    ]);

    const mountainHabits = habits.map((h) => calculateMountainClimbHabit(h, allLogs, referenceDateKey));
    const todayCompleted = mountainHabits.filter((h) => h.completedToday).length;
    const habitsRatio = habits.length > 0 ? todayCompleted / habits.length : null;

    const readiness = calculateReadinessScore({
      sleepHours: todayHealth?.sleepHours ?? null,
      exerciseMinutes: todayHealth?.exerciseMinutes ?? 0,
      steps: Math.max(todayHealth?.steps ?? 0, todaySteps?.steps ?? 0),
      stepsGoal: todaySteps?.goalSteps ?? 8000,
      moodScore: todayHealth?.moodScore ?? null,
      energyScore: todayHealth?.energyScore ?? null,
      stressScore: todayHealth?.stressScore ?? null,
      habitsRatio,
    });

    const activityByDate: Record<string, number> = {};
    for (const log of allLogs) {
      if (log.completed) activityByDate[log.dateKey] = (activityByDate[log.dateKey] ?? 0) + 1;
    }
    for (const h of allHealthLogs) {
      if (h.exerciseMinutes > 0) activityByDate[h.dateKey] = (activityByDate[h.dateKey] ?? 0) + 2;
    }
    const heatmap38w = buildRollingWeeksHeatmap(activityByDate, 38, referenceDateKey);

    const rawAbstinence = readJsonState<AbstinenceTrackerRecord[]>(db, ABSTINENCE_STATE_KEY, []);
    const abstinence = rawAbstinence.map((t) => ({
      ...t,
      stats: calculateShameFreeRecovery(
        t.slipDates.map((d) => ({ dateKey: d, slipped: true })),
        t.startDateKey,
        referenceDateKey
      ),
    }));

    const medicinesTakenToday = readJsonState<string[]>(db, `${MEDICINE_STATE_KEY_PREFIX}${referenceDateKey}`, []);
    const uniqueWorkoutSessions = new Set(recentWorkouts.map((w) => w.workoutSyncId)).size;

    return {
      dateKey: referenceDateKey,
      todayHealth,
      todaySteps,
      readiness,
      habits: mountainHabits,
      abstinence,
      medicinesTakenToday,
      heatmap38w,
      recentWorkoutsCount7d: uniqueWorkoutSessions,
    };
  }

  /**
   * Builds the Sunday Reset weekly rollup and structured AI Weekly Mentor Letter context.
   */
  async buildWeeklyMentorLetterContext(referenceDateKey = todayDateKey()): Promise<WeeklyMentorLetterContext> {
    const bounds = getHorizonDateBounds('week', referenceDateKey);
    const db = await this.repo.getDriver();

    const tasks: Array<{ id: string; title: string; status: string; executionOwner: 'human' | 'ai' | 'shared' }> = [];
    if (tableExists(db, 'org_tasks')) {
      const rows = db
        .prepare('SELECT id, title, status, execution_owner FROM org_tasks ORDER BY updated_at DESC LIMIT 200')
        .all() as Array<Record<string, unknown>>;
      for (const r of rows) {
        tasks.push({
          id: String(r.id),
          title: String(r.title ?? 'Task'),
          status: String(r.status ?? 'todo'),
          executionOwner: (r.execution_owner as 'human' | 'ai' | 'shared' | null) ?? 'ai',
        });
      }
    }

    const [habits, habitLogs, healthLogs, workouts, socialChannels, appProducts, freelanceLeads] = await Promise.all([
      this.repo.listHabits(false),
      this.repo.listHabitLogs({ fromDate: bounds.startDateKey, toDate: bounds.endDateKey }),
      this.repo.listHealthDailyLogs(bounds.startDateKey, bounds.endDateKey),
      this.repo.listWorkouts(bounds.startDateKey, bounds.endDateKey, 200),
      this.repo.listSocialChannels(),
      this.repo.listAppProducts(),
      this.repo.listFreelanceLeads(),
    ]);

    const rollup = buildSundayResetRollup({
      weekStartDate: bounds.startDateKey,
      weekEndDate: bounds.endDateKey,
      tasks,
      habits,
      habitLogs,
      healthLogs,
      workouts,
    });

    const fitnessScore = Math.min(100, Math.round((rollup.totalExerciseMinutes / 180) * 100));
    const mindScore =
      rollup.averageMood !== null ? Math.round((rollup.averageMood / 5) * 100) : rollup.habitCompletionPct;
    const pillars: PolarPillarInput[] = [
      { id: 'execution', label: 'Execution', currentScore: rollup.taskCompletionPct, previousScore: 65 },
      { id: 'habits', label: 'Habits', currentScore: rollup.habitCompletionPct, previousScore: 60 },
      { id: 'fitness', label: 'Fitness', currentScore: fitnessScore, previousScore: 60 },
      { id: 'mind', label: 'Mind & Mood', currentScore: mindScore, previousScore: 70 },
      {
        id: 'growth',
        label: 'Growth & Hustles',
        currentScore: Math.min(100, (socialChannels.length + appProducts.length + freelanceLeads.length) * 15),
        previousScore: 50,
      },
    ];
    const balanceWheel = buildPolarBalanceWheel(pillars);

    const allLogs = await this.repo.listHabitLogs({});
    const habitHighlights = habits
      .map((h) => calculateMountainClimbHabit(h, allLogs, referenceDateKey))
      .toSorted((a, b) => b.altitudeSteps - a.altitudeSteps)
      .slice(0, 5)
      .map((h) => ({
        name: h.name,
        altitudeSteps: h.altitudeSteps,
        completionRate30dPct: h.completionRate30dPct,
        goalId: h.goalId,
      }));

    const recommendedNextWeekActions = [
      rollup.recommendedFocus,
      balanceWheel.weakestPillar
        ? `Lift ${balanceWheel.weakestPillar.label} (currently ${balanceWheel.weakestPillar.currentScore}/100) with one dedicated Top-3 block.`
        : 'Lock in three measurable outcomes for Monday morning.',
      'Confirm nightly autonomous budget cap and review pending drafts on Sunday evening.',
    ];

    const headline = `Week of ${bounds.startDateKey}: ${rollup.taskCompletionPct}% tasks, ${rollup.habitCompletionPct}% habits, ${rollup.totalExerciseMinutes} workout min.`;
    const letterMarkdown = [
      `# Weekly Mentor Letter (${bounds.startDateKey} to ${bounds.endDateKey})`,
      '',
      `**Executive Verdict:** ${headline}`,
      '',
      '## Key Wins',
      ...(rollup.wins.length ? rollup.wins.map((w) => `- ${w}`) : ['- Showed up and kept the system running.']),
      '',
      '## Friction & Bottlenecks',
      ...(rollup.bottlenecks.length
        ? rollup.bottlenecks.map((b) => `- ${b}`)
        : ['- No major blockers detected this week.']),
      '',
      '## Recommended Focus for Next Week',
      ...recommendedNextWeekActions.map((a) => `- ${a}`),
    ].join('\n');

    return {
      weekStartDate: bounds.startDateKey,
      weekEndDate: bounds.endDateKey,
      generatedAt: Date.now(),
      headline,
      rollup,
      balanceWheel,
      habitHighlights,
      letterMarkdown,
      recommendedNextWeekActions,
    };
  }
}

export const habitHealthService = new HabitHealthService();
