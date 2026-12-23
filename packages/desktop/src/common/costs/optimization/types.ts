/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type OptimizationScope = 'workplace' | 'organization';

export type OptimizationStrategy =
  | 'smart_limit'
  | 'rtk_filter'
  | 'duplicate_result'
  | 'microcompact'
  | 'context_dedup'
  | 'auto_compact';

export type TokenOptimizationSettings = {
  /** Master switch for centralized token optimization across Workplace and Organization. */
  enabled: boolean;
  /** Number of most-recent tool outputs to preserve during microcompaction. */
  keepRecentToolResults: number;
  /** Context window occupancy percentage (30-95) that triggers automatic compaction. */
  autoCompactThreshold: number;
  /** Protect recent errors, stack traces, and important write/summary results from pruning. */
  protectRecentErrors: boolean;
  /** Show non-intrusive toast notifications when automatic optimization runs. */
  showNotifications: boolean;
  /** Clear outdated tool results where supported. */
  microcompactEnabled: boolean;
  /** Cap verbose command/file tool output before it enters model context. */
  smartToolLimitsEnabled: boolean;
  /** Avoid resending identical tool results within the same session. */
  duplicateDetectionEnabled: boolean;
  /** Automatically trigger native CLI /compact (or summary fallback) at threshold. */
  autoCompactEnabled: boolean;
  /** Rewrite eligible shell commands through RTK (Rust Token Killer) when installed. */
  rtkEnabled: boolean;
};

export const DEFAULT_TOKEN_OPTIMIZATION_SETTINGS: TokenOptimizationSettings = {
  enabled: true,
  keepRecentToolResults: 5,
  autoCompactThreshold: 75,
  protectRecentErrors: true,
  showNotifications: true,
  microcompactEnabled: true,
  smartToolLimitsEnabled: true,
  duplicateDetectionEnabled: true,
  autoCompactEnabled: false,
  rtkEnabled: true,
};

export type TokenOptimizationEvent = {
  id: string;
  timestamp: number;
  scope: OptimizationScope;
  strategy: OptimizationStrategy;
  conversationId?: string;
  runId?: string;
  toolName?: string;
  /** Characters before optimization (when measurable). */
  originalChars: number;
  /** Characters after optimization (when measurable). */
  optimizedChars: number;
  /**
   * Estimated tokens avoided before entering model context.
   * Explicitly separated from provider-billed token counters.
   */
  estimatedTokensSaved: number;
  /** True when the estimate is heuristic (always true for pre-context savings). */
  estimated: true;
  /** Optional short detail (e.g. command rewritten or context percentage). */
  detail?: string;
  /** Whether error/important-result protection altered the optimization behavior. */
  protectedResult?: boolean;
};

export type StrategySavingsBreakdown = {
  strategy: OptimizationStrategy;
  events: number;
  estimatedTokensSaved: number;
  originalChars: number;
  optimizedChars: number;
};

export type TokenSavingsSummary = {
  totalEvents: number;
  estimatedTokensSaved: number;
  workplaceEstimatedTokensSaved: number;
  organizationEstimatedTokensSaved: number;
  workplaceEvents: number;
  organizationEvents: number;
  byStrategy: Record<OptimizationStrategy, StrategySavingsBreakdown>;
  recentEvents: TokenOptimizationEvent[];
};

export type RtkGainSnapshot = {
  totalCommands: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalSavedTokens: number;
};

export type RtkStatus = {
  available: boolean;
  version: string | null;
  binaryPath: string | null;
  checkedAt: number;
  gainSummary?: string | null;
};

export type AutoCompactionDecision = {
  shouldCompact: boolean;
  usagePercent: number;
  cacheHitRatio: number;
  cacheRisk: 'low' | 'moderate' | 'high';
  reason:
    | 'disabled'
    | 'busy'
    | 'no_context_limit'
    | 'below_threshold'
    | 'cooldown'
    | 'cache_protection_deferred'
    | 'trigger_native'
    | 'trigger_fallback';
};

/** Normalize arbitrary persisted settings into valid bounded values. */
export function normalizeTokenOptimizationSettings(
  raw?: Partial<TokenOptimizationSettings> | null
): TokenOptimizationSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_TOKEN_OPTIMIZATION_SETTINGS };
  }
  const keepRecent =
    typeof raw.keepRecentToolResults === 'number' && Number.isFinite(raw.keepRecentToolResults)
      ? Math.max(1, Math.min(25, Math.round(raw.keepRecentToolResults)))
      : DEFAULT_TOKEN_OPTIMIZATION_SETTINGS.keepRecentToolResults;
  const threshold =
    typeof raw.autoCompactThreshold === 'number' && Number.isFinite(raw.autoCompactThreshold)
      ? Math.max(40, Math.min(95, Math.round(raw.autoCompactThreshold)))
      : DEFAULT_TOKEN_OPTIMIZATION_SETTINGS.autoCompactThreshold;

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_TOKEN_OPTIMIZATION_SETTINGS.enabled,
    keepRecentToolResults: keepRecent,
    autoCompactThreshold: threshold,
    protectRecentErrors:
      typeof raw.protectRecentErrors === 'boolean'
        ? raw.protectRecentErrors
        : DEFAULT_TOKEN_OPTIMIZATION_SETTINGS.protectRecentErrors,
    showNotifications:
      typeof raw.showNotifications === 'boolean'
        ? raw.showNotifications
        : DEFAULT_TOKEN_OPTIMIZATION_SETTINGS.showNotifications,
    microcompactEnabled:
      typeof raw.microcompactEnabled === 'boolean'
        ? raw.microcompactEnabled
        : DEFAULT_TOKEN_OPTIMIZATION_SETTINGS.microcompactEnabled,
    smartToolLimitsEnabled:
      typeof raw.smartToolLimitsEnabled === 'boolean'
        ? raw.smartToolLimitsEnabled
        : DEFAULT_TOKEN_OPTIMIZATION_SETTINGS.smartToolLimitsEnabled,
    duplicateDetectionEnabled:
      typeof raw.duplicateDetectionEnabled === 'boolean'
        ? raw.duplicateDetectionEnabled
        : DEFAULT_TOKEN_OPTIMIZATION_SETTINGS.duplicateDetectionEnabled,
    autoCompactEnabled:
      typeof raw.autoCompactEnabled === 'boolean'
        ? raw.autoCompactEnabled
        : DEFAULT_TOKEN_OPTIMIZATION_SETTINGS.autoCompactEnabled,
    rtkEnabled: typeof raw.rtkEnabled === 'boolean' ? raw.rtkEnabled : DEFAULT_TOKEN_OPTIMIZATION_SETTINGS.rtkEnabled,
  };
}
