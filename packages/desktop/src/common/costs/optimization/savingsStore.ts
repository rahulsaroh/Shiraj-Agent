/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import {
  DEFAULT_TOKEN_OPTIMIZATION_SETTINGS,
  normalizeTokenOptimizationSettings,
  type OptimizationScope,
  type OptimizationStrategy,
  type StrategySavingsBreakdown,
  type TokenOptimizationEvent,
  type TokenOptimizationSettings,
  type TokenSavingsSummary,
} from './types';

const SETTINGS_STORAGE_KEY = 'aionui:token-optimization:settings:v2';
const EVENTS_STORAGE_KEY = 'aionui:token-optimization:events';
const MAX_STORED_EVENTS = 500;

const ALL_STRATEGIES: readonly OptimizationStrategy[] = [
  'smart_limit',
  'rtk_filter',
  'duplicate_result',
  'microcompact',
  'context_dedup',
  'auto_compact',
] as const;

type Listener = () => void;
const listeners = new Set<Listener>();

let initialized = false;
let currentSettings: TokenOptimizationSettings = { ...DEFAULT_TOKEN_OPTIMIZATION_SETTINGS };
let storedEvents: TokenOptimizationEvent[] = [];

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function initStore(): void {
  if (initialized) return;
  initialized = true;
  try {
    if (typeof localStorage === 'undefined') return;
    const rawSettings = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (rawSettings) {
      currentSettings = normalizeTokenOptimizationSettings(
        JSON.parse(rawSettings) as Partial<TokenOptimizationSettings>
      );
    }
    const rawEvents = localStorage.getItem(EVENTS_STORAGE_KEY);
    if (rawEvents) {
      const parsed = JSON.parse(rawEvents) as TokenOptimizationEvent[];
      if (Array.isArray(parsed)) {
        storedEvents = parsed.slice(-MAX_STORED_EVENTS);
      }
    }
  } catch (err) {
    console.warn('[TokenOptimizationStore] Failed to initialize from localStorage:', err);
  }
}

function persistSettings(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(currentSettings));
    }
  } catch (err) {
    console.warn('[TokenOptimizationStore] Failed to persist settings:', err);
  }
}

function persistEvents(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(EVENTS_STORAGE_KEY, JSON.stringify(storedEvents));
    }
  } catch (err) {
    console.warn('[TokenOptimizationStore] Failed to persist events:', err);
  }
}

export function getTokenOptimizationSettings(): TokenOptimizationSettings {
  initStore();
  return { ...currentSettings };
}

export function setTokenOptimizationSettings(patch: Partial<TokenOptimizationSettings>): TokenOptimizationSettings {
  initStore();
  currentSettings = normalizeTokenOptimizationSettings({ ...currentSettings, ...patch });
  persistSettings();
  notify();
  return { ...currentSettings };
}

export function resetTokenOptimizationSettings(): TokenOptimizationSettings {
  initStore();
  currentSettings = { ...DEFAULT_TOKEN_OPTIMIZATION_SETTINGS };
  persistSettings();
  notify();
  return { ...currentSettings };
}

