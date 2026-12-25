/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TokenUsageData } from '../config/storage';
import { isContextOnlyUsage } from '../chat/tokenUsage';
import type { PriceEntry, PriceTable } from './types';

export const PRICE_TABLE_STORAGE_KEY = 'aionui:price-table';

export const DEFAULT_PRICE_TABLE: PriceTable = {
  // OpenAI (GPT-6 family, December 2026)
  'gpt-6.3-astra': { inputPricePerM: 8.0, outputPricePerM: 40.0, cacheReadPricePerM: 0.4, cacheWritePricePerM: 10.0 },
  'gpt-6.2-astra': { inputPricePerM: 8.0, outputPricePerM: 40.0, cacheReadPricePerM: 0.4, cacheWritePricePerM: 10.0 },
  'gpt-6.2-sol': { inputPricePerM: 2.0, outputPricePerM: 10.0, cacheReadPricePerM: 0.1 },
  'gpt-6.1-sol': { inputPricePerM: 2.0, outputPricePerM: 10.0, cacheReadPricePerM: 0.1 },
  'gpt-6-sol': { inputPricePerM: 2.0, outputPricePerM: 10.0, cacheReadPricePerM: 0.1 },
  'gpt-6.1-terra': { inputPricePerM: 1.0, outputPricePerM: 5.0, cacheReadPricePerM: 0.05 },
  'gpt-6-luna': { inputPricePerM: 0.1, outputPricePerM: 0.5, cacheReadPricePerM: 0.01 },
  // OpenAI (legacy GPT-5 / GPT-4 / o-series)
  'gpt-5.4': { inputPricePerM: 2.5, outputPricePerM: 15.0, cacheReadPricePerM: 0.25 },
  'gpt-5.3': { inputPricePerM: 1.75, outputPricePerM: 14.0, cacheReadPricePerM: 0.175 },
  'gpt-5.2': { inputPricePerM: 1.75, outputPricePerM: 14.0, cacheReadPricePerM: 0.175 },
  'gpt-5.1': { inputPricePerM: 1.25, outputPricePerM: 10.0, cacheReadPricePerM: 0.125 },
  'gpt-5': { inputPricePerM: 1.25, outputPricePerM: 10.0, cacheReadPricePerM: 0.125 },
  'gpt-5-mini': { inputPricePerM: 0.25, outputPricePerM: 2.0, cacheReadPricePerM: 0.025 },
  'gpt-5-nano': { inputPricePerM: 0.05, outputPricePerM: 0.4, cacheReadPricePerM: 0.005 },
  'gpt-4.1': { inputPricePerM: 2.0, outputPricePerM: 8.0, cacheReadPricePerM: 0.5 },
  'gpt-4.1-mini': { inputPricePerM: 0.4, outputPricePerM: 1.6, cacheReadPricePerM: 0.1 },
  'gpt-4.1-nano': { inputPricePerM: 0.1, outputPricePerM: 0.4, cacheReadPricePerM: 0.025 },
  'gpt-4o': { inputPricePerM: 2.5, outputPricePerM: 10.0, cacheReadPricePerM: 1.25 },
  'gpt-4o-mini': { inputPricePerM: 0.15, outputPricePerM: 0.6, cacheReadPricePerM: 0.075 },
  'gpt-4-turbo': { inputPricePerM: 10.0, outputPricePerM: 30.0 },
  o3: { inputPricePerM: 2.0, outputPricePerM: 8.0, cacheReadPricePerM: 0.5 },
  'o3-mini': { inputPricePerM: 1.1, outputPricePerM: 4.4, cacheReadPricePerM: 0.55 },
  'o4-mini': { inputPricePerM: 1.1, outputPricePerM: 4.4, cacheReadPricePerM: 0.275 },
  o1: { inputPricePerM: 15.0, outputPricePerM: 60.0, cacheReadPricePerM: 7.5 },
  // Anthropic Claude (Claude 5 family, December 2026)
  'claude-fable-5-2': {
    inputPricePerM: 8.0,
    outputPricePerM: 40.0,
    cacheReadPricePerM: 0.2,
    cacheWritePricePerM: 10.0,
  },
  'claude-mythos-5-2': {
    inputPricePerM: 8.0,
    outputPricePerM: 40.0,
    cacheReadPricePerM: 0.2,
    cacheWritePricePerM: 10.0,
  },
  'claude-opus-5-6': {
    inputPricePerM: 4.0,
    outputPricePerM: 20.0,
    cacheReadPricePerM: 0.2,
    cacheWritePricePerM: 5.0,
  },
  'claude-opus-5-5': {
    inputPricePerM: 4.0,
    outputPricePerM: 20.0,
    cacheReadPricePerM: 0.2,
    cacheWritePricePerM: 5.0,
  },
  'claude-sonnet-5-6': {
    inputPricePerM: 2.0,
    outputPricePerM: 10.0,
    cacheReadPricePerM: 0.1,
    cacheWritePricePerM: 2.5,
  },
  'claude-sonnet-5-5': {
    inputPricePerM: 2.0,
    outputPricePerM: 10.0,
    cacheReadPricePerM: 0.1,
    cacheWritePricePerM: 2.5,
  },
  'claude-haiku-5-5': {
    inputPricePerM: 0.1,
    outputPricePerM: 0.5,
    cacheReadPricePerM: 0.01,
    cacheWritePricePerM: 0.125,
  },
  // Anthropic Claude (Claude 4 / 3.x)
  'claude-opus-4-6': {
    inputPricePerM: 5.0,
    outputPricePerM: 25.0,
    cacheReadPricePerM: 0.5,
    cacheWritePricePerM: 6.25,
  },
  'claude-sonnet-4-6': {
    inputPricePerM: 3.0,
    outputPricePerM: 15.0,
    cacheReadPricePerM: 0.3,
    cacheWritePricePerM: 3.75,
  },
  'claude-opus-4-5': {
    inputPricePerM: 5.0,
    outputPricePerM: 25.0,
    cacheReadPricePerM: 0.5,
    cacheWritePricePerM: 6.25,
  },
  'claude-sonnet-4-5': {
    inputPricePerM: 3.0,
    outputPricePerM: 15.0,
    cacheReadPricePerM: 0.3,
    cacheWritePricePerM: 3.75,
  },
  'claude-haiku-4-5': {
    inputPricePerM: 1.0,
    outputPricePerM: 5.0,
    cacheReadPricePerM: 0.1,
    cacheWritePricePerM: 1.25,
  },
  'claude-opus-4': {
    inputPricePerM: 15.0,
    outputPricePerM: 75.0,
    cacheReadPricePerM: 1.5,
    cacheWritePricePerM: 18.75,
  },
  'claude-sonnet-4': {
    inputPricePerM: 3.0,
    outputPricePerM: 15.0,
    cacheReadPricePerM: 0.3,
    cacheWritePricePerM: 3.75,
  },
  'claude-haiku-4': {
    inputPricePerM: 0.8,
    outputPricePerM: 4.0,
    cacheReadPricePerM: 0.08,
    cacheWritePricePerM: 1.0,
  },
  'claude-3-7-sonnet': {
    inputPricePerM: 3.0,
    outputPricePerM: 15.0,
    cacheReadPricePerM: 0.3,
    cacheWritePricePerM: 3.75,
  },
  'claude-3-5-sonnet': {
    inputPricePerM: 3.0,
    outputPricePerM: 15.0,
    cacheReadPricePerM: 0.3,
    cacheWritePricePerM: 3.75,
  },
  'claude-3-5-haiku': {
    inputPricePerM: 0.8,
    outputPricePerM: 4.0,
    cacheReadPricePerM: 0.08,
    cacheWritePricePerM: 1.0,
  },
  'claude-3-opus': { inputPricePerM: 15.0, outputPricePerM: 75.0, cacheReadPricePerM: 1.5, cacheWritePricePerM: 18.75 },
  // Google Gemini
  'gemini-3.8-flash': { inputPricePerM: 1.5, outputPricePerM: 7.5, cacheReadPricePerM: 0.075, thoughtPricePerM: 7.5 },
  'gemini-nano-banana-3': { inputPricePerM: 0.5, outputPricePerM: 30.0 },
  'gemini-3-pro': { inputPricePerM: 2.0, outputPricePerM: 12.0, cacheReadPricePerM: 0.2, thoughtPricePerM: 12.0 },
  'gemini-3-flash': { inputPricePerM: 0.5, outputPricePerM: 3.0, cacheReadPricePerM: 0.05, thoughtPricePerM: 3.0 },
  // Standard paid Gemini API / global Google Cloud rates (December 2026).
  // https://ai.google.dev/gemini-api/docs/pricing
  // https://cloud.google.com/model-garden/pricing
  'gemini-hydrogen': { inputPricePerM: 1.5, outputPricePerM: 7.5, cacheReadPricePerM: 0.075, thoughtPricePerM: 7.5 },
  'gemini-helium': { inputPricePerM: 1.5, outputPricePerM: 7.5, cacheReadPricePerM: 0.075, thoughtPricePerM: 7.5 },
  'gemini-neon': { inputPricePerM: 3.0, outputPricePerM: 15.0, cacheReadPricePerM: 0.15, thoughtPricePerM: 15.0 },
  'gemini-carbon': { inputPricePerM: 4.0, outputPricePerM: 20.0, cacheReadPricePerM: 0.2, thoughtPricePerM: 20.0 },
  'gemini-argon': { inputPricePerM: 4.0, outputPricePerM: 20.0, cacheReadPricePerM: 0.2, thoughtPricePerM: 20.0 },
  'gemini-titanium': { inputPricePerM: 6.0, outputPricePerM: 30.0, cacheReadPricePerM: 0.3, thoughtPricePerM: 30.0 },
  'gemini-2.5-pro': { inputPricePerM: 1.25, outputPricePerM: 10.0, cacheReadPricePerM: 0.125, thoughtPricePerM: 10.0 },
  'gemini-2.5-flash': { inputPricePerM: 0.3, outputPricePerM: 2.5, cacheReadPricePerM: 0.03, thoughtPricePerM: 2.5 },
  'gemini-2.5-flash-lite': { inputPricePerM: 0.1, outputPricePerM: 0.4, cacheReadPricePerM: 0.01 },
  'gemini-2.0-flash': { inputPricePerM: 0.1, outputPricePerM: 0.4, cacheReadPricePerM: 0.025 },
  'gemini-1.5-pro': { inputPricePerM: 1.25, outputPricePerM: 5.0, cacheReadPricePerM: 0.3125 },
  'gemini-1.5-flash': { inputPricePerM: 0.075, outputPricePerM: 0.3, cacheReadPricePerM: 0.01875 },
  // DeepSeek
  'deepseek-v4.1-flash': { inputPricePerM: 0.15, outputPricePerM: 0.6, cacheReadPricePerM: 0.002 },
  'deepseek-v4-pro': { inputPricePerM: 1.32, outputPricePerM: 3.96 },
  'deepseek-chat': { inputPricePerM: 0.27, outputPricePerM: 1.1, cacheReadPricePerM: 0.07 },
  'deepseek-v3': { inputPricePerM: 0.27, outputPricePerM: 1.1, cacheReadPricePerM: 0.07 },
  'deepseek-reasoner': { inputPricePerM: 0.55, outputPricePerM: 2.19, cacheReadPricePerM: 0.14 },
  'deepseek-r1': { inputPricePerM: 0.55, outputPricePerM: 2.19, cacheReadPricePerM: 0.14 },
  // Qwen
  'qwen4-max': { inputPricePerM: 1.5, outputPricePerM: 4.5, cacheReadPricePerM: 0.075 },
  'qwen4-35b-a3b': { inputPricePerM: 0.06, outputPricePerM: 0.36 },
  'qwen3.8-flash': { inputPricePerM: 0.16, outputPricePerM: 0.47 },
  'qwen3-coder': { inputPricePerM: 0.3, outputPricePerM: 1.2, cacheReadPricePerM: 0.03 },
  'qwen3-max': { inputPricePerM: 1.2, outputPricePerM: 6.0, cacheReadPricePerM: 0.12 },
  'qwen-plus': { inputPricePerM: 0.4, outputPricePerM: 1.2, cacheReadPricePerM: 0.04 },
  'qwen-turbo': { inputPricePerM: 0.05, outputPricePerM: 0.2, cacheReadPricePerM: 0.005 },
  'qwen-max': { inputPricePerM: 1.6, outputPricePerM: 6.4, cacheReadPricePerM: 0.16 },
  'qwen-2.5': { inputPricePerM: 0.3, outputPricePerM: 0.9, cacheReadPricePerM: 0.03 },
  // Moonshot / Kimi
  'kimi-k3.1-pro': { inputPricePerM: 2.0, outputPricePerM: 10.0, cacheReadPricePerM: 0.2 },
  'kimi-k2': { inputPricePerM: 0.6, outputPricePerM: 2.5, cacheReadPricePerM: 0.15 },
  'moonshot-v1': { inputPricePerM: 0.5, outputPricePerM: 2.0, cacheReadPricePerM: 0.1 },
  // Zhipu / GLM
  'glm-5.3': { inputPricePerM: 1.4, outputPricePerM: 4.4, cacheReadPricePerM: 0.26 },
  'glm-5.3-flashx': { inputPricePerM: 0.37, outputPricePerM: 1.25, cacheReadPricePerM: 0.075 },
  'glm-5.3-flash': { inputPricePerM: 0.15, outputPricePerM: 0.5 },
  'glm-5.2': { inputPricePerM: 1.4, outputPricePerM: 4.4, cacheReadPricePerM: 0.26 },
  'glm-4.7': { inputPricePerM: 0.6, outputPricePerM: 2.2, cacheReadPricePerM: 0.11 },
  'glm-4.6': { inputPricePerM: 0.6, outputPricePerM: 2.2, cacheReadPricePerM: 0.11 },
  'glm-4.5': { inputPricePerM: 0.6, outputPricePerM: 2.2, cacheReadPricePerM: 0.11 },
  'glm-4': { inputPricePerM: 0.5, outputPricePerM: 2.0, cacheReadPricePerM: 0.1 },
  // xAI Grok
  'grok-4.7': { inputPricePerM: 2.0, outputPricePerM: 6.0 },
  'grok-4.6': { inputPricePerM: 2.0, outputPricePerM: 6.0 },
  'grok-4.3': { inputPricePerM: 1.25, outputPricePerM: 2.5 },
  'grok-4.1-fast': { inputPricePerM: 0.2, outputPricePerM: 0.5 },
  'grok-4': { inputPricePerM: 3.0, outputPricePerM: 15.0, cacheReadPricePerM: 0.75 },
  'grok-3': { inputPricePerM: 3.0, outputPricePerM: 15.0, cacheReadPricePerM: 0.75 },
  'grok-3-mini': { inputPricePerM: 0.3, outputPricePerM: 0.5, cacheReadPricePerM: 0.075 },
  // MiniMax
  'minimax-m3.1-flash': { inputPricePerM: 0.15, outputPricePerM: 0.6, cacheReadPricePerM: 0.015 },
  'minimax-m3': { inputPricePerM: 0.3, outputPricePerM: 1.2 },
  'minimax-m2': { inputPricePerM: 0.3, outputPricePerM: 1.2, cacheReadPricePerM: 0.03 },
  'minimax-m1': { inputPricePerM: 0.4, outputPricePerM: 2.2, cacheReadPricePerM: 0.04 },
  // Meta Llama
  'llama-4': { inputPricePerM: 0.2, outputPricePerM: 0.8 },
  'llama-3.3': { inputPricePerM: 0.12, outputPricePerM: 0.3 },
  'llama-3.1': { inputPricePerM: 0.1, outputPricePerM: 0.25 },
  // Mistral
  'mistral-large-4': { inputPricePerM: 1.5, outputPricePerM: 4.5 },
  'mistral-large-3': { inputPricePerM: 0.5, outputPricePerM: 1.5 },
  'mistral-small-4': { inputPricePerM: 0.15, outputPricePerM: 0.6 },
  'mistral-5-flash': { inputPricePerM: 0.15, outputPricePerM: 0.6 },
  'mistral-large': { inputPricePerM: 2.0, outputPricePerM: 6.0 },
  'mistral-small': { inputPricePerM: 0.1, outputPricePerM: 0.3 },
  codestral: { inputPricePerM: 0.3, outputPricePerM: 0.9 },
  default: { inputPricePerM: 1.0, outputPricePerM: 3.0, cacheReadPricePerM: 0.1 },
};

