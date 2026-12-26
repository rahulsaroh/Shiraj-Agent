/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Message } from '@arco-design/web-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
    localStorage.clear();
    clearCostLedgerForTesting();
    _resetTokenOptimizationStoreForTests();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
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

  it('allows clearing and retyping keepRecentToolResults and commits on Enter/blur', async () => {
    const user = userEvent.setup();
    await renderPanel();

    const input = screen.getByRole('spinbutton', { name: costs.optimization.keepRecentLabel });
    await user.clear(input);
    expect(input).toHaveValue('');
    await user.type(input, '12{Enter}');
    expect(input).toHaveValue('12');

    // Clearing to empty and blurring restores the last committed value (allowEmpty=false).
    await user.clear(input);
    fireEvent.blur(input);
    expect(screen.getByRole('spinbutton', { name: costs.optimization.keepRecentLabel })).toHaveValue('12');

    // Out-of-range high/negative values clamp to [1, 25] on blur.
    const inputAfterRestore = screen.getByRole('spinbutton', { name: costs.optimization.keepRecentLabel });
    await user.clear(inputAfterRestore);
    await user.type(inputAfterRestore, '99');
    fireEvent.blur(inputAfterRestore);
    expect(screen.getByRole('spinbutton', { name: costs.optimization.keepRecentLabel })).toHaveValue('25');

    const inputAfterClampHigh = screen.getByRole('spinbutton', { name: costs.optimization.keepRecentLabel });
    await user.clear(inputAfterClampHigh);
    await user.type(inputAfterClampHigh, '-4');
    fireEvent.blur(inputAfterClampHigh);
    expect(screen.getByRole('spinbutton', { name: costs.optimization.keepRecentLabel })).toHaveValue('1');

    // Arrow stepping still updates value and persists across remount.
    const inputAfterClampLow = screen.getByRole('spinbutton', { name: costs.optimization.keepRecentLabel });
    await user.click(inputAfterClampLow);
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('spinbutton', { name: costs.optimization.keepRecentLabel })).toHaveValue('2');

    // Reset Defaults externally resyncs the displayed value back to default (5).
    vi.spyOn(Message, 'info').mockImplementation(() => undefined);
    await user.click(screen.getByRole('button', { name: costs.settings.resetDefaults }));
    expect(screen.getByRole('spinbutton', { name: costs.optimization.keepRecentLabel })).toHaveValue('5');
  });

  it('places the responsive 2-column grid inside a dedicated query container rather than self-querying', async () => {
    await renderPanel();
    const container = screen.getByTestId('token-optimization-panel');
    expect(container.children).toHaveLength(1);
    const grid = container.firstElementChild as HTMLElement;
    expect(grid.children).toHaveLength(2);
    expect(grid.className).toContain('panelGrid');
  });
});
