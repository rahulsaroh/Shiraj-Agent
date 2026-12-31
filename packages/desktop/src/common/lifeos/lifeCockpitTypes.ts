/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Primary navigation sections inside the futuristic Life OS cockpit rail. */
export type LifeRailSection = 'today' | 'week' | 'body' | 'reading' | 'goals' | 'people' | 'org';

/** Four core life balance pillars tracked daily. */
export type LifePillarKey = 'body' | 'mind' | 'work' | 'people';

export type LifeTaskPriority = 'low' | 'normal' | 'high';

export type LifeTodayTask = {
  id: string;
  title: string;
  completed: boolean;
  pillar: LifePillarKey;
  /** Optional scheduled clock time label (e.g. "4:00 PM" or "16:00"). */
  dueTimeLabel?: string;
  /** Optional ISO date key (`YYYY-MM-DD`). */
  dateKey: string;
  priority: LifeTaskPriority;
  createdAt: number;
  completedAt?: number;
};

export type LifeSupplementTiming = 'morning' | 'midday' | 'evening' | 'anytime';

export type LifeSupplementItem = {
  id: string;
  name: string;
  doseLabel: string;
  timing: LifeSupplementTiming;
  takenToday: boolean;
  /** Optional lowercase aliases matched by the Smart Capture parser. */
  aliases?: string[];
  takenAt?: number;
};

export type LifeWaterLogEntry = {
  id: string;
  amountOz: number;
  timestamp: number;
};

export type LifeWaterState = {
  dateKey: string;
  consumedOz: number;
  goalOz: number;
  /** Ordered log entries for today supporting granular undo. */
  entries: LifeWaterLogEntry[];
};

export type LifeBookQuote = {
  id: string;
  text: string;
  page?: number;
  createdAt: number;
};

export type LifeBookStatus = 'reading' | 'queued' | 'finished';

export type LifeBookItem = {
  id: string;
  title: string;
  author: string;
  currentPage: number;
  totalPages: number;
  status: LifeBookStatus;
  /** Pages read today toward the daily reading target. */
  pagesReadToday: number;
  quotes: LifeBookQuote[];
  updatedAt: number;
};

export type LifePersonRelation = 'family' | 'friend' | 'mentor' | 'colleague' | 'client';

export type LifePersonItem = {
  id: string;
  name: string;
  relation: LifePersonRelation;
  /** Desired check-in cadence in days. */
  cadenceDays: number;
  /** ISO date key (`YYYY-MM-DD`) of last contact. */
  lastContactDateKey?: string;
  notes?: string;
  contactedToday: boolean;
  /** Optional aliases matched by the Smart Capture parser (e.g. ["mom", "mother"]). */
  aliases?: string[];
};

export type LifeGoalStep = {
  id: string;
  title: string;
  done: boolean;
};

export type LifeGoalItem = {
  id: string;
  title: string;
  pillar: LifePillarKey;
  targetDate?: string;
  steps: LifeGoalStep[];
  progressPct: number;
  updatedAt: number;
};

export type LifeWorkoutExercise = {
  id: string;
  name: string;
  sets: number;
  reps: string;
  weightLabel?: string;
  completed: boolean;
};

export type LifeWorkoutDay = {
  id: string;
  dayLabel: string;
  focusTitle: string;
  durationMin: number;
  completed: boolean;
  exercises: LifeWorkoutExercise[];
};

export type LifeCockpitPillarScore = {
  pillar: LifePillarKey;
  label: string;
  /** Completion percentage from 0 to 100. */
  pct: number;
  doneCount: number;
  totalCount: number;
  completed: boolean;
};

export type LifePillarSummary = {
  scores: Record<LifePillarKey, LifeCockpitPillarScore>;
  ordered: LifeCockpitPillarScore[];
  overallPct: number;
  allDone: boolean;
};

