/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { costs as costsIpc } from '@/common/adapter/ipcBridge';
import {
  aggregateCostSummary,
  createEmptyCostTotals,
  resolveCostPeriodRange,
  validateCostRange,
} from '@/common/costs/costAggregation';
import {
  getLedgerEntries,
  useCostLedger,
  type CostDateRange,
  type CostModeClassificationContext,
  type CostPeriodPreset,
  type CostSummaryResult,
  type CostUsageScope,
  type RunRecord,
  type UsageLedgerEntry,
} from '@/common/costs';

export type UseCostSummaryOptions = {
  /** 'organization' for Organization mode Cost card; 'all' for Settings Usage & Costs (with org/workplace breakdown). */
  scope: CostUsageScope;
  /** Preset window ('fiveHour' | 'daily' | 'weekly' | 'monthly' | 'all') or 'custom'. Ignored if startMs/endMs passed. */
  preset?: CostPeriodPreset;
  /** Custom inclusive [startMs, endMs] epoch timestamps used when preset === 'custom'. */
  customRange?: Partial<CostDateRange> | null;
  /** Explicit inclusive start timestamp (epoch ms). Overrides preset when provided. */
  startMs?: number | null;
  /** Explicit inclusive end timestamp (epoch ms). Overrides preset when provided. */
  endMs?: number | null;
  /** Max entries returned in `data.entries` (default 2000). */
  limit?: number;
  /** Optional directory hints for classifying legacy localStorage entries without an explicit `mode`. */
  modeContext?: CostModeClassificationContext;
};

export type UseCostSummaryResult = {
  data: CostSummaryResult;
  loading: boolean;
  error: string | null;
  range: CostDateRange;
  rangeError: string | null;
  refresh: () => void;
};

function createEmptyResult(scope: CostUsageScope, startMs: number | null, endMs: number | null): CostSummaryResult {
  return {
    scope,
    startMs,
    endMs,
    totals: createEmptyCostTotals(),
    byMode: {
      organization: createEmptyCostTotals(),
      workplace: createEmptyCostTotals(),
    },
    byModel: {},
    entries: [],
    runs: [],
  };
}

/**
 * Unified data hook for the Organization Cost card (`scope: 'organization'`) and
 * Settings Usage & Costs view (`scope: 'all'`).
 *
 * Queries authoritative main-process SQLite data over IPC for `[startMs, endMs]`
 * and merges with live renderer `costLedgerStore` entries (deduplicated by ID).
 */
export function useCostSummary(options: UseCostSummaryOptions): UseCostSummaryResult {
  const {
    scope,
    preset = 'all',
    customRange,
    startMs: explicitStartMs,
    endMs: explicitEndMs,
    limit,
    modeContext,
  } = options;
  const ledger = useCostLedger();
  const localRuns = ledger?.runs ?? [];
  const allTimeSpend = ledger?.allTimeSpend;
  const entryCount = allTimeSpend?.entryCount ?? 0;
  const totalSpend = allTimeSpend?.totalSpend ?? 0;
  const totalInputTokens = allTimeSpend?.totalInputTokens ?? 0;
  const totalOutputTokens = allTimeSpend?.totalOutputTokens ?? 0;
  const totalCachedTokens = allTimeSpend?.totalCachedTokens ?? 0;
  const totalThoughtTokens = allTimeSpend?.totalThoughtTokens ?? 0;

  const [refreshTick, setRefreshTick] = useState(0);
  const [sqliteData, setSqliteData] = useState<{ entries: UsageLedgerEntry[]; runs: RunRecord[] }>({
    entries: [],
    runs: [],
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setRefreshTick((prev) => prev + 1);
  }, []);

  const hasExplicitBounds = explicitStartMs !== undefined || explicitEndMs !== undefined;
  const customStart = customRange?.startMs ?? null;
  const customEnd = customRange?.endMs ?? null;

  const resolvedRange = useMemo<CostDateRange>(() => {
    if (hasExplicitBounds) {
      return { startMs: explicitStartMs ?? null, endMs: explicitEndMs ?? null };
    }
    return resolveCostPeriodRange(preset, { startMs: customStart, endMs: customEnd }, Date.now());
    // refreshTick & entryCount intentionally refresh rolling preset bounds (5h/daily/weekly/monthly)
  }, [hasExplicitBounds, explicitStartMs, explicitEndMs, preset, customStart, customEnd, refreshTick, entryCount]);

  const validation = useMemo(
    () => validateCostRange(resolvedRange.startMs, resolvedRange.endMs),
    [resolvedRange.startMs, resolvedRange.endMs]
  );

  const validStartMs = validation.valid ? validation.startMs : null;
  const validEndMs = validation.valid ? validation.endMs : null;
  const rangeError = validation.valid ? null : validation.error;

  useEffect(() => {
    if (!validation.valid) {
      setSqliteData({ entries: [], runs: [] });
      setLoading(false);
      setError(null);
      return;
    }

    if (typeof window === 'undefined' || typeof window.electronAPI?.costQuerySummary !== 'function') {
      setSqliteData({ entries: [], runs: [] });
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    void costsIpc
      .querySummary({
        startMs: validStartMs,
        endMs: validEndMs,
        scope,
        limit,
      })
      .then((res) => {
        if (cancelled) return;
        if (res.success && res.data) {
          setSqliteData({ entries: res.data.entries, runs: res.data.runs });
          setError(null);
        } else {
          // Graceful fallback to local ledger when IPC bridge is unavailable (e.g. browser/web preview)
          setSqliteData({ entries: [], runs: [] });
          const errMsg = 'error' in res && typeof res.error === 'string' ? res.error : undefined;
          const isUnavailable = Boolean(errMsg && /unavailable/i.test(errMsg));
          setError(isUnavailable ? null : (errMsg ?? 'Failed to load cost summary'));
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setSqliteData({ entries: [], runs: [] });
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [validation.valid, validStartMs, validEndMs, scope, limit, refreshTick]);

  const data = useMemo<CostSummaryResult>(() => {
    if (!validation.valid) {
      return createEmptyResult(scope, resolvedRange.startMs, resolvedRange.endMs);
    }

    const localEntries = typeof getLedgerEntries === 'function' ? getLedgerEntries() : [];
    // Place SQLite entries after local entries so SQLite relational mode resolution wins on shared IDs
    // while local-only fields (like cached/thought tokens on older rows) are preserved via mergeEntryMetadata.
    const mergedEntries = [...localEntries, ...sqliteData.entries];
    const mergedRuns = [...localRuns, ...sqliteData.runs];

    return aggregateCostSummary(
      mergedEntries,
      mergedRuns,
      {
        startMs: validStartMs,
        endMs: validEndMs,
        scope,
        limit,
      },
      modeContext
    );
  }, [
    validation.valid,
    resolvedRange.startMs,
    resolvedRange.endMs,
    validStartMs,
    validEndMs,
    scope,
    limit,
    modeContext,
    localRuns,
    sqliteData,
    entryCount,
    totalSpend,
    totalInputTokens,
    totalOutputTokens,
    totalCachedTokens,
    totalThoughtTokens,
  ]);

  return {
    data,
    loading,
    error,
    range: resolvedRange,
    rangeError,
    refresh,
  };
}
