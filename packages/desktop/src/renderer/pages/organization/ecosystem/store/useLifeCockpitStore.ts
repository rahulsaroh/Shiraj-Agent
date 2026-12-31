/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { ipcBridge } from '@/common';
import {
  isValidLifeCockpitState,
  LIFE_COCKPIT_STORAGE_KEY,
  LIFE_COCKPIT_UNDO_STORAGE_KEY,
  type LifeBookItem,
  type LifeCockpitState,
  type LifeGoalItem,
  type LifePersonItem,
  type LifePillarKey,
  type LifeRailSection,
  type LifeSupplementItem,
  type LifeTaskPriority,
  type LifeTodayTask,
  type SmartCaptureAction,
  type SmartCaptureUndoSnapshot,
} from '@/common/lifeos/lifeCockpitTypes';
import { calculateLifePillars } from '@/common/lifeos/lifePillarCalculator';
import { applySmartCaptureActions, parseSmartCapture } from '@/common/lifeos/smartCaptureParser';

const MAX_UNDO_HISTORY = 25;

let idCounter = 0;

function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now()}-${idCounter}`;
}

export function getTodayDateKey(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getPreviousDateKey(dateKey: string): string {
  const parsed = new Date(`${dateKey}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() - 1);
  return parsed.toISOString().slice(0, 10);
}

/** Build welcoming starter data shown on first launch before the user logs their own items. */
export function createStarterLifeCockpitState(dateKey = getTodayDateKey(), now = Date.now()): LifeCockpitState {
  return {
    schemaVersion: 1,
    dateKey,
    activeSection: 'today',
    dailyReadingGoalPages: 20,
    tasks: [],
    supplements: [],
    water: { dateKey, consumedOz: 0, goalOz: 80, entries: [] },
    books: [],
    people: [],
    goals: [],
    workoutPlan: [],
    streakDays: 0,
    completedDateKeys: [],
    updatedAt: now,
  };
}

/**
 * Pure daily rollover: when the persisted `dateKey` is earlier than `todayKey`,
 * records the completed day into `completedDateKeys`, updates `streakDays`,
 * and resets daily-scoped counters (water, supplements, reading today, contacted today).
 */
export function rolloverLifeCockpitIfNewDay(
  current: LifeCockpitState,
  todayKey = getTodayDateKey(),
  now = Date.now()
): LifeCockpitState {
  if (current.dateKey >= todayKey) return current;

  const yesterdayKey = getPreviousDateKey(todayKey);
  const completionDateKey = (task: LifeTodayTask) =>
    task.completedAt == null ? undefined : getTodayDateKey(new Date(task.completedAt));
  const yesterdayAchievements = current.tasks
    .filter((task) => task.completed && completionDateKey(task) === yesterdayKey)
    .map(({ id, title }) => ({ id, title }));

  const prevPillars = calculateLifePillars(current);
  const prevCompleted = prevPillars.allDone;
  const completedDateKeys = prevCompleted
    ? Array.from(new Set([...current.completedDateKeys, current.dateKey])).slice(-60)
    : current.completedDateKeys;

  let nextStreak = current.streakDays;
  if (prevCompleted) {
    nextStreak = current.dateKey === getPreviousDateKey(todayKey) ? current.streakDays + 1 : 1;
  } else if (current.dateKey < getPreviousDateKey(todayKey)) {
    nextStreak = 0;
  }

  return {
    ...current,
    dateKey: todayKey,
    water: {
      dateKey: todayKey,
      consumedOz: 0,
      goalOz: current.water.goalOz,
      entries: [],
    },
    supplements: current.supplements.map(
      (s): LifeSupplementItem => ({
        ...s,
        takenToday: false,
        takenAt: undefined,
      })
    ),
    books: current.books.map((b) => ({
      ...b,
      pagesReadToday: 0,
    })),
    people: current.people.map((p) => ({
      ...p,
      contactedToday: false,
    })),
    tasks: current.tasks.filter((task) => !task.completed || (completionDateKey(task) ?? task.dateKey) === todayKey),
    yesterdayAchievements,
    streakDays: nextStreak,
    completedDateKeys,
    updatedAt: now,
  };
}

