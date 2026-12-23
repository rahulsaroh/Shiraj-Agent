/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { act, render, screen, within } from '@testing-library/react';
import { configService } from '@/common/config/configService';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import en from '@/renderer/services/i18n/locales/en-US/conversation.json';
import type { TokenUsageData } from '@/common/config/storage';
import MessageTokenUsage from '@/renderer/pages/conversation/Messages/components/MessageTokenUsage';

let mockLanguage = 'en-US';
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const name = key.replace('conversation.contextUsage.', '') as keyof typeof en.contextUsage;
      const text = en.contextUsage[name] ?? key;
      return Object.entries(options ?? {}).reduce(
        (acc, [variable, value]) => acc.replaceAll(`{{${variable}}}`, String(value)),
        text
      );
    },
    i18n: { language: mockLanguage },
  }),
}));

import ContextUsageIndicator, {
  formatCostAmount,
  formatTokenCount,
} from '@/renderer/components/agent/ContextUsageIndicator';

describe('ContextUsageIndicator', () => {
  beforeEach(() => {
    mockLanguage = 'en-US';
    configService.reset();
  });

  it('renders nothing without usage', () => {
    const { container } = render(<ContextUsageIndicator tokenUsage={null} context_limit={1000} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('hides and restores the row in an open chat as the preference changes', () => {
    const { container } = render(<ContextUsageIndicator tokenUsage={{ total_tokens: 500 }} context_limit={1000} />);
    expect(container).not.toBeEmptyDOMElement();
    act(() => configService.setLocal('ui.showChatTokenUsage', false));
    expect(container).toBeEmptyDOMElement();
    act(() => configService.setLocal('ui.showChatTokenUsage', true));
    expect(container).not.toBeEmptyDOMElement();
  });

  it('starts hidden when the saved preference is disabled', async () => {
    const fetchSettings = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ 'ui.showChatTokenUsage': false }));
    try {
      await configService.initialize();
    } finally {
      fetchSettings.mockRestore();
    }
    const { container } = render(<ContextUsageIndicator tokenUsage={{ total_tokens: 500 }} context_limit={1000} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('omits estimated per-message usage while retaining context estimates', () => {
    render(
      <MessageTokenUsage
        tokenUsage={{ total_tokens: 1111, estimated: true, breakdown: { input_tokens: 420, output_tokens: 691 } }}
      />
    );
    expect(screen.queryByTestId('message-token-usage')).not.toBeInTheDocument();
  });

  it('discloses estimates before opening details and does not present an estimated cache zero as reported', async () => {
    render(
      <ContextUsageIndicator
        tokenUsage={{
          total_tokens: 1111,
          estimated: true,
          breakdown: { input_tokens: 420, output_tokens: 691, cached_tokens: 0 },
        }}
        context_limit={0}
      />
    );
    expect(screen.getByText('Includes estimated token counts.')).toBeVisible();
    expect(screen.getByText('Input ≈ 420')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Usage details' }));
    expect(screen.getByText('Cache', { selector: 'dt' }).nextElementSibling).toHaveTextContent('Not reported');
  });

  it('opens and closes details with the keyboard', async () => {
    const user = userEvent.setup();
    render(
      <ContextUsageIndicator
        tokenUsage={{ total_tokens: 1500 }}
        context_limit={0}
        modelName='Beam 1.0'
        providerName='Kilo Gateway'
      />
    );
    const button = screen.getByRole('button', { name: 'Usage details' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.tab();
    await user.keyboard('{Enter}');
    expect(screen.getByText('Kilo Gateway')).toBeVisible();
    await user.keyboard(' ');
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('uses context occupancy rather than cumulative billing for the percentage', async () => {
    render(
      <ContextUsageIndicator
        tokenUsage={{ total_tokens: 5000, context_tokens: 2000 }}
        cumulativeUsage={{ total_tokens: 90000 }}
        context_limit={10000}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: 'Usage details' }));
    expect(screen.getByTestId('chat-window-token-usage')).toHaveTextContent('90.0K');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '20');
  });

  it('does not infer context occupancy from a turn or session total', async () => {
    render(
      <ContextUsageIndicator
        tokenUsage={{ total_tokens: 5000 }}
        cumulativeUsage={{ total_tokens: 90000 }}
        context_limit={10000}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: 'Usage details' }));
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByText('Context usage unavailable')).toBeVisible();
  });

  it('sums reported turn counters instead of context snapshots', () => {
    const first = { total_tokens: 30000, context_tokens: 30000, breakdown: { input_tokens: 100, output_tokens: 20 } };
    const last = { total_tokens: 40000, context_tokens: 40000, breakdown: { input_tokens: 200, output_tokens: 30 } };
    render(
      <ContextUsageIndicator
        tokenUsage={last}
        cumulativeUsage={{ total_tokens: 70000 }}
        turnsUsage={{ first, last }}
        context_limit={100000}
      />
    );
    expect(screen.getByTestId('chat-window-token-usage')).toHaveTextContent('350');
  });

  it('shows only the latest context snapshot when turn counters are unavailable', async () => {
    const snapshot = { total_tokens: 40000, context_tokens: 40000 };
    render(
      <ContextUsageIndicator
        tokenUsage={snapshot}
        cumulativeUsage={{ total_tokens: 70000 }}
        turnsUsage={{ snapshot }}
        context_limit={100000}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: 'Usage details' }));
    expect(screen.getByTestId('chat-window-token-usage')).toHaveTextContent('40.0K');
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('0 recorded turns')).toBeVisible();
  });

  it('clamps an overfull context bar and still displays the actual percentage', async () => {
    render(<ContextUsageIndicator tokenUsage={{ total_tokens: 1500, context_tokens: 1500 }} context_limit={1000} />);
    await userEvent.click(screen.getByRole('button', { name: 'Usage details' }));
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getByText(/1.5K \/ 1.0K/)).toHaveTextContent('150.0%');
  });

  it('shows unknown counters as not reported and preserves reported zero cost', async () => {
    render(
      <ContextUsageIndicator
        tokenUsage={{ total_tokens: 1500, cost: { amount: 0, currency: 'USD' } }}
        context_limit={0}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: 'Usage details' }));
    const details = screen.getByText('Input', { selector: 'dt' }).parentElement!;
    expect(within(details).getAllByText('Not reported')).toHaveLength(6);
    expect(within(details).getByText('$0.00')).toBeVisible();
  });

  it('uses the latest reported session cost rather than summed snapshots', async () => {
    render(
      <ContextUsageIndicator
        tokenUsage={{ total_tokens: 1500, cost: { amount: 0.42, currency: 'USD' } }}
        cumulativeUsage={{ total_tokens: 3000, cost: { amount: 0.75, currency: 'USD' } }}
        context_limit={0}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: 'Usage details' }));
    expect(screen.getAllByText(/\$0.42/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/\$0.75/)).toBeNull();
  });

  it('labels estimated history and limits the chart to the latest 24 recorded turns', async () => {
    const turns: Record<string, TokenUsageData> = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [String(i), { total_tokens: i + 1, estimated: i === 0 }])
    );
    render(
      <ContextUsageIndicator
        tokenUsage={null}
        cumulativeUsage={{ total_tokens: 465 }}
        turnsUsage={turns}
        context_limit={0}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: 'Usage details' }));
    expect(screen.getByRole('img').children).toHaveLength(24);
    expect(screen.getByText('30 recorded turns')).toBeVisible();
    expect(screen.getByText('Includes estimated token counts.')).toBeVisible();
  });

  it('updates the current model and localized counters when props change', async () => {
    mockLanguage = 'de-DE';
    const { rerender } = render(
      <ContextUsageIndicator
        tokenUsage={{ total_tokens: 12600, breakdown: { input_tokens: 12600 } }}
        context_limit={0}
        modelName='Model A'
      />
    );
    rerender(
      <ContextUsageIndicator
        tokenUsage={{ total_tokens: 12600, breakdown: { input_tokens: 12600 } }}
        context_limit={0}
        modelName='Model B'
      />
    );
    await userEvent.click(screen.getByRole('button', { name: 'Usage details' }));
    expect(screen.getByTestId('chat-window-token-usage')).toHaveTextContent('12,6K');
    expect(screen.getByText('Current model: Model B')).toBeVisible();
    expect(screen.queryByText('Model A')).toBeNull();
  });
});

