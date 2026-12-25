/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  EcoHabit,
  EcoHabitCadence,
  EcoHabitLog,
  EcoHealthDailyLog,
  EcoSheetSyncBinding,
  EcoStepsDaily,
  EcoWorkout,
} from './types';

// ─── Shared Pure Helpers ────────────────────────────────────────────────────

const MONTH_ABBR: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const pad2 = (n: number): string => String(n).padStart(2, '0');

function slugify(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'item'
  );
}

function parseBool(raw: string): boolean {
  const s = raw.trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'y' || s === 'done' || s === 'x' || s === '✓';
}

function parseNum(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseTimestampMs(raw: string, fallbackDateKey: string): number {
  const trimmed = raw.trim();
  if (trimmed) {
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) return parsed;
  }
  const fallback = Date.parse(`${fallbackDateKey}T00:00:00Z`);
  return Number.isFinite(fallback) ? fallback : 0;
}

/**
 * Converts a 0-based column index into Google Sheets A1 column letters (0 -> A, 25 -> Z, 26 -> AA).
 */
export function columnIndexToA1(index: number): string {
  let n = Math.max(0, Math.floor(index));
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
}

/**
 * Normalizes common Google Sheets date strings and serial numbers to `YYYY-MM-DD`.
 * Supports ISO (`2026-12-25`, `2026-12-25T08:00:00Z`), Habit Tracker (`1-Jan-2026`),
 * slash dates (`2026/01/05`, `01/15/2026`), and Google Sheets epoch serials.
 */
