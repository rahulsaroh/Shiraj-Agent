/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { clearCostLedgerForTesting, recordRunStart, recordUsage } from '@/common/costs';
import type { CostSummaryResult } from '@/common/costs';
import { useCostSummary } from '@/renderer/components/costs/useCostSummary';

describe('useCostSummary', () => {
  const originalElectronApi = window.electronAPI;

  beforeEach(() => {
    clearCostLedgerForTesting();
    window.electronAPI = undefined;
  });

  afterEach(() => {
    window.electronAPI = originalElectronApi;
    vi.restoreAllMocks();
  });

  it('merges IPC SQLite entries with local ledger entries without double-counting shared IDs', async () => {
    const startMs = Date.UTC(2026, 4, 10, 9, 0, 0);
    const endMs = Date.UTC(2026, 4, 10, 17, 0, 0);

    recordRunStart({ id: 'run-wp-local', trigger: 'manual', mode: 'workplace', started_at: startMs + 1000 });
    const localEntry = recordUsage({
      run_id: 'run-wp-local',
      agent_role: 'assistant',
      provider: 'openai',
      model: 'gpt-4o',
      input_tokens: 1000,
      output_tokens: 500,
      estimated_cost: 0.4,
      created_at: startMs + 1000,
      mode: 'workplace',
    });

    const sqliteResult: CostSummaryResult = {
      scope: 'all',
      startMs,
      endMs,
      totals: {
        totalSpend: 1.0,
        inputTokens: 3000,
        outputTokens: 1500,
        cachedTokens: 0,
        thoughtTokens: 0,
        totalTokens: 4500,
        entryCount: 2,
        unknownCount: 0,
        hasUnknown: false,
      },
      byMode: {
        organization: {
          totalSpend: 0.6,
          inputTokens: 2000,
          outputTokens: 1000,
          cachedTokens: 0,
          thoughtTokens: 0,
          totalTokens: 3000,
          entryCount: 1,
          unknownCount: 0,
          hasUnknown: false,
        },
        workplace: {
          totalSpend: 0.4,
          inputTokens: 1000,
          outputTokens: 500,
          cachedTokens: 0,
          thoughtTokens: 0,
          totalTokens: 1500,
          entryCount: 1,
          unknownCount: 0,
          hasUnknown: false,
        },
      },
      byModel: {},
      entries: [
        localEntry,
        {
          id: 'sqlite-org-1',
          run_id: 'run-org-1',
          mode: 'organization',
          agent_role: 'ceo',
          provider: 'anthropic',
          model: 'claude-sonnet',
          input_tokens: 2000,
          output_tokens: 1000,
          estimated_cost: 0.6,
          created_at: startMs + 2000,
        },
      ],
      runs: [],
    };

    const queryMock = vi.fn().mockResolvedValue({ success: true, data: sqliteResult });
    window.electronAPI = { costQuerySummary: queryMock } as unknown as typeof window.electronAPI;

    const { result } = renderHook(() =>
      useCostSummary({
        scope: 'all',
        preset: 'custom',
        customRange: { startMs, endMs },
      })
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.data.totals.entryCount).toBe(2);
    });

    expect(queryMock).toHaveBeenCalledWith({ startMs, endMs, scope: 'all', limit: undefined });
    expect(result.current.data.totals.totalSpend).toBe(1.0);
    expect(result.current.data.byMode.organization.totalSpend).toBe(0.6);
    expect(result.current.data.byMode.workplace.totalSpend).toBe(0.4);
  });

  it('reports rangeError and skips IPC when custom startMs exceeds endMs', async () => {
    const queryMock = vi.fn();
    window.electronAPI = { costQuerySummary: queryMock } as unknown as typeof window.electronAPI;

    const { result } = renderHook(() =>
      useCostSummary({
        scope: 'organization',
        preset: 'custom',
        customRange: { startMs: 5000, endMs: 1000 },
      })
    );

    expect(result.current.rangeError).toMatch(/startMs must be less than or equal to endMs/);
    expect(result.current.data.totals.entryCount).toBe(0);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('falls back cleanly to local ledger without error when electronAPI is unavailable', async () => {
    const ts = Date.UTC(2026, 4, 10, 10, 0, 0);
    recordUsage({
      run_id: 'org-local-only',
      agent_role: 'architect',
      provider: 'organization',
      model: 'claude-sonnet',
      input_tokens: 500,
      output_tokens: 250,
      estimated_cost: 0.2,
      created_at: ts,
      mode: 'organization',
    });

    const { result } = renderHook(() =>
      useCostSummary({
        scope: 'organization',
        preset: 'custom',
        customRange: { startMs: ts - 1000, endMs: ts + 1000 },
      })
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.data.totals.totalSpend).toBe(0.2);
  });
});