const FREE_PRICE_ENTRY: PriceEntry = {
  inputPricePerM: 0,
  outputPricePerM: 0,
  cacheReadPricePerM: 0,
  cacheWritePricePerM: 0,
  thoughtPricePerM: 0,
};

const KNOWN_MODEL_SUFFIX_TAGS = new Set(['free', 'thinking', 'exacto', 'nitro', 'floor', 'beta', 'extended', 'online']);

/**
 * Strip gateway account prefixes (e.g. "Kilo Code Account (email):kilo-auto/free"
 * or "OmniRoute:claude-sonnet-4") while preserving router tag suffixes like ":free".
 */
function stripGatewayAccountPrefix(model: string): string {
  const trimmed = model.trim();
  const doubleColonIdx = trimmed.indexOf('::');
  if (doubleColonIdx > 0) {
    const afterDouble = trimmed.slice(doubleColonIdx + 2).trim();
    if (afterDouble) {
      return afterDouble;
    }
  }
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx <= 0) return trimmed;
  const suffix = trimmed.slice(colonIdx + 1).trim();
  if (!suffix || KNOWN_MODEL_SUFFIX_TAGS.has(suffix.toLowerCase())) {
    return trimmed;
  }
  return suffix;
}

/** Detect explicitly free-tier model IDs (e.g. "kilo-auto/free", "kilo/auto-free", "*:free"). */
export function isFreeTierModel(model: string): boolean {
  const stripped = stripGatewayAccountPrefix(model).toLowerCase();
  return /(?:[:/-])free$/.test(stripped) || stripped === 'free';
}

