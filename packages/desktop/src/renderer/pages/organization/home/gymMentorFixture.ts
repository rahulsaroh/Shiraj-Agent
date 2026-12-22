/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { GymMentorSummary, GymMentorWorkoutRow, GymMentorWorkoutSession, OrgHomeSourceEvent } from './types';

const LBS_TO_KG_FACTOR = 0.45359237;

/**
 * Sanitized sample rows matching `SyncSchemaV2.workoutsLogHeaders` in
 * `Gym Mentor/final/lib/services/sync_schema_v2.dart`.
 * Used strictly as a read-only preview fixture until a live Google Sheet is linked.
 */
export const SANITIZED_GYM_MENTOR_FIXTURE: GymMentorWorkoutRow[] = [
  {
    date: '2026-12-16',
    startTime: '07:15',
    workoutName: 'Push Day A',
    durationMin: 58,
    exerciseName: 'Barbell Bench Press',
    setNumber: 1,
    setType: 'working',
    weight: 80,
    unit: 'kg',
    reps: 8,
    rpe: 8,
    rir: 2,
    isPr: false,
    workoutSyncId: 'w-2026-12-16-push',
    setSyncId: 's-101',
    exerciseKey: 'barbell_bench_press',
    updatedAt: '2026-12-16T08:13:00Z',
  },
  {
    date: '2026-12-16',
    startTime: '07:15',
    workoutName: 'Push Day A',
    durationMin: 58,
    exerciseName: 'Overhead Press',
    setNumber: 1,
    setType: 'working',
    weight: 50,
    unit: 'kg',
    reps: 8,
    rpe: 8.5,
    rir: 1.5,
    isPr: false,
    workoutSyncId: 'w-2026-12-16-push',
    setSyncId: 's-102',
    exerciseKey: 'overhead_press',
    updatedAt: '2026-12-16T08:13:00Z',
  },
  {
    date: '2026-12-16',
    startTime: '07:15',
    workoutName: 'Push Day A',
    durationMin: 58,
    exerciseName: 'Incline Dumbbell Press',
    setNumber: 1,
    setType: 'working',
    weight: 30,
    unit: 'kg',
    reps: 10,
    rpe: 8,
    rir: 2,
    isPr: false,
    workoutSyncId: 'w-2026-12-16-push',
    setSyncId: 's-103',
    exerciseKey: 'incline_dumbbell_press',
    updatedAt: '2026-12-16T08:13:00Z',
  },
  {
    date: '2026-12-18',
    startTime: '07:05',
    workoutName: 'Pull Day A',
    durationMin: 54,
    exerciseName: 'Weighted Pull-Up',
    setNumber: 1,
    setType: 'working',
    weight: 15,
    unit: 'kg',
    reps: 8,
    rpe: 8.5,
    rir: 1.5,
    isPr: true,
    workoutSyncId: 'w-2026-12-18-pull',
    setSyncId: 's-201',
    exerciseKey: 'weighted_pull_up',
    updatedAt: '2026-12-18T07:59:00Z',
  },
  {
    date: '2026-12-18',
    startTime: '07:05',
    workoutName: 'Pull Day A',
    durationMin: 54,
    exerciseName: 'Barbell Row',
    setNumber: 1,
    setType: 'working',
    weight: 75,
    unit: 'kg',
    reps: 10,
    rpe: 8,
    rir: 2,
    isPr: false,
    workoutSyncId: 'w-2026-12-18-pull',
    setSyncId: 's-202',
    exerciseKey: 'barbell_row',
    updatedAt: '2026-12-18T07:59:00Z',
  },
  {
    date: '2026-12-19',
    startTime: '17:30',
    workoutName: 'Legs & Core',
    durationMin: 64,
    exerciseName: 'Back Squat',
    setNumber: 1,
    setType: 'working',
    weight: 110,
    unit: 'kg',
    reps: 6,
    rpe: 8.5,
    rir: 1.5,
    isPr: true,
    workoutSyncId: 'w-2026-12-19-legs',
    setSyncId: 's-301',
    exerciseKey: 'back_squat',
    updatedAt: '2026-12-19T18:34:00Z',
  },
  {
    date: '2026-12-19',
    startTime: '17:30',
    workoutName: 'Legs & Core',
    durationMin: 64,
    exerciseName: 'Romanian Deadlift',
    setNumber: 1,
    setType: 'working',
    weight: 95,
    unit: 'kg',
    reps: 8,
    rpe: 8,
    rir: 2,
    isPr: false,
    workoutSyncId: 'w-2026-12-19-legs',
    setSyncId: 's-302',
    exerciseKey: 'romanian_deadlift',
    updatedAt: '2026-12-19T18:34:00Z',
  },
  {
    date: '2026-12-21',
    startTime: '07:20',
    workoutName: 'Upper Strength',
    durationMin: 61,
    exerciseName: 'Barbell Bench Press',
    setNumber: 1,
    setType: 'working',
    weight: 82.5,
    unit: 'kg',
    reps: 8,
    rpe: 8.5,
    rir: 1.5,
    isPr: true,
    workoutSyncId: 'w-2026-12-21-upper',
    setSyncId: 's-401',
    exerciseKey: 'barbell_bench_press',
    updatedAt: '2026-12-21T08:21:00Z',
  },
  {
    date: '2026-12-21',
    startTime: '07:20',
    workoutName: 'Upper Strength',
    durationMin: 61,
    exerciseName: 'Barbell Row',
    setNumber: 1,
    setType: 'working',
    weight: 77.5,
    unit: 'kg',
    reps: 9,
    rpe: 8,
    rir: 2,
    isPr: false,
    workoutSyncId: 'w-2026-12-21-upper',
    setSyncId: 's-402',
    exerciseKey: 'barbell_row',
    updatedAt: '2026-12-21T08:21:00Z',
  },
  {
    date: '2026-12-21',
    startTime: '07:20',
    workoutName: 'Upper Strength',
    durationMin: 61,
    exerciseName: 'Dumbbell Lateral Raise',
    setNumber: 1,
    setType: 'working',
    weight: 26.5,
    unit: 'lbs',
    reps: 14,
    rpe: 9,
    rir: 1,
    isPr: false,
    workoutSyncId: 'w-2026-12-21-upper',
    setSyncId: 's-403',
    exerciseKey: 'dumbbell_lateral_raise',
    updatedAt: '2026-12-21T08:21:00Z',
  },
];

