/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { ipcBridge } from '@/common';
import type { GymMentorWorkoutRow } from '../home/types';
import { applyDashboardCommand, createDefaultDashboardLayout, reconcileDashboardLayout } from './dashboardEditEngine';
import { ingestFreelanceMessages } from './phaseAdapters';
import type {
  DashboardEditCommand,
  DashboardEditHistoryEntry,
  DashboardEditResult,
  DashboardLayoutConfig,
  EmbeddedAppTabState,
  FreelanceMessageItem,
  GymSheetLinkConfig,
  HabitRecord,
  ProjectOpenMode,
  SocialChannelSnapshot,
  SyncConflictRecord,
  SyncRecord,
} from './types';

const KEY_STATE = 'aionui:org-dashboards-state-v1';

type DashboardsState = {
  gymSheetLink: GymSheetLinkConfig;
  importedGymRows: GymMentorWorkoutRow[];
  habits: HabitRecord[];
  socialSnapshots: SocialChannelSnapshot[];
  freelanceMessages: FreelanceMessageItem[];
  openModesByProject: Record<string, ProjectOpenMode>;
  syncMerged: SyncRecord[];
  syncConflicts: SyncConflictRecord[];
  personalLayouts: Record<string, DashboardLayoutConfig>;
  sharedLayouts: Record<string, DashboardLayoutConfig>;
  draftSharedLayouts: Record<string, DashboardLayoutConfig>;
  undoStacks: Record<string, DashboardLayoutConfig[]>;
  editHistory: DashboardEditHistoryEntry[];
  embeddedTab: EmbeddedAppTabState | null;
  hydrated: boolean;
};

type EcosystemBridgeLike = {
  ecosystem?: {
    getHabits?: () => Promise<HabitRecord[] | { data?: HabitRecord[] } | null>;
    getSocialSnapshots?: () => Promise<SocialChannelSnapshot[] | { data?: SocialChannelSnapshot[] } | null>;
    getFreelanceMessages?: () => Promise<FreelanceMessageItem[] | { data?: FreelanceMessageItem[] } | null>;
    getGymRows?: () => Promise<GymMentorWorkoutRow[] | { data?: GymMentorWorkoutRow[] } | null>;
    upsertHabit?: (habit: HabitRecord) => Promise<unknown>;
    toggleHabitCheckIn?: (payload: { habitId: string; date: string }) => Promise<unknown>;
    syncFreelanceInbox?: () => Promise<{ items?: FreelanceMessageItem[]; addedCount?: number } | null>;
  };
};

function unwrapBridgeList<T>(res: T[] | { data?: T[] } | null | undefined): T[] | null {
  if (Array.isArray(res)) return res;
  if (res && typeof res === 'object' && Array.isArray(res.data)) return res.data;
  return null;
}

function createInitialState(): DashboardsState {
  return {
    gymSheetLink: {
      spreadsheetId: '',
      accountLabel: '',
      sheetTabName: 'Workouts_Log',
      isOffline: false,
    },
    importedGymRows: [],
    habits: [],
    socialSnapshots: [],
    freelanceMessages: [],
    openModesByProject: {},
    syncMerged: [],
    syncConflicts: [],
    personalLayouts: {},
    sharedLayouts: {},
    draftSharedLayouts: {},
    undoStacks: {},
    editHistory: [],
    embeddedTab: null,
    hydrated: false,
  };
}

let state: DashboardsState = createInitialState();
let hydrationStarted = false;
const listeners = new Set<() => void>();

export function resetDashboardsStoreForTest(): void {
  state = createInitialState();
  hydrationStarted = false;
  notify();
}

function notify(): void {
  for (const l of listeners) l();
}

function persist(): void {
  const serialized = JSON.stringify({
    gymSheetLink: state.gymSheetLink,
    importedGymRows: state.importedGymRows,
    habits: state.habits,
    freelanceMessages: state.freelanceMessages,
    openModesByProject: state.openModesByProject,
    personalLayouts: state.personalLayouts,
    sharedLayouts: state.sharedLayouts,
    editHistory: state.editHistory.slice(0, 30),
  });
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(KEY_STATE, serialized);
    } catch {
      // Non-fatal
    }
  }
  void ipcBridge.org?.saveData?.(KEY_STATE, serialized)?.catch(() => {});
}

