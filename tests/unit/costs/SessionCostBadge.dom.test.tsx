/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import {
  clearCostLedgerForTesting,
  getSpendThresholdStatus,
  recordUsage,
  setBudget,
  SPEND_CRITICAL_THRESHOLD,
  SPEND_WARNING_THRESHOLD,
} from '@/common/costs';
import { SessionCostBadge } from '@/renderer/components/costs';
import costs from '@/renderer/services/i18n/locales/en-US/costs.json';

async function createTestI18n() {
  const i18n = createInstance();
  await i18n.init({
    lng: 'en-US',
    resources: { 'en-US': { translation: { costs } } },
  });
  return i18n;
}

function recordSessionSpend(runId: string, amount: number): void {
  recordUsage({
    run_id: runId,
    agent_role: 'assistant',
    provider: 'openai',
    model: 'gpt-5',
    input_tokens: 1_000,
    output_tokens: 500,
    estimated_cost: amount,
    created_at: Date.now(),
  });
}

describe('getSpendThresholdStatus', () => {
  it('returns none when no budget limit is configured or limit is invalid', () => {
    expect(getSpendThresholdStatus(1.25)).toEqual({
      level: 'none',
      ratio: 0,
      percentUsed: 0,
      spend: 1.25,
      limit: null,
    });
    expect(getSpendThresholdStatus(0, null).level).toBe('none');
    expect(getSpendThresholdStatus(1, 0).level).toBe('none');
    expect(getSpendThresholdStatus(1, -5).level).toBe('none');
    expect(getSpendThresholdStatus(1, Number.POSITIVE_INFINITY).level).toBe('none');
  });

  it('classifies below 70% as normal', () => {
    const status = getSpendThresholdStatus(6.9, 10);
    expect(SPEND_WARNING_THRESHOLD).toBe(0.7);
    expect(status.level).toBe('normal');
    expect(status.percentUsed).toBe(69);
    expect(status.limit).toBe(10);
  });

  it('classifies 70% up to <85% as warning', () => {
    expect(getSpendThresholdStatus(7.0, 10).level).toBe('warning');
    expect(getSpendThresholdStatus(7.0, 10).percentUsed).toBe(70);
    expect(getSpendThresholdStatus(8.4, 10).level).toBe('warning');
    expect(getSpendThresholdStatus(8.4, 10).percentUsed).toBe(84);
  });

  it('classifies 85% up to <100% as critical', () => {
    expect(SPEND_CRITICAL_THRESHOLD).toBe(0.85);
    expect(getSpendThresholdStatus(8.5, 10).level).toBe('critical');
    expect(getSpendThresholdStatus(8.5, 10).percentUsed).toBe(85);
    expect(getSpendThresholdStatus(9.9, 10).level).toBe('critical');
    expect(getSpendThresholdStatus(9.9, 10).percentUsed).toBe(99);
  });

  it('classifies >=100% as exceeded', () => {
    const atLimit = getSpendThresholdStatus(10, 10);
    expect(atLimit.level).toBe('exceeded');
    expect(atLimit.percentUsed).toBe(100);

    const overLimit = getSpendThresholdStatus(12.5, 10);
    expect(overLimit.level).toBe('exceeded');
    expect(overLimit.percentUsed).toBe(125);
  });
});

describe('SessionCostBadge', () => {
  beforeEach(() => {
    clearCostLedgerForTesting();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders $0.00 with level none when no usage or budget is configured', async () => {
    const i18n = await createTestI18n();
    render(
      <I18nextProvider i18n={i18n}>
        <SessionCostBadge conversationId='conv-empty' />
      </I18nextProvider>
    );

    const badge = screen.getByTestId('session-cost-badge');
    expect(badge).toHaveAttribute('data-spend-level', 'none');
    expect(badge).not.toHaveAttribute('data-spend-percent');
    expect(badge).toHaveTextContent('Session: $0.00');
  });

  it('renders normal state when spend is below 70% of the budget limit', async () => {
    const i18n = await createTestI18n();
    recordSessionSpend('conv-normal', 5.0);

    render(
      <I18nextProvider i18n={i18n}>
        <SessionCostBadge conversationId='conv-normal' budgetLimit={10} />
      </I18nextProvider>
    );

    const badge = screen.getByTestId('session-cost-badge');
    expect(badge).toHaveAttribute('data-spend-level', 'normal');
    expect(badge).toHaveAttribute('data-spend-percent', '50');
    expect(badge).toHaveTextContent('Session: ~$5.00');
    expect(badge.textContent).not.toContain('(50%)');
  });

  it('renders warning state at 70% of the configured run budget', async () => {
    const i18n = await createTestI18n();
    recordSessionSpend('conv-warn', 7.0);
    setBudget('run', 'conv-warn', 10);

    render(
      <I18nextProvider i18n={i18n}>
        <SessionCostBadge conversationId='conv-warn' />
      </I18nextProvider>
    );

    const badge = screen.getByTestId('session-cost-badge');
    expect(badge).toHaveAttribute('data-spend-level', 'warning');
    expect(badge).toHaveAttribute('data-spend-percent', '70');
    expect(badge).toHaveTextContent('Session: ~$7.00 (70%)');
  });

  it('renders critical state at 85% of the budget limit', async () => {
    const i18n = await createTestI18n();
    recordSessionSpend('conv-critical', 8.5);

    render(
      <I18nextProvider i18n={i18n}>
        <SessionCostBadge conversationId='conv-critical' budgetLimit={10} compact />
      </I18nextProvider>
    );

    const badge = screen.getByTestId('session-cost-badge');
    expect(badge).toHaveAttribute('data-spend-level', 'critical');
    expect(badge).toHaveAttribute('data-spend-percent', '85');
    expect(badge).toHaveTextContent('~$8.50 (85%)');
  });

  it('renders exceeded state at >=100% and handles click callback', async () => {
    const i18n = await createTestI18n();
    const onClick = vi.fn();
    recordSessionSpend('conv-exceeded', 11.0);

    render(
      <I18nextProvider i18n={i18n}>
        <SessionCostBadge conversationId='conv-exceeded' budgetLimit={10} onClick={onClick} />
      </I18nextProvider>
    );

    const badge = screen.getByTestId('session-cost-badge');
    expect(badge).toHaveAttribute('data-spend-level', 'exceeded');
    expect(badge).toHaveAttribute('data-spend-percent', '110');
    expect(badge).toHaveTextContent('Session: ~$11.00 (110%)');

    await userEvent.click(badge);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('aggregates multiple team conversationIds and checks explicit budgetLimit', async () => {
    const i18n = await createTestI18n();
    recordSessionSpend('member-1', 4.0);
    recordSessionSpend('member-2', 3.5);

    render(
      <I18nextProvider i18n={i18n}>
        <SessionCostBadge conversationIds={['member-1', 'member-2']} budgetLimit={10} />
      </I18nextProvider>
    );

    const badge = screen.getByTestId('session-cost-badge');
    expect(badge).toHaveAttribute('data-spend-level', 'warning');
    expect(badge).toHaveAttribute('data-spend-percent', '75');
    expect(badge).toHaveTextContent('Session: ~$7.50 (75%)');
  });
});