type LifeCockpitStoreSnapshot = {
  cockpit: LifeCockpitState;
  undoStack: SmartCaptureUndoSnapshot[];
  hydrated: boolean;
};

function readLocalJson<T>(key: string): T | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeLocalJson(key: string, value: unknown): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore restricted/quota storage errors.
  }
}

function persistCockpit(cockpit: LifeCockpitState, undoStack: SmartCaptureUndoSnapshot[]): void {
  writeLocalJson(LIFE_COCKPIT_STORAGE_KEY, cockpit);
  writeLocalJson(LIFE_COCKPIT_UNDO_STORAGE_KEY, undoStack);

  try {
    const saveApi = typeof window !== 'undefined' ? window.electronAPI?.lifeOsSaveCockpitState : undefined;
    if (typeof saveApi === 'function') {
      void saveApi(cockpit).catch(() => {});
    }
  } catch {
    // Safe fallback in headless tests
  }

  try {
    void ipcBridge?.org?.saveData?.(LIFE_COCKPIT_STORAGE_KEY, JSON.stringify(cockpit))?.catch(() => {});
  } catch {
    // Safe fallback in WebUI/tests without org IPC
  }
}

function computeGoalPct(steps: LifeGoalItem['steps']): number {
  if (steps.length === 0) return 0;
  return Math.round((steps.filter((s) => s.done).length / steps.length) * 100);
}

function createInitialStoreSnapshot(): LifeCockpitStoreSnapshot {
  const cached = readLocalJson<unknown>(LIFE_COCKPIT_STORAGE_KEY);
  const cachedUndo = readLocalJson<SmartCaptureUndoSnapshot[]>(LIFE_COCKPIT_UNDO_STORAGE_KEY);
  const validCached = isValidLifeCockpitState(cached) ? cached : null;
  const base = validCached ?? { ...createStarterLifeCockpitState(), updatedAt: 0 };
  const rolled = rolloverLifeCockpitIfNewDay(base);
  const rolledOver = validCached !== null && rolled.dateKey !== validCached.dateKey;
  return {
    // Initial rollover derives a view from the cache without making it newer than durable data.
    cockpit: rolledOver ? { ...rolled, updatedAt: base.updatedAt } : rolled,
    undoStack:
      !validCached || rolledOver
        ? []
        : Array.isArray(cachedUndo)
          ? cachedUndo
              .filter((s) => isValidLifeCockpitState(s?.previousState) && s.previousState.dateKey === rolled.dateKey)
              .slice(-MAX_UNDO_HISTORY)
          : [],
    hydrated: false,
  };
}

let storeState: LifeCockpitStoreSnapshot = createInitialStoreSnapshot();
let hydrationStarted = false;
let pendingSection: LifeRailSection | undefined;
let localMutationVersion = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): LifeCockpitStoreSnapshot {
  return storeState;
}

// Run before reading counters or taking an undo snapshot, including between timer ticks.
function ensureCurrentDay(): void {
  if (storeState.cockpit.dateKey < getTodayDateKey()) commit(storeState.cockpit);
}

// Untracked edits invalidate whole-state snapshots. Water has its own entry-level undo.
function commit(nextCockpit: LifeCockpitState, nextUndo: SmartCaptureUndoSnapshot[] = []): void {
  localMutationVersion += 1;
  const rolled = rolloverLifeCockpitIfNewDay(nextCockpit);
  const finalUndo = rolled.dateKey !== nextCockpit.dateKey ? [] : nextUndo;
  storeState = {
    ...storeState,
    cockpit: rolled,
    undoStack: finalUndo.slice(-MAX_UNDO_HISTORY),
  };
  persistCockpit(storeState.cockpit, storeState.undoStack);
  notify();
}

