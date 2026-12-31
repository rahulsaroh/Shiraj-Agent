/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TChatConversation } from '@/common/config/storage';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { OrgConversation } from '@/types/organization';

export type UnifiedRecentChatKind = 'org' | 'team' | 'conversation';

export type UnifiedRecentChatItem = {
  /** Globally unique key across org, native team, and normal chats. */
  key: string;
  kind: UnifiedRecentChatKind;
  id: string;
  title: string;
  badge?: string;
  preview?: string;
  recencyMs: number;
  isWorking: boolean;
  isSelected: boolean;
  isInOpenSplitPane: boolean;
  orgConversation?: OrgConversation;
  team?: TTeam;
  conversation?: TChatConversation;
};

/**
 * Normalize Unix-seconds timestamps (1e9..1e12-1) to milliseconds so second vs
 * millisecond timestamps never invert recency ordering.
 */
export function normalizeTimestampMs(value?: number | string | null): number {
  if (value === null || value === undefined) return 0;
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return numeric >= 1e9 && numeric < 1e12 ? numeric * 1000 : numeric;
}

function isTeamOwnedNormalConversation(conversation: TChatConversation): boolean {
  const raw = conversation as unknown as {
    mode?: string;
    scope?: string;
    extra?: { team_id?: string; teamId?: string; orgConversationId?: string; mode?: string };
  };
  if (raw.mode === 'organization' || raw.scope === 'organization') return true;
  if (raw.extra?.mode === 'organization' || raw.extra?.orgConversationId) return true;
  if (raw.extra?.team_id || raw.extra?.teamId) return true;
  return false;
}

function getUnifiedPriorityRank(item: UnifiedRecentChatItem): number {
  if (item.isSelected) return 0;
  if (item.isWorking) return 1;
  if (item.isInOpenSplitPane) return 2;
  return 3;
}

export type BuildUnifiedRecentChatsParams = {
  orgConversations: readonly OrgConversation[];
  nativeTeams: readonly TTeam[];
  normalConversations: readonly TChatConversation[];
  isOrgConversationWorking: (conv: OrgConversation) => boolean;
  isTeamWorking: (teamId: string) => boolean;
  isNormalConversationWorking: (conversationId: string) => boolean;
  getOrgConversationRecency: (conv: OrgConversation) => number;
  getOrgConversationBadge: (conv: OrgConversation) => string | undefined;
  selectedOrgConversationId: string | null;
  isOrgChatViewActive: boolean;
  activeRoutePathname: string;
  openSplitPaneIds: ReadonlySet<string>;
  recentChatOpenedAt: Readonly<Record<string, number>>;
  searchQuery: string;
  labels: {
    teamBadge: string;
    chatBadge: string;
    untitledChat: string;
  };
};

/**
 * Unifies all app chat surfaces (Organization Root CEO/card/department/project/
 * team-leader/member/Jarvis chats, Native/Workplace Teams, and Normal chats)
 * into a single deduplicated, recency-and-working-sorted Recent Chats list.
 */
