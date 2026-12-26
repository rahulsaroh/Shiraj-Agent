/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { clearCostLedgerForTesting, getQuotaLimits, setQuotaLimits } from '@/common/costs';
import { CostsModalContent } from '@/renderer/components/costs';
import costs from '@/renderer/services/i18n/locales/en-US/costs.json';
import conversation from '@/renderer/services/i18n/locales/en-US/conversation.json';
import common from '@/renderer/services/i18n/locales/en-US/common.json';

vi.mock('@/renderer/components/costs/TokenOptimizationPanel', () => ({
  TokenOptimizationPanel: () => <div data-testid='token-opt-panel' />,
}));

async function renderCostsModal() {
  const i18n = createInstance();
  await i18n.init({
    lng: 'en-US',
    resources: { 'en-US': { translation: { costs, conversation, common } } },
  });
  return render(
    <I18nextProvider i18n={i18n}>
      <CostsModalContent />
    </I18nextProvider>
  );
}

describe('CostsModalContent quota limit inputs', () => {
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

  it('allows typing multi-digit and decimal values directly without resetting mid-keystroke and commits on blur', async () => {
    const user = userEvent.setup();
    await renderCostsModal();

    const fiveHourInput = screen.getByRole('spinbutton', { name: '5h Window' });
    await user.click(fiveHourInput);
    await user.type(fiveHourInput, '0.75');
    // Keystrokes are preserved verbatim while typing, not wiped on '0' or reformatted mid-entry.
    expect(fiveHourInput).toHaveValue('0.75');
    // Store is not updated until blur or Enter.
    expect(getQuotaLimits().fiveHour).toBeUndefined();

    fireEvent.blur(fiveHourInput);
    expect(getQuotaLimits().fiveHour).toBe(0.75);
    expect(fiveHourInput).toHaveValue('0.75');

    const weeklyInput = screen.getByRole('spinbutton', { name: 'Weekly (7d)' });
    await user.click(weeklyInput);
    await user.type(weeklyInput, '125.5');
    expect(weeklyInput).toHaveValue('125.5');
    fireEvent.blur(weeklyInput);
    expect(getQuotaLimits().weekly).toBe(125.5);
    expect(weeklyInput).toHaveValue('125.50');
  });

  it('commits typed values on Enter across daily and monthly fields', async () => {
    const user = userEvent.setup();
    await renderCostsModal();

    const dailyInput = screen.getByRole('spinbutton', { name: 'Daily' });
    await user.click(dailyInput);
    await user.type(dailyInput, '25.25{Enter}');
    expect(getQuotaLimits().daily).toBe(25.25);

    const monthlyInput = screen.getByRole('spinbutton', { name: 'Monthly' });
    await user.click(monthlyInput);
    await user.type(monthlyInput, '1500{Enter}');
    expect(getQuotaLimits().monthly).toBe(1500);
  });

  it('allows clearing an existing limit and treats 0 as no limit on blur', async () => {
    setQuotaLimits({ fiveHour: 10, monthly: 200 });
    const user = userEvent.setup();
    await renderCostsModal();

    const fiveHourInput = screen.getByRole('spinbutton', { name: '5h Window' });
    expect(fiveHourInput).toHaveValue('10.00');
    await user.clear(fiveHourInput);
    expect(fiveHourInput).toHaveValue('');
    fireEvent.blur(fiveHourInput);
    expect(getQuotaLimits().fiveHour).toBeNull();
    expect(fiveHourInput).toHaveValue('');

    const monthlyInput = screen.getByRole('spinbutton', { name: 'Monthly' });
    await user.clear(monthlyInput);
    await user.type(monthlyInput, '0');
    expect(monthlyInput).toHaveValue('0');
    fireEvent.blur(monthlyInput);
    expect(getQuotaLimits().monthly).toBeNull();
    expect(screen.getByRole('spinbutton', { name: 'Monthly' })).toHaveValue('');
  });

  it('continues supporting keyboard arrow stepping and external limit updates', async () => {
    setQuotaLimits({ fiveHour: 5 });
    const user = userEvent.setup();
    await renderCostsModal();

    const fiveHourInput = screen.getByRole('spinbutton', { name: '5h Window' });
    await user.click(fiveHourInput);
    await user.keyboard('{ArrowUp}');
    expect(getQuotaLimits().fiveHour).toBe(6);

    act(() => {
      setQuotaLimits({ fiveHour: 42 });
    });
    expect(screen.getByRole('spinbutton', { name: '5h Window' })).toHaveValue('42.00');
  });

  it('handles stepper edge cases cleanly when allowZero is false (up from empty and down to 0)', async () => {
    const user = userEvent.setup();
    await renderCostsModal();

    const fiveHourInput = screen.getByRole('spinbutton', { name: '5h Window' });
    await user.click(fiveHourInput);

    // Stepping down from empty keeps display empty instead of showing a stale 0.00.
    await user.keyboard('{ArrowDown}');
    expect(getQuotaLimits().fiveHour).toBeUndefined();
    expect(screen.getByRole('spinbutton', { name: '5h Window' })).toHaveValue('');

    // Stepping up from empty advances directly to 1.00 and preserves focus for subsequent steps.
    await user.keyboard('{ArrowUp}');
    expect(getQuotaLimits().fiveHour).toBe(1);
    expect(screen.getByRole('spinbutton', { name: '5h Window' })).toHaveValue('1.00');

    await user.keyboard('{ArrowUp}');
    expect(getQuotaLimits().fiveHour).toBe(2);
    expect(screen.getByRole('spinbutton', { name: '5h Window' })).toHaveValue('2.00');

    // Stepping down from 1.00 to 0 clears both the store and displayed value immediately.
    await user.keyboard('{ArrowDown}');
    expect(getQuotaLimits().fiveHour).toBe(1);
    await user.keyboard('{ArrowDown}');
    expect(getQuotaLimits().fiveHour).toBeNull();
    expect(screen.getByRole('spinbutton', { name: '5h Window' })).toHaveValue('');
  });

  it('handles invalid input (letters, lone minus, negatives) sensibly and reloads persisted limits', async () => {
    setQuotaLimits({ daily: 15.5 });
    const user = userEvent.setup();
    const firstRender = await renderCostsModal();

    const dailyInput = screen.getByRole('spinbutton', { name: 'Daily' });
    expect(dailyInput).toHaveValue('15.50');

    // Letters are ignored; existing value remains intact.
    await user.click(dailyInput);
    await user.type(dailyInput, 'abc');
    fireEvent.blur(dailyInput);
    expect(getQuotaLimits().daily).toBe(15.5);
    expect(screen.getByRole('spinbutton', { name: 'Daily' })).toHaveValue('15.50');

    // Lone minus reverts to the last committed value on blur.
    const dailyAfterLetters = screen.getByRole('spinbutton', { name: 'Daily' });
    await user.clear(dailyAfterLetters);
    await user.type(dailyAfterLetters, '-');
    fireEvent.blur(dailyAfterLetters);
    expect(getQuotaLimits().daily).toBe(15.5);
    expect(screen.getByRole('spinbutton', { name: 'Daily' })).toHaveValue('15.50');

    // Negative numbers clear an optional allowZero=false limit on blur.
    const dailyAfterMinus = screen.getByRole('spinbutton', { name: 'Daily' });
    await user.clear(dailyAfterMinus);
    await user.type(dailyAfterMinus, '-5');
    fireEvent.blur(dailyAfterMinus);
    expect(getQuotaLimits().daily).toBeNull();
    expect(screen.getByRole('spinbutton', { name: 'Daily' })).toHaveValue('');

    // Save a new value, unmount, and remount to confirm persisted reload.
    const dailyAfterClear = screen.getByRole('spinbutton', { name: 'Daily' });
    await user.click(dailyAfterClear);
    await user.type(dailyAfterClear, '2500.75{Enter}');
    expect(getQuotaLimits().daily).toBe(2500.75);

    firstRender.unmount();
    await renderCostsModal();
    expect(screen.getByRole('spinbutton', { name: 'Daily' })).toHaveValue('2500.75');
  });
});