function pushUndoSnapshot(kind: SmartCaptureUndoSnapshot['kind'], label: string): SmartCaptureUndoSnapshot[] {
  const snapshot: SmartCaptureUndoSnapshot = {
    id: nextId(`undo-${kind}`),
    kind,
    label,
    createdAt: Date.now(),
    previousState: storeState.cockpit,
  };
  return [...storeState.undoStack.slice(-(MAX_UNDO_HISTORY - 1)), snapshot];
}

async function hydrateCockpitFromDurableStore(): Promise<void> {
  if (hydrationStarted) return;
  hydrationStarted = true;
  const startMutationVersion = localMutationVersion;

  try {
    let loaded: LifeCockpitState | null = null;
    const getApi = typeof window !== 'undefined' ? window.electronAPI?.lifeOsGetCockpitState : undefined;
    if (typeof getApi === 'function') {
      const res = await getApi();
      if (res?.success && isValidLifeCockpitState(res.data)) {
        loaded = res.data;
      }
    }
    if (!loaded) {
      const raw = await ipcBridge?.org?.loadData?.(LIFE_COCKPIT_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (isValidLifeCockpitState(parsed)) loaded = parsed;
      }
    }
    // Never overwrite newer local state or in-flight edits made while awaiting IPC.
    if (loaded && localMutationVersion === startMutationVersion && loaded.updatedAt >= storeState.cockpit.updatedAt) {
      const rolled = rolloverLifeCockpitIfNewDay(loaded);
      const discardUndo =
        rolled.dateKey !== storeState.cockpit.dateKey || loaded.updatedAt !== storeState.cockpit.updatedAt;
      storeState = {
        ...storeState,
        cockpit: pendingSection ? { ...rolled, activeSection: pendingSection } : rolled,
        undoStack: discardUndo ? [] : storeState.undoStack,
        hydrated: true,
      };
      pendingSection = undefined;
      writeLocalJson(LIFE_COCKPIT_STORAGE_KEY, storeState.cockpit);
      if (discardUndo) writeLocalJson(LIFE_COCKPIT_UNDO_STORAGE_KEY, []);
      notify();
      return;
    }
  } catch {
    // Non-fatal; keep local/starter state
  }

  pendingSection = undefined;
  storeState = { ...storeState, hydrated: true };
  notify();
}

// ─── Imperative Actions (also usable outside React hooks) ────────────────────

export function setCockpitSection(section: LifeRailSection): void {
  // A deep link may arrive before IPC returns. Never save an empty starter over the user's records.
  if (!storeState.hydrated) {
    pendingSection = section;
    storeState = { ...storeState, cockpit: { ...storeState.cockpit, activeSection: section } };
    notify();
    return;
  }
  ensureCurrentDay();
  if (storeState.cockpit.activeSection === section) return;
  commit({ ...storeState.cockpit, activeSection: section, updatedAt: Date.now() }, storeState.undoStack);
}

export function applyCockpitSmartCapture(inputOrActions: string | readonly SmartCaptureAction[]): {
  appliedCount: number;
  labels: string[];
} {
  ensureCurrentDay();
  const actions =
    typeof inputOrActions === 'string' ? parseSmartCapture(inputOrActions, storeState.cockpit).actions : inputOrActions;
  if (actions.length === 0) return { appliedCount: 0, labels: [] };

  const labels = actions.map((a) => a.label);
  const nextUndo = pushUndoSnapshot('smart_capture', labels.join(', '));
  const nextCockpit = applySmartCaptureActions(storeState.cockpit, actions);
  commit(nextCockpit, nextUndo);
  return { appliedCount: actions.length, labels };
}

