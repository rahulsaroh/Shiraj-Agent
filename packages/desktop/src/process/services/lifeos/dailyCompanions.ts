/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { DailyCompanions, EcoHabit, EcoHabitLog } from '@/common/ecosystem/types';

type Row = Record<string, unknown>;
const record = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {});
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.map(record) : []);
const label = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const localDay = (value: unknown) => {
  const date = new Date(label(value));
  return Number.isFinite(date.getTime())
    ? [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join(
        '-'
      )
    : '';
};

async function phone(app: 'habit_flow' | 'gym_mentor'): Promise<Row> {
  try {
    const url = app === 'habit_flow' ? 'http://127.0.0.1:8767/state' : 'http://127.0.0.1:8765/state';
    const res = await fetch(url, { signal: AbortSignal.timeout(1100), redirect: 'error' });
    if (!res.ok) return {};
    const value = record(await res.json());
    return value.app === app && value.ok === true ? value : {};
  } catch {
    return {};
  }
}

async function snapshot(root: string, app: 'habit_flow' | 'gym_mentor'): Promise<Row> {
  if (!root || !path.isAbsolute(root)) return {};
  try {
    const file = path.join(root, 'Personality', 'Mentor_Hub', 'vault', app, 'snapshot.json');
    const value = record(JSON.parse(await readFile(file, 'utf8')));
    return value.app === app && value.sync_mode !== 'offline_seeded' && localDay(value.last_phone_sync_at) ? value : {};
  } catch {
    return {};
  }
}

type Input = {
  dateKey: string;
  habits: EcoHabit[];
  logs: EcoHabitLog[];
  gymSnapshot: unknown;
  workouts: { dateKey: string; source: string; workoutName: string; exerciseName: string | null }[];
};

/** Prefer the app's dated state. Never infer completions from the weekly template. */
export async function dailyCompanions(root: string, input: Input): Promise<DailyCompanions> {
  const { dateKey } = input;
  const today = localDay(new Date().toISOString()) === dateKey;
  const [flow, gym, flowCache, gymCache] = await Promise.all([
    today ? phone('habit_flow') : Promise.resolve<Row>({}),
    today ? phone('gym_mentor') : Promise.resolve<Row>({}),
    snapshot(root, 'habit_flow'),
    snapshot(root, 'gym_mentor'),
  ]);
  const live = localDay(flow.timestamp) === dateKey && Array.isArray(flow.habits);
  const cached =
    localDay(flowCache.last_phone_sync_at) === dateKey &&
    flowCache.sync_mode === 'phone_bridge_live' &&
    Array.isArray(flowCache.habits);
  const daily = input.habits.filter((h) => h.active && h.appId === 'habit_flow' && h.cadence === 'daily');
  const logs = new Map(input.logs.filter((log) => log.dateKey === dateKey).map((log) => [log.habitId, log.completed]));
  const habits =
    live || cached
      ? rows((live ? flow : flowCache).habits)
          .filter((h) => h.frequency === 'daily' && label(h.name) && label(h.id))
          .map((h) => ({
            habitId: label(h.id),
            name: label(h.name),
            completedToday: typeof h.completed === 'boolean' ? h.completed : null,
          }))
      : daily.map((h) => ({ habitId: h.id, name: h.name, completedToday: logs.get(h.id) ?? null }));
  const weekDay = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(dateKey + 'T12:00:00').getDay()];
  const plan = record(record(gymCache.weekly_plan)[weekDay]);
  const gymLive = localDay(gym.timestamp) === dateKey;
  const dayNumber = new Date(dateKey + 'T12:00:00').getDay() || 7;
  const selected = record(gym.today_plan);
  const template = rows(gym.template_days).find((day) => day.weekday === dayNumber);
  const liveName = label(selected.name) || ('today_plan' in gym ? '' : label(template?.name));
  const gymPlan = gymLive
    ? liveName
      ? {
          live: true,
          name: liveName,
          savedAt: dateKey,
          exercises: Array.isArray(selected.exercises) ? selected.exercises.map(label).filter(Boolean) : [],
        }
      : null
    : label(plan.split_name)
      ? {
          live: false,
          name: label(plan.split_name),
          savedAt: localDay(gymCache.last_phone_sync_at),
          exercises: rows(plan.exercises)
            .filter((ex) => label(ex.name))
            .map((ex) =>
              [
                label(ex.name),
                ex.target_sets && ex.target_reps ? String(ex.target_sets) + ' × ' + String(ex.target_reps) : '',
              ]
                .filter(Boolean)
                .join(' · ')
            ),
        }
      : null;
  const snap = record(input.gymSnapshot);
  const gymLogs = new Set<string>();
  if (gymLive) for (const set of rows(gym.phone_sets)) if (set.date === dateKey) gymLogs.add(label(set.exercise));
  for (const session of rows(gymCache.sessions))
    if (session.date === dateKey) {
      for (const set of rows(session.sets))
        if (set.synced === true && set.date === dateKey) gymLogs.add(label(set.exercise));
    }
  for (const workout of [...rows(snap.recentWorkouts), ...rows(snap.recentCardio)]) {
    if (workout.dateKey !== dateKey) continue;
    const exercises = rows(workout.exercises);
    if (exercises.length) for (const ex of exercises) gymLogs.add(label(ex.exerciseName));
    else gymLogs.add(label(workout.workoutName));
  }
  for (const w of input.workouts)
    if (
      w.dateKey === dateKey &&
      ['ai_gym_mentor', 'gym_mentor', 'gym_mentor_excel_vault', 'gym_mentor_sheet'].includes(w.source)
    ) {
      if (w.exerciseName !== w.workoutName || !gymLogs.size) gymLogs.add(w.exerciseName || w.workoutName);
    }
  return {
    dateKey,
    habits,
    habitSource: live ? 'bridge' : cached ? 'vault' : daily.length ? 'sync' : null,
    gymPlan,
    gymLogs: [...gymLogs].filter(Boolean),
    gymUpdatedAt: gymLive ? dateKey : localDay(snap.updatedAt) || null,
  };
}
