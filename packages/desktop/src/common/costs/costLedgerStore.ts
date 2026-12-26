/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import type { TokenUsageData } from '../config/storage';
import { isContextOnlyUsage } from '../chat/tokenUsage';
import { aggregateCostSummary } from './costAggregation';
import { calculateCost } from './priceTable';
import type {
  BudgetRecord,
  BudgetScopeType,
  CostModeClassificationContext,
  CostSummaryQuery,
  CostSummaryResult,
  CostUsageMode,
  ModelSpendStats,
  QuotaLimits,
  QuotaWindowKey,
  QuotaWindowStatus,
  CostOwner,
  RunRecord,
  RunStatus,
  RunTrigger,
  UsageLedgerEntry,
} from './types';

const RUNS_STORAGE_KEY = 'aionui:runs';
const LEDGER_STORAGE_KEY = 'aionui:usage-ledger';
const BUDGETS_STORAGE_KEY = 'aionui:budgets';
const QUOTA_LIMITS_STORAGE_KEY = 'aionui:quota-limits';

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

type Listener = () => void;
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

let inMemoryRuns: Map<string, RunRecord> = new Map();
let inMemoryLedger: Map<string, UsageLedgerEntry> = new Map();
let inMemoryBudgets: Map<string, BudgetRecord> = new Map();
let inMemoryQuotaLimits: QuotaLimits = {};
let isInitialized = false;

function initStorage(): void {
  if (isInitialized) return;
  isInitialized = true;

  try {
    if (typeof localStorage !== 'undefined') {
      const runsRaw = localStorage.getItem(RUNS_STORAGE_KEY);
      if (runsRaw) {
        const arr = JSON.parse(runsRaw) as RunRecord[];
        for (const item of arr) inMemoryRuns.set(item.id, item);
      }

      const ledgerRaw = localStorage.getItem(LEDGER_STORAGE_KEY);
      if (ledgerRaw) {
        const arr = JSON.parse(ledgerRaw) as UsageLedgerEntry[];
        for (const item of arr) inMemoryLedger.set(item.id, item);
      }

      const budgetsRaw = localStorage.getItem(BUDGETS_STORAGE_KEY);
      if (budgetsRaw) {
        const arr = JSON.parse(budgetsRaw) as BudgetRecord[];
        for (const item of arr) inMemoryBudgets.set(`${item.scope_type}:${item.scope_id}`, item);
      }

      const quotaRaw = localStorage.getItem(QUOTA_LIMITS_STORAGE_KEY);
      if (quotaRaw) {
        inMemoryQuotaLimits = JSON.parse(quotaRaw) as QuotaLimits;
      }
    }
  } catch (err) {
    console.warn('[CostLedgerStore] Failed to initialize storage:', err);
  }
}

function persistRuns(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RUNS_STORAGE_KEY, JSON.stringify(Array.from(inMemoryRuns.values())));
    }
  } catch (err) {
    console.warn('[CostLedgerStore] Failed to persist runs:', err);
  }
}

function persistLedger(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LEDGER_STORAGE_KEY, JSON.stringify(Array.from(inMemoryLedger.values())));
    }
  } catch (err) {
    console.warn('[CostLedgerStore] Failed to persist ledger:', err);
  }
}

function persistBudgets(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(BUDGETS_STORAGE_KEY, JSON.stringify(Array.from(inMemoryBudgets.values())));
    }
  } catch (err) {
    console.warn('[CostLedgerStore] Failed to persist budgets:', err);
  }
}

function persistQuotaLimits(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(QUOTA_LIMITS_STORAGE_KEY, JSON.stringify(inMemoryQuotaLimits));
    }
  } catch (err) {
    console.warn('[CostLedgerStore] Failed to persist quota limits:', err);
  }
}

// ---------------------------------------------------------------------------
// Run Management
// ---------------------------------------------------------------------------

