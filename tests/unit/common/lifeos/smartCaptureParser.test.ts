/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { applySmartCaptureActions, parseSmartCapture } from '@/common/lifeos/smartCaptureParser';
import type { LifeCockpitState } from '@/common/lifeos/lifeCockpitTypes';

function createFixtureState(): LifeCockpitState {
  return {
    schemaVersion: 1,
    dateKey: '2026-12-30',
    activeSection: 'today',
    dailyReadingGoalPages: 20,
    tasks: [],
    supplements: [
      { id: 'sup-zinc', name: 'Zinc', doseLabel: '15mg', timing: 'evening', takenToday: false, aliases: ['zinc'] },
      { id: 'sup-creatine', name: 'Creatine', doseLabel: '5g', timing: 'morning', takenToday: false },
      {
        id: 'sup-omega3',
        name: 'Omega-3',
        doseLabel: '2 caps',
        timing: 'morning',
        takenToday: false,
        aliases: ['omega-3', 'fish oil'],
      },
    ],
    water: { dateKey: '2026-12-30', consumedOz: 16, goalOz: 80, entries: [] },
    books: [
      {
        id: 'book-1',
        title: 'Atomic Habits',
        author: 'James Clear',
        currentPage: 100,
        totalPages: 320,
        status: 'reading',
        pagesReadToday: 0,
        quotes: [],
        updatedAt: 1000,
      },
    ],
    people: [{ id: 'p-mom', name: 'Mom', relation: 'family', cadenceDays: 3, contactedToday: false }],
    goals: [],
    workoutPlan: [
      {
        id: 'w-1',
        dayLabel: 'Mon',
        focusTitle: 'Upper Power',
        durationMin: 45,
        completed: false,
        exercises: [{ id: 'ex-1', name: 'Bench Press', sets: 4, reps: '8', completed: false }],
      },
    ],
    streakDays: 0,
    completedDateKeys: [],
    updatedAt: 1000,
  };
}

