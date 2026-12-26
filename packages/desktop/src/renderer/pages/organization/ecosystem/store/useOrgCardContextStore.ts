/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useSyncExternalStore } from 'react';
import type { ActiveOrgCardContext } from '@/common/lifeos/cardCommandProtocol';

let activeContext: ActiveOrgCardContext | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): ActiveOrgCardContext | null {
  return activeContext;
}

/** Publish the currently mounted Organization card screen's live context snapshot. */
export function setActiveOrgCardContext(next: ActiveOrgCardContext | null): void {
  activeContext = next;
  notify();
}

/** Reset active card context (useful in tests). */
export function resetOrgCardContextForTest(): void {
  activeContext = null;
  notify();
}

/** Read the currently active Organization card screen's context snapshot. */
export function useActiveOrgCardContext(): ActiveOrgCardContext | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
