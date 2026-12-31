/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { OrgAgentMember, OrgConversation, OrgTeamNode } from '@/types/organization';
import {
  ChatHistoryButton,
  filterOrgConversationsForEntity,
  nativeTeamsToHistoryItems,
  toChatHistoryItems,
  type ChatHistoryItem,
} from '@/renderer/pages/organization/components/teamChat/history';
import { OrgTeamChatHeader } from '@/renderer/pages/organization/components/teamChat/OrgTeamChatHeader';

const mockTranslate = (key: string, opts?: Record<string, unknown>): string => {
  let str = (opts?.defaultValue as string) || key;
  if (opts) {
    for (const [k, v] of Object.entries(opts)) {
      str = str.replace(`{{${k}}}`, String(v));
    }
  }
  return str;
};

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: mockTranslate,
    i18n: { language: 'en-US' },
  }),
}));

const baseConv = (overrides: Partial<OrgConversation>): OrgConversation => ({
  id: 'conv-1',
  title: 'Default title',
  type: 'agent_direct',
  sourceNodeId: 'src',
  targetNodeId: 'tgt',
  timestamp: 1000,
  messages: [],
  ...overrides,
});

describe('entityHistory helpers', () => {
  const conversations: OrgConversation[] = [
    baseConv({
      id: 'ceo-old',
      title: 'CEO older',
      type: 'ceo_directive',
      targetNodeId: 'root-ceo',
      targetAgentId: 'agent-ceo',
      timestamp: 100,
      messages: [{ id: 'm1', sender: 'User', role: 'user', content: 'Plan Q1', timestamp: 100 }],
    }),
    baseConv({
      id: 'ceo-new',
      title: 'CEO newer',
      type: 'ceo_directive',
      targetNodeId: 'root-ceo',
      targetAgentId: 'agent-ceo',
      timestamp: 300,
      messages: [{ id: 'm2', sender: 'User', role: 'user', content: 'Plan Q2', timestamp: 300 }],
    }),
    baseConv({
      id: 'dept-1',
      title: 'Engineering Dept Chat',
      type: 'agent_direct',
      departmentId: 'dept-eng',
      targetAgentId: 'agent-dept-head',
      timestamp: 200,
    }),
    baseConv({
      id: 'proj-1',
      title: 'Alpha Project',
      type: 'team_execution',
      projectId: 'proj-alpha',
      teamId: 'team-alpha',
      assignmentSlots: { 'emp-alice': 'slot-alice' },
      timestamp: 400,
    }),
    baseConv({
      id: 'member-direct',
      title: 'Direct with Alice',
      type: 'agent_direct',
      targetAgentId: 'emp-alice-canon',
      timestamp: 500,
    }),
  ];

  it('filters and sorts Root CEO conversations newest first', () => {
    const result = filterOrgConversationsForEntity(conversations, { kind: 'ceo', agentId: 'agent-ceo' });
    expect(result.map((c) => c.id)).toEqual(['ceo-new', 'ceo-old']);
  });

  it('filters department conversations by departmentId or headAgentId', () => {
    const result = filterOrgConversationsForEntity(conversations, {
      kind: 'department',
      departmentId: 'dept-eng',
      headAgentId: 'agent-dept-head',
    });
    expect(result.map((c) => c.id)).toEqual(['dept-1']);
  });

  it('filters project conversations by projectId', () => {
    const result = filterOrgConversationsForEntity(conversations, { kind: 'project', projectId: 'proj-alpha' });
    expect(result.map((c) => c.id)).toEqual(['proj-1']);
  });

  it('filters team conversations by teamId', () => {
    const result = filterOrgConversationsForEntity(conversations, { kind: 'team', teamId: 'team-alpha' });
    expect(result.map((c) => c.id)).toEqual(['proj-1']);
  });

  it('filters member conversations by agentId, canonicalAgentId, slotId, and teamId', () => {
    const result = filterOrgConversationsForEntity(conversations, {
      kind: 'member',
      agentId: 'emp-alice',
      canonicalAgentId: 'emp-alice-canon',
      slotId: 'slot-alice',
    });
    expect(result.map((c) => c.id)).toEqual(['member-direct', 'proj-1']);
  });

  it('maps conversations to history items with fallback title and flags', () => {
    const items = toChatHistoryItems(
      [
        baseConv({
          id: 'untitled',
          title: '   ',
          timestamp: 900,
          messages: [{ id: 'u1', sender: 'User', role: 'user', content: 'Build login page', timestamp: 900 }],
        }),
      ],
      { activeConversationId: 'untitled', workingConversationIds: new Set(['untitled']) }
    );
    expect(items[0]).toMatchObject({
      id: 'untitled',
      title: 'Build login page',
      messageCount: 1,
      isCurrent: true,
      isWorking: true,
    });
  });

  it('converts native teams to history items filtered by assistant', () => {
    const teams: TTeam[] = [
      {
        id: 't-old',
        user_id: 'u1',
        name: 'Old Sprint',
        workspace: '/repo',
        leader_assistant_id: 'lead-a',
        created_at: 1,
        updated_at: 100,
        assistants: [
          {
            slot_id: 's1',
            conversation_id: 'c1',
            role: 'leader',
            assistant_id: 'lead-a',
            assistant_backend: 'claude',
            assistant_name: 'Alice',
            status: 'idle',
            context_reset: { supported: false, availability: 'leader_not_targetable' },
          },
        ],
      },
      {
        id: 't-other',
        user_id: 'u1',
        name: 'Other Team',
        workspace: '/repo',
        leader_assistant_id: 'lead-b',
        created_at: 1,
        updated_at: 200,
        assistants: [
          {
            slot_id: 's2',
            conversation_id: 'c2',
            role: 'leader',
            assistant_id: 'lead-b',
            assistant_backend: 'codex',
            assistant_name: 'Bob',
            status: 'idle',
            context_reset: { supported: false, availability: 'leader_not_targetable' },
          },
        ],
      },
    ];
    const items = nativeTeamsToHistoryItems(teams, {
      currentTeamId: 't-old',
      activeTeamIds: new Set(['t-old']),
      matchAssistantId: 'lead-a',
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: 't-old',
      title: 'Old Sprint',
      isCurrent: true,
      isWorking: true,
    });
  });
});

