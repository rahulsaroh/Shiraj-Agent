/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Dropdown, Input, Menu, Modal } from '@arco-design/web-react';
import { Delete, EditOne, MessageOne, MoreOne } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { ProjectedWorkplaceTeamChat } from '@/common/team/workplaceTeamChatTypes';

export type WorkplaceTeamChatRowProps = {
  chat: ProjectedWorkplaceTeamChat;
  groupId: string;
  active: boolean;
  isRunning: boolean;
  unreadCount: number;
  canDelete: boolean;
  indentLevel?: number;
  onSelect: (chatId: string) => void;
  onRename: (groupId: string, chatId: string, nextTitle: string) => void;
  onDelete: (groupId: string, chatId: string) => Promise<void> | void;
};

/** Compact nested chat row inside a Workplace team sidebar group. */
export const WorkplaceTeamChatRow: React.FC<WorkplaceTeamChatRowProps> = ({
  chat,
  groupId,
  active,
  isRunning,
  unreadCount,
  canDelete,
  indentLevel = 1,
  onSelect,
  onRename,
  onDelete,
}) => {
  const { t } = useTranslation();
  const [renameVisible, setRenameVisible] = useState(false);
  const [draftTitle, setDraftTitle] = useState(chat.title);

  const openRename = () => {
    setDraftTitle(chat.title);
    setRenameVisible(true);
  };

  const confirmRename = () => {
    const trimmed = draftTitle.trim();
    if (!trimmed) return;
    onRename(groupId, chat.chatId, trimmed);
    setRenameVisible(false);
  };

  const confirmDelete = () => {
    Modal.confirm({
      title: t('team.chats.deleteTitle', { defaultValue: 'Delete chat?' }),
      content: t('team.chats.deleteContent', {
        title: chat.title,
        defaultValue: `Delete "${chat.title}" and its conversation history?`,
      }),
      okText: t('common.delete', { defaultValue: 'Delete' }),
      cancelText: t('common.cancel', { defaultValue: 'Cancel' }),
      okButtonProps: { status: 'danger' },
      alignCenter: true,
      getPopupContainer: () => document.body,
      onOk: () => onDelete(groupId, chat.chatId),
    });
  };

  const menu = (
    <Menu
      onClickMenuItem={(key) => {
        if (key === 'rename') openRename();
        if (key === 'delete') confirmDelete();
      }}
    >
      <Menu.Item key='rename' data-testid={`workplace-team-chat-rename-${chat.chatId}`}>
        <span className='flex items-center gap-8px'>
          <EditOne theme='outline' size={13} />
          <span>{t('team.chats.renameChat', { defaultValue: 'Rename Chat' })}</span>
        </span>
      </Menu.Item>
      {canDelete && (
        <Menu.Item key='delete' data-testid={`workplace-team-chat-delete-${chat.chatId}`}>
          <span className='flex items-center gap-8px text-danger-6'>
            <Delete theme='outline' size={13} />
            <span>{t('team.chats.deleteChat', { defaultValue: 'Delete Chat' })}</span>
          </span>
        </Menu.Item>
      )}
    </Menu>
  );

  return (
    <>
      <div
        data-testid={`workplace-team-chat-row-${chat.chatId}`}
        className={classNames(
          'group/chat relative flex h-30px items-center gap-6px rounded-7px px-8px transition-colors',
          active ? 'bg-accent-soft text-primary' : 'text-t-secondary hover:bg-fill-2 hover:text-t-primary'
        )}
        style={{ marginLeft: `${indentLevel * 18}px` }}
      >
        <Button
          type='text'
          size='mini'
          aria-current={active ? 'page' : undefined}
          className='!flex !h-full !min-w-0 !flex-1 !items-center !justify-start !gap-6px !bg-transparent !px-0 !text-left'
          style={{ color: 'inherit' }}
          onClick={() => onSelect(chat.chatId)}
        >
          <span className='relative flex shrink-0 items-center justify-center'>
            <MessageOne theme='outline' size={13} />
            {isRunning && (
              <span
                data-testid={`workplace-team-chat-running-${chat.chatId}`}
                className='absolute -bottom-1px -right-1px h-6px w-6px rounded-full bg-success-6'
              />
            )}
          </span>
          <span className='min-w-0 flex-1 truncate text-12px font-500'>{chat.title}</span>
        </Button>

        {unreadCount > 0 && (
          <span
            data-testid={`workplace-team-chat-unread-${chat.chatId}`}
            className='flex h-16px min-w-16px shrink-0 items-center justify-center rounded-full bg-danger-6 px-4px text-10px font-bold text-white'
            style={{ lineHeight: 1 }}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}

        <Dropdown trigger='click' position='br' droplist={menu} getPopupContainer={() => document.body}>
          <Button
            type='text'
            size='mini'
            aria-label={t('team.chats.chatActions', { defaultValue: 'Chat actions' })}
            data-testid={`workplace-team-chat-more-${chat.chatId}`}
            icon={<MoreOne theme='outline' size={13} />}
            className='!h-20px !w-20px !min-w-20px !p-0 !opacity-0 group-hover/chat:!opacity-100 focus-visible:!opacity-100'
            onClick={(e) => e.stopPropagation()}
          />
        </Dropdown>
      </div>

      <Modal
        visible={renameVisible}
        title={t('team.chats.renameTitle', { defaultValue: 'Rename chat' })}
        okText={t('common.save', { defaultValue: 'Save' })}
        cancelText={t('common.cancel', { defaultValue: 'Cancel' })}
        okButtonProps={{ disabled: !draftTitle.trim() }}
        onOk={confirmRename}
        onCancel={() => setRenameVisible(false)}
        alignCenter
        getPopupContainer={() => document.body}
      >
        <Input
          autoFocus
          value={draftTitle}
          data-testid={`workplace-team-chat-rename-input-${chat.chatId}`}
          placeholder={t('team.chats.renamePlaceholder', { defaultValue: 'Chat title' })}
          onChange={setDraftTitle}
          onPressEnter={confirmRename}
          allowClear
        />
      </Modal>
    </>
  );
};
