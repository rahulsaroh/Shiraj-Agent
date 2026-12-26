/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  aggregateCostSummary,
  classifyEntryMode,
  resolveCostPeriodRange,
  validateCostRange,
} from '@/common/costs/costAggregation';
import type { RunRecord, UsageLedgerEntry } from '@/common/costs/types';

const makeEntry = (overrides: Partial<UsageLedgerEntry> = {}): UsageLedgerEntry => ({
  id: 'e1',
  run_id: 'r1',
  agent_role: 'assistant',
  provider: 'openai',
  model: 'gpt-4o',
  input_tokens: 1000,
  output_tokens: 500,
  cached_read_tokens: 200,
  cached_write_tokens: 0,
  thought_tokens: 100,
  estimated_cost: 0.25,
  created_at: 1_700_000_000_000,
  ...overrides,
});

describe('validateCostRange', () => {
  it('accepts valid inclusive ranges including exact point timestamps', () => {
    expect(validateCostRange(1000, 2000)).toEqual({ valid: true, startMs: 1000, endMs: 2000 });
    expect(validateCostRange(1000, 1000)).toEqual({ valid: true, startMs: 1000, endMs: 1000 });
    expect(validateCostRange(null, null)).toEqual({ valid: true, startMs: null, endMs: null });
  });

  it('rejects inverted or non-finite timestamps', () => {
    expect(validateCostRange(2000, 1000).valid).toBe(false);
    expect(validateCostRange(-1, 1000).valid).toBe(false);
    expect(validateCostRange(Number.NaN, 1000).valid).toBe(false);
  });
});

describe('resolveCostPeriodRange', () => {
  const fixedNow = new Date(2026, 4, 15, 14, 30, 0, 0).getTime();

  it('computes rolling fiveHour and weekly windows from nowMs', () => {
    expect(resolveCostPeriodRange('fiveHour', null, fixedNow)).toEqual({
      startMs: fixedNow - 5 * 60 * 60 * 1000,
      endMs: fixedNow,
    });
    expect(resolveCostPeriodRange('weekly', null, fixedNow)).toEqual({
      startMs: fixedNow - 7 * 24 * 60 * 60 * 1000,
      endMs: fixedNow,
    });
  });

  it('computes calendar daily and monthly windows from local boundaries', () => {
    const startOfDay = new Date(2026, 4, 15, 0, 0, 0, 0).getTime();
    const startOfMonth = new Date(2026, 4, 1, 0, 0, 0, 0).getTime();

    expect(resolveCostPeriodRange('daily', null, fixedNow)).toEqual({ startMs: startOfDay, endMs: fixedNow });
    expect(resolveCostPeriodRange('monthly', null, fixedNow)).toEqual({ startMs: startOfMonth, endMs: fixedNow });
  });

  it('returns unbounded bounds for all and preserves custom bounds', () => {
    expect(resolveCostPeriodRange('all', null, fixedNow)).toEqual({ startMs: null, endMs: null });
    expect(resolveCostPeriodRange('custom', { startMs: 10_000, endMs: 25_000 }, fixedNow)).toEqual({
      startMs: 10_000,
      endMs: 25_000,
    });
  });

  it('normalizes non-finite custom bounds to null', () => {
    expect(resolveCostPeriodRange('custom', { startMs: Number.NaN, endMs: Number.POSITIVE_INFINITY })).toEqual({
      startMs: null,
      endMs: null,
    });
  });
});

describe('classifyEntryMode', () => {
  it('prefers explicit entry.mode and falls back to run.mode', () => {
    const entry = makeEntry({ mode: 'workplace', department_id: 'dept-1' });
    expect(classifyEntryMode(entry)).toBe('workplace');

    const run: RunRecord = { id: 'r1', trigger: 'manual', started_at: 100, status: 'running', mode: 'organization' };
    expect(classifyEntryMode(makeEntry({ mode: undefined }), run)).toBe('organization');
  });

  it('uses relational context IDs and structural org fields when mode is absent', () => {
    const ctx = {
      orgConversationIds: new Set(['conv-org']),
      workplaceConversationIds: new Set(['conv-wp']),
      orgTeamIds: new Set(['team-org']),
      workplaceTeamIds: new Set(['team-wp']),
    };

    expect(classifyEntryMode(makeEntry({ run_id: 'conv-org' }), undefined, ctx)).toBe('organization');
    expect(classifyEntryMode(makeEntry({ run_id: 'conv-wp' }), undefined, ctx)).toBe('workplace');
    expect(classifyEntryMode(makeEntry({ department_id: 'dept-1' }), undefined, ctx)).toBe('organization');
  });

  it('defaults unattributed entries to workplace unless defaultMode is overridden', () => {
    expect(classifyEntryMode(makeEntry())).toBe('workplace');
    expect(classifyEntryMode(makeEntry(), undefined, { defaultMode: 'organization' })).toBe('organization');
  });
});

