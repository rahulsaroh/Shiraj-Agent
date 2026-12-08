/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { OrgConversation } from '@/types/organization';
import { OrgChatHistoryPopover } from '@/renderer/pages/organization/components/teamChat/OrgChatHistoryPopover';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: Record<string, unknown>) => {
      if (!opts?.defaultValue) return _key;
      let text = String(opts.defaultValue);
      if (opts.count !== undefined) {
        text = text.replace('{{count}}', String(opts.count));
      }
      return text;
    },
  }),
}));

const makeConversation = (
  id: string,
  title: string,
  userPrompt: string,
  assistantReply: string,
  timestamp: number
): OrgConversation => ({
  id,
  title,
  type: 'ceo_directive',
  sourceNodeId: 'root-ceo',
  targetNodeId: 'root-ceo',
  timestamp,
  summary: assistantReply,
  messages: [
    { id: `${id}-u`, sender: 'User', role: 'user', content: userPrompt, timestamp },
    { id: `${id}-a`, sender: 'Root CEO', role: 'assistant', content: assistantReply, timestamp: timestamp + 10 },
  ],
  mode: 'organization',
});

describe('OrgChatHistoryPopover', () => {
  it('opens history, searches across message content, and selects a conversation', () => {
    const onSelect = vi.fn();
    const convs: OrgConversation[] = [
      makeConversation(
        'conv-1',
        'Q3 Roadmap',
        'Create a Q3 engineering roadmap for mobile',
        'Here is the mobile roadmap.',
        Date.now() - 10_000
      ),
      makeConversation(
        'conv-2',
        'Budget Review',
        'Audit cloud infrastructure costs for staging',
        'Staging costs can be reduced by 20%.',
        Date.now() - 5_000
      ),
    ];

    render(
      <OrgChatHistoryPopover conversations={convs} activeConversationId='conv-2' onSelectConversation={onSelect} />
    );

    fireEvent.click(screen.getByTestId('org-chat-history-btn'));
    expect(screen.getByText('Q3 Roadmap')).toBeTruthy();
    expect(screen.getByText('Budget Review')).toBeTruthy();

    const searchInput = screen.getByPlaceholderText('Search prompts, tasks, or messages...');
    fireEvent.change(searchInput, { target: { value: 'mobile roadmap' } });

    expect(screen.getByText('Q3 Roadmap')).toBeTruthy();
    expect(screen.queryByText('Budget Review')).toBeNull();

    fireEvent.click(screen.getByText('Q3 Roadmap'));
    expect(onSelect).toHaveBeenCalledWith('conv-1');
  });
});
