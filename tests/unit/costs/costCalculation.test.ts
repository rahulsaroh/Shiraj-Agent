/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  DEFAULT_PRICE_TABLE,
  calculateCost,
  estimateUsageCost,
  formatCost,
  formatTokens,
  getCustomPriceEntry,
  hasCustomPriceOverride,
  removeModelPrice,
  resetPriceTableToDefault,
  resolvePriceEntry,
  resolvePricingModel,
  setModelPrice,
  subscribePriceTable,
} from '@/common/costs/priceTable';
import {
  clearCostLedgerForTesting,
  clearUsageHistory,
  getQuotaWindowsStatus,
  getSpendByModel,
  getSpendForRun,
  getSpendForRuns,
  getTotalSpendAllTime,
  recordTokenUsageTurn,
  recordUsage,
  setQuotaLimits,
} from '@/common/costs/costLedgerStore';
import {
  evaluateBudgetThreshold,
  BUDGET_WARN_THRESHOLD,
  BUDGET_HARD_PAUSE_THRESHOLD,
} from '@/common/costs/budgetEvaluator';

describe('Cost Calculation & Unknown Handling', () => {
  it('calculates cost accurately using standard pricing', () => {
    // claude-3-5-sonnet: $3.00 per 1M input, $15.00 per 1M output
    const cost = calculateCost('claude-3-5-sonnet', 100_000, 10_000);
    // (100000 * 3 + 10000 * 15) / 1000000 = (300000 + 150000) / 1000000 = 0.45
    expect(cost).toBe(0.45);
    // V2: locale-aware — default follows system locale (may be ₹ here), explicit opts win
    expect(formatCost(cost, { locale: 'en-US' })).toBe('$0.45');
    expect(formatCost(cost, { locale: 'en-IN' })).toBe('₹0.45');
  });

  it('calculates cost using a custom mocked price table', () => {
    const mockTable = {
      'custom-llm': { inputPricePerM: 5.0, outputPricePerM: 20.0 },
      default: { inputPricePerM: 1.0, outputPricePerM: 2.0 },
    };
    const cost = calculateCost('custom-llm', 200_000, 50_000, mockTable);
    // (200000 * 5 + 50000 * 20) / 1000000 = (1000000 + 1000000) / 1000000 = 2.0
    expect(cost).toBe(2.0);
    expect(formatCost(cost, { locale: 'en-US' })).toBe('$2.00');
  });

  it('records unknown when external CLI agent does not report usage, never inventing numbers', () => {
    expect(calculateCost('external-cli-agent', null, null)).toBeNull();
    expect(calculateCost('external-cli-agent', undefined, undefined)).toBeNull();
    expect(calculateCost('external-cli-agent', 1000, null)).toBeNull();
    expect(calculateCost('external-cli-agent', null, 500)).toBeNull();
  });

  it('displays unknown usage as "unknown", never zero', () => {
    expect(formatCost(null)).toBe('unknown');
    expect(formatCost(undefined)).toBe('unknown');
    expect(formatTokens(null)).toBe('unknown');
    expect(formatTokens(undefined)).toBe('unknown');

    // Make sure real zero is distinct from unknown
    expect(formatCost(0, { locale: 'en-US' })).toBe('$0.00');
    expect(formatTokens(0)).toBe('0');
  });
});

describe('Budget Thresholds', () => {
  it('allows execution when spend is below 80%', () => {
    const evalResult = evaluateBudgetThreshold('run', 'run_1', 75, 100);
    expect(evalResult.allowed).toBe(true);
    expect(evalResult.warned).toBe(false);
    expect(evalResult.ratio).toBe(0.75);
  });

  it('warns at 80% budget threshold', () => {
    const evalResult = evaluateBudgetThreshold('run', 'run_1', 80, 100);
    expect(evalResult.allowed).toBe(true);
    expect(evalResult.warned).toBe(true);
    expect(evalResult.ratio).toBe(0.8);
  });

  it('warns between 80% and 100%', () => {
    const evalResult = evaluateBudgetThreshold('team_daily', 'team_alpha', 95, 100);
    expect(evalResult.allowed).toBe(true);
    expect(evalResult.warned).toBe(true);
    expect(evalResult.ratio).toBe(0.95);
  });

  it('hard-pauses at exactly 100% budget threshold', () => {
    const evalResult = evaluateBudgetThreshold('team_daily', 'team_alpha', 100, 100);
    expect(evalResult.allowed).toBe(false);
    expect(evalResult.warned).toBe(false);
    expect(evalResult.ratio).toBe(1.0);
  });

  it('hard-pauses when exceeding 100% budget', () => {
    const evalResult = evaluateBudgetThreshold('department_monthly', 'dept_eng', 105, 100);
    expect(evalResult.allowed).toBe(false);
    expect(evalResult.ratio).toBe(1.05);
  });
});