type PriceTableListener = () => void;

let cachedPriceTable: PriceTable | null = null;
const priceTableListeners = new Set<PriceTableListener>();
let storageListenerAttached = false;

function notifyPriceTableListeners(): void {
  for (const listener of priceTableListeners) {
    listener();
  }
}

function handlePriceTableStorageEvent(event: StorageEvent): void {
  if (event.key === null || event.key === PRICE_TABLE_STORAGE_KEY) {
    cachedPriceTable = null;
    notifyPriceTableListeners();
  }
}

/** Subscribe to model price table updates (save, reset, or cross-window localStorage edits). */
export function subscribePriceTable(listener: PriceTableListener): () => void {
  priceTableListeners.add(listener);
  if (!storageListenerAttached && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', handlePriceTableStorageEvent);
    storageListenerAttached = true;
  }
  return () => {
    priceTableListeners.delete(listener);
    if (
      priceTableListeners.size === 0 &&
      storageListenerAttached &&
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function'
    ) {
      window.removeEventListener('storage', handlePriceTableStorageEvent);
      storageListenerAttached = false;
    }
  };
}

export function loadPriceTable(): PriceTable {
  if (cachedPriceTable) {
    return cachedPriceTable;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem(PRICE_TABLE_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as PriceTable;
        cachedPriceTable = { ...DEFAULT_PRICE_TABLE, ...parsed };
        return cachedPriceTable;
      }
    }
  } catch (err) {
    console.warn('[PriceTable] Failed to load custom price table from storage:', err);
  }
  cachedPriceTable = { ...DEFAULT_PRICE_TABLE };
  return cachedPriceTable;
}

