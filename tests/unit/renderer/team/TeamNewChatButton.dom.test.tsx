/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => {
      const labels: Record<string, string> = {
        'team.organization.newChat': 'New chat',
        'team.organization.newChatCurrentWindow': 'Start new chat in current window',
        'team.organization.newChatSideBySide': 'Start new chat in side-by-side mode',
      };
      return labels[key] ?? key;
    },
    i18n: { language: 'en-US' },
  }),
}));

// TeamPage imports heavyweight modules; mock only the unrelated side effects
vi.mock('@/common', () => ({
  ipcBridge: {
    org: { onOrgEvent: vi.fn(() => vi.fn()) },
    team: new Proxy({}, { get: () => ({ invoke: vi.fn(), on: vi.fn(() => vi.fn()) }) }),
    cron: { removeJob: { invoke: vi.fn() } },
    assistant: { list: { invoke: vi.fn(async () => []) } },
  },
}));

import { TeamNewChatButton } from '@/renderer/pages/team/TeamPage';

describe('TeamNewChatButton', () => {
  it('calls onNewChat directly when onNewChatSideBySide is not provided', () => {
    const onNewChat = vi.fn();
    render(<TeamNewChatButton onNewChat={onNewChat} />);

    fireEvent.click(screen.getByTestId('team-header-new-chat-btn'));
    expect(onNewChat).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('team-new-chat-side-by-side')).toBeNull();
  });

  it('opens dropdown with current window and side-by-side options and calls the matching handler', async () => {
    const onNewChat = vi.fn();
    const onNewChatSideBySide = vi.fn();
    render(<TeamNewChatButton onNewChat={onNewChat} onNewChatSideBySide={onNewChatSideBySide} />);

    fireEvent.click(screen.getByTestId('team-header-new-chat-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('team-new-chat-current-window')).toBeTruthy();
      expect(screen.getByTestId('team-new-chat-side-by-side')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('team-new-chat-current-window'));
    expect(onNewChat).toHaveBeenCalledTimes(1);
    expect(onNewChatSideBySide).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('team-header-new-chat-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('team-new-chat-side-by-side')).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId('team-new-chat-side-by-side'));
    expect(onNewChatSideBySide).toHaveBeenCalledTimes(1);
  });
});
