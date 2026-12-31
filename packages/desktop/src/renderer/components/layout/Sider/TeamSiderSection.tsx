/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  Delete,
  Down,
  Edit,
  EditOne,
  FolderClose,
  MessageOne,
  NetworkTree,
  Peoples,
  Plus,
  Pushpin,
  Right,
} from '@icon-park/react';
import { Button, Dropdown, Input, Menu, Message, Modal, Spin, Tooltip } from '@arco-design/web-react';
import classNames from 'classnames';
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useSWRConfig } from 'swr';
import { iconColors } from '@renderer/styles/colors';
import { cleanupSiderTooltips } from '@renderer/utils/ui/siderTooltip';
import { blurActiveElement } from '@renderer/utils/ui/focus';
import { useTeamList } from '@renderer/pages/team/hooks/useTeamList';
import { useSiderTeamBadges } from '@renderer/pages/team/hooks/useSiderTeamBadges';
import TeamCreateModal from '@renderer/pages/team/components/TeamCreateModal';
import {
  createWorkplaceTeamChat,
  deleteWorkplaceTeamChat,
  deleteWorkplaceTeamGroup,
  hydrateWorkplaceTeamChatGroups,
  pruneGroupsAgainstLiveTeams,
  renameChatInGroup,
  renameWorkplaceTeamGroup,
  setGroupActiveChat,
  useWorkplaceTeamChatGroups,
  WorkplaceTeamChatRow,
} from '@renderer/pages/team/chats';
import { projectWorkplaceTeamGroups, type ProjectedWorkplaceTeamGroup } from '@/common/team/workplaceTeamChatTypes';
import { buildTeamTree, getDescendantTeamIds, type TeamTreeNode } from '@renderer/pages/team/utils/teamStorage';
import type { MoveToOrgTarget } from '@renderer/pages/organization/move';
import { getOrganizationBackendTeamIds, useOrgStore } from '@renderer/pages/organization/store/useOrgStore';
import { prepareSplitViewForLeftNavigation } from '@/renderer/pages/conversation/splitViewStore';

const MoveToOrgModal = React.lazy(() => import('@/renderer/pages/organization/move/MoveToOrgModal'));
import { ipcBridge } from '@/common';
import type { TTeam } from '@/common/types/team/teamTypes';
import { SkeletonRows } from '@renderer/components/org-states';
import SiderItem from './SiderItem';
import type { SiderMenuItem } from './SiderItem';
import { useSiderTeamRunning } from './useSiderTeamRunning';
import { preloadRoute } from '@/renderer/utils/navigation';

const TEAM_PINNED_KEY = 'team-pinned-ids';

type SiderTooltipProps = React.ComponentProps<typeof Tooltip>;

type TeamSiderRowProps = {
  team: TTeam;
  isPinned: boolean;
  selected: boolean;
  isRunning: boolean;
  menuItems: SiderMenuItem[];
  teamBadge: number;
  level?: number;
  hasChildren?: boolean;
  isCollapsed?: boolean;
  onToggleCollapse?: (team_id: string) => void;
  onAddSubTeam?: (team_id: string) => void;
  onNewChat?: (team: TTeam) => void;
  displayName?: string;
  onMenuAction: (key: string, team: TTeam) => void;
  onTeamClick: (team_id: string) => void;
  onTeamHover: (team_id: string) => void;
  onTeamHoverLeave: (team_id: string) => void;
};