function toKg(weight: number, unit: 'kg' | 'lbs'): number {
  return unit === 'lbs' ? weight * LBS_TO_KG_FACTOR : weight;
}

/**
 * Aggregates raw Schema v2 `Workouts_Log` rows into sessions, volume trend, and totals.
 * Deduplicates rows by `setSyncId` so re-importing the same sheet never double-counts volume.
 */
export function summarizeGymMentorRows(rows: GymMentorWorkoutRow[]): GymMentorSummary {
  const uniqueRows = new Map<string, GymMentorWorkoutRow>();
  for (const row of rows) {
    uniqueRows.set(row.setSyncId, row);
  }

  const byWorkout = new Map<
    string,
    {
      workoutSyncId: string;
      date: string;
      startTime: string;
      workoutName: string;
      durationMin: number;
      exercises: Set<string>;
      setCount: number;
      totalVolumeKg: number;
      prCount: number;
      updatedAt: string;
      volumeByExercise: Map<string, number>;
    }
  >();

  for (const row of uniqueRows.values()) {
    const existing = byWorkout.get(row.workoutSyncId) ?? {
      workoutSyncId: row.workoutSyncId,
      date: row.date,
      startTime: row.startTime,
      workoutName: row.workoutName,
      durationMin: row.durationMin,
      exercises: new Set<string>(),
      setCount: 0,
      totalVolumeKg: 0,
      prCount: 0,
      updatedAt: row.updatedAt,
      volumeByExercise: new Map<string, number>(),
    };

    const volumeKg = toKg(row.weight, row.unit) * row.reps;
    existing.exercises.add(row.exerciseKey || row.exerciseName);
    existing.setCount += 1;
    existing.totalVolumeKg += volumeKg;
    if (row.isPr) existing.prCount += 1;
    if (row.updatedAt > existing.updatedAt) existing.updatedAt = row.updatedAt;
    existing.durationMin = Math.max(existing.durationMin, row.durationMin);
    existing.volumeByExercise.set(row.exerciseName, (existing.volumeByExercise.get(row.exerciseName) ?? 0) + volumeKg);

    byWorkout.set(row.workoutSyncId, existing);
  }

  const sessions: GymMentorWorkoutSession[] = Array.from(byWorkout.values())
    .map((group) => {
      let topExercise = '';
      let maxVolume = -1;
      for (const [name, vol] of group.volumeByExercise.entries()) {
        if (vol > maxVolume) {
          maxVolume = vol;
          topExercise = name;
        }
      }
      return {
        workoutSyncId: group.workoutSyncId,
        date: group.date,
        startTime: group.startTime,
        workoutName: group.workoutName,
        durationMin: group.durationMin,
        exerciseCount: group.exercises.size,
        setCount: group.setCount,
        totalVolumeKg: Math.round(group.totalVolumeKg * 10) / 10,
        prCount: group.prCount,
        updatedAt: group.updatedAt,
        topExercise,
      };
    })
    .toSorted((a, b) => (b.date + b.startTime).localeCompare(a.date + a.startTime));

  const trend = sessions
    .toReversed()
    .slice(-8)
    .map((session) => ({
      label: session.date.slice(5),
      date: session.date,
      volumeKg: session.totalVolumeKg,
      sets: session.setCount,
    }));

  const totalVolumeKg = Math.round(sessions.reduce((acc, s) => acc + s.totalVolumeKg, 0) * 10) / 10;
  const totalPrs = sessions.reduce((acc, s) => acc + s.prCount, 0);

  return {
    sessions,
    latestSession: sessions[0] ?? null,
    trend,
    totalSessions: sessions.length,
    totalVolumeKg,
    totalPrs,
    unit: 'kg',
  };
}

