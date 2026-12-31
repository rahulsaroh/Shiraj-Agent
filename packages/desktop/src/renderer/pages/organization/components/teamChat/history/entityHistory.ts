/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TTeam } from '@/common/types/team/teamTypes';
import type { OrgConversation } from '@/types/organization';

/** A single row rendered inside `ChatHistoryButton`. */
export type ChatHistoryItem = {
  id: string;
  title: string;
  preview?: string;
  timestamp: number;
  messageCount?: number;
  isCurrent?: boolean;
  isWorking?: boolean;
};

/** Describes which organization entity's previous chats should be matched. */
export type EntityHistoryFilter =
  | { kind: 'ceo'; agentId?: string }
  | { kind: 'department'; departmentId: string; headAgentId?: string }
  | { kind: 'project'; projectId: string }
  | { kind: 'team'; teamId: string; projectId?: string; departmentId?: string }
  | {
      kind: 'member';
      agentId: string;
      canonicalAgentId?: string;
      teamId?: string;
      slotId?: string;
    };

/** Formats a timestamp as a compact relative label for history rows. */
export function formatRelativeTime(timestamp: number): string {
  const diffMs = Math.max(0, Date.now() - timestamp);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

/** Extracts the best single-line preview snippet from an `OrgConversation`. */
export function getConversationPreview(conv: OrgConversation, query?: string): string {
  const msgs = conv.messages ?? [];
  const trimmedQuery = query?.trim().toLowerCase();
  if (trimmedQuery) {
    const matched = msgs.find((m) => m.content?.toLowerCase().includes(trimmedQuery));
    if (matched) return matched.content.replace(/\s+/g, ' ').trim();
  }
  const firstUserMsg = msgs.find((m) => m.role === 'user' && m.content?.trim());
  if (firstUserMsg) return firstUserMsg.content.replace(/\s+/g, ' ').trim();
  if (conv.summary?.trim()) return conv.summary.replace(/\s+/g, ' ').trim();
  const lastMsg = [...msgs].toReversed().find((m) => m.role !== 'system' && m.content?.trim());
  return lastMsg ? lastMsg.content.replace(/\s+/g, ' ').trim() : '';
}

function conversationSortTimestamp(conv: OrgConversation): number {
  return conv.updatedAt ?? conv.timestamp ?? conv.createdAt ?? 0;
}

/** Filters and sorts organization conversations belonging to a specific entity (newest first). */
export function filterOrgConversationsForEntity(
  conversations: OrgConversation[],
  entity: EntityHistoryFilter
): OrgConversation[] {
  const matches = conversations.filter((conv) => {
    switch (entity.kind) {
      case 'ceo':
        return (
          conv.type === 'ceo_directive' ||
          conv.targetNodeId === 'root-ceo' ||
          conv.targetRole === 'root_ceo' ||
          (Boolean(entity.agentId) && (conv.targetAgentId === entity.agentId || conv.agentId === entity.agentId))
        );
      case 'department':
        return (
          conv.departmentId === entity.departmentId ||
          conv.linkedDepartmentId === entity.departmentId ||
          conv.targetNodeId === entity.departmentId ||
          conv.sourceNodeId === entity.departmentId ||
          (Boolean(entity.headAgentId) && conv.targetAgentId === entity.headAgentId)
        );
      case 'project':
        return conv.projectId === entity.projectId || conv.linkedProjectId === entity.projectId;
      case 'team':
        return (
          conv.teamId === entity.teamId ||
          (conv.type === 'team_execution' &&
            (conv.targetNodeId === entity.teamId || conv.sourceNodeId === entity.teamId)) ||
          (Boolean(entity.projectId) && conv.projectId === entity.projectId && conv.type === 'team_execution')
        );
      case 'member': {
        if (conv.targetAgentId === entity.agentId || conv.agentId === entity.agentId) return true;
        if (
          entity.canonicalAgentId &&
          (conv.targetAgentId === entity.canonicalAgentId || conv.agentId === entity.canonicalAgentId)
        ) {
          return true;
        }
        if (entity.slotId && conv.assignmentSlots && Object.values(conv.assignmentSlots).includes(entity.slotId)) {
          return true;
        }
        if (entity.teamId && conv.teamId === entity.teamId && conv.type === 'team_execution') {
          return true;
        }
        return false;
      }
    }
  });

  return matches.toSorted((a, b) => conversationSortTimestamp(b) - conversationSortTimestamp(a));
}

/** Converts sorted `OrgConversation` records into display items for `ChatHistoryButton`. */
export function toChatHistoryItems(
  conversations: OrgConversation[],
  options?: {
    activeConversationId?: string | null;
    workingConversationIds?: ReadonlySet<string>;
    untitledLabel?: string;
  }
): ChatHistoryItem[] {
  const untitled = options?.untitledLabel ?? 'Untitled chat';
  return conversations
    .toSorted((a, b) => conversationSortTimestamp(b) - conversationSortTimestamp(a))
    .map((conv) => {
      const preview = getConversationPreview(conv);
      const trimmedTitle = conv.title?.trim();
      const fallbackTitle = preview ? preview.slice(0, 60) : untitled;
      return {
        id: conv.id,
        title: trimmedTitle || fallbackTitle,
        preview: preview && preview !== trimmedTitle ? preview : undefined,
        timestamp: conversationSortTimestamp(conv),
        messageCount: conv.messages?.length ?? 0,
        isCurrent: Boolean(options?.activeConversationId && conv.id === options.activeConversationId),
        isWorking: Boolean(options?.workingConversationIds?.has(conv.id)),
      };
    });
}

/** Converts native/workplace `TTeam` records into history items for `TeamPage` headers and slots. */
export function nativeTeamsToHistoryItems(
  teams: TTeam[],
  options?: {
    currentTeamId?: string;
    activeTeamIds?: ReadonlySet<string>;
    matchAssistantId?: string;
    untitledLabel?: string;
  }
): ChatHistoryItem[] {
  const untitled = options?.untitledLabel ?? 'Untitled chat';
  const filtered = options?.matchAssistantId
    ? teams.filter((team) =>
        (team.assistants ?? []).some(
          (a) =>
            a.assistant_id === options.matchAssistantId ||
            a.assistant_backend === options.matchAssistantId ||
            a.assistant_name === options.matchAssistantId
        )
      )
    : teams;

  return filtered
    .toSorted((a, b) => (b.updated_at ?? b.created_at ?? 0) - (a.updated_at ?? a.created_at ?? 0))
    .map((team) => {
      const assistantCount = team.assistants?.length ?? 0;
      const leaderName = team.assistants?.find((a) => a.role === 'leader')?.assistant_name;
      return {
        id: team.id,
        title: team.name?.trim() || untitled,
        preview: leaderName ? `${leaderName} · ${assistantCount} members` : undefined,
        timestamp: team.updated_at ?? team.created_at ?? 0,
        isCurrent: Boolean(options?.currentTeamId && team.id === options.currentTeamId),
        isWorking: Boolean(options?.activeTeamIds?.has(team.id)),
      };
    });
}
