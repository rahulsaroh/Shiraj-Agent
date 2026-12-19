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