export function buildUnifiedRecentChats(params: BuildUnifiedRecentChatsParams): UnifiedRecentChatItem[] {
  const {
    orgConversations,
    nativeTeams,
    normalConversations,
    isOrgConversationWorking,
    isTeamWorking,
    isNormalConversationWorking,
    getOrgConversationRecency,
    getOrgConversationBadge,
    selectedOrgConversationId,
    isOrgChatViewActive,
    activeRoutePathname,
    openSplitPaneIds,
    recentChatOpenedAt,
    searchQuery,
    labels,
  } = params;

  const dedupedOrg = new Map<string, OrgConversation>();
  const orgBackendTeamIds = new Set<string>();
  const excludedNormalConvIds = new Set<string>();

  for (const conv of orgConversations) {
    if (!conv.id) continue;
    excludedNormalConvIds.add(conv.id);
    if (conv.backendConversationId) excludedNormalConvIds.add(conv.backendConversationId);
    if (conv.backendTeamId) orgBackendTeamIds.add(conv.backendTeamId);

    const isWorking = isOrgConversationWorking(conv);
    const hasActivity =
      conv.messages.length > 0 ||
      Boolean(conv.backendTeamId) ||
      Boolean(conv.summary) ||
      conv.type === 'team_execution' ||
      conv.id === selectedOrgConversationId ||
      isWorking ||
      openSplitPaneIds.has(conv.id) ||
      Boolean(recentChatOpenedAt[conv.id]);
    if (!hasActivity) continue;

    const existing = dedupedOrg.get(conv.id);
    if (!existing || getOrgConversationRecency(conv) > getOrgConversationRecency(existing)) {
      dedupedOrg.set(conv.id, conv);
    }
  }

  const items: UnifiedRecentChatItem[] = [];

  // 1. Organization chats (Root CEO, docked cards, departments, projects, team leads, members, Jarvis)
  for (const conv of dedupedOrg.values()) {
    items.push({
      key: `org:${conv.id}`,
      kind: 'org',
      id: conv.id,
      title: conv.title || labels.untitledChat,
      badge: getOrgConversationBadge(conv),
      preview: conv.summary || undefined,
      recencyMs: getOrgConversationRecency(conv),
      isWorking: isOrgConversationWorking(conv),
      isSelected: Boolean(selectedOrgConversationId && conv.id === selectedOrgConversationId && isOrgChatViewActive),
      isInOpenSplitPane: openSplitPaneIds.has(conv.id),
      orgConversation: conv,
    });
  }

  // 2. Native / Workplace Team chats (deduped against Org conversations wrapping backendTeamId)
  const seenTeamIds = new Set<string>();
  for (const team of nativeTeams) {
    if (!team?.id) continue;
    const assistants = team.assistants ?? team.agents ?? [];
    for (const assistant of assistants) {
      if (assistant?.conversation_id) excludedNormalConvIds.add(assistant.conversation_id);
    }
    if (orgBackendTeamIds.has(team.id) || seenTeamIds.has(team.id)) continue;
    if (team.mode === 'organization') continue;
    seenTeamIds.add(team.id);

    const recencyMs = Math.max(
      normalizeTimestampMs(recentChatOpenedAt[team.id]),
      normalizeTimestampMs(team.updated_at),
      normalizeTimestampMs(team.created_at)
    );
    items.push({
      key: `team:${team.id}`,
      kind: 'team',
      id: team.id,
      title: team.name || labels.teamBadge,
      badge: labels.teamBadge,
      preview: team.description || undefined,
      recencyMs,
      isWorking: isTeamWorking(team.id),
      isSelected: activeRoutePathname === `/team/${team.id}`,
      isInOpenSplitPane: openSplitPaneIds.has(team.id),
      team,
    });
  }

  // 3. Normal / regular standalone chats (deduped against Org backendConversationId & team member conversations)
  const seenNormalIds = new Set<string>();
  for (const conv of normalConversations) {
    if (!conv?.id) continue;
    if (excludedNormalConvIds.has(conv.id) || seenNormalIds.has(conv.id)) continue;
    if (isTeamOwnedNormalConversation(conv)) continue;
    seenNormalIds.add(conv.id);

    const timestamps = conv as unknown as { modifyTime?: number | string; createTime?: number | string };
    const recencyMs = Math.max(
      normalizeTimestampMs(recentChatOpenedAt[conv.id]),
      normalizeTimestampMs(timestamps.modifyTime),
      normalizeTimestampMs(timestamps.createTime)
    );
    items.push({
      key: `conv:${conv.id}`,
      kind: 'conversation',
      id: conv.id,
      title: conv.name || labels.untitledChat,
      badge: labels.chatBadge,
      recencyMs,
      isWorking: isNormalConversationWorking(conv.id),
      isSelected: activeRoutePathname === `/conversation/${conv.id}`,
      isInOpenSplitPane: openSplitPaneIds.has(conv.id),
      conversation: conv,
    });
  }

  const sorted = items.toSorted((a, b) => {
    const rankDiff = getUnifiedPriorityRank(a) - getUnifiedPriorityRank(b);
    if (rankDiff !== 0) return rankDiff;
    return b.recencyMs - a.recencyMs;
  });

  const query = searchQuery.trim().toLowerCase();
  if (!query) return sorted;

  return sorted.filter((item) => {
    const badge = item.badge?.toLowerCase() ?? '';
    const preview = item.preview?.toLowerCase() ?? '';
    return item.title.toLowerCase().includes(query) || badge.includes(query) || preview.includes(query);
  });
}

/**
 * Ensures all currently working chats are ALWAYS visible in Recent Chats even
 * when there are more working chats than `baseLimit`.
 */
export function computeVisibleRecentChatLimit(items: readonly UnifiedRecentChatItem[], baseLimit: number): number {
  let lastWorkingIdx = -1;
  for (let i = 0; i < items.length; i++) {
    if (items[i].isWorking) lastWorkingIdx = i;
  }
  return Math.max(baseLimit, lastWorkingIdx + 1);
}