describe('Model-Aware Estimation & Turn Deduplication', () => {
  beforeEach(() => {
    clearCostLedgerForTesting();
  });

  it('matches display model labels and longest specific model keys', () => {
    const neon = resolvePriceEntry('Gemini Neon (Medium)');
    expect(neon.inputPricePerM).toBe(3.0);
    expect(neon.outputPricePerM).toBe(15.0);

    const flashLite = resolvePriceEntry('gemini-2.5-flash-lite-preview');
    expect(flashLite.inputPricePerM).toBe(0.1);
  });

  it.each([
    'gemini-4-hydrogen',
    'Gemini 4 Hydrogen (Medium)',
    'google/gemini-4-hydrogen-sonar',
    'hydrogen-low',
    'gemini-helium',
    'google/gemini-4-helium-high',
    'Helium (Minimal)',
  ])('calculates standard Gemini pricing for %s', (model) => {
    expect(
      calculateCost(model, 1_000_000, 1_000_000, undefined, {
        cachedReadTokens: 1_000_000,
        thoughtTokens: 1_000_000,
      })
    ).toBe(16.575);
  });

  it.each([
    ['google/gemini-4-neon', 18],
    ['antigravity::gemini-4-neon-high', 18],
    ['gemini-4.0-neon-high', 18],
    ['MODEL_GEMINI_4_NEON_HIGH', 18],
    ['gemini-pro-orchestrator-neon', 18],
    ['Orchestrator (Neon)', 18],
    ['gemini-4-carbon-high', 24],
    ['Orchestrator (Carbon)', 24],
    ['Gemini 4 Argon', 24],
    ['gemini-titanium', 36],
  ] as const)('uses current standard rates for %s', (model, expected) => {
    expect(calculateCost(model, 1_000_000, 1_000_000)).toBe(expected);
  });

  it('falls back from opaque or placeholder model IDs to matching display names', () => {
    expect(resolvePricingModel(['MODEL_PLACEHOLDER_M37', 'Gemini Neon (High)'])).toBe('Gemini Neon (High)');
    expect(resolvePricingModel(['default', 'Gemini Neon (High)'])).toBe('Gemini Neon (High)');
    expect(resolvePricingModel(['gemini-4-neon-high', 'Gemini Neon (High)'])).toBe('gemini-4-neon-high');
    const resolved = resolvePriceEntry(resolvePricingModel(['MODEL_PLACEHOLDER_M37', 'Gemini Neon (High)']));
    expect(resolved.inputPricePerM).toBe(3.0);
    expect(resolved.outputPricePerM).toBe(15.0);
  });

  it('respects an explicitly configured model price', () => {
    expect(
      calculateCost('gemini-4-hydrogen', 1_000_000, 1_000_000, {
        'gemini-4-hydrogen': { inputPricePerM: 0.75, outputPricePerM: 3.75 },
      })
    ).toBe(4.5);
  });

  it('estimates cost including cache read and thinking tokens', () => {
    const est = estimateUsageCost('Gemini Neon (Medium)', {
      total_tokens: 1_011_000,
      breakdown: {
        input_tokens: 10_000,
        output_tokens: 1_000,
        cached_read_tokens: 1_000_000,
        thought_tokens: 2_000,
      },
    });
    expect(est).not.toBeNull();
    expect(est?.estimated).toBe(true);
    // input: 0.03 + output: 0.015 + cacheRead: 0.15 + thought: 0.03 = 0.225
    expect(est?.amount).toBeCloseTo(0.225, 5);
  });

  it('preserves explicitly reported zero cost from provider', () => {
    const est = estimateUsageCost('gpt-4o', {
      total_tokens: 5_000,
      cost: { amount: 0, currency: 'USD' },
    });
    expect(est).toEqual({ amount: 0, currency: 'USD', estimated: false });
  });

  it('applies explicit non-zero custom pricing on a free-tier model even when provider reports $0', () => {
    const est = estimateUsageCost(
      'Kilo Code Account (user@example.com):kilo-auto/free',
      {
        total_tokens: 1_000_000,
        cost: { amount: 0, currency: 'USD' },
        breakdown: { input_tokens: 500_000, output_tokens: 500_000 },
      },
      {
        'kilo-auto/free': { inputPricePerM: 1.0, outputPricePerM: 2.0 },
      }
    );
    expect(est).toEqual({ amount: 1.5, currency: 'USD', estimated: true });
  });

  it.each(['gpt-6.3-astra', 'GPT-6.3 Astra', 'Astra 6.3', 'openai/gpt-6.3-astra', 'codex::gpt-6.3-astra'])(
    'prices %s at 8 USD/M input and 40 USD/M output',
    (model) => {
      const entry = resolvePriceEntry(model);
      expect(entry.inputPricePerM).toBe(8.0);
      expect(entry.outputPricePerM).toBe(40.0);
      expect(entry.cacheReadPricePerM).toBe(0.4);
      expect(calculateCost(model, 1_000_000, 1_000_000)).toBe(48.0);
    }
  );

  it.each([
    ['gpt-6.2-sol', 2.0, 10.0],
    ['gpt-6.1-terra', 1.0, 5.0],
    ['gpt-6-luna', 0.1, 0.5],
    ['claude-fable-5-2', 8.0, 40.0],
    ['claude-opus-5-6', 4.0, 20.0],
    ['claude-sonnet-5-6', 2.0, 10.0],
    ['claude-haiku-5-5', 0.1, 0.5],
    ['minimax/minimax-m3.1-flash', 0.15, 0.6],
    ['deepseek/deepseek-v4.1-flash-1214', 0.15, 0.6],
    ['qwen/qwen4-35b-a3b', 0.06, 0.36],
    ['gemini-nano-banana-3', 0.5, 30.0],
    ['z-ai/glm-5.3', 1.4, 4.4],
    ['glm-5.3-flashx', 0.37, 1.25],
    ['glm-5.3-flash', 0.15, 0.5],
    ['kimi-k3.1-pro', 2.0, 10.0],
    ['grok-4.7', 2.0, 6.0],
    ['mistral-large-4', 1.5, 4.5],
  ] as const)('resolves December 2026 pricing for %s', (model, expectedIn, expectedOut) => {
    const entry = resolvePriceEntry(model);
    expect(entry.inputPricePerM).toBe(expectedIn);
    expect(entry.outputPricePerM).toBe(expectedOut);
  });

  it.each([
    'kilo-auto/free',
    'kilo/auto-free',
    'Kilo Code Account (user@example.com):kilo-auto/free',
    'upstage/solar-mini-4-5-free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'openrouter/free',
    'z-ai/glm-5.3:free',
    'deepseek/deepseek-r1:free',
    'meta-llama/llama-3.3-70b-instruct:free',
  ])('prices free-tier model %s at $0.00', (model) => {
    const entry = resolvePriceEntry(model);
    expect(entry.inputPricePerM).toBe(0);
    expect(entry.outputPricePerM).toBe(0);
    const est = estimateUsageCost(model, {
      total_tokens: 100_000,
      breakdown: { input_tokens: 90_000, output_tokens: 10_000 },
    });
    expect(est).toEqual({ amount: 0, currency: 'USD', estimated: false });
  });

  it('resolves account-prefixed and provider-prefixed models (OmniRoute / OpenRouter / Model Hub)', () => {
    expect(resolvePriceEntry('OmniRoute:anthropic/claude-sonnet-4.5').inputPricePerM).toBe(3.0);
    expect(resolvePriceEntry('OmniRoute:anthropic/claude-sonnet-4.5').outputPricePerM).toBe(15.0);
    expect(resolvePriceEntry('My Account:openai/gpt-5').inputPricePerM).toBe(1.25);
    expect(resolvePriceEntry('deepseek/deepseek-chat').inputPricePerM).toBe(0.27);
    expect(resolvePriceEntry('qwen/qwen3-coder').inputPricePerM).toBe(0.3);
    expect(resolvePriceEntry('x-ai/grok-3').inputPricePerM).toBe(3.0);
    // Short keys like o1/o3 should not falsely match unrelated model names
    expect(resolvePriceEntry('custom-proto1').inputPricePerM).toBe(1.0);
  });

  it('does not estimate spend from Antigravity context occupancy', () => {
    const usage = { total_tokens: 53_876, context_tokens: 53_876, breakdown: { input_tokens: 0, output_tokens: 0 } };
    expect(estimateUsageCost('gemini-4-neon-high', usage)).toBeNull();
    expect(
      recordTokenUsageTurn({
        conversationId: 'context-only',
        provider: 'antigravity',
        model: 'gemini-4-neon-high',
        usage,
      })
    ).toBeNull();
  });

  it('records Hydrogen usage at its standard rate in the spending ledger', () => {
    recordTokenUsageTurn({
      conversationId: 'hydrogen-chat',
      turnId: 'hydrogen-turn',
      provider: 'google',
      model: 'gemini-4-hydrogen-sonar',
      usage: { total_tokens: 110_000, breakdown: { input_tokens: 100_000, output_tokens: 10_000 } },
    });

    expect(getSpendForRun('hydrogen-chat').totalSpend).toBe(0.225);
  });

  it('deduplicates turn usage by conversationId + turnId and aggregates by model', () => {
    recordTokenUsageTurn({
      conversationId: 'conv-1',
      turnId: 'msg-1',
      provider: 'acp',
      model: 'claude-sonnet-4',
      usage: {
        total_tokens: 10_000,
        breakdown: { input_tokens: 8_000, output_tokens: 2_000 },
      },
    });
    // Second update for the same turn should replace in place, not double-count
    recordTokenUsageTurn({
      conversationId: 'conv-1',
      turnId: 'msg-1',
      provider: 'acp',
      model: 'claude-sonnet-4',
      usage: {
        total_tokens: 12_000,
        breakdown: { input_tokens: 10_000, output_tokens: 2_000, cached_read_tokens: 5_000 },
      },
    });

    const runSpend = getSpendForRun('conv-1');
    expect(runSpend.entryCount).toBe(1);
    expect(runSpend.totalInputTokens).toBe(10_000);
    expect(runSpend.totalOutputTokens).toBe(2_000);
    expect(runSpend.totalCachedTokens).toBe(5_000);

    const byModel = getSpendByModel();
    expect(byModel['claude-sonnet-4'].callCount).toBe(1);
    expect(byModel['claude-sonnet-4'].cachedTokens).toBe(5_000);

    const allTime = getTotalSpendAllTime();
    expect(allTime.entryCount).toBe(1);
    expect(allTime.totalSpend).toBeGreaterThan(0);

    clearUsageHistory();
    expect(getTotalSpendAllTime().entryCount).toBe(0);
    expect(getSpendForRun('conv-1').totalSpend).toBe(0);
  });

  it('aggregates spend across multiple team member conversations via getSpendForRuns', () => {
    recordTokenUsageTurn({
      conversationId: 'team-leader',
      turnId: 'm1',
      provider: 'acp',
      model: 'claude-sonnet-4',
      usage: { total_tokens: 100_000, breakdown: { input_tokens: 90_000, output_tokens: 10_000 } },
    });
    recordTokenUsageTurn({
      conversationId: 'team-member-2',
      turnId: 'm2',
      provider: 'acp',
      model: 'gemini-2.5-flash',
      usage: { total_tokens: 50_000, breakdown: { input_tokens: 40_000, output_tokens: 10_000 } },
    });

    const leaderSpend = getSpendForRun('team-leader').totalSpend;
    const memberSpend = getSpendForRun('team-member-2').totalSpend;
    const combined = getSpendForRuns(['team-leader', 'team-member-2', 'team-member-empty']);

    expect(combined.entryCount).toBe(2);
    expect(combined.totalInputTokens).toBe(130_000);
    expect(combined.totalOutputTokens).toBe(20_000);
    expect(combined.totalSpend).toBeCloseTo(leaderSpend + memberSpend, 6);
  });

  it('computes 5h, daily, weekly, and monthly remaining quota windows accurately', () => {
    const now = new Date('2026-12-20T15:00:00.000Z').getTime();
    const twoHoursAgo = now - 2 * 60 * 60 * 1000;
    const tenHoursAgo = now - 10 * 60 * 60 * 1000; // same day, outside 5h
    const threeDaysAgo = now - 3 * 24 * 60 * 60 * 1000; // inside weekly & monthly

    recordUsage({
      run_id: 'r1',
      agent_role: 'assistant',
      provider: 'acp',
      model: 'gpt-4o',
      input_tokens: 1000,
      output_tokens: 500,
      estimated_cost: 2.0,
      created_at: twoHoursAgo,
    });
    recordUsage({
      run_id: 'r1',
      agent_role: 'assistant',
      provider: 'acp',
      model: 'gpt-4o',
      input_tokens: 1000,
      output_tokens: 500,
      estimated_cost: 3.0,
      created_at: tenHoursAgo,
    });
    recordUsage({
      run_id: 'r2',
      agent_role: 'assistant',
      provider: 'acp',
      model: 'gpt-4o',
      input_tokens: 1000,
      output_tokens: 500,
      estimated_cost: 5.0,
      created_at: threeDaysAgo,
    });

    setQuotaLimits({ fiveHour: 10, daily: 20, weekly: 50, monthly: 100 });
    const windows = Object.fromEntries(getQuotaWindowsStatus(now).map((w) => [w.key, w]));

    expect(windows.fiveHour.usedSpend).toBe(2);
    expect(windows.fiveHour.remaining).toBe(8);
    expect(windows.fiveHour.remainingPercent).toBe(80);
    expect(windows.fiveHour.resetAt).toBe(twoHoursAgo + 5 * 60 * 60 * 1000);

    expect(windows.daily.usedSpend).toBe(5);
    expect(windows.daily.remaining).toBe(15);
    expect(windows.daily.remainingPercent).toBe(75);

    expect(windows.weekly.usedSpend).toBe(10);
    expect(windows.weekly.remaining).toBe(40);
    expect(windows.weekly.remainingPercent).toBe(80);

    expect(windows.monthly.usedSpend).toBe(10);
    expect(windows.monthly.remaining).toBe(90);
    expect(windows.monthly.remainingPercent).toBe(90);
  });
});