export function recordRunStart(
  params: CostOwner & {
    id: string;
    trigger: RunTrigger;
    status?: RunStatus;
    started_at?: number;
  }
): RunRecord {
  initStorage();
  const existing = inMemoryRuns.get(params.id);
  const run: RunRecord = {
    id: params.id,
    chat_id: params.chat_id ?? existing?.chat_id,
    chat_title: params.chat_title ?? existing?.chat_title,
    department_id: params.department_id ?? existing?.department_id,
    project_id: params.project_id ?? existing?.project_id,
    team_id: params.team_id ?? existing?.team_id,
    mode: params.mode ?? existing?.mode,
    trigger: params.trigger,
    started_at: params.started_at ?? existing?.started_at ?? Date.now(),
    status: params.status ?? existing?.status ?? 'running',
    ended_at: existing?.ended_at,
  };

  inMemoryRuns.set(run.id, run);
  persistRuns();
  notify();
  return run;
}

export function updateRunStatus(id: string, status: RunStatus, ended_at?: number): RunRecord | null {
  initStorage();
  const run = inMemoryRuns.get(id);
  if (!run) return null;

  run.status = status;
  if (ended_at !== undefined) {
    run.ended_at = ended_at;
  } else if (status === 'completed' || status === 'failed') {
    run.ended_at = run.ended_at ?? Date.now();
  }

  inMemoryRuns.set(id, run);
  persistRuns();
  notify();
  return run;
}

export function getRun(id: string): RunRecord | undefined {
  initStorage();
  return inMemoryRuns.get(id);
}

