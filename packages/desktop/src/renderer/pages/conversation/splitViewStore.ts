/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Side-by-side (split) chat panes shared across Workplace and Organization.
 *
 * The active route (or a pinned primary chat when switching boards to pick a
 * second chat) is the primary pane. Up to {@link MAX_SPLIT_PANES} - 1
 * additional panes — either blank canvases awaiting a click or filled
 * Workplace/Organization chats — can be opened beside it.
 */

import { useSyncExternalStore } from 'react';

/** Maximum number of chats shown side by side, including the primary pane. */
export const MAX_SPLIT_PANES = 3;

export type SplitPaneScope = 'workplace' | 'organization';

export type SplitPane = {
  /** Unique slot identifier (equals `conversationId` when filled). */
  id?: string;
  /** `'empty'` renders a blank canvas awaiting chat selection; defaults to `'filled'`. */
  status?: 'empty' | 'filled';
  /** Board that owns this conversation (`'workplace'` by default). */
  scope?: SplitPaneScope;
  conversationId: string;
  /** Conversation title shown in the pane header (when known). */
  name?: string;
  /** Project the conversation belongs to (when known). */
  projectId?: string;
};

export type PinnedPrimaryPane = {
  scope: SplitPaneScope;
  conversationId: string;
  name?: string;
};

export type SplitSession = {
  panes: SplitPane[];
  pinnedPrimary: PinnedPrimaryPane | null;
  siderScope: SplitPaneScope | null;
  focusedPane: string | null;
};

type Listener = () => void;
type OrgRightPaneDetacher = (
  pathname: string,
  acceptPane: (pane: { scope: SplitPaneScope; conversationId: string; name?: string }) => boolean
) => void;

export const PRIMARY_SPLIT_PANE = 'primary';
let panes: SplitPane[] = [];
let pinnedPrimary: PinnedPrimaryPane | null = null;
let siderScopeOverride: SplitPaneScope | null = null;
let blankSlotCounter = 0;
let focusedPane: string | null = null;
let pendingPaneFocus: string | null = null;
let orgRightPaneDetacher: OrgRightPaneDetacher | null = null;
const listeners = new Set<Listener>();

const notify = (): void => {
  for (const listener of listeners) listener();
};

/** Secondary panes currently open beside the primary chat. */
export const getSplitPanes = (): SplitPane[] => panes;

export const getPinnedPrimaryPane = (): PinnedPrimaryPane | null => pinnedPrimary;

export const getSplitSiderScopeOverride = (): SplitPaneScope | null => siderScopeOverride;
export const getSplitSession = (): SplitSession => ({
  panes,
  pinnedPrimary,
  siderScope: siderScopeOverride,
  focusedPane,
});

/** Track the last active chat pane without moving keyboard focus on regular navigation. */
export const setFocusedSplitPane = (id: string): void => {
  if (focusedPane === id) return;
  focusedPane = id;
  notify();
};

/** Apply the validated startup snapshot as a single update. */
export const restoreSplitSession = (session: SplitSession): void => {
  panes = session.panes;
  pinnedPrimary = session.pinnedPrimary;
  siderScopeOverride = session.siderScope;
  focusedPane = session.focusedPane;
  pendingPaneFocus = focusedPane;
  blankSlotCounter = Math.max(0, ...panes.map((pane) => Number(/^blank-(\d+)$/.exec(pane.id ?? '')?.[1] ?? 0)));
  notify();
};

export const takeRestoredSplitFocus = (): string | null => {
  const id = pendingPaneFocus;
  pendingPaneFocus = null;
  return id;
};

export const hasSplitPane = (conversationId: string): boolean =>
  panes.some((pane) => pane.status !== 'empty' && pane.conversationId === conversationId);

export const hasBlankSplitPane = (): boolean => panes.some((pane) => pane.status === 'empty');

/** True when another pane can be opened (primary + secondary panes < max). */
export const canOpenSplitPane = (): boolean => panes.length < MAX_SPLIT_PANES - 1;

/**
 * Open a blank side-by-side canvas waiting for the user to click a chat.
 *
 * Returns `false` when the side-by-side limit has been reached.
 */
export const openBlankSplitPane = (): boolean => {
  if (!canOpenSplitPane()) return false;
  blankSlotCounter += 1;
  panes = [
    ...panes,
    {
      id: `blank-${blankSlotCounter}`,
      status: 'empty',
      conversationId: '',
    },
  ];
  notify();
  return true;
};

/**
 * Fill the first open blank canvas with a Workplace or Organization chat.
 *
 * Returns `false` when no blank pane is open, the id is empty, or the
 * conversation is already open in a pane (or pinned as primary).
 */
export const fillBlankSplitPane = (pane: {
  conversationId: string;
  scope?: SplitPaneScope;
  name?: string;
  projectId?: string;
}): boolean => {
  const id = pane.conversationId?.trim();
  if (!id) return false;
  if (hasSplitPane(id)) return false;
  if (pinnedPrimary && pinnedPrimary.conversationId === id) return false;
  const blankIndex = panes.findIndex((item) => item.status === 'empty');
  if (blankIndex === -1) return false;

  const filled: SplitPane = {
    id,
    status: 'filled',
    scope: pane.scope ?? 'workplace',
    conversationId: id,
    name: pane.name,
    projectId: pane.projectId,
  };
  const next = panes.slice();
  next[blankIndex] = filled;
  if (focusedPane === panes[blankIndex].id) focusedPane = id;
  panes = next;
  notify();
  return true;
};