async function syncFromEcosystemBridge(): Promise<void> {
  const eco = (ipcBridge as unknown as EcosystemBridgeLike).ecosystem;
  if (!eco) return;
  try {
    const [habitsRes, socialRes, freelanceRes, gymRes] = await Promise.all([
      eco.getHabits ? eco.getHabits().catch((): null => null) : Promise.resolve(null),
      eco.getSocialSnapshots ? eco.getSocialSnapshots().catch((): null => null) : Promise.resolve(null),
      eco.getFreelanceMessages ? eco.getFreelanceMessages().catch((): null => null) : Promise.resolve(null),
      eco.getGymRows ? eco.getGymRows().catch((): null => null) : Promise.resolve(null),
    ]);
    const nextHabits = unwrapBridgeList<HabitRecord>(habitsRes);
    const nextSocial = unwrapBridgeList<SocialChannelSnapshot>(socialRes);
    const nextFreelance = unwrapBridgeList<FreelanceMessageItem>(freelanceRes);
    const nextGym = unwrapBridgeList<GymMentorWorkoutRow>(gymRes);
    let changed = false;
    const nextState: DashboardsState = { ...state };
    if (nextHabits) {
      nextState.habits = nextHabits;
      changed = true;
    }
    if (nextSocial) {
      nextState.socialSnapshots = nextSocial;
      changed = true;
    }
    if (nextFreelance) {
      nextState.freelanceMessages = nextFreelance;
      changed = true;
    }
    if (nextGym) {
      nextState.importedGymRows = nextGym;
      changed = true;
    }
    if (changed) {
      state = nextState;
      notify();
    }
  } catch {
    // Non-fatal: bridge may not be wired yet
  }
}

async function hydrate(): Promise<void> {
  if (hydrationStarted) return;
  hydrationStarted = true;
  try {
    const raw =
      (await ipcBridge.org?.loadData?.(KEY_STATE)) ??
      (typeof localStorage !== 'undefined' ? localStorage.getItem(KEY_STATE) : null);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DashboardsState>;
      state = {
        ...state,
        gymSheetLink: parsed.gymSheetLink ?? state.gymSheetLink,
        importedGymRows: Array.isArray(parsed.importedGymRows) ? parsed.importedGymRows : state.importedGymRows,
        habits: Array.isArray(parsed.habits) ? parsed.habits : state.habits,
        socialSnapshots: Array.isArray(parsed.socialSnapshots) ? parsed.socialSnapshots : state.socialSnapshots,
        freelanceMessages: Array.isArray(parsed.freelanceMessages) ? parsed.freelanceMessages : state.freelanceMessages,
        openModesByProject: parsed.openModesByProject ?? state.openModesByProject,
        personalLayouts: parsed.personalLayouts ?? state.personalLayouts,
        sharedLayouts: parsed.sharedLayouts ?? state.sharedLayouts,
        editHistory: Array.isArray(parsed.editHistory) ? parsed.editHistory : state.editHistory,
        hydrated: true,
      };
    } else {
      state = { ...state, hydrated: true };
    }
    notify();
    await syncFromEcosystemBridge();
  } catch {
    state = { ...state, hydrated: true };
    notify();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): DashboardsState {
  return state;
}