export function savePriceTable(table: PriceTable): void {
  cachedPriceTable = { ...table };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PRICE_TABLE_STORAGE_KEY, JSON.stringify(cachedPriceTable));
    }
  } catch (err) {
    console.warn('[PriceTable] Failed to save price table to storage:', err);
  }
  notifyPriceTableListeners();
}

export function resetPriceTableToDefault(): PriceTable {
  cachedPriceTable = { ...DEFAULT_PRICE_TABLE };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(PRICE_TABLE_STORAGE_KEY);
    }
  } catch (err) {
    console.warn('[PriceTable] Failed to clear custom price table from storage:', err);
  }
  notifyPriceTableListeners();
  return cachedPriceTable;
}

function readRawStoredPriceTable(): PriceTable | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const stored = localStorage.getItem(PRICE_TABLE_STORAGE_KEY);
    if (!stored) return null;
    const parsed: unknown = JSON.parse(stored);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as PriceTable) : null;
  } catch {
    return null;
  }
}

function priceEntriesEqual(a: PriceEntry, b: PriceEntry): boolean {
  return (
    a.inputPricePerM === b.inputPricePerM &&
    a.outputPricePerM === b.outputPricePerM &&
    a.cacheReadPricePerM === b.cacheReadPricePerM &&
    a.cacheWritePricePerM === b.cacheWritePricePerM &&
    a.thoughtPricePerM === b.thoughtPricePerM
  );
}

