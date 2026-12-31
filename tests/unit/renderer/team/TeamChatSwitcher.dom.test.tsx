/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TTeam } from '@/common/types/team/teamTypes';
import { registerChatInGroup, resetWorkplaceTeamChatStoreForTest, TeamChatSwitcher } from '@/renderer/pages/team/chats';

const mockNavigate = vi.fn();
const mockRefresh = vi.fn().mockResolvedValue(undefined);
const mockCreateChat = vi.fn();
const mockDeleteChat = vi.fn();

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string; title?: string }) => opts?.defaultValue ?? key,
  }),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return {
    ...actual,
    Message: {
      ...actual.Message,
      success: vi.fn(),
      error: vi.fn(),
    },
  };
});

vi.mock('@renderer/components/layout/Sider/useSiderTeamRunning', () => ({
  useSiderTeamRunning: () => () => false,
}));

vi.mock('@renderer/pages/team/chats/workplaceTeamChatService', () => ({
  createWorkplaceTeamChat: (...args: unknown[]) => mockCreateChat(...args),
  deleteWorkplaceTeamChat: (...args: unknown[]) => mockDeleteChat(...args),
  deleteWorkplaceTeamGroup: vi.fn(),
  renameWorkplaceTeamGroup: vi.fn(),
}));

const teamMain: TTeam = {
  id: 'team-main',
  user_id: 'user-1',
  name: 'Builder Team',
  workspace: '/tmp/ws',
  workspace_mode: 'shared',
  leader_assistant_id: 'slot-1',
  assistants: [],
  created_at: 1,
  updated_at: 1,
};

const teamSecond: TTeam = {
  ...teamMain,
  id: 'team-chat-2',
};

describe('TeamChatSwitcher', () => {
  beforeEach(() => {
    localStorage.clear();
    resetWorkplaceTeamChatStoreForTest();
    vi.clearAllMocks();
    registerChatInGroup(teamMain, teamSecond, 'Release Prep', 'Main Chat');
  });

  afterEach(() => {
    cleanup();
  });

  it('shows active chat title in switcher pill and lists sibling chats', async () => {
    render(<TeamChatSwitcher team={teamMain} allTeams={[teamMain, teamSecond]} onRefreshTeams={mockRefresh} />);

    const switcher = screen.getByTestId('team-chat-switcher');
    expect(switcher.textContent).toContain('Main Chat');

    await act(async () => {
      fireEvent.click(switcher);
    });
    expect(screen.getByTestId('team-chat-switcher-item-team-main')).toBeTruthy();
    expect(screen.getByTestId('team-chat-switcher-item-team-chat-2')).toBeTruthy();
  });

  it('switches to another chat and navigates', async () => {
    render(<TeamChatSwitcher team={teamMain} allTeams={[teamMain, teamSecond]} onRefreshTeams={mockRefresh} />);

    await act(async () => {
      fireEvent.click(screen.getByTestId('team-chat-switcher'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('team-chat-switcher-item-team-chat-2'));
    });
    expect(mockNavigate).toHaveBeenCalledWith('/team/team-chat-2');
  });

  it('creates a new chat and guards against double-click', async () => {
    let resolveCreate!: (val: { groupId: string; chatId: string }) => void;
    mockCreateChat.mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve;
      })
    );

    render(<TeamChatSwitcher team={teamMain} allTeams={[teamMain, teamSecond]} onRefreshTeams={mockRefresh} />);

    const newBtn = screen.getByTestId('team-header-new-chat-btn');
    fireEvent.click(newBtn);
    fireEvent.click(newBtn);

    expect(mockCreateChat).toHaveBeenCalledTimes(1);

    resolveCreate({ groupId: 'team-main', chatId: 'team-chat-3' });
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/team/team-chat-3'));
    expect(mockRefresh).toHaveBeenCalled();
  });
});
