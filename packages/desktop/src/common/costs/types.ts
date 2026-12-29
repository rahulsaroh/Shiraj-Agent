/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type RunTrigger = 'manual' | 'cron' | 'channel';

export type RunStatus = 'running' | 'completed' | 'failed' | 'paused' | 'waiting';

export type CostUsageMode = 'organization' | 'workplace';

export type CostUsageScope = 'organization' | 'workplace' | 'all';

export type CostPeriodPreset = 'fiveHour' | 'daily' | 'weekly' | 'monthly' | 'all' | 'custom';

export type CostDateRange = {
  startMs: number | null;
  endMs: number | null;
};

export type CostOwner = {
  chat_id?: string;
  chat_title?: string;
  project_id?: string;
  team_id?: string;
  department_id?: string;
  mode?: CostUsageMode;
};

export type RunRecord = CostOwner & {
  id: string;
  trigger: RunTrigger;
  started_at: number;
  ended_at?: number;
  status: RunStatus;
};

export type UsageLedgerEntry = CostOwner & {
  id: string;
  run_id: string;
  turn_id?: string;
  agent_role: string;
  provider: string;
  model: string;
  input_tokens: number | null; // null represents "unknown"
  output_tokens: number | null; // null represents "unknown"
  cached_read_tokens?: number | null;
  cached_write_tokens?: number | null;
  thought_tokens?: number | null;
  estimated_cost: number | null; // null represents "unknown"
  created_at: number;
};

export type BudgetScopeType = 'run' | 'team_daily' | 'department_monthly' | 'org' | 'agent';

export type BudgetRecord = {
  id: string;
  scope_type: BudgetScopeType;
  scope_id: string;
  amount: number;
  created_at: number;
  updated_at: number;
};

export type BudgetEvaluation = {
  allowed: boolean;
  warned: boolean;
  currentSpend: number;
  limit: number;
  ratio: number;
  scopeType: BudgetScopeType;
  scopeId: string;
};

export type SpendThresholdLevel = 'none' | 'normal' | 'warning' | 'critical' | 'exceeded';

export type SpendThresholdStatus = {
  level: SpendThresholdLevel;
  ratio: number;
  percentUsed: number;
  spend: number;
  limit: number | null;
};

export type PriceEntry = {
  inputPricePerM: number; // USD per 1M input tokens
  outputPricePerM: number; // USD per 1M output tokens
  cacheReadPricePerM?: number; // USD per 1M cached read tokens
  cacheWritePricePerM?: number; // USD per 1M cached write tokens
  thoughtPricePerM?: number; // USD per 1M thinking/reasoning tokens
};

export type ModelSpendStats = {
  totalSpend: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  thoughtTokens: number;
  unknownCount: number;
  callCount: number;
};

export type QuotaWindowKey = 'fiveHour' | 'daily' | 'weekly' | 'monthly';

export type QuotaLimits = {
  fiveHour?: number | null;
  daily?: number | null;
  weekly?: number | null;
  monthly?: number | null;
};

export type QuotaWindowStatus = {
  key: QuotaWindowKey;
  usedSpend: number;
  usedTokens: number;
  limit: number | null;
  remaining: number | null;
  remainingPercent: number | null;
  resetAt: number | null;
};

export type PriceTable = Record<string, PriceEntry>;

export type CostAggregationTotals = {
  totalSpend: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  entryCount: number;
  unknownCount: number;
  hasUnknown: boolean;
};

export type CostModeBreakdown = {
  organization: CostAggregationTotals;
  workplace: CostAggregationTotals;
};

export type CostModeClassificationContext = {
  orgConversationIds?: ReadonlySet<string>;
  orgTeamIds?: ReadonlySet<string>;
  orgProjectIds?: ReadonlySet<string>;
  workplaceConversationIds?: ReadonlySet<string>;
  workplaceTeamIds?: ReadonlySet<string>;
  defaultMode?: CostUsageMode;
};

export type CostSummaryQuery = {
  /** Inclusive range start timestamp (epoch ms). Omit or pass null for unbounded start. */
  startMs?: number | null;
  /** Inclusive range end timestamp (epoch ms). Omit or pass null for unbounded end. */
  endMs?: number | null;
  /** Usage scope filter: 'organization' (org-only), 'workplace' (workspace-only), or 'all' (combined + breakdown). */
  scope?: CostUsageScope;
  /** Maximum number of ledger entries returned in `entries` (default 2000). */
  limit?: number;
};

export type CostSummaryResult = {
  scope: CostUsageScope;
  startMs: number | null;
  endMs: number | null;
  totals: CostAggregationTotals;
  byMode: CostModeBreakdown;
  byModel: Record<string, ModelSpendStats>;
  entries: UsageLedgerEntry[];
  runs: RunRecord[];
};
