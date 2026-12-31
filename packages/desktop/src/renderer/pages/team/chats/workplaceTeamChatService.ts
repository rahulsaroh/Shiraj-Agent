/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { ICreateTeamParams } from '@/common/adapter/teamMapper';
import type { TTeam } from '@/common/types/team/teamTypes';
import { getConversationOrNull } from '@/renderer/pages/conversation/utils/conversationCache';
import { removeTeamWithCronCleanup } from '../utils/removeTeamAssistantWithCronCleanup';
import { mapSlotPairs, resolveRecreatedAssistantInputs } from '../utils/teamMemoryManager';
import {
  getWorkplaceTeamChatGroups,
  registerChatInGroup,
  removeChatFromGroup,
  removeTeamGroup,
  renameTeamGroup,
} from './workplaceTeamChatStore';

const TEAM_LEARNED_SKILLS_MARKER_START = '<!-- TEAM_LEARNED_SKILLS_START -->';

function assertNotBridgeError(result: unknown, fallbackMessage: string): void {
  const sentinel = result as { __bridgeError?: boolean; message?: string } | null | undefined;
  if (sentinel?.__bridgeError) {
    throw new Error(sentinel.message || fallbackMessage);
  }
}

async function copyMemberHandbooksBestEffort(sourceTeam: TTeam, targetTeam: TTeam): Promise<void> {
  const memberHandbook = ipcBridge?.memberHandbook;
  if (!memberHandbook) return;
  const pairs = mapSlotPairs(sourceTeam.assistants || [], targetTeam.assistants || []);
  await Promise.all(
    pairs.map(async ([oldAst, newAst]) => {
      if (!newAst.slot_id) return;
      try {
        await memberHandbook.create?.({
          memberKey: `team:${targetTeam.id}:${newAst.slot_id}`,
          memberName: newAst.assistant_name,
          role: newAst.role,
          model: newAst.model,
        });
        const oldHandbook = await memberHandbook.read?.(`team:${sourceTeam.id}:${oldAst.slot_id}`, oldAst.model);
        if (oldHandbook?.content) {
          const cleanContent = oldHandbook.content.split(TEAM_LEARNED_SKILLS_MARKER_START)[0];
          if (cleanContent.trim()) {
            await memberHandbook.update?.({
              memberKey: `team:${targetTeam.id}:${newAst.slot_id}`,
              content: cleanContent,
            });
          }
        }
      } catch {
        // Best-effort copy; never fail new chat creation over handbook errors
      }
    })
  );
}

/**
 * Create a new independent chat under a Workplace Team by cloning its roster,
 * workspace, CLIs, and session mode into a fresh backend `TTeam` WITHOUT
 * deleting `sourceTeam`.
 */
export async function createWorkplaceTeamChat(params: {
  sourceTeam: TTeam;
  title?: string;
}): Promise<{ groupId: string; chatId: string; team: TTeam; title: string }> {
  const { sourceTeam, title } = params;
  const agents = await resolveRecreatedAssistantInputs(sourceTeam.assistants || []);

  const createPayload: ICreateTeamParams = {
    user_id: sourceTeam.user_id || 'system_default_user',
    name: sourceTeam.name,
    workspace: sourceTeam.workspace ?? '',
    workspace_mode: sourceTeam.workspace_mode || 'shared',
    agents,
    mode: 'workplace',
    ...(sourceTeam.parentId ? { parentId: sourceTeam.parentId } : {}),
    ...(sourceTeam.departmentRole ? { departmentRole: sourceTeam.departmentRole } : {}),
    ...(sourceTeam.description ? { description: sourceTeam.description } : {}),
  };

  const createdTeam = await ipcBridge.team.create.invoke(createPayload);
  assertNotBridgeError(createdTeam, 'Failed to create new chat for team.');
  if (!createdTeam || !createdTeam.id) {
    throw new Error('Failed to create new chat for team.');
  }

  if (sourceTeam.session_mode) {
    try {
      await ipcBridge.team.setSessionMode?.invoke?.({
        team_id: createdTeam.id,
        session_mode: sourceTeam.session_mode,
      });
    } catch (err) {
      console.warn('[workplaceTeamChat] Failed to preserve session mode on new chat:', err);
    }
  }

  await copyMemberHandbooksBestEffort(sourceTeam, createdTeam);

  const finalTeam: TTeam = {
    ...createdTeam,
    ...(sourceTeam.parentId !== undefined ? { parentId: sourceTeam.parentId } : {}),
    ...(sourceTeam.departmentRole !== undefined ? { departmentRole: sourceTeam.departmentRole } : {}),
    ...(sourceTeam.description !== undefined ? { description: sourceTeam.description } : {}),
  };

  const { group, chat } = registerChatInGroup(sourceTeam, finalTeam, title);
  return {
    groupId: group.groupId,
    chatId: finalTeam.id,
    team: finalTeam,
    title: chat.title,
  };
}

