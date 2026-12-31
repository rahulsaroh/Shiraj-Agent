/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { calculateLifePillars } from '@/common/lifeos/lifePillarCalculator';
import type { LifeCockpitState } from '@/common/lifeos/lifeCockpitTypes';

function buildState(overrides: Partial<LifeCockpitState> = {}): LifeCockpitState {
  return {
    schemaVersion: 1,
    dateKey: '2026-12-30',
    activeSection: 'today',
    dailyReadingGoalPages: 20,
    tasks: [
      {
        id: 't-work',
        title: 'Ship spec',
        completed: false,
        pillar: 'work',
        dateKey: '2026-12-30',
        priority: 'high',
        createdAt: 1,
      },
      {
        id: 't-body',
        title: 'Walk',
        completed: false,
        pillar: 'body',
        dateKey: '2026-12-30',
        priority: 'normal',
        createdAt: 1,
      },
      {
        id: 't-people',
        title: 'Call Mom',
        completed: false,
        pillar: 'people',
        dateKey: '2026-12-30',
        priority: 'normal',
        createdAt: 1,
      },
    ],
    supplements: [
      { id: 's-1', name: 'Creatine', doseLabel: '5g', timing: 'morning', takenToday: false },
      { id: 's-2', name: 'Zinc', doseLabel: '15mg', timing: 'evening', takenToday: false },
    ],
    water: { dateKey: '2026-12-30', consumedOz: 0, goalOz: 80, entries: [] },
    books: [
      {
        id: 'b-1',
        title: 'Atomic Habits',
        author: 'James Clear',
        currentPage: 50,
        totalPages: 320,
        status: 'reading',
        pagesReadToday: 0,
        quotes: [],
        updatedAt: 1,
      },
    ],
    people: [{ id: 'p-1', name: 'Mom', relation: 'family', cadenceDays: 3, contactedToday: false }],
    goals: [],
    workoutPlan: [],
    streakDays: 0,
    completedDateKeys: [],
    updatedAt: 1,
    ...overrides,
  };
}

describe('lifePillarCalculator', () => {
  it('computes 0% across all four pillars on an untouched day', () => {
    const result = calculateLifePillars(buildState());
    expect(result.scores.body.pct).toBe(0);
    expect(result.scores.mind.pct).toBe(0);
    expect(result.scores.work.pct).toBe(0);
    expect(result.scores.people.pct).toBe(0);
    expect(result.overallPct).toBe(0);
    expect(result.allDone).toBe(false);
    expect(result.ordered.map((s) => s.pillar)).toEqual(['body', 'mind', 'work', 'people']);
  });

  it('computes partial percentages accurately', () => {
    const state = buildState({
      supplements: [
        { id: 's-1', name: 'Creatine', doseLabel: '5g', timing: 'morning', takenToday: true },
        { id: 's-2', name: 'Zinc', doseLabel: '15mg', timing: 'evening', takenToday: false },
      ],
      water: { dateKey: '2026-12-30', consumedOz: 40, goalOz: 80, entries: [] },
      books: [
        {
          id: 'b-1',
          title: 'Atomic Habits',
          author: 'James Clear',
          currentPage: 60,
          totalPages: 320,
          status: 'reading',
          pagesReadToday: 10,
          quotes: [],
          updatedAt: 1,
        },
      ],
      people: [{ id: 'p-1', name: 'Mom', relation: 'family', cadenceDays: 3, contactedToday: true }],
    });

    const result = calculateLifePillars(state);
    // Body: (1 sup + 0.5 water + 0 task) / 4 = 37.5% -> 38%
    expect(result.scores.body.pct).toBe(38);
    // Mind: 10 / 20 pages = 50%
    expect(result.scores.mind.pct).toBe(50);
    // Work: 0 / 1 task = 0%
    expect(result.scores.work.pct).toBe(0);
    // People: (0 task + 1 contacted) / 2 = 50%
    expect(result.scores.people.pct).toBe(50);
    expect(result.overallPct).toBe(35);
    expect(result.allDone).toBe(false);
  });

  it('reports 100% and allDone when every pillar completes', () => {
    const state = buildState({
      tasks: buildState().tasks.map((t) => ({ ...t, completed: true })),
      supplements: buildState().supplements.map((s) => ({ ...s, takenToday: true })),
      water: { dateKey: '2026-12-30', consumedOz: 100, goalOz: 80, entries: [] },
      books: [{ ...buildState().books[0], pagesReadToday: 25 }],
      people: [{ ...buildState().people[0], contactedToday: true }],
    });

    const result = calculateLifePillars(state);
    expect(result.scores.body.pct).toBe(100);
    expect(result.scores.mind.pct).toBe(100);
    expect(result.scores.work.pct).toBe(100);
    expect(result.scores.people.pct).toBe(100);
    expect(result.overallPct).toBe(100);
    expect(result.allDone).toBe(true);
  });

  it('falls back to work goal steps when no work tasks exist', () => {
    const state = buildState({
      tasks: [],
      goals: [
        {
          id: 'g-1',
          title: 'Launch OS',
          pillar: 'work',
          steps: [
            { id: 'gs-1', title: 'Design', done: true },
            { id: 'gs-2', title: 'Build', done: false },
          ],
          progressPct: 50,
          updatedAt: 1,
        },
      ],
    });
    expect(calculateLifePillars(state).scores.work.pct).toBe(50);
  });

  it('guards against NaN/non-finite consumedOz and pagesReadToday', () => {
    const state = buildState({
      water: { dateKey: '2026-12-30', consumedOz: Number.NaN, goalOz: 80, entries: [] },
      books: [{ ...buildState().books[0], pagesReadToday: Number.POSITIVE_INFINITY }],
    });
    const result = calculateLifePillars(state);
    expect(Number.isFinite(result.scores.body.pct)).toBe(true);
    expect(Number.isFinite(result.scores.mind.pct)).toBe(true);
    expect(result.scores.body.pct).toBe(0);
    expect(result.scores.mind.pct).toBe(0);
  });

  it('does not mark pillar completed or allDone at 99.5% rounded to 100%', () => {
    const supplements = Array.from({ length: 199 }, (_, i) => ({
      id: `s-${i}`,
      name: `Sup ${i}`,
      doseLabel: '1',
      timing: 'morning' as const,
      takenToday: true,
    }));
    const state = buildState({
      supplements,
      water: { dateKey: '2026-12-30', consumedOz: 0, goalOz: 80, entries: [] },
      tasks: buildState()
        .tasks.filter((t) => t.pillar !== 'body')
        .map((t) => ({ ...t, completed: true })),
      books: [{ ...buildState().books[0], pagesReadToday: 20 }],
      people: [{ ...buildState().people[0], contactedToday: true }],
    });
    const result = calculateLifePillars(state);
    expect(result.scores.body.pct).toBe(100);
    expect(result.scores.body.completed).toBe(false);
    expect(result.allDone).toBe(false);
  });
});