function normalizePriceEntry(entry: PriceEntry): PriceEntry {
  const nonNegative = (value: number): number => (Number.isFinite(value) && value >= 0 ? value : 0);
  const optionalNonNegative = (value: number | undefined): number | undefined =>
    value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined;

  const cacheReadPricePerM = optionalNonNegative(entry.cacheReadPricePerM);
  const cacheWritePricePerM = optionalNonNegative(entry.cacheWritePricePerM);
  const thoughtPricePerM = optionalNonNegative(entry.thoughtPricePerM);

  return {
    inputPricePerM: nonNegative(entry.inputPricePerM),
    outputPricePerM: nonNegative(entry.outputPricePerM),
    ...(cacheReadPricePerM !== undefined ? { cacheReadPricePerM } : {}),
    ...(cacheWritePricePerM !== undefined ? { cacheWritePricePerM } : {}),
    ...(thoughtPricePerM !== undefined ? { thoughtPricePerM } : {}),
  };
}

/**
 * Returns the explicit user-defined price override for `model`, or `null` if
 * the model is using the built-in default table (or has no override).
 */
export function getCustomPriceEntry(model: string): PriceEntry | null {
  const key = model.trim();
  if (!key) return null;
  const stored = readRawStoredPriceTable();
  if (!stored || !Object.prototype.hasOwnProperty.call(stored, key)) return null;
  const entry = stored[key];
  if (!entry) return null;
  const defaultEntry = Object.prototype.hasOwnProperty.call(DEFAULT_PRICE_TABLE, key)
    ? DEFAULT_PRICE_TABLE[key]
    : undefined;
  if (defaultEntry && priceEntriesEqual(entry, defaultEntry)) return null;
  return entry;
}

/** Returns whether `model` currently has a user-defined price override. */
export function hasCustomPriceOverride(model: string): boolean {
  return getCustomPriceEntry(model) !== null;
}

/**
 * Add or update pricing for a single model in the shared price table.
 * Persists to `PRICE_TABLE_STORAGE_KEY` and notifies all subscribers immediately.
 */
