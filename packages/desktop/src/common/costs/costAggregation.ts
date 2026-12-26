/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  CostAggregationTotals,
  CostDateRange,
  CostModeBreakdown,
  CostModeClassificationContext,
  CostPeriodPreset,
  CostSummaryQuery,
  CostSummaryResult,
  CostUsageMode,
  CostUsageScope,
  ModelSpendStats,
  RunRecord,
  UsageLedgerEntry,
} from './types';

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_ENTRY_LIMIT = 2000;
const MAX_ENTRY_LIMIT = 10000;

export type CostRangeValidation =
  | { valid: true; startMs: number | null; endMs: number | null; error?: undefined }
  | { valid: false; startMs: null; endMs: null; error: string };

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/** Creates a zeroed CostAggregationTotals object. */
export function createEmptyCostTotals(): CostAggregationTotals {
  return {
    totalSpend: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    thoughtTokens: 0,
    totalTokens: 0,
    entryCount: 0,
    unknownCount: 0,
    hasUnknown: false,
  };
}

/** Validates and normalizes an arbitrary [startMs, endMs] timestamp range. */
export function validateCostRange(startMs?: number | null, endMs?: number | null): CostRangeValidation {
  const normalizedStart = startMs === undefined || startMs === null ? null : Number(startMs);
  const normalizedEnd = endMs === undefined || endMs === null ? null : Number(endMs);

  if (normalizedStart !== null && (!Number.isFinite(normalizedStart) || normalizedStart < 0)) {
    return { valid: false, startMs: null, endMs: null, error: 'startMs must be a finite non-negative epoch timestamp' };
  }
  if (normalizedEnd !== null && (!Number.isFinite(normalizedEnd) || normalizedEnd < 0)) {
    return { valid: false, startMs: null, endMs: null, error: 'endMs must be a finite non-negative epoch timestamp' };
  }
  if (normalizedStart !== null && normalizedEnd !== null && normalizedStart > normalizedEnd) {
    return { valid: false, startMs: null, endMs: null, error: 'startMs must be less than or equal to endMs' };
  }

  return { valid: true, startMs: normalizedStart, endMs: normalizedEnd };
}

/** Resolves CostUsageMode from a conversation object's top-level or extra.mode field. */
export function resolveConversationCostMode(
  conv?: { mode?: unknown; extra?: Record<string, unknown> } | null
): CostUsageMode {
  if (conv?.mode === 'organization' || conv?.mode === 'workplace') return conv.mode;
  const extraMode = conv?.extra?.mode;
  if (extraMode === 'organization' || extraMode === 'workplace') return extraMode;
  return 'workplace';
}

/** Resolves a preset period or custom range into inclusive [startMs, endMs] epoch bounds. */
export function resolveCostPeriodRange(
  preset: CostPeriodPreset,
  customRange?: Partial<CostDateRange> | null,
  nowMs = Date.now()
): CostDateRange {
  switch (preset) {
    case 'fiveHour':
      return { startMs: nowMs - FIVE_HOURS_MS, endMs: nowMs };
    case 'daily': {
      const startOfDay = new Date(nowMs);
      startOfDay.setHours(0, 0, 0, 0);
      return { startMs: startOfDay.getTime(), endMs: nowMs };
    }
    case 'weekly':
      return { startMs: nowMs - SEVEN_DAYS_MS, endMs: nowMs };
    case 'monthly': {
      const now = new Date(nowMs);
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      return { startMs: startOfMonth.getTime(), endMs: nowMs };
    }
    case 'all':
      return { startMs: null, endMs: null };
    case 'custom': {
      const startMs =
        customRange?.startMs !== undefined && customRange.startMs !== null && Number.isFinite(customRange.startMs)
          ? customRange.startMs
          : null;
      const endMs =
        customRange?.endMs !== undefined && customRange.endMs !== null && Number.isFinite(customRange.endMs)
          ? customRange.endMs
          : null;
      return { startMs, endMs };
    }
  }
}

/** Checks whether a timestamp falls within the inclusive [startMs, endMs] range. */
export function isTimestampInRange(createdAt: number, startMs: number | null, endMs: number | null): boolean {
  if (!Number.isFinite(createdAt)) return false;
  if (startMs !== null && createdAt < startMs) return false;
  if (endMs !== null && createdAt > endMs) return false;
  return true;
}