/** Individual action extracted from a Smart Capture natural-language utterance. */
export type SmartCaptureAction =
  | {
      id: string;
      kind: 'supplement_take';
      rawText: string;
      label: string;
      pillar: 'body';
      supplementName: string;
      matchedSupplementId?: string;
    }
  | {
      id: string;
      kind: 'water_add';
      rawText: string;
      label: string;
      pillar: 'body';
      amountOz: number;
    }
  | {
      id: string;
      kind: 'reading_pages';
      rawText: string;
      label: string;
      pillar: 'mind';
      pages: number;
      bookTitleHint?: string;
      matchedBookId?: string;
    }
  | {
      id: string;
      kind: 'person_contact';
      rawText: string;
      label: string;
      pillar: 'people';
      personName: string;
      matchedPersonId?: string;
      mode: 'log_contact' | 'schedule_call';
      dueTimeLabel?: string;
    }
  | {
      id: string;
      kind: 'task_add';
      rawText: string;
      label: string;
      pillar: LifePillarKey;
      title: string;
      dueTimeLabel?: string;
      priority: LifeTaskPriority;
    }
  | {
      id: string;
      kind: 'workout_complete';
      rawText: string;
      label: string;
      pillar: 'body';
      workoutLabel?: string;
    };

export type SmartCaptureParseResult = {
  input: string;
  actions: SmartCaptureAction[];
  /** Human-readable preview chips derived directly from `actions`. */
  chips: Array<{ id: string; kind: SmartCaptureAction['kind']; label: string; pillar: LifePillarKey }>;
};

export type SmartCaptureUndoSnapshot = {
  id: string;
  label: string;
  createdAt: number;
  kind: 'smart_capture' | 'water';
  previousState: LifeCockpitState;
};

export type LifeCockpitState = {
  schemaVersion: 1;
  dateKey: string;
  activeSection: LifeRailSection;
  dailyReadingGoalPages: number;
  tasks: LifeTodayTask[];
  /** Snapshot for the calendar day preceding dateKey. */
  yesterdayAchievements?: Pick<LifeTodayTask, 'id' | 'title'>[];
  supplements: LifeSupplementItem[];
  water: LifeWaterState;
  books: LifeBookItem[];
  people: LifePersonItem[];
  goals: LifeGoalItem[];
  workoutPlan: LifeWorkoutDay[];
  streakDays: number;
  /** Recent completed date keys (`YYYY-MM-DD`) used for streaks & weekly rollup. */
  completedDateKeys: string[];
  updatedAt: number;
};

export const LIFE_COCKPIT_STORAGE_KEY = 'aionui:life-cockpit-v2';
export const LIFE_COCKPIT_UNDO_STORAGE_KEY = 'aionui:life-cockpit-undo-v2';
export const LIFE_COCKPIT_MAX_PAYLOAD_BYTES = 1_048_576; // 1 MB

const ISO_DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Runtime type guard validating a `LifeCockpitState` payload received across
 * IPC boundaries, from disk storage, or from `localStorage`.
 */
export function isValidLifeCockpitState(value: unknown): value is LifeCockpitState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;

  if (candidate.schemaVersion !== 1) return false;
  if (typeof candidate.dateKey !== 'string' || !ISO_DATE_KEY_RE.test(candidate.dateKey)) return false;
  if (typeof candidate.updatedAt !== 'number' || !Number.isFinite(candidate.updatedAt)) return false;

  const water = candidate.water;
  if (!water || typeof water !== 'object' || Array.isArray(water)) return false;
  const w = water as Record<string, unknown>;
  if (typeof w.consumedOz !== 'number' || !Number.isFinite(w.consumedOz)) return false;
  if (typeof w.goalOz !== 'number' || !Number.isFinite(w.goalOz)) return false;
  if (!Array.isArray(w.entries)) return false;

  const achievements = candidate.yesterdayAchievements;
  if (
    achievements !== undefined &&
    (!Array.isArray(achievements) ||
      !achievements.every((task) => task && typeof task.id === 'string' && typeof task.title === 'string'))
  ) {
    return false;
  }

  return (
    Array.isArray(candidate.tasks) &&
    Array.isArray(candidate.supplements) &&
    Array.isArray(candidate.books) &&
    Array.isArray(candidate.people) &&
    Array.isArray(candidate.goals) &&
    Array.isArray(candidate.workoutPlan) &&
    Array.isArray(candidate.completedDateKeys)
  );
}
