/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TTeam } from '../types/team/teamTypes';

export const WORKPLACE_TEAM_CHAT_LOCAL_STORAGE_KEY = 'aionui:workplace-team-chats:v1';
export const WORKPLACE_TEAM_CHAT_DURABLE_KEY = 'workplace_team_chats_v1';

export type WorkplaceTeamChat = {
  chatId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
};

export type WorkplaceTeamGroup = {
  groupId: string;
  name: string;
  activeChatId: string;
  chats: WorkplaceTeamChat[];
  updatedAt: number;
};

export type WorkplaceTeamGroupState = {
  schemaVersion: 1;
  groups: WorkplaceTeamGroup[];
  updatedAt: number;
};

export type ProjectedWorkplaceTeamChat = WorkplaceTeamChat & {
  team: TTeam;
};

export type ProjectedWorkplaceTeamGroup = {
  groupId: string;
  name: string;
  primaryTeam: TTeam;
  activeChatId: string;
  chats: ProjectedWorkplaceTeamChat[];
};

function isValidChat(value: unknown): value is WorkplaceTeamChat {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c.chatId === 'string' &&
    c.chatId.trim().length > 0 &&
    typeof c.title === 'string' &&
    c.title.trim().length > 0 &&
    typeof c.createdAt === 'number' &&
    Number.isFinite(c.createdAt) &&
    typeof c.updatedAt === 'number' &&
    Number.isFinite(c.updatedAt)
  );
}

function isValidGroup(value: unknown): value is WorkplaceTeamGroup {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const g = value as Record<string, unknown>;
  return (
    typeof g.groupId === 'string' &&
    g.groupId.trim().length > 0 &&
    typeof g.name === 'string' &&
    g.name.trim().length > 0 &&
    typeof g.activeChatId === 'string' &&
    typeof g.updatedAt === 'number' &&
    Number.isFinite(g.updatedAt) &&
    Array.isArray(g.chats) &&
    g.chats.every(isValidChat)
  );
}

/**
 * Runtime validator for persisted Workplace multi-chat group state loaded from
 * `localStorage` or durable IPC storage.
 */
export function isValidWorkplaceTeamGroupState(value: unknown): value is WorkplaceTeamGroupState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.schemaVersion === 1 &&
    typeof candidate.updatedAt === 'number' &&
    Number.isFinite(candidate.updatedAt) &&
    Array.isArray(candidate.groups) &&
    candidate.groups.every(isValidGroup)
  );
}

/** Locate the logical `WorkplaceTeamGroup` owning a backend `teamId`, if any. */
export function findGroupForTeamId(
  groups: readonly WorkplaceTeamGroup[],
  teamId: string
): WorkplaceTeamGroup | undefined {
  if (!teamId) return undefined;
  return groups.find((g) => g.groupId === teamId || g.chats.some((c) => c.chatId === teamId));
}

/**
 * Generate the next non-colliding default chat title for a group
 * (e.g. `'Chat 2'`, `'Chat 3'`, skipping titles already in use).
 */
export function nextDefaultChatTitle(existingChats: readonly WorkplaceTeamChat[], baseLabel = 'Chat'): string {
  const used = new Set(existingChats.map((c) => c.title.trim().toLowerCase()));
  let index = Math.max(2, existingChats.length + 1);
  while (used.has(`${baseLabel} ${index}`.toLowerCase())) {
    index += 1;
  }
  return `${baseLabel} ${index}`;
}

/**
 * Projects live Workplace `TTeam` rows through persisted `WorkplaceTeamGroup` records.
 * - Grouped teams collapse all sibling chat `TTeam`s under one logical group (preventing duplicate top-level rows).
 * - Ungrouped teams project seamlessly as 1-chat groups (`groupId = team.id`).
 * - Orphaned `chatId`s whose backend `TTeam` no longer exists are safely skipped.
 * - Ordering follows the first live occurrence of each group in `teams`.
 */
export function projectWorkplaceTeamGroups(
  teams: readonly TTeam[],
  groups: readonly WorkplaceTeamGroup[],
  defaultChatTitle = 'Main Chat'
): ProjectedWorkplaceTeamGroup[] {
  const teamById = new Map<string, TTeam>();
  for (const team of teams) {
    teamById.set(team.id, team);
  }

  const groupByChatId = new Map<string, WorkplaceTeamGroup>();
  for (const group of groups) {
    for (const chat of group.chats) {
      if (!groupByChatId.has(chat.chatId)) {
        groupByChatId.set(chat.chatId, group);
      }
    }
  }

  const emittedGroupIds = new Set<string>();
  const projected: ProjectedWorkplaceTeamGroup[] = [];

  for (const team of teams) {
    const group = groupByChatId.get(team.id);
    if (!group) {
      projected.push({
        groupId: team.id,
        name: team.name,
        primaryTeam: team,
        activeChatId: team.id,
        chats: [
          {
            chatId: team.id,
            title: defaultChatTitle,
            createdAt: team.created_at,
            updatedAt: team.updated_at,
            team,
          },
        ],
      });
      continue;
    }

    if (emittedGroupIds.has(group.groupId)) continue;
    emittedGroupIds.add(group.groupId);

    const liveChats: ProjectedWorkplaceTeamChat[] = [];
    const seenChatIds = new Set<string>();
    for (const chat of group.chats) {
      if (seenChatIds.has(chat.chatId)) continue;
      const liveTeam = teamById.get(chat.chatId);
      if (!liveTeam) continue;
      seenChatIds.add(chat.chatId);
      liveChats.push({ ...chat, team: liveTeam });
    }

    if (liveChats.length === 0) continue;

    const activeChat = liveChats.find((c) => c.chatId === group.activeChatId) ?? liveChats[0];
    projected.push({
      groupId: group.groupId,
      name: group.name || activeChat.team.name,
      primaryTeam: activeChat.team,
      activeChatId: activeChat.chatId,
      chats: liveChats,
    });
  }

  return projected;
}
