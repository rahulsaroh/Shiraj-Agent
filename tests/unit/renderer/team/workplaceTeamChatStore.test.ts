/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TTeam } from '@/common/types/team/teamTypes';

const mockTeamCreate = vi.fn();
const mockTeamRemove = vi.fn();
const mockTeamRename = vi.fn();
const mockTeamSetSessionMode = vi.fn();
const mockOrgLoadData = vi.fn();
const mockOrgSaveData = vi.fn();

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      create: { invoke: (...args: unknown[]) => mockTeamCreate(...args) },
      remove: { invoke: (...args: unknown[]) => mockTeamRemove(...args) },
      renameTeam: { invoke: (...args: unknown[]) => mockTeamRename(...args) },
      setSessionMode: { invoke: (...args: unknown[]) => mockTeamSetSessionMode(...args) },
    },
    org: {
      loadData: (...args: unknown[]) => mockOrgLoadData(...args),
      saveData: (...args: unknown[]) => mockOrgSaveData(...args),
    },
    assistants: {
      list: { invoke: vi.fn(async () => []) },
    },
    conversation: {
      get: { invoke: vi.fn(async () => null) },
    },
    memberHandbook: undefined,
    cron: undefined,
  },
}));

vi.mock('@/renderer/pages/conversation/utils/conversationCache', () => ({
  getConversationOrNull: vi.fn(async () => null),
}));

import {
  getWorkplaceTeamChatGroups,
  hydrateWorkplaceTeamChatGroups,
  pruneGroupsAgainstLiveTeams,
  registerChatInGroup,
  renameChatInGroup,
  resetWorkplaceTeamChatStoreForTest,
  setGroupActiveChat,
} from '@/renderer/pages/team/chats/workplaceTeamChatStore';
import {
  createWorkplaceTeamChat,
  deleteWorkplaceTeamChat,
  deleteWorkplaceTeamGroup,
} from '@/renderer/pages/team/chats/workplaceTeamChatService';

function makeTeam(id: string, name = 'Core Team'): TTeam {
  return {
    id,
    user_id: 'system_default_user',
    name,
    workspace: '/repo',
    workspace_mode: 'shared',
    leader_assistant_id: 'slot-lead',
    session_mode: 'auto',
    mode: 'workplace',
    assistants: [
      {
        slot_id: 'slot-lead',
        conversation_id: `conv-${id}`,
        role: 'leader',
        assistant_backend: 'claude',
        assistant_id: 'rtv--ppt-creator--claude',
        assistant_name: 'PPT Lead',
        model: 'claude-sonnet-4',
        status: 'idle',
        context_reset: { supported: true, availability: 'ready' },
      },
    ],
    created_at: 1000,
    updated_at: 1000,
  };
}

