/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 3: the Organization run token budget.
 *
 * Only explicit per-turn token counters are counted, and only when they arrive
 * on a frame that belongs to the run and turn that asked for the work. A frame
 * reporting context occupancy (`used`) or the agent's cumulative session cost
 * says nothing about what this turn spent, so neither is treated as usage. A
 * turn that reports no counters is recorded as nothing at all — the run is not
 * charged, and no estimate is invented to charge it with.
 *
 * Usage is durable and keyed by (run, turn), so a completion frame that is
 * delivered twice — a reconnect, a replay, a restart mid-dispatch — cannot make
 * one turn count twice.
 */

import crypto from 'node:crypto';
import type { TokenUsageBreakdown, TokenUsageData } from '@/common/config/storage';
import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';
import { orgStorageService } from './orgStorageService';

const logger = createLogger('orgTokenBudget');

/** Operator override (tokens, input+output) for how much one run may spend. */
export const RUN_TOKEN_BUDGET_KEY = 'aionui:org-run-token-budget';

export type TurnTokenCounters = {
  inputTokens: number;
  outputTokens: number;
  cachedReadTokens: number;
  cachedWriteTokens: number;
  cachedTokens: number;
  thoughtTokens: number;
};

type CounterName = keyof TurnTokenCounters;

/** Explicit counter keys, with the aliases providers use for the same number. */
const COUNTER_KEYS: Record<CounterName, readonly string[]> = {
  inputTokens: ['input_tokens', 'prompt_tokens'],
  outputTokens: ['output_tokens', 'completion_tokens'],
  cachedReadTokens: ['cached_read_tokens', 'cache_read_input_tokens'],
  cachedWriteTokens: ['cached_write_tokens', 'cache_creation_input_tokens'],
  cachedTokens: ['cached_tokens', 'cache_tokens'],
  thoughtTokens: ['thought_tokens', 'reasoning_tokens'],
};

function counter(source: Record<string, unknown>, name: CounterName): number | null {
  for (const key of COUNTER_KEYS[name]) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  }
  return null;
}

/**
 * Where a completion frame may carry usage, most specific first: the counters
 * nested under `usage`, then under `_meta`, then the frame data itself.
 */
function usageCandidates(frame: Record<string, unknown>): Record<string, unknown>[] {
  const data = frame.data as Record<string, unknown> | undefined;
  const usage = data?.usage as Record<string, unknown> | undefined;
  const candidates = [usage?._meta, usage, data?._meta, data];
  return candidates.filter(
    (candidate): candidate is Record<string, unknown> =>
      !!candidate && typeof candidate === 'object' && !Array.isArray(candidate)
  );
}

/**
 * The turn's explicit counters, or null when the frame reports none. A payload
 * carrying only context occupancy is not usage: without an input or an output
 * counter there is nothing a budget could charge the run for.
 */
export function turnTokenCountersFromFrame(frame: Record<string, unknown>): TurnTokenCounters | null {
  for (const candidate of usageCandidates(frame)) {
    const inputTokens = counter(candidate, 'inputTokens');
    const outputTokens = counter(candidate, 'outputTokens');
    if (inputTokens === null && outputTokens === null) continue;
    return {
      inputTokens: inputTokens ?? 0,
      outputTokens: outputTokens ?? 0,
      cachedReadTokens: counter(candidate, 'cachedReadTokens') ?? 0,
      cachedWriteTokens: counter(candidate, 'cachedWriteTokens') ?? 0,
      cachedTokens: counter(candidate, 'cachedTokens') ?? 0,
      thoughtTokens: counter(candidate, 'thoughtTokens') ?? 0,
    };
  }
  return null;
}

/** Record a turn's usage. Returns false when that turn was already counted. */
export function recordTurnTokenUsage(
  db: ISqliteDriver,
  runId: string,
  turnId: string,
  counters: TurnTokenCounters
): boolean {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO org_run_token_usage
         (run_id, turn_id, input_tokens, output_tokens, cached_read_tokens, cached_write_tokens, cached_tokens,
          thought_tokens, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      runId,
      turnId,
      counters.inputTokens,
      counters.outputTokens,
      counters.cachedReadTokens,
      counters.cachedWriteTokens,
      counters.cachedTokens,
      counters.thoughtTokens,
      Date.now()
    );
  return result.changes > 0;
}