const TeamSiderRow: React.FC<TeamSiderRowProps> = React.memo(
  ({
    team,
    isPinned,
    selected,
    isRunning,
    menuItems,
    teamBadge,
    level = 0,
    hasChildren = false,
    isCollapsed = false,
    onToggleCollapse,
    onAddSubTeam,
    onNewChat,
    displayName,
    onMenuAction,
    onTeamClick,
    onTeamHover,
    onTeamHoverLeave,
  }) => {
    const { t } = useTranslation();
    const handleAction = useCallback((key: string) => onMenuAction(key, team), [onMenuAction, team]);
    const handleClick = useCallback(() => onTeamClick(team.id), [onTeamClick, team.id]);
    const handleHover = useCallback(() => onTeamHover(team.id), [onTeamHover, team.id]);
    const handleHoverLeave = useCallback(() => onTeamHoverLeave(team.id), [onTeamHoverLeave, team.id]);

    const icon = useMemo(() => {
      const baseIcon = isRunning ? (
        <span data-testid={`team-spinner-${team.id}`} className='flex items-center justify-center'>
          <Spin size={16} />
        </span>
      ) : (
        <Peoples
          data-testid={`team-icon-${team.id}`}
          theme='outline'
          size='16'
          fill='currentColor'
          style={{ lineHeight: 0 }}
        />
      );

      if (hasChildren) {
        return (
          <div className='flex items-center gap-2px'>
            <span
              role='button'
              onClick={(e) => {
                e.stopPropagation();
                onToggleCollapse?.(team.id);
              }}
              className='cursor-pointer text-t-tertiary hover:text-t-primary p-1px transition-colors flex items-center justify-center'
              data-testid={`team-toggle-collapse-${team.id}`}
            >
              {isCollapsed ? (
                <Right theme='outline' size={11} fill='currentColor' />
              ) : (
                <Down theme='outline' size={11} fill='currentColor' />
              )}
            </span>
            {baseIcon}
          </div>
        );
      }

      if (level > 0) {
        return (
          <div className='flex items-center gap-2px'>
            <span className='w-13px shrink-0 inline-block' />
            {baseIcon}
          </div>
        );
      }

      return baseIcon;
    }, [hasChildren, isCollapsed, isRunning, level, onToggleCollapse, team.id]);

    return (
      <div className='relative group' style={{ paddingLeft: `${level * 12}px` }}>
        <SiderItem
          icon={icon}
          name={displayName ?? team.name}
          selected={selected}
          pinned={isPinned && !isRunning}
          menuItems={menuItems}
          onMenuAction={handleAction}
          onClick={handleClick}
          onMouseEnter={handleHover}
          onMouseLeave={handleHoverLeave}
        />
        {onNewChat && (
          <Tooltip content={t('team.chats.newChat', { defaultValue: 'New Chat' })} position='top'>
            <Button
              type='text'
              size='mini'
              aria-label={t('team.chats.newChat', { defaultValue: 'New Chat' })}
              data-testid={`team-new-chat-btn-${team.id}`}
              icon={<MessageOne theme='outline' size={12} fill='currentColor' />}
              className='!absolute !end-52px !top-1/2 !-translate-y-1/2 !h-18px !w-18px !min-w-18px !p-0 !rounded !opacity-0 group-hover:!opacity-100 focus-visible:!opacity-100 transition-opacity !text-t-secondary hover:!text-t-primary hover:!bg-fill-3 z-2'
              onClick={(e) => {
                e.stopPropagation();
                onNewChat(team);
              }}
            />
          </Tooltip>
        )}
        <Tooltip content={t('team.sider.addSubTeam', { defaultValue: 'Add Sub-Team' })} position='top'>
          <div
            role='button'
            data-testid={`team-add-subteam-btn-${team.id}`}
            className='absolute end-32px top-1/2 -translate-y-1/2 size-18px rounded hover:bg-fill-3 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer text-t-secondary hover:text-t-primary z-2'
            onClick={(e) => {
              e.stopPropagation();
              onAddSubTeam?.(team.id);
            }}
          >
            <Plus theme='outline' size={12} fill='currentColor' />
          </div>
        </Tooltip>
        {teamBadge > 0 && (
          <span
            className='absolute end-11px top-1/2 -translate-y-1/2 w-18px h-18px rounded-full text-xs font-bold flex items-center justify-center pointer-events-none z-10 group-hover:hidden bg-danger-6 text-white'
            style={{ lineHeight: 1 }}
          >
            {teamBadge > 99 ? '99+' : teamBadge}
          </span>
        )}
      </div>
    );
  }
);

interface TeamSiderSectionProps {
  collapsed: boolean;
  pathname: string;
  siderTooltipProps: Partial<SiderTooltipProps>;
  onSessionClick?: () => void;
}