async function removeSingleBackendTeam(chatId: string, team?: TTeam): Promise<void> {
  if (team && typeof ipcBridge?.cron?.removeJob?.invoke === 'function') {
    await removeTeamWithCronCleanup({
      team,
      getConversation: getConversationOrNull,
      removeCronJob: (job_id) => ipcBridge.cron.removeJob.invoke({ job_id }),
      removeTeam: async (p) => {
        const res = await ipcBridge.team.remove.invoke(p);
        assertNotBridgeError(res, `Failed to remove team chat "${chatId}".`);
      },
    });
  } else {
    const res = await ipcBridge.team.remove.invoke({ id: chatId });
    assertNotBridgeError(res, `Failed to remove team chat "${chatId}".`);
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(`team-active-slot-${chatId}`);
    }
  } catch {
    // ignore
  }
}

/**
 * Delete one chat (`chatId`) from a Workplace Team group without affecting
 * sibling chats. Returns `{ nextChatId, groupRemoved }`.
 */
export async function deleteWorkplaceTeamChat(params: {
  groupId: string;
  chatId: string;
  team?: TTeam;
}): Promise<{ nextChatId: string | null; groupRemoved: boolean }> {
  const { groupId, chatId, team } = params;
  await removeSingleBackendTeam(chatId, team);
  return removeChatFromGroup(groupId, chatId);
}

/**
 * Delete every backend chat `TTeam` in a Workplace Team group.
 * Uses `Promise.allSettled` so succeeded chats are removed from the store immediately
 * and any partial failures throw a descriptive summary error without dropping the group.
 */
export async function deleteWorkplaceTeamGroup(params: {
  groupId: string;
  chatIds?: readonly string[];
  teamsById?: ReadonlyMap<string, TTeam>;
}): Promise<void> {
  const { groupId, teamsById } = params;
  const existingGroup = getWorkplaceTeamChatGroups().find((g) => g.groupId === groupId);
  const ids = params.chatIds?.length
    ? Array.from(new Set(params.chatIds))
    : existingGroup
      ? existingGroup.chats.map((c) => c.chatId)
      : [groupId];

  const results = await Promise.allSettled(
    ids.map(async (chatId) => {
      await removeSingleBackendTeam(chatId, teamsById?.get(chatId));
      removeChatFromGroup(groupId, chatId);
      return chatId;
    })
  );

  const failed = results
    .map((res, idx) =>
      res.status === 'rejected'
        ? `${ids[idx]}: ${res.reason instanceof Error ? res.reason.message : String(res.reason)}`
        : null
    )
    .filter((entry): entry is string => Boolean(entry));

  if (failed.length > 0) {
    throw new Error(
      `Failed to delete ${failed.length} of ${ids.length} chat(s) in group "${groupId}": ${failed.join('; ')}`
    );
  }

  removeTeamGroup(groupId);
}

/**
 * Rename the shared logical Workplace Team group and propagate the new team name
 * to all member chat `TTeam` rows in `aioncore`. Uses `Promise.allSettled` so partial
 * failures are reported explicitly without silent split-brain state.
 */
export async function renameWorkplaceTeamGroup(params: {
  groupId: string;
  newName: string;
  chatIds?: readonly string[];
}): Promise<void> {
  const trimmed = params.newName.trim();
  if (!trimmed) return;
  const existingGroup = getWorkplaceTeamChatGroups().find((g) => g.groupId === params.groupId);
  const ids = params.chatIds?.length
    ? Array.from(new Set(params.chatIds))
    : existingGroup
      ? existingGroup.chats.map((c) => c.chatId)
      : [params.groupId];

  const results = await Promise.allSettled(
    ids.map(async (id) => {
      const res = await ipcBridge.team.renameTeam.invoke({ id, name: trimmed });
      assertNotBridgeError(res, `Failed to rename team chat "${id}".`);
      return id;
    })
  );

  const failed = results
    .map((res, idx) =>
      res.status === 'rejected'
        ? `${ids[idx]}: ${res.reason instanceof Error ? res.reason.message : String(res.reason)}`
        : null
    )
    .filter((entry): entry is string => Boolean(entry));

  if (failed.length === ids.length) {
    throw new Error(`Failed to rename team group "${params.groupId}": ${failed.join('; ')}`);
  }

  renameTeamGroup(params.groupId, trimmed);

  if (failed.length > 0) {
    throw new Error(
      `Renamed team group "${params.groupId}" partially (${failed.length} of ${ids.length} chat(s) failed): ${failed.join('; ')}`
    );
  }
}