export function useDashboardsStore() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    void hydrate();
  }, []);

  const setGymSheetLink = useCallback((config: Partial<GymSheetLinkConfig>) => {
    state = { ...state, gymSheetLink: { ...state.gymSheetLink, ...config } };
    persist();
    notify();
  }, []);

  const setImportedGymRows = useCallback((rows: GymMentorWorkoutRow[]) => {
    state = {
      ...state,
      importedGymRows: rows,
      gymSheetLink: { ...state.gymSheetLink, lastSyncedAt: Date.now(), lastError: undefined },
    };
    persist();
    notify();
  }, []);

  const addHabit = useCallback((name: string, category: HabitRecord['category'] = 'fitness') => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const nowIso = new Date().toISOString();
    const record: HabitRecord = {
      habitId: `habit-${Date.now()}`,
      name: trimmed,
      category,
      targetPerWeek: 7,
      completedDates: [],
      updatedAt: nowIso,
    };
    state = { ...state, habits: [...state.habits, record] };
    persist();
    notify();
    void (ipcBridge as unknown as EcosystemBridgeLike).ecosystem?.upsertHabit?.(record)?.catch(() => {});
  }, []);

  const toggleHabitCheckIn = useCallback((habitId: string, date: string) => {
    const nextHabits = state.habits.map((h) => {
      if (h.habitId !== habitId) return h;
      const set = new Set(h.completedDates);
      if (set.has(date)) set.delete(date);
      else set.add(date);
      return { ...h, completedDates: Array.from(set).toSorted(), updatedAt: new Date().toISOString() };
    });
    state = { ...state, habits: nextHabits };
    persist();
    notify();
    void (ipcBridge as unknown as EcosystemBridgeLike).ecosystem
      ?.toggleHabitCheckIn?.({ habitId, date })
      ?.catch(() => {});
  }, []);

  const setProjectOpenMode = useCallback((projectId: string, mode: ProjectOpenMode) => {
    state = { ...state, openModesByProject: { ...state.openModesByProject, [projectId]: mode } };
    persist();
    notify();
  }, []);

  const resolveSyncConflict = useCallback((syncId: string, resolution: 'keep_local' | 'keep_remote') => {
    const nextConflicts = state.syncConflicts.map((c) => (c.syncId === syncId ? { ...c, resolution } : c));
    const conflict = state.syncConflicts.find((c) => c.syncId === syncId);
    const chosen = conflict ? (resolution === 'keep_local' ? conflict.local : conflict.remote) : null;
    const nextMerged = chosen ? state.syncMerged.map((m) => (m.syncId === syncId ? chosen : m)) : state.syncMerged;
    state = { ...state, syncConflicts: nextConflicts, syncMerged: nextMerged };
    notify();
  }, []);

  const markMessageRead = useCallback((id: string, read: boolean) => {
    state = {
      ...state,
      freelanceMessages: state.freelanceMessages.map((m) => (m.id === id ? { ...m, read } : m)),
    };
    persist();
    notify();
  }, []);

  const dismissMessage = useCallback((id: string) => {
    state = {
      ...state,
      freelanceMessages: state.freelanceMessages.map((m) => (m.id === id ? { ...m, dismissed: true, read: true } : m)),
    };
    persist();
    notify();
  }, []);

  const refreshFreelanceInbox = useCallback(() => {
    const res = ingestFreelanceMessages([], state.freelanceMessages);
    state = { ...state, freelanceMessages: res.items };
    persist();
    notify();
    void (ipcBridge as unknown as EcosystemBridgeLike).ecosystem
      ?.syncFreelanceInbox?.()
      ?.then((syncRes) => {
        if (syncRes?.items && Array.isArray(syncRes.items)) {
          const merged = ingestFreelanceMessages(state.freelanceMessages, syncRes.items);
          state = { ...state, freelanceMessages: merged.items };
          persist();
          notify();
        }
      })
      ?.catch(() => {});
    return 0;
  }, []);

  const reprocessFreelanceFixture = refreshFreelanceInbox;

  const refreshFromEcosystem = useCallback(async () => {
    await syncFromEcosystemBridge();
  }, []);

  const getPersonalLayout = useCallback(
    (scopeKey: string): DashboardLayoutConfig => {
      const existing = snap.personalLayouts[scopeKey];
      return existing ? reconcileDashboardLayout(existing) : createDefaultDashboardLayout(scopeKey, 'personal');
    },
    [snap.personalLayouts]
  );

  const editPersonalDashboard = useCallback(
    (scopeKey: string, command: DashboardEditCommand, actor: 'user' | 'department_head'): DashboardEditResult => {
      const current = state.personalLayouts[scopeKey] ?? createDefaultDashboardLayout(scopeKey, 'personal');
      const result = applyDashboardCommand(current, command, { actor, canEdit: true });
      if (result.ok) {
        const stack = state.undoStacks[scopeKey] ?? [];
        state = {
          ...state,
          personalLayouts: { ...state.personalLayouts, [scopeKey]: result.layout },
          undoStacks: { ...state.undoStacks, [scopeKey]: [...stack, current].slice(-15) },
          editHistory: [result.historyEntry, ...state.editHistory].slice(0, 30),
        };
      } else {
        state = { ...state, editHistory: [result.historyEntry, ...state.editHistory].slice(0, 30) };
      }
      persist();
      notify();
      return result;
    },
    []
  );

  const undoPersonalDashboard = useCallback((scopeKey: string): boolean => {
    const stack = state.undoStacks[scopeKey] ?? [];
    if (stack.length === 0) return false;
    const prev = stack[stack.length - 1];
    state = {
      ...state,
      personalLayouts: { ...state.personalLayouts, [scopeKey]: prev },
      undoStacks: { ...state.undoStacks, [scopeKey]: stack.slice(0, -1) },
    };
    persist();
    notify();
    return true;
  }, []);

  const stageSharedDraft = useCallback((scopeKey: string) => {
    const personal = state.personalLayouts[scopeKey] ?? createDefaultDashboardLayout(scopeKey, 'personal');
    state = {
      ...state,
      draftSharedLayouts: {
        ...state.draftSharedLayouts,
        [scopeKey]: { ...personal, scopeType: 'shared_department', updatedAt: Date.now() },
      },
    };
    notify();
  }, []);

  const publishSharedDraft = useCallback((scopeKey: string): boolean => {
    const draft = state.draftSharedLayouts[scopeKey];
    if (!draft) return false;
    const restDrafts = { ...state.draftSharedLayouts };
    delete restDrafts[scopeKey];
    state = {
      ...state,
      sharedLayouts: { ...state.sharedLayouts, [scopeKey]: { ...draft, updatedAt: Date.now() } },
      draftSharedLayouts: restDrafts,
    };
    persist();
    notify();
    return true;
  }, []);

  const openEmbeddedTab = useCallback((tab: EmbeddedAppTabState) => {
    state = { ...state, embeddedTab: tab };
    notify();
  }, []);

  const closeEmbeddedTab = useCallback(() => {
    state = { ...state, embeddedTab: null };
    notify();
  }, []);

  return {
    ...snap,
    setGymSheetLink,
    setImportedGymRows,
    addHabit,
    toggleHabitCheckIn,
    setProjectOpenMode,
    resolveSyncConflict,
    markMessageRead,
    dismissMessage,
    refreshFreelanceInbox,
    reprocessFreelanceFixture,
    refreshFromEcosystem,
    getPersonalLayout,
    editPersonalDashboard,
    undoPersonalDashboard,
    stageSharedDraft,
    publishSharedDraft,
    openEmbeddedTab,
    closeEmbeddedTab,
  };
}
