/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Plus, Robot, Down, Right, Edit } from '@icon-park/react';
import { Button, Tooltip } from '@arco-design/web-react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { OrgAgentMember } from '@/types/organization';
import { useOrgStore } from '@renderer/pages/organization/store/useOrgStore';
import { initTelemetryBridge } from '@renderer/pages/organization/store/useOrgTelemetryStore';

interface SiderMemberRowProps {
  member: OrgAgentMember;
  isSelected: boolean;
  hasChats?: boolean;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  onSelectMember?: () => void;
  onEditMember?: () => void;
  onNewChat?: () => void;
}

export const SiderMemberRow: React.FC<SiderMemberRowProps> = ({
  member,
  isSelected,
  hasChats = false,
  isCollapsed = false,
  onToggleCollapse,
  onSelectMember,
  onEditMember,
  onNewChat,
}) => {
  const { t } = useTranslation();
  React.useEffect(() => {
    initTelemetryBridge();
  }, []);
  const { nodeStatuses } = useOrgStore();
  const status =
    nodeStatuses?.[member.id] ||
    (!member.backendSlotId && nodeStatuses?.[member.canonicalAgentId]) ||
    member.status ||
    'idle';
  const statusColor =
    status === 'working'
      ? 'rgb(var(--link-6))'
      : status === 'error'
        ? 'rgb(var(--danger-6))'
        : status === 'queued_next'
          ? 'rgb(var(--warning-6))'
          : status === 'recently_finished'
            ? 'rgb(var(--success-6))'
            : 'var(--color-text-3)';
  const statusLabel = t(`team.organization.activity.${status}`, { defaultValue: status.replaceAll('_', ' ') });
  const displayName = member.name === 'Aion CLI' ? 'Shiraj CLI' : member.name;

  return (
    <div
      title={member.title || member.role}
      onClick={(e) => {
        e.stopPropagation();
        if (onToggleCollapse && hasChats) {
          onToggleCollapse();
        } else if (onSelectMember) {
          onSelectMember();
        }
      }}
      className={classNames(
        'group flex items-center justify-between px-6px py-3px rounded text-12px select-none cursor-pointer hover:bg-fill-2 transition-colors',
        isSelected
          ? 'bg-[rgba(var(--primary-6),0.10)] text-t-primary border border-[rgba(var(--primary-6),0.20)]'
          : 'text-t-secondary'
      )}
    >
      <div className='flex items-center gap-5px truncate min-w-0 mr-4px'>
        {onToggleCollapse && (
          <span
            role='button'
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onToggleCollapse();
              }
            }}
            className={classNames(
              'size-14px flex items-center justify-center rounded hover:bg-fill-3 shrink-0 cursor-pointer',
              hasChats ? 'text-t-tertiary hover:text-t-primary' : 'text-t-tertiary/40 hover:text-t-tertiary'
            )}
            title={
              isCollapsed
                ? t('common.expand', { defaultValue: 'Expand chats' })
                : t('common.collapse', { defaultValue: 'Collapse chats' })
            }
          >
            {isCollapsed ? <Right size={10} /> : <Down size={10} />}
          </span>
        )}
        <Tooltip content={statusLabel}>
          <span
            aria-label={statusLabel}
            data-agent-status={status}
            style={{
              color: statusColor,
              filter: status === 'working' ? `drop-shadow(0 0 5px ${statusColor})` : undefined,
            }}
            className='flex shrink-0'
          >
            <Robot size={14} theme='outline' />
          </span>
        </Tooltip>
        <span className='truncate text-12px font-medium' title={displayName}>
          {displayName}
        </span>
      </div>
      <div className='flex items-center gap-4px shrink-0'>
        {status !== 'idle' && status !== 'dormant' && (
          <span className='text-10px' style={{ color: statusColor }}>
            {statusLabel}
          </span>
        )}
        <span className='text-10px text-t-tertiary truncate max-w-100px'>{member.title || member.role}</span>
        {onEditMember && (
          <Tooltip content={t('team.organization.editTeammate', { defaultValue: 'Edit teammate & knowledge' })}>
            <Button
              type='text'
              size='mini'
              icon={<Edit size={11} theme='outline' />}
              aria-label={t('team.organization.editTeammate', { defaultValue: 'Edit teammate' })}
              className='!size-18px !p-0 rounded flex items-center justify-center text-t-tertiary hover:text-primary hover:bg-fill-3 opacity-0 group-hover:opacity-100 transition-opacity'
              onClick={(event) => {
                event.stopPropagation();
                onEditMember();
              }}
            />
          </Tooltip>
        )}
        {onNewChat && (
          <Tooltip
            content={t('team.organization.newMemberChat', {
              defaultValue: 'New chat with {{name}}',
              name: member.name,
            })}
          >
            <Button
              type='text'
              size='mini'
              icon={<Plus size={12} theme='outline' />}
              aria-label={t('team.organization.newMemberChat', {
                defaultValue: 'New chat with {{name}}',
                name: member.name,
              })}
              className='!size-18px !p-0 rounded flex items-center justify-center text-t-tertiary hover:text-primary hover:bg-fill-3 opacity-80 group-hover:opacity-100 transition-opacity'
              onClick={(event) => {
                event.stopPropagation();
                onNewChat();
              }}
            />
          </Tooltip>
        )}
      </div>
    </div>
  );
};

export default React.memo(SiderMemberRow);