describe('aggregateCostSummary', () => {
  const t1 = Date.UTC(2026, 4, 10, 9, 0, 0);
  const t2 = Date.UTC(2026, 4, 10, 12, 30, 0);
  const t3 = Date.UTC(2026, 4, 10, 16, 45, 0);
  const t4 = Date.UTC(2026, 4, 11, 8, 0, 0);

  const sampleEntries: UsageLedgerEntry[] = [
    makeEntry({
      id: 'org-early',
      run_id: 'run-org-1',
      mode: 'organization',
      model: 'claude-sonnet',
      input_tokens: 1000,
      output_tokens: 500,
      cached_read_tokens: 100,
      thought_tokens: 50,
      estimated_cost: 0.4,
      created_at: t1,
    }),
    makeEntry({
      id: 'org-mid',
      run_id: 'run-org-2',
      mode: 'organization',
      model: 'gemini-pro',
      input_tokens: 2000,
      output_tokens: 1000,
      cached_read_tokens: 0,
      thought_tokens: 0,
      estimated_cost: 0.6,
      created_at: t2,
    }),
    makeEntry({
      id: 'wp-mid',
      run_id: 'run-wp-1',
      mode: 'workplace',
      model: 'gpt-4o',
      input_tokens: 4000,
      output_tokens: 1000,
      cached_read_tokens: 500,
      thought_tokens: 200,
      estimated_cost: 1.25,
      created_at: t3,
    }),
    makeEntry({
      id: 'wp-late',
      run_id: 'run-wp-2',
      mode: 'workplace',
      model: 'gpt-4o',
      input_tokens: 500,
      output_tokens: 250,
      cached_read_tokens: 0,
      thought_tokens: 0,
      estimated_cost: 0.15,
      created_at: t4,
    }),
  ];

  it('filters entries inclusively by arbitrary [startMs, endMs] date and time bounds', () => {
    const result = aggregateCostSummary(sampleEntries, [], {
      startMs: t2,
      endMs: t3,
      scope: 'all',
    });

    expect(result.entries.map((e) => e.id)).toEqual(['wp-mid', 'org-mid']);
    expect(result.totals.totalSpend).toBe(1.85);
    expect(result.totals.totalTokens).toBe(3000 + 5700);
  });

  it('scopes to organization-only without leaking workplace usage', () => {
    const result = aggregateCostSummary(sampleEntries, [], {
      startMs: t1,
      endMs: t4,
      scope: 'organization',
    });

    expect(result.totals.totalSpend).toBe(1.0);
    expect(result.byMode.organization.totalSpend).toBe(1.0);
    expect(result.byMode.workplace.entryCount).toBe(0);
    expect(result.byMode.workplace.totalSpend).toBe(0);
  });

  it('combines organization and workplace totals under scope all with exact per-mode breakdown', () => {
    const result = aggregateCostSummary(sampleEntries, [], {
      startMs: t1,
      endMs: t4,
      scope: 'all',
    });

    expect(result.byMode.organization.totalSpend).toBe(1.0);
    expect(result.byMode.workplace.totalSpend).toBe(1.4);
    expect(result.totals.totalSpend).toBe(2.4);
    expect(result.totals.totalTokens).toBe(
      result.byMode.organization.totalTokens + result.byMode.workplace.totalTokens
    );
  });

  it('deduplicates entries by ID while preserving metadata and tracks unpriced calls', () => {
    const entries: UsageLedgerEntry[] = [
      makeEntry({ id: 'dup-1', mode: 'organization', estimated_cost: 0.5, cached_read_tokens: 300 }),
      makeEntry({ id: 'dup-1', mode: 'organization', estimated_cost: 0.5, cached_read_tokens: null }),
      makeEntry({
        id: 'unpriced',
        mode: 'workplace',
        input_tokens: null,
        output_tokens: null,
        cached_read_tokens: null,
        thought_tokens: null,
        estimated_cost: null,
      }),
    ];

    const result = aggregateCostSummary(entries, [], { scope: 'all' });

    expect(result.totals.entryCount).toBe(2);
    expect(result.totals.totalSpend).toBe(0.5);
    expect(result.totals.cachedTokens).toBe(300);
    expect(result.totals.unknownCount).toBe(1);
    expect(result.totals.hasUnknown).toBe(true);
  });

  it('throws on inverted custom range bounds', () => {
    expect(() => aggregateCostSummary(sampleEntries, [], { startMs: t4, endMs: t1, scope: 'all' })).toThrow(
      /startMs must be less than or equal to endMs/
    );
  });
});
