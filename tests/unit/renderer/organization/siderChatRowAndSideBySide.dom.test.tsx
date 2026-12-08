/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrgConversation } from '@/types/organization';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (key === 'team.organization.activity.working') return 'Working';
      if (key === 'team.organization.openSideBySide') return 'Open side by side';
      if (key === 'team.organization.moreActions') return 'More actions';
      return (opts?.defaultValue as string) || key;
    },
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      getRunState: { invoke: vi.fn(async () => null) },
      runAccepted: { on: vi.fn(() => () => {}) },
      runStarted: { on: vi.fn(() => () => {}) },
      runUpdated: { on: vi.fn(() => () => {}) },
      runCompleted: { on: vi.fn(() => () => {}) },
      runCancelled: { on: vi.fn(() => () => {}) },
      runFailed: { on: vi.fn(() => () => {}) },
    },
    org: {
      saveData: vi.fn(async () => undefined),
      loadData: vi.fn(async () => null),
      getMembers: vi.fn(async () => []),
      getProjects: vi.fn(async () => []),
      saveProjects: vi.fn(async () => true),
    },
  },
}));

vi.mock('@/renderer/services/i18n', () => ({
  default: {
    t: (key: string, opts?: Record<string, unknown>) => (opts?.defaultValue as string) || key,
  },
}));

import { SiderChatRow } from '@/renderer/components/layout/Sider/SiderChatRow';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';

const makeConv = (id: string, title: string): OrgConversation => ({
  id,
  title,
  type: 'dept_head',
  sourceNodeId: 'dept-1',
  targetNodeId: 'dept-1',
  timestamp: Date.now(),
  messages: [{ id: 'm1', sender: 'User', role: 'user', content: 'Hello', timestamp: Date.now() }],
});

describe('SiderChatRow working indicator and side-by-side menu', () => {
  it('renders a glowing green dot and Working status when isWorking is true', () => {
    const conv = makeConv('conv-1', 'Active Chat');
    render(
      <SiderChatRow
        conversation={conv}
        isSelected={false}
        isWorking={true}
        relativeTime='Just now'
        onSelect={vi.fn()}
      />
    );

    expect(screen.getByTestId('chat-working-dot-conv-1')).toBeTruthy();
    expect(screen.getByText('Working')).toBeTruthy();
  });

  it('does not render working dot when idle', () => {
    const conv = makeConv('conv-2', 'Idle Chat');
    render(
      <SiderChatRow
        conversation={conv}
        isSelected={false}
        isWorking={false}
        relativeTime='22m ago'
        onSelect={vi.fn()}
      />
    );

    expect(screen.queryByTestId('chat-working-dot-conv-2')).toBeNull();
    expect(screen.getByText('22m ago')).toBeTruthy();
  });

  it('shows Open side by side in the three-dots menu and calls onOpenSideBySide', () => {
    const conv = makeConv('conv-3', 'Split Chat');
    const onOpenSideBySide = vi.fn();
    render(
      <SiderChatRow
        conversation={conv}
        isSelected={false}
        relativeTime='1m ago'
        onSelect={vi.fn()}
        onOpenSideBySide={onOpenSideBySide}
      />
    );

    const moreButton = screen.getByRole('button', { name: 'More actions' });
    fireEvent.click(moreButton);

    const openSideBySideItem = screen.getByText('Open side by side');
    fireEvent.click(openSideBySideItem);

    expect(onOpenSideBySide).toHaveBeenCalledTimes(1);
  });
});

describe('useOrgStore workingConversationIds and openConversationIds', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('tracks workingConversationIds and side-by-side openConversationIds', () => {
    const { result } = renderHook(() => useOrgStore());
    const convA = makeConv('conv-a', 'Chat A');
    const convB = makeConv('conv-b', 'Chat B');

    act(() => {
      result.current.addOrgConversation(convA);
      result.current.addOrgConversation(convB);
      result.current.setSelectedConversationId('conv-a');
    });

    expect(result.current.openConversationIds).toEqual(['conv-a']);

    act(() => {
      result.current.openConversationSideBySide('conv-b');
    });

    expect(result.current.openConversationIds).toEqual(['conv-a', 'conv-b']);
    expect(result.current.selectedConversationId).toBe('conv-b');

    act(() => {
      result.current.setConversationWorking('conv-a', true);
      result.current.setConversationWorking('conv-b', true);
    });

    expect(result.current.workingConversationIds).toEqual(['conv-a', 'conv-b']);

    act(() => {
      result.current.setConversationWorking('conv-a', false);
      result.current.closeOpenConversation('conv-b');
    });

    expect(result.current.workingConversationIds).toEqual(['conv-b']);
    expect(result.current.openConversationIds).toEqual(['conv-a']);
    expect(result.current.selectedConversationId).toBe('conv-a');
  });

  it('replaces either pane in place and retains an empty conversation in the other pane', () => {
    const { result } = renderHook(() => useOrgStore());

    act(() => {
      result.current.addOrgConversation(makeConv('left', 'Left'));
      result.current.setSelectedConversationId('left');
      result.current.addOrgConversation({ ...makeConv('right', 'Right'), messages: [] });
      result.current.openConversationSideBySide('right');
      result.current.setSelectedConversationId('left', 'left');
      result.current.addOrgConversation({ ...makeConv('new-left', 'New left'), messages: [] });
      result.current.setSelectedConversationId('new-left', 'left');
    });
    expect(result.current.openConversationIds).toEqual(['new-left', 'right']);
    expect(result.current.conversations.some(({ id }) => id === 'right')).toBe(true);

    act(() => {
      result.current.addOrgConversation(makeConv('new-right', 'New right'));
      result.current.setSelectedConversationId('new-right', 'right');
      result.current.setSelectedConversationId('right', 'right');
    });
    expect(result.current.openConversationIds).toEqual(['new-left', 'new-right']);
    expect(result.current.selectedConversationId).toBe('new-right');
  });
});
