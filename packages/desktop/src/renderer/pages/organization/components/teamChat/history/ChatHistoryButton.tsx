/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Empty, Input, Popover, Tag, Tooltip } from '@arco-design/web-react';
import { History, Plus } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { formatRelativeTime, type ChatHistoryItem } from './entityHistory';

export type ChatHistoryButtonProps = {
  items: ChatHistoryItem[];
  activeId?: string | null;
  onSelect: (id: string) => void;
  onNewChat?: () => void;
  title?: string;
  tooltip?: string;
  emptyText?: string;
  testId?: string;
  size?: 'mini' | 'small';
  buttonType?: 'text' | 'secondary' | 'default';
  position?: 'br' | 'bottom' | 'bl' | 'tr' | 'top' | 'tl';
  className?: string;
  disabled?: boolean;
};

/**
 * Reusable entity chat history popover button.
 * Works across Root CEO, Department, Project, Team, Team Leader, and Teammate headers.
 */
export const ChatHistoryButton: React.FC<ChatHistoryButtonProps> = ({
  items,
  activeId,
  onSelect,
  onNewChat,
  title,
  tooltip,
  emptyText,
  testId = 'chat-history-btn',
  size = 'small',
  buttonType = 'text',
  position = 'br',
  className,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const sortedItems = useMemo(() => [...items].toSorted((a, b) => b.timestamp - a.timestamp), [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sortedItems;
    return sortedItems.filter(
      (item) => item.title.toLowerCase().includes(q) || (item.preview?.toLowerCase().includes(q) ?? false)
    );
  }, [sortedItems, searchQuery]);

  const showSearch = sortedItems.length >= 4 || searchQuery.trim().length > 0;
  const resolvedTooltip = tooltip ?? t('team.history.tooltip', { defaultValue: 'Chat history' });
  const resolvedTitle = title ?? t('team.history.title', { defaultValue: 'Chat history' });
  const resolvedEmpty = emptyText ?? t('team.history.empty', { defaultValue: 'No previous chats yet' });
  const iconSize = size === 'mini' ? 13 : 14;

  const handleSelect = (id: string) => {
    onSelect(id);
    setVisible(false);
    setSearchQuery('');
  };

  const handleNewChat = () => {
    onNewChat?.();
    setVisible(false);
    setSearchQuery('');
  };

  return (
    <Popover
      trigger='click'
      position={position}
      popupVisible={visible}
      disabled={disabled}
      onVisibleChange={(next) => {
        setVisible(next);
        if (!next) setSearchQuery('');
      }}
      title={
        <div className='flex items-center justify-between gap-8px min-w-260px'>
          <div className='flex items-center gap-6px min-w-0'>
            <span className='font-semibold text-sm text-t-primary truncate'>{resolvedTitle}</span>
            <Tag size='small' className='shrink-0'>
              {filteredItems.length}
            </Tag>
          </div>
          {onNewChat && (
            <Button
              type='text'
              size='mini'
              icon={<Plus size={12} theme='outline' />}
              onClick={handleNewChat}
              data-testid={`${testId}-new-chat`}
              className='shrink-0'
            >
              {t('team.history.newChat', { defaultValue: 'New chat' })}
            </Button>
          )}
        </div>
      }
      content={
        <div className='w-320px flex flex-col gap-8px' data-testid={`${testId}-popover`}>
          {showSearch && (
            <Input.Search
              size='small'
              allowClear
              value={searchQuery}
              onChange={(val) => setSearchQuery(val)}
              placeholder={t('team.history.searchPlaceholder', { defaultValue: 'Search previous chats...' })}
              data-testid={`${testId}-search`}
            />
          )}
          <div className='max-h-320px overflow-y-auto flex flex-col gap-4px pr-2px'>
            {filteredItems.length === 0 ? (
              <div className='py-16px' data-testid={`${testId}-empty`}>
                <Empty description={resolvedEmpty} />
              </div>
            ) : (
              filteredItems.map((item) => {
                const isCurrent = Boolean(item.isCurrent || (activeId && item.id === activeId));
                return (
                  <Button
                    key={item.id}
                    type='text'
                    long
                    onClick={() => handleSelect(item.id)}
                    data-testid={`${testId}-item-${item.id}`}
                    className={classNames(
                      '!h-auto !p-8px !rounded-8px !border !border-solid !text-left !justify-start transition-colors',
                      isCurrent
                        ? '!bg-[rgba(var(--primary-6),0.10)] !border-[rgba(var(--primary-6),0.30)]'
                        : '!border-[var(--color-border-2)] hover:!bg-fill-2'
                    )}
                  >
                    <div className='flex flex-col gap-3px w-full min-w-0'>
                      <div className='flex items-center justify-between gap-8px w-full min-w-0'>
                        <span className='text-xs font-semibold text-t-primary truncate flex-1'>{item.title}</span>
                        <span className='text-11px text-t-tertiary shrink-0'>{formatRelativeTime(item.timestamp)}</span>
                      </div>
                      {item.preview && (
                        <div className='text-11px text-t-secondary line-clamp-2 break-words whitespace-normal'>
                          {item.preview}
                        </div>
                      )}
                      <div className='flex items-center gap-6px flex-wrap'>
                        {typeof item.messageCount === 'number' && (
                          <span className='text-11px text-t-tertiary'>
                            {t('team.history.messageCount', {
                              defaultValue: '{{count}} messages',
                              count: item.messageCount,
                            })}
                          </span>
                        )}
                        {isCurrent && (
                          <Tag size='small' color='arcoblue'>
                            {t('team.history.current', { defaultValue: 'Current' })}
                          </Tag>
                        )}
                        {item.isWorking && (
                          <Tag size='small' color='green' className='animate-pulse'>
                            {t('team.history.working', { defaultValue: 'Working' })}
                          </Tag>
                        )}
                      </div>
                    </div>
                  </Button>
                );
              })
            )}
          </div>
        </div>
      }
    >
      <Tooltip content={resolvedTooltip} position='bottom'>
        <Button
          size={size}
          type={buttonType}
          disabled={disabled}
          icon={<History size={iconSize} theme='outline' />}
          className={classNames('shrink-0', className)}
          data-testid={testId}
          aria-label={resolvedTooltip}
        />
      </Tooltip>
    </Popover>
  );
};

export default ChatHistoryButton;
