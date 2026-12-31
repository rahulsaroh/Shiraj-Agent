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
import { dailyCompanions } from '../lifeos/dailyCompanions';
import { EcosystemRepository } from './ecosystemRepository';

const ABSTINENCE_STATE_KEY = 'aionui:eco-abstinence-trackers';
const MEDICINE_STATE_KEY_PREFIX = 'aionui:eco-medicine-log:';
const BIOMETRICS_STATE_KEY = 'aionui:eco-health-biometrics-series';
const GYM_MENTOR_STATE_KEY = 'aionui:eco-gym-mentor-snapshot';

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

export type RecentHealthDayPoint = {
  dateKey: string;
  steps: number;
  exerciseMinutes: number;
  activeCalories: number;
  totalCalories: number;
  heartPoints: number;
  sleepHours: number | null;
  weightKg: number | null;
  bodyFatPct: number | null;
  bmi: number | null;
  leanMassKg: number | null;
  muscleMassKg: number | null;
  fatMassKg: number | null;
  restingHr: number | null;
  avgHr: number | null;
  maxHr: number | null;
  hrvMs: number | null;
};

export type BodyCompositionPoint = {
  dateKey: string;
  weightKg: number | null;
  bodyFatPct: number | null;
  bmi: number | null;
  leanMassKg: number | null;
  muscleMassKg: number | null;
  fatMassKg: number | null;
  subcutaneousFatPct?: number | null;
  visceralFat?: number | null;
  bodyWaterPct?: number | null;
  boneMassKg?: number | null;
  source?: string;
};

export type GymMentorMuscleRecovery = {
  muscle: string;
  fatiguePct: number;
  recoveryPct: number;
  status: 'recovered' | 'recovering' | 'fatigued';
  lastTrainedAt: string;
  hoursSinceTrained: number;
  setsLast7d: number;
};

export type GymMentorBodyMeasurement = {
  dateKey: string;
  weightKg?: number | null;
  bodyFatPct?: number | null;
  bmi?: number | null;
  leanMassKg?: number | null;
  muscleMassKg?: number | null;
  visceralFat?: number | null;
  neckCm?: number | null;
  chestCm?: number | null;
  shouldersCm?: number | null;
  armLeftCm?: number | null;
  armRightCm?: number | null;
  forearmLeftCm?: number | null;
  forearmRightCm?: number | null;
  waistCm?: number | null;
  waistNavalCm?: number | null;
  hipsCm?: number | null;
  thighLeftCm?: number | null;
  thighRightCm?: number | null;
  calfLeftCm?: number | null;
  calfRightCm?: number | null;
};

export type GymMentorWorkoutRecord = {
  syncId: string;
  dateKey: string;
  workoutName: string;
  kind: string;
  durationMinutes: number;
  totalExercises: number;
  totalSets: number;
  totalVolumeKg: number;
  caloriesBurned?: number | null;
  avgHr?: number | null;
  peakHr?: number | null;
  exercises?: Array<{
    exerciseName: string;
    primaryMuscle?: string;
    setsCount: number;
    totalReps: number;
    maxWeightKg: number;
    volumeKg: number;
    hasPr?: boolean;
  }>;
};

export type GymMentorDashboardSnapshot = {
  source: string;
  planName?: string | null;
  updatedAt?: string | null;
  summary: {
    workouts7d: number;
    workouts30d: number;
    totalSets30d: number;
    totalVolume30dKg: number;
    avgRecoveryPct: number;
    totalWorkoutsSynced: number;
    totalMeasurements: number;
    latestWeightKg?: number | null;
    latestBodyFatPct?: number | null;
    latestBmi?: number | null;
    latestLeanMassKg?: number | null;
  };
  muscleRecovery: GymMentorMuscleRecovery[];
  bodyMeasurements: GymMentorBodyMeasurement[];
  dailyTraining: Array<{
    dateKey: string;
    workoutsCount: number;
    exercisesCount: number;
    setsCount: number;
    volumeKg: number;
    durationMinutes: number;
    caloriesBurned?: number;
    avgHr?: number | null;
  }>;
  recentWorkouts: GymMentorWorkoutRecord[];
  topPrs: Array<{
    exerciseName: string;
    primaryMuscle?: string;
    bestWeightKg: number;
    bestReps: number;
    bestSetVolumeKg: number;
    dateKey: string;
  }>;
};

