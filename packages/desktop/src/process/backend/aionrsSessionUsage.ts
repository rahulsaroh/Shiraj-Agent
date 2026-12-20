/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { TokenUsageBreakdown, TokenUsageData } from '@/common/config/storage';
import { getDataPath } from '@process/utils';

const SAFE_CONVERSATION_ID = /^[a-zA-Z0-9._-]+$/;

type RawAionrsTotalUsage = {
  input_tokens?: unknown;
  output_tokens?: unknown;
  cache_creation_tokens?: unknown;
  cache_read_tokens?: unknown;
  cached_tokens?: unknown;
  thought_tokens?: unknown;
  reasoning_tokens?: unknown;
};

type RawAionrsContextState = {
  context_usage?: unknown;
  source?: unknown;
};

type RawAionrsSessionState = {
  id?: unknown;
  provider?: unknown;
  model?: unknown;
  total_usage?: RawAionrsTotalUsage;
  context_state?: RawAionrsContextState;
};

export type AionrsSessionUsageSnapshot = {
  conversationId: string;
  provider?: string;
  model?: string;
  resolvedModel?: string;
  usage: TokenUsageData;
  contextSource?: string;
};

const toNonNegativeInt = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.floor(value);
};

/**
 * Normalize an aionrs session `state.json` payload into UI-ready `TokenUsageData`.
 *
 * OpenAI-compatible providers report `prompt_tokens` inclusive of cached prompt
 * tokens, whereas Anthropic native reports uncached `input_tokens` separately
 * from `cache_read_input_tokens`. Normalizing to uncached input + cache read +
 * cache write + output ensures `total_tokens` and cost estimation match actual
 * provider billing without double-charging cached tokens.
 */
export function normalizeAionrsStateUsage(
  raw: unknown,
  conversationId: string,
  resolvedModel?: string
): AionrsSessionUsageSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const state = raw as RawAionrsSessionState;
  const provider = typeof state.provider === 'string' && state.provider.trim() ? state.provider.trim() : undefined;
  const model = typeof state.model === 'string' && state.model.trim() ? state.model.trim() : undefined;
  const totalUsage = state.total_usage;
  const contextState = state.context_state;

  const rawInput = toNonNegativeInt(totalUsage?.input_tokens);
  const rawOutput = toNonNegativeInt(totalUsage?.output_tokens);
  const cacheWrite = toNonNegativeInt(totalUsage?.cache_creation_tokens);
  const cacheRead = toNonNegativeInt(totalUsage?.cache_read_tokens ?? totalUsage?.cached_tokens);
  const thought = toNonNegativeInt(totalUsage?.thought_tokens ?? totalUsage?.reasoning_tokens);
  const contextUsage = toNonNegativeInt(contextState?.context_usage);
  const contextSource = typeof contextState?.source === 'string' ? contextState.source : undefined;

  const isAnthropic = provider?.toLowerCase().includes('anthropic') ?? false;
  // OpenAI-compatible `input_tokens` (= prompt_tokens) already includes cache_read_tokens.
  const uncachedInput = !isAnthropic && cacheRead > 0 && rawInput >= cacheRead ? rawInput - cacheRead : rawInput;
  const totalTokens = uncachedInput + rawOutput + cacheRead + cacheWrite + thought;

  if (totalTokens > 0) {
    const breakdown: TokenUsageBreakdown = {
      input_tokens: uncachedInput,
      output_tokens: rawOutput,
      ...(cacheRead > 0 ? { cached_read_tokens: cacheRead } : {}),
      ...(cacheWrite > 0 ? { cached_write_tokens: cacheWrite } : {}),
      ...(thought > 0 ? { thought_tokens: thought } : {}),
    };

    return {
      conversationId,
      ...(provider ? { provider } : {}),
      ...(model ? { model } : {}),
      ...(resolvedModel ? { resolvedModel } : {}),
      ...(contextSource ? { contextSource } : {}),
      usage: {
        total_tokens: totalTokens,
        ...(contextUsage > 0 ? { context_tokens: contextUsage } : {}),
        breakdown,
      },
    };
  }

  // Only surface context-only occupancy when the provider reported it directly,
  // avoiding phantom counts on unused `local_projected` sessions.
  if (contextUsage > 0 && contextSource === 'provider_exact') {
    return {
      conversationId,
      ...(provider ? { provider } : {}),
      ...(model ? { model } : {}),
      ...(resolvedModel ? { resolvedModel } : {}),
      contextSource,
      usage: {
        total_tokens: contextUsage,
        context_tokens: contextUsage,
      },
    };
  }

  return null;
}

