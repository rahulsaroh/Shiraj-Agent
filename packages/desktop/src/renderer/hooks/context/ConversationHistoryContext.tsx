/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useConversationListSync } from '@/renderer/pages/conversation/GroupedHistory/hooks/useConversationListSync';
import type { GroupedHistoryResult } from '@/renderer/pages/conversation/GroupedHistory/types';
import { buildGroupedHistory } from '@/renderer/pages/conversation/GroupedHistory/utils/groupingHelpers';

export type ConversationHistoryContextValue = ReturnType<typeof useConversationListSync> & {
  groupedHistory: GroupedHistoryResult;
};

export const ConversationHistoryContext = createContext<ConversationHistoryContextValue | null>(null);

export const ConversationHistoryProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const { t } = useTranslation();
  const conversationListSync = useConversationListSync();

  // Strict dual-namespace isolation: exclude any conversation created under the Organization scope
  const workplaceConversations = useMemo(() => {
    return conversationListSync.conversations.filter((c) => {
      const item = c as unknown as {
        mode?: string;
        scope?: string;
        extra?: { mode?: string; orgConversationId?: string };
      };
      if (item.mode === 'organization' || item.scope === 'organization') return false;
      if (item.extra?.mode === 'organization' || item.extra?.orgConversationId) return false;
      return true;
    });
  }, [conversationListSync.conversations]);

  const groupedHistory = useMemo(() => {
    return buildGroupedHistory(workplaceConversations, t);
  }, [workplaceConversations, t]);

  const value = useMemo<ConversationHistoryContextValue>(() => {
    return {
      ...conversationListSync,
      conversations: workplaceConversations,
      groupedHistory,
    };
  }, [conversationListSync, workplaceConversations, groupedHistory]);

  return <ConversationHistoryContext.Provider value={value}>{children}</ConversationHistoryContext.Provider>;
};

export const useOptionalConversationHistoryContext = (): ConversationHistoryContextValue | null => {
  return useContext(ConversationHistoryContext);
};

export const useConversationHistoryContext = (): ConversationHistoryContextValue => {
  const context = useContext(ConversationHistoryContext);

  if (!context) {
    throw new Error('useConversationHistoryContext must be used within ConversationHistoryProvider');
  }

  return context;
};
