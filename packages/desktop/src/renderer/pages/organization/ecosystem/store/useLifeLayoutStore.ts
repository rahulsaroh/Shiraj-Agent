/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { ipcBridge } from '@/common';
import {
  applyLifeLayoutCommand,
  applySidebarCardCommand,
  type LayoutCommandReceipt,
  type LifeDrilldownTarget,
  type OrgCardLayoutCommand,
  type OrgLayoutChangedEventPayload,
  type SidebarCardCommand,
} from '@/common/lifeos/cardCommandProtocol';
import {
  createDefaultLifeLayout,
  createDefaultSidebarCards,
  LIFE_LAYOUT_STORAGE_KEY,
  LIFE_LAYOUT_UNDO_STORAGE_KEY,
  reconcileLifeLayout,
  reconcileSidebarCards,
  SIDEBAR_CARDS_STORAGE_KEY,
  type LifeLayoutConfig,
  type LifeWidgetId,
  type SidebarCardsConfig,
} from '@/common/lifeos/lifeLayoutRules';

const MAX_UNDO_HISTORY = 20;

type LifeLayoutStoreState = {
  layout: LifeLayoutConfig;
  sidebarCards: SidebarCardsConfig;
  undoStack: LifeLayoutConfig[];
  redoStack: LifeLayoutConfig[];
  sidebarUndoStack: SidebarCardsConfig[];
  drilldown: LifeDrilldownTarget | null;
  highlightedWidgetId: LifeWidgetId | null;
  recentReceipts: LayoutCommandReceipt[];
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

function getOrgIpc(): (typeof ipcBridge)['org'] | null {
  try {
    return ipcBridge?.org ?? null;
  } catch {
    return null;
  }
}

function persistKey(key: string, value: unknown): void {
  const serialized = JSON.stringify(value);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(key, serialized);
    } catch {
      // Ignore restricted/quota storage errors.
    }
  }
  void getOrgIpc()
    ?.saveData?.(key, serialized)
    ?.catch(() => {});
}

function createInitialState(): LifeLayoutStoreState {
  const cachedLayout = readLocalJson<Partial<LifeLayoutConfig>>(LIFE_LAYOUT_STORAGE_KEY);
  const cachedSidebar = readLocalJson<Partial<SidebarCardsConfig>>(SIDEBAR_CARDS_STORAGE_KEY);
  const cachedUndo = readLocalJson<LifeLayoutConfig[]>(LIFE_LAYOUT_UNDO_STORAGE_KEY);
  return {
    layout: cachedLayout ? reconcileLifeLayout(cachedLayout) : createDefaultLifeLayout(),
    sidebarCards: cachedSidebar ? reconcileSidebarCards(cachedSidebar) : createDefaultSidebarCards(),
    undoStack: Array.isArray(cachedUndo) ? cachedUndo.slice(-MAX_UNDO_HISTORY) : [],
    redoStack: [],
    sidebarUndoStack: [],
    drilldown: null,
    highlightedWidgetId: null,
    recentReceipts: [],
    hydrated: false,
  };
}

let state: LifeLayoutStoreState = createInitialState();
let hydrationStarted = false;
let unsubscribeOrgEvents: (() => void) | null = null;
let highlightTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): LifeLayoutStoreState {
  return state;
}

function flashHighlight(widgetId: LifeWidgetId | null): void {
  if (highlightTimer) {
    clearTimeout(highlightTimer);
    highlightTimer = null;
  }
  state = { ...state, highlightedWidgetId: widgetId };
  notify();
  if (widgetId) {
    highlightTimer = setTimeout(() => {
      state = { ...state, highlightedWidgetId: null };
      highlightTimer = null;
      notify();
    }, 2200);
  }
}

