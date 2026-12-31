/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { TChatConversation } from '@/common/config/storage';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { OrgConversation } from '@/types/organization';
import { buildUnifiedRecentChats, computeVisibleRecentChatLimit } from '@/common/org/recentChats';

const makeOrgConv = (overrides: Partial<OrgConversation> & { id: string; title: string }): OrgConversation => ({
  type: 'ceo_directive',
  sourceNodeId: 'root-ceo',
  targetNodeId: 'root-ceo',
  timestamp: 1000,
  messages: [{ id: 'm1', role: 'user', content: 'hi', timestamp: 1000 }],
  ...overrides,
});

const makeTeam = (overrides: Partial<TTeam> & { id: string; name: string }): TTeam => ({
  user_id: 'system_default_user',
  workspace: '/ws',
  workspace_mode: 'shared',
  leader_assistant_id: 'slot-lead',
  assistants: [],
  created_at: 1000,
  updated_at: 1000,
  ...overrides,
});

const makeNormalConv = (
  overrides: Partial<TChatConversation> & {
    id: string;
    name: string;
    modifyTime?: number;
    createTime?: number;
    extra?: Record<string, unknown>;
  }
): TChatConversation =>
  ({
    type: 'acp',
    createTime: 1000,
    modifyTime: 1000,
    extra: { backend: 'claude' },
    ...overrides,
  }) as unknown as TChatConversation;

describe('buildUnifiedRecentChats', () => {
  it('unifies Org, Native Team, and Normal chats and deduplicates backendTeamId, backendConversationId, and team-agent conversations', () => {
    const orgConversations: OrgConversation[] = [
      makeOrgConv({
        id: 'conv-ceo-card',
        title: 'Root CEO Card Chat',
        type: 'ceo_directive',
        backendConversationId: 'core-ceo-1',
        timestamp: 5000,
      }),
      makeOrgConv({
        id: 'conv-dept-team',
        title: 'Engineering Team',
        type: 'team_execution',
        departmentId: 'dept-1',
        backendTeamId: 'team-org-wrapped',
        timestamp: 4000,
      }),
      makeOrgConv({
        id: 'conv-lead-direct',
        title: 'Team Lead 1:1',
        type: 'agent_direct',
        targetAgentName: 'Lead Alice',
        timestamp: 3000,
      }),
    ];

    const nativeTeams: TTeam[] = [
      // Wrapped by OrgConversation -> must be deduplicated
      makeTeam({
        id: 'team-org-wrapped',
        name: 'Engineering Team (Wrapped)',
        updated_at: 9000,
        assistants: [
          {
            slot_id: 'slot-1',
            conversation_id: 'core-team-member-1',
            role: 'leader',
            assistant_backend: 'claude',
            assistant_name: 'Leader',
            status: 'idle',
            context_reset: { supported: true, availability: 'ready' },
          },
        ],
      }),
      // Standalone Workplace native team -> must appear
      makeTeam({
        id: 'team-workplace-1',
        name: 'Growth Launch Squad',
        updated_at: 4500,
        assistants: [
          {
            slot_id: 'slot-2',
            conversation_id: 'core-wp-team-member-1',
            role: 'leader',
            assistant_backend: 'claude',
            assistant_name: 'Lead',
            status: 'idle',
            context_reset: { supported: true, availability: 'ready' },
          },
        ],
      }),
    ];

    const normalConversations: TChatConversation[] = [
      // Backing conversation for Root CEO org chat -> must be deduplicated
      makeNormalConv({ id: 'core-ceo-1', name: 'Root CEO Backing', modifyTime: 9500 }),
      // Team member internal conversations -> must be deduplicated
      makeNormalConv({ id: 'core-team-member-1', name: 'Wrapped Team Member', modifyTime: 9400 }),
      makeNormalConv({ id: 'core-wp-team-member-1', name: 'WP Team Member', modifyTime: 9300 }),
      makeNormalConv({
        id: 'core-extra-team',
        name: 'Tagged Team Conv',
        modifyTime: 9200,
        extra: { backend: 'claude', team_id: 'team-workplace-1' },
      }),
      // Regular standalone normal chat -> must appear
      makeNormalConv({ id: 'normal-chat-1', name: 'Debug SQLite Indexing', modifyTime: 4200 }),
    ];

    const items = buildUnifiedRecentChats({
      orgConversations,
      nativeTeams,
      normalConversations,
      isOrgConversationWorking: (c) => c.id === 'conv-ceo-card',
      isTeamWorking: (id) => id === 'team-workplace-1',
      isNormalConversationWorking: (id) => id === 'normal-chat-1',
      getOrgConversationRecency: (c) => c.updatedAt ?? c.timestamp,
      getOrgConversationBadge: (c) => (c.type === 'ceo_directive' ? 'Root CEO' : c.targetAgentName),
      selectedOrgConversationId: null,
      isOrgChatViewActive: false,
      activeRoutePathname: '/organization',
      openSplitPaneIds: new Set(),
      recentChatOpenedAt: {},
      searchQuery: '',
      labels: { teamBadge: 'Team', chatBadge: 'Chat', untitledChat: 'New chat' },
    });

    expect(items.map((item) => item.id)).toEqual([
      'conv-ceo-card',
      'team-workplace-1',
      'normal-chat-1',
      'conv-dept-team',
      'conv-lead-direct',
    ]);
    expect(items.slice(0, 3).every((item) => item.isWorking)).toBe(true);
    expect(items.slice(3).every((item) => !item.isWorking)).toBe(true);
  });

  it('never clips working chats when more than 6 chats are working concurrently across surfaces', () => {
    const orgConversations = Array.from({ length: 5 }, (_, idx) =>
      makeOrgConv({
        id: `org-work-${idx}`,
        title: `Org Working ${idx}`,
        timestamp: 2000 + idx,
      })
    );
    const nativeTeams = [
      makeTeam({ id: 'team-work-1', name: 'Team Working 1', updated_at: 2100 }),
      makeTeam({ id: 'team-work-2', name: 'Team Working 2', updated_at: 2101 }),
    ];
    const normalConversations = [
      makeNormalConv({ id: 'normal-work-1', name: 'Normal Working 1', modifyTime: 2200 }),
      makeNormalConv({ id: 'normal-idle-1', name: 'Normal Idle 1', modifyTime: 1000 }),
    ];

    const items = buildUnifiedRecentChats({
      orgConversations,
      nativeTeams,
      normalConversations,
      isOrgConversationWorking: () => true,
      isTeamWorking: () => true,
      isNormalConversationWorking: (id) => id === 'normal-work-1',
      getOrgConversationRecency: (c) => c.timestamp,
      getOrgConversationBadge: () => 'Root CEO',
      selectedOrgConversationId: null,
      isOrgChatViewActive: false,
      activeRoutePathname: '/organization',
      openSplitPaneIds: new Set(),
      recentChatOpenedAt: {},
      searchQuery: '',
      labels: { teamBadge: 'Team', chatBadge: 'Chat', untitledChat: 'New chat' },
    });

    const visibleLimit = computeVisibleRecentChatLimit(items, 6);
    expect(visibleLimit).toBe(8);
    expect(items.slice(0, visibleLimit).filter((i) => i.isWorking)).toHaveLength(8);
  });
});