export function normalizeSheetDateKey(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;

  // ISO YYYY-MM-DD prefix
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // YYYY/MM/DD
  const ymdSlash = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(text);
  if (ymdSlash) {
    const y = Number(ymdSlash[1]);
    const m = Number(ymdSlash[2]);
    const d = Number(ymdSlash[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // D-MMM-YYYY or D MMM YYYY (Habit Tracker legacy / formatted sheets: "1-Jan-2026")
  const dMonY = /^(\d{1,2})[-\s]([A-Za-z]{3,4})[-\s](\d{4})$/.exec(text);
  if (dMonY) {
    const d = Number(dMonY[1]);
    const m = MONTH_ABBR[dMonY[2].toLowerCase()];
    const y = Number(dMonY[3]);
    if (m && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // MMM D, YYYY ("Jan 1, 2026")
  const monDY = /^([A-Za-z]{3,4})\s+(\d{1,2}),?\s+(\d{4})$/.exec(text);
  if (monDY) {
    const m = MONTH_ABBR[monDY[1].toLowerCase()];
    const d = Number(monDY[2]);
    const y = Number(monDY[3]);
    if (m && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // MM/DD/YYYY
  const mdySlash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (mdySlash) {
    const m = Number(mdySlash[1]);
    const d = Number(mdySlash[2]);
    const y = Number(mdySlash[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // Google Sheets serial date (days since 1899-12-30)
  if (/^\d{5}(\.\d+)?$/.test(text)) {
    const serial = Number(text);
    if (serial >= 30000 && serial <= 80000) {
      const utcMs = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000;
      return new Date(utcMs).toISOString().slice(0, 10);
    }
  }

  return null;
}

function buildHeaderMap(headerRow: string[] | undefined): Map<string, number> {
  const map = new Map<string, number>();
  if (!headerRow) return map;
  headerRow.forEach((cell, idx) => {
    const key = cell.trim().toLowerCase();
    if (key && !map.has(key)) map.set(key, idx);
  });
  return map;
}

function getCell(row: string[], headerMap: Map<string, number>, ...aliases: string[]): string {
  for (const alias of aliases) {
    const idx = headerMap.get(alias.toLowerCase());
    if (idx !== undefined) {
      const value = (row[idx] ?? '').trim();
      if (value !== '') return value;
    }
  }
  return '';
}

// ─── 1. AI Gym Mentor SyncSchemaV2 Parser (7 Data Tabs) ─────────────────────

export type GymMentorTabName =
  | 'Workouts_Log'
  | 'Cardio_Log'
  | 'Body_Measurements'
  | 'Body_Targets'
  | 'Workout_Routines'
  | 'Custom_Exercises'
  | 'Profile_Settings';

export type GymBodyMeasurement = {
  syncId: string;
  dateKey: string;
  weight: number | null;
  bodyFatPct: number | null;
  subcutaneousFatPct: number | null;
  visceralFat: number | null;
  heightCm: number | null;
  neck: number | null;
  chest: number | null;
  shoulders: number | null;
  waist: number | null;
  navelWaist: number | null;
  hips: number | null;
  notes: string | null;
  updatedAt: number;
};

export type GymBodyTarget = {
  syncId: string;
  metric: string;
  targetValue: number | null;
  unit: string | null;
  targetDate: string | null;
  notes: string | null;
  updatedAt: number;
};

export type GymWorkoutRoutine = {
  syncId: string;
  name: string;
  splitDay: string | null;
  exercises: string[];
  notes: string | null;
  updatedAt: number;
};

export type GymCustomExercise = {
  exerciseKey: string;
  name: string;
  muscleGroup: string | null;
  equipment: string | null;
  notes: string | null;
  updatedAt: number;
};

export type GymMentorParseResult = {
  workouts: EcoWorkout[];
  cardio: EcoWorkout[];
  bodyMeasurements: GymBodyMeasurement[];
  bodyTargets: GymBodyTarget[];
  workoutRoutines: GymWorkoutRoutine[];
  customExercises: GymCustomExercise[];
  profileSettings: Record<string, string>;
  dailyHealthPatches: Array<Partial<EcoHealthDailyLog> & { dateKey: string; syncId: string; source: string }>;
  warnings: string[];
};

/**
 * Parses AI Gym Mentor `Workouts_Log` rows into normalized `EcoWorkout` strength records.
 */
export function parseGymMentorWorkoutsLog(matrix: string[][], source = 'gym_mentor_sheet'): EcoWorkout[] {
  if (matrix.length < 2) return [];
  const headers = buildHeaderMap(matrix[0]);
  const dedup = new Map<string, EcoWorkout>();

  for (let i = 1; i < matrix.length; i++) {
    const row = matrix[i];
    const dateKey = normalizeSheetDateKey(getCell(row, headers, 'Date'));
    const exerciseName = getCell(row, headers, 'Exercise Name');
    if (!dateKey || !exerciseName) continue;

    const workoutName = getCell(row, headers, 'Workout Name') || 'Workout';
    const unitRaw = getCell(row, headers, 'Unit').toLowerCase();
    const unit: 'kg' | 'lbs' = unitRaw === 'lbs' || unitRaw === 'lb' ? 'lbs' : 'kg';
    const workoutSyncId = getCell(row, headers, 'Workout Sync ID') || `gym_w:${dateKey}:${slugify(workoutName)}`;
    const setNumber = Math.max(1, Math.round(parseNum(getCell(row, headers, 'Set #', 'Set')) ?? 1));
    const exerciseKey = getCell(row, headers, 'Exercise Key') || slugify(exerciseName);
    const syncId = getCell(row, headers, 'Set Sync ID') || `gym_set:${workoutSyncId}:${exerciseKey}:${setNumber}`;
    const updatedAt = parseTimestampMs(getCell(row, headers, 'Updated At'), dateKey);
    const setNotes = getCell(row, headers, 'Set Notes');
    const workoutNotes = getCell(row, headers, 'Workout Notes');
    const combinedNotes = [setNotes, workoutNotes].filter(Boolean).join(' | ') || null;

    dedup.set(syncId, {
      id: syncId,
      syncId,
      workoutSyncId,
      dateKey,
      startTime: getCell(row, headers, 'Start Time') || null,
      workoutName,
      kind: 'strength',
      durationMinutes: parseNum(getCell(row, headers, 'Duration (min)', 'Duration')) ?? 0,
      exerciseName,
      setNumber,
      setType: getCell(row, headers, 'Set Type') || 'working',
      weight: parseNum(getCell(row, headers, 'Weight')),
      unit,
      reps: parseNum(getCell(row, headers, 'Reps')),
      rpe: parseNum(getCell(row, headers, 'RPE')),
      rir: parseNum(getCell(row, headers, 'RIR')),
      isPr: parseBool(getCell(row, headers, 'Is PR')),
      distanceKm: null,
      calories: null,
      avgHr: null,
      peakHr: null,
      notes: combinedNotes,
      source,
      updatedAt,
    });
  }

  return Array.from(dedup.values());
}

/**
 * Parses AI Gym Mentor `Cardio_Log` rows into normalized `EcoWorkout` cardio records.
 */
export function parseGymMentorCardioLog(matrix: string[][], source = 'gym_mentor_sheet'): EcoWorkout[] {
  if (matrix.length < 2) return [];
  const headers = buildHeaderMap(matrix[0]);
  const dedup = new Map<string, EcoWorkout>();

  for (let i = 1; i < matrix.length; i++) {
    const row = matrix[i];
    const dateKey = normalizeSheetDateKey(getCell(row, headers, 'Date'));
    if (!dateKey) continue;

    const name = getCell(row, headers, 'Name', 'Cardio Type') || 'Cardio Session';
    const cardioType = getCell(row, headers, 'Cardio Type') || name;
    const durationMinutes = parseNum(getCell(row, headers, 'Duration (min)', 'Duration')) ?? 0;
    const syncId =
      getCell(row, headers, 'Cardio Sync ID') ||
      `gym_cardio:${dateKey}:${slugify(name)}:${Math.round(durationMinutes)}`;
    const updatedAt = parseTimestampMs(getCell(row, headers, 'Updated At'), dateKey);

    dedup.set(syncId, {
      id: syncId,
      syncId,
      workoutSyncId: syncId,
      dateKey,
      startTime: null,
      workoutName: name,
      kind: 'cardio',
      durationMinutes,
      exerciseName: cardioType,
      setNumber: null,
      setType: 'cardio',
      weight: null,
      unit: 'kg',
      reps: null,
      rpe: null,
      rir: null,
      isPr: false,
      distanceKm: parseNum(getCell(row, headers, 'Distance (km)', 'Distance')),
      calories: parseNum(getCell(row, headers, 'Calories')),
      avgHr: parseNum(getCell(row, headers, 'Avg HR')),
      peakHr: parseNum(getCell(row, headers, 'Peak HR')),
      notes: getCell(row, headers, 'Notes') || null,
      source,
      updatedAt,
    });
  }

  return Array.from(dedup.values());
}

/**
 * Parses all 7 AI Gym Mentor `SyncSchemaV2` data tabs into normalized workouts,
 * body metrics, routines, custom exercises, profile settings, and daily health patches.
 */
export function parseGymMentorV2Tabs(
  tabs: Partial<Record<GymMentorTabName, string[][]>>,
  source = 'gym_mentor_sheet'
): GymMentorParseResult {
  const warnings: string[] = [];
  const workouts = tabs.Workouts_Log ? parseGymMentorWorkoutsLog(tabs.Workouts_Log, source) : [];
  const cardio = tabs.Cardio_Log ? parseGymMentorCardioLog(tabs.Cardio_Log, source) : [];

  // Body_Measurements
  const bodyMeasurements: GymBodyMeasurement[] = [];
  if (tabs.Body_Measurements && tabs.Body_Measurements.length >= 2) {
    const h = buildHeaderMap(tabs.Body_Measurements[0]);
    const seen = new Map<string, GymBodyMeasurement>();
    for (let i = 1; i < tabs.Body_Measurements.length; i++) {
      const row = tabs.Body_Measurements[i];
      const dateKey = normalizeSheetDateKey(getCell(row, h, 'Date'));
      if (!dateKey) continue;
      const syncId = getCell(row, h, 'Measurement Sync ID') || `gym_measure:${dateKey}`;
      seen.set(syncId, {
        syncId,
        dateKey,
        weight: parseNum(getCell(row, h, 'Weight')),
        bodyFatPct: parseNum(getCell(row, h, 'Body Fat %', 'Body Fat')),
        subcutaneousFatPct: parseNum(getCell(row, h, 'Subcutaneous Fat %')),
        visceralFat: parseNum(getCell(row, h, 'Visceral Fat')),
        heightCm: parseNum(getCell(row, h, 'Height (cm)', 'Height')),
        neck: parseNum(getCell(row, h, 'Neck')),
        chest: parseNum(getCell(row, h, 'Chest')),
        shoulders: parseNum(getCell(row, h, 'Shoulders')),
        waist: parseNum(getCell(row, h, 'Waist')),
        navelWaist: parseNum(getCell(row, h, 'Navel Waist')),
        hips: parseNum(getCell(row, h, 'Hips')),
        notes: getCell(row, h, 'Notes') || null,
        updatedAt: parseTimestampMs(getCell(row, h, 'Updated At'), dateKey),
      });
    }
    bodyMeasurements.push(...seen.values());
  }

  // Body_Targets
  const bodyTargets: GymBodyTarget[] = [];
  if (tabs.Body_Targets && tabs.Body_Targets.length >= 2) {
    const h = buildHeaderMap(tabs.Body_Targets[0]);
    const seen = new Map<string, GymBodyTarget>();
    for (let i = 1; i < tabs.Body_Targets.length; i++) {
      const row = tabs.Body_Targets[i];
      const metric = getCell(row, h, 'Metric', 'Target Name', 'Name');
      if (!metric) continue;
      const syncId = getCell(row, h, 'Target Sync ID') || `gym_target:${slugify(metric)}`;
      const targetDate = normalizeSheetDateKey(getCell(row, h, 'Target Date', 'Date'));
      seen.set(syncId, {
        syncId,
        metric,
        targetValue: parseNum(getCell(row, h, 'Target Value', 'Target', 'Value')),
        unit: getCell(row, h, 'Unit') || null,
        targetDate,
        notes: getCell(row, h, 'Notes') || null,
        updatedAt: parseTimestampMs(getCell(row, h, 'Updated At'), targetDate ?? '2027-01-01'),
      });
    }
    bodyTargets.push(...seen.values());
  }

  // Workout_Routines
  const workoutRoutines: GymWorkoutRoutine[] = [];
  if (tabs.Workout_Routines && tabs.Workout_Routines.length >= 2) {
    const h = buildHeaderMap(tabs.Workout_Routines[0]);
    const seen = new Map<string, GymWorkoutRoutine>();
    for (let i = 1; i < tabs.Workout_Routines.length; i++) {
      const row = tabs.Workout_Routines[i];
      const name = getCell(row, h, 'Routine Name', 'Name', 'Workout Name');
      if (!name) continue;
      const syncId = getCell(row, h, 'Template Sync ID') || `gym_routine:${slugify(name)}`;
      const rawExercises = getCell(row, h, 'Exercises', 'Exercise List');
      const exercises = rawExercises
        ? rawExercises
            .split(/[,;|]/)
            .map((e) => e.trim())
            .filter(Boolean)
        : [];
      seen.set(syncId, {
        syncId,
        name,
        splitDay: getCell(row, h, 'Day', 'Split Day', 'Category') || null,
        exercises,
        notes: getCell(row, h, 'Notes') || null,
        updatedAt: parseTimestampMs(getCell(row, h, 'Updated At'), '2027-01-01'),
      });
    }
    workoutRoutines.push(...seen.values());
  }

  // Custom_Exercises
  const customExercises: GymCustomExercise[] = [];
  if (tabs.Custom_Exercises && tabs.Custom_Exercises.length >= 2) {
    const h = buildHeaderMap(tabs.Custom_Exercises[0]);
    const seen = new Map<string, GymCustomExercise>();
    for (let i = 1; i < tabs.Custom_Exercises.length; i++) {
      const row = tabs.Custom_Exercises[i];
      const name = getCell(row, h, 'Exercise Name', 'Name');
      const exerciseKey = getCell(row, h, 'Exercise Key') || (name ? slugify(name) : '');
      if (!exerciseKey) continue;
      seen.set(exerciseKey, {
        exerciseKey,
        name: name || exerciseKey,
        muscleGroup: getCell(row, h, 'Muscle Group', 'Primary Muscle', 'Category') || null,
        equipment: getCell(row, h, 'Equipment') || null,
        notes: getCell(row, h, 'Notes') || null,
        updatedAt: parseTimestampMs(getCell(row, h, 'Updated At'), '2027-01-01'),
      });
    }
    customExercises.push(...seen.values());
  }

  // Profile_Settings
  const profileSettings: Record<string, string> = {};
  if (tabs.Profile_Settings && tabs.Profile_Settings.length >= 2) {
    const h = buildHeaderMap(tabs.Profile_Settings[0]);
    for (let i = 1; i < tabs.Profile_Settings.length; i++) {
      const row = tabs.Profile_Settings[i];
      const key = getCell(row, h, 'Key', 'Setting');
      const value = getCell(row, h, 'Value');
      if (key) profileSettings[key] = value;
    }
  }

  // Roll up daily exercise minutes & active calories by unique strength session + cardio logs
  const strengthSessionsByDate = new Map<string, Map<string, number>>();
  for (const w of workouts) {
    let sessions = strengthSessionsByDate.get(w.dateKey);
    if (!sessions) {
      sessions = new Map<string, number>();
      strengthSessionsByDate.set(w.dateKey, sessions);
    }
    const existing = sessions.get(w.workoutSyncId) ?? 0;
    if (w.durationMinutes > existing) sessions.set(w.workoutSyncId, w.durationMinutes);
  }

  const dailyTotals = new Map<string, { minutes: number; calories: number; updatedAt: number }>();
  for (const [dateKey, sessions] of strengthSessionsByDate.entries()) {
    let totalMinutes = 0;
    for (const mins of sessions.values()) totalMinutes += mins;
    dailyTotals.set(dateKey, {
      minutes: Math.round(totalMinutes),
      calories: 0,
      updatedAt: Date.parse(`${dateKey}T23:59:00Z`) || 0,
    });
  }
  for (const c of cardio) {
    const current = dailyTotals.get(c.dateKey) ?? { minutes: 0, calories: 0, updatedAt: c.updatedAt };
    current.minutes = Math.round(current.minutes + c.durationMinutes);
    current.calories = Math.round(current.calories + (c.calories ?? 0));
    current.updatedAt = Math.max(current.updatedAt, c.updatedAt);
    dailyTotals.set(c.dateKey, current);
  }

  const dailyHealthPatches = Array.from(dailyTotals.entries())
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([dateKey, agg]) => ({
      dateKey,
      exerciseMinutes: agg.minutes,
      activeCalories: agg.calories,
      source,
      syncId: `health:${source}:${dateKey}`,
      updatedAt: agg.updatedAt,
    }));

  if (!tabs.Workouts_Log && !tabs.Cardio_Log) {
    warnings.push('Neither Workouts_Log nor Cardio_Log tab was provided.');
  }

  return {
    workouts,
    cardio,
    bodyMeasurements,
    bodyTargets,
    workoutRoutines,
    customExercises,
    profileSettings,
    dailyHealthPatches,
    warnings,
  };
}

// ─── 2. Habit Tracker Dual-Layout Matrix Parser & 2-Way Write-Back ──────────

export type HabitTrackerLayoutKind = 'v2_metadata_row16' | 'legacy_row3';

export type HabitTrackerParseResult = {
  layout: HabitTrackerLayoutKind;
  cadence: EcoHabitCadence;
  dataStartRowIndex: number;
  habits: EcoHabit[];
  logs: EcoHabitLog[];
  /** Maps YYYY-MM-DD -> 1-based Google Sheets row number */
  dateRowMap: Record<string, number>;
  /** Maps habitId -> 0-based column index */
  habitColMap: Record<string, number>;
};

export type HabitCellWriteRequest = {
  habitId: string;
  habitName?: string;
  dateKey: string;
  completed: boolean;
};

export type HabitSheetWritePlan = {
  batchUpdates: Array<{ range: string; values: string[][] }>;
  appendRows: Array<{ range: string; values: string[][] }>;
  unmatchedHabits: string[];
};

const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function inferCadenceFromTabName(tabName: string): EcoHabitCadence {
  const lower = tabName.toLowerCase();
  if (lower.includes('week')) return 'weekly';
  if (lower.includes('month')) return 'monthly';
  if (lower.includes('quarter')) return 'quarterly';
  if (lower.includes('year')) return 'yearly';
  return 'daily';
}

function defaultTargetPerWeek(cadence: EcoHabitCadence): number {
  switch (cadence) {
    case 'daily':
      return 7;
    case 'weekdays':
      return 5;
    case 'weekends':
      return 2;
    default:
      return 1;
  }
}

/**
 * Auto-detects Habit Tracker V2 (Rows 1-15 metadata with UUID in Row 15, data Row 16+)
 * vs. Legacy matrix (Row 1 names, Row 2 XP totals, data Row 3+) and parses all habits & logs.
 */
export function parseHabitTrackerSheet(
  matrix: string[][],
  options: {
    tabName?: string;
    externalSheetId?: string | null;
    departmentId?: string | null;
    appId?: string;
    source?: string;
    nowMs?: number;
  } = {}
): HabitTrackerParseResult {
  const tabName = options.tabName ?? 'Daily Habits';
  const cadence = inferCadenceFromTabName(tabName);
  const nowMs = options.nowMs ?? 0;
  const source = options.source ?? 'habit_tracker_sheet';
  const appId = options.appId ?? 'habit_tracker';

  if (matrix.length === 0) {
    return {
      layout: 'legacy_row3',
      cadence,
      dataStartRowIndex: 2,
      habits: [],
      logs: [],
      dateRowMap: {},
      habitColMap: {},
    };
  }

  // Detect V2: Row 15 (index 14) contains UUIDs or non-empty habit IDs across G+ AND Row 16+ has dates in Col E
  const row15 = matrix[14] ?? [];
  const hasUuidInRow15 = row15.slice(6).some((cell) => UUID_LIKE_RE.test((cell ?? '').trim()));
  const row16HasDate = matrix.length > 15 && normalizeSheetDateKey(matrix[15]?.[4]) !== null;
  const row3HasDate = matrix.length > 2 && normalizeSheetDateKey(matrix[2]?.[4]) !== null;
  const isV2 = hasUuidInRow15 || (row16HasDate && !row3HasDate && matrix.length >= 16);

  const layout: HabitTrackerLayoutKind = isV2 ? 'v2_metadata_row16' : 'legacy_row3';
  const dataStartRowIndex = isV2 ? 15 : 2;
  const nameRow = matrix[0] ?? [];
  const freqRow = isV2 ? (matrix[2] ?? []) : [];
  const categoryRow = isV2 ? (matrix[4] ?? []) : [];
  const uuidRow = isV2 ? row15 : [];

  const habits: EcoHabit[] = [];
  const habitColMap: Record<string, number> = {};
  const colToHabit = new Map<number, EcoHabit>();

  for (let col = 6; col < nameRow.length; col++) {
    const rawName = (nameRow[col] ?? '').trim();
    if (!rawName) continue;
    const rawUuid = (uuidRow[col] ?? '').trim();
    const habitId = rawUuid || `ht_${cadence}_${slugify(rawName)}`;
    const freqText = (freqRow[col] ?? '').trim().toLowerCase();
    const habitCadence: EcoHabitCadence = freqText ? inferCadenceFromTabName(freqText) : cadence;
    const category = (categoryRow[col] ?? '').trim() || 'General';

    const habit: EcoHabit = {
      id: habitId,
      departmentId: options.departmentId ?? null,
      projectId: null,
      goalId: null,
      appId,
      externalSheetId: options.externalSheetId ?? null,
      name: rawName,
      category,
      cadence: habitCadence,
      targetValue: null,
      targetUnit: null,
      targetPerWeek: defaultTargetPerWeek(habitCadence),
      active: true,
      colorToken: null,
      createdAt: nowMs,
      updatedAt: nowMs,
    };

    habits.push(habit);
    habitColMap[habitId] = col;
    colToHabit.set(col, habit);
  }

  const logs: EcoHabitLog[] = [];
  const dateRowMap: Record<string, number> = {};

  for (let r = dataStartRowIndex; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    const dateKey = normalizeSheetDateKey(row[4]);
    if (!dateKey) continue;
    dateRowMap[dateKey] = r + 1; // 1-based Google Sheets row

    const updatedAt = nowMs || Date.parse(`${dateKey}T00:00:00Z`) || 0;
    for (const [col, habit] of colToHabit.entries()) {
      const cellVal = (row[col] ?? '').trim();
      if (cellVal === '') continue;
      const completed = parseBool(cellVal);
      const syncId = `habit:${habit.id}:${dateKey}`;
      logs.push({
        id: syncId,
        habitId: habit.id,
        dateKey,
        completed,
        value: completed ? 1 : 0,
        unit: null,
        notes: null,
        source,
        syncId,
        updatedAt,
      });
    }
  }

  return {
    layout,
    cadence,
    dataStartRowIndex,
    habits,
    logs,
    dateRowMap,
    habitColMap,
  };
}

function escapeTabName(tabName: string): string {
  const escaped = tabName.replace(/'/g, "''");
  return `'${escaped}'`;
}

function formatDateMetaColumns(dateKey: string): [string, string, string, string, string, string] {
  const dt = new Date(`${dateKey}T00:00:00Z`);
  const year = String(dt.getUTCFullYear());
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const month = months[dt.getUTCMonth()] ?? 'Jan';
  const startOfYear = Date.UTC(dt.getUTCFullYear(), 0, 1);
  const weekNum = Math.floor((dt.getTime() - startOfYear) / (7 * 86400000)) + 1;
  const dayName = days[dt.getUTCDay()] ?? 'Mon';
  return [year, month, `W${weekNum}`, dayName, dateKey, '0'];
}

/**
 * Pure reverse serializer for 2-way Habit Tracker / Habit Flow Google Sheets write-back.
 * Updates existing date rows in place via exact A1 cell coordinates and builds safe append rows
 * for missing dates (avoiding hardcoded A1000 overwrite bugs).
 */
export function serializeHabitCellUpdates(
  tabName: string,
  parsed: Pick<HabitTrackerParseResult, 'habits' | 'dateRowMap' | 'habitColMap'>,
  updates: HabitCellWriteRequest[]
): HabitSheetWritePlan {
  const quotedTab = escapeTabName(tabName);
  const batchUpdates: Array<{ range: string; values: string[][] }> = [];
  const unmatchedHabits: string[] = [];
  const pendingNewRows = new Map<string, Map<number, boolean>>();

  const nameToCol = new Map<string, number>();
  for (const habit of parsed.habits) {
    const col = parsed.habitColMap[habit.id];
    if (col !== undefined) nameToCol.set(habit.name.trim().toLowerCase(), col);
  }

  let maxCol = 5;
  for (const col of Object.values(parsed.habitColMap)) {
    if (col > maxCol) maxCol = col;
  }

  for (const upd of updates) {
    let col: number | undefined = parsed.habitColMap[upd.habitId];
    if (col === undefined && upd.habitName) {
      col = nameToCol.get(upd.habitName.trim().toLowerCase());
    }
    if (col === undefined) {
      unmatchedHabits.push(upd.habitId);
      continue;
    }

    const existingRowNumber = parsed.dateRowMap[upd.dateKey];
    if (existingRowNumber !== undefined) {
      const colLetter = columnIndexToA1(col);
      batchUpdates.push({
        range: `${quotedTab}!${colLetter}${existingRowNumber}`,
        values: [[upd.completed ? 'TRUE' : 'FALSE']],
      });
    } else {
      let rowCells = pendingNewRows.get(upd.dateKey);
      if (!rowCells) {
        rowCells = new Map<number, boolean>();
        pendingNewRows.set(upd.dateKey, rowCells);
      }
      rowCells.set(col, upd.completed);
    }
  }

  const endColLetter = columnIndexToA1(maxCol);
  const appendRows: Array<{ range: string; values: string[][] }> = [];
  const sortedNewDates = Array.from(pendingNewRows.keys()).toSorted((a, b) => a.localeCompare(b));
  for (const dateKey of sortedNewDates) {
    const rowCells = pendingNewRows.get(dateKey)!;
    const meta = formatDateMetaColumns(dateKey);
    const fullRow = Array.from({ length: maxCol + 1 }, () => 'FALSE');
    for (let i = 0; i < 6; i++) fullRow[i] = meta[i];
    let completedCount = 0;
    for (const [col, completed] of rowCells.entries()) {
      fullRow[col] = completed ? 'TRUE' : 'FALSE';
      if (completed) completedCount += 1;
    }
    fullRow[5] = String(completedCount * 10);
    appendRows.push({
      range: `${quotedTab}!A:${endColLetter}`,
      values: [fullRow],
    });
  }

  return { batchUpdates, appendRows, unmatchedHabits };
}

// ─── 3. Habit Flow Parser (5 Frequency Tabs + Mood_Log) ─────────────────────

export type HabitFlowTabName = 'Daily' | 'Weekly' | 'Monthly' | 'Quarterly' | 'Yearly' | 'Mood_Log';

export type HabitFlowParseResult = {
  habits: EcoHabit[];
  logs: EcoHabitLog[];
  moodLogs: Array<Partial<EcoHealthDailyLog> & { dateKey: string; syncId: string; source: string }>;
};

const MOOD_TEXT_TO_SCORE: Record<string, number> = {
  awful: 1,
  rough: 1,
  terrible: 1,
  bad: 1,
  low: 2,
  sad: 2,
  stressed: 2,
  tired: 2,
  okay: 3,
  ok: 3,
  neutral: 3,
  fine: 3,
  good: 4,
  happy: 4,
  calm: 4,
  energized: 4,
  great: 5,
  amazing: 5,
  ecstatic: 5,
  awesome: 5,
};

function parseMoodScore(raw: string): number | null {
  const num = parseNum(raw);
  if (num !== null) return Math.max(1, Math.min(5, Math.round(num)));
  const lower = raw.trim().toLowerCase();
  return MOOD_TEXT_TO_SCORE[lower] ?? null;
}

/**
 * Parses Habit Flow's 5 frequency tabs (`Daily/Weekly/Monthly/Quarterly/Yearly`)
 * plus its `Mood_Log` (`Date, Mood, Emoji, Note, Activities`) into unified habits, logs & mood entries.
 */
export function parseHabitFlowTabs(
  tabs: Partial<Record<HabitFlowTabName, string[][]>>,
  options: {
    externalSheetId?: string | null;
    departmentId?: string | null;
    source?: string;
    nowMs?: number;
  } = {}
): HabitFlowParseResult {
  const source = options.source ?? 'habit_flow_sheet';
  const nowMs = options.nowMs ?? 0;
  const habitMap = new Map<string, EcoHabit>();
  const logMap = new Map<string, EcoHabitLog>();

  const freqTabs: Array<Exclude<HabitFlowTabName, 'Mood_Log'>> = ['Daily', 'Weekly', 'Monthly', 'Quarterly', 'Yearly'];
  for (const tabName of freqTabs) {
    const matrix = tabs[tabName];
    if (!matrix || matrix.length < 2) continue;
    const cadence = inferCadenceFromTabName(tabName);
    const headerRow = matrix[0] ?? [];
    const colHabits = new Map<number, EcoHabit>();

    for (let col = 6; col < headerRow.length; col++) {
      const name = (headerRow[col] ?? '').trim();
      if (!name) continue;
      const habitId = `hf_${cadence}_${slugify(name)}`;
      const habit: EcoHabit = {
        id: habitId,
        departmentId: options.departmentId ?? null,
        projectId: null,
        goalId: null,
        appId: 'habit_flow',
        externalSheetId: options.externalSheetId ?? null,
        name,
        category: 'Habit Flow',
        cadence,
        targetValue: null,
        targetUnit: null,
        targetPerWeek: defaultTargetPerWeek(cadence),
        active: true,
        colorToken: null,
        createdAt: nowMs,
        updatedAt: nowMs,
      };
      habitMap.set(habitId, habit);
      colHabits.set(col, habit);
    }

    for (let r = 1; r < matrix.length; r++) {
      const row = matrix[r] ?? [];
      const dateKey = normalizeSheetDateKey(row[4]);
      if (!dateKey) continue;
      const updatedAt = nowMs || Date.parse(`${dateKey}T00:00:00Z`) || 0;
      for (const [col, habit] of colHabits.entries()) {
        const val = (row[col] ?? '').trim();
        if (val === '') continue;
        const completed = parseBool(val);
        const syncId = `habit:${habit.id}:${dateKey}`;
        logMap.set(syncId, {
          id: syncId,
          habitId: habit.id,
          dateKey,
          completed,
          value: completed ? 1 : 0,
          unit: null,
          notes: null,
          source,
          syncId,
          updatedAt,
        });
      }
    }
  }

  // Mood_Log: Date | Mood | Emoji | Note | Activities
  const moodMap = new Map<string, Partial<EcoHealthDailyLog> & { dateKey: string; syncId: string; source: string }>();
  if (tabs.Mood_Log && tabs.Mood_Log.length >= 2) {
    const h = buildHeaderMap(tabs.Mood_Log[0]);
    for (let i = 1; i < tabs.Mood_Log.length; i++) {
      const row = tabs.Mood_Log[i];
      const dateKey = normalizeSheetDateKey(getCell(row, h, 'Date'));
      if (!dateKey) continue;
      const moodRaw = getCell(row, h, 'Mood');
      const emoji = getCell(row, h, 'Emoji');
      const note = getCell(row, h, 'Note', 'Journal', 'Notes');
      const activitiesRaw = getCell(row, h, 'Activities', 'Tags');
      const tags = activitiesRaw
        ? activitiesRaw
            .split(/[,;|]/)
            .map((t) => t.trim())
            .filter(Boolean)
        : [];
      if (emoji && !tags.includes(emoji)) tags.unshift(emoji);

      const syncId = `mood:habit_flow:${dateKey}`;
      moodMap.set(dateKey, {
        dateKey,
        moodScore: parseMoodScore(moodRaw),
        emotionTags: tags,
        journalNote: note || null,
        source,
        syncId,
        updatedAt: nowMs || Date.parse(`${dateKey}T21:00:00Z`) || 0,
      });
    }
  }

  return {
    habits: Array.from(habitMap.values()),
    logs: Array.from(logMap.values()),
    moodLogs: Array.from(moodMap.values()),
  };
}

// ─── 4. Generic Column-Mapped Table Parser (generic_table_v1) ───────────────

export type GenericTableTargetKind = 'steps' | 'workouts' | 'habits' | 'tasks' | 'custom_metrics';

export type GenericSheetTaskRow = {
  syncId: string;
  dateKey: string;
  title: string;
  status: string;
  owner: string | null;
  departmentId: string | null;
  notes: string | null;
};

export type GenericSheetMetricRow = {
  syncId: string;
  dateKey: string;
  label: string;
  value: number | null;
  unit: string | null;
  notes: string | null;
};

export type GenericTableParseResult = {
  targetKind: GenericTableTargetKind;
  steps: EcoStepsDaily[];
  workouts: EcoWorkout[];
  habitLogs: EcoHabitLog[];
  tasks: GenericSheetTaskRow[];
  metrics: GenericSheetMetricRow[];
};

function inferGenericTargetKind(mapping: Record<string, string>): GenericTableTargetKind {
  if (mapping.steps) return 'steps';
  if (mapping.workoutName || mapping.exerciseName) return 'workouts';
  if (mapping.habitName || mapping.habitId) return 'habits';
  if (mapping.taskTitle || mapping.title) return 'tasks';
  return 'custom_metrics';
}

/**
 * Parses an arbitrary Google Sheet using `EcoSheetSyncBinding.columnMapping`
 * into steps, workouts, habit logs, tasks, or custom metrics.
 */
export function parseGenericSheetTable(
  matrix: string[][],
  binding: Pick<EcoSheetSyncBinding, 'appId' | 'departmentId' | 'columnMapping'>,
  options: { targetKind?: GenericTableTargetKind; source?: string; nowMs?: number } = {}
): GenericTableParseResult {
  const mapping = binding.columnMapping;
  const targetKind = options.targetKind ?? inferGenericTargetKind(mapping);
  const source = options.source ?? `sheet:${binding.appId}`;
  const nowMs = options.nowMs ?? 0;

  const result: GenericTableParseResult = {
    targetKind,
    steps: [],
    workouts: [],
    habitLogs: [],
    tasks: [],
    metrics: [],
  };

  if (matrix.length < 2) return result;
  const headers = buildHeaderMap(matrix[0]);

  const mapped = (row: string[], field: string, ...fallbackHeaders: string[]): string => {
    const colName = mapping[field];
    const candidates = colName ? [colName, ...fallbackHeaders] : fallbackHeaders;
    return getCell(row, headers, ...candidates);
  };

  for (let i = 1; i < matrix.length; i++) {
    const row = matrix[i];
    const dateKey = normalizeSheetDateKey(mapped(row, 'date', 'Date')) ?? '';
    if (!dateKey && targetKind !== 'tasks') continue;
    const explicitSyncId = mapped(row, 'syncId', 'Sync ID', 'ID');
    const updatedAt = parseTimestampMs(mapped(row, 'updatedAt', 'Updated At'), dateKey || '2027-01-01') || nowMs;

    if (targetKind === 'steps') {
      const stepsVal = Math.max(0, Math.round(parseNum(mapped(row, 'steps', 'Steps')) ?? 0));
      const syncId = explicitSyncId || `steps:${binding.appId}:${dateKey}`;
      result.steps.push({
        dateKey,
        steps: stepsVal,
        goalSteps: Math.max(1, Math.round(parseNum(mapped(row, 'goalSteps', 'Goal Steps', 'Goal')) ?? 8000)),
        distanceKm: parseNum(mapped(row, 'distanceKm', 'Distance (km)', 'Distance')) ?? 0,
        activeMinutes: Math.round(parseNum(mapped(row, 'activeMinutes', 'Active Minutes', 'Active Min')) ?? 0),
        calories: Math.round(parseNum(mapped(row, 'calories', 'Calories')) ?? 0),
        hourlySteps: [],
        sourceDevice: mapped(row, 'sourceDevice', 'Source') || binding.appId,
        syncId,
        updatedAt,
      });
    } else if (targetKind === 'workouts') {
      const workoutName = mapped(row, 'workoutName', 'Workout Name', 'Workout') || 'Workout';
      const exerciseName = mapped(row, 'exerciseName', 'Exercise Name', 'Exercise') || null;
      const syncId = explicitSyncId || `workout:${binding.appId}:${dateKey}:${slugify(workoutName)}:${i}`;
      result.workouts.push({
        id: syncId,
        syncId,
        workoutSyncId: syncId,
        dateKey,
        startTime: mapped(row, 'startTime', 'Start Time') || null,
        workoutName,
        kind: mapped(row, 'kind', 'Type').toLowerCase() === 'cardio' ? 'cardio' : 'strength',
        durationMinutes: parseNum(mapped(row, 'durationMinutes', 'Duration (min)', 'Duration')) ?? 0,
        exerciseName,
        setNumber: parseNum(mapped(row, 'setNumber', 'Set #')),
        setType: null,
        weight: parseNum(mapped(row, 'weight', 'Weight')),
        unit: mapped(row, 'unit', 'Unit').toLowerCase() === 'lbs' ? 'lbs' : 'kg',
        reps: parseNum(mapped(row, 'reps', 'Reps')),
        rpe: null,
        rir: null,
        isPr: parseBool(mapped(row, 'isPr', 'Is PR')),
        distanceKm: parseNum(mapped(row, 'distanceKm', 'Distance')),
        calories: parseNum(mapped(row, 'calories', 'Calories')),
        avgHr: parseNum(mapped(row, 'avgHr', 'Avg HR')),
        peakHr: parseNum(mapped(row, 'peakHr', 'Peak HR')),
        notes: mapped(row, 'notes', 'Notes') || null,
        source,
        updatedAt,
      });
    } else if (targetKind === 'habits') {
      const habitName = mapped(row, 'habitName', 'Habit', 'Name');
      const habitId = mapped(row, 'habitId', 'Habit ID') || (habitName ? `${binding.appId}_${slugify(habitName)}` : '');
      if (!habitId) continue;
      const completedRaw = mapped(row, 'completed', 'Completed', 'Done', 'Status');
      const value = parseNum(mapped(row, 'value', 'Value'));
      const completed = completedRaw ? parseBool(completedRaw) : (value ?? 0) > 0;
      const syncId = explicitSyncId || `habit:${habitId}:${dateKey}`;
      result.habitLogs.push({
        id: syncId,
        habitId,
        dateKey,
        completed,
        value,
        unit: mapped(row, 'unit', 'Unit') || null,
        notes: mapped(row, 'notes', 'Notes') || null,
        source,
        syncId,
        updatedAt,
      });
    } else if (targetKind === 'tasks') {
      const title = mapped(row, 'taskTitle', 'title', 'Title', 'Task');
      if (!title) continue;
      const syncId = explicitSyncId || `task:${binding.appId}:${dateKey || 'undated'}:${slugify(title)}`;
      result.tasks.push({
        syncId,
        dateKey,
        title,
        status: mapped(row, 'status', 'Status') || 'todo',
        owner: mapped(row, 'owner', 'Owner') || null,
        departmentId: binding.departmentId,
        notes: mapped(row, 'notes', 'Notes') || null,
      });
    } else {
      const label = mapped(row, 'label', 'Metric', 'Name') || binding.appId;
      const value = parseNum(mapped(row, 'value', 'Value'));
      const syncId = explicitSyncId || `metric:${binding.appId}:${dateKey}:${slugify(label)}`;
      result.metrics.push({
        syncId,
        dateKey,
        label,
        value,
        unit: mapped(row, 'unit', 'Unit') || null,
        notes: mapped(row, 'notes', 'Notes') || null,
      });
    }
  }

  return result;
}
