/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { NavigateFunction } from 'react-router-dom';
import { ipcBridge } from '@/common';
import { getSnapshotConversation } from '@/renderer/pages/conversation/GroupedHistory/hooks/useConversationListSync';
import { selectOrganizationTargetForBackend } from '@/renderer/pages/organization/store/useOrgStore';

export type NotificationNavigationTarget = {
  route?: string;
  conversationId?: string;
  teamId?: string;
  runId?: string;
};

type ConversationExtraWithTeam = {
  team_id?: string;
  teamId?: string;
};

const extractTeamId = (extra: unknown): string | undefined => {
  if (!extra || typeof extra !== 'object') return undefined;
  const typed = extra as ConversationExtraWithTeam;
  return typed.team_id || typed.teamId || undefined;
};

const buildOrgRoute = (conversationId?: string): string =>
  conversationId ? `/organization?conversationId=${encodeURIComponent(conversationId)}` : '/organization';

const buildTeamRoute = (teamId: string, conversationId?: string): string => {
  const base = `/team/${encodeURIComponent(teamId)}`;
  return conversationId ? `${base}?conversationId=${encodeURIComponent(conversationId)}` : base;
};

/**
 * Navigate to the chat, team, organization conversation, or run referenced by a notification.
 *
 * Resolves Organization chats/teams and Workplace teams before falling back to `/conversation/:id`
 * so clicking any desktop, browser, or in-app notification lands directly on the right chat.
 */
export function navigateToNotificationTarget(target: NotificationNavigationTarget, navigate: NavigateFunction): void {
  if (target.route) {
    void navigate(target.route);
    return;
  }

  const conversationId = target.conversationId?.trim() || undefined;
  const explicitTeamId = target.teamId?.trim() || undefined;

  if (conversationId || explicitTeamId) {
    if (selectOrganizationTargetForBackend({ conversationId, teamId: explicitTeamId })) {
      void navigate(buildOrgRoute(conversationId));
      return;
    }

    if (explicitTeamId) {
      void navigate(buildTeamRoute(explicitTeamId, conversationId));
      return;
    }

    if (conversationId) {
      const snapshotTeamId = extractTeamId(getSnapshotConversation(conversationId)?.extra);
      if (snapshotTeamId) {
        if (selectOrganizationTargetForBackend({ conversationId, teamId: snapshotTeamId })) {
          void navigate(buildOrgRoute(conversationId));
          return;
        }
        void navigate(buildTeamRoute(snapshotTeamId, conversationId));
        return;
      }

      const fetchConversation = ipcBridge.conversation?.get?.invoke;
      if (typeof fetchConversation === 'function') {
        void fetchConversation({ id: conversationId })
          .then((record) => {
            const fetchedTeamId = extractTeamId(record?.extra);
            if (fetchedTeamId) {
              if (selectOrganizationTargetForBackend({ conversationId, teamId: fetchedTeamId })) {
                void navigate(buildOrgRoute(conversationId));
                return;
              }
              void navigate(buildTeamRoute(fetchedTeamId, conversationId));
              return;
            }
            void navigate(`/conversation/${encodeURIComponent(conversationId)}`);
          })
          .catch(() => {
            void navigate(`/conversation/${encodeURIComponent(conversationId)}`);
          });
        return;
      }

      void navigate(`/conversation/${encodeURIComponent(conversationId)}`);
      return;
    }
  }

  if (target.runId) {
    void navigate(`/runs?runId=${encodeURIComponent(target.runId)}`);
  }
}
