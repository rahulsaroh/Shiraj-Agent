/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dailyRecords } from '@/common/lifeos/lifePillarCalculator';
import { isValidLifeCockpitState } from '@/common/lifeos/lifeCockpitTypes';
import { LifeOsStore } from '@process/services/lifeos/lifeOsStore';
import {
  addCockpitWater,
  addCockpitTask,
  toggleCockpitTask,
  applyCockpitSmartCapture,
  createStarterLifeCockpitState,
  resetLifeCockpitStoreForTest,
  rolloverLifeCockpitIfNewDay,
  undoLastCockpitSnapshot,
  undoLastCockpitWater,
} from '@/renderer/pages/organization/ecosystem/store/useLifeCockpitStore';

describe('useLifeCockpitStore & LifeOsStore persistence', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'life-cockpit-test-'));
    resetLifeCockpitStoreForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rolls over daily counters and increments streak when previous day was completed', () => {
    const starter = createStarterLifeCockpitState('2026-12-29', 1000);
    starter.tasks = (['work', 'mind', 'body', 'people'] as const).map((pillar) => ({
      id: pillar,
      title: pillar,
      pillar,
      priority: 'normal',
      completed: false,
      createdAt: 1000,
    }));
    starter.books = [
      {
        id: 'b',
        title: 'Book',
        author: 'Test',
        status: 'reading',
        currentPage: 20,
        totalPages: 200,
        pagesReadToday: 0,
        quotes: [],
        updatedAt: 1000,
      },
    ];
    starter.people = [{ id: 'friend', name: 'Friend', relation: 'friend', cadenceDays: 2, contactedToday: false }];
    starter.supplements = [{ id: 's', name: 'Example', timing: 'anytime', doseLabel: '', takenToday: false }];
    const completedDay = {
      ...starter,
      tasks: starter.tasks.map((t) => ({ ...t, completed: true })),
      supplements: starter.supplements.map((s) => ({ ...s, takenToday: true })),
      water: { ...starter.water, consumedOz: starter.water.goalOz },
      books: starter.books.map((b) => ({ ...b, pagesReadToday: 25 })),
      people: starter.people.map((p) => ({ ...p, contactedToday: true })),
      streakDays: 3,
      completedDateKeys: ['2026-12-27', '2026-12-28'],
    };

    const rolled = rolloverLifeCockpitIfNewDay(completedDay, '2026-12-30', 2000);
    expect(rolled.dateKey).toBe('2026-12-30');
    expect(rolled.streakDays).toBe(4);
    expect(rolled.completedDateKeys).toContain('2026-12-29');
    expect(rolled.water.consumedOz).toBe(0);
    expect(rolled.water.entries).toEqual([]);
    expect(rolled.supplements.every((s) => !s.takenToday)).toBe(true);
    expect(rolled.books.every((b) => b.pagesReadToday === 0)).toBe(true);
    expect(rolled.people.every((p) => !p.contactedToday)).toBe(true);
  });

  it('keeps prior-day completions through rollover and restart using the local completion date', () => {
    const starter = createStarterLifeCockpitState('2026-12-29');
    const [late, today, older] = ['late', 'today', 'older'].map((id) => ({
      id,
      title: id,
      completed: false,
      pillar: 'work' as const,
      priority: 'normal' as const,
      createdAt: 1000,
    }));
    const prior = {
      ...starter,
      tasks: [
        { ...late, dateKey: '2026-12-27', completed: true, completedAt: new Date(2026, 11, 29, 23, 59).getTime() },
        { ...today, completed: true, completedAt: new Date(2026, 11, 30, 0, 1).getTime() },
        { ...older, completed: true, completedAt: new Date(2026, 11, 28, 23, 59).getTime() },
        { ...older, id: 'legacy', completed: true },
      ],
    };
    const now = new Date(2026, 11, 30, 0, 2).getTime();
    const rolled = rolloverLifeCockpitIfNewDay(prior, '2026-12-30', now);
    expect(rolled.yesterdayAchievements).toEqual([{ id: late.id, title: late.title }]);
    expect(rolled.tasks.map(({ id }) => id)).toEqual([today.id]);

    const storePath = path.join(tmpDir, 'lifeos-store.json');
    new LifeOsStore(storePath).setCockpitState(rolled);
    const restored = new LifeOsStore(storePath).getCockpitState();
    expect(restored?.yesterdayAchievements).toEqual(rolled.yesterdayAchievements);
    expect(rolloverLifeCockpitIfNewDay(rolled, '2027-01-01').yesterdayAchievements).toEqual([]);
  });

  it('keeps old demo records out of the summary without changing the saved original', () => {
    const initial = createStarterLifeCockpitState();
    initial.water.consumedOz = 30;
    initial.water.entries = [
      { id: 'water-seed-1', timestamp: 1, amountOz: 24 },
      { id: 'real', timestamp: 2, amountOz: 6 },
    ];
    initial.tasks = [
      { id: 'task-seed-1', title: 'Sample', completed: false, pillar: 'work', priority: 'normal', createdAt: 1 },
    ];
    const display = dailyRecords(initial);
    expect(display.water.consumedOz).toBe(6);
    expect(display.tasks).toHaveLength(0);
    expect(initial.tasks).toHaveLength(1);
    expect(initial.water.consumedOz).toBe(30);
  });

  it('starts without sample activity or personal records', () => {
    expect(createStarterLifeCockpitState()).toMatchObject({
      tasks: [],
      books: [],
      people: [],
      supplements: [],
      goals: [],
      workoutPlan: [],
      water: { consumedOz: 0, entries: [] },
    });
  });

  it('rolls over before the first midnight action even before the timer fires', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
    const initial = createStarterLifeCockpitState();
    initial.tasks = [
      { id: 'late', title: 'Late', pillar: 'work', priority: 'high', completed: false, createdAt: Date.now() },
    ];
    resetLifeCockpitStoreForTest(initial);
    addCockpitWater(12);
    toggleCockpitTask('late');
    vi.setSystemTime(new Date(2027, 0, 1, 0, 0, 1));
    addCockpitWater(8);
    applyCockpitSmartCapture('drank 4oz water');
    expect(undoLastCockpitSnapshot()?.previousState).toMatchObject({
      dateKey: '2027-01-01',
      water: { consumedOz: 8 },
      yesterdayAchievements: [{ id: 'late', title: 'Late' }],
    });
    expect(undoLastCockpitWater()).toBe(true);
    expect(undoLastCockpitWater()).toBe(false);
  });

  it('keeps task edits when undoing water and prevents stale Smart Capture restores', () => {
    applyCockpitSmartCapture('drank 4oz water');
    addCockpitWater(12);
    addCockpitTask({ title: 'Keep me' });
    expect(undoLastCockpitWater()).toBe(true);
    expect(undoLastCockpitSnapshot()).toBeNull();
    applyCockpitSmartCapture('drank 4oz water');
    expect(undoLastCockpitSnapshot()?.previousState).toMatchObject({
      tasks: [{ title: 'Keep me' }],
      water: { consumedOz: 4 },
    });
  });

  it('supports Smart Capture apply + undo and Water add + undo', () => {
    const res = applyCockpitSmartCapture('took zinc, drank 18oz water, read 20 pages');
    expect(res.appliedCount).toBe(3);

    const undone = undoLastCockpitSnapshot();
    expect(undone?.kind).toBe('smart_capture');
    expect(undone?.previousState.water.consumedOz).toBe(0);

    addCockpitWater(16);
    expect(undoLastCockpitWater()).toBe(true);
    expect(undoLastCockpitWater()).toBe(false);
  });

  it('persists and reloads cockpitState cleanly through LifeOsStore', () => {
    const storePath = path.join(tmpDir, 'lifeos-store.json');
    const store = new LifeOsStore(storePath);
    expect(store.getCockpitState()).toBeNull();

    const state = createStarterLifeCockpitState('2026-12-30', 1234);
    store.setCockpitState(state);

    const reloaded = new LifeOsStore(storePath);
    expect(reloaded.getCockpitState()).toEqual(state);
  });

  it('validates LifeCockpitState payloads and drops corrupt disk state', () => {
    expect(isValidLifeCockpitState(null)).toBe(false);
    expect(isValidLifeCockpitState({})).toBe(false);
    expect(isValidLifeCockpitState({ ...createStarterLifeCockpitState('2026-12-30', 1), dateKey: 'bad-date' })).toBe(
      false
    );
    expect(
      isValidLifeCockpitState({
        ...createStarterLifeCockpitState('2026-12-30', 1),
        water: { dateKey: '2026-12-30', consumedOz: Number.NaN, goalOz: 80, entries: [] },
      })
    ).toBe(false);
    expect(isValidLifeCockpitState(createStarterLifeCockpitState('2026-12-30', 1))).toBe(true);

    const storePath = path.join(tmpDir, 'corrupt-lifeos-store.json');
    fs.writeFileSync(
      storePath,
      JSON.stringify({ version: 1, cockpitState: { schemaVersion: 1, dateKey: 'invalid', tasks: 'nope' } }),
      'utf-8'
    );
    const store = new LifeOsStore(storePath);
    expect(store.getCockpitState()).toBeNull();
  });
});