describe('smartCaptureParser', () => {
  it('parses multi-intent sentence "took zinc, read 20 pages, call Mom"', () => {
    const state = createFixtureState();
    const parsed = parseSmartCapture('took zinc, read 20 pages, call Mom', state);

    expect(parsed.actions).toHaveLength(3);
    expect(parsed.chips).toHaveLength(3);

    expect(parsed.actions[0]).toMatchObject({
      kind: 'supplement_take',
      supplementName: 'Zinc',
      matchedSupplementId: 'sup-zinc',
      pillar: 'body',
    });
    expect(parsed.actions[1]).toMatchObject({
      kind: 'reading_pages',
      pages: 20,
      matchedBookId: 'book-1',
      pillar: 'mind',
    });
    expect(parsed.actions[2]).toMatchObject({
      kind: 'person_contact',
      personName: 'Mom',
      matchedPersonId: 'p-mom',
      mode: 'schedule_call',
      pillar: 'people',
    });
  });

  it('parses water and compound supplements "drank 18oz water, took creatine and omega-3"', () => {
    const state = createFixtureState();
    const parsed = parseSmartCapture('drank 18oz water, took creatine and omega-3', state);

    expect(parsed.actions).toHaveLength(3);
    expect(parsed.actions[0]).toMatchObject({ kind: 'water_add', amountOz: 18, label: '+18 oz water' });
    expect(parsed.actions[1]).toMatchObject({ kind: 'supplement_take', matchedSupplementId: 'sup-creatine' });
    expect(parsed.actions[2]).toMatchObject({ kind: 'supplement_take', matchedSupplementId: 'sup-omega3' });
  });

  it('parses metric water conversions (ml / liters / cups)', () => {
    expect(parseSmartCapture('drank 500ml water').actions[0]).toMatchObject({ kind: 'water_add', amountOz: 17 });
    expect(parseSmartCapture('drank 1L water').actions[0]).toMatchObject({ kind: 'water_add', amountOz: 34 });
    expect(parseSmartCapture('had 2 cups of water').actions[0]).toMatchObject({ kind: 'water_add', amountOz: 16 });
  });

  it('parses timed task "finish deck at 4pm"', () => {
    const parsed = parseSmartCapture('finish deck at 4pm');
    expect(parsed.actions).toHaveLength(1);
    expect(parsed.actions[0]).toMatchObject({
      kind: 'task_add',
      title: 'Finish deck',
      dueTimeLabel: '4PM',
      pillar: 'work',
      priority: 'normal',
    });
  });

  it('parses logged contact and completed workout', () => {
    const state = createFixtureState();
    const parsed = parseSmartCapture('called Mom, finished upper power workout', state);
    expect(parsed.actions[0]).toMatchObject({ kind: 'person_contact', mode: 'log_contact', matchedPersonId: 'p-mom' });
    expect(parsed.actions[1]).toMatchObject({ kind: 'workout_complete', pillar: 'body' });
  });

  it('applies actions atomically without mutating original state', () => {
    const original = createFixtureState();
    const { actions } = parseSmartCapture(
      'took zinc, drank 18oz water, read 20 pages, called Mom, finish deck at 4pm',
      original
    );
    const next = applySmartCaptureActions(original, actions, 5000);

    // Original stays untouched (for snapshot undo)
    expect(original.supplements[0].takenToday).toBe(false);
    expect(original.water.consumedOz).toBe(16);
    expect(original.books[0].currentPage).toBe(100);
    expect(original.people[0].contactedToday).toBe(false);
    expect(original.tasks).toHaveLength(0);

    // Next state reflects all updates
    expect(next.supplements[0].takenToday).toBe(true);
    expect(next.water.consumedOz).toBe(34);
    expect(next.water.entries).toHaveLength(1);
    expect(next.books[0].currentPage).toBe(120);
    expect(next.books[0].pagesReadToday).toBe(20);
    expect(next.people[0].contactedToday).toBe(true);
    expect(next.tasks).toHaveLength(1);
    expect(next.tasks[0].dueTimeLabel).toBe('4PM');
    expect(next.updatedAt).toBe(5000);
  });

  it('returns empty result for blank input', () => {
    expect(parseSmartCapture('   ')).toEqual({ input: '', actions: [], chips: [] });
  });

  it('does not misclassify "drank 2 large coffees" or "bought 12oz steak" as water', () => {
    const coffee = parseSmartCapture('drank 2 large coffees');
    expect(coffee.actions.every((a) => a.kind !== 'water_add')).toBe(true);

    const steak = parseSmartCapture('bought 12oz steak');
    expect(steak.actions.every((a) => a.kind !== 'water_add')).toBe(true);
  });

  it('keeps remaining intent in compound water clauses like "had 16oz water and took creatine"', () => {
    const state = createFixtureState();
    const parsed = parseSmartCapture('had 16oz water and took creatine', state);
    expect(parsed.actions).toHaveLength(2);
    expect(parsed.actions[0]).toMatchObject({ kind: 'water_add', amountOz: 16 });
    expect(parsed.actions[1]).toMatchObject({ kind: 'supplement_take', matchedSupplementId: 'sup-creatine' });
  });

  it('supports comma-separated supplement lists and deduplicates duplicates', () => {
    const state = createFixtureState();
    const parsed = parseSmartCapture('took creatine, omega-3, creatine', state);
    expect(parsed.actions).toHaveLength(2);
    expect(parsed.actions[0]).toMatchObject({ kind: 'supplement_take', matchedSupplementId: 'sup-creatine' });
    expect(parsed.actions[1]).toMatchObject({ kind: 'supplement_take', matchedSupplementId: 'sup-omega3' });
  });

  it('preserves dueTimeLabel on schedule_call tasks', () => {
    const state = createFixtureState();
    const parsed = parseSmartCapture('call Mom at 6pm', state);
    expect(parsed.actions[0]).toMatchObject({
      kind: 'person_contact',
      mode: 'schedule_call',
      dueTimeLabel: '6PM',
    });
    const next = applySmartCaptureActions(state, parsed.actions, 9000);
    expect(next.tasks[0]?.dueTimeLabel).toBe('6PM');
  });

  it('does not fuzzy-match single-character tokens to supplements or people', () => {
    const state = createFixtureState();
    const parsed = parseSmartCapture('took z, call m', state);
    expect(parsed.actions[0]).toMatchObject({ kind: 'supplement_take', matchedSupplementId: undefined });
    expect(parsed.actions[1]).toMatchObject({ kind: 'person_contact', matchedPersonId: undefined });
  });
});