export function setModelPrice(model: string, entry: PriceEntry): PriceTable {
  const key = model.trim();
  if (!key) return loadPriceTable();
  const next: PriceTable = {
    ...loadPriceTable(),
    [key]: normalizePriceEntry(entry),
  };
  savePriceTable(next);
  return cachedPriceTable ?? next;
}

/**
 * Remove a custom price override for a single model.
 * Restores the built-in default rate when the model exists in `DEFAULT_PRICE_TABLE`,
 * or deletes custom-only model keys.
 */
export function removeModelPrice(model: string): PriceTable {
  const key = model.trim();
  if (!key) return loadPriceTable();
  const next: PriceTable = { ...loadPriceTable() };
  if (Object.prototype.hasOwnProperty.call(DEFAULT_PRICE_TABLE, key)) {
    next[key] = DEFAULT_PRICE_TABLE[key];
  } else {
    delete next[key];
  }
  savePriceTable(next);
  return cachedPriceTable ?? next;
}

function normalizeModelKey(model: string): string {
  return model.toLowerCase().trim().replace(/\s+/g, '-').replace(/[()_]/g, '-').replace(/-+/g, '-');
}

function normalizeDotToDash(model: string): string {
  return normalizeModelKey(model).replace(/\./g, '-');
}

function findDirectPriceEntryWithKey(
  priceTable: PriceTable,
  candidateKey: string
): { key: string; entry: PriceEntry } | null {
  if (!candidateKey || candidateKey === 'default') return null;
  if (priceTable[candidateKey]) return { key: candidateKey, entry: priceTable[candidateKey] };
  const normalizedTarget = normalizeModelKey(candidateKey);
  if (!normalizedTarget || normalizedTarget === 'default') return null;
  for (const [key, entry] of Object.entries(priceTable)) {
    if (key.toLowerCase() === 'default') continue;
    if (key.toLowerCase() === candidateKey || normalizeModelKey(key) === normalizedTarget) {
      return { key, entry };
    }
  }
  return null;
}

function findDirectPriceEntry(priceTable: PriceTable, candidateKey: string): PriceEntry | null {
  return findDirectPriceEntryWithKey(priceTable, candidateKey)?.entry ?? null;
}

function hasExplicitNonZeroOverride(model: string, priceTable: PriceTable): boolean {
  const rawLower = model.toLowerCase().trim();
  if (!rawLower || rawLower === 'default') return false;
  const stripped = stripGatewayAccountPrefix(model);
  const lowerModel = stripped.toLowerCase().trim();
  if (!lowerModel || lowerModel === 'default') return false;
  const slashIdx = lowerModel.lastIndexOf('/');
  const bareModel = slashIdx >= 0 ? lowerModel.slice(slashIdx + 1) : lowerModel;
  const candidates = [
    rawLower,
    lowerModel,
    normalizeModelKey(stripped),
    normalizeDotToDash(stripped),
    bareModel,
    normalizeModelKey(bareModel),
    normalizeDotToDash(bareModel),
  ];
  for (const candidate of candidates) {
    const match = findDirectPriceEntryWithKey(priceTable, candidate);
    if (!match) continue;
    const { entry } = match;
    const hasNonZeroRate = entry.inputPricePerM > 0 || entry.outputPricePerM > 0;
    if (!hasNonZeroRate) return false;
    if (isFreeTierModel(stripped)) return true;
    const defaultMatch = findDirectPriceEntry(DEFAULT_PRICE_TABLE, candidate);
    if (!defaultMatch) return true;
    return (
      defaultMatch.inputPricePerM !== entry.inputPricePerM || defaultMatch.outputPricePerM !== entry.outputPricePerM
    );
  }
  return false;
}

