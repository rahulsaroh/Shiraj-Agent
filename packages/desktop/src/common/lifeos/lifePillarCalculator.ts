/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { LifeCockpitPillarScore, LifeCockpitState, LifePillarKey, LifePillarSummary } from './lifeCockpitTypes';

const PILLAR_LABELS: Record<LifePillarKey, string> = {
  body: 'Body',
  mind: 'Mind',
  work: 'Work',
  people: 'People',
};

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function makeScore(
  pillar: LifePillarKey,
  doneCount: number,
  totalCount: number,
  rawPct?: number
): LifeCockpitPillarScore {
  const pct = rawPct !== undefined ? clampPct(rawPct) : totalCount > 0 ? clampPct((doneCount / totalCount) * 100) : 0;
  return {
    pillar,
    label: PILLAR_LABELS[pillar],
    pct,
    doneCount,
    totalCount,
    completed: totalCount > 0 && doneCount >= totalCount,
  };
}

/**
 * Computes completion percentages (0–100) for all 4 core Life OS pillars
 * (Body, Mind, Work, People), overall average percentage, and `allDone`.
 */
export function calculateLifePillars(state: LifeCockpitState): LifePillarSummary {
  // Body: supplements taken + water goal ratio + body tasks
  const supTotal = state.supplements.length;
  const supDone = state.supplements.filter((s) => s.takenToday).length;
  const waterGoal = Number.isFinite(state.water.goalOz) && state.water.goalOz > 0 ? state.water.goalOz : 64;
  const consumedOz = Number.isFinite(state.water.consumedOz) ? Math.max(0, state.water.consumedOz) : 0;
  const waterRatio = Math.min(1, consumedOz / waterGoal);
  const bodyTasks = state.tasks.filter((t) => t.pillar === 'body');
  const bodyTasksDone = bodyTasks.filter((t) => t.completed).length;

  const bodyUnitsTotal = supTotal + 1 + bodyTasks.length;
  const bodyUnitsDone = supDone + (waterRatio >= 1 ? 1 : 0) + bodyTasksDone;
  const bodyPct = bodyUnitsTotal > 0 ? ((supDone + waterRatio + bodyTasksDone) / bodyUnitsTotal) * 100 : 0;
  const bodyScore = makeScore('body', bodyUnitsDone, bodyUnitsTotal, bodyPct);

  // Mind: daily reading goal + mind tasks
  const readingGoal =
    Number.isFinite(state.dailyReadingGoalPages) && state.dailyReadingGoalPages > 0 ? state.dailyReadingGoalPages : 20;
  const totalPagesReadToday = state.books.reduce(
    (sum, b) => sum + (Number.isFinite(b.pagesReadToday) ? Math.max(0, b.pagesReadToday) : 0),
    0
  );
  const readingRatio = Math.min(1, totalPagesReadToday / readingGoal);
  const mindTasks = state.tasks.filter((t) => t.pillar === 'mind');
  const mindTasksDone = mindTasks.filter((t) => t.completed).length;

  const mindUnitsTotal = 1 + mindTasks.length;
  const mindUnitsDone = (readingRatio >= 1 ? 1 : 0) + mindTasksDone;
  const mindPct = mindUnitsTotal > 0 ? ((readingRatio + mindTasksDone) / mindUnitsTotal) * 100 : 0;
  const mindScore = makeScore('mind', mindUnitsDone, mindUnitsTotal, mindPct);

  // Work: work tasks (or fallback to goal steps progress when no work tasks exist)
  const workTasks = state.tasks.filter((t) => t.pillar === 'work');
  const workTasksDone = workTasks.filter((t) => t.completed).length;
  let workScore: LifeCockpitPillarScore;
  if (workTasks.length > 0) {
    workScore = makeScore('work', workTasksDone, workTasks.length);
  } else {
    const workSteps = state.goals.filter((g) => g.pillar === 'work').flatMap((g) => g.steps);
    const workStepsDone = workSteps.filter((s) => s.done).length;
    workScore = makeScore('work', workStepsDone, workSteps.length);
  }

  // People: people tasks + contacted today count (at least 1 touchpoint if people exist)
  const peopleTasks = state.tasks.filter((t) => t.pillar === 'people');
  const peopleTasksDone = peopleTasks.filter((t) => t.completed).length;
  const contactedTodayCount = state.people.filter((p) => p.contactedToday).length;
  const hasPeopleList = state.people.length > 0;
  const peopleTotal = peopleTasks.length + (hasPeopleList ? 1 : 0);
  const peopleDone = peopleTasksDone + (hasPeopleList && contactedTodayCount > 0 ? 1 : 0);
  const peopleScore = makeScore('people', peopleDone, peopleTotal);

  const ordered = [bodyScore, mindScore, workScore, peopleScore];
  const overallPct = clampPct(ordered.reduce((sum, item) => sum + item.pct, 0) / ordered.length);
  const allDone = ordered.every((item) => item.completed);

  return {
    scores: {
      body: bodyScore,
      mind: mindScore,
      work: workScore,
      people: peopleScore,
    },
    ordered,
    overallPct,
    allDone,
  };
}

/** Exclude the previous release's untouched demo records from Daily Summary without deleting user data. */
export function dailyRecords(state: LifeCockpitState): LifeCockpitState {
  const entries = state.water.entries.filter((entry) => !entry.id.startsWith('water-seed-'));
  const seedOz = state.water.entries
    .filter((entry) => entry.id.startsWith('water-seed-'))
    .reduce((sum, entry) => sum + entry.amountOz, 0);
  return {
    ...state,
    tasks: state.tasks.filter((task) => !task.id.startsWith('task-seed-') || task.completed),
    water: { ...state.water, entries, consumedOz: Math.max(0, state.water.consumedOz - seedOz) },
    books: state.books.filter(
      (book) =>
        book.id !== 'book-seed-1' ||
        book.currentPage !== 112 ||
        book.pagesReadToday > 0 ||
        book.quotes.some((q) => q.id !== 'quote-seed-1')
    ),
    goals: state.goals.filter(
      (goal) => !goal.id.startsWith('goal-seed-') || goal.steps.some((step, index) => step.done !== (index === 0))
    ),
  };
}
