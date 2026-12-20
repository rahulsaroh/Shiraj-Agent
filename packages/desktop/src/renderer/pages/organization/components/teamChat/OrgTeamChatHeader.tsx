/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useEffect, useState } from 'react';
import { Button, Tag, Tooltip, Popover } from '@arco-design/web-react';
import {
  Workbench,
  FolderClose,
  AllApplication,
  Square,
  Plus,
  Robot,
  Peoples,
  NetworkTree,
  Edit,
  Down,
  Left,
  Right,
  SettingConfig,
} from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { dispatchWorkspaceToggleEvent } from '@/renderer/utils/workspace/workspaceEvents';
import type { OrgTeamNode, OrgAgentMember } from '@/types/organization';
import type { OrgTeamChatViewMode } from './types';
import styles from './TeamChat.module.css';

export function isRoleDuplicate(displayName: string, roleLabel: string): boolean {
  if (!roleLabel || roleLabel === 'SPEC') return true;
  const normName = displayName
    .trim()
    .toLowerCase()
    .replace(/[\s\-_/()]+/g, ' ');
  const normRole = roleLabel
    .trim()
    .toLowerCase()
    .replace(/[\s\-_/()]+/g, ' ');
  if (!normName || !normRole) return false;
  if (normName === normRole) return true;
  if (normRole.includes(normName) || normName.includes(normRole)) return true;
  return false;
}

export interface OrgTeamChatHeaderProps {
  team: OrgTeamNode;
  departmentName?: string;
  members: OrgAgentMember[];
  activeMemberId: string;
  viewMode: OrgTeamChatViewMode;
  onChangeViewMode: (mode: OrgTeamChatViewMode) => void;
  onSelectMember: (memberId: string) => void;
  onOpenFolder?: () => void;
  workspacePath?: string;
  onNewConversation?: () => void;
  onOpenCanvas?: () => void;
  isCanvasOpen?: boolean;
  onEditMember?: (member: OrgAgentMember) => void;
  onOpenConfigModal?: () => void;
}

