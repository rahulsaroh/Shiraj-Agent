/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { LifeTimeframe } from '@/common/lifeos/lifeLayoutRules';

export const ALL_TIMEFRAMES: readonly LifeTimeframe[] = ['7d', '30d', '90d', '2027'] as const;

export function timeframeToDays(tf: LifeTimeframe): number {
  switch (tf) {
    case '7d':
      return 7;
    case '30d':
      return 30;
    case '90d':
      return 90;
    case '2027':
      return 365;
  }
}

export function timeframeDisplayLabel(tf: LifeTimeframe): string {
  switch (tf) {
    case '7d':
      return '7d';
    case '30d':
      return '30d';
    case '90d':
      return '90d';
    case '2027':
      return '2027';
  }
}

export function timeframeLongLabel(tf: LifeTimeframe): string {
  switch (tf) {
    case '7d':
      return '7-Day';
    case '30d':
      return '30-Day';
    case '90d':
      return '90-Day';
    case '2027':
      return 'Full Year';
  }
}

/**
 * Computes the inclusive start `YYYY-MM-DD` dateKey for the selected timeframe.
 * Returns `null` for `'2027'` (include full history / year).
 */
export function getTimeframeCutoffDateKey(tf: LifeTimeframe, anchorDateKey?: string | null): string | null {
  if (tf === '2027') return null;
  const days = timeframeToDays(tf);
  const anchorStr =
    anchorDateKey && /^\d{4}-\d{2}-\d{2}/.test(anchorDateKey)
      ? anchorDateKey.slice(0, 10)
      : new Date().toISOString().slice(0, 10);
  const anchorMs = Date.parse(`${anchorStr}T00:00:00Z`);
  if (!Number.isFinite(anchorMs)) return null;
  return new Date(anchorMs - (days - 1) * 86400000).toISOString().slice(0, 10);
}

/**
 * Filters chronological or unordered dateKey-bearing records to the active timeframe.
 * Uses the latest item dateKey (when newer than or equal to reference) or anchorDateKey
 * so trailing windows stay accurate even when sync data lags by a day.
 */
export function filterRecordsByTimeframe<T extends { dateKey: string }>(
  items: readonly T[],
  tf: LifeTimeframe,
  anchorDateKey?: string | null,
  options?: { minFallbackCount?: number }
): T[] {
  if (items.length === 0) return [];
  if (tf === '2027') return [...items];

  // Anchor on the referenceDateKey if provided, otherwise the latest item dateKey
  let effectiveAnchor = anchorDateKey && /^\d{4}-\d{2}-\d{2}/.test(anchorDateKey) ? anchorDateKey.slice(0, 10) : '';
  if (!effectiveAnchor) {
    for (const item of items) {
      const dk = item.dateKey.slice(0, 10);
      if (dk > effectiveAnchor) effectiveAnchor = dk;
    }
  }

  const cutoff = getTimeframeCutoffDateKey(tf, effectiveAnchor);
  if (!cutoff) return [...items];

  const filtered = items.filter((item) => item.dateKey.slice(0, 10) >= cutoff);
  const minCount = options?.minFallbackCount ?? 0;
  if (filtered.length >= minCount || items.length <= minCount) {
    return filtered.length > 0 ? filtered : minCount > 0 ? [...items].slice(-minCount) : [];
  }
  return [...items].slice(-minCount);
}