describe('Custom Model Price Overrides', () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    });
    resetPriceTableToDefault();
  });

  it('sets, overrides, notifies subscribers, and removes custom model prices', () => {
    const listener = vi.fn();
    const unsub = subscribePriceTable(listener);

    // Override a built-in model
    setModelPrice('gpt-4o', { inputPricePerM: 9.0, outputPricePerM: 27.0, cacheReadPricePerM: 1.5 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(hasCustomPriceOverride('gpt-4o')).toBe(true);
    expect(getCustomPriceEntry('gpt-4o')).toEqual({
      inputPricePerM: 9.0,
      outputPricePerM: 27.0,
      cacheReadPricePerM: 1.5,
    });
    expect(calculateCost('gpt-4o', 1_000_000, 1_000_000)).toBe(36.0);

    // Add a custom-only model with negative input sanitized to 0
    setModelPrice('my-local-model', { inputPricePerM: -2, outputPricePerM: 4.0 });
    expect(listener).toHaveBeenCalledTimes(2);
    expect(hasCustomPriceOverride('my-local-model')).toBe(true);
    expect(resolvePriceEntry('my-local-model')).toEqual({ inputPricePerM: 0, outputPricePerM: 4.0 });
    expect(calculateCost('my-local-model', 500_000, 250_000)).toBe(1.0);

    // Removing built-in override restores default price
    removeModelPrice('gpt-4o');
    expect(hasCustomPriceOverride('gpt-4o')).toBe(false);
    expect(resolvePriceEntry('gpt-4o')).toEqual(DEFAULT_PRICE_TABLE['gpt-4o']);

    // Removing custom-only model deletes it
    removeModelPrice('my-local-model');
    expect(hasCustomPriceOverride('my-local-model')).toBe(false);
    expect(getCustomPriceEntry('my-local-model')).toBeNull();

    unsub();
    vi.unstubAllGlobals();
  });
});
