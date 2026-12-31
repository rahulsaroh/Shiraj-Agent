/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { ipcBridge } from '@/common';
import { DOCKED_CHAT_PREFS_STORAGE_KEY, type LifeWidgetId } from '@/common/lifeos/lifeLayoutRules';

export type DockSide = 'left' | 'right';

export type DockedOrgChatPrefs = {
  side: DockSide;
  collapsed: boolean;
  widthPx: number;
  shareCardContext: boolean;
  lastTargetKey: string | null;
  lastConversationByTarget: Record<string, string>;
};

type DockedOrgChatState = {
  prefs: DockedOrgChatPrefs;
  draftsByTargetKey: Record<string, string>;
  pinnedWidgetId: LifeWidgetId | null;
  unreadWhileCollapsed: boolean;
  hydrated: boolean;
};

const DEFAULT_WIDTH_PX = 360;
const MIN_WIDTH_PX = 300;
const DEFAULT_MAX_WIDTH_PX = 960;

/** Max docked chat sidebar width: up to 50% of the current viewport width. */
export function getDockedChatMaxWidthPx(): number {
  if (typeof window === 'undefined' || !Number.isFinite(window.innerWidth) || window.innerWidth <= 0) {
    return DEFAULT_MAX_WIDTH_PX;
  }
  return Math.max(MIN_WIDTH_PX, Math.round(window.innerWidth * 0.5));
}

function createDefaultPrefs(): DockedOrgChatPrefs {
  const defaultCollapsed = typeof window !== 'undefined' ? window.innerWidth < 1280 : false;
  return {
    side: 'right',
    collapsed: defaultCollapsed,
    widthPx: DEFAULT_WIDTH_PX,
    shareCardContext: true,
    lastTargetKey: null,
    lastConversationByTarget: {},
  };
}

function readLocalPrefs(): DockedOrgChatPrefs {
  const fallback = createDefaultPrefs();
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(DOCKED_CHAT_PREFS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<DockedOrgChatPrefs>;
    return normalizePrefs(parsed, fallback);
  } catch {
    return fallback;
  }
}

function normalizePrefs(
  raw: Partial<DockedOrgChatPrefs> | null | undefined,
  fallback: DockedOrgChatPrefs
): DockedOrgChatPrefs {
  if (!raw || typeof raw !== 'object') return fallback;
  const maxWidth = getDockedChatMaxWidthPx();
  const width =
    typeof raw.widthPx === 'number' && Number.isFinite(raw.widthPx)
      ? Math.max(MIN_WIDTH_PX, Math.min(maxWidth, Math.round(raw.widthPx)))
      : fallback.widthPx;
  return {
    side: raw.side === 'left' ? 'left' : 'right',
    collapsed: typeof raw.collapsed === 'boolean' ? raw.collapsed : fallback.collapsed,
    widthPx: width,
    shareCardContext: typeof raw.shareCardContext === 'boolean' ? raw.shareCardContext : true,
    lastTargetKey: typeof raw.lastTargetKey === 'string' && raw.lastTargetKey.trim() ? raw.lastTargetKey : null,
    lastConversationByTarget:
      raw.lastConversationByTarget && typeof raw.lastConversationByTarget === 'object'
        ? { ...raw.lastConversationByTarget }
        : {},
  };
}

function getOrgIpc(): (typeof ipcBridge)['org'] | null {
  try {
    return ipcBridge?.org ?? null;
  } catch {
    return null;
  }
}

function persistPrefs(prefs: DockedOrgChatPrefs): void {
  const serialized = JSON.stringify(prefs);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(DOCKED_CHAT_PREFS_STORAGE_KEY, serialized);
    } catch {
      // Non-fatal
    }
  }
  void getOrgIpc()
    ?.saveData?.(DOCKED_CHAT_PREFS_STORAGE_KEY, serialized)
    ?.catch(() => {});
}