const TeamSiderSection: React.FC<TeamSiderSectionProps> = ({
  collapsed,
  pathname,
  siderTooltipProps,
  onSessionClick,
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    teams,
    isLoading: teamsLoading,
    mutate: refreshTeams,
    removeTeam,
    removeTeamCascade,
  } = useTeamList('workplace');
  const teamBadgeCounts = useSiderTeamBadges(teams);
  const isTeamRunning = useSiderTeamRunning(teams);
  const { groups: chatGroups } = useWorkplaceTeamChatGroups();
  const { mutate: globalMutate } = useSWRConfig();
  const creatingChatGroupRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    void hydrateWorkplaceTeamChatGroups();
  }, []);

  useEffect(() => {
    if (teamsLoading || teams.length === 0) return;
    pruneGroupsAgainstLiveTeams(teams.map((item) => item.id));
  }, [teams, teamsLoading]);

  const [createTeamVisible, setCreateTeamVisible] = useState(false);
  const [createSubTeamParentId, setCreateSubTeamParentId] = useState<string | null>(null);
  const [editTeamTarget, setEditTeamTarget] = useState<TTeam | null>(null);
  const [moveToOrgTarget, setMoveToOrgTarget] = useState<MoveToOrgTarget | null>(null);
  const { hierarchy: orgHierarchy, projects: orgStoreProjects, organizationProjects } = useOrgStore();
  const orgBackendTeamIds = useMemo(
    () => getOrganizationBackendTeamIds(),
    [orgHierarchy, orgStoreProjects, organizationProjects]
  );
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<boolean>(() => localStorage.getItem('team-section-expanded') === 'true');
  useEffect(() => {
    localStorage.setItem('team-section-expanded', String(expanded));
  }, [expanded]);

  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(TEAM_PINNED_KEY) ?? '[]') as string[];
    } catch {
      return [];
    }
  });

  const togglePin = useCallback((id: string) => {
    setPinnedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      localStorage.setItem(TEAM_PINNED_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const handleToggleCollapse = useCallback((id: string) => {
    setCollapsedMap((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const handleAddSubTeam = useCallback((parentId: string) => {
    setCreateSubTeamParentId(parentId);
    setCreateTeamVisible(true);
  }, []);

  const [renameVisible, setRenameVisible] = useState(false);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameName, setRenameName] = useState('');
  const [renameLoading, setRenameLoading] = useState(false);

  const handleRenameConfirm = useCallback(async () => {
    if (!renameId || !renameName.trim()) return;
    setRenameLoading(true);
    try {
      const nextName = renameName.trim();
      const targetGroup = chatGroups.find((g) => g.groupId === renameId || g.chats.some((c) => c.chatId === renameId));
      if (targetGroup && targetGroup.chats.length > 1) {
        await renameWorkplaceTeamGroup({
          groupId: targetGroup.groupId,
          newName: nextName,
          chatIds: targetGroup.chats.map((c) => c.chatId),
        });
        for (const chat of targetGroup.chats) {
          await globalMutate(`team/${chat.chatId}`);
        }
      } else {
        await ipcBridge.team.renameTeam.invoke({ id: renameId, name: nextName });
        await globalMutate(`team/${renameId}`);
      }
      await refreshTeams();
      Message.success(t('team.sider.renameSuccess'));
      setRenameVisible(false);
      setRenameId(null);
      setRenameName('');
    } catch (err) {
      console.error('Failed to rename team:', err);
      Message.error(t('team.sider.rename'));
    } finally {
      setRenameLoading(false);
    }
  }, [chatGroups, globalMutate, refreshTeams, renameId, renameName, t]);

  const sortedTeams = useMemo(() => {
    // Workplace scope isolation: exclude teams belonging to the Organization namespace
    const workplaceTeams = teams.filter((team) => {
      const item = team as unknown as { mode?: string; scope?: string };
      return item.mode !== 'organization' && item.scope !== 'organization' && !orgBackendTeamIds.has(team.id);
    });
    const pinned = workplaceTeams.filter((team) => pinnedIds.includes(team.id));
    const unpinned = workplaceTeams.filter((team) => !pinnedIds.includes(team.id));
    return [...pinned, ...unpinned];
  }, [teams, pinnedIds, orgBackendTeamIds]);

  const projectedGroups = useMemo(() => {
    const defaultTitle = t('team.chats.defaultTitle', { defaultValue: 'Main Chat' });
    return projectWorkplaceTeamGroups(sortedTeams, chatGroups, defaultTitle);
  }, [sortedTeams, chatGroups, t]);

  const groupByPrimaryId = useMemo(() => {
    const map = new Map<string, ProjectedWorkplaceTeamGroup>();
    for (const group of projectedGroups) {
      map.set(group.primaryTeam.id, group);
      map.set(group.groupId, group);
      for (const chat of group.chats) {
        map.set(chat.chatId, group);
      }
    }
    return map;
  }, [projectedGroups]);

  const handleNewChat = useCallback(
    async (sourceTeam: TTeam) => {
      const group = groupByPrimaryId.get(sourceTeam.id);
      const lockKey = group?.groupId ?? sourceTeam.id;
      if (creatingChatGroupRef.current.has(lockKey)) return;
      creatingChatGroupRef.current.add(lockKey);
      try {
        const result = await createWorkplaceTeamChat({
          sourceTeam,
        });
        setCollapsedMap((prev) => ({ ...prev, [result.groupId]: false, [sourceTeam.id]: false }));
        setExpanded(true);
        await refreshTeams();
        prepareSplitViewForLeftNavigation(pathname);
        Promise.resolve(navigate(`/team/${result.chatId}`)).catch(console.error);
        Message.success(t('team.chats.createdToast', { defaultValue: 'Started a new team chat.' }));
      } catch (err) {
        console.error('Failed to create workplace team chat:', err);
        Message.error(
          err instanceof Error
            ? err.message
            : t('team.chats.createFailed', { defaultValue: 'Failed to create a new chat.' })
        );
      } finally {
        creatingChatGroupRef.current.delete(lockKey);
      }
    },
    [groupByPrimaryId, navigate, pathname, refreshTeams, t]
  );

  const handleRenameChat = useCallback(
    (groupId: string, chatId: string, nextTitle: string) => {
      renameChatInGroup(groupId, chatId, nextTitle);
      Message.success(t('team.chats.renamedToast', { defaultValue: 'Chat renamed.' }));
    },
    [t]
  );

  const handleDeleteChat = useCallback(
    async (groupId: string, chatId: string) => {
      try {
        const res = await deleteWorkplaceTeamChat({ groupId, chatId });
        await refreshTeams();
        if (pathname.startsWith(`/team/${chatId}`)) {
          Promise.resolve(navigate(res.nextChatId ? `/team/${res.nextChatId}` : '/guid')).catch(console.error);
        }
        Message.success(t('team.chats.deletedToast', { defaultValue: 'Chat deleted.' }));
      } catch (err) {
        console.error('Failed to delete workplace team chat:', err);
        Message.error(
          err instanceof Error ? err.message : t('team.chats.deleteFailed', { defaultValue: 'Failed to delete chat.' })
        );
      }
    },
    [navigate, pathname, refreshTeams, t]
  );

  const handleTeamClick = useCallback(
    (team_id: string) => {
      cleanupSiderTooltips();
      blurActiveElement();
      const group = groupByPrimaryId.get(team_id);
      const targetId = group && team_id === group.primaryTeam.id ? group.activeChatId || team_id : team_id;
      if (group) {
        setGroupActiveChat(group.groupId, targetId);
      }
      Promise.resolve(navigate(`/team/${targetId}`)).catch(console.error);
      if (onSessionClick) onSessionClick();
    },
    [groupByPrimaryId, navigate, onSessionClick]
  );

  const handleChatSelect = useCallback(
    (chatId: string) => {
      cleanupSiderTooltips();
      blurActiveElement();
      const group = groupByPrimaryId.get(chatId);
      if (group) {
        setGroupActiveChat(group.groupId, chatId);
      }
      Promise.resolve(navigate(`/team/${chatId}`)).catch(console.error);
      if (onSessionClick) onSessionClick();
    },
    [groupByPrimaryId, navigate, onSessionClick]
  );

  const prefetchTimerRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const handleTeamHover = useCallback(
    (team_id: string) => {
      preloadRoute('team');
      if (prefetchTimerRef.current.has(team_id)) return;
      const timer = setTimeout(() => {
        void globalMutate(`team/${team_id}`, () => ipcBridge.team.get.invoke({ id: team_id }), {
          revalidate: false,
        });
        prefetchTimerRef.current.delete(team_id);
      }, 60);
      prefetchTimerRef.current.set(team_id, timer);
    },
    [globalMutate]
  );

  const handleTeamHoverLeave = useCallback((team_id: string) => {
    const timer = prefetchTimerRef.current.get(team_id);
    if (timer) {
      clearTimeout(timer);
      prefetchTimerRef.current.delete(team_id);
    }
  }, []);

  useEffect(() => {
    const activeTimers = prefetchTimerRef.current;
    return () => {
      activeTimers.forEach((timer) => clearTimeout(timer));
      activeTimers.clear();
    };
  }, []);

  // Archive-first: teams are archived (not hard-deleted) from the sider. The
  // backend team list excludes archived rows, so the refresh drops it here;
  // the archive page in Settings picks it up for restore or permanent delete.
  const handleArchiveTeam = useCallback(
    async (team_id: string) => {
      try {
        const targetGroup = groupByPrimaryId.get(team_id);
        const idsToArchive = targetGroup ? targetGroup.chats.map((c) => c.chatId) : [team_id];
        await Promise.all(
          idsToArchive.map((id) => ipcBridge.sidebar.archive.invoke({ item_type: 'team', item_id: id }))
        );
        await refreshTeams();
        Message.success(t('team.sider.archiveSuccess'));
        if (
          idsToArchive.some((id) => window.location.hash.includes(`/team/${id}`) || pathname.startsWith(`/team/${id}`))
        ) {
          window.location.hash = '#/';
        }
      } catch (err) {
        console.error('Failed to archive team:', err);
        Message.error(t('team.sider.archiveFailed'));
      }
    },
    [groupByPrimaryId, pathname, refreshTeams, t]
  );

  const handleDeleteTeam = useCallback(
    (team: TTeam) => {
      const targetGroup = groupByPrimaryId.get(team.id);
      const groupChatIds = targetGroup ? targetGroup.chats.map((c) => c.chatId) : [team.id];
      const descendantSet = new Set<string>();
      for (const chatId of groupChatIds) {
        for (const descId of getDescendantTeamIds(teams, chatId)) {
          if (!groupChatIds.includes(descId)) descendantSet.add(descId);
        }
      }
      const descendants = Array.from(descendantSet);
      const hasSubTeams = descendants.length > 0;

      Modal.confirm({
        title: hasSubTeams
          ? t('team.sider.deleteCascadeConfirm', { defaultValue: 'Delete Department and All Sub-Teams?' })
          : t('team.sider.deleteConfirm'),
        content: hasSubTeams
          ? t('team.sider.deleteCascadeContent', {
              defaultValue: `This department contains ${descendants.length} sub-team(s). Deleting it will cascade and delete all nested sub-teams.`,
            })
          : t('team.sider.deleteConfirmContent'),
        okText: t('team.sider.deleteOk'),
        cancelText: t('team.sider.deleteCancel'),
        okButtonProps: { status: 'danger' },
        onOk: async () => {
          try {
            if (hasSubTeams && targetGroup && targetGroup.chats.length > 1) {
              for (const descId of descendants) {
                await removeTeamCascade(descId);
              }
              await deleteWorkplaceTeamGroup({
                groupId: targetGroup.groupId,
                chatIds: groupChatIds,
              });
              await refreshTeams();
            } else if (targetGroup && targetGroup.chats.length > 1) {
              await deleteWorkplaceTeamGroup({
                groupId: targetGroup.groupId,
                chatIds: groupChatIds,
              });
              await refreshTeams();
            } else if (hasSubTeams) {
              await removeTeamCascade(team.id);
            } else {
              await removeTeam(team.id);
            }
            Message.success(t('team.sider.deleteSuccess'));
            const removedIds = [...groupChatIds, ...descendants];
            if (
              removedIds.some(
                (id) => window.location.hash.includes(`/team/${id}`) || pathname.startsWith(`/team/${id}`)
              )
            ) {
              window.location.hash = '#/';
            }
          } catch (err) {
            console.error('Failed to delete team:', err);
            Message.error(t('team.sider.deleteFailed'));
          }
        },
        style: { borderRadius: '12px' },
        alignCenter: true,
        getPopupContainer: () => document.body,
      });
    },
    [groupByPrimaryId, pathname, refreshTeams, removeTeam, removeTeamCascade, t, teams]
  );

  const getMenuItems = useCallback(
    (team: TTeam): SiderMenuItem[] => {
      const isPinned = pinnedIds.includes(team.id);
      return [
        {
          key: 'newChat',
          icon: <MessageOne theme='outline' size='14' />,
          label: t('team.chats.newChat', { defaultValue: 'New Chat' }),
        },
        {
          key: 'addSubTeam',
          icon: <Plus theme='outline' size='14' />,
          label: t('team.sider.addSubTeam', { defaultValue: 'Add Sub-Team' }),
        },
        {
          key: 'edit',
          icon: <Edit theme='outline' size='14' />,
          label: t('team.sider.editTeam', { defaultValue: 'Edit Team' }),
        },
        {
          key: 'pin',
          icon: <Pushpin theme='outline' size='14' />,
          label: isPinned ? t('team.sider.unpin') : t('team.sider.pin'),
        },
        {
          key: 'rename',
          icon: <EditOne theme='outline' size='14' />,
          label: t('team.sider.rename'),
        },
        {
          key: 'moveToOrg',
          icon: <NetworkTree theme='outline' size='14' />,
          label: t('team.sider.moveToOrg', { defaultValue: 'Move to Organization' }),
        },
        {
          key: 'archive',
          icon: <FolderClose theme='outline' size='14' />,
          label: t('team.sider.archive'),
        },
        {
          key: 'delete',
          icon: <Delete theme='outline' size='14' />,
          label: t('team.sider.delete'),
        },
      ];
    },
    [pinnedIds, t]
  );

  const handleMenuAction = useCallback(
    (key: string, team: TTeam) => {
      if (key === 'newChat') {
        void handleNewChat(team);
      } else if (key === 'addSubTeam') {
        handleAddSubTeam(team.id);
      } else if (key === 'edit') {
        setEditTeamTarget(team);
      } else if (key === 'pin') {
        togglePin(team.id);
      } else if (key === 'rename') {
        setRenameId(team.id);
        setRenameName(team.name);
        setRenameVisible(true);
      } else if (key === 'moveToOrg') {
        const descendantIds = new Set(getDescendantTeamIds(teams, team.id));
        const subTeams = teams.filter((item) => descendantIds.has(item.id));
        setMoveToOrgTarget({ kind: 'team', team, subTeams });
      } else if (key === 'archive') {
        void handleArchiveTeam(team.id);
      } else if (key === 'delete') {
        handleDeleteTeam(team);
      }
    },
    [handleArchiveTeam, handleDeleteTeam, handleAddSubTeam, handleNewChat, togglePin, teams]
  );

  const teamTree = useMemo(() => {
    const primaryTeams = projectedGroups.map((group) => {
      const parentId = group.primaryTeam.parentId;
      if (!parentId) return group.primaryTeam;
      const parentGroup = groupByPrimaryId.get(parentId);
      if (!parentGroup || parentGroup.groupId === group.groupId) return group.primaryTeam;
      return { ...group.primaryTeam, parentId: parentGroup.primaryTeam.id };
    });
    return buildTeamTree(primaryTeams);
  }, [projectedGroups, groupByPrimaryId]);

  const renderTreeNodes = (nodes: TeamTreeNode[]): React.ReactNode => {
    return nodes.map((node) => {
      const group = groupByPrimaryId.get(node.team.id);
      const groupKey = group?.groupId ?? node.team.id;
      const isCollapsed = Boolean(collapsedMap[groupKey] || collapsedMap[node.team.id]);
      const hasMultiChats = (group?.chats.length ?? 0) > 1;
      const hasChildren = node.children.length > 0 || hasMultiChats;
      const aggregatedRunning = group ? group.chats.some((c) => isTeamRunning(c.chatId)) : isTeamRunning(node.team.id);
      const aggregatedBadge = group
        ? group.chats.reduce((sum, c) => sum + (teamBadgeCounts.get(c.chatId) ?? 0), 0)
        : (teamBadgeCounts.get(node.team.id) ?? 0);
      const groupSelected = group
        ? group.chats.some((c) => pathname.startsWith(`/team/${c.chatId}`))
        : pathname.startsWith(`/team/${node.team.id}`);

      return (
        <React.Fragment key={groupKey}>
          <TeamSiderRow
            team={node.team}
            displayName={group?.name ?? node.team.name}
            level={node.level}
            hasChildren={hasChildren}
            isCollapsed={isCollapsed}
            onToggleCollapse={handleToggleCollapse}
            onAddSubTeam={handleAddSubTeam}
            onNewChat={handleNewChat}
            isPinned={pinnedIds.includes(node.team.id)}
            selected={groupSelected}
            isRunning={aggregatedRunning}
            menuItems={getMenuItems(node.team)}
            teamBadge={aggregatedBadge}
            onMenuAction={handleMenuAction}
            onTeamClick={handleTeamClick}
            onTeamHover={handleTeamHover}
            onTeamHoverLeave={handleTeamHoverLeave}
          />
          {!isCollapsed && hasMultiChats && group && (
            <div className='flex flex-col gap-1px py-2px' data-testid={`workplace-team-chats-${group.groupId}`}>
              {group.chats.map((chat) => (
                <WorkplaceTeamChatRow
                  key={chat.chatId}
                  chat={chat}
                  groupId={group.groupId}
                  active={pathname.startsWith(`/team/${chat.chatId}`)}
                  isRunning={isTeamRunning(chat.chatId)}
                  unreadCount={teamBadgeCounts.get(chat.chatId) ?? 0}
                  canDelete={group.chats.length > 1}
                  indentLevel={node.level + 1}
                  onSelect={handleChatSelect}
                  onRename={handleRenameChat}
                  onDelete={handleDeleteChat}
                />
              ))}
            </div>
          )}
          {!isCollapsed && node.children.length > 0 && renderTreeNodes(node.children)}
        </React.Fragment>
      );
    });
  };

  return (
    <>
      {collapsed ? (
        projectedGroups.length > 0 && (
          <div className='shrink-0 flex flex-col gap-2px'>
            {projectedGroups.map((group) => {
              const team = group.primaryTeam;
              const isActive = group.chats.some((c) => pathname.startsWith(`/team/${c.chatId}`));
              const isRunning = group.chats.some((c) => isTeamRunning(c.chatId));
              const totalBadge = group.chats.reduce((sum, c) => sum + (teamBadgeCounts.get(c.chatId) ?? 0), 0);
              const items = getMenuItems(team);
              return (
                <Dropdown
                  key={group.groupId}
                  trigger='contextMenu'
                  position='bl'
                  droplist={
                    <Menu onClickMenuItem={(key) => handleMenuAction(key, team)}>
                      {items.map((item) => (
                        <Menu.Item key={item.key}>
                          <div className='flex items-center gap-8px'>
                            {item.icon}
                            <span>{item.label}</span>
                          </div>
                        </Menu.Item>
                      ))}
                    </Menu>
                  }
                  getPopupContainer={() => document.body}
                >
                  <Tooltip {...siderTooltipProps} content={group.name} position='right'>
                    <div
                      data-testid={`collapsed-team-item-${team.id}`}
                      className={classNames(
                        'relative w-full h-40px flex items-center justify-center cursor-pointer transition-colors rd-8px',
                        isActive
                          ? 'bg-accent-soft shadow-[inset_3px_0_0_0_var(--primary)]'
                          : 'hover:bg-fill-2 active:bg-fill-3'
                      )}
                      onClick={() => handleTeamClick(team.id)}
                      onMouseEnter={() => handleTeamHover(team.id)}
                      onMouseLeave={() => handleTeamHoverLeave(team.id)}
                    >
                      {isRunning ? (
                        <span
                          data-testid={`collapsed-team-spinner-${team.id}`}
                          className='flex items-center justify-center'
                        >
                          <Spin size={16} />
                        </span>
                      ) : (
                        <Peoples
                          data-testid={`collapsed-team-icon-${team.id}`}
                          data-icon-fill={iconColors.primary}
                          theme='outline'
                          size='16'
                          fill={iconColors.primary}
                          style={{ lineHeight: 0 }}
                        />
                      )}
                      {totalBadge > 0 && (
                        <span
                          className='absolute top-4px end-4px w-18px h-18px rounded-full text-xs font-bold flex items-center justify-center leading-none bg-danger-6 text-white'
                          style={{ lineHeight: 1 }}
                        >
                          {totalBadge > 99 ? '99+' : totalBadge}
                        </span>
                      )}
                    </div>
                  </Tooltip>
                </Dropdown>
              );
            })}
          </div>
        )
      ) : (
        <div className='shrink-0 flex flex-col gap-2px'>
          <div
            className='group/label sider-section-label flex items-center px-12px h-28px select-none sticky top-0 z-10 mt-8px cursor-pointer'
            data-testid='team-section-toggle'
            onClick={() => setExpanded((v) => !v)}
          >
            <span className='text-base text-t-tertiary sider-section-title group-hover/label:text-t-primary transition-colors font-[500] leading-none'>
              {t('team.sider.title')}
            </span>
            <span className='ms-2px flex items-center justify-center opacity-0 group-hover/label:opacity-100 transition-opacity text-t-tertiary shrink-0'>
              <Right
                theme='outline'
                size={12}
                className={classNames('transition-transform duration-150', { 'rotate-90': expanded })}
              />
            </span>
            {/* [E2E SYNC] data-testid="team-create-btn" 是 E2E 测试的入口 selector，不得删除或重命名。
                如需修改，必须同步更新 tests/e2e/cases/teams/team-create.e2e.ts。 */}
            <Tooltip content={t('team.sider.createTeam')} position='top'>
              <div
                data-testid='team-create-btn'
                className='ms-auto -me-4px size-20px rd-4px flex items-center justify-center hover:bg-fill-4 transition-all shrink-0 cursor-pointer text-t-secondary hover:text-t-primary'
                onClick={(e) => {
                  e.stopPropagation();
                  setCreateTeamVisible(true);
                }}
              >
                <Plus
                  theme='outline'
                  size='14'
                  fill='currentColor'
                  className='block leading-none'
                  style={{ lineHeight: 0 }}
                />
              </div>
            </Tooltip>
          </div>
          {expanded &&
            (teamsLoading ? (
              <SkeletonRows rows={3} />
            ) : teamTree.length > 0 ? (
              renderTreeNodes(teamTree)
            ) : (
              <div className='px-12px py-16px flex flex-col items-start gap-8px' data-testid='team-section-empty'>
                <span className='text-sm font-medium text-t-primary'>{t('team.sider.emptyTitle')}</span>
                <span className='text-xs text-t-tertiary'>{t('team.sider.emptyDescription')}</span>
                <Button size='mini' type='primary' onClick={() => setCreateTeamVisible(true)}>
                  {t('team.sider.createTeam')}
                </Button>
              </div>
            ))}
        </div>
      )}
      <TeamCreateModal
        visible={createTeamVisible || Boolean(editTeamTarget)}
        team={editTeamTarget}
        defaultParentId={createSubTeamParentId}
        onClose={() => {
          setCreateTeamVisible(false);
          setCreateSubTeamParentId(null);
          setEditTeamTarget(null);
        }}
        onCreated={(team) => {
          void refreshTeams();
          Promise.resolve(navigate(`/team/${team.id}`)).catch(console.error);
        }}
        onUpdated={(updated) => {
          void refreshTeams();
          void globalMutate(`team/${updated.id}`);
        }}
      />
      <Modal
        title={t('team.sider.renameTitle')}
        visible={renameVisible}
        onOk={() => void handleRenameConfirm()}
        onCancel={() => {
          setRenameVisible(false);
          setRenameId(null);
          setRenameName('');
        }}
        okText={t('team.sider.renameOk')}
        cancelText={t('team.sider.renameCancel')}
        confirmLoading={renameLoading}
        okButtonProps={{ disabled: !renameName.trim() }}
        style={{ borderRadius: '12px' }}
        alignCenter
        getPopupContainer={() => document.body}
      >
        <Input
          autoFocus
          value={renameName}
          onChange={setRenameName}
          onPressEnter={() => void handleRenameConfirm()}
          placeholder={t('team.sider.renamePlaceholder')}
          allowClear
        />
      </Modal>
      {moveToOrgTarget && (
        <Suspense fallback={null}>
          <MoveToOrgModal
            visible={true}
            target={moveToOrgTarget}
            onClose={() => setMoveToOrgTarget(null)}
            onSuccess={() => {
              void refreshTeams();
            }}
          />
        </Suspense>
      )}
    </>
  );
};

export default TeamSiderSection;