function matchPriceEntry(model: string, priceTable: PriceTable): PriceEntry | null {
  const rawLower = model.toLowerCase().trim();
  if (!rawLower || rawLower === 'default') {
    return null;
  }
  const stripped = stripGatewayAccountPrefix(model);
  const lowerModel = stripped.toLowerCase().trim();
  if (!lowerModel || lowerModel === 'default') {
    return null;
  }
  const normalized = normalizeModelKey(stripped);
  const dotNormalized = normalizeDotToDash(stripped);

  // Exact match (respecting user overrides even on free-tier models)
  for (const key of [rawLower, lowerModel, normalized, dotNormalized]) {
    const exact = findDirectPriceEntry(priceTable, key);
    if (exact) {
      return exact;
    }
  }

  // Provider-prefixed IDs (e.g. "anthropic/claude-sonnet-4.5", "openai/gpt-5")
  const slashIdx = lowerModel.lastIndexOf('/');
  const bareModel = slashIdx >= 0 ? lowerModel.slice(slashIdx + 1) : lowerModel;
  const bareNormalized = normalizeModelKey(bareModel);
  const bareDotNormalized = normalizeDotToDash(bareModel);
  for (const key of [bareModel, bareNormalized, bareDotNormalized]) {
    const exact = findDirectPriceEntry(priceTable, key);
    if (exact) {
      return exact;
    }
  }

  // Free-tier models (e.g. "kilo-auto/free", "kilo/auto-free", "deepseek/deepseek-r1:free")
  if (isFreeTierModel(stripped)) {
    return FREE_PRICE_ENTRY;
  }

  // Prefer the longest matching key so e.g. "gpt-4o-mini" matches before "gpt-4o"
  // and "gemini-2.5-flash-lite" matches before "gemini-2.5-flash".
  const candidates = Object.entries(priceTable)
    .filter(([key]) => key.toLowerCase() !== 'default')
    .toSorted(([a], [b]) => b.length - a.length);

  for (const [key, entry] of candidates) {
    const keyLower = key.toLowerCase().trim();
    if (!keyLower) continue;
    const normalizedKey = normalizeModelKey(key);
    const dotKey = normalizeDotToDash(key);
    if (keyLower.length <= 2) {
      const boundary = new RegExp(`(?:^|[^a-z0-9])${keyLower}(?:$|[^a-z0-9])`);
      if (boundary.test(lowerModel) || boundary.test(normalized)) {
        return entry;
      }
      continue;
    }
    if (lowerModel.includes(keyLower) || normalized.includes(normalizedKey) || dotNormalized.includes(dotKey)) {
      return entry;
    }
  }

  // Google API IDs, Antigravity CLI aliases, and gateway IDs may omit "gemini",
  // include generation numbers (e.g. "gemini-4-neon-high", "gemini-4.0-neon-high"),
  // or include orchestrator/vendor prefixes (e.g. "gemini-pro-orchestrator-neon").
  const geminiFamily = normalized.match(
    /(?:^|\/)(?:(?:model|antigravity|google|vertex)-)*(?:(?:gemini-)?(?:(?:[\d.]+|pro-orchestrator|orchestrator)-)?)?(hydrogen|helium|neon|carbon|argon|titanium)(?:-|$)/
  );
  if (geminiFamily) {
    const entry = findDirectPriceEntry(priceTable, `gemini-${geminiFamily[1]}`);
    if (entry) return entry;
  }

  // Handle reversed OpenAI GPT-6 display labels like "Astra 6.3" / "astra-6.3".
  const reversedGpt6 = dotNormalized.match(/(?:^|\/|-)(astra|sol|terra|luna)-(\d+(?:-\d+)?)(?:-|$)/);
  if (reversedGpt6) {
    const version = reversedGpt6[2].replace(/-/g, '.');
    const entry =
      findDirectPriceEntry(priceTable, `gpt-${version}-${reversedGpt6[1]}`) ??
      findDirectPriceEntry(priceTable, `gpt-${reversedGpt6[2]}-${reversedGpt6[1]}`);
    if (entry) return entry;
  }

  return null;
}

/**
 * Selects the first non-empty model identifier from `candidates` that matches
 * an explicit, family, or free-tier entry in the price table. Falls back to
 * the first non-empty candidate (or `'default'`) when none match.
 */
export function resolvePricingModel(candidates: ReadonlyArray<string | null | undefined>, table?: PriceTable): string {
  const priceTable = table ?? loadPriceTable();
  const nonEmpty = candidates
    .map((candidate) => candidate?.trim() ?? '')
    .filter((candidate): candidate is string => candidate.length > 0);

  for (const candidate of nonEmpty) {
    if (matchPriceEntry(candidate, priceTable) !== null) {
      return candidate;
    }
  }

  return nonEmpty[0] || 'default';
}

export function resolvePriceEntry(model: string, table?: PriceTable): PriceEntry {
  const priceTable = table ?? loadPriceTable();
  return matchPriceEntry(model, priceTable) ?? priceTable.default ?? DEFAULT_PRICE_TABLE.default;
}

export type TokenCostBreakdown = {
  cachedReadTokens?: number | null;
  cachedWriteTokens?: number | null;
  thoughtTokens?: number | null;
};

/**
 * Calculates estimated cost for a given model and token count.
 * Returns `null` ("unknown") if input or output tokens are null or undefined.
 * Never invents numbers.
 */
