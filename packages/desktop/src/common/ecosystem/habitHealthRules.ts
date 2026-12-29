/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { EcoHabit, EcoHabitLog } from './types';

// ─── Date Utilities ─────────────────────────────────────────────────────────

const pad2 = (n: number): string => String(n).padStart(2, '0');

function parseUtc(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00Z`);
}

function formatUtc(dt: Date): string {
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function addDays(dateKey: string, delta: number): string {
  const dt = parseUtc(dateKey);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return formatUtc(dt);
}

// ─── 1. Non-Punitive Mountain Climb Habit Calculator ────────────────────────

export type MountainClimbHabitStatus = {
  habitId: string;
  name: string;
  category: string;
  goalId: string | null;
  /** Cumulative climb height — strictly monotonic, NEVER resets or drops on a missed day. */
  altitudeSteps: number;
  peakMilestone: number;
  nextMilestone: number;
  progressToNextMilestonePct: number;
  lastAction: 'climbed' | 'held_ground';
  completedToday: boolean;
  completionRate30dPct: number;
  recent7d: Array<{ dateKey: string; completed: boolean }>;
  encouragementNote: string;
};

const CLIMB_MILESTONES = [7, 14, 30, 60, 100, 180, 250, 365];

/**
 * Computes non-punitive Mountain Climb habit state ("miss a day, stay put — never slide back").
 * Altitude strictly reflects cumulative wins and never punishes missed days with a zero reset.
 */
export function calculateMountainClimbHabit(
  habit: EcoHabit,
  logs: EcoHabitLog[],
  referenceDateKey: string
): MountainClimbHabitStatus {
  const completedDates = new Set<string>();
  for (const log of logs) {
    if (log.habitId === habit.id && log.completed && log.dateKey <= referenceDateKey) {
      completedDates.add(log.dateKey);
    }
  }

  const altitudeSteps = completedDates.size;
  let peakMilestone = 0;
  let nextMilestone = CLIMB_MILESTONES[CLIMB_MILESTONES.length - 1];
  for (const milestone of CLIMB_MILESTONES) {
    if (altitudeSteps >= milestone) {
      peakMilestone = milestone;
    } else {
      nextMilestone = milestone;
      break;
    }
  }
  if (altitudeSteps >= nextMilestone) {
    nextMilestone = Math.ceil((altitudeSteps + 1) / 100) * 100;
  }

  const span = Math.max(1, nextMilestone - peakMilestone);
  const progressToNextMilestonePct = Math.min(100, Math.round(((altitudeSteps - peakMilestone) / span) * 100));

  const completedToday = completedDates.has(referenceDateKey);
  const recent7d: Array<{ dateKey: string; completed: boolean }> = [];
  for (let offset = 6; offset >= 0; offset--) {
    const dk = addDays(referenceDateKey, -offset);
    recent7d.push({ dateKey: dk, completed: completedDates.has(dk) });
  }

  let completed30d = 0;
  for (let offset = 29; offset >= 0; offset--) {
    if (completedDates.has(addDays(referenceDateKey, -offset))) completed30d += 1;
  }
  const completionRate30dPct = Math.round((completed30d / 30) * 100);

  const lastAction: 'climbed' | 'held_ground' = completedToday ? 'climbed' : 'held_ground';
  const encouragementNote = completedToday
    ? `Climbed to step ${altitudeSteps}. ${nextMilestone - altitudeSteps} steps to the ${nextMilestone}-day summit.`
    : altitudeSteps > 0
      ? `Holding steady at step ${altitudeSteps}. Your climb is safe whenever you take the next step.`
      : 'Ready for step 1 on the climb.';

  return {
    habitId: habit.id,
    name: habit.name,
    category: habit.category,
    goalId: habit.goalId,
    altitudeSteps,
    peakMilestone,
    nextMilestone,
    progressToNextMilestonePct,
    lastAction,
    completedToday,
    completionRate30dPct,
    recent7d,
    encouragementNote,
  };
}

// ─── 2. Shame-Free Recovery / Abstinence Counter ────────────────────────────

export type ShameFreeRecoveryStats = {
  startDateKey: string;
  referenceDateKey: string;
  totalTrackedDays: number;
  totalCleanDays: number;
  slippedCount: number;
  cleanRatePct: number;
  currentCleanSpan: number;
  longestCleanSpan: number;
  supportiveLabel: string;
};

/**
 * Tracks recovery/abstinence habits without shame: highlights total clean days and clean rate
 * rather than erasing lifetime effort when a slip occurs.
 */
export function calculateShameFreeRecovery(
  events: Array<{ dateKey: string; slipped: boolean }>,
  startDateKey: string,
  referenceDateKey: string
): ShameFreeRecoveryStats {
  const slipSet = new Set(events.filter((e) => e.slipped).map((e) => e.dateKey));
  const startMs = parseUtc(startDateKey).getTime();
  const refMs = parseUtc(referenceDateKey).getTime();
  const totalTrackedDays = refMs >= startMs ? Math.floor((refMs - startMs) / 86400000) + 1 : 0;

  let totalCleanDays = 0;
  let slippedCount = 0;
  let longestCleanSpan = 0;
  let runningClean = 0;

  for (let i = 0; i < totalTrackedDays; i++) {
    const dk = addDays(startDateKey, i);
    if (slipSet.has(dk)) {
      slippedCount += 1;
      runningClean = 0;
    } else {
      totalCleanDays += 1;
      runningClean += 1;
      if (runningClean > longestCleanSpan) longestCleanSpan = runningClean;
    }
  }

  const currentCleanSpan = runningClean;
  const cleanRatePct = totalTrackedDays > 0 ? Math.round((totalCleanDays / totalTrackedDays) * 100) : 100;
  const supportiveLabel =
    slippedCount === 0
      ? `${totalCleanDays} clean days strong.`
      : `${totalCleanDays} of ${totalTrackedDays} days clean (${cleanRatePct}%). Every clean day still counts.`;

  return {
    startDateKey,
    referenceDateKey,
    totalTrackedDays,
    totalCleanDays,
    slippedCount,
    cleanRatePct,
    currentCleanSpan,
    longestCleanSpan,
    supportiveLabel,
  };
}

// ─── 3. 38-Week / 52-Week & 12x31 Year-in-Pixels Heatmap Builders ───────────

export type HeatmapCell = {
  dateKey: string;
  weekIndex: number;
  dayOfWeek: number; // 0=Mon..6=Sun
  value: number;
  level: 0 | 1 | 2 | 3 | 4;
};

export type RollingWeeksHeatmap = {
  weeks: number;
  startDateKey: string;
  endDateKey: string;
  maxValue: number;
  cells: HeatmapCell[];
};

function intensityLevel(value: number, maxValue: number): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0 || maxValue <= 0) return 0;
  const ratio = value / maxValue;
  if (ratio >= 0.75) return 4;
  if (ratio >= 0.5) return 3;
  if (ratio >= 0.25) return 2;
  return 1;
}

/**
 * Builds a deterministic rolling contribution heatmap grid ending on `referenceDateKey`
 * for any timeframe window (e.g. 7d, 30d, 90d, or 38/52 weeks).
 * Columns are weekday-aligned (Mon=0 .. Sun=6) so grid rows always match weekdays cleanly.
 */
export function buildRollingWeeksHeatmap(
  valuesByDate: Record<string, number>,
  weeks: number,
  referenceDateKey: string,
  exactDays?: number
): RollingWeeksHeatmap {
  const safeWeeks = Math.max(1, Math.round(weeks));
  const totalDays = exactDays && exactDays > 0 ? Math.round(exactDays) : safeWeeks * 7;
  const startDateKey = addDays(referenceDateKey, -(totalDays - 1));

  let maxValue = 0;
  const rawValues: Array<{ dateKey: string; value: number }> = [];
  for (let i = 0; i < totalDays; i++) {
    const dk = addDays(startDateKey, i);
    const val = Math.max(0, valuesByDate[dk] ?? 0);
    if (val > maxValue) maxValue = val;
    rawValues.push({ dateKey: dk, value: val });
  }

  const firstJsDay = parseUtc(startDateKey).getUTCDay();
  const firstDayOffset = firstJsDay === 0 ? 6 : firstJsDay - 1;

  const cells: HeatmapCell[] = rawValues.map((item, idx) => {
    const jsDay = parseUtc(item.dateKey).getUTCDay();
    const dayOfWeek = jsDay === 0 ? 6 : jsDay - 1;
    const weekIndex = Math.floor((idx + firstDayOffset) / 7);
    return {
      dateKey: item.dateKey,
      weekIndex,
      dayOfWeek,
      value: item.value,
      level: intensityLevel(item.value, maxValue),
    };
  });

  return {
    weeks: exactDays ? Math.ceil(totalDays / 7) : safeWeeks,
    startDateKey,
    endDateKey: referenceDateKey,
    maxValue,
    cells,
  };
}

export type YearInPixelsCell = {
  month: number; // 1..12
  day: number; // 1..31
  dateKey: string | null;
  valid: boolean;
  value: number;
  level: 0 | 1 | 2 | 3 | 4;
};

export type YearInPixelsGrid = {
  year: number;
  maxValue: number;
  rows: YearInPixelsCell[][]; // 12 rows x 31 columns
};

/**
 * Builds a 12-month by 31-day Year-in-Pixels matrix (`valid: false` on nonexistent dates like Feb 30).
 */
export function buildYearInPixelsGrid(valuesByDate: Record<string, number>, year = 2027): YearInPixelsGrid {
  let maxValue = 0;
  for (const [dk, v] of Object.entries(valuesByDate)) {
    if (dk.startsWith(`${year}-`) && v > maxValue) maxValue = v;
  }

  const rows: YearInPixelsCell[][] = [];
  for (let month = 1; month <= 12; month++) {
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthCells: YearInPixelsCell[] = [];
    for (let day = 1; day <= 31; day++) {
      if (day > daysInMonth) {
        monthCells.push({
          month,
          day,
          dateKey: null,
          valid: false,
          value: 0,
          level: 0,
        });
      } else {
        const dateKey = `${year}-${pad2(month)}-${pad2(day)}`;
        const value = Math.max(0, valuesByDate[dateKey] ?? 0);
        monthCells.push({
          month,
          day,
          dateKey,
          valid: true,
          value,
          level: intensityLevel(value, maxValue),
        });
      }
    }
    rows.push(monthCells);
  }

  return { year, maxValue, rows };
}

// ─── 4. Polar Life & Business Balance Wheel (5-8 Pillars) ───────────────────

export type PolarPillarInput = {
  id: string;
  label: string;
  currentScore: number; // 0..100
  previousScore: number; // 0..100 dotted baseline
  colorToken?: string;
};

export type PolarPillarSlice = PolarPillarInput & {
  delta: number;
  startAngleDeg: number;
  endAngleDeg: number;
};

export type PolarBalanceWheelResult = {
  slices: PolarPillarSlice[];
  averageScore: number;
  previousAverageScore: number;
  averageDelta: number;
  strongestPillar: PolarPillarSlice | null;
  weakestPillar: PolarPillarSlice | null;
};

/**
 * Builds the 5-to-8 slice Polar Life & Business Balance Wheel with previous-period dotted baseline.
 */
export function buildPolarBalanceWheel(pillars: PolarPillarInput[]): PolarBalanceWheelResult {
  const clamped = pillars.slice(0, 8);
  const count = clamped.length;
  if (count === 0) {
    return {
      slices: [],
      averageScore: 0,
      previousAverageScore: 0,
      averageDelta: 0,
      strongestPillar: null,
      weakestPillar: null,
    };
  }

  const sliceAngle = 360 / count;
  const slices: PolarPillarSlice[] = clamped.map((p, idx) => {
    const currentScore = Math.max(0, Math.min(100, Math.round(p.currentScore)));
    const previousScore = Math.max(0, Math.min(100, Math.round(p.previousScore)));
    return {
      id: p.id,
      label: p.label,
      colorToken: p.colorToken,
      currentScore,
      previousScore,
      delta: currentScore - previousScore,
      startAngleDeg: Number((idx * sliceAngle).toFixed(2)),
      endAngleDeg: Number(((idx + 1) * sliceAngle).toFixed(2)),
    };
  });

  const averageScore = Math.round(slices.reduce((s, x) => s + x.currentScore, 0) / count);
  const previousAverageScore = Math.round(slices.reduce((s, x) => s + x.previousScore, 0) / count);

  let strongestPillar = slices[0];
  let weakestPillar = slices[0];
  for (const slice of slices) {
    if (slice.currentScore > strongestPillar.currentScore) strongestPillar = slice;
    if (slice.currentScore < weakestPillar.currentScore) weakestPillar = slice;
  }

  return {
    slices,
    averageScore,
    previousAverageScore,
    averageDelta: averageScore - previousAverageScore,
    strongestPillar,
    weakestPillar,
  };
}

// ─── 5. Life & Health Readiness Score ───────────────────────────────────────

export type ReadinessScoreResult = {
  score: number;
  band: 'optimal' | 'ready' | 'moderate' | 'recover';
  factors: {
    sleepPct: number | null;
    movementPct: number;
    moodEnergyPct: number | null;
    habitsPct: number | null;
  };
  summary: string;
};

/**
 * Computes a 0-100 daily Readiness Score combining sleep, exercise/steps movement,
 * mood/energy/stress check-in, and habit adherence (re-weighting gracefully for missing sensors).
 */
export function calculateReadinessScore(input: {
  sleepHours: number | null;
  exerciseMinutes: number;
  steps: number;
  stepsGoal?: number;
  moodScore: number | null;
  energyScore: number | null;
  stressScore?: number | null;
  habitsRatio?: number | null;
}): ReadinessScoreResult {
  const stepsGoal = Math.max(1000, input.stepsGoal ?? 8000);
  const sleepPct = input.sleepHours !== null ? Math.round(Math.max(0, Math.min(1, input.sleepHours / 8)) * 100) : null;

  const exerciseRatio = Math.max(0, Math.min(1, input.exerciseMinutes / 45));
  const stepsRatio = Math.max(0, Math.min(1, input.steps / stepsGoal));
  const movementPct = Math.round((exerciseRatio * 0.55 + stepsRatio * 0.45) * 100);

  const moodEnergyParts: number[] = [];
  if (input.moodScore !== null) moodEnergyParts.push((Math.max(1, Math.min(5, input.moodScore)) / 5) * 100);
  if (input.energyScore !== null) moodEnergyParts.push((Math.max(1, Math.min(5, input.energyScore)) / 5) * 100);
  if (input.stressScore != null) moodEnergyParts.push(((6 - Math.max(1, Math.min(5, input.stressScore))) / 5) * 100);
  const moodEnergyPct =
    moodEnergyParts.length > 0 ? Math.round(moodEnergyParts.reduce((a, b) => a + b, 0) / moodEnergyParts.length) : null;

  const habitsPct = input.habitsRatio != null ? Math.round(Math.max(0, Math.min(1, input.habitsRatio)) * 100) : null;

  const weighted: Array<{ value: number; weight: number }> = [{ value: movementPct, weight: 0.3 }];
  if (sleepPct !== null) weighted.push({ value: sleepPct, weight: 0.3 });
  if (moodEnergyPct !== null) weighted.push({ value: moodEnergyPct, weight: 0.25 });
  if (habitsPct !== null) weighted.push({ value: habitsPct, weight: 0.15 });

  const totalWeight = weighted.reduce((sum, item) => sum + item.weight, 0);
  const score =
    totalWeight > 0 ? Math.round(weighted.reduce((sum, item) => sum + item.value * (item.weight / totalWeight), 0)) : 0;

  const band: ReadinessScoreResult['band'] =
    score >= 82 ? 'optimal' : score >= 65 ? 'ready' : score >= 45 ? 'moderate' : 'recover';

  const summary =
    band === 'optimal'
      ? 'Peak readiness for deep work and heavy training.'
      : band === 'ready'
        ? 'Solid baseline readiness for your Top 3 and standard training.'
        : band === 'moderate'
          ? 'Moderate readiness. Pace work in shorter blocks and keep movement light.'
          : 'Recovery day recommended. Prioritize sleep, hydration, and light walking.';

  return {
    score,
    band,
    factors: {
      sleepPct,
      movementPct,
      moodEnergyPct,
      habitsPct,
    },
    summary,
  };
}
