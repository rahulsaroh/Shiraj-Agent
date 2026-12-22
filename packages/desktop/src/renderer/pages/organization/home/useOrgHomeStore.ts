/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { ipcBridge } from '@/common';
import type {
  OrgHomeDateRange,
  OrgHomePin,
  OrgHomeRoute,
  OrgHomeSourceEvent,
  OrgHomeTab,
  ProjectConnectionState,
} from './types';
import { mergeSourceEvents } from './gymMentorFixture';

const STORAGE_KEY_PINS = 'aionui:org-home-pins';
const STORAGE_KEY_EVENTS = 'aionui:org-home-events';
const STORAGE_KEY_RANGE = 'aionui:org-home-date-range';
const STORAGE_KEY_CONNS = 'aionui:org-home-connections';

type OrgHomeState = {
  route: OrgHomeRoute;
  pins: OrgHomePin[];
  events: OrgHomeSourceEvent[];
  dateRange: OrgHomeDateRange;
  connectionsByProject: Record<string, ProjectConnectionState>;
  hydrated: boolean;
};

function readLocal<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function persistKey<T>(key: string, value: T): void {
  const serialized = JSON.stringify(value);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(key, serialized);
    } catch {
      // Ignore quota or restricted storage errors.
    }
  }
  void ipcBridge.org?.saveData?.(key, serialized)?.catch(() => {});
}

let state: OrgHomeState = {
  route: { level: 'home', tab: 'departments' },
  pins: readLocal<OrgHomePin[]>(STORAGE_KEY_PINS, []),
  events: readLocal<OrgHomeSourceEvent[]>(STORAGE_KEY_EVENTS, []),
  dateRange: readLocal<OrgHomeDateRange>(STORAGE_KEY_RANGE, '30d'),
  connectionsByProject: readLocal<Record<string, ProjectConnectionState>>(STORAGE_KEY_CONNS, {}),
  hydrated: false,
};

let hydrationStarted = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): OrgHomeState {
  return state;
}

async function hydrateFromDurableStore(): Promise<void> {
  if (hydrationStarted) return;
  hydrationStarted = true;
  try {
    const [rawPins, rawEvents, rawRange, rawConns] = await Promise.all([
      ipcBridge.org?.loadData?.(STORAGE_KEY_PINS),
      ipcBridge.org?.loadData?.(STORAGE_KEY_EVENTS),
      ipcBridge.org?.loadData?.(STORAGE_KEY_RANGE),
      ipcBridge.org?.loadData?.(STORAGE_KEY_CONNS),
    ]);

    const nextPins = rawPins ? (JSON.parse(rawPins) as OrgHomePin[]) : state.pins;
    const nextEvents = rawEvents ? (JSON.parse(rawEvents) as OrgHomeSourceEvent[]) : state.events;
    const nextRange = rawRange ? (JSON.parse(rawRange) as OrgHomeDateRange) : state.dateRange;
    const nextConns = rawConns
      ? (JSON.parse(rawConns) as Record<string, ProjectConnectionState>)
      : state.connectionsByProject;

    state = {
      ...state,
      pins: Array.isArray(nextPins) ? nextPins : [],
      events: Array.isArray(nextEvents) ? nextEvents : [],
      dateRange: nextRange || '30d',
      connectionsByProject: nextConns && typeof nextConns === 'object' ? nextConns : {},
      hydrated: true,
    };
    notify();
  } catch {
    state = { ...state, hydrated: true };
    notify();
  }
}

/** Programmatically navigate the Home experience from outside (e.g. sidebar department click). */
export function navigateOrgHome(route: OrgHomeRoute): void {
  state = { ...state, route };
  notify();
}

/** Reset Home store state (useful in isolated tests). */
export function resetOrgHomeStoreForTest(): void {
  hydrationStarted = false;
  state = {
    route: { level: 'home', tab: 'departments' },
    pins: [],
    events: [],
    dateRange: '30d',
    connectionsByProject: {},
    hydrated: true,
  };
  notify();
}

/** Hook providing persistent navigation, pins, date range, and source events for Organization Home. */
export function useOrgHomeStore() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    void hydrateFromDurableStore();
  }, []);

  const setRoute = useCallback((route: OrgHomeRoute) => {
    state = { ...state, route };
    notify();
  }, []);

  const setActiveTab = useCallback((tab: OrgHomeTab) => {
    state = { ...state, route: { level: 'home', tab } };
    notify();
  }, []);

  const openDepartment = useCallback((departmentId: string) => {
    state = { ...state, route: { level: 'department', departmentId } };
    notify();
  }, []);

  const openProject = useCallback((departmentId: string, projectId: string, focusPanel?: string) => {
    state = { ...state, route: { level: 'project', departmentId, projectId, focusPanel } };
    notify();
  }, []);

  const setDateRange = useCallback((dateRange: OrgHomeDateRange) => {
    state = { ...state, dateRange };
    persistKey(STORAGE_KEY_RANGE, dateRange);
    notify();
  }, []);

  const pinItem = useCallback((pin: Omit<OrgHomePin, 'createdAt'>) => {
    if (state.pins.some((existing) => existing.id === pin.id)) return;
    const nextPins = [...state.pins, { ...pin, createdAt: Date.now() }];
    state = { ...state, pins: nextPins };
    persistKey(STORAGE_KEY_PINS, nextPins);
    notify();
  }, []);

  const unpinItem = useCallback((pinId: string) => {
    const nextPins = state.pins.filter((p) => p.id !== pinId);
    state = { ...state, pins: nextPins };
    persistKey(STORAGE_KEY_PINS, nextPins);
    notify();
  }, []);

  const reorderPins = useCallback((fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;
    if (fromIndex >= state.pins.length || toIndex >= state.pins.length) return;
    const nextPins = [...state.pins];
    const [moved] = nextPins.splice(fromIndex, 1);
    nextPins.splice(toIndex, 0, moved);
    state = { ...state, pins: nextPins };
    persistKey(STORAGE_KEY_PINS, nextPins);
    notify();
  }, []);

  const isPinned = useCallback((pinId: string) => snap.pins.some((p) => p.id === pinId), [snap.pins]);

  const recordSourceEvents = useCallback((incoming: OrgHomeSourceEvent[]) => {
    const merged = mergeSourceEvents(state.events, incoming);
    if (merged.length === state.events.length && merged.every((e, i) => e.dedupeKey === state.events[i]?.dedupeKey)) {
      return 0;
    }
    const addedCount = merged.length - state.events.length;
    state = { ...state, events: merged };
    persistKey(STORAGE_KEY_EVENTS, merged);
    notify();
    return Math.max(0, addedCount);
  }, []);

  const setProjectConnection = useCallback((projectId: string, connection: ProjectConnectionState) => {
    const nextConns = { ...state.connectionsByProject, [projectId]: connection };
    state = { ...state, connectionsByProject: nextConns };
    persistKey(STORAGE_KEY_CONNS, nextConns);
    notify();
  }, []);

  return {
    ...snap,
    setRoute,
    setActiveTab,
    openDepartment,
    openProject,
    setDateRange,
    pinItem,
    unpinItem,
    reorderPins,
    isPinned,
    recordSourceEvents,
    setProjectConnection,
  };
}