let state: DockedOrgChatState = {
  prefs: readLocalPrefs(),
  draftsByTargetKey: {},
  pinnedWidgetId: null,
  unreadWhileCollapsed: false,
  hydrated: false,
};

let hydrationStarted = false;
let unsubscribeDockedPrefsEvent: (() => void) | null = null;
let activeDockedStoreConsumers = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): DockedOrgChatState {
  return state;
}

/**
 * Synchronously returns all conversation IDs currently bound to docked card
 * chat targets so `useOrgStore` never prunes or drops them during refreshes.
 */
export function getDockedConversationIds(): string[] {
  return Object.values(state.prefs.lastConversationByTarget).filter(
    (id): id is string => typeof id === 'string' && id.trim().length > 0
  );
}

function applyRemoteDockedPrefs(rawValue: string): void {
  try {
    const parsed = JSON.parse(rawValue) as Partial<DockedOrgChatPrefs>;
    if (!parsed || typeof parsed !== 'object') return;
    const remoteMap =
      parsed.lastConversationByTarget && typeof parsed.lastConversationByTarget === 'object'
        ? parsed.lastConversationByTarget
        : {};
    const mergedMap = { ...state.prefs.lastConversationByTarget, ...remoteMap };
    const nextTargetKey =
      typeof parsed.lastTargetKey === 'string' && parsed.lastTargetKey.trim()
        ? parsed.lastTargetKey
        : state.prefs.lastTargetKey;
    const mapChanged = JSON.stringify(mergedMap) !== JSON.stringify(state.prefs.lastConversationByTarget);
    const targetChanged = nextTargetKey !== state.prefs.lastTargetKey;
    if (!mapChanged && !targetChanged) return;
    state = {
      ...state,
      prefs: {
        ...state.prefs,
        lastTargetKey: nextTargetKey,
        lastConversationByTarget: mergedMap,
      },
    };
    notify();
  } catch {
    // Ignore malformed remote docked prefs payload
  }
}

async function hydratePrefs(): Promise<void> {
  if (hydrationStarted) return;
  hydrationStarted = true;
  try {
    const raw = await getOrgIpc()?.loadData?.(DOCKED_CHAT_PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DockedOrgChatPrefs>;
      state = { ...state, prefs: normalizePrefs(parsed, state.prefs), hydrated: true };
    } else {
      state = { ...state, hydrated: true };
    }
    notify();
  } catch {
    state = { ...state, hydrated: true };
    notify();
  }
}

function updatePrefs(patch: Partial<DockedOrgChatPrefs>): void {
  const nextPrefs = normalizePrefs({ ...state.prefs, ...patch }, state.prefs);
  state = {
    ...state,
    prefs: nextPrefs,
    unreadWhileCollapsed: patch.collapsed === false ? false : state.unreadWhileCollapsed,
  };
  persistPrefs(nextPrefs);
  notify();
}

/** Open the docked chat panel and optionally pin a widget or switch to a target person. */
export function openDockedOrgChat(opts?: { widgetId?: LifeWidgetId | null; targetKey?: string | null }): void {
  const patch: Partial<DockedOrgChatPrefs> = { collapsed: false };
  if (opts?.targetKey) patch.lastTargetKey = opts.targetKey;
  const nextPrefs = normalizePrefs({ ...state.prefs, ...patch }, state.prefs);
  state = {
    ...state,
    prefs: nextPrefs,
    pinnedWidgetId: opts?.widgetId !== undefined ? opts.widgetId : state.pinnedWidgetId,
    unreadWhileCollapsed: false,
  };
  persistPrefs(nextPrefs);
  notify();
}

/** Reset docked chat store for tests. */
export function resetDockedOrgChatStoreForTest(initialPrefs?: Partial<DockedOrgChatPrefs>): void {
  hydrationStarted = false;
  if (unsubscribeDockedPrefsEvent) {
    unsubscribeDockedPrefsEvent();
    unsubscribeDockedPrefsEvent = null;
  }
  activeDockedStoreConsumers = 0;
  const base = createDefaultPrefs();
  state = {
    prefs: normalizePrefs(initialPrefs, { ...base, collapsed: false }),
    draftsByTargetKey: {},
    pinnedWidgetId: null,
    unreadWhileCollapsed: false,
    hydrated: true,
  };
  notify();
}

