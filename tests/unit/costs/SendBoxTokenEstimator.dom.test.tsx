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
import { TeamTabsProvider } from '@/renderer/pages/team/hooks/TeamTabsContext';
import type { TeamAssistant } from '@/common/types/team/teamTypes';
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

  it('keeps the compact 2-column popup unchanged in a single-agent (non-team) chat', async () => {
    vi.spyOn(conversation.getProviderQuota, 'invoke').mockResolvedValue([]);
    await renderEstimator();
    await userEvent.hover(screen.getByTestId('sendbox-token-estimator'));

    expect(await screen.findByTestId('sendbox-estimated-cost')).toHaveTextContent('$0.50');
    expect(screen.queryByTestId('sendbox-teammates-panel')).toBeNull();
  });

  it('renders 2 right-hand teammate columns (names + tokens & cost) including zero-usage members in a team chat', async () => {
    vi.spyOn(conversation.getProviderQuota, 'invoke').mockResolvedValue([]);
    vi.spyOn(conversation.get, 'invoke').mockResolvedValue(null);

    recordTokenUsageTurn({
      conversationId: 'conv-lead',
      turnId: 'lead-1',
      provider: 'google',
      model: 'gemini-4-neon-high',
      usage: { total_tokens: 100_000, breakdown: { input_tokens: 100_000, output_tokens: 0 } },
    });
    recordTokenUsageTurn({
      conversationId: 'conv-ui',
      turnId: 'ui-1',
      provider: 'google',
      model: 'gemini-4-neon-high',
      usage: { total_tokens: 200_000, breakdown: { input_tokens: 200_000, output_tokens: 0 } },
    });

    const assistants: TeamAssistant[] = [
      {
        slot_id: 'slot-lead',
        conversation_id: 'conv-lead',
        role: 'leader',
        assistant_backend: 'acp',
        assistant_name: 'Shiraj Agent',
        status: 'active',
        context_reset: { supported: true, availability: 'ready' },
      },
      {
        slot_id: 'slot-ui',
        conversation_id: 'conv-ui',
        role: 'teammate',
        assistant_backend: 'acp',
        assistant_name: 'UI/UX Engineer',
        status: 'active',
        context_reset: { supported: true, availability: 'ready' },
      },
      {
        slot_id: 'slot-qa',
        conversation_id: 'conv-qa',
        role: 'teammate',
        assistant_backend: 'acp',
        assistant_name: 'QA Engineer',
        status: 'idle',
        context_reset: { supported: true, availability: 'ready' },
      },
    ];

    const i18n = createInstance();
    await i18n.init({
      lng: 'en-US',
      resources: { 'en-US': { translation: { costs, conversation: conversationTranslations } } },
    });

    render(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <TeamTabsProvider
            assistants={assistants}
            statusMap={new Map()}
            defaultActiveSlotId='slot-lead'
            team_id='team-1'
          >
            <SendBoxTokenEstimator
              conversationId='conv-lead'
              modelKey='gemini-4-neon-high'
              modelId='gemini-4-neon-high'
              modelName='Gemini Neon (High)'
              draftText=''
              tokenUsage={{ total_tokens: 100_000, breakdown: { input_tokens: 100_000, output_tokens: 0 } }}
              cumulativeUsage={{ total_tokens: 100_000, breakdown: { input_tokens: 100_000, output_tokens: 0 } }}
            />
          </TeamTabsProvider>
        </I18nextProvider>
      </MemoryRouter>
    );

    await userEvent.hover(screen.getByTestId('sendbox-token-estimator'));

    // Original left-hand 2 columns stay intact
    expect(await screen.findByTestId('sendbox-estimated-cost')).toHaveTextContent('~$0.30');

    // New right-hand 2 columns render all teammates + tokens & cost + Team Total
    const panel = await screen.findByTestId('sendbox-teammates-panel');
    expect(within(panel).getByText('Teammates')).toBeVisible();
    expect(within(panel).getByText('Tokens & Cost')).toBeVisible();

    expect(within(panel).getByTestId('sendbox-teammate-row-slot-lead')).toHaveTextContent('Shiraj Agent');
    expect(within(panel).getByTestId('sendbox-teammate-row-slot-lead')).toHaveTextContent('Lead');
    expect(within(panel).getByTestId('sendbox-teammate-row-slot-lead')).toHaveTextContent('100.0K · ~$0.30');

    expect(within(panel).getByTestId('sendbox-teammate-row-slot-ui')).toHaveTextContent('UI/UX Engineer');
    expect(within(panel).getByTestId('sendbox-teammate-row-slot-ui')).toHaveTextContent('200.0K · ~$0.60');

    // Zero-usage teammate is still listed with 0 · $0.00
    expect(within(panel).getByTestId('sendbox-teammate-row-slot-qa')).toHaveTextContent('QA Engineer');
    expect(within(panel).getByTestId('sendbox-teammate-row-slot-qa')).toHaveTextContent('0 · $0.00');

    expect(within(panel).getByTestId('sendbox-teammates-total')).toHaveTextContent('Team Total');
    expect(within(panel).getByTestId('sendbox-teammates-total')).toHaveTextContent('300.0K · ~$0.90');
  });
});
