/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { conversation } from '@/common/adapter/ipcBridge';
import {
  clearCostLedgerForTesting,
  loadPriceTable,
  recordTokenUsageTurn,
  resetPriceTableToDefault,
  savePriceTable,
  setQuotaLimits,
} from '@/common/costs';
import {
  SendBoxTokenEstimator,
  type SendBoxTokenEstimatorProps,
} from '@/renderer/components/costs/SendBoxTokenEstimator';
import costs from '@/renderer/services/i18n/locales/en-US/costs.json';
import conversationTranslations from '@/renderer/services/i18n/locales/en-US/conversation.json';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createInstance } from 'i18next';
import React from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

async function renderEstimator(props: Partial<SendBoxTokenEstimatorProps> = {}) {
  const i18n = createInstance();
  await i18n.init({
    lng: 'en-US',
    resources: { 'en-US': { translation: { costs, conversation: conversationTranslations } } },
  });
  const forModel = (modelKey: string) => (
    <MemoryRouter>
      <I18nextProvider i18n={i18n}>
        <SendBoxTokenEstimator
          conversationId='active-chat'
          modelKey={modelKey}
          draftText=''
          tokenUsage={{ cost: { amount: 0.5, currency: 'USD' } }}
          {...props}
        />
      </I18nextProvider>
    </MemoryRouter>
  );
  const view = render(forModel('codex'));
  return (modelKey: string) => view.rerender(forModel(modelKey));
}

