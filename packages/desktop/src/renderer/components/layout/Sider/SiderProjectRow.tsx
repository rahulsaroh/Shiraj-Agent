/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import { FolderClose, Edit, Plus, Right } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';
import type { OrgProject } from '@/types/organization';
import styles from './Sider.module.css';

type SiderProjectRowProps = {
  project: OrgProject;
  isSelected: boolean;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  onOpenChat: () => void;
  onEdit: (e?: React.MouseEvent | Event) => void;
  onNewChat: (e?: React.MouseEvent | Event) => void;
  siderTooltipProps: SiderTooltipProps;
};

const statusColorMap: Record<string, string> = {
  active: 'var(--success)',
  idle: 'var(--warning)',
  dormant: 'var(--text-tertiary)',
};

const statusTooltipMap: Record<string, string> = {
  active: 'Active',
  idle: 'Idle',
  dormant: 'Dormant',
};

export const SiderProjectRow: React.FC<SiderProjectRowProps> = ({
  project,
  isSelected,
  isExpanded = true,
  onToggleExpand,
  onOpenChat,
  onEdit,
  onNewChat,
  siderTooltipProps,
}) => {
  const { t } = useTranslation();
  const statusColor = statusColorMap[project.status] ?? 'var(--text-tertiary)';
  const statusTooltip = statusTooltipMap[project.status] ?? project.status;

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        onOpenChat();
      }}
      className={classNames(
        'group flex items-center justify-between px-8px py-5px rounded-6px cursor-pointer transition-all text-12px text-t-primary select-none',
        isSelected
          ? `${styles.rowHighlightActive}`
          : 'border border-transparent hover:bg-fill-2 text-t-secondary hover:text-t-primary'
      )}
    >
      <div className='flex items-center gap-6px truncate min-w-0'>
        {onToggleExpand && (
          <span
            role='button'
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              onToggleExpand();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onToggleExpand();
              }
            }}
            className='size-14px flex items-center justify-center text-t-tertiary hover:text-t-primary rounded hover:bg-fill-3 shrink-0 cursor-pointer'
            aria-expanded={isExpanded}
            aria-label={`${
              isExpanded
                ? t('team.organization.collapse', { defaultValue: 'Collapse' })
                : t('team.organization.expand', { defaultValue: 'Expand' })
            }: ${project.name}`}
            title={
              isExpanded
                ? t('common.collapse', { defaultValue: 'Collapse project' })
                : t('common.expand', { defaultValue: 'Expand project' })
            }
          >
            <Right
              size={11}
              theme='outline'
              className={classNames('transition-transform duration-150', isExpanded && 'rotate-90')}
            />
          </span>
        )}
        <FolderClose size={13} theme='outline' className='text-amber-500 shrink-0' />
        <div className='flex min-w-0 flex-col'>
          <span
            className='truncate font-medium text-12px'
            title={project.name}
            aria-label={t('team.organization.openProjectChat', {
              defaultValue: 'Open chat with {{name}}',
              name: project.name,
            })}
          >
            {project.name}
          </span>
          <span className='text-9px text-t-tertiary'>
            {t('team.organization.teams')}: {project.teamIds?.length ?? 0}
          </span>
        </div>
      </div>
      <div className='flex items-center gap-3px shrink-0'>
        <Tooltip {...siderTooltipProps} content={statusTooltip} position='top'>
          <span
            className='size-6px rounded-full shrink-0 status-dot'
            style={{ backgroundColor: statusColor }}
            data-tooltip={statusTooltip}
            aria-label={statusTooltip}
          />
        </Tooltip>
        <Tooltip
          {...siderTooltipProps}
          content={t('team.organization.editProject', { defaultValue: 'Edit Project' })}
          position='top'
        >
          <Button
            type='text'
            size='mini'
            className='!size-16px !p-0 rounded flex items-center justify-center text-t-tertiary hover:text-t-primary hover:bg-fill-3 opacity-0 group-hover:opacity-100 transition-opacity border-none'
            onClick={(e) => onEdit(e)}
            aria-label={t('team.organization.editProject', { defaultValue: 'Edit Project' })}
          >
            <Edit size={10} theme='outline' />
          </Button>
        </Tooltip>
        <Tooltip
          {...siderTooltipProps}
          content={t('team.organization.newChat', { defaultValue: 'New chat' })}
          position='top'
        >
          <Button
            type='text'
            size='mini'
            className='!size-18px !p-0 rounded flex items-center justify-center text-t-tertiary hover:text-t-primary hover:bg-fill-3 transition-opacity border-none'
            onClick={(e) => onNewChat(e)}
            aria-label={t('team.organization.newChat', { defaultValue: 'New chat' })}
          >
            <Plus size={11} theme='outline' />
          </Button>
        </Tooltip>
      </div>
    </div>
  );
};

export default React.memo(SiderProjectRow);
