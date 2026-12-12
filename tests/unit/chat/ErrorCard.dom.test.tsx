/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ErrorCard from '@/renderer/components/chat/ErrorCard';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

const payloads = {
  license403:
    '[Inference Error: {"message":"403 Forbidden - Verify your account. No valid license found for this account.","status":403}]',
  timeout504: '[Inference Error: {"message":"504 Gateway Timeout - Fetch timeout after 110000ms","status":504}]',
  unknown: 'weird upstream blob without a status',
};

describe('ErrorCard', () => {
  it('renders a plain-language card for the 403 license sample without raw JSON in the body', () => {
    render(<ErrorCard payload={payloads.license403} onCopy={vi.fn()} />);
    expect(screen.getByText('common.chatError.access.title')).toBeInTheDocument();
    expect(screen.queryByText(/403 Forbidden/)).not.toBeInTheDocument();
  });

  it('renders a timeout card for the 504 sample', () => {
    render(<ErrorCard payload={payloads.timeout504} onCopy={vi.fn()} />);
    expect(screen.getByText('common.chatError.timeout.title')).toBeInTheDocument();
  });

  it('renders a safe generic card for unknown shapes', () => {
    render(<ErrorCard payload={payloads.unknown} onCopy={vi.fn()} />);
    expect(screen.getByText('common.chatError.unknown.title')).toBeInTheDocument();
  });

  it('exposes the raw payload only behind the details expander and fires onCopy', () => {
    const onCopy = vi.fn();
    render(<ErrorCard payload={payloads.unknown} onCopy={onCopy} />);
    expect(screen.queryByText(/weird upstream blob/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('common.error_details'));
    expect(screen.getByText(/weird upstream blob/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('common.copy'));
    expect(onCopy).toHaveBeenCalledTimes(1);
  });

  it('offers retry and settings actions when provided', () => {
    const onRetry = vi.fn();
    const onOpenSettings = vi.fn();
    render(
      <ErrorCard payload={payloads.license403} onCopy={vi.fn()} onRetry={onRetry} onOpenSettings={onOpenSettings} />
    );
    fireEvent.click(screen.getByText('common.retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('team.organization.goToSettings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});
