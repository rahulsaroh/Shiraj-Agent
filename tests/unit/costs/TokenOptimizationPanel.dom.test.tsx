/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import {
  _resetTokenOptimizationStoreForTests,
  clearCostLedgerForTesting,
  recordOptimizationEvent,
  recordUsage,
  setTokenOptimizationSettings,
} from '@/common/costs';
import { TokenOptimizationPanel } from '@/renderer/components/costs';
import costs from '@/renderer/services/i18n/locales/en-US/costs.json';
import conversation from '@/renderer/services/i18n/locales/en-US/conversation.json';
import common from '@/renderer/services/i18n/locales/en-US/common.json';

vi.mock('@/common', () => ({
  ipcBridge: {
    tokenOptimization: {
      setSettings: { invoke: vi.fn().mockResolvedValue({}) },
      getRtkStatus: {
        invoke: vi.fn().mockResolvedValue({
          available: true,
          version: 'rtk 0.48.0',
          binaryPath: 'rtk',
          checkedAt: Date.now(),
        }),
      },
      clearEvents: { invoke: vi.fn().mockResolvedValue(undefined) },
    },
  },
}));

async function renderPanel() {
  const i18n = createInstance();
  await i18n.init({
    lng: 'en-US',
    resources: { 'en-US': { translation: { costs, conversation, common } } },
  });
  return render(
    <I18nextProvider i18n={i18n}>
      <TokenOptimizationPanel />
    </I18nextProvider>
  );
}

describe('TokenOptimizationPanel', () => {
  beforeEach(() => {
    clearCostLedgerForTesting();
    _resetTokenOptimizationStoreForTests();
  });

  it('displays actual measured usage and estimated savings in separate cards', async () => {
    recordUsage({
      run_id: 'run-actual',
      agent_role: 'assistant',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      input_tokens: 10_000,
      output_tokens: 2_000,
      cached_read_tokens: 30_000,
      estimated_cost: 0.15,
    });
    recordOptimizationEvent({
      scope: 'organization',
      strategy: 'smart_limit',
      toolName: 'run_shell',
      originalChars: 24_000,
      optimizedChars: 4_000,
      estimatedTokensSaved: 5_000,
    });

    await renderPanel();

    expect(screen.getByTestId('token-opt-actual-usage-card')).toBeTruthy();
    expect(screen.getByTestId('token-opt-estimated-savings-card')).toBeTruthy();
    expect(screen.getByTestId('token-opt-total-saved').textContent).toContain('5.0K');
    expect(await screen.findByTestId('rtk-status-tag')).toHaveTextContent('Installed (rtk 0.48.0)');
  });

  it('shows prompt-cache warning when auto-compaction is enabled with an aggressively low threshold', async () => {
    setTokenOptimizationSettings({ autoCompactEnabled: true, autoCompactThreshold: 55 });
    await renderPanel();
    expect(screen.getByTestId('token-opt-cache-warning')).toBeTruthy();
  });

  it('disables dependent controls when master token optimization toggle is turned OFF', async () => {
    await renderPanel();
    const masterSwitch = screen.getByTestId('token-opt-enable-switch');
    await userEvent.click(masterSwitch);

    const protectSwitch = screen.getByTestId('token-opt-protect-errors-switch');
    expect(protectSwitch).toBeDisabled();
  });
});