/** Hook managing docked Organization chat panel preferences, drafts, and pinned widget focus. */
export function useDockedOrgChatStore() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    void hydratePrefs();
    activeDockedStoreConsumers += 1;
    if (!unsubscribeDockedPrefsEvent) {
      const orgApi = getOrgIpc() as {
        onOrgEvent?: (callback: (event: unknown) => void) => () => void;
      } | null;
      unsubscribeDockedPrefsEvent =
        orgApi?.onOrgEvent?.((rawEvent) => {
          const event = rawEvent as { type?: string; payload?: { value?: unknown } } | undefined;
          if (event?.type !== 'org.dockedPrefsChanged') return;
          if (typeof event.payload?.value === 'string') {
            applyRemoteDockedPrefs(event.payload.value);
          } else {
            void getOrgIpc()
              ?.loadData?.(DOCKED_CHAT_PREFS_STORAGE_KEY)
              ?.then((raw) => {
                if (raw) applyRemoteDockedPrefs(raw);
              })
              .catch(() => {});
          }
        }) ?? null;
    }
    return () => {
      activeDockedStoreConsumers = Math.max(0, activeDockedStoreConsumers - 1);
      if (activeDockedStoreConsumers === 0 && unsubscribeDockedPrefsEvent) {
        unsubscribeDockedPrefsEvent();
        unsubscribeDockedPrefsEvent = null;
      }
    };
  }, []);

  const setSide = useCallback((side: DockSide) => updatePrefs({ side }), []);
  const toggleSide = useCallback(() => updatePrefs({ side: state.prefs.side === 'right' ? 'left' : 'right' }), []);
  const setCollapsed = useCallback((collapsed: boolean) => updatePrefs({ collapsed }), []);
  const toggleCollapsed = useCallback(() => updatePrefs({ collapsed: !state.prefs.collapsed }), []);
  const setWidthPx = useCallback((widthPx: number) => updatePrefs({ widthPx }), []);
  const setShareCardContext = useCallback((shareCardContext: boolean) => updatePrefs({ shareCardContext }), []);

  const setSelectedTarget = useCallback((targetKey: string, conversationId?: string) => {
    const nextMap = conversationId
      ? { ...state.prefs.lastConversationByTarget, [targetKey]: conversationId }
      : state.prefs.lastConversationByTarget;
    updatePrefs({ lastTargetKey: targetKey, lastConversationByTarget: nextMap });
  }, []);

  const setTargetConversation = useCallback((targetKey: string, conversationId: string) => {
    updatePrefs({
      lastConversationByTarget: { ...state.prefs.lastConversationByTarget, [targetKey]: conversationId },
    });
  }, []);

  const setDraftForTarget = useCallback((targetKey: string, draft: string) => {
    state = { ...state, draftsByTargetKey: { ...state.draftsByTargetKey, [targetKey]: draft } };
    notify();
  }, []);

  const setPinnedWidgetId = useCallback((widgetId: LifeWidgetId | null) => {
    state = { ...state, pinnedWidgetId: widgetId };
    notify();
  }, []);

  const markUnreadIfCollapsed = useCallback(() => {
    if (!state.prefs.collapsed) return;
    state = { ...state, unreadWhileCollapsed: true };
    notify();
  }, []);

  return {
    ...snap,
    setSide,
    toggleSide,
    setCollapsed,
    toggleCollapsed,
    setWidthPx,
    setShareCardContext,
    setSelectedTarget,
    setTargetConversation,
    setDraftForTarget,
    setPinnedWidgetId,
    markUnreadIfCollapsed,
    openDockedChat: openDockedOrgChat,
  };
}