describe('SendBoxTokenEstimator provider quota', () => {
  beforeEach(() => {
    clearCostLedgerForTesting();
    resetPriceTableToDefault();
  });
  afterEach(() => {
    resetPriceTableToDefault();
    vi.restoreAllMocks();
  });

  it('shows provider-reported five-hour and weekly limits alongside the session cost', async () => {
    const read = vi.spyOn(conversation.getProviderQuota, 'invoke').mockResolvedValue([
      { windowMinutes: 300, remainingPercent: 93 },
      { windowMinutes: 10080, remainingPercent: 87 },
    ]);
    await renderEstimator();
    await userEvent.hover(screen.getByTestId('sendbox-token-estimator'));

    expect(await screen.findByTestId('sendbox-estimated-cost')).toHaveTextContent('$0.50');
    const quota = (await screen.findByText('Quota Remaining')).parentElement!;
    expect(
      within(quota)
        .getAllByText(/%$/)
        .map((value) => value.parentElement?.textContent)
    ).toEqual(['5h Window93%', 'Weekly (7d)87%']);
    expect(read).toHaveBeenCalledWith({ conversation_id: 'active-chat' });
  });

  it('keeps zero for a reported daily limit and refreshes when the selected model changes', async () => {
    vi.spyOn(conversation.getProviderQuota, 'invoke')
      .mockResolvedValueOnce([{ windowMinutes: 300, remainingPercent: 93 }])
      .mockResolvedValueOnce([{ windowMinutes: 1440, remainingPercent: 0 }]);
    const selectModel = await renderEstimator();
    await userEvent.hover(screen.getByTestId('sendbox-token-estimator'));
    expect(await screen.findByText('93%')).toBeVisible();

    selectModel('other-model');

    expect(await screen.findByText('0%')).toBeVisible();
    expect(screen.queryByText('93%')).toBeNull();
  });

  it('does not substitute personal spending limits when the provider quota fails', async () => {
    vi.spyOn(conversation.getProviderQuota, 'invoke').mockRejectedValue(new Error('Unavailable'));
    setQuotaLimits({ fiveHour: 10, daily: 20, weekly: 30 });
    await renderEstimator();
    await userEvent.hover(screen.getByTestId('sendbox-token-estimator'));

    expect(await screen.findByText('Provider quota unavailable.')).toBeVisible();
    expect(screen.queryByText('5h Window')).toBeNull();
  });

  it('shows Neon rates and unavailable counters when Antigravity reports only context occupancy', async () => {
    vi.spyOn(conversation.getProviderQuota, 'invoke').mockResolvedValue([]);
    await renderEstimator({
      modelName: 'Gemini Neon (High)',
      modelId: 'gemini-4-neon-high',
      tokenUsage: { total_tokens: 53_876, context_tokens: 53_876, breakdown: { input_tokens: 0, output_tokens: 0 } },
      cumulativeUsage: { total_tokens: 53_876, breakdown: { input_tokens: 0, output_tokens: 0 } },
      contextLimit: 1_048_576,
    });
    await userEvent.hover(screen.getByTestId('sendbox-token-estimator'));

    expect(await screen.findByText('Gemini Neon (High)')).toBeVisible();
    expect(screen.getByText('In $3 · Out $15')).toBeVisible();
    expect(screen.getByTestId('sendbox-estimated-cost')).toHaveTextContent('—');
    expect(screen.getByText('Input').parentElement).toHaveTextContent('Input—');
    expect(screen.getByText('Output').parentElement).toHaveTextContent('Output—');
    expect(screen.getByText('5.1%')).toBeVisible();
  });

  it('falls back to modelName for pricing when modelId is opaque or default', async () => {
    vi.spyOn(conversation.getProviderQuota, 'invoke').mockResolvedValue([]);
    await renderEstimator({
      modelName: 'Gemini Neon (High)',
      modelId: 'default',
      tokenUsage: { total_tokens: 111_051, context_tokens: 111_051, breakdown: { input_tokens: 0, output_tokens: 0 } },
      cumulativeUsage: { total_tokens: 111_051, breakdown: { input_tokens: 0, output_tokens: 0 } },
      contextLimit: 1_048_576,
    });
    await userEvent.hover(screen.getByTestId('sendbox-token-estimator'));

    expect(await screen.findByText('Gemini Neon (High)')).toBeVisible();
    expect(screen.getByText('In $3 · Out $15')).toBeVisible();
  });

  it('refreshes displayed rates immediately when the model price table is saved', async () => {
    vi.spyOn(conversation.getProviderQuota, 'invoke').mockResolvedValue([]);
    await renderEstimator({
      modelName: 'Gemini Neon (High)',
      modelId: 'gemini-4-neon-high',
      tokenUsage: { total_tokens: 1000, breakdown: { input_tokens: 500, output_tokens: 500 } },
    });
    await userEvent.hover(screen.getByTestId('sendbox-token-estimator'));
    expect(await screen.findByText('In $3 · Out $15')).toBeVisible();

    act(() => {
      const current = loadPriceTable();
      savePriceTable({
        ...current,
        'gemini-neon': { inputPricePerM: 4.5, outputPricePerM: 18, cacheReadPricePerM: 0.2, thoughtPricePerM: 18 },
      });
    });

    expect(await screen.findByText('In $4.5 · Out $18')).toBeVisible();
  });

  it('uses recorded per-turn ledger cost instead of re-pricing past tokens when switching models', async () => {
    vi.spyOn(conversation.getProviderQuota, 'invoke').mockResolvedValue([]);
    recordTokenUsageTurn({
      conversationId: 'org-conv-1',
      turnId: 'turn-1',
      provider: 'google',
      model: 'gemini-4-neon-high',
      usage: { total_tokens: 100_000, breakdown: { input_tokens: 100_000, output_tokens: 0 } },
    });

    await renderEstimator({
      conversationId: 'backend-conv-1',
      costConversationId: 'org-conv-1',
      modelName: 'Expensive Model',
      modelId: 'claude-opus-4',
      tokenUsage: { total_tokens: 100_000, breakdown: { input_tokens: 100_000, output_tokens: 0 } },
      cumulativeUsage: { total_tokens: 100_000, breakdown: { input_tokens: 100_000, output_tokens: 0 } },
    });

    // 100K input tokens recorded at Gemini Neon ($3 / 1M) = $0.30, NOT re-priced at Opus.
    expect(screen.getByTestId('sendbox-token-estimator')).toHaveTextContent('~$0.30');
  });
});