/** The budget in force, or null when no limit is configured. */
export function readRunTokenBudget(db: ISqliteDriver): number | null {
  const row = db.prepare('SELECT value FROM org_state WHERE key = ?').get(RUN_TOKEN_BUDGET_KEY) as
    | { value: string }
    | undefined;
  const tokens = Number(row?.value);
  return Number.isFinite(tokens) && tokens > 0 ? tokens : null;
}

/** Tokens the run is charged for: the per-turn input and output counters it reported. */
export function getRunTokensSpent(db: ISqliteDriver, runId: string): number {
  const row = db
    .prepare('SELECT COALESCE(SUM(input_tokens + output_tokens), 0) AS total FROM org_run_token_usage WHERE run_id = ?')
    .get(runId) as { total: number } | undefined;
  return Number(row?.total ?? 0);
}

/**
 * Refuse the next model call once the run has spent its budget. A run with no
 * recorded usage is never refused: unproven usage is not spend.
 */
export function assertRunTokenBudget(db: ISqliteDriver, runId: string): void {
  const limit = readRunTokenBudget(db);
  if (limit === null) return;
  const spent = getRunTokensSpent(db, runId);
  if (spent >= limit) {
    throw new Error(
      `Organization run ${runId} has spent ${spent} of its ${limit}-token budget; refusing the next model call.`
    );
  }
}

/**
 * Record the usage a completion frame reports for a turn of `runId`. Best
 * effort: a frame without explicit counters, a frame without a turn id (nothing
 * to attribute the counters to), or a storage failure leaves the run unchanged
 * rather than charging it a guess.
 */
export async function recordTurnUsageFromFrame(
  runId: string,
  turnId: string | null,
  frame: Record<string, unknown>
): Promise<void> {
  const counters = turnTokenCountersFromFrame(frame);
  if (!counters) return;
  if (!turnId) {
    logger.warn(`[orgTokenBudget] Turn of run ${runId} reported usage without a turn id; not counted`);
    return;
  }
  try {
    const db = await orgStorageService.getDriver();
    if (!recordTurnTokenUsage(db, runId, turnId, counters)) {
      logger.info(`[orgTokenBudget] Usage for turn ${turnId} of run ${runId} was already recorded`);
    }
  } catch (err) {
    logger.warn(`[orgTokenBudget] Could not record usage for turn ${turnId} of run ${runId}:`, err);
  }
}

export type ExtractedFrameUsage = {
  usage: TokenUsageData;
  contextLimit?: number;
};

/**
 * Extract UI-ready `TokenUsageData` and optional `contextLimit` from either an
 * `acp_context_usage` frame or a `finish` frame (ACP or Aionrs format).
 */
export function extractTokenUsageFromFrame(frame: Record<string, unknown>): ExtractedFrameUsage | null {
  const data = frame.data as Record<string, unknown> | undefined;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;

  const usageObj =
    data.usage && typeof data.usage === 'object' && !Array.isArray(data.usage)
      ? (data.usage as Record<string, unknown>)
      : data;

  const used =
    typeof usageObj.used === 'number' && Number.isFinite(usageObj.used) && usageObj.used >= 0
      ? usageObj.used
      : undefined;
  const size =
    typeof usageObj.size === 'number' && Number.isFinite(usageObj.size) && usageObj.size > 0
      ? usageObj.size
      : undefined;

  const counters = turnTokenCountersFromFrame(frame);
  const rawTotal =
    typeof usageObj.total_tokens === 'number' && Number.isFinite(usageObj.total_tokens) && usageObj.total_tokens >= 0
      ? usageObj.total_tokens
      : undefined;

  if (used === undefined && !counters && rawTotal === undefined) return null;

  const breakdown: TokenUsageBreakdown = {};
  if (counters) {
    if (counters.inputTokens > 0) breakdown.input_tokens = counters.inputTokens;
    if (counters.outputTokens > 0) breakdown.output_tokens = counters.outputTokens;
    if (counters.cachedReadTokens > 0) breakdown.cached_read_tokens = counters.cachedReadTokens;
    if (counters.cachedWriteTokens > 0) breakdown.cached_write_tokens = counters.cachedWriteTokens;
    if (counters.cachedTokens > 0) breakdown.cached_tokens = counters.cachedTokens;
    if (counters.thoughtTokens > 0) breakdown.thought_tokens = counters.thoughtTokens;
  }

  const totalTokens = used ?? rawTotal ?? (counters ? counters.inputTokens + counters.outputTokens : 0);

  const usage: TokenUsageData = {
    total_tokens: totalTokens,
    ...(used !== undefined ? { context_tokens: used } : {}),
    ...(Object.keys(breakdown).length > 0 ? { breakdown } : {}),
  };

  const rawCost = usageObj.cost as { amount?: unknown; currency?: unknown } | undefined;
  if (rawCost && typeof rawCost.amount === 'number' && Number.isFinite(rawCost.amount) && rawCost.amount >= 0) {
    usage.cost = {
      amount: rawCost.amount,
      currency: typeof rawCost.currency === 'string' && rawCost.currency ? rawCost.currency : 'USD',
    };
  }

  return {
    usage,
    ...(size !== undefined ? { contextLimit: size } : {}),
  };
}

