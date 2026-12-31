/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { dailyCompanions } from '@process/services/lifeos/dailyCompanions';
import type { EcoHabit, EcoHabitLog } from '@/common/ecosystem/types';
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const base = { dateKey: '2026-12-30', habits: [], logs: [], workouts: [], gymSnapshot: null };
describe('Daily source verification', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  it('uses current app data and only daily habits, with repeated exercise sets grouped', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-30T10:00:00'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        Response.json({
          timestamp: '2026-12-30T09:00:00',
          ok: true,
          ...(url.includes('8767')
            ? {
                app: 'habit_flow',
                habits: [
                  { frequency: 'daily', id: 'flow', name: 'Read', completed: true },
                  { frequency: 'weekly', id: 'week', name: 'Other', completed: false },
                ],
              }
            : {
                app: 'gym_mentor',
                today_plan: { name: 'Leg day', exercises: ['Squat', 'Lunge'] },
                phone_sets: [
                  { date: base.dateKey, exercise: 'Squat' },
                  { date: base.dateKey, exercise: 'Squat' },
                  { date: '2026-12-29', exercise: 'Old' },
                ],
              }),
        })
      )
    );
    const result = await dailyCompanions('', base);
    expect(result.habits).toEqual([{ habitId: 'flow', name: 'Read', completedToday: true }]);
    expect(result.gymLogs).toEqual(['Squat']);
    expect(result.gymPlan).toMatchObject({ live: true, name: 'Leg day', exercises: ['Squat', 'Lunge'] });
  });
  it('ignores seed vaults, unrelated trackers, non-daily habits and other dates when offline', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const root = await mkdtemp(path.join(tmpdir(), 'life-flow-'));
    try {
      const dir = path.join(root, 'Personality', 'Mentor_Hub', 'vault', 'habit_flow');
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, 'snapshot.json'),
        JSON.stringify({ app: 'habit_flow', sync_mode: 'offline_seeded', habits: [{ name: 'Example' }] })
      );
      const habit = { active: true, appId: 'habit_flow', cadence: 'daily', id: 'one', name: 'Read' } as EcoHabit;
      const result = await dailyCompanions(root, {
        ...base,
        habits: [habit, { ...habit, id: 'two', appId: 'habit_tracker' }, { ...habit, id: 'three', cadence: 'weekly' }],
        logs: [{ habitId: 'one', dateKey: '2026-12-29', completed: true } as EcoHabitLog],
        gymSnapshot: { recentWorkouts: [{ dateKey: '2026-12-29', workoutName: 'Yesterday' }] },
        workouts: [{ source: 'samsung_health', exerciseName: 'Other', workoutName: 'Other', dateKey: base.dateKey }],
      });
      expect(result.habits).toEqual([{ habitId: 'one', name: 'Read', completedToday: null }]);
      expect(result.gymLogs).toEqual([]);
      expect(result.gymPlan).toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