export function undoLastCockpitSnapshot(): SmartCaptureUndoSnapshot | null {
  ensureCurrentDay();
  if (storeState.undoStack.length === 0) return null;
  const last = storeState.undoStack[storeState.undoStack.length - 1];
  const remaining = storeState.undoStack.slice(0, -1);
  // Guard against restoring a snapshot from a previous day
  if (last.previousState.dateKey !== storeState.cockpit.dateKey) {
    storeState = {
      ...storeState,
      undoStack: remaining.filter((s) => s.previousState.dateKey === storeState.cockpit.dateKey),
    };
    writeLocalJson(LIFE_COCKPIT_UNDO_STORAGE_KEY, storeState.undoStack);
    notify();
    return null;
  }
  if (last.kind === 'water') return undoLastCockpitWater() ? last : null;
  commit({ ...last.previousState, activeSection: storeState.cockpit.activeSection, updatedAt: Date.now() }, remaining);
  return last;
}

export function undoLastCockpitWater(): boolean {
  ensureCurrentDay();
  const { entries, consumedOz } = storeState.cockpit.water;
  if (entries.length === 0) return false;
  const removed = entries[entries.length - 1];
  const nextEntries = entries.slice(0, -1);
  const last = storeState.undoStack.at(-1);
  const remaining = last?.kind === 'water' ? storeState.undoStack.slice(0, -1) : [];
  commit(
    {
      ...storeState.cockpit,
      water: {
        ...storeState.cockpit.water,
        consumedOz: Math.max(0, consumedOz - removed.amountOz),
        entries: nextEntries,
      },
      updatedAt: Date.now(),
    },
    remaining
  );
  return true;
}

export function addCockpitWater(amountOz: number): void {
  ensureCurrentDay();
  if (!Number.isFinite(amountOz) || amountOz <= 0) return;
  const rounded = Math.round(amountOz);
  const now = Date.now();
  const nextUndo = pushUndoSnapshot('water', `+${rounded} oz water`);
  commit(
    {
      ...storeState.cockpit,
      water: {
        ...storeState.cockpit.water,
        consumedOz: storeState.cockpit.water.consumedOz + rounded,
        entries: [...storeState.cockpit.water.entries, { id: nextId('water'), amountOz: rounded, timestamp: now }],
      },
      updatedAt: now,
    },
    nextUndo
  );
}

export function setCockpitWaterGoal(goalOz: number): void {
  ensureCurrentDay();
  if (!Number.isFinite(goalOz) || goalOz <= 0) return;
  commit({
    ...storeState.cockpit,
    water: { ...storeState.cockpit.water, goalOz: Math.round(goalOz) },
    updatedAt: Date.now(),
  });
}

export function addCockpitTask(input: {
  title: string;
  pillar?: LifePillarKey;
  dueTimeLabel?: string;
  priority?: LifeTaskPriority;
}): void {
  ensureCurrentDay();
  const title = input.title.trim();
  if (!title) return;
  const now = Date.now();
  commit({
    ...storeState.cockpit,
    tasks: [
      {
        id: nextId('task'),
        title,
        completed: false,
        pillar: input.pillar ?? 'work',
        dueTimeLabel: input.dueTimeLabel,
        dateKey: storeState.cockpit.dateKey,
        priority: input.priority ?? 'normal',
        createdAt: now,
      },
      ...storeState.cockpit.tasks,
    ],
    updatedAt: now,
  });
}

export function toggleCockpitTask(taskId: string): void {
  ensureCurrentDay();
  const now = Date.now();
  commit({
    ...storeState.cockpit,
    tasks: storeState.cockpit.tasks.map((t) =>
      t.id === taskId ? { ...t, completed: !t.completed, completedAt: !t.completed ? now : undefined } : t
    ),
    updatedAt: now,
  });
}

export function deleteCockpitTask(taskId: string): void {
  ensureCurrentDay();
  commit({
    ...storeState.cockpit,
    tasks: storeState.cockpit.tasks.filter((t) => t.id !== taskId),
    updatedAt: Date.now(),
  });
}

export function toggleCockpitSupplement(supplementId: string): void {
  ensureCurrentDay();
  const now = Date.now();
  commit({
    ...storeState.cockpit,
    supplements: storeState.cockpit.supplements.map((s) =>
      s.id === supplementId ? { ...s, takenToday: !s.takenToday, takenAt: !s.takenToday ? now : undefined } : s
    ),
    updatedAt: now,
  });
}