/**
 * Open a conversation in a side pane.
 *
 * Fills an open blank canvas first if one exists; otherwise appends a new pane
 * up to {@link MAX_SPLIT_PANES}. Returns `false` (no-op) when the conversation
 * is already open or the side-by-side limit has been reached.
 */
export const openSplitPane = (pane: SplitPane): boolean => {
  const id = pane.conversationId?.trim();
  if (!id) return false;
  if (hasSplitPane(id)) return false;
  if (hasBlankSplitPane()) {
    return fillBlankSplitPane({
      conversationId: id,
      scope: pane.scope,
      name: pane.name,
      projectId: pane.projectId,
    });
  }
  if (!canOpenSplitPane()) return false;
  panes = [
    ...panes,
    {
      ...pane,
      id,
      status: 'filled',
      scope: pane.scope ?? 'workplace',
      conversationId: id,
    },
  ];
  notify();
  return true;
};

/** Pin a primary chat so switching boards to pick a second chat keeps it visible. */
export const setPinnedPrimaryPane = (pane: PinnedPrimaryPane | null): void => {
  pinnedPrimary = pane;
  notify();
};

/**
 * Register the Organization store detacher so navigating away from `/organization`
 * for a new chat promotes any right-side Organization panes into `SplitViewLayout`
 * without introducing a circular module dependency.
 */
export const registerOrgRightPaneDetacher = (handler: OrgRightPaneDetacher | null): void => {
  orgRightPaneDetacher = handler;
};

/**
 * Prepare split view so a newly started chat opens in the left (primary) pane
 * while keeping any open right-side panes mounted.
 *
 * Clears any `pinnedPrimary` overlay that would otherwise mask the left route
 * and, when `pathname` is supplied, promotes any right-side Organization
 * multi-chat panes into `SplitViewLayout` before leaving `/organization`.
 */
export const prepareSplitViewForLeftNavigation = (pathname?: string): void => {
  let changed = false;
  if (pinnedPrimary) {
    pinnedPrimary = null;
    changed = true;
  }
  let openedAny = false;
  if (pathname && orgRightPaneDetacher) {
    orgRightPaneDetacher(pathname, (pane) => {
      const opened = openSplitPane({
        scope: pane.scope,
        conversationId: pane.conversationId,
        name: pane.name,
      });
      if (opened) openedAny = true;
      return opened || hasSplitPane(pane.conversationId);
    });
  }
  if (changed && !openedAny) notify();
};

/** Temporarily override the sidebar board (Workplace / Organization) while picking a chat for a blank pane. */
export const setSplitSiderScopeOverride = (scope: SplitPaneScope | null): void => {
  if (siderScopeOverride === scope) return;
  siderScopeOverride = scope;
  notify();
};

/** Close a side pane by conversation id or blank slot id. */
export const closeSplitPane = (idOrConversationId: string): void => {
  const exists = panes.some((pane) => pane.conversationId === idOrConversationId || pane.id === idOrConversationId);
  if (!exists) return;
  panes = panes.filter((pane) => pane.conversationId !== idOrConversationId && pane.id !== idOrConversationId);
  if (focusedPane === idOrConversationId) focusedPane = PRIMARY_SPLIT_PANE;
  if (panes.length === 0) {
    pinnedPrimary = null;
  }
  notify();
};

/** Close every side pane and reset cross-board pin/override state. */
export const clearSplitPanes = (): void => {
  if (panes.length === 0 && !pinnedPrimary && !siderScopeOverride) return;
  panes = [];
  pinnedPrimary = null;
  siderScopeOverride = null;
  focusedPane = null;
  notify();
};

export const subscribeToSplitSession = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Subscribe a React component to the open side panes. */
export const useSplitPanes = (): SplitPane[] =>
  useSyncExternalStore(subscribeToSplitSession, getSplitPanes, getSplitPanes);

/** Subscribe to whether any blank split canvas is currently open. */
export const useHasBlankSplitPane = (): boolean =>
  useSyncExternalStore(subscribeToSplitSession, hasBlankSplitPane, hasBlankSplitPane);

/** Subscribe to the pinned primary pane (when cross-board split is active). */
export const usePinnedPrimaryPane = (): PinnedPrimaryPane | null =>
  useSyncExternalStore(subscribeToSplitSession, getPinnedPrimaryPane, getPinnedPrimaryPane);

/** Subscribe to the temporary sidebar scope override while filling a blank pane. */
export const useSplitSiderScopeOverride = (): SplitPaneScope | null =>
  useSyncExternalStore(subscribeToSplitSession, getSplitSiderScopeOverride, getSplitSiderScopeOverride);

/** Test hook: reset module state. */
export const resetSplitPanesForTest = (): void => {
  panes = [];
  pinnedPrimary = null;
  siderScopeOverride = null;
  focusedPane = null;
  pendingPaneFocus = null;
  blankSlotCounter = 0;
  listeners.clear();
};