/**
 * Resolves whether a usage entry belongs to Organization mode or Workplace mode.
 * Prefers explicit `mode` on the entry or parent run, then falls back to relational
 * context IDs and structural org fields (`department_id`, cron runs, org provider).
 */
export function classifyEntryMode(
  entry: UsageLedgerEntry,
  run?: RunRecord,
  ctx?: CostModeClassificationContext
): CostUsageMode {
  if (entry.mode === 'organization' || entry.mode === 'workplace') {
    return entry.mode;
  }
  if (run?.mode === 'organization' || run?.mode === 'workplace') {
    return run.mode;
  }

  const chatId = entry.chat_id ?? run?.chat_id ?? entry.run_id;
  const teamId = entry.team_id ?? run?.team_id;
  const projectId = entry.project_id ?? run?.project_id;
  const departmentId = entry.department_id ?? run?.department_id;

  if (chatId && ctx?.orgConversationIds?.has(chatId)) return 'organization';
  if (entry.run_id && ctx?.orgConversationIds?.has(entry.run_id)) return 'organization';
  if (chatId && ctx?.workplaceConversationIds?.has(chatId)) return 'workplace';
  if (entry.run_id && ctx?.workplaceConversationIds?.has(entry.run_id)) return 'workplace';

  if (teamId && ctx?.orgTeamIds?.has(teamId)) return 'organization';
  if (teamId && ctx?.workplaceTeamIds?.has(teamId)) return 'workplace';

  if (projectId && ctx?.orgProjectIds?.has(projectId)) return 'organization';

  if (departmentId) return 'organization';
  if (entry.provider === 'organization') return 'organization';
  if (run?.trigger === 'cron') return 'organization';

  return ctx?.defaultMode ?? 'workplace';
}

function accumulateTotals(totals: CostAggregationTotals, entry: UsageLedgerEntry): void {
  totals.entryCount += 1;
  const input = entry.input_tokens ?? 0;
  const output = entry.output_tokens ?? 0;
  const cached = (entry.cached_read_tokens ?? 0) + (entry.cached_write_tokens ?? 0);
  const thought = entry.thought_tokens ?? 0;

  totals.inputTokens += input;
  totals.outputTokens += output;
  totals.cachedTokens += cached;
  totals.thoughtTokens += thought;
  totals.totalTokens += input + output + cached + thought;

  if (entry.estimated_cost === null) {
    totals.unknownCount += 1;
    totals.hasUnknown = true;
  } else {
    totals.totalSpend += entry.estimated_cost;
  }

  if (entry.input_tokens === null || entry.output_tokens === null) {
    totals.hasUnknown = true;
  }
}

function finalizeTotals(totals: CostAggregationTotals): CostAggregationTotals {
  return {
    ...totals,
    totalSpend: roundUsd(totals.totalSpend),
  };
}

function mergeEntryMetadata(existing: UsageLedgerEntry, incoming: UsageLedgerEntry): UsageLedgerEntry {
  return {
    ...existing,
    ...incoming,
    mode: incoming.mode ?? existing.mode,
    chat_id: incoming.chat_id ?? existing.chat_id,
    chat_title: incoming.chat_title ?? existing.chat_title,
    department_id: incoming.department_id ?? existing.department_id,
    project_id: incoming.project_id ?? existing.project_id,
    team_id: incoming.team_id ?? existing.team_id,
    turn_id: incoming.turn_id ?? existing.turn_id,
    cached_read_tokens: incoming.cached_read_tokens ?? existing.cached_read_tokens,
    cached_write_tokens: incoming.cached_write_tokens ?? existing.cached_write_tokens,
    thought_tokens: incoming.thought_tokens ?? existing.thought_tokens,
    input_tokens: incoming.input_tokens ?? existing.input_tokens,
    output_tokens: incoming.output_tokens ?? existing.output_tokens,
    estimated_cost: incoming.estimated_cost ?? existing.estimated_cost,
  };
}

/**
 * Pure range + scope cost/token aggregator shared by main-process SQLite queries
 * and renderer-side ledger merging.
 *
 * - Deduplicates entries by `id` (merging richer metadata).
 * - Filters by inclusive `[startMs, endMs]` timestamps.
 * - Filters by `scope`:
 *   - `'organization'`: only Organization mode entries (`byMode.workplace` is zeroed).
 *   - `'workplace'`: only Workplace mode entries (`byMode.organization` is zeroed).
 *   - `'all'`: combined Organization + Workplace totals with exact per-mode breakdown.
 */