export function addCockpitSupplement(input: Omit<LifeSupplementItem, 'id' | 'takenToday' | 'takenAt'>): void {
  ensureCurrentDay();
  const now = Date.now();
  commit({
    ...storeState.cockpit,
    supplements: [...storeState.cockpit.supplements, { ...input, id: `sup-${now}`, takenToday: false }],
    updatedAt: now,
  });
}

export function addCockpitBookPages(bookId: string, pages: number): void {
  ensureCurrentDay();
  if (!Number.isFinite(pages) || pages <= 0) return;
  const now = Date.now();
  commit({
    ...storeState.cockpit,
    books: storeState.cockpit.books.map((b) => {
      if (b.id !== bookId) return b;
      const nextPage = Math.min(b.totalPages || Number.MAX_SAFE_INTEGER, b.currentPage + Math.round(pages));
      return {
        ...b,
        currentPage: nextPage,
        pagesReadToday: b.pagesReadToday + Math.round(pages),
        status: b.totalPages > 0 && nextPage >= b.totalPages ? 'finished' : 'reading',
        updatedAt: now,
      };
    }),
    updatedAt: now,
  });
}

export function addCockpitBookQuote(bookId: string, text: string, page?: number): void {
  ensureCurrentDay();
  const trimmed = text.trim();
  if (!trimmed) return;
  const now = Date.now();
  commit({
    ...storeState.cockpit,
    books: storeState.cockpit.books.map((b) =>
      b.id === bookId
        ? {
            ...b,
            quotes: [{ id: `quote-${now}`, text: trimmed, page, createdAt: now }, ...b.quotes],
            updatedAt: now,
          }
        : b
    ),
    updatedAt: now,
  });
}

export function addCockpitBook(input: Omit<LifeBookItem, 'id' | 'quotes' | 'pagesReadToday' | 'updatedAt'>): void {
  ensureCurrentDay();
  const now = Date.now();
  commit({
    ...storeState.cockpit,
    books: [
      {
        ...input,
        id: `book-${now}`,
        pagesReadToday: 0,
        quotes: [],
        updatedAt: now,
      },
      ...storeState.cockpit.books,
    ],
    updatedAt: now,
  });
}

export function logCockpitPersonContact(personId: string): void {
  ensureCurrentDay();
  const now = Date.now();
  commit({
    ...storeState.cockpit,
    people: storeState.cockpit.people.map((p) =>
      p.id === personId
        ? {
            ...p,
            contactedToday: !p.contactedToday,
            lastContactDateKey: !p.contactedToday ? storeState.cockpit.dateKey : p.lastContactDateKey,
          }
        : p
    ),
    updatedAt: now,
  });
}

export function addCockpitPerson(input: Omit<LifePersonItem, 'id' | 'contactedToday'>): void {
  ensureCurrentDay();
  const now = Date.now();
  commit({
    ...storeState.cockpit,
    people: [...storeState.cockpit.people, { ...input, id: `person-${now}`, contactedToday: false }],
    updatedAt: now,
  });
}

export function toggleCockpitGoalStep(goalId: string, stepId: string): void {
  ensureCurrentDay();
  const now = Date.now();
  commit({
    ...storeState.cockpit,
    goals: storeState.cockpit.goals.map((g) => {
      if (g.id !== goalId) return g;
      const steps = g.steps.map((s) => (s.id === stepId ? { ...s, done: !s.done } : s));
      return { ...g, steps, progressPct: computeGoalPct(steps), updatedAt: now };
    }),
    updatedAt: now,
  });
}

