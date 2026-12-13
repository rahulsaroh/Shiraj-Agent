/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

// Guards the digest screen against literal `{{...}}` placeholders leaking into
// rendered text (scorecard defect #4): `today.title` interpolates `dateString`
// and `today.delivered` interpolates `channels`. Assertions check the real
// interpolated value appears and no unresolved placeholder survives. Covered in
// en-US, de-DE (compact-number locale) and fa-IR (RTL).
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import enUS from '@/renderer/services/i18n/locales/en-US/today.json';
import deDE from '@/renderer/services/i18n/locales/de-DE/today.json';
import faIR from '@/renderer/services/i18n/locales/fa-IR/today.json';

import i18n from '@/renderer/services/i18n';
import TodayPage from '@/renderer/pages/today/TodayPage';
import { useLatestDigest, deliverDigest } from '@/common/digest';

const arcoMessageSuccessMock = vi.hoisted(() => vi.fn());

vi.mock('@arco-design/web-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@arco-design/web-react')>();
  return {
    ...actual,
    Message: {
      ...actual.Message,
      success: arcoMessageSuccessMock,
    },
  };
});

vi.mock('@/common/digest', () => ({
  useLatestDigest: vi.fn(),
  generateMorningDigest: vi.fn(),
  saveLatestDigest: vi.fn(),
  deliverDigest: vi.fn(),
}));

// TodayPage's `useTranslation()` reads the default i18next instance, so we add
// per-locale 'today' bundles and switch language directly on that instance.
const PER_LOCALE: Array<[string, typeof enUS]> = [
  ['en-US', enUS],
  ['de-DE', deDE],
  ['fa-IR', faIR],
];

async function renderToday(lng: string, locale: typeof enUS) {
  void i18n.addResourceBundle(lng, 'today', locale as Record<string, unknown>, true, true);
  await i18n.changeLanguage(lng);

  render(
    <MemoryRouter>
      <TodayPage />
    </MemoryRouter>
  );
}

describe('today digest interpolation (no leaked {{ placeholders)', () => {
  afterEach(async () => {
    cleanup();
    await i18n.changeLanguage('en-US');
  });

  const dateString = '2025-08-17';

  for (const [lng, locale] of PER_LOCALE) {
    describe(lng, () => {
      it('renders today.title with the real dateString, never literal {{dateString}}', async () => {
        vi.mocked(useLatestDigest).mockReturnValue({
          digest: {
            id: `digest_${dateString}`,
            generatedAt: Date.UTC(2025, 7, 17),
            periodStart: 0,
            periodEnd: Date.UTC(2025, 7, 17),
            dateString,
            runs: { completed: 0, failed: 0, waiting: 0, paused: 0, total: 0, items: [] },
            outputs: [],
            spend: { totalSpend: 0, hasUnknown: false, costText: '0.00' },
            approvals: [],
            markdown: '',
          },
          refresh: vi.fn(),
        } as never);

        await renderToday(lng, locale);

        const title = screen.getByRole('heading', { level: 4 });
        expect(title.textContent).toContain(dateString);
        expect(title.textContent).not.toMatch(/\{\{[^}]*\}\}/);
      });

      it('renders today.delivered with real channel names in the success toast', async () => {
        vi.mocked(deliverDigest).mockResolvedValue({
          deliveredChannels: ['GitHub', 'Slack'],
        } as never);

        await renderToday(lng, locale);

        await act(async () => {
          const send = screen.getByRole('button', { name: /Send to Channels/i });
          fireEvent.click(send);
        });

        const deliveredMsg = arcoMessageSuccessMock.mock.calls.at(-1)?.[0];
        expect(deliveredMsg).toContain('GitHub');
        expect(deliveredMsg).not.toMatch(/\{\{[^}]*\}\}/);
      });
    });
  }
});