export function aggregateCostSummary(
  entries: readonly UsageLedgerEntry[],
  runs: readonly RunRecord[] = [],
  query: CostSummaryQuery = {},
  ctx?: CostModeClassificationContext
): CostSummaryResult {
  const scope: CostUsageScope = query.scope ?? 'all';
  const validation = validateCostRange(query.startMs, query.endMs);
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const { startMs, endMs } = validation;
  const limit =
    typeof query.limit === 'number' && Number.isFinite(query.limit)
      ? Math.max(0, Math.min(MAX_ENTRY_LIMIT, Math.floor(query.limit)))
      : DEFAULT_ENTRY_LIMIT;

  const runsById = new Map<string, RunRecord>();
  for (const run of runs) {
    if (!run.id) continue;
    const prev = runsById.get(run.id);
    runsById.set(run.id, prev ? { ...prev, ...run, mode: run.mode ?? prev.mode } : run);
  }

  const dedupedEntries = new Map<string, UsageLedgerEntry>();
  for (const entry of entries) {
    if (!entry.id) continue;
    const prev = dedupedEntries.get(entry.id);
    dedupedEntries.set(entry.id, prev ? mergeEntryMetadata(prev, entry) : entry);
  }

  const totals = createEmptyCostTotals();
  const byMode: CostModeBreakdown = {
    organization: createEmptyCostTotals(),
    workplace: createEmptyCostTotals(),
  };
  const byModel: Record<string, ModelSpendStats> = {};
  const matchedEntries: UsageLedgerEntry[] = [];
  const matchedRunIds = new Set<string>();

  for (const rawEntry of dedupedEntries.values()) {
    if (!isTimestampInRange(rawEntry.created_at, startMs, endMs)) continue;

    const run = runsById.get(rawEntry.run_id);
    const resolvedMode = classifyEntryMode(rawEntry, run, ctx);
    if (scope !== 'all' && resolvedMode !== scope) continue;

    const taggedEntry: UsageLedgerEntry =
      rawEntry.mode === resolvedMode ? rawEntry : { ...rawEntry, mode: resolvedMode };
    matchedEntries.push(taggedEntry);
    if (taggedEntry.run_id) matchedRunIds.add(taggedEntry.run_id);

    accumulateTotals(totals, taggedEntry);
    accumulateTotals(byMode[resolvedMode], taggedEntry);

    if (!byModel[taggedEntry.model]) {
      byModel[taggedEntry.model] = {
        totalSpend: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        thoughtTokens: 0,
        unknownCount: 0,
        callCount: 0,
      };
    }
    const stat = byModel[taggedEntry.model];
    stat.callCount += 1;
    if (taggedEntry.estimated_cost !== null) {
      stat.totalSpend += taggedEntry.estimated_cost;
    } else {
      stat.unknownCount += 1;
    }
    if (taggedEntry.input_tokens !== null) stat.inputTokens += taggedEntry.input_tokens;
    if (taggedEntry.output_tokens !== null) stat.outputTokens += taggedEntry.output_tokens;
    if (taggedEntry.cached_read_tokens) stat.cachedTokens += taggedEntry.cached_read_tokens;
    if (taggedEntry.cached_write_tokens) stat.cachedTokens += taggedEntry.cached_write_tokens;
    if (taggedEntry.thought_tokens) stat.thoughtTokens += taggedEntry.thought_tokens;
  }

  for (const modelKey of Object.keys(byModel)) {
    byModel[modelKey].totalSpend = roundUsd(byModel[modelKey].totalSpend);
  }

  matchedEntries.sort((a, b) => b.created_at - a.created_at);
  const limitedEntries = limit === 0 ? [] : matchedEntries.slice(0, limit);

  const matchedRuns: RunRecord[] = [];
  for (const runId of matchedRunIds) {
    const existing = runsById.get(runId);
    if (existing) {
      matchedRuns.push(existing);
    }
  }
  matchedRuns.sort((a, b) => b.started_at - a.started_at);

  return {
    scope,
    startMs,
    endMs,
    totals: finalizeTotals(totals),
    byMode: {
      organization: finalizeTotals(byMode.organization),
      workplace: finalizeTotals(byMode.workplace),
    },
    byModel,
    entries: limitedEntries,
    runs: matchedRuns,
  };
}
