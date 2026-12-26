/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { clearCostLedgerForTesting, recordUsage, type CostSummaryResult } from '@/common/costs';
import {
  CostsModalContent,
  CostUsageCard,
  createDefaultCustomRange,
  useCostSummary,
  type UseCostSummaryOptions,
} from '@/renderer/components/costs';
import costs from '@/renderer/services/i18n/locales/en-US/costs.json';
import conversation from '@/renderer/services/i18n/locales/en-US/conversation.json';
import common from '@/renderer/services/i18n/locales/en-US/common.json';

vi.mock('@/renderer/components/costs/TokenOptimizationPanel', () => ({
  TokenOptimizationPanel: () => <div data-testid='token-opt-panel' />,
}));

async function createTestI18n() {
  const i18n = createInstance();
  await i18n.init({
    lng: 'en-US',
    resources: { 'en-US': { translation: { costs, conversation, common } } },
  });
  return i18n;
}

describe('CostUsageCard & Settings Usage & Costs', () => {
  beforeEach(() => {
    clearCostLedgerForTesting();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows Organization, Workplace, and Combined Total breakdown in Settings (scope=all)', async () => {
    const now = Date.now();
    recordUsage({
      run_id: 'org-run-1',
      agent_role: 'lead',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      input_tokens: 10_000,
      output_tokens: 2_000,
      estimated_cost: 6.0,
      mode: 'organization',
      created_at: now - 60_000,
    });
    recordUsage({
      run_id: 'work-run-1',
      agent_role: 'assistant',
      provider: 'openai',
      model: 'gpt-5',
      input_tokens: 4_000,
      output_tokens: 1_000,
      estimated_cost: 4.0,
      mode: 'workplace',
      created_at: now - 30_000,
    });

    const i18n = await createTestI18n();
    render(
      <I18nextProvider i18n={i18n}>
        <CostsModalContent />
      </I18nextProvider>
    );

    const card = screen.getByTestId('settings-cost-usage-card');
    expect(card).toBeInTheDocument();

    const totalCard = screen.getByTestId('cost-breakdown-total');
    const orgCard = screen.getByTestId('cost-breakdown-organization');
    const workplaceCard = screen.getByTestId('cost-breakdown-workplace');

    expect(totalCard).toHaveTextContent('$10.00');
    expect(totalCard).toHaveTextContent('17.0K');
    expect(orgCard).toHaveTextContent('$6.00');
    expect(orgCard).toHaveTextContent('12.0K');
    expect(orgCard).toHaveTextContent('60% of total');
    expect(workplaceCard).toHaveTextContent('$4.00');
    expect(workplaceCard).toHaveTextContent('5.0K');
    expect(workplaceCard).toHaveTextContent('40% of total');

    // Quota limit EditableNumberInput fields remain intact in Settings
    expect(screen.getByRole('spinbutton', { name: '5h Window' })).toBeInTheDocument();
  });

  it('switches to Custom preset with DatePicker.RangePicker (showTime) and drives useCostSummary with customRange', async () => {
    const user = userEvent.setup();
    const now = Date.now();

    // Entry inside the last 24h (included in default custom range)
    recordUsage({
      run_id: 'org-recent',
      agent_role: 'lead',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      input_tokens: 5_000,
      output_tokens: 1_000,
      estimated_cost: 3.5,
      mode: 'organization',
      created_at: now - 2 * 60 * 60 * 1000,
    });
    // Entry 10 days ago (excluded from default last-24h custom range)
    recordUsage({
      run_id: 'org-old',
      agent_role: 'lead',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      input_tokens: 20_000,
      output_tokens: 5_000,
      estimated_cost: 15.0,
      mode: 'organization',
      created_at: now - 10 * 24 * 60 * 60 * 1000,
    });
    // Workplace entry inside last 24h (must be excluded in organization scope)
    recordUsage({
      run_id: 'work-recent',
      agent_role: 'assistant',
      provider: 'openai',
      model: 'gpt-5',
      input_tokens: 9_000,
      output_tokens: 1_000,
      estimated_cost: 8.0,
      mode: 'workplace',
      created_at: now - 60 * 60 * 1000,
    });

    const observedCalls: Array<Pick<UseCostSummaryOptions, 'scope' | 'preset' | 'customRange'>> = [];

    const OrgHarness: React.FC = () => {
      const [preset, setPreset] = React.useState<'fiveHour' | 'daily' | 'weekly' | 'monthly' | 'all' | 'custom'>('all');
      const [customRange, setCustomRange] = React.useState(() => createDefaultCustomRange(now));
      observedCalls.push({ scope: 'organization', preset, customRange });
      const summary = useCostSummary({ scope: 'organization', preset, customRange });
      return (
        <CostUsageCard
          scope='organization'
          preset={preset}
          onPresetChange={setPreset}
          customRange={customRange}
          onCustomRangeChange={setCustomRange}
          summary={summary.data}
          range={summary.range}
          rangeError={summary.rangeError}
          loading={summary.loading}
          error={summary.error}
          onRefresh={summary.refresh}
          testId='org-cost-usage-card'
        />
      );
    };

    const i18n = await createTestI18n();
    render(
      <I18nextProvider i18n={i18n}>
        <OrgHarness />
      </I18nextProvider>
    );

    // Organization-only scope excludes workplace ($8.00) and shows $3.50 + $15.00 = $18.50 for All time
    expect(screen.getByTestId('org-cost-usage-card-total-spend')).toHaveTextContent('$18.50');
    expect(screen.queryByTestId('cost-mode-breakdown')).toBeNull();

    // Select Custom preset -> shows DatePicker.RangePicker and defaults to last 24h ($3.50, 6.0K tokens)
    const periodGroup = screen.getByTestId('org-cost-usage-card-period-selector');
    await user.click(within(periodGroup).getByText('Custom'));

    const picker = screen.getByTestId('org-cost-usage-card-custom-range-picker');
    expect(picker).toBeInTheDocument();
    expect(within(picker).getByPlaceholderText('Start date & time')).toBeInTheDocument();
    expect(within(picker).getByPlaceholderText('End date & time')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('org-cost-usage-card-total-spend')).toHaveTextContent('$3.50');
    });
    expect(screen.getByTestId('org-cost-usage-card-kpi-tokens')).toHaveTextContent('6.0K');

    const lastCall = observedCalls[observedCalls.length - 1];
    expect(lastCall.scope).toBe('organization');
    expect(lastCall.preset).toBe('custom');
    expect(lastCall.customRange?.startMs).toBe(now - 24 * 60 * 60 * 1000);
    expect(lastCall.customRange?.endMs).toBe(now);
  });

  it('displays rangeError validation alert when startMs > endMs', async () => {
    const now = Date.now();
    const invalidRange = { startMs: now, endMs: now - 3600_000 };
    const emptySummary: CostSummaryResult = {
      scope: 'organization',
      startMs: invalidRange.startMs,
      endMs: invalidRange.endMs,
      totals: {
        totalSpend: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        thoughtTokens: 0,
        totalTokens: 0,
        entryCount: 0,
        unknownCount: 0,
        hasUnknown: false,
      },
      byMode: {
        organization: {
          totalSpend: 0,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          thoughtTokens: 0,
          totalTokens: 0,
          entryCount: 0,
          unknownCount: 0,
          hasUnknown: false,
        },
        workplace: {
          totalSpend: 0,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          thoughtTokens: 0,
          totalTokens: 0,
          entryCount: 0,
          unknownCount: 0,
          hasUnknown: false,
        },
      },
      byModel: {},
      entries: [],
      runs: [],
    };

    const i18n = await createTestI18n();
    render(
      <I18nextProvider i18n={i18n}>
        <CostUsageCard
          scope='organization'
          preset='custom'
          onPresetChange={vi.fn()}
          customRange={invalidRange}
          onCustomRangeChange={vi.fn()}
          summary={emptySummary}
          range={invalidRange}
          rangeError='startMs must be less than or equal to endMs'
        />
      </I18nextProvider>
    );

    expect(screen.getByTestId('cost-range-error')).toHaveTextContent(
      'Start date & time must be earlier than or equal to end date & time.'
    );
  });

  it('filters Settings Organization, Workplace, and Combined totals when switching to Custom period', async () => {
    const user = userEvent.setup();
    const now = Date.now();

    // Recent Org + Workplace (inside default 24h custom window)
    recordUsage({
      run_id: 'org-recent-settings',
      agent_role: 'lead',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      input_tokens: 2_000,
      output_tokens: 1_000,
      estimated_cost: 1.5,
      mode: 'organization',
      created_at: now - 30 * 60 * 1000,
    });
    recordUsage({
      run_id: 'wp-recent-settings',
      agent_role: 'assistant',
      provider: 'openai',
      model: 'gpt-5',
      input_tokens: 1_500,
      output_tokens: 500,
      estimated_cost: 0.5,
      mode: 'workplace',
      created_at: now - 15 * 60 * 1000,
    });
    // Old Org + Workplace (10 days ago — excluded from default 24h custom window)
    recordUsage({
      run_id: 'org-old-settings',
      agent_role: 'lead',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      input_tokens: 10_000,
      output_tokens: 5_000,
      estimated_cost: 9.0,
      mode: 'organization',
      created_at: now - 10 * 24 * 60 * 60 * 1000,
    });
    recordUsage({
      run_id: 'wp-old-settings',
      agent_role: 'assistant',
      provider: 'openai',
      model: 'gpt-5',
      input_tokens: 8_000,
      output_tokens: 2_000,
      estimated_cost: 7.0,
      mode: 'workplace',
      created_at: now - 10 * 24 * 60 * 60 * 1000,
    });

    const i18n = await createTestI18n();
    render(
      <I18nextProvider i18n={i18n}>
        <CostsModalContent />
      </I18nextProvider>
    );

    // All time: Org=$10.50 (18K), Workplace=$7.50 (12K), Combined=$18.00 (30K)
    expect(screen.getByTestId('cost-breakdown-total')).toHaveTextContent('$18.00');
    expect(screen.getByTestId('cost-breakdown-organization')).toHaveTextContent('$10.50');
    expect(screen.getByTestId('cost-breakdown-workplace')).toHaveTextContent('$7.50');

    // Switch Settings period selector to Custom -> defaults to last 24h
    const periodGroup = screen.getByTestId('settings-cost-usage-card-period-selector');
    await user.click(within(periodGroup).getByText('Custom'));
    expect(screen.getByTestId('settings-cost-usage-card-custom-range-picker')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('cost-breakdown-total')).toHaveTextContent('$2.00');
    });
    expect(screen.getByTestId('cost-breakdown-total')).toHaveTextContent('5.0K');
    expect(screen.getByTestId('cost-breakdown-organization')).toHaveTextContent('$1.50');
    expect(screen.getByTestId('cost-breakdown-organization')).toHaveTextContent('3.0K');
    expect(screen.getByTestId('cost-breakdown-workplace')).toHaveTextContent('$0.50');
    expect(screen.getByTestId('cost-breakdown-workplace')).toHaveTextContent('2.0K');
  });
});