export type SyncedWorkoutSummary = {
  id: string;
  dateKey: string;
  workoutName: string;
  kind: string;
  durationMinutes: number;
  calories: number | null;
  distanceKm: number | null;
  avgHr: number | null;
  source: string;
};

export type LatestHealthBiometrics = {
  steps7dTotal: number;
  steps30dTotal: number;
  avgSteps7d: number;
  activeMinutes7dTotal: number;
  activeCalories7dTotal: number;
  totalCalories7dTotal: number;
  avgSleepHours: number | null;
  lastSleepHours: number | null;
  lastSleepDateKey: string | null;
  heightCm: number | null;
  weightKg: number | null;
  weightDateKey: string | null;
  bodyFatPct: number | null;
  bmi: number | null;
  leanMassKg: number | null;
  muscleMassKg: number | null;
  fatMassKg: number | null;
  visceralFat: number | null;
  bodyWaterPct: number | null;
  restingHr: number | null;
  avgHr: number | null;
  maxHr: number | null;
  hrvMs: number | null;
  totalSyncedDays: number;
  lastSyncedAt: number | null;
};

export type LifeHealthDashboardPayload = {
  dailySources: Awaited<ReturnType<typeof dailyCompanions>>;
  dateKey: string;
  todayHealth: EcoHealthDailyLog | null;
  todaySteps: EcoStepsDaily | null;
  readiness: ReadinessScoreResult;
  habits: MountainClimbHabitStatus[];
  abstinence: Array<AbstinenceTrackerRecord & { stats: ShameFreeRecoveryStats }>;
  medicinesTakenToday: string[];
  heatmap38w: RollingWeeksHeatmap;
  recentWorkoutsCount7d: number;
  recentDays: RecentHealthDayPoint[];
  bodyCompositionHistory: BodyCompositionPoint[];
  recentWorkouts: SyncedWorkoutSummary[];
  latestBiometrics: LatestHealthBiometrics;
  gymMentor: GymMentorDashboardSnapshot | null;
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
    const refMs = Date.parse(`${referenceDateKey}T00:00:00Z`);
    const weekAgo = new Date(refMs - 6 * 86400000).toISOString().slice(0, 10);
    const yearAgo = new Date(refMs - 364 * 86400000).toISOString().slice(0, 10);

    const [todayHealth, todaySteps, habits, allLogs, allHealthLogs, allStepsList, recentWorkouts, allRecentWorkouts] =
      await Promise.all([
        this.repo.getHealthDailyLog(referenceDateKey),
        this.repo.getStepsDaily(referenceDateKey),
        this.repo.listHabits(false),
        this.repo.listHabitLogs({}),
        this.repo.listHealthDailyLogs(),
        this.repo.listStepsDaily(yearAgo, referenceDateKey),
        this.repo.listWorkouts(weekAgo, referenceDateKey, 200),
        this.repo.listWorkouts(yearAgo, referenceDateKey, 200),
      ]);

    const root = tableExists(db, 'org_state')
      ? (db.prepare("SELECT value FROM org_state WHERE key = 'master_root'").get() as { value?: string } | undefined)
      : undefined;
    const sources = dailyCompanions(root?.value ?? '', {
      dateKey: referenceDateKey,
      habits,
      logs: allLogs,
      workouts: recentWorkouts,
      gymSnapshot: readJsonState<GymMentorDashboardSnapshot | null>(db, GYM_MENTOR_STATE_KEY, null),
    });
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
      let score = 0;
      if (h.exerciseMinutes >= 45) score += 3;
      else if (h.exerciseMinutes >= 25) score += 2;
      else if (h.exerciseMinutes > 0) score += 1;
      if (h.steps >= 10000) score += 3;
      else if (h.steps >= 7000) score += 2;
      else if (h.steps >= 3500) score += 1;
      if (score > 0) activityByDate[h.dateKey] = (activityByDate[h.dateKey] ?? 0) + score;
    }
    for (const s of allStepsList) {
      if (activityByDate[s.dateKey]) continue;
      const stepScore = s.steps >= 10000 ? 3 : s.steps >= 7000 ? 2 : s.steps >= 3500 ? 1 : 0;
      if (stepScore > 0) activityByDate[s.dateKey] = stepScore;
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

    const storedBiometrics = readJsonState<{
      heightCm?: number | null;
      dailyBiometrics?: Array<{
        dateKey: string;
        totalCalories?: number;
        activeCalories?: number;
        heartPoints?: number;
        restingHr?: number | null;
        avgHr?: number | null;
        maxHr?: number | null;
      }>;
      bodyCompositionHistory?: BodyCompositionPoint[];
    }>(db, BIOMETRICS_STATE_KEY, {});
    const gymMentor = readJsonState<GymMentorDashboardSnapshot | null>(db, GYM_MENTOR_STATE_KEY, null);

    const dailyBioByDate = new Map((storedBiometrics.dailyBiometrics ?? []).map((b) => [b.dateKey, b]));
    const bodyCompHistory: BodyCompositionPoint[] = (storedBiometrics.bodyCompositionHistory ?? [])
      .filter(
        (p) => p && typeof p.dateKey === 'string' && (p.weightKg != null || p.bodyFatPct != null || p.bmi != null)
      )
      .toSorted((a, b) => a.dateKey.localeCompare(b.dateKey));
    const bodyCompByDate = new Map(bodyCompHistory.map((b) => [b.dateKey, b]));

    const workoutHrByDate = new Map<string, { sum: number; count: number; max: number }>();
    for (const w of allRecentWorkouts) {
      if (w.avgHr && w.avgHr > 0) {
        const cur = workoutHrByDate.get(w.dateKey) ?? { sum: 0, count: 0, max: 0 };
        cur.sum += w.avgHr;
        cur.count += 1;
        cur.max = Math.max(cur.max, w.peakHr ?? w.avgHr);
        workoutHrByDate.set(w.dateKey, cur);
      }
    }

    const healthByDate = new Map(allHealthLogs.map((h) => [h.dateKey, h]));
    const stepsByDate = new Map(allStepsList.map((s) => [s.dateKey, s]));
    const allDateKeys = new Set<string>([...healthByDate.keys(), ...stepsByDate.keys(), ...dailyBioByDate.keys()]);
    // Always guarantee at least the trailing 7 days exist in the series
    for (let offset = 6; offset >= 0; offset -= 1) {
      allDateKeys.add(new Date(refMs - offset * 86400000).toISOString().slice(0, 10));
    }
    const sortedDates = Array.from(allDateKeys)
      .filter((dk) => dk <= referenceDateKey)
      .toSorted()
      .slice(-365);

    const heightCm = storedBiometrics.heightCm ?? null;
    const recentDays: RecentHealthDayPoint[] = sortedDates.map((dk) => {
      const h = healthByDate.get(dk);
      const s = stepsByDate.get(dk);
      const b = dailyBioByDate.get(dk);
      const bc = bodyCompByDate.get(dk);
      const whr = workoutHrByDate.get(dk);
      const weightKg = h?.weightKg ?? bc?.weightKg ?? null;
      const bodyFatPct = h?.bodyFatPct ?? bc?.bodyFatPct ?? null;
      const computedBmi =
        bc?.bmi ??
        (weightKg && heightCm && heightCm > 80
          ? Math.round((weightKg / ((heightCm / 100) * (heightCm / 100))) * 10) / 10
          : null);
      const fatMassKg =
        bc?.fatMassKg ?? (weightKg && bodyFatPct ? Math.round(weightKg * (bodyFatPct / 100) * 10) / 10 : null);
      const leanMassKg =
        bc?.leanMassKg ?? (weightKg && fatMassKg != null ? Math.round((weightKg - fatMassKg) * 10) / 10 : null);
      const muscleMassKg = bc?.muscleMassKg ?? (leanMassKg != null ? Math.round(leanMassKg * 0.935 * 10) / 10 : null);
      const activeCal = Math.max(h?.activeCalories ?? 0, s?.calories ?? 0, b?.activeCalories ?? 0);
      const totalCal = Math.max(b?.totalCalories ?? 0, activeCal);
      const restingHr = h?.restingHr ?? b?.restingHr ?? null;
      const avgHr = b?.avgHr ?? (whr ? Math.round(whr.sum / whr.count) : restingHr);
      const maxHr = b?.maxHr ?? (whr ? Math.round(whr.max) : null);

      return {
        dateKey: dk,
        steps: Math.max(h?.steps ?? 0, s?.steps ?? 0),
        exerciseMinutes: Math.max(h?.exerciseMinutes ?? 0, s?.activeMinutes ?? 0),
        activeCalories: activeCal,
        totalCalories: totalCal,
        heartPoints: b?.heartPoints ?? 0,
        sleepHours: h?.sleepHours ?? null,
        weightKg,
        bodyFatPct,
        bmi: computedBmi,
        leanMassKg,
        muscleMassKg,
        fatMassKg,
        restingHr,
        avgHr,
        maxHr,
        hrvMs: h?.hrvMs ?? null,
      };
    });

    const last7 = recentDays.slice(-7);
    const last30 = recentDays.slice(-30);
    const steps7dTotal = last7.reduce((sum, d) => sum + d.steps, 0);
    const steps30dTotal = last30.reduce((sum, d) => sum + d.steps, 0);
    const activeMinutes7dTotal = Math.round(last7.reduce((sum, d) => sum + d.exerciseMinutes, 0));
    const activeCalories7dTotal = Math.round(last7.reduce((sum, d) => sum + d.activeCalories, 0));
    const totalCalories7dTotal = Math.round(last7.reduce((sum, d) => sum + d.totalCalories, 0));
    const sleepDays = recentDays.filter((d) => d.sleepHours !== null && d.sleepHours > 0);
    const avgSleepHours =
      sleepDays.length > 0
        ? Math.round((sleepDays.reduce((sum, d) => sum + (d.sleepHours ?? 0), 0) / sleepDays.length) * 10) / 10
        : null;

    let lastSleepHours: number | null = null;
    let lastSleepDateKey: string | null = null;
    let weightKg: number | null = null;
    let weightDateKey: string | null = null;
    let bodyFatPct: number | null = null;
    let bmi: number | null = null;
    let leanMassKg: number | null = null;
    let muscleMassKg: number | null = null;
    let fatMassKg: number | null = null;
    let visceralFat: number | null = null;
    let bodyWaterPct: number | null = null;
    let restingHr: number | null = null;
    let avgHr: number | null = null;
    let maxHr: number | null = null;
    let hrvMs: number | null = null;

    for (let i = bodyCompHistory.length - 1; i >= 0; i -= 1) {
      const bc = bodyCompHistory[i];
      if (weightKg === null && bc.weightKg != null && bc.weightKg > 0) {
        weightKg = bc.weightKg;
        weightDateKey = bc.dateKey;
      }
      if (bodyFatPct === null && bc.bodyFatPct != null && bc.bodyFatPct > 0) bodyFatPct = bc.bodyFatPct;
      if (bmi === null && bc.bmi != null && bc.bmi > 0) bmi = bc.bmi;
      if (leanMassKg === null && bc.leanMassKg != null && bc.leanMassKg > 0) leanMassKg = bc.leanMassKg;
      if (muscleMassKg === null && bc.muscleMassKg != null && bc.muscleMassKg > 0) muscleMassKg = bc.muscleMassKg;
      if (fatMassKg === null && bc.fatMassKg != null && bc.fatMassKg > 0) fatMassKg = bc.fatMassKg;
      if (visceralFat === null && bc.visceralFat != null && bc.visceralFat > 0) visceralFat = bc.visceralFat;
      if (bodyWaterPct === null && bc.bodyWaterPct != null && bc.bodyWaterPct > 0) bodyWaterPct = bc.bodyWaterPct;
    }

    for (let i = recentDays.length - 1; i >= 0; i -= 1) {
      const d = recentDays[i];
      if (lastSleepHours === null && d.sleepHours !== null && d.sleepHours > 0) {
        lastSleepHours = d.sleepHours;
        lastSleepDateKey = d.dateKey;
      }
      if (weightKg === null && d.weightKg !== null && d.weightKg > 0) {
        weightKg = d.weightKg;
        weightDateKey = d.dateKey;
      }
      if (bodyFatPct === null && d.bodyFatPct !== null && d.bodyFatPct > 0) bodyFatPct = d.bodyFatPct;
      if (bmi === null && d.bmi !== null && d.bmi > 0) bmi = d.bmi;
      if (leanMassKg === null && d.leanMassKg !== null && d.leanMassKg > 0) leanMassKg = d.leanMassKg;
      if (muscleMassKg === null && d.muscleMassKg !== null && d.muscleMassKg > 0) muscleMassKg = d.muscleMassKg;
      if (fatMassKg === null && d.fatMassKg !== null && d.fatMassKg > 0) fatMassKg = d.fatMassKg;
      if (restingHr === null && d.restingHr !== null && d.restingHr > 0) restingHr = d.restingHr;
      if (avgHr === null && d.avgHr !== null && d.avgHr > 0) avgHr = d.avgHr;
      if (maxHr === null && d.maxHr !== null && d.maxHr > 0) maxHr = d.maxHr;
      if (hrvMs === null && d.hrvMs !== null && d.hrvMs > 0) hrvMs = d.hrvMs;
    }

    const lastSyncedAt =
      allHealthLogs.reduce((max, h) => Math.max(max, h.updatedAt ?? 0), 0) ||
      allStepsList.reduce((max, s) => Math.max(max, s.updatedAt ?? 0), 0) ||
      null;

    const latestBiometrics: LatestHealthBiometrics = {
      steps7dTotal,
      steps30dTotal,
      avgSteps7d: last7.length > 0 ? Math.round(steps7dTotal / last7.length) : 0,
      activeMinutes7dTotal,
      activeCalories7dTotal,
      totalCalories7dTotal,
      avgSleepHours,
      lastSleepHours,
      lastSleepDateKey,
      heightCm,
      weightKg,
      weightDateKey,
      bodyFatPct,
      bmi,
      leanMassKg,
      muscleMassKg,
      fatMassKg,
      visceralFat,
      bodyWaterPct,
      restingHr,
      avgHr,
      maxHr,
      hrvMs,
      totalSyncedDays: Math.max(allHealthLogs.length, allStepsList.length),
      lastSyncedAt,
    };

    const recentWorkoutSummaries: SyncedWorkoutSummary[] = allRecentWorkouts.slice(0, 120).map((w) => ({
      id: w.id,
      dateKey: w.dateKey,
      workoutName: w.workoutName,
      kind: w.kind,
      durationMinutes: w.durationMinutes,
      calories: w.calories,
      distanceKm: w.distanceKm,
      avgHr: w.avgHr,
      source: w.source,
    }));

    return {
      dateKey: referenceDateKey,
      todayHealth,
      todaySteps,
      readiness,
      habits: mountainHabits,
      dailySources: await sources,
      abstinence,
      medicinesTakenToday,
      heatmap38w,
      recentWorkoutsCount7d: uniqueWorkoutSessions,
      recentDays,
      bodyCompositionHistory: bodyCompHistory,
      recentWorkouts: recentWorkoutSummaries,
      latestBiometrics,
      gymMentor,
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
