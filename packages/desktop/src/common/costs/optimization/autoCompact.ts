/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TokenUsageData } from '@/common/config/storage';
import type { AutoCompactionDecision, TokenOptimizationSettings } from './types';

export type EvaluateAutoCompactionParams = {
  settings: TokenOptimizationSettings;
  tokenUsage: TokenUsageData | null | undefined;
  contextLimit: number;
  isBusy: boolean;
  hasNativeCompact: boolean;
  /** Number of completed turns in the conversation. */
  turnCount: number;
  /** Turn count when auto-compaction last ran for this conversation. */
  lastAutoCompactedAtTurn?: number;
  /** Timestamp (ms) when auto-compaction last ran for this conversation. */
  lastAutoCompactedAtMs?: number;
  nowMs?: number;
};

/** Minimum turns between automatic compactions to avoid compaction loops. */
export const AUTO_COMPACT_MIN_TURN_GAP = 2;
/** Minimum cooldown (ms) between automatic compactions in the same conversation. */
export const AUTO_COMPACT_COOLDOWN_MS = 90_000;
/** High context occupancy ceiling that overrides prompt-cache deferral. */
export const CRITICAL_CONTEXT_PERCENT = 88;
/** Cache hit ratio above which early compaction risks busting warm prompt cache. */
export const HIGH_CACHE_HIT_RATIO = 0.65;

/** Compute measured prompt-cache hit ratio from provider-reported token counters. */
export function computeCacheHitRatio(tokenUsage: TokenUsageData | null | undefined): number {
  const breakdown = tokenUsage?.breakdown;
  if (!breakdown) return 0;
  const cachedRead = breakdown.cached_read_tokens ?? breakdown.cached_tokens ?? 0;
  const uncachedInput = breakdown.input_tokens ?? 0;
  const denom = cachedRead + uncachedInput;
  if (denom <= 0) return 0;
  return Math.max(0, Math.min(1, cachedRead / denom));
}

/** Classify prompt-cache disruption risk for a given threshold and cache hit ratio. */
export function assessPromptCacheRisk(
  autoCompactThreshold: number,
  cacheHitRatio: number
): 'low' | 'moderate' | 'high' {
  if (autoCompactThreshold < 60 || (autoCompactThreshold < 70 && cacheHitRatio >= HIGH_CACHE_HIT_RATIO)) {
    return 'high';
  }
  if (autoCompactThreshold < 70 || cacheHitRatio >= HIGH_CACHE_HIT_RATIO) {
    return 'moderate';
  }
  return 'low';
}

/**
 * Evaluate whether automatic compaction should trigger for the active conversation.
 *
 * Respects:
 * - Master & auto-compact toggles
 * - Active turn safety (never mid-turn)
 * - Turn-gap & time cooldown (prevents compaction loops)
 * - Prompt cache awareness: if cache hit ratio is high (>65%) and context is not
 *   yet critical (<88%), defers early compaction when threshold was set aggressively
 *   low (<75%), protecting warm prefix cache savings.
 */
export function evaluateAutoCompaction(params: EvaluateAutoCompactionParams): AutoCompactionDecision {
  const {
    settings,
    tokenUsage,
    contextLimit,
    isBusy,
    hasNativeCompact,
    turnCount,
    lastAutoCompactedAtTurn,
    lastAutoCompactedAtMs,
    nowMs = Date.now(),
  } = params;

  const cacheHitRatio = computeCacheHitRatio(tokenUsage);
  const cacheRisk = assessPromptCacheRisk(settings.autoCompactThreshold, cacheHitRatio);

  if (!settings.enabled || !settings.autoCompactEnabled) {
    return { shouldCompact: false, usagePercent: 0, cacheHitRatio, cacheRisk, reason: 'disabled' };
  }
  if (isBusy) {
    return { shouldCompact: false, usagePercent: 0, cacheHitRatio, cacheRisk, reason: 'busy' };
  }
  const contextTokens = tokenUsage?.context_tokens;
  if (
    typeof contextTokens !== 'number' ||
    !Number.isFinite(contextTokens) ||
    contextTokens <= 0 ||
    !Number.isFinite(contextLimit) ||
    contextLimit <= 0
  ) {
    return { shouldCompact: false, usagePercent: 0, cacheHitRatio, cacheRisk, reason: 'no_context_limit' };
  }

  const usagePercent = Math.round((contextTokens / contextLimit) * 1000) / 10;
  if (usagePercent < settings.autoCompactThreshold) {
    return { shouldCompact: false, usagePercent, cacheHitRatio, cacheRisk, reason: 'below_threshold' };
  }

  if (
    (lastAutoCompactedAtTurn !== undefined && turnCount - lastAutoCompactedAtTurn < AUTO_COMPACT_MIN_TURN_GAP) ||
    (lastAutoCompactedAtMs !== undefined && nowMs - lastAutoCompactedAtMs < AUTO_COMPACT_COOLDOWN_MS)
  ) {
    return { shouldCompact: false, usagePercent, cacheHitRatio, cacheRisk, reason: 'cooldown' };
  }

  // Protect warm prompt caches from overly aggressive low thresholds unless context is nearing critical.
  if (
    cacheHitRatio >= HIGH_CACHE_HIT_RATIO &&
    settings.autoCompactThreshold < 75 &&
    usagePercent < CRITICAL_CONTEXT_PERCENT
  ) {
    return {
      shouldCompact: false,
      usagePercent,
      cacheHitRatio,
      cacheRisk,
      reason: 'cache_protection_deferred',
    };
  }

  return {
    shouldCompact: true,
    usagePercent,
    cacheHitRatio,
    cacheRisk,
    reason: hasNativeCompact ? 'trigger_native' : 'trigger_fallback',
  };
}