function handleIncomingLayoutEvent(rawEvent: unknown): void {
  if (!rawEvent || typeof rawEvent !== 'object') return;
  const evt = rawEvent as { type?: string; payload?: unknown };
  if (evt.type !== 'org.layoutChanged' || !evt.payload || typeof evt.payload !== 'object') return;
  const payload = evt.payload as OrgLayoutChangedEventPayload;

  if (payload.target === 'life' && payload.layout) {
    const nextLayout = reconcileLifeLayout(payload.layout);
    const shouldPushUndo = payload.receipt.undoable && payload.receipt.actor === 'agent';
    const nextUndo = shouldPushUndo
      ? [...state.undoStack.slice(-(MAX_UNDO_HISTORY - 1)), state.layout]
      : state.undoStack;
    let nextDrilldown = state.drilldown;
    if (payload.receipt.drilldownAction?.type === 'open') {
      nextDrilldown = payload.receipt.drilldownAction.drilldown;
    } else if (payload.receipt.drilldownAction?.type === 'close') {
      nextDrilldown = null;
    }
    state = {
      ...state,
      layout: nextLayout,
      undoStack: nextUndo,
      redoStack: [],
      drilldown: nextDrilldown,
      recentReceipts: [payload.receipt, ...state.recentReceipts.filter((r) => r.id !== payload.receipt.id)].slice(
        0,
        10
      ),
    };
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(LIFE_LAYOUT_STORAGE_KEY, JSON.stringify(nextLayout));
        localStorage.setItem(LIFE_LAYOUT_UNDO_STORAGE_KEY, JSON.stringify(nextUndo));
      } catch {
        // Non-fatal
      }
    }
    notify();
    const firstAffected = payload.receipt.affectedIds[0] as LifeWidgetId | undefined;
    if (firstAffected) {
      flashHighlight(firstAffected);
    }
    return;
  }

  if (payload.target === 'sidebar' && payload.sidebarCards) {
    const nextSidebar = reconcileSidebarCards(payload.sidebarCards);
    state = {
      ...state,
      sidebarCards: nextSidebar,
      sidebarUndoStack: [...state.sidebarUndoStack.slice(-(MAX_UNDO_HISTORY - 1)), state.sidebarCards],
      recentReceipts: [payload.receipt, ...state.recentReceipts.filter((r) => r.id !== payload.receipt.id)].slice(
        0,
        10
      ),
    };
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(SIDEBAR_CARDS_STORAGE_KEY, JSON.stringify(nextSidebar));
      } catch {
        // Non-fatal
      }
    }
    notify();
  }
}

async function hydrateFromDurableStore(): Promise<void> {
  if (hydrationStarted) return;
  hydrationStarted = true;

  const orgIpc = getOrgIpc();
  if (!unsubscribeOrgEvents && typeof orgIpc?.onOrgEvent === 'function') {
    unsubscribeOrgEvents = orgIpc.onOrgEvent(handleIncomingLayoutEvent);
  }

  try {
    const [rawLayout, rawSidebar, rawUndo] = await Promise.all([
      orgIpc?.loadData?.(LIFE_LAYOUT_STORAGE_KEY),
      orgIpc?.loadData?.(SIDEBAR_CARDS_STORAGE_KEY),
      orgIpc?.loadData?.(LIFE_LAYOUT_UNDO_STORAGE_KEY),
    ]);

    const nextLayout = rawLayout
      ? reconcileLifeLayout(JSON.parse(rawLayout) as Partial<LifeLayoutConfig>)
      : state.layout;
    const nextSidebar = rawSidebar
      ? reconcileSidebarCards(JSON.parse(rawSidebar) as Partial<SidebarCardsConfig>)
      : state.sidebarCards;
    const nextUndo = rawUndo ? (JSON.parse(rawUndo) as LifeLayoutConfig[]) : state.undoStack;

    state = {
      ...state,
      layout: nextLayout,
      sidebarCards: nextSidebar,
      undoStack: Array.isArray(nextUndo) ? nextUndo.slice(-MAX_UNDO_HISTORY) : [],
      hydrated: true,
    };
    notify();
  } catch {
    state = { ...state, hydrated: true };
    notify();
  }
}

/** Programmatically execute a Life layout command from outside React hooks. */
export function dispatchLifeLayoutCommand(
  command: OrgCardLayoutCommand,
  actor: 'user' | 'agent' = 'user'
): { ok: boolean; summary: string; error?: string } {
  const previousLayout = command.op === 'undo' ? (state.undoStack[state.undoStack.length - 1] ?? null) : null;
  const result = applyLifeLayoutCommand(state.layout, command, { actor, previousLayout });
  if (!result.ok) {
    return { ok: false, summary: '', error: result.error };
  }

  let nextUndo = state.undoStack;
  let nextRedo = state.redoStack;
  let nextDrilldown = state.drilldown;

  if (result.drilldownAction?.type === 'open') {
    nextDrilldown = result.drilldownAction.drilldown;
  } else if (result.drilldownAction?.type === 'close') {
    nextDrilldown = null;
  } else if (command.op === 'undo') {
    nextUndo = state.undoStack.slice(0, -1);
    nextRedo = [...state.redoStack.slice(-(MAX_UNDO_HISTORY - 1)), state.layout];
  } else {
    nextUndo = [...state.undoStack.slice(-(MAX_UNDO_HISTORY - 1)), state.layout];
    nextRedo = [];
  }

  state = {
    ...state,
    layout: result.layout,
    undoStack: nextUndo,
    redoStack: nextRedo,
    drilldown: nextDrilldown,
  };
  persistKey(LIFE_LAYOUT_STORAGE_KEY, result.layout);
  persistKey(LIFE_LAYOUT_UNDO_STORAGE_KEY, nextUndo);
  notify();

  if (result.affectedWidgetIds.length === 1) {
    flashHighlight(result.affectedWidgetIds[0]);
  }
  return { ok: true, summary: result.summary };
}