describe('formatTokenCount', () => {
  it('formats thousands and millions', () => {
    expect(formatTokenCount(999, 'en-US')).toBe('999');
    expect(formatTokenCount(12_600, 'en-US')).toBe('12.6K');
    expect(formatTokenCount(1_000_000, 'en-US', true)).toBe('1M');
  });

  it('keeps the K/M suffix but localises the decimal separator', () => {
    // Intl compact notation is not usable here: de-DE renders 12600 as
    // "12.600", which reads as a grouped integer rather than a compact one.
    expect(formatTokenCount(12_600, 'de-DE')).toBe('12,6K');
    expect(formatTokenCount(262_144, 'fr-FR')).toBe('262,1K');
    expect(formatTokenCount(1_000_000, 'de-DE', true)).toBe('1M');
  });

  it('collapses a trailing zero decimal exactly as before', () => {
    // 1.04M renders as "1.0M" at one decimal, so it collapses to "1M".
    expect(formatTokenCount(1_040_000, 'en-US', true)).toBe('1M');
    expect(formatTokenCount(1_040_000, 'en-US')).toBe('1.0M');
  });
});

describe('formatCostAmount', () => {
  it('formats in the given app language', () => {
    expect(formatCostAmount({ amount: 0.42, currency: 'USD' }, 'en-US')).toBe('$0.42');
    expect(formatCostAmount({ amount: 0.42, currency: 'USD' }, 'de-DE')).toBe('0,42\u00a0$');
  });

  it('keeps four fraction digits for ordinary amounts', () => {
    expect(formatCostAmount({ amount: 0, currency: 'USD' }, 'en-US')).toBe('$0.00');
    expect(formatCostAmount({ amount: 0.0001, currency: 'USD' }, 'en-US')).toBe('$0.0001');
    expect(formatCostAmount({ amount: 1.2345, currency: 'USD' }, 'en-US')).toBe('$1.2345');
    expect(formatCostAmount({ amount: 12.3, currency: 'USD' }, 'en-US')).toBe('$12.30');
    // Significant digits applied across the whole range would render this as
    // "$1,200"; large amounts must keep their fraction digits.
    expect(formatCostAmount({ amount: 1234.5678, currency: 'USD' }, 'en-US')).toBe('$1,234.5678');
  });

  it('does not round a sub-cent charge down to "$0.00"', () => {
    // A single cheap turn bills fractions of a cent. Four fraction digits round
    // these to zero, which reads as free.
    expect(formatCostAmount({ amount: 0.00003, currency: 'USD' }, 'en-US')).toBe('$0.00003');
    expect(formatCostAmount({ amount: 0.000012, currency: 'USD' }, 'en-US')).toBe('$0.000012');
    expect(formatCostAmount({ amount: 0.00003, currency: 'USD' }, 'de-DE')).toBe('0,00003\u00a0$');
  });

  it('falls back to "<amount> <code>" for a currency code Intl cannot render', () => {
    expect(formatCostAmount({ amount: 0.42, currency: 'US' }, 'en-US')).toBe('0.4200 US');
    // The fallback must honour significant digits too, or it reintroduces the
    // "$0.00" rounding it was meant to avoid.
    expect(formatCostAmount({ amount: 0.00003, currency: 'US' }, 'en-US')).toBe('0.00003 US');
  });
});