describe('ChatHistoryButton', () => {
  it('shows empty state when there are no previous chats', async () => {
    render(<ChatHistoryButton items={[]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByTestId('chat-history-btn'));
    expect(await screen.findByTestId('chat-history-btn-empty')).toBeInTheDocument();
    expect(screen.getByText('No previous chats yet')).toBeInTheDocument();
  });

  it('lists previous chats, displays badges, selects a chat, and triggers new chat', async () => {
    const onSelect = vi.fn();
    const onNewChat = vi.fn();
    const items: ChatHistoryItem[] = [
      {
        id: 'c-1',
        title: 'First chat',
        preview: 'Summary one',
        timestamp: Date.now() - 120_000,
        messageCount: 3,
        isCurrent: true,
        isWorking: true,
      },
      {
        id: 'c-2',
        title: 'Second chat',
        preview: 'Summary two',
        timestamp: Date.now() - 60_000,
        messageCount: 5,
      },
    ];
    render(<ChatHistoryButton items={items} activeId='c-1' onSelect={onSelect} onNewChat={onNewChat} />);
    fireEvent.click(screen.getByTestId('chat-history-btn'));
    expect(await screen.findByText('First chat')).toBeInTheDocument();
    expect(screen.getByText('Second chat')).toBeInTheDocument();
    expect(screen.getByText('Current')).toBeInTheDocument();
    expect(screen.getByText('Working')).toBeInTheDocument();
    expect(screen.getByText('3 messages')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('chat-history-btn-item-c-2'));
    expect(onSelect).toHaveBeenCalledWith('c-2');

    await waitFor(() => expect(screen.queryByTestId('chat-history-btn-popover')).not.toBeInTheDocument());

    fireEvent.click(screen.getByTestId('chat-history-btn'));
    fireEvent.click(await screen.findByTestId('chat-history-btn-new-chat'));
    expect(onNewChat).toHaveBeenCalledTimes(1);
  });

  it('renders search box when 4 or more chats exist and filters results', async () => {
    const items: ChatHistoryItem[] = [1, 2, 3, 4].map((n) => ({
      id: `c-${n}`,
      title: n === 3 ? 'Release Checklist' : `Thread ${n}`,
      timestamp: Date.now() - n * 60_000,
      messageCount: n,
    }));
    render(<ChatHistoryButton items={items} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByTestId('chat-history-btn'));
    const search = await screen.findByTestId('chat-history-btn-search');
    fireEvent.change(search, { target: { value: 'Release' } });
    expect(screen.getByText('Release Checklist')).toBeInTheDocument();
    expect(screen.queryByText('Thread 1')).not.toBeInTheDocument();
  });
});

describe('OrgTeamChatHeader history integration', () => {
  it('renders history button and switches to selected team chat', async () => {
    const onSelectHistory = vi.fn();
    const lead: OrgAgentMember = { id: 'lead-1', name: 'Alice Lead', role: 'lead', status: 'idle' };
    const spec: OrgAgentMember = { id: 'spec-1', name: 'Bob Dev', role: 'specialist', status: 'idle' };
    const team: OrgTeamNode = {
      id: 'team-1',
      departmentId: 'dept-1',
      name: 'Core Team',
      teamLeadAgent: lead,
      specialistMembers: [spec],
      status: 'idle',
      lastActiveAt: Date.now(),
    };

    render(
      <OrgTeamChatHeader
        team={team}
        members={[lead, spec]}
        activeMemberId='lead-1'
        viewMode='active'
        onChangeViewMode={vi.fn()}
        onSelectMember={vi.fn()}
        historyItems={[{ id: 'hist-1', title: 'Previous Core Chat', timestamp: Date.now() - 30_000, messageCount: 4 }]}
        activeHistoryId='current-1'
        onSelectHistory={onSelectHistory}
      />
    );

    fireEvent.click(screen.getByTestId('org-team-header-history-btn'));
    fireEvent.click(await screen.findByTestId('org-team-header-history-btn-item-hist-1'));
    expect(onSelectHistory).toHaveBeenCalledWith('hist-1');
  });
});