export function addCockpitGoal(input: {
  title: string;
  pillar: LifePillarKey;
  targetDate?: string;
  steps?: string[];
}): void {
  ensureCurrentDay();
  const now = Date.now();
  const steps = (input.steps ?? []).map((title, idx) => ({ id: `gs-${now}-${idx}`, title, done: false }));
  commit({
    ...storeState.cockpit,
    goals: [
      {
        id: `goal-${now}`,
        title: input.title.trim(),
        pillar: input.pillar,
        targetDate: input.targetDate,
        steps,
        progressPct: computeGoalPct(steps),
        updatedAt: now,
      },
      ...storeState.cockpit.goals,
    ],
    updatedAt: now,
  });
}

export function toggleCockpitWorkoutExercise(dayId: string, exerciseId: string): void {
  ensureCurrentDay();
  const now = Date.now();
  commit({
    ...storeState.cockpit,
    workoutPlan: storeState.cockpit.workoutPlan.map((day) => {
      if (day.id !== dayId) return day;
      const exercises = day.exercises.map((ex) => (ex.id === exerciseId ? { ...ex, completed: !ex.completed } : ex));
      return { ...day, exercises, completed: exercises.length > 0 && exercises.every((ex) => ex.completed) };
    }),
    updatedAt: now,
  });
}

export function toggleCockpitWorkoutDay(dayId: string): void {
  ensureCurrentDay();
  const now = Date.now();
  commit({
    ...storeState.cockpit,
    workoutPlan: storeState.cockpit.workoutPlan.map((day) => {
      if (day.id !== dayId) return day;
      const nextCompleted = !day.completed;
      return {
        ...day,
        completed: nextCompleted,
        exercises: day.exercises.map((ex) => ({ ...ex, completed: nextCompleted })),
      };
    }),
    updatedAt: now,
  });
}

/** Reset store state for isolated unit/DOM tests. */
export function resetLifeCockpitStoreForTest(initial?: LifeCockpitState): void {
  hydrationStarted = false;
  pendingSection = undefined;
  localMutationVersion = 0;
  storeState = {
    cockpit: initial ? rolloverLifeCockpitIfNewDay(initial) : createStarterLifeCockpitState(),
    undoStack: [],
    hydrated: true,
  };
  notify();
}

/** Hook exposing reactive Life OS v2 cockpit state, 4-pillar summary, undo stack, and mutation actions. */
export function useLifeCockpitStore() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    const checkDate = () => {
      const { cockpit, hydrated } = getSnapshot();
      if (hydrated && cockpit.dateKey < getTodayDateKey()) commit(cockpit);
    };

    void hydrateCockpitFromDurableStore();
    const timer = window.setInterval(checkDate, 30000);
    window.addEventListener('focus', checkDate);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', checkDate);
    };
  }, []);

  const pillars = useMemo(() => calculateLifePillars(snap.cockpit), [snap.cockpit]);

  const previewSmartCapture = useCallback((input: string) => parseSmartCapture(input, snap.cockpit), [snap.cockpit]);

  return {
    cockpit: snap.cockpit,
    pillars,
    hydrated: snap.hydrated,
    undoStack: snap.undoStack,
    canUndo: snap.undoStack.length > 0,
    canUndoWater: snap.cockpit.water.entries.length > 0,
    previewSmartCapture,
    setActiveSection: setCockpitSection,
    applySmartCapture: applyCockpitSmartCapture,
    undoLast: undoLastCockpitSnapshot,
    undoWater: undoLastCockpitWater,
    addWater: addCockpitWater,
    setWaterGoal: setCockpitWaterGoal,
    addTask: addCockpitTask,
    toggleTask: toggleCockpitTask,
    deleteTask: deleteCockpitTask,
    toggleSupplement: toggleCockpitSupplement,
    addSupplement: addCockpitSupplement,
    addBookPages: addCockpitBookPages,
    addBookQuote: addCockpitBookQuote,
    addBook: addCockpitBook,
    logPersonContact: logCockpitPersonContact,
    addPerson: addCockpitPerson,
    toggleGoalStep: toggleCockpitGoalStep,
    addGoal: addCockpitGoal,
    toggleWorkoutExercise: toggleCockpitWorkoutExercise,
    toggleWorkoutDay: toggleCockpitWorkoutDay,
  };
}