export const OrgTeamChatHeader: React.FC<OrgTeamChatHeaderProps> = ({
  team,
  departmentName,
  members,
  activeMemberId,
  viewMode,
  onChangeViewMode,
  onSelectMember,
  onOpenFolder,
  workspacePath,
  onNewConversation,
  onOpenCanvas,
  isCanvasOpen,
  onEditMember,
  onOpenConfigModal,
}) => {
  const { t } = useTranslation();
  const tabsContainerRef = useRef<HTMLDivElement>(null);
  const activeTabRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeTabRef.current) {
      activeTabRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
  }, [activeMemberId]);

  const handleScroll = (direction: 'left' | 'right') => {
    if (!tabsContainerRef.current) return;
    const scrollAmount = 200;
    tabsContainerRef.current.scrollBy({
      left: direction === 'left' ? -scrollAmount : scrollAmount,
      behavior: 'smooth',
    });
  };

  const [rosterOpen, setRosterOpen] = useState(false);
  const renderMember = (member: OrgAgentMember, roster = false) => {
    const isActive = member.id === activeMemberId;
    const isLeader = member.id === team.teamLeadAgent.id;
    const isHr = member.id === team.hrCoordinatorAgent?.id;
    const roleLabel = isLeader ? 'LEAD' : isHr ? 'HR' : member.title || member.role || 'SPEC';
    const displayName = /^aion\s*cli$/i.test(member.name) ? 'Shiraj CLI' : member.name;
    return (
      <div
        key={member.id}
        ref={!roster && isActive ? activeTabRef : undefined}
        className={classNames(styles.member, roster && styles.rosterMember, isActive && styles.selected)}
      >
        <Button
          type='text'
          className={styles.memberSelect}
          aria-pressed={isActive}
          onClick={() => {
            onSelectMember(member.id);
            setRosterOpen(false);
          }}
        >
          <span className={styles.avatar} aria-hidden='true'>
            {isLeader ? <Workbench size={15} /> : isHr ? <Peoples size={15} /> : <Robot size={15} />}
          </span>
          <span className={styles.memberText}>
            <span className={styles.memberName} title={displayName}>
              {displayName}
            </span>
            {(isLeader || isHr || !isRoleDuplicate(displayName, roleLabel)) && (
              <span className={styles.memberRole} title={roleLabel}>
                {roleLabel}
              </span>
            )}
          </span>
        </Button>
        {onEditMember && (
          <Tooltip content={t('team.organization.editTeammate', { defaultValue: 'Edit teammate' })}>
            <Button
              type='text'
              size='mini'
              className={styles.edit}
              icon={<Edit size={13} />}
              aria-label={t('team.organization.editTeammate', { defaultValue: 'Edit teammate' })}
              onClick={() => {
                setRosterOpen(false);
                onEditMember(member);
              }}
            />
          </Tooltip>
        )}
      </div>
    );
  };

  return (
    <header className={styles.header}>
      <div className={styles.toolbar}>
        <div className={styles.teamInfo}>
          <span className={styles.teamIcon}>
            <Workbench size={20} />
          </span>
          <div className={styles.teamText}>
            <div className={styles.teamTitle}>
              <span title={team.name}>{team.name}</span>
              {departmentName && <Tag size='small'>{departmentName}</Tag>}
            </div>
            {workspacePath ? (
              <Button type='text' size='mini' className={styles.workspace} onClick={onOpenFolder} title={workspacePath}>
                <FolderClose size={12} />
                <span>{workspacePath}</span>
              </Button>
            ) : (
              <span className={styles.memberRole}>
                {t('team.organization.teamMembers', { defaultValue: '{{count}} members', count: members.length })}
              </span>
            )}
          </div>
        </div>
        <div className={styles.actions}>
          {onOpenConfigModal && (
            <Tooltip
              content={t('team.configModal.openButtonTooltip', {
                defaultValue: 'Configure models & permissions for all teammates',
              })}
            >
              <Button
                size='small'
                icon={<SettingConfig size={14} />}
                onClick={onOpenConfigModal}
                aria-label={t('team.configModal.openButtonTooltip', {
                  defaultValue: 'Configure models & permissions for all teammates',
                })}
                data-testid='org-team-header-config-modal-btn'
              />
            </Tooltip>
          )}
          {onOpenCanvas && (
            <Tooltip content={t('team.organization.canvas', { defaultValue: 'View on Canvas' })}>
              <Button
                size='small'
                type={isCanvasOpen ? 'primary' : 'default'}
                aria-pressed={Boolean(isCanvasOpen)}
                icon={<NetworkTree size={14} />}
                onClick={onOpenCanvas}
                aria-label={t('team.organization.canvas', { defaultValue: 'View on Canvas' })}
              />
            </Tooltip>
          )}
          {onNewConversation && (
            <Button
              size='small'
              icon={<Plus size={14} />}
              onClick={onNewConversation}
              aria-label={t('team.organization.newChat', { defaultValue: 'New Chat' })}
            />
          )}
          <Button
            size='small'
            icon={<FolderClose size={14} />}
            onClick={() => dispatchWorkspaceToggleEvent()}
            aria-label={t('conversation.antigravityWorkspace.toggleCard', { defaultValue: 'Toggle Files Sidebar' })}
          />
          {members.length > 1 && (
            <div className={styles.viewToggle}>
              <Button
                type='text'
                size='small'
                aria-pressed={viewMode === 'parallel'}
                onClick={() => onChangeViewMode('parallel')}
              >
                <AllApplication size={14} />
                {t('team.view.parallel', { defaultValue: 'Parallel' })}
              </Button>
              <Button
                type='text'
                size='small'
                aria-pressed={viewMode === 'single'}
                onClick={() => onChangeViewMode('single')}
              >
                <Square size={14} />
                {t('team.view.single', { defaultValue: 'Single' })}
              </Button>
            </div>
          )}
        </div>
      </div>
      <nav
        className={styles.navigation}
        aria-label={t('team.organization.teamRoster', { defaultValue: 'Team Roster' })}
      >
        <Popover
          className={styles.rosterPopup}
          trigger='click'
          position='bottom'
          popupVisible={rosterOpen}
          onVisibleChange={setRosterOpen}
          content={
            <div className={styles.roster}>
              <div className={styles.rosterTitle}>
                {t('team.organization.teamRoster', { defaultValue: 'Team Roster' })}
                <span>{members.length}</span>
              </div>
              <div className={styles.rosterList}>{members.map((member) => renderMember(member, true))}</div>
            </div>
          }
        >
          <Button size='small' className={styles.rosterTrigger} aria-expanded={rosterOpen}>
            <Peoples size={15} />
            {t('team.organization.allTeammates', { defaultValue: 'All Teammates' })}
            <span>{members.length}</span>
            <Down size={12} />
          </Button>
        </Popover>
        <Button
          type='text'
          size='mini'
          icon={<Left size={14} />}
          onClick={() => handleScroll('left')}
          aria-label={t('team.scrollTabs.left', { defaultValue: 'Scroll left' })}
        />
        <div ref={tabsContainerRef} className={styles.tabs}>
          {members.map((member) => renderMember(member))}
        </div>
        <Button
          type='text'
          size='mini'
          icon={<Right size={14} />}
          onClick={() => handleScroll('right')}
          aria-label={t('team.scrollTabs.right', { defaultValue: 'Scroll right' })}
        />
      </nav>
    </header>
  );
};

export default OrgTeamChatHeader;