export function calculateCost(
  model: string,
  inputTokens: number | null | undefined,
  outputTokens: number | null | undefined,
  customTable?: PriceTable,
  breakdown?: TokenCostBreakdown
): number | null {
  if (inputTokens === null || inputTokens === undefined || outputTokens === null || outputTokens === undefined) {
    return null;
  }

  if (inputTokens < 0 || outputTokens < 0) {
    return null;
  }

  const entry = resolvePriceEntry(model, customTable);
  const cacheReadRate = entry.cacheReadPricePerM ?? entry.inputPricePerM * 0.1;
  const cacheWriteRate = entry.cacheWritePricePerM ?? entry.inputPricePerM * 1.25;
  const thoughtRate = entry.thoughtPricePerM ?? entry.outputPricePerM;

  const cacheRead = Math.max(0, breakdown?.cachedReadTokens ?? 0);
  const cacheWrite = Math.max(0, breakdown?.cachedWriteTokens ?? 0);
  const thought = Math.max(0, breakdown?.thoughtTokens ?? 0);

  const cost =
    (inputTokens * entry.inputPricePerM +
      outputTokens * entry.outputPricePerM +
      cacheRead * cacheReadRate +
      cacheWrite * cacheWriteRate +
      thought * thoughtRate) /
    1_000_000;

  return Math.round(cost * 1_000_000) / 1_000_000;
}

/**
 * Estimate API cost for a TokenUsageData payload.
 * Uses provider-reported cost when available (> 0); otherwise computes an
 * estimate using the model's per-1M pricing (including cache and thinking tokens).
 */
export function estimateUsageCost(
  model: string | null | undefined,
  usage: TokenUsageData | null | undefined,
  customTable?: PriceTable
): { amount: number; currency: string; estimated: boolean } | null {
  if (!usage) return null;

  const resolvedModel = model?.trim() || 'default';
  const effectiveTable = customTable ?? loadPriceTable();
  const hasUserNonZeroOverride = usage.cost?.amount === 0 && hasExplicitNonZeroOverride(resolvedModel, effectiveTable);

  if (usage.cost && Number.isFinite(usage.cost.amount) && usage.cost.amount >= 0 && !hasUserNonZeroOverride) {
    return {
      amount: usage.cost.amount,
      currency: usage.cost.currency || 'USD',
      estimated: false,
    };
  }

  if (isContextOnlyUsage(usage)) return null;

  const entry = resolvePriceEntry(resolvedModel, effectiveTable);
  const isZeroRateModel = entry.inputPricePerM === 0 && entry.outputPricePerM === 0;
  const b = usage.breakdown;
  if (b) {
    const input = b.input_tokens ?? 0;
    const output = b.output_tokens ?? 0;
    const cacheRead = b.cached_read_tokens ?? b.cached_tokens ?? 0;
    const cacheWrite = b.cached_write_tokens ?? 0;
    const thought = b.thought_tokens ?? 0;

    if (input > 0 || output > 0 || cacheRead > 0 || cacheWrite > 0 || thought > 0) {
      const amount = calculateCost(resolvedModel, input, output, customTable, {
        cachedReadTokens: cacheRead,
        cachedWriteTokens: cacheWrite,
        thoughtTokens: thought,
      });
      if (amount !== null) {
        return { amount, currency: 'USD', estimated: !isZeroRateModel };
      }
    }
  }

  if (Number.isFinite(usage.total_tokens) && usage.total_tokens > 0) {
    // When only total_tokens is reported without a breakdown, assume 85% input / 15% output
    const estInput = Math.round(usage.total_tokens * 0.85);
    const estOutput = Math.max(0, usage.total_tokens - estInput);
    const amount = calculateCost(resolvedModel, estInput, estOutput, customTable);
    if (amount !== null) {
      return { amount, currency: 'USD', estimated: !isZeroRateModel };
    }
  }

  return null;
}

/**
 * Formats cost amount in USD via the system locale, so ₹/¥/€ render correctly
 * for the user's locale. If null or undefined, returns 'unknown'.
 */
export function formatCost(amount: number | null | undefined, opts?: { locale?: string; currency?: string }): string {
  if (amount === null || amount === undefined) {
    return 'unknown';
  }
  // V2: user's locale/currency win; else system locale. Currency follows the
  // locale's conventional currency when not explicit, so an Indian (en-IN)
  // user sees ₹ instead of a hardcoded $.
  const locale = opts?.locale ?? (typeof navigator !== 'undefined' ? navigator.language : undefined);
  const digits = amount !== 0 && Math.abs(amount) < 0.01 ? 4 : 2;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: opts?.currency ?? currencyForLocale(locale),
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(amount);
  } catch {
    return `$${amount.toFixed(digits)}`;
  }
}

/** Conventional currency for a locale tag (INR for Indian locales, else USD). */
export function currencyForLocale(locale?: string): string {
  if (!locale) return 'USD';
  const region = locale.split(/[-_]/).pop()?.toUpperCase();
  return region === 'IN' ? 'INR' : 'USD';
}

/**
 * Formats token count. If null or undefined, returns 'unknown'.
 */
export function formatTokens(count: number | null | undefined): string {
  if (count === null || count === undefined) {
    return 'unknown';
  }
  return count.toLocaleString();
}
