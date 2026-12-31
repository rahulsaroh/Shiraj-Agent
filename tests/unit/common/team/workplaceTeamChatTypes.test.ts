/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  findGroupForTeamId,
  isValidWorkplaceTeamGroupState,
  nextDefaultChatTitle,
  projectWorkplaceTeamGroups,
  type WorkplaceTeamGroup,
} from '@/common/team/workplaceTeamChatTypes';
import type { TTeam } from '@/common/types/team/teamTypes';

function makeTeam(id: string, name = `Team ${id}`, ts = 1000): TTeam {
  return {
    id,
    user_id: 'system_default_user',
    name,
    workspace: '/tmp/ws',
    workspace_mode: 'shared',
    leader_assistant_id: 'slot-1',
    assistants: [],
    created_at: ts,
    updated_at: ts,
    mode: 'workplace',
  };
}

describe('workplaceTeamChatTypes', () => {
  it('validates WorkplaceTeamGroupState payloads strictly', () => {
    expect(isValidWorkplaceTeamGroupState(null)).toBe(false);
    expect(isValidWorkplaceTeamGroupState({ schemaVersion: 2, groups: [], updatedAt: 1 })).toBe(false);
    expect(
      isValidWorkplaceTeamGroupState({
        schemaVersion: 1,
        updatedAt: 100,
        groups: [
          {
            groupId: 't1',
            name: 'Alpha',
            activeChatId: 't2',
            updatedAt: 100,
            chats: [{ chatId: 't1', title: 'Main Chat', createdAt: 1, updatedAt: 1 }],
          },
        ],
      })
    ).toBe(true);
    expect(
      isValidWorkplaceTeamGroupState({
        schemaVersion: 1,
        updatedAt: 100,
        groups: [{ groupId: '', name: 'Bad', activeChatId: 't1', updatedAt: 100, chats: [] }],
      })
    ).toBe(false);
  });

  it('projects ungrouped teams as 1-chat groups and collapses sibling chats under one group', () => {
    const t1 = makeTeam('t1', 'Alpha', 100);
    const t2 = makeTeam('t2', 'Alpha', 200);
    const t3 = makeTeam('t3', 'Beta', 300);

    const groups: WorkplaceTeamGroup[] = [
      {
        groupId: 't1',
        name: 'Alpha',
        activeChatId: 't2',
        updatedAt: 200,
        chats: [
          { chatId: 't1', title: 'Main Chat', createdAt: 100, updatedAt: 100 },
          { chatId: 't2', title: 'Bug Triage', createdAt: 200, updatedAt: 200 },
          { chatId: 'deleted-orphan', title: 'Gone', createdAt: 150, updatedAt: 150 },
        ],
      },
    ];

    const projected = projectWorkplaceTeamGroups([t1, t2, t3], groups, 'Main Chat');
    expect(projected).toHaveLength(2);
    expect(projected[0].groupId).toBe('t1');
    expect(projected[0].activeChatId).toBe('t2');
    expect(projected[0].primaryTeam.id).toBe('t2');
    expect(projected[0].chats.map((c) => c.chatId)).toEqual(['t1', 't2']);

    expect(projected[1].groupId).toBe('t3');
    expect(projected[1].chats).toHaveLength(1);
    expect(projected[1].chats[0].title).toBe('Main Chat');
  });

  it('finds group by groupId or member chatId and avoids duplicate chat titles', () => {
    const groups: WorkplaceTeamGroup[] = [
      {
        groupId: 't1',
        name: 'Alpha',
        activeChatId: 't1',
        updatedAt: 100,
        chats: [
          { chatId: 't1', title: 'Main Chat', createdAt: 1, updatedAt: 1 },
          { chatId: 't2', title: 'Chat 2', createdAt: 2, updatedAt: 2 },
        ],
      },
    ];

    expect(findGroupForTeamId(groups, 't2')?.groupId).toBe('t1');
    expect(findGroupForTeamId(groups, 'missing')).toBeUndefined();
    expect(nextDefaultChatTitle(groups[0].chats)).toBe('Chat 3');

    const withGap = [
      { chatId: 't1', title: 'Main Chat', createdAt: 1, updatedAt: 1 },
      { chatId: 't3', title: 'Chat 3', createdAt: 2, updatedAt: 2 },
    ];
    expect(nextDefaultChatTitle(withGap)).toBe('Chat 4');
  });
});