type ContextBlockMap = {
  directory?: string;
  sessionContext?: string;
  delegation?: string;
};

type CachedContextHashes = {
  directory?: string;
  sessionContext?: string;
  delegationSent?: boolean;
};

const MAX_TRACKED_CONVERSATIONS = 500;
const conversationContextHashes = new Map<string, CachedContextHashes>();

function hashBlock(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function setBoundedEntry(conversationId: string, entry: CachedContextHashes): void {
  if (conversationContextHashes.has(conversationId)) {
    conversationContextHashes.delete(conversationId);
  } else if (conversationContextHashes.size >= MAX_TRACKED_CONVERSATIONS) {
    const oldestKey = conversationContextHashes.keys().next().value;
    if (oldestKey !== undefined) conversationContextHashes.delete(oldestKey);
  }
  conversationContextHashes.set(conversationId, entry);
}

/** Reset cached context hashes for a conversation (or all conversations in tests). */
export function clearConversationContextHashes(conversationId?: string): void {
  if (conversationId) conversationContextHashes.delete(conversationId);
  else conversationContextHashes.clear();
}

/**
 * Deduplicate static/unchanged Organization context blocks on reused backend
 * sessions. Full blocks are always sent on a new conversation or whenever a
 * block's content changes, preserving full model quality while avoiding
 * redundant input tokens on warm turns.
 */
export function filterUnchangedContextBlocks(params: {
  conversationId: string;
  createdNewConversation: boolean;
  blocks: ContextBlockMap;
}): {
  directory: string;
  sessionContext: string;
  delegation: string;
  tokensSaved: number;
} {
  const { conversationId, createdNewConversation, blocks } = params;
  const directory = blocks.directory?.trim() ?? '';
  const sessionContext = blocks.sessionContext?.trim() ?? '';
  const delegation = blocks.delegation?.trim() ?? '';

  if (createdNewConversation) {
    const entry: CachedContextHashes = {
      ...(directory ? { directory: hashBlock(directory) } : {}),
      ...(sessionContext ? { sessionContext: hashBlock(sessionContext) } : {}),
      ...(delegation ? { delegationSent: true } : {}),
    };
    setBoundedEntry(conversationId, entry);
    return { directory, sessionContext, delegation, tokensSaved: 0 };
  }

  const prev = conversationContextHashes.get(conversationId) ?? {};
  const next: CachedContextHashes = { ...prev };
  let savedChars = 0;

  let outDirectory = directory;
  if (directory) {
    const dirHash = hashBlock(directory);
    if (prev.directory === dirHash) {
      outDirectory = '';
      savedChars += directory.length;
    } else {
      next.directory = dirHash;
    }
  }

  let outSessionContext = sessionContext;
  if (sessionContext) {
    const ctxHash = hashBlock(sessionContext);
    if (prev.sessionContext === ctxHash) {
      outSessionContext = '';
      savedChars += sessionContext.length;
    } else {
      next.sessionContext = ctxHash;
    }
  }

  let outDelegation = delegation;
  if (delegation) {
    if (prev.delegationSent) {
      outDelegation = '';
      savedChars += delegation.length;
    } else {
      next.delegationSent = true;
    }
  }

  setBoundedEntry(conversationId, next);
  return {
    directory: outDirectory,
    sessionContext: outSessionContext,
    delegation: outDelegation,
    tokensSaved: savedChars > 0 ? Math.ceil(savedChars / 4) : 0,
  };
}