/** Programmatically execute a sidebar card layout command. */
export function dispatchSidebarCardCommand(
  command: SidebarCardCommand,
  actor: 'user' | 'agent' = 'user'
): { ok: boolean; summary: string; error?: string } {
  const result = applySidebarCardCommand(state.sidebarCards, command, { actor });
  if (!result.ok) {
    return { ok: false, summary: '', error: result.error };
  }
  state = {
    ...state,
    sidebarCards: result.config,
    sidebarUndoStack: [...state.sidebarUndoStack.slice(-(MAX_UNDO_HISTORY - 1)), state.sidebarCards],
  };
  persistKey(SIDEBAR_CARDS_STORAGE_KEY, result.config);
  notify();
  return { ok: true, summary: result.summary };
}

/** Revert the most recent sidebar card mutation. */
export function undoSidebarCardChange(): boolean {
  if (state.sidebarUndoStack.length === 0) return false;
  const previous = state.sidebarUndoStack[state.sidebarUndoStack.length - 1];
  state = {
    ...state,
    sidebarCards: reconcileSidebarCards(previous),
    sidebarUndoStack: state.sidebarUndoStack.slice(0, -1),
  };
  persistKey(SIDEBAR_CARDS_STORAGE_KEY, state.sidebarCards);
  notify();
  return true;
}

/** Highlight and smoothly scroll to a widget (unhiding/expanding if requested). */
export function focusLifeWidget(widgetId: LifeWidgetId, opts?: { ensureVisible?: boolean }): void {
  if (opts?.ensureVisible) {
    const existing = state.layout.widgets.find((w) => w.id === widgetId);
    if (existing && (!existing.visible || existing.density === 'collapsed')) {
      const widgets = state.layout.widgets.map((w) =>
        w.id === widgetId
          ? { ...w, visible: true, density: w.density === 'collapsed' ? ('expanded' as const) : w.density }
          : w
      );
      const nextLayout: LifeLayoutConfig = { ...state.layout, widgets, updatedAt: Date.now(), updatedBy: 'user' };
      state = { ...state, layout: nextLayout };
      persistKey(LIFE_LAYOUT_STORAGE_KEY, nextLayout);
      notify();
    }
  }
  flashHighlight(widgetId);
}

/** Reset store state for isolated tests. */
export function resetLifeLayoutStoreForTest(): void {
  if (highlightTimer) {
    clearTimeout(highlightTimer);
    highlightTimer = null;
  }
  if (unsubscribeOrgEvents) {
    unsubscribeOrgEvents();
    unsubscribeOrgEvents = null;
  }
  hydrationStarted = false;
  state = {
    layout: createDefaultLifeLayout(),
    sidebarCards: createDefaultSidebarCards(),
    undoStack: [],
    redoStack: [],
    sidebarUndoStack: [],
    drilldown: null,
    highlightedWidgetId: null,
    recentReceipts: [],
    hydrated: true,
  };
  notify();
}

/** Hook providing persistent Life screen layout, sidebar card order, undo/redo, and drill-down state. */
export function useLifeLayoutStore() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    void hydrateFromDurableStore();
  }, []);

  const applyCommand = useCallback(
    (command: OrgCardLayoutCommand, actor: 'user' | 'agent' = 'user') => dispatchLifeLayoutCommand(command, actor),
    []
  );

  const applySidebarCommand = useCallback(
    (command: SidebarCardCommand, actor: 'user' | 'agent' = 'user') => dispatchSidebarCardCommand(command, actor),
    []
  );

  const undo = useCallback(() => dispatchLifeLayoutCommand({ op: 'undo' }, 'user').ok, []);

  const redo = useCallback(() => {
    if (state.redoStack.length === 0) return false;
    const next = state.redoStack[state.redoStack.length - 1];
    const nextUndo = [...state.undoStack.slice(-(MAX_UNDO_HISTORY - 1)), state.layout];
    state = {
      ...state,
      layout: reconcileLifeLayout(next),
      undoStack: nextUndo,
      redoStack: state.redoStack.slice(0, -1),
    };
    persistKey(LIFE_LAYOUT_STORAGE_KEY, state.layout);
    persistKey(LIFE_LAYOUT_UNDO_STORAGE_KEY, nextUndo);
    notify();
    return true;
  }, []);

  const openDrilldown = useCallback((drilldown: LifeDrilldownTarget) => {
    state = { ...state, drilldown };
    notify();
  }, []);

  const closeDrilldown = useCallback(() => {
    state = { ...state, drilldown: null };
    notify();
  }, []);

  const dismissReceipt = useCallback((receiptId: string) => {
    state = { ...state, recentReceipts: state.recentReceipts.filter((r) => r.id !== receiptId) };
    notify();
  }, []);

  return {
    ...snap,
    canUndo: snap.undoStack.length > 0,
    canRedo: snap.redoStack.length > 0,
    canUndoSidebar: snap.sidebarUndoStack.length > 0,
    applyCommand,
    applySidebarCommand,
    undo,
    redo,
    undoSidebar: undoSidebarCardChange,
    openDrilldown,
    closeDrilldown,
    focusWidget: focusLifeWidget,
    dismissReceipt,
  };
}
