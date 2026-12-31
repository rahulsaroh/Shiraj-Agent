/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Dropdown, Input, Menu, Message, Modal, Tooltip } from '@arco-design/web-react';
import { CheckSmall, Delete, Down, EditOne, MessageOne, Plus } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { TTeam } from '@/common/types/team/teamTypes';
import { projectWorkplaceTeamGroups } from '@/common/team/workplaceTeamChatTypes';
import { useSiderTeamRunning } from '@/renderer/components/layout/Sider/useSiderTeamRunning';
import {
  createWorkplaceTeamChat,
  deleteWorkplaceTeamChat,
  renameChatInGroup,
  setGroupActiveChat,
  useWorkplaceTeamChatGroups,
} from './index';

export type TeamChatSwitcherProps = {
  team: TTeam;
  allTeams: TTeam[];
  onRefreshTeams?: () => Promise<unknown> | void;
};

/** Compact header dropdown pill + adjacent `+` New Chat button for Workplace teams. */
export const TeamChatSwitcher: React.FC<TeamChatSwitcherProps> = ({ team, allTeams, onRefreshTeams }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { groups: chatGroups } = useWorkplaceTeamChatGroups();
  const isTeamRunning = useSiderTeamRunning(allTeams);
  const [creating, setCreating] = useState(false);
  const [renameVisible, setRenameVisible] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');

  const group = useMemo(() => {
    const defaultTitle = t('team.chats.defaultTitle', { defaultValue: 'Main Chat' });
    const projected = projectWorkplaceTeamGroups(allTeams.length > 0 ? allTeams : [team], chatGroups, defaultTitle);
    return (
      projected.find((g) => g.groupId === team.id || g.chats.some((c) => c.chatId === team.id)) ?? {
        groupId: team.id,
        name: team.name,
        primaryTeam: team,
        activeChatId: team.id,
        chats: [
          {
            chatId: team.id,
            title: defaultTitle,
            createdAt: team.created_at,
            updatedAt: team.updated_at,
            team,
          },
        ],
      }
    );
  }, [allTeams, chatGroups, team, t]);

  const activeChat = group.chats.find((c) => c.chatId === team.id) ?? group.chats[0];

  const handleSwitchChat = (chatId: string) => {
    if (chatId === team.id) return;
    setGroupActiveChat(group.groupId, chatId);
    Promise.resolve(navigate(`/team/${chatId}`)).catch(console.error);
  };

  const handleCreateChat = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const result = await createWorkplaceTeamChat({
        sourceTeam: team,
      });
      await onRefreshTeams?.();
      Promise.resolve(navigate(`/team/${result.chatId}`)).catch(console.error);
      Message.success(t('team.chats.createdToast', { defaultValue: 'Started a new team chat.' }));
    } catch (error) {
      Message.error(
        error instanceof Error
          ? error.message
          : t('team.chats.createFailed', { defaultValue: 'Failed to create a new chat.' })
      );
    } finally {
      setCreating(false);
    }
  };

  const handleRenameSubmit = () => {
    const trimmed = renameDraft.trim();
    if (!trimmed || !activeChat) return;
    renameChatInGroup(group.groupId, activeChat.chatId, trimmed);
    setRenameVisible(false);
  };

  const handleDeleteActiveChat = () => {
    if (!activeChat || group.chats.length <= 1) return;
    Modal.confirm({
      title: t('team.chats.deleteTitle', { defaultValue: 'Delete chat?' }),
      content: t('team.chats.deleteContent', {
        title: activeChat.title,
        defaultValue: `Delete "${activeChat.title}" and its conversation history?`,
      }),
      okText: t('common.delete', { defaultValue: 'Delete' }),
      cancelText: t('common.cancel', { defaultValue: 'Cancel' }),
      okButtonProps: { status: 'danger' },
      alignCenter: true,
      getPopupContainer: () => document.body,
      onOk: async () => {
        try {
          const res = await deleteWorkplaceTeamChat({
            groupId: group.groupId,
            chatId: activeChat.chatId,
          });
          await onRefreshTeams?.();
          Promise.resolve(navigate(res.nextChatId ? `/team/${res.nextChatId}` : '/guid')).catch(console.error);
          Message.success(t('team.chats.deletedToast', { defaultValue: 'Chat deleted.' }));
        } catch (error) {
          Message.error(
            error instanceof Error
              ? error.message
              : t('team.chats.deleteFailed', { defaultValue: 'Failed to delete chat.' })
          );
        }
      },
    });
  };

  const menu = (
    <Menu
      selectedKeys={[team.id]}
      onClickMenuItem={(key) => {
        if (key === '__new__') {
          void handleCreateChat();
          return;
        }
        if (key === '__rename__') {
          setRenameDraft(activeChat?.title ?? '');
          setRenameVisible(true);
          return;
        }
        if (key === '__delete__') {
          handleDeleteActiveChat();
          return;
        }
        handleSwitchChat(String(key));
      }}
    >
      {group.chats.map((chat) => {
        const isActive = chat.chatId === team.id;
        const running = isTeamRunning(chat.chatId);
        return (
          <Menu.Item key={chat.chatId} data-testid={`team-chat-switcher-item-${chat.chatId}`}>
            <span className='flex min-w-180px items-center gap-8px'>
              <span className='relative flex shrink-0 items-center justify-center'>
                <MessageOne theme='outline' size={13} />
                {running && <span className='absolute -bottom-1px -right-1px h-5px w-5px rounded-full bg-success-6' />}
              </span>
              <span className='min-w-0 flex-1 truncate'>{chat.title}</span>
              {isActive && <CheckSmall theme='outline' size={14} className='shrink-0 text-primary' />}
            </span>
          </Menu.Item>
        );
      })}
      <Menu.Item key='__new__' disabled={creating} data-testid='team-chat-switcher-new'>
        <span className='flex items-center gap-8px font-500 text-primary'>
          <Plus theme='outline' size={13} />
          <span>{t('team.chats.newChat', { defaultValue: 'New Chat' })}</span>
        </span>
      </Menu.Item>
      <Menu.Item key='__rename__' data-testid='team-chat-switcher-rename'>
        <span className='flex items-center gap-8px'>
          <EditOne theme='outline' size={13} />
          <span>{t('team.chats.renameChat', { defaultValue: 'Rename Chat' })}</span>
        </span>
      </Menu.Item>
      {group.chats.length > 1 && (
        <Menu.Item key='__delete__' data-testid='team-chat-switcher-delete'>
          <span className='flex items-center gap-8px text-danger-6'>
            <Delete theme='outline' size={13} />
            <span>{t('team.chats.deleteChat', { defaultValue: 'Delete Chat' })}</span>
          </span>
        </Menu.Item>
      )}
    </Menu>
  );

  return (
    <div className='flex items-center gap-4px shrink-0'>
      <Dropdown trigger='click' position='br' droplist={menu} getPopupContainer={() => document.body}>
        <Button
          size='small'
          shape='round'
          type='secondary'
          data-testid='team-chat-switcher'
          aria-label={t('team.chats.switcherAria', { defaultValue: 'Switch team chat' })}
          className='!inline-flex !h-28px !items-center !gap-6px !px-10px !text-12px'
        >
          <MessageOne theme='outline' size={13} />
          <span className='max-w-120px truncate'>{activeChat?.title ?? group.name}</span>
          <Down theme='outline' size={11} />
        </Button>
      </Dropdown>

      <Tooltip content={t('team.chats.newChat', { defaultValue: 'New Chat' })} position='bottom'>
        <Button
          size='small'
          shape='circle'
          type='secondary'
          loading={creating}
          disabled={creating}
          data-testid='team-header-new-chat-btn'
          aria-label={t('team.chats.newChat', { defaultValue: 'New Chat' })}
          icon={<Plus theme='outline' size={13} />}
          onClick={() => void handleCreateChat()}
        />
      </Tooltip>

      <Modal
        visible={renameVisible}
        title={t('team.chats.renameTitle', { defaultValue: 'Rename chat' })}
        okText={t('common.save', { defaultValue: 'Save' })}
        cancelText={t('common.cancel', { defaultValue: 'Cancel' })}
        okButtonProps={{ disabled: !renameDraft.trim() }}
        onOk={handleRenameSubmit}
        onCancel={() => setRenameVisible(false)}
        alignCenter
        getPopupContainer={() => document.body}
      >
        <Input
          autoFocus
          value={renameDraft}
          data-testid='team-chat-switcher-rename-input'
          placeholder={t('team.chats.renamePlaceholder', { defaultValue: 'Chat title' })}
          onChange={setRenameDraft}
          onPressEnter={handleRenameSubmit}
          allowClear
        />
      </Modal>
    </div>
  );
};