/**
 * Generates stable, deduplicatable source events from workout sessions.
 * Polling unchanged data yields identical `dedupeKey` values and creates no duplicates.
 */
export function buildWorkoutSourceEvents(
  sessions: GymMentorWorkoutSession[],
  projectId: string,
  departmentId: string,
  sourceId: string
): OrgHomeSourceEvent[] {
  return sessions.map((session) => {
    const dedupeKey = `${sourceId}:${session.workoutSyncId}:${session.updatedAt}`;
    const parsedTime = Date.parse(session.updatedAt);
    return {
      id: `evt-${session.workoutSyncId}`,
      projectId,
      departmentId,
      sourceId,
      kind: 'workout_logged',
      title: session.workoutName,
      summary: `${session.setCount} sets · ${session.totalVolumeKg} kg${session.prCount > 0 ? ` · ${session.prCount} PR` : ''}`,
      timestamp: Number.isFinite(parsedTime) ? parsedTime : Date.now(),
      dedupeKey,
    };
  });
}

/**
 * Merges incoming source events into an existing list without duplicating unchanged records.
 */
export function mergeSourceEvents(
  existing: OrgHomeSourceEvent[],
  incoming: OrgHomeSourceEvent[]
): OrgHomeSourceEvent[] {
  const seenKeys = new Set(existing.map((evt) => evt.dedupeKey));
  const next = [...existing];
  for (const evt of incoming) {
    if (!seenKeys.has(evt.dedupeKey)) {
      seenKeys.add(evt.dedupeKey);
      next.push(evt);
    }
  }
  return next.toSorted((a, b) => b.timestamp - a.timestamp).slice(0, 40);
}