/**
 * Compute per-turn token usage delta between a current cumulative `state.json`
 * snapshot and the baseline captured before the turn started.
 */
export function computeAionrsUsageDelta(
  current: TokenUsageData,
  baseline: TokenUsageData | null | undefined
): TokenUsageData | null {
  const curB = current.breakdown;
  const baseB = baseline?.breakdown;

  if (!baseline || baseline.total_tokens <= 0) {
    return current.total_tokens > 0 ? current : null;
  }

  if (curB) {
    const input = Math.max(0, (curB.input_tokens ?? 0) - (baseB?.input_tokens ?? 0));
    const output = Math.max(0, (curB.output_tokens ?? 0) - (baseB?.output_tokens ?? 0));
    const cacheRead = Math.max(
      0,
      (curB.cached_read_tokens ?? curB.cached_tokens ?? 0) - (baseB?.cached_read_tokens ?? baseB?.cached_tokens ?? 0)
    );
    const cacheWrite = Math.max(0, (curB.cached_write_tokens ?? 0) - (baseB?.cached_write_tokens ?? 0));
    const thought = Math.max(0, (curB.thought_tokens ?? 0) - (baseB?.thought_tokens ?? 0));
    const total = input + output + cacheRead + cacheWrite + thought;
    if (total <= 0) {
      return null;
    }

    const breakdown: TokenUsageBreakdown = {
      input_tokens: input,
      output_tokens: output,
      ...(cacheRead > 0 ? { cached_read_tokens: cacheRead } : {}),
      ...(cacheWrite > 0 ? { cached_write_tokens: cacheWrite } : {}),
      ...(thought > 0 ? { thought_tokens: thought } : {}),
    };

    return {
      total_tokens: total,
      ...(typeof current.context_tokens === 'number' && current.context_tokens > 0
        ? { context_tokens: current.context_tokens }
        : {}),
      breakdown,
    };
  }

  const totalDelta = Math.max(0, current.total_tokens - baseline.total_tokens);
  if (totalDelta <= 0) {
    return null;
  }
  return {
    total_tokens: totalDelta,
    ...(typeof current.context_tokens === 'number' && current.context_tokens > 0
      ? { context_tokens: current.context_tokens }
      : {}),
  };
}

/**
 * Read provider-exact cumulative token usage from aionrs's session state file
 * (`<dataDir>/aionrs-sessions/sessions/<conversationId>/state.json`).
 */
export async function readAionrsSessionUsage(
  conversationId: string,
  options?: {
    dataDir?: string;
    resolveModel?: (model: string) => string | undefined;
  }
): Promise<AionrsSessionUsageSnapshot | null> {
  if (!conversationId || !SAFE_CONVERSATION_ID.test(conversationId)) {
    return null;
  }

  const dataDir = options?.dataDir ?? getDataPath();
  const statePath = path.join(dataDir, 'aionrs-sessions', 'sessions', conversationId, 'state.json');

  let rawText: string;
  try {
    rawText = await fs.readFile(statePath, 'utf-8');
  } catch {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    // File may be mid-write by aionrs; caller will retry on next poll/finish.
    return null;
  }

  const rawModel =
    parsed &&
    typeof parsed === 'object' &&
    'model' in parsed &&
    typeof (parsed as { model?: unknown }).model === 'string'
      ? (parsed as { model: string }).model
      : undefined;
  const resolvedModel = rawModel && options?.resolveModel ? options.resolveModel(rawModel) : undefined;

  return normalizeAionrsStateUsage(parsed, conversationId, resolvedModel);
}
