/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { EcoHabit, EcoHabitLog, EcoHealthDailyLog, EcoHorizon, EcoWorkout, ExecutionOwner } from './types';

// ─── Horizon Date Bounds ────────────────────────────────────────────────────

export type HorizonBounds = {
  horizon: EcoHorizon;
  startDateKey: string;
  endDateKey: string;
  label: string;
  totalDays: number;
};

const pad2 = (n: number): string => String(n).padStart(2, '0');

function parseIsoUtc(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00Z`);
}

function toDateKey(dt: Date): string {
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function addDaysUtc(dateKey: string, deltaDays: number): string {
  const dt = parseIsoUtc(dateKey);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return toDateKey(dt);
}

function diffDaysInclusive(startDateKey: string, endDateKey: string): number {
  const diff = Math.round((parseIsoUtc(endDateKey).getTime() - parseIsoUtc(startDateKey).getTime()) / 86400000);
  return Math.max(1, diff + 1);
}

const KNOWN_ID_WORDS: Record<string, string> = {
  youtube: 'YouTube',
  yt: 'YouTube',
  ig: 'Instagram',
  instagram: 'Instagram',
  ai: 'AI',
  ios: 'iOS',
  os: 'OS',
  ceo: 'CEO',
  ui: 'UI',
  ux: 'UX',
  roi: 'ROI',
  crm: 'CRM',
  web: 'Web',
  dev: 'Dev',
  apps: 'Apps',
};

/**
 * Resolves an internal database ID (such as `dept-youtube` or `goal-life-2027`) to its
 * human-readable display name using an optional lookup map, falling back to clean Title Case.
 */
export function humanizeEntityId(
  id: string | null | undefined,
  nameMap?: Readonly<Record<string, string>> | null
): string {
  if (!id) return '';
  const trimmed = id.trim();
  if (!trimmed) return '';
  const mapped = nameMap?.[trimmed];
  if (mapped && mapped.trim()) return mapped.trim();
  const stripped = trimmed.replace(/^(?:dept|goal|proj|project|team|channel|prod|habit)[-_]+/i, '');
  const tokens = stripped.split(/[-_\s]+/).filter(Boolean);
  if (tokens.length === 0) return trimmed;
  return tokens
    .map((tok) => {
      const lower = tok.toLowerCase();
      if (KNOWN_ID_WORDS[lower]) return KNOWN_ID_WORDS[lower];
      if (/^\d+$/.test(tok)) return tok;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

/**
 * Computes inclusive `[startDateKey, endDateKey]` bounds for each 2027 Ecosystem planning horizon.
 * Weeks follow Monday-through-Sunday ISO convention.
 */
export function getHorizonDateBounds(horizon: EcoHorizon, referenceDateKey: string, targetYear = 2027): HorizonBounds {
  const ref = parseIsoUtc(referenceDateKey);

  if (horizon === 'today') {
    return {
      horizon,
      startDateKey: referenceDateKey,
      endDateKey: referenceDateKey,
      label: referenceDateKey,
      totalDays: 1,
    };
  }

  if (horizon === 'week') {
    const dayOfWeek = ref.getUTCDay(); // 0=Sun..6=Sat
    const offsetToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const startDateKey = addDaysUtc(referenceDateKey, offsetToMonday);
    const endDateKey = addDaysUtc(startDateKey, 6);
    return {
      horizon,
      startDateKey,
      endDateKey,
      label: `${startDateKey} to ${endDateKey}`,
      totalDays: 7,
    };
  }

  if (horizon === 'month') {
    const year = ref.getUTCFullYear();
    const month = ref.getUTCMonth();
    const startDateKey = `${year}-${pad2(month + 1)}-01`;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const endDateKey = `${year}-${pad2(month + 1)}-${pad2(lastDay)}`;
    return {
      horizon,
      startDateKey,
      endDateKey,
      label: `${year}-${pad2(month + 1)}`,
      totalDays: lastDay,
    };
  }

  const startDateKey = `${targetYear}-01-01`;
  const endDateKey = `${targetYear}-12-31`;
  return {
    horizon: 'year_2027',
    startDateKey,
    endDateKey,
    label: String(targetYear),
    totalDays: diffDaysInclusive(startDateKey, endDateKey),
  };
}

// ─── Morning Energy Adaptation & AI-vs-Human Top-3 Split ────────────────────

export type EnergyMode = 'recovery' | 'steady' | 'peak';

export type EnergyWorkloadPlan = {
  energyPct: number;
  mode: EnergyMode;
  recommendedTop3Cap: 1 | 2 | 3;
  focusSprintMinutes: 15 | 25 | 50;
  shiftDelegatableToAi: boolean;
  guidance: string;
};

/**
 * Translates the 0-100% Morning Energy Slider into workload guardrails:
 * low energy trims the human Top-3 cap and shifts delegatable tasks to AI agents.
 */
export function adaptWorkloadForEnergy(rawEnergyPct: number): EnergyWorkloadPlan {
  const energyPct = Math.max(0, Math.min(100, Math.round(rawEnergyPct)));

  if (energyPct < 40) {
    return {
      energyPct,
      mode: 'recovery',
      recommendedTop3Cap: energyPct < 25 ? 1 : 2,
      focusSprintMinutes: 15,
      shiftDelegatableToAi: true,
      guidance: 'Protect energy today. Keep only essential human decisions and let AI handle background drafts.',
    };
  }

  if (energyPct < 75) {
    return {
      energyPct,
      mode: 'steady',
      recommendedTop3Cap: 3,
      focusSprintMinutes: 25,
      shiftDelegatableToAi: false,
      guidance: 'Steady pace. Finish your Top 3 in 25-minute sprints while AI runs queued automation.',
    };
  }

  return {
    energyPct,
    mode: 'peak',
    recommendedTop3Cap: 3,
    focusSprintMinutes: 50,
    shiftDelegatableToAi: false,
    guidance: 'High energy window. Tackle your deepest creative or architectural milestone first.',
  };
}

export type PlannerTimeBucket = 'morning' | 'afternoon' | 'evening' | 'unscheduled';

export type PlannerTaskInput = {
  id: string;
  title: string;
  status: 'todo' | 'in_progress' | 'blocked' | 'done' | 'cancelled' | string;
  priority?: 'urgent' | 'high' | 'medium' | 'low' | number;
  executionOwner?: ExecutionOwner;
  horizon?: EcoHorizon;
  departmentId?: string | null;
  estimatedMinutes?: number | null;
  timeBlockStart?: string | null;
  delegatable?: boolean;
};

export type TodayTaskSplit = {
  humanTop3: PlannerTaskInput[];
  humanLater: PlannerTaskInput[];
  humanQuickWins: PlannerTaskInput[];
  aiAutonomous: PlannerTaskInput[];
  shared: PlannerTaskInput[];
  suggestedDelegations: PlannerTaskInput[];
  effectiveTop3Cap: number;
  buckets: Record<PlannerTimeBucket, PlannerTaskInput[]>;
};

function priorityWeight(priority: PlannerTaskInput['priority']): number {
  if (typeof priority === 'number') return priority;
  switch (priority) {
    case 'urgent':
      return 4;
    case 'high':
      return 3;
    case 'medium':
      return 2;
    case 'low':
      return 1;
    default:
      return 2;
  }
}

/**
 * Maps an `HH:mm` or ISO timestamp start time into Morning / Afternoon / Evening / Unscheduled.
 */
export function assignTimeBucket(timeBlockStart?: string | null): PlannerTimeBucket {
  if (!timeBlockStart) return 'unscheduled';
  const hhmm = /(?:T|^)(\d{1,2}):(\d{2})/.exec(timeBlockStart.trim());
  if (!hhmm) return 'unscheduled';
  const hour = Number(hhmm[1]);
  if (!Number.isFinite(hour)) return 'unscheduled';
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

/**
 * Splits active tasks into strict `Your Top 3` (capped at 3 or lower when energy is low),
 * Quick Wins (<= 15m), Later, AI Autonomous Queue, Shared, and Morning/Afternoon/Evening buckets.
 */
/**
 * Canonical completion check across `org_tasks` (`completed`) and planner models (`done`).
 */
export function isTaskCompleted(status: string | null | undefined): boolean {
  const normalized = (status ?? '').trim().toLowerCase();
  return normalized === 'done' || normalized === 'completed';
}

export function splitTasksByOwnerAndTop3(
  tasks: PlannerTaskInput[],
  options: { maxHumanTop3?: number; energyPct?: number | null } = {}
): TodayTaskSplit {
  const energyPlan = options.energyPct != null ? adaptWorkloadForEnergy(options.energyPct) : null;
  const requestedCap = options.maxHumanTop3 ?? 3;
  const effectiveTop3Cap = Math.max(
    1,
    Math.min(3, energyPlan ? Math.min(requestedCap, energyPlan.recommendedTop3Cap) : requestedCap)
  );

  const active = tasks.filter((t) => t.status !== 'cancelled');
  const sorted = active.toSorted((a, b) => priorityWeight(b.priority) - priorityWeight(a.priority));

  const aiAutonomous: PlannerTaskInput[] = [];
  const shared: PlannerTaskInput[] = [];
  const humanPool: PlannerTaskInput[] = [];
  const suggestedDelegations: PlannerTaskInput[] = [];

  for (const task of sorted) {
    const owner = task.executionOwner ?? 'human';
    if (owner === 'ai') {
      aiAutonomous.push(task);
    } else if (owner === 'shared') {
      shared.push(task);
      if (energyPlan?.shiftDelegatableToAi && !isTaskCompleted(task.status)) {
        suggestedDelegations.push(task);
      } else {
        humanPool.push(task);
      }
    } else {
      if (energyPlan?.shiftDelegatableToAi && task.delegatable && !isTaskCompleted(task.status)) {
        suggestedDelegations.push(task);
      } else {
        humanPool.push(task);
      }
    }
  }

  const humanTop3 = humanPool.slice(0, effectiveTop3Cap);
  const restHuman = humanPool.slice(effectiveTop3Cap);
  const humanQuickWins: PlannerTaskInput[] = [];
  const humanLater: PlannerTaskInput[] = [];

  for (const task of restHuman) {
    if (task.estimatedMinutes != null && task.estimatedMinutes > 0 && task.estimatedMinutes <= 15) {
      humanQuickWins.push(task);
    } else {
      humanLater.push(task);
    }
  }

  const buckets: Record<PlannerTimeBucket, PlannerTaskInput[]> = {
    morning: [],
    afternoon: [],
    evening: [],
    unscheduled: [],
  };
  for (const task of sorted) {
    buckets[assignTimeBucket(task.timeBlockStart)].push(task);
  }

  return {
    humanTop3,
    humanLater,
    humanQuickWins,
    aiAutonomous,
    shared,
    suggestedDelegations,
    effectiveTop3Cap,
    buckets,
  };
}

// ─── 0-100 Daily Execution Score (80% Top 3 + 20% Habits) ───────────────────

export type DailyExecutionScoreResult = {
  score: number;
  top3Contribution: number;
  habitsContribution: number;
  top3Ratio: number;
  habitsRatio: number;
  band: 'strong' | 'solid' | 'building' | 'starting';
};

/**
 * Computes the 0-100 Daily Execution Score weighted 80% on `Your Top 3` and 20% on Daily Habits.
 * If one track has zero targets for the day, the remaining active track scales cleanly to 100%.
 */
export function calculateDailyExecutionScore(input: {
  top3Completed: number;
  top3Total: number;
  habitsCompleted: number;
  habitsTotal: number;
}): DailyExecutionScoreResult {
  const top3Total = Math.max(0, input.top3Total);
  const habitsTotal = Math.max(0, input.habitsTotal);
  const top3Ratio = top3Total > 0 ? Math.max(0, Math.min(1, input.top3Completed / top3Total)) : 0;
  const habitsRatio = habitsTotal > 0 ? Math.max(0, Math.min(1, input.habitsCompleted / habitsTotal)) : 0;

  let top3Contribution = 0;
  let habitsContribution = 0;

  if (top3Total > 0 && habitsTotal > 0) {
    top3Contribution = Math.round(top3Ratio * 80);
    habitsContribution = Math.round(habitsRatio * 20);
  } else if (top3Total > 0) {
    top3Contribution = Math.round(top3Ratio * 100);
  } else if (habitsTotal > 0) {
    habitsContribution = Math.round(habitsRatio * 100);
  }

  const score = Math.max(0, Math.min(100, top3Contribution + habitsContribution));
  const band = score >= 85 ? 'strong' : score >= 65 ? 'solid' : score >= 35 ? 'building' : 'starting';

  return {
    score,
    top3Contribution,
    habitsContribution,
    top3Ratio: Number(top3Ratio.toFixed(3)),
    habitsRatio: Number(habitsRatio.toFixed(3)),
    band,
  };
}

// ─── 2027 Countdown & 365-Day Sparkline Generator ───────────────────────────

export type YearSparklinePoint = {
  weekIndex: number;
  startDateKey: string;
  endDateKey: string;
  isPast: boolean;
  isCurrent: boolean;
  score: number | null;
};

export type YearCountdownSummary = {
  year: number;
  referenceDateKey: string;
  daysElapsed: number;
  daysLeft: number;
  weeksLeft: number;
  totalDays: number;
  percentElapsed: number;
  footerLabel: string;
  sparkline: YearSparklinePoint[];
};

/**
 * Generates the persistent `2027 · N days left` countdown and 52-week sparkline series.
 */
export function buildYearCountdownSparkline(
  referenceDateKey: string,
  targetYear = 2027,
  dailyScoresByDate: Record<string, number> = {}
): YearCountdownSummary {
  const yearStart = `${targetYear}-01-01`;
  const yearEnd = `${targetYear}-12-31`;
  const totalDays = diffDaysInclusive(yearStart, yearEnd);
  const startMs = parseIsoUtc(yearStart).getTime();
  const endMs = parseIsoUtc(yearEnd).getTime();
  const refMs = parseIsoUtc(referenceDateKey).getTime();

  let daysElapsed = 0;
  let daysLeft = totalDays;
  if (refMs >= startMs && refMs <= endMs) {
    daysElapsed = Math.floor((refMs - startMs) / 86400000) + 1;
    daysLeft = Math.max(0, totalDays - daysElapsed);
  } else if (refMs > endMs) {
    daysElapsed = totalDays;
    daysLeft = 0;
  }

  const weeksLeft = Math.ceil(daysLeft / 7);
  const percentElapsed = Math.round((daysElapsed / totalDays) * 100);

  const sparkline: YearSparklinePoint[] = [];
  for (let w = 0; w < 52; w++) {
    const wStart = addDaysUtc(yearStart, w * 7);
    const rawEnd = addDaysUtc(wStart, 6);
    const wEnd = rawEnd > yearEnd ? yearEnd : rawEnd;
    const wStartMs = parseIsoUtc(wStart).getTime();
    const wEndMs = parseIsoUtc(wEnd).getTime();
    const isCurrent = refMs >= wStartMs && refMs <= wEndMs;
    const isPast = refMs > wEndMs;

    let sum = 0;
    let count = 0;
    for (let d = 0; d < 7; d++) {
      const dk = addDaysUtc(wStart, d);
      if (dk > yearEnd) break;
      const val = dailyScoresByDate[dk];
      if (typeof val === 'number' && Number.isFinite(val)) {
        sum += val;
        count += 1;
      }
    }

    sparkline.push({
      weekIndex: w + 1,
      startDateKey: wStart,
      endDateKey: wEnd,
      isPast,
      isCurrent,
      score: count > 0 ? Math.round(sum / count) : null,
    });
  }

  const dayUnit = daysLeft === 1 ? 'day' : 'days';
  const weekUnit = weeksLeft === 1 ? 'week' : 'weeks';

  return {
    year: targetYear,
    referenceDateKey,
    daysElapsed,
    daysLeft,
    weeksLeft,
    totalDays,
    percentElapsed,
    footerLabel: `${targetYear} · ${daysLeft} ${dayUnit} left · ${weeksLeft} ${weekUnit}`,
    sparkline,
  };
}

// ─── Sunday Reset Weekly Rollup ─────────────────────────────────────────────

export type SundayResetRollup = {
  weekStartDate: string;
  weekEndDate: string;
  tasksCompleted: number;
  tasksTotal: number;
  taskCompletionPct: number;
  aiTasksCompleted: number;
  humanTasksCompleted: number;
  habitCompletions: number;
  habitPossible: number;
  habitCompletionPct: number;
  totalExerciseMinutes: number;
  totalSteps: number;
  averageMood: number | null;
  averageEnergy: number | null;
  wins: string[];
  bottlenecks: string[];
  recommendedFocus: string;
};

/**
 * Computes the deterministic Sunday Reset weekly review metrics and mentor highlights.
 */
export function buildSundayResetRollup(input: {
  weekStartDate: string;
  weekEndDate: string;
  tasks: PlannerTaskInput[];
  habits: EcoHabit[];
  habitLogs: EcoHabitLog[];
  healthLogs: EcoHealthDailyLog[];
  workouts: EcoWorkout[];
}): SundayResetRollup {
  const activeTasks = input.tasks.filter((t) => t.status !== 'cancelled');
  const completedTasks = activeTasks.filter((t) => isTaskCompleted(t.status));
  const aiTasksCompleted = completedTasks.filter((t) => t.executionOwner === 'ai').length;
  const humanTasksCompleted = completedTasks.filter((t) => (t.executionOwner ?? 'human') !== 'ai').length;
  const taskCompletionPct = activeTasks.length > 0 ? Math.round((completedTasks.length / activeTasks.length) * 100) : 0;

  const inRange = (dateKey: string): boolean => dateKey >= input.weekStartDate && dateKey <= input.weekEndDate;
  const activeHabits = input.habits.filter((h) => h.active);
  const weekHabitLogs = input.habitLogs.filter((l) => inRange(l.dateKey) && l.completed);
  const habitPossible = activeHabits.reduce((sum, h) => sum + Math.max(1, h.targetPerWeek), 0);
  const habitCompletionPct =
    habitPossible > 0 ? Math.min(100, Math.round((weekHabitLogs.length / habitPossible) * 100)) : 0;

  const weekHealth = input.healthLogs.filter((h) => inRange(h.dateKey));
  const weekWorkouts = input.workouts.filter((w) => inRange(w.dateKey));

  const healthExercise = weekHealth.reduce((sum, h) => sum + h.exerciseMinutes, 0);
  const uniqueWorkouts = new Map<string, number>();
  for (const w of weekWorkouts) {
    const prev = uniqueWorkouts.get(w.workoutSyncId) ?? 0;
    if (w.durationMinutes > prev) uniqueWorkouts.set(w.workoutSyncId, w.durationMinutes);
  }
  const workoutExercise = Array.from(uniqueWorkouts.values()).reduce((a, b) => a + b, 0);
  const totalExerciseMinutes = Math.round(Math.max(healthExercise, workoutExercise));
  const totalSteps = weekHealth.reduce((sum, h) => sum + h.steps, 0);

  const moods = weekHealth.map((h) => h.moodScore).filter((v): v is number => v !== null);
  const energies = weekHealth.map((h) => h.energyScore).filter((v): v is number => v !== null);
  const averageMood = moods.length > 0 ? Number((moods.reduce((a, b) => a + b, 0) / moods.length).toFixed(2)) : null;
  const averageEnergy =
    energies.length > 0 ? Number((energies.reduce((a, b) => a + b, 0) / energies.length).toFixed(2)) : null;

  const wins: string[] = [];
  const bottlenecks: string[] = [];

  if (completedTasks.length > 0) {
    wins.push(`Completed ${completedTasks.length} of ${activeTasks.length} weekly tasks.`);
  }
  if (habitCompletionPct >= 70) {
    wins.push(`Maintained ${habitCompletionPct}% habit consistency across ${activeHabits.length} active habits.`);
  } else if (activeHabits.length > 0) {
    bottlenecks.push(`Habit consistency dipped to ${habitCompletionPct}%; focus on protecting 2 anchor habits.`);
  }
  if (totalExerciseMinutes >= 150) {
    wins.push(`Hit ${totalExerciseMinutes} active workout minutes this week.`);
  } else if (totalExerciseMinutes > 0) {
    bottlenecks.push(`Logged ${totalExerciseMinutes} workout minutes; target 150 minutes next week.`);
  } else {
    bottlenecks.push('No workout sessions recorded this week.');
  }
  if (taskCompletionPct < 50 && activeTasks.length > 0) {
    bottlenecks.push('Task completion fell below 50%; trim daily Top 3 scope or delegate routine work to AI.');
  }

  const recommendedFocus =
    bottlenecks.length > 0
      ? bottlenecks[0]
      : 'Momentum is strong across work and life. Lock in next week Top 3 priorities before Monday morning.';

  return {
    weekStartDate: input.weekStartDate,
    weekEndDate: input.weekEndDate,
    tasksCompleted: completedTasks.length,
    tasksTotal: activeTasks.length,
    taskCompletionPct,
    aiTasksCompleted,
    humanTasksCompleted,
    habitCompletions: weekHabitLogs.length,
    habitPossible,
    habitCompletionPct,
    totalExerciseMinutes,
    totalSteps,
    averageMood,
    averageEnergy,
    wins,
    bottlenecks,
    recommendedFocus,
  };
}
