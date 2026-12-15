/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { Close } from '@icon-park/react';
import { useConversationHistoryContext } from '@/renderer/hooks/context/ConversationHistoryContext';
import ChatConversation from './ChatConversation';
import { closeSplitPane, useSplitPanes, type SplitPane } from '../splitViewStore';
import type { TChatConversation } from '@/common/config/storage';

/**
 * One secondary chat shown beside the primary (route) conversation.
 *
 * Fetches its own conversation record and renders it embedded (body only —
 * no `ChatLayout`, workspace or preview panels) so it never clobbers the
 * primary pane's layout or the global current-conversation stores.
 */
const SplitPaneView: React.FC<{ pane: SplitPane }> = ({ pane }) => {
  const { t } = useTranslation();
  const { conversations } = useConversationHistoryContext();
  const conversation = conversations.find((item) => item.id === pane.conversationId) as TChatConversation | undefined;

  return (
    <section
      aria-label={pane.name ?? conversation?.name ?? pane.conversationId}
      className='flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
    >
      <header className='flex h-10 shrink-0 items-center gap-2 border-b border-[var(--color-border-2)] px-3'>
        <span className='min-w-0 flex-1 truncate text-13px text-t-primary'>
          {pane.name ?? conversation?.name ?? pane.conversationId}
        </span>
        <Close
          size={16}
          role='button'
          aria-label={t('conversation.splitView.closePane', { defaultValue: 'Close pane' })}
          className='shrink-0 cursor-pointer rounded-md p-1 text-t-secondary hover:bg-fill-3'
          onClick={() => closeSplitPane(pane.conversationId)}
        />
      </header>
      <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
        {conversation ? (
          <ChatConversation key={conversation.id} conversation={conversation} embedded />
        ) : (
          <div className='flex flex-1 items-center justify-center text-13px text-t-secondary'>
            {t('common.loading', { defaultValue: 'Loading…' })}
          </div>
        )}
      </div>
    </section>
  );
};

/**
 * Children laid out side by side: the primary (route) chat plus any open
 * side panes (total ≤ {@link MAX_SPLIT_PANES}). Renders children unchanged
 * when no side pane is open.
 */
const SplitViewLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const panes = useSplitPanes();
  if (panes.length === 0) return <>{children}</>;

  return (
    <div className='flex h-full min-h-0 w-full flex-row overflow-hidden'>
      <div className='flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden'>{children}</div>
      {panes.map((pane) => (
        <div
          key={pane.conversationId}
          className='flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-l border-[var(--color-border-2)]'
        >
          <SplitPaneView pane={pane} />
        </div>
      ))}
    </div>
  );
};

export default SplitViewLayout;
