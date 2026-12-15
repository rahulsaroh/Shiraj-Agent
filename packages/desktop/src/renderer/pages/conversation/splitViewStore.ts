/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Side-by-side (split) chat panes for the conversation route.
 *
 * The route-driven conversation is always the primary pane. Up to
 * {@link MAX_SPLIT_PANES} - 1 additional conversations can be opened beside it,
 * so at most {@link MAX_SPLIT_PANES} chats are visible at once. Secondary panes
 * render embedded (no `ChatLayout`, workspace or preview panels) and never
 * publish to the global current-project/current-conversation stores.
 */

import { useSyncExternalStore } from 'react';

/** Maximum number of chats shown side by side, including the primary pane. */
export const MAX_SPLIT_PANES = 3;

export type SplitPane = {
  conversationId: string;
  /** Conversation title shown in the pane header (when known). */
  name?: string;
  /** Project the conversation belongs to (when known). */
  projectId?: string;
};

type Listener = () => void;

let panes: SplitPane[] = [];
const listeners = new Set<Listener>();

const notify = (): void => {
  for (const listener of listeners) listener();
};

/** Secondary panes currently open beside the primary chat. */
export const getSplitPanes = (): SplitPane[] => panes;

export const hasSplitPane = (conversationId: string): boolean =>
  panes.some((pane) => pane.conversationId === conversationId);

/** True when another pane can be opened (primary + secondary panes < max). */
export const canOpenSplitPane = (): boolean => panes.length < MAX_SPLIT_PANES - 1;

/**
 * Open a conversation in a side pane.
 *
 * Returns `false` (no-op) when the conversation is already open or the
 * side-by-side limit has been reached.
 */
export const openSplitPane = (pane: SplitPane): boolean => {
  const id = pane.conversationId?.trim();
  if (!id) return false;
  if (hasSplitPane(id)) return false;
  if (!canOpenSplitPane()) return false;
  panes = [...panes, { ...pane, conversationId: id }];
  notify();
  return true;
};

/** Close a side pane by conversation id. */
export const closeSplitPane = (conversationId: string): void => {
  if (!hasSplitPane(conversationId)) return;
  panes = panes.filter((pane) => pane.conversationId !== conversationId);
  notify();
};

/** Close every side pane. */
export const clearSplitPanes = (): void => {
  if (panes.length === 0) return;
  panes = [];
  notify();
};

const subscribe = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Subscribe a React component to the open side panes. */
export const useSplitPanes = (): SplitPane[] => useSyncExternalStore(subscribe, getSplitPanes, getSplitPanes);

/** Test hook: reset module state. */
export const resetSplitPanesForTest = (): void => {
  panes = [];
  listeners.clear();
};
