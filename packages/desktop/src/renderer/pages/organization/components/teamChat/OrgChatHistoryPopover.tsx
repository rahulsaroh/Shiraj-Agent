/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Empty, Input, Popover } from '@arco-design/web-react';
import { History } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { OrgConversation } from '@/types/organization';

type OrgChatHistoryPopoverProps = {
  conversations: OrgConversation[];
  activeConversationId?: string | null;
  onSelectConversation: (conversationId: string) => void;
};

function formatRelativeTime(timestamp: number): string {
  const diffMs = Date.now() - timestamp;
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

function getPreviewSnippet(conv: OrgConversation, query: string): string {
  const msgs = conv.messages ?? [];
  if (query) {
    const lower = query.toLowerCase();
    const matched = msgs.find((m) => m.content?.toLowerCase().includes(lower));
    if (matched) {
      return matched.content.replace(/\s+/g, ' ').trim();
    }
  }
  const firstUserMsg = msgs.find((m) => m.role === 'user' && m.content?.trim());
  if (firstUserMsg) {
    return firstUserMsg.content.replace(/\s+/g, ' ').trim();
  }
  if (conv.summary?.trim()) {
    return conv.summary.replace(/\s+/g, ' ').trim();
  }
  const lastMsg = [...msgs].toReversed().find((m) => m.role !== 'system' && m.content?.trim());
  return lastMsg ? lastMsg.content.replace(/\s+/g, ' ').trim() : '';
}

export const OrgChatHistoryPopover: React.FC<OrgChatHistoryPopoverProps> = ({
  conversations,
  activeConversationId,
  onSelectConversation,
}) => {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sorted = [...conversations]
      .filter((c) => (c.messages?.length ?? 0) > 0 || c.id === activeConversationId)
      .toSorted((a, b) => b.timestamp - a.timestamp);
    if (!q) return sorted;
    return sorted.filter((c) => {
      if (c.title?.toLowerCase().includes(q)) return true;
      if (c.summary?.toLowerCase().includes(q)) return true;
      return (c.messages ?? []).some((m) => m.content?.toLowerCase().includes(q));
    });
  }, [conversations, activeConversationId, searchQuery]);

  const historyLabel = t('team.organization.chatHistory', { defaultValue: 'History' });

  return (
    <Popover
      trigger='click'
      position='br'
      popupVisible={visible}
      onVisibleChange={(next) => {
        setVisible(next);
        if (!next) setSearchQuery('');
      }}
      title={
        <div className='flex items-center justify-between gap-8px'>
          <span className='font-semibold text-13px text-t-primary'>
            {t('team.organization.messageHistoryTitle', { defaultValue: 'Message History' })}
          </span>
          <span className='text-11px text-t-tertiary'>{filteredConversations.length}</span>
        </div>
      }
      content={
        <div className='w-340px flex flex-col gap-8px'>
          <Input.Search
            size='small'
            allowClear
            value={searchQuery}
            onChange={(val) => setSearchQuery(val)}
            placeholder={t('team.organization.searchHistoryPlaceholder', {
              defaultValue: 'Search prompts, tasks, or messages...',
            })}
          />
          <div className='max-h-320px overflow-y-auto flex flex-col gap-4px pr-2px'>
            {filteredConversations.length === 0 ? (
              <div className='py-20px'>
                <Empty
                  description={t('team.organization.noHistoryFound', {
                    defaultValue: 'No matching conversations found',
                  })}
                />
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isSelected = conv.id === activeConversationId;
                const snippet = getPreviewSnippet(conv, searchQuery.trim());
                const msgCount = conv.messages?.length ?? 0;
                return (
                  <div
                    key={conv.id}
                    role='button'
                    tabIndex={0}
                    onClick={() => {
                      onSelectConversation(conv.id);
                      setVisible(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectConversation(conv.id);
                        setVisible(false);
                      }
                    }}
                    className={classNames(
                      'p-8px rounded-8px border cursor-pointer transition-colors flex flex-col gap-3px text-left',
                      isSelected
                        ? 'bg-[rgba(var(--primary-6),0.10)] border-[rgba(var(--primary-6),0.30)]'
                        : 'border-[var(--color-border-2)] hover:bg-fill-2'
                    )}
                  >
                    <div className='flex items-center justify-between gap-8px'>
                      <span className='text-12px font-semibold text-t-primary truncate flex-1'>
                        {conv.title || t('team.organization.newChat', { defaultValue: 'New chat' })}
                      </span>
                      <span className='text-10px text-t-tertiary shrink-0'>{formatRelativeTime(conv.timestamp)}</span>
                    </div>
                    {snippet && <div className='text-11px text-t-secondary line-clamp-2 break-words'>{snippet}</div>}
                    <div className='text-10px text-t-tertiary'>
                      {t('team.organization.messageCount', {
                        defaultValue: '{{count}} messages',
                        count: msgCount,
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      }
    >
      <Button
        size='small'
        type='secondary'
        icon={<History size={13} theme='outline' />}
        className='!rounded-8px !text-12px'
        data-testid='org-chat-history-btn'
        title={historyLabel}
        aria-label={historyLabel}
      />
    </Popover>
  );
};