export function recordOptimizationEvent(
  event: Omit<TokenOptimizationEvent, 'id' | 'timestamp' | 'estimated'> & {
    id?: string;
    timestamp?: number;
  }
): TokenOptimizationEvent {
  initStore();
  const id = event.id ?? `opt_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  // Deduplicate if main process and renderer report the same event id.
  const existing = storedEvents.find((item) => item.id === id);
  if (existing) return existing;

  const entry: TokenOptimizationEvent = {
    id,
    timestamp: event.timestamp ?? Date.now(),
    scope: event.scope,
    strategy: event.strategy,
    ...(event.conversationId ? { conversationId: event.conversationId } : {}),
    ...(event.runId ? { runId: event.runId } : {}),
    ...(event.toolName ? { toolName: event.toolName } : {}),
    originalChars: Math.max(0, Math.floor(event.originalChars)),
    optimizedChars: Math.max(0, Math.floor(event.optimizedChars)),
    estimatedTokensSaved: Math.max(0, Math.floor(event.estimatedTokensSaved)),
    estimated: true,
    ...(event.detail ? { detail: event.detail } : {}),
    ...(event.protectedResult ? { protectedResult: true } : {}),
  };

  storedEvents = [...storedEvents.slice(-(MAX_STORED_EVENTS - 1)), entry];
  persistEvents();
  notify();
  return entry;
}

export function getOptimizationEvents(filter?: {
  scope?: OptimizationScope;
  conversationId?: string;
  strategy?: OptimizationStrategy;
}): TokenOptimizationEvent[] {
  initStore();
  if (!filter) return [...storedEvents];
  return storedEvents.filter((evt) => {
    if (filter.scope && evt.scope !== filter.scope) return false;
    if (filter.conversationId && evt.conversationId !== filter.conversationId) return false;
    if (filter.strategy && evt.strategy !== filter.strategy) return false;
    return true;
  });
}

export function getEstimatedTokensSavedForConversation(conversationId: string): number {
  initStore();
  if (!conversationId) return 0;
  let total = 0;
  for (const evt of storedEvents) {
    if (evt.conversationId === conversationId) {
      total += evt.estimatedTokensSaved;
    }
  }
  return total;
}

export function getTokenSavingsSummary(): TokenSavingsSummary {
  initStore();
  const byStrategy = {} as Record<OptimizationStrategy, StrategySavingsBreakdown>;
  for (const strategy of ALL_STRATEGIES) {
    byStrategy[strategy] = {
      strategy,
      events: 0,
      estimatedTokensSaved: 0,
      originalChars: 0,
      optimizedChars: 0,
    };
  }

  let estimatedTokensSaved = 0;
  let workplaceEstimatedTokensSaved = 0;
  let organizationEstimatedTokensSaved = 0;
  let workplaceEvents = 0;
  let organizationEvents = 0;

  for (const evt of storedEvents) {
    estimatedTokensSaved += evt.estimatedTokensSaved;
    if (evt.scope === 'workplace') {
      workplaceEstimatedTokensSaved += evt.estimatedTokensSaved;
      workplaceEvents += 1;
    } else {
      organizationEstimatedTokensSaved += evt.estimatedTokensSaved;
      organizationEvents += 1;
    }
    const bucket = byStrategy[evt.strategy];
    if (bucket) {
      bucket.events += 1;
      bucket.estimatedTokensSaved += evt.estimatedTokensSaved;
      // Legacy auto_compact events stored context_tokens in originalChars (tokens, not chars).
      // Ignore char counters for auto_compact so the dashboard renders "—" instead of bogus totals.
      if (evt.strategy !== 'auto_compact') {
        bucket.originalChars += evt.originalChars;
        bucket.optimizedChars += evt.optimizedChars;
      }
    }
  }

  return {
    totalEvents: storedEvents.length,
    estimatedTokensSaved,
    workplaceEstimatedTokensSaved,
    organizationEstimatedTokensSaved,
    workplaceEvents,
    organizationEvents,
    byStrategy,
    recentEvents: storedEvents.slice(-50).toReversed(),
  };
}

export function clearTokenSavingsHistory(): void {
  initStore();
  storedEvents = [];
  persistEvents();
  notify();
}

/** Test-only helper to reset module state cleanly between unit tests. */
export function _resetTokenOptimizationStoreForTests(): void {
  initialized = false;
  currentSettings = { ...DEFAULT_TOKEN_OPTIMIZATION_SETTINGS };
  storedEvents = [];
  listeners.clear();
}

export function subscribeTokenOptimization(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Reactive hook exposing centralized token optimization settings and estimated savings summary. */
export function useTokenOptimization(): {
  settings: TokenOptimizationSettings;
  summary: TokenSavingsSummary;
  updateSettings: (patch: Partial<TokenOptimizationSettings>) => TokenOptimizationSettings;
  resetSettings: () => TokenOptimizationSettings;
  clearHistory: () => void;
  getConversationSavings: (conversationId: string) => number;
} {
  const [, setTick] = useState(0);

  useEffect(() => {
    initStore();
    return subscribeTokenOptimization(() => setTick((t) => t + 1));
  }, []);

  return {
    settings: getTokenOptimizationSettings(),
    summary: getTokenSavingsSummary(),
    updateSettings: setTokenOptimizationSettings,
    resetSettings: resetTokenOptimizationSettings,
    clearHistory: clearTokenSavingsHistory,
    getConversationSavings: getEstimatedTokensSavedForConversation,
  };
}