describe('workplaceTeamChatStore & workplaceTeamChatService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOrgLoadData.mockResolvedValue(null);
    mockOrgSaveData.mockResolvedValue(undefined);
    mockTeamSetSessionMode.mockResolvedValue(undefined);
    resetWorkplaceTeamChatStoreForTest();
  });

  it('registers, renames, switches, and prunes chats cleanly', () => {
    const t1 = makeTeam('t1', 'Product');
    const t2 = makeTeam('t2', 'Product');
    const { group } = registerChatInGroup(t1, t2, 'Sprint Review');

    expect(group.groupId).toBe('t1');
    expect(group.activeChatId).toBe('t2');
    expect(group.chats.map((c) => c.title)).toEqual(['Main Chat', 'Sprint Review']);

    renameChatInGroup('t1', 't2', 'Release Prep');
    setGroupActiveChat('t1', 't1');
    expect(getWorkplaceTeamChatGroups()[0].activeChatId).toBe('t1');
    expect(getWorkplaceTeamChatGroups()[0].chats[1].title).toBe('Release Prep');

    pruneGroupsAgainstLiveTeams(['t2'], 50_000);
    expect(getWorkplaceTeamChatGroups()[0].chats.map((c) => c.chatId)).toEqual(['t2']);
    expect(getWorkplaceTeamChatGroups()[0].activeChatId).toBe('t2');
  });

  it('guards pruning during grace window and against empty live snapshots', () => {
    const t1 = makeTeam('t1', 'Product');
    const t2 = makeTeam('t2', 'Product');
    registerChatInGroup(t1, t2, 'Just Created');

    // Empty snapshot must never wipe groups
    pruneGroupsAgainstLiveTeams([], 50_000);
    expect(getWorkplaceTeamChatGroups()[0].chats).toHaveLength(2);

    // Grace window protects recently created chat (created_at=1000, now=5000 < 10_000ms)
    pruneGroupsAgainstLiveTeams(['t1'], 5_000);
    expect(getWorkplaceTeamChatGroups()[0].chats.map((c) => c.chatId)).toEqual(['t1', 't2']);

    // Once past grace window, missing chat is pruned cleanly
    pruneGroupsAgainstLiveTeams(['t1'], 20_000);
    expect(getWorkplaceTeamChatGroups()[0].chats.map((c) => c.chatId)).toEqual(['t1']);
  });

  it('handles partial failures in deleteWorkplaceTeamGroup cleanly without dropping failed chats', async () => {
    const t1 = makeTeam('t1', 'Ops');
    const t2 = makeTeam('t2', 'Ops');
    registerChatInGroup(t1, t2, 'Chat 2');

    mockTeamRemove.mockImplementation(async ({ id }: { id: string }) => {
      if (id === 't1') return { __bridgeError: true, message: 'busy' };
      return undefined;
    });

    await expect(deleteWorkplaceTeamGroup({ groupId: 't1', chatIds: ['t1', 't2'] })).rejects.toThrow(/1 of 2/);
    // t2 succeeded and was removed from store; t1 remains so group is NOT dropped
    const remaining = getWorkplaceTeamChatGroups();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].chats.map((c) => c.chatId)).toEqual(['t1']);
  });

  it('prevents stale async IPC hydration from overwriting newer local mutations', async () => {
    let resolveLoad!: (value: string) => void;
    mockOrgLoadData.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveLoad = resolve;
        })
    );

    const hydrationPromise = hydrateWorkplaceTeamChatGroups();
    // User performs a local edit while hydration is in flight
    registerChatInGroup(makeTeam('t1'), makeTeam('t2'), 'Fresh Local Chat');

    resolveLoad(
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: 9999999999999,
        groups: [],
      })
    );
    await hydrationPromise;

    const groups = getWorkplaceTeamChatGroups();
    expect(groups).toHaveLength(1);
    expect(groups[0].chats.map((c) => c.chatId)).toEqual(['t1', 't2']);
  });

  it('creates a new Workplace chat cloning roster & preserving sourceTeam, then deletes cleanly', async () => {
    const source = makeTeam('t1', 'Engineering');
    const cloned = makeTeam('t2', 'Engineering');
    mockTeamCreate.mockResolvedValue(cloned);
    mockTeamRemove.mockResolvedValue(undefined);

    const created = await createWorkplaceTeamChat({ sourceTeam: source, title: 'Debug Auth' });
    expect(created.groupId).toBe('t1');
    expect(created.chatId).toBe('t2');
    expect(created.title).toBe('Debug Auth');
    expect(mockTeamCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Engineering',
        mode: 'workplace',
        workspace: '/repo',
        agents: [
          expect.objectContaining({
            assistant_id: 'rtv--ppt-creator--claude',
            assistant_name: 'PPT Lead',
            role: 'leader',
          }),
        ],
      })
    );
    // Original team must NOT be deleted when creating a new chat
    expect(mockTeamRemove).not.toHaveBeenCalled();

    const deleted = await deleteWorkplaceTeamChat({ groupId: 't1', chatId: 't2', team: cloned });
    expect(mockTeamRemove).toHaveBeenCalledWith({ id: 't2' });
    expect(deleted).toEqual({ nextChatId: 't1', groupRemoved: false });
  });
});