export function listRuns(filter?: {
  project_id?: string;
  team_id?: string;
  trigger?: RunTrigger;
  status?: RunStatus;
}): RunRecord[] {
  initStorage();
  const all = Array.from(inMemoryRuns.values()).toSorted((a, b) => b.started_at - a.started_at);
  if (!filter) return all;

  return all.filter((r) => {
    if (filter.project_id && r.project_id !== filter.project_id) return false;
    if (filter.team_id && r.team_id !== filter.team_id) return false;
    if (filter.trigger && r.trigger !== filter.trigger) return false;
    if (filter.status && r.status !== filter.status) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// Usage Ledger Management
// ---------------------------------------------------------------------------

export function recordUsage(params: {
  run_id: string;
  turn_id?: string;
  agent_role: string;
  provider: string;
  model: string;
  input_tokens: number | null;
  output_tokens: number | null;
  cached_read_tokens?: number | null;
  cached_write_tokens?: number | null;
  thought_tokens?: number | null;
  estimated_cost?: number | null;
  created_at?: number;
  mode?: CostUsageMode;
}): UsageLedgerEntry {
  initStorage();

  // If cost not provided, calculate it using price table; null if tokens are unknown
  const estimated_cost =
    params.estimated_cost !== undefined
      ? params.estimated_cost
      : calculateCost(params.model, params.input_tokens, params.output_tokens, undefined, {
          cachedReadTokens: params.cached_read_tokens,
          cachedWriteTokens: params.cached_write_tokens,
          thoughtTokens: params.thought_tokens,
        });

  // Deduplicate by (run_id, turn_id) when turn_id is supplied so mid-turn & final
  // usage snapshots for the same assistant message update in place instead of double-counting.
  let existingEntry: UsageLedgerEntry | undefined;
  if (params.turn_id) {
    for (const item of inMemoryLedger.values()) {
      if (item.run_id === params.run_id && item.turn_id === params.turn_id) {
        existingEntry = item;
        break;
      }
    }
  }

  const owner = inMemoryRuns.get(params.run_id);
  const entry: UsageLedgerEntry = {
    chat_id: existingEntry?.chat_id ?? owner?.chat_id,
    chat_title: existingEntry?.chat_title ?? owner?.chat_title,
    team_id: existingEntry?.team_id ?? owner?.team_id,
    department_id: existingEntry?.department_id ?? owner?.department_id,
    project_id: existingEntry?.project_id ?? owner?.project_id,
    mode: params.mode ?? existingEntry?.mode ?? owner?.mode,
    id: existingEntry?.id ?? `usg_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
    run_id: params.run_id,
    ...(params.turn_id ? { turn_id: params.turn_id } : {}),
    agent_role: params.agent_role,
    provider: params.provider,
    model: params.model,
    input_tokens: params.input_tokens,
    output_tokens: params.output_tokens,
    ...(params.cached_read_tokens !== undefined ? { cached_read_tokens: params.cached_read_tokens } : {}),
    ...(params.cached_write_tokens !== undefined ? { cached_write_tokens: params.cached_write_tokens } : {}),
    ...(params.thought_tokens !== undefined ? { thought_tokens: params.thought_tokens } : {}),
    estimated_cost,
    created_at: existingEntry?.created_at ?? params.created_at ?? Date.now(),
  };

  inMemoryLedger.set(entry.id, entry);
  persistLedger();
  notify();

  // Best-effort mirror to main-process SQLite ledger when running in Electron renderer.
  if (typeof window !== 'undefined' && typeof window.electronAPI?.costRecordUsage === 'function') {
    void window.electronAPI.costRecordUsage({ entry, run: owner }).catch(() => {});
  }

  return entry;
}

/**
 * Convenience helper for chat hooks (ACP / Aionrs) to record a turn's TokenUsageData
 * into the run + usage ledger with model-aware cost estimation and turn deduplication.
 */
export function recordTokenUsageTurn(params: {
  conversationId: string;
  turnId?: string;
  provider: string;
  model?: string | null;
  usage: TokenUsageData;
  agentRole?: string;
  teamId?: string;
  owner?: CostOwner;
  hydrated?: boolean;
}): UsageLedgerEntry | null {
  const { conversationId, turnId, provider, usage, agentRole = 'assistant', teamId } = params;
  const resolvedModel = params.model?.trim() || 'default';
  const contextOnly = isContextOnlyUsage(usage);
  const providerCost =
    usage.cost && Number.isFinite(usage.cost.amount) && usage.cost.amount >= 0 ? usage.cost.amount : undefined;
  if (contextOnly && providerCost === undefined) return null;
  const b = contextOnly ? undefined : usage.breakdown;

  let inputTokens: number | null = typeof b?.input_tokens === 'number' ? b.input_tokens : null;
  let outputTokens: number | null = typeof b?.output_tokens === 'number' ? b.output_tokens : null;
  const cachedReadTokens: number | null =
    typeof b?.cached_read_tokens === 'number'
      ? b.cached_read_tokens
      : typeof b?.cached_tokens === 'number'
        ? b.cached_tokens
        : null;
  const cachedWriteTokens: number | null = typeof b?.cached_write_tokens === 'number' ? b.cached_write_tokens : null;
  const thoughtTokens: number | null = typeof b?.thought_tokens === 'number' ? b.thought_tokens : null;

  if (!contextOnly && inputTokens === null && outputTokens === null) {
    if (Number.isFinite(usage.total_tokens) && usage.total_tokens > 0) {
      inputTokens = Math.round(usage.total_tokens * 0.85);
      outputTokens = Math.max(0, usage.total_tokens - inputTokens);
    } else {
      return null;
    }
  } else if (!contextOnly) {
    inputTokens = inputTokens ?? 0;
    outputTokens = outputTokens ?? 0;
  }

  initStorage();
  if (params.hydrated && turnId) {
    // A session snapshot is a fallback when no individual turns were recorded.
    for (const prior of inMemoryLedger.values()) {
      if (prior.run_id !== conversationId) continue;
      if (turnId === '__hydrated__' && prior.turn_id !== turnId) return null;
      if (prior.turn_id !== turnId) continue;
      const owner: CostOwner = { chat_id: conversationId, ...params.owner };
      let changed = false;
      for (const key of ['chat_id', 'chat_title', 'project_id', 'team_id', 'department_id', 'mode'] as const) {
        if (!prior[key] && owner[key]) {
          if (key === 'mode') {
            prior.mode = owner.mode;
          } else {
            prior[key] = owner[key];
          }
          changed = true;
        }
      }
      if (changed) {
        persistLedger();
        notify();
      }
      return prior;
    }
  }
  recordRunStart({
    id: conversationId,
    chat_id: conversationId,
    ...params.owner,
    ...(teamId ? { team_id: teamId } : {}),
    trigger: 'manual',
    status: 'running',
  });

  return recordUsage({
    run_id: conversationId,
    turn_id: turnId,
    agent_role: agentRole,
    provider,
    model: resolvedModel,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cached_read_tokens: cachedReadTokens,
    cached_write_tokens: cachedWriteTokens,
    thought_tokens: thoughtTokens,
    estimated_cost: providerCost,
    mode: params.owner?.mode,
  });
}

export function getLedgerEntries(run_id?: string): UsageLedgerEntry[] {
  initStorage();
  const all = Array.from(inMemoryLedger.values()).toSorted((a, b) => a.created_at - b.created_at);
  if (!run_id) return all;
  return all.filter((e) => e.run_id === run_id);
}

/**
 * Queries the local in-memory/localStorage cost ledger by arbitrary [startMs, endMs]
 * range and scope ('organization' | 'workplace' | 'all') with per-mode breakdown.
 */
export function queryLocalCostSummary(
  query?: CostSummaryQuery,
  ctx?: CostModeClassificationContext
): CostSummaryResult {
  initStorage();
  return aggregateCostSummary(Array.from(inMemoryLedger.values()), Array.from(inMemoryRuns.values()), query, ctx);
}

export function getSpendForRun(run_id: string): {
  totalSpend: number;
  hasUnknown: boolean;
  entryCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  totalThoughtTokens: number;
} {
  initStorage();
  const entries = getLedgerEntries(run_id);
  let totalSpend = 0;
  let hasUnknown = false;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCachedTokens = 0;
  let totalThoughtTokens = 0;

  for (const e of entries) {
    if (e.estimated_cost === null) {
      hasUnknown = true;
    } else {
      totalSpend += e.estimated_cost;
    }

    if (e.input_tokens !== null) totalInputTokens += e.input_tokens;
    if (e.output_tokens !== null) totalOutputTokens += e.output_tokens;
    if (e.cached_read_tokens) totalCachedTokens += e.cached_read_tokens;
    if (e.cached_write_tokens) totalCachedTokens += e.cached_write_tokens;
    if (e.thought_tokens) totalThoughtTokens += e.thought_tokens;
    if (e.input_tokens === null || e.output_tokens === null) hasUnknown = true;
  }

  return {
    totalSpend: Math.round(totalSpend * 1_000_000) / 1_000_000,
    hasUnknown,
    entryCount: entries.length,
    totalInputTokens,
    totalOutputTokens,
    totalCachedTokens,
    totalThoughtTokens,
  };
}

/**
 * Aggregates spend and token totals across multiple conversation/run IDs
 * (e.g., all team members participating in a team chat/task).
 */
export function getSpendForRuns(runIds: string[]): {
  totalSpend: number;
  hasUnknown: boolean;
  entryCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  totalThoughtTokens: number;
} {
  initStorage();
  const uniqueIds = new Set(runIds.filter(Boolean));
  if (uniqueIds.size === 0) {
    return {
      totalSpend: 0,
      hasUnknown: false,
      entryCount: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCachedTokens: 0,
      totalThoughtTokens: 0,
    };
  }

  let totalSpend = 0;
  let hasUnknown = false;
  let entryCount = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCachedTokens = 0;
  let totalThoughtTokens = 0;

  for (const e of inMemoryLedger.values()) {
    if (!uniqueIds.has(e.run_id)) continue;
    entryCount++;
    if (e.estimated_cost === null) {
      hasUnknown = true;
    } else {
      totalSpend += e.estimated_cost;
    }
    if (e.input_tokens !== null) totalInputTokens += e.input_tokens;
    if (e.output_tokens !== null) totalOutputTokens += e.output_tokens;
    if (e.cached_read_tokens) totalCachedTokens += e.cached_read_tokens;
    if (e.cached_write_tokens) totalCachedTokens += e.cached_write_tokens;
    if (e.thought_tokens) totalThoughtTokens += e.thought_tokens;
    if (e.input_tokens === null || e.output_tokens === null) hasUnknown = true;
  }

  return {
    totalSpend: Math.round(totalSpend * 1_000_000) / 1_000_000,
    hasUnknown,
    entryCount,
    totalInputTokens,
    totalOutputTokens,
    totalCachedTokens,
    totalThoughtTokens,
  };
}

export function getSpendForTeam(
  team_id: string,
  sinceTimestamp?: number
): {
  totalSpend: number;
  hasUnknown: boolean;
  runCount: number;
} {
  initStorage();
  const runs = listRuns({ team_id });
  const matchingRuns = sinceTimestamp ? runs.filter((r) => r.started_at >= sinceTimestamp) : runs;
  const runIds = new Set(matchingRuns.map((r) => r.id));

  let totalSpend = 0;
  let hasUnknown = false;

  for (const entry of inMemoryLedger.values()) {
    if (runIds.has(entry.run_id)) {
      if (sinceTimestamp && entry.created_at < sinceTimestamp) continue;
      if (entry.estimated_cost === null) {
        hasUnknown = true;
      } else {
        totalSpend += entry.estimated_cost;
      }
    }
  }

  return {
    totalSpend: Math.round(totalSpend * 1_000_000) / 1_000_000,
    hasUnknown,
    runCount: matchingRuns.length,
  };
}

export function getSpendToday(team_id?: string): {
  totalSpend: number;
  hasUnknown: boolean;
} {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const since = startOfDay.getTime();

  if (team_id) {
    return getSpendForTeam(team_id, since);
  }

  initStorage();
  let totalSpend = 0;
  let hasUnknown = false;

  for (const entry of inMemoryLedger.values()) {
    if (entry.created_at >= since) {
      if (entry.estimated_cost === null) {
        hasUnknown = true;
      } else {
        totalSpend += entry.estimated_cost;
      }
    }
  }

  return {
    totalSpend: Math.round(totalSpend * 1_000_000) / 1_000_000,
    hasUnknown,
  };
}

export function getSpendThisMonthForDepartment(teamIdsInDept: string[]): {
  totalSpend: number;
  hasUnknown: boolean;
} {
  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);
  const since = startOfMonth.getTime();

  let totalSpend = 0;
  let hasUnknown = false;

  for (const teamId of teamIdsInDept) {
    const teamSpend = getSpendForTeam(teamId, since);
    totalSpend += teamSpend.totalSpend;
    if (teamSpend.hasUnknown) hasUnknown = true;
  }

  return {
    totalSpend: Math.round(totalSpend * 1_000_000) / 1_000_000,
    hasUnknown,
  };
}

export function getSpendByModel(): Record<string, ModelSpendStats> {
  initStorage();
  const map: Record<string, ModelSpendStats> = {};

  for (const entry of inMemoryLedger.values()) {
    if (!map[entry.model]) {
      map[entry.model] = {
        totalSpend: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        thoughtTokens: 0,
        unknownCount: 0,
        callCount: 0,
      };
    }
    const stat = map[entry.model];
    stat.callCount++;

    if (entry.estimated_cost !== null) {
      stat.totalSpend += entry.estimated_cost;
    } else {
      stat.unknownCount++;
    }

    if (entry.input_tokens !== null) stat.inputTokens += entry.input_tokens;
    if (entry.output_tokens !== null) stat.outputTokens += entry.output_tokens;
    if (entry.cached_read_tokens) stat.cachedTokens += entry.cached_read_tokens;
    if (entry.cached_write_tokens) stat.cachedTokens += entry.cached_write_tokens;
    if (entry.thought_tokens) stat.thoughtTokens += entry.thought_tokens;
  }

  for (const key of Object.keys(map)) {
    map[key].totalSpend = Math.round(map[key].totalSpend * 1_000_000) / 1_000_000;
  }

  return map;
}

export function getTotalSpendAllTime(): {
  totalSpend: number;
  hasUnknown: boolean;
  entryCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  totalThoughtTokens: number;
} {
  initStorage();
  let totalSpend = 0;
  let hasUnknown = false;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCachedTokens = 0;
  let totalThoughtTokens = 0;

  for (const e of inMemoryLedger.values()) {
    if (e.estimated_cost === null) {
      hasUnknown = true;
    } else {
      totalSpend += e.estimated_cost;
    }
    if (e.input_tokens !== null) totalInputTokens += e.input_tokens;
    if (e.output_tokens !== null) totalOutputTokens += e.output_tokens;
    if (e.cached_read_tokens) totalCachedTokens += e.cached_read_tokens;
    if (e.cached_write_tokens) totalCachedTokens += e.cached_write_tokens;
    if (e.thought_tokens) totalThoughtTokens += e.thought_tokens;
  }

  return {
    totalSpend: Math.round(totalSpend * 1_000_000) / 1_000_000,
    hasUnknown,
    entryCount: inMemoryLedger.size,
    totalInputTokens,
    totalOutputTokens,
    totalCachedTokens,
    totalThoughtTokens,
  };
}

export function clearUsageHistory(): void {
  initStorage();
  inMemoryRuns.clear();
  inMemoryLedger.clear();
  persistRuns();
  persistLedger();
  notify();
}

/** Org-wide spend: total of every ledger entry (org has no narrower scope key). */
export function getSpendForOrg(): {
  totalSpend: number;
  hasUnknown: boolean;
  entryCount: number;
} {
  initStorage();
  const all = Array.from(inMemoryLedger.values());
  let totalSpend = 0;
  let hasUnknown = false;

  for (const e of all) {
    if (e.estimated_cost === null) {
      hasUnknown = true;
    } else {
      totalSpend += e.estimated_cost;
    }
    if (e.input_tokens === null || e.output_tokens === null) hasUnknown = true;
  }

  return {
    totalSpend: Math.round(totalSpend * 1_000_000) / 1_000_000,
    hasUnknown,
    entryCount: all.length,
  };
}

/** Agent spend: total of ledger entries performed by a given agent_role. */
export function getSpendForAgent(agentRole: string): {
  totalSpend: number;
  hasUnknown: boolean;
  entryCount: number;
} {
  initStorage();
  const all = Array.from(inMemoryLedger.values()).filter((e) => e.agent_role === agentRole);
  let totalSpend = 0;
  let hasUnknown = false;

  for (const e of all) {
    if (e.estimated_cost === null) {
      hasUnknown = true;
    } else {
      totalSpend += e.estimated_cost;
    }
    if (e.input_tokens === null || e.output_tokens === null) hasUnknown = true;
  }

  return {
    totalSpend: Math.round(totalSpend * 1_000_000) / 1_000_000,
    hasUnknown,
    entryCount: all.length,
  };
}

// ---------------------------------------------------------------------------
// Budgets Management
// ---------------------------------------------------------------------------

export function setBudget(scope_type: BudgetScopeType, scope_id: string, amount: number): BudgetRecord {
  initStorage();
  const key = `${scope_type}:${scope_id}`;
  const existing = inMemoryBudgets.get(key);
  const budget: BudgetRecord = {
    id: existing?.id ?? `bgt_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
    scope_type,
    scope_id,
    amount,
    created_at: existing?.created_at ?? Date.now(),
    updated_at: Date.now(),
  };

  inMemoryBudgets.set(key, budget);
  persistBudgets();
  notify();
  return budget;
}

export function getBudget(scope_type: BudgetScopeType, scope_id: string): BudgetRecord | undefined {
  initStorage();
  return inMemoryBudgets.get(`${scope_type}:${scope_id}`);
}

export function listBudgets(): BudgetRecord[] {
  initStorage();
  return Array.from(inMemoryBudgets.values());
}

export function clearCostLedgerForTesting(): void {
  inMemoryRuns.clear();
  inMemoryLedger.clear();
  inMemoryBudgets.clear();
  inMemoryQuotaLimits = {};
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(RUNS_STORAGE_KEY);
    localStorage.removeItem(LEDGER_STORAGE_KEY);
    localStorage.removeItem(BUDGETS_STORAGE_KEY);
    localStorage.removeItem(QUOTA_LIMITS_STORAGE_KEY);
  }
  isInitialized = true;
  notify();
}

// ---------------------------------------------------------------------------
// Quota Limits & Rolling Windows (5h / Daily / Weekly / Monthly)
// ---------------------------------------------------------------------------

export function getQuotaLimits(): QuotaLimits {
  initStorage();
  return { ...inMemoryQuotaLimits };
}

export function setQuotaLimits(patch: Partial<QuotaLimits>): QuotaLimits {
  initStorage();
  const next: QuotaLimits = { ...inMemoryQuotaLimits };
  for (const key of ['fiveHour', 'daily', 'weekly', 'monthly'] as const) {
    if (key in patch) {
      const val = patch[key];
      next[key] = typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : null;
    }
  }
  inMemoryQuotaLimits = next;
  persistQuotaLimits();
  notify();
  return { ...inMemoryQuotaLimits };
}

function computeWindowSpend(sinceMs: number): { usedSpend: number; usedTokens: number; oldestEntryMs: number | null } {
  let usedSpend = 0;
  let usedTokens = 0;
  let oldestEntryMs: number | null = null;

  for (const entry of inMemoryLedger.values()) {
    if (entry.created_at < sinceMs) continue;
    if (oldestEntryMs === null || entry.created_at < oldestEntryMs) {
      oldestEntryMs = entry.created_at;
    }
    if (entry.estimated_cost !== null) {
      usedSpend += entry.estimated_cost;
    }
    usedTokens +=
      (entry.input_tokens ?? 0) +
      (entry.output_tokens ?? 0) +
      (entry.cached_read_tokens ?? 0) +
      (entry.cached_write_tokens ?? 0) +
      (entry.thought_tokens ?? 0);
  }

  return {
    usedSpend: Math.round(usedSpend * 1_000_000) / 1_000_000,
    usedTokens,
    oldestEntryMs,
  };
}

/**
 * Returns remaining quota status for 5h (rolling), daily, weekly (7d rolling), and monthly windows.
 */
export function getQuotaWindowsStatus(nowMs = Date.now(), customLimits?: QuotaLimits): QuotaWindowStatus[] {
  initStorage();
  const limits = customLimits ?? inMemoryQuotaLimits;
  const now = new Date(nowMs);

  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const nextMidnight = new Date(startOfDay);
  nextMidnight.setDate(nextMidnight.getDate() + 1);

  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1, 0, 0, 0, 0);

  const configs: Array<{
    key: QuotaWindowKey;
    sinceMs: number;
    fixedResetAt: number | null;
    rollingDurationMs?: number;
  }> = [
    { key: 'fiveHour', sinceMs: nowMs - FIVE_HOURS_MS, fixedResetAt: null, rollingDurationMs: FIVE_HOURS_MS },
    { key: 'daily', sinceMs: startOfDay.getTime(), fixedResetAt: nextMidnight.getTime() },
    { key: 'weekly', sinceMs: nowMs - SEVEN_DAYS_MS, fixedResetAt: null, rollingDurationMs: SEVEN_DAYS_MS },
    { key: 'monthly', sinceMs: startOfMonth.getTime(), fixedResetAt: nextMonth.getTime() },
  ];

  return configs.map(({ key, sinceMs, fixedResetAt, rollingDurationMs }) => {
    const { usedSpend, usedTokens, oldestEntryMs } = computeWindowSpend(sinceMs);
    const rawLimit = limits[key];
    const limit = typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : null;
    const remaining = limit !== null ? Math.max(0, Math.round((limit - usedSpend) * 1_000_000) / 1_000_000) : null;
    const remainingPercent = limit !== null ? Math.max(0, Math.min(100, ((limit - usedSpend) / limit) * 100)) : null;
    const resetAt =
      fixedResetAt ?? (rollingDurationMs && oldestEntryMs !== null ? oldestEntryMs + rollingDurationMs : null);

    return {
      key,
      usedSpend,
      usedTokens,
      limit,
      remaining,
      remainingPercent,
      resetAt,
    };
  });
}

// ---------------------------------------------------------------------------
// React Hook
// ---------------------------------------------------------------------------

export function useCostLedger(): {
  runs: RunRecord[];
  budgets: BudgetRecord[];
  todaySpend: { totalSpend: number; hasUnknown: boolean };
  allTimeSpend: ReturnType<typeof getTotalSpendAllTime>;
  modelSpend: Record<string, ModelSpendStats>;
  quotaLimits: QuotaLimits;
  quotaWindows: QuotaWindowStatus[];
  getSpendForRun: typeof getSpendForRun;
  getSpendForRuns: typeof getSpendForRuns;
  getSpendForTeam: typeof getSpendForTeam;
  setBudget: typeof setBudget;
  setQuotaLimits: typeof setQuotaLimits;
  updateRunStatus: typeof updateRunStatus;
  clearUsageHistory: typeof clearUsageHistory;
  /** False until initStorage() has run (V4 skeleton gate). */
  loaded: boolean;
} {
  const [, setTick] = useState(0);

  useEffect(() => {
    initStorage();
    const listener = () => setTick((prev) => prev + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return {
    loaded: isInitialized,
    runs: listRuns(),
    budgets: listBudgets(),
    todaySpend: getSpendToday(),
    allTimeSpend: getTotalSpendAllTime(),
    modelSpend: getSpendByModel(),
    quotaLimits: getQuotaLimits(),
    quotaWindows: getQuotaWindowsStatus(),
    getSpendForRun,
    getSpendForRuns,
    getSpendForTeam,
    setBudget,
    setQuotaLimits,
    updateRunStatus,
    clearUsageHistory,
  };
}
