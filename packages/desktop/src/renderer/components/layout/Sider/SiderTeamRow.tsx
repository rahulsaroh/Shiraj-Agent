/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Dropdown, Menu, Tooltip } from '@arco-design/web-react';
import { Down, MoreOne, Plus, Right, User } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';
import type { OrgTeamNode, OrgNodeStatus } from '@/types/organization';
import { ORG_THEME_PALETTE } from '@/renderer/pages/organization/utils/orgTheme';
import styles from './Sider.module.css';

type SiderTeamRowProps = {
  team: OrgTeamNode;
  status: OrgNodeStatus;
  isSelected: boolean;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  loading?: boolean;
  onSelect: () => void;
  onEdit: (e?: React.MouseEvent | Event) => void;
  onNewChat?: (e?: React.MouseEvent | Event) => void;
  onAddSubTeam?: (e?: React.MouseEvent | Event) => void;
  canAddSubTeam?: boolean;
  siderTooltipProps: SiderTooltipProps;
};

export const SiderTeamRow: React.FC<SiderTeamRowProps> = ({
  team,
  status,
  isSelected,
  isExpanded,
  onToggleExpand,
  loading = false,
  onSelect,
  onEdit,
  onNewChat,
  onAddSubTeam,
  canAddSubTeam = true,
  siderTooltipProps,
}) => {
  const { t } = useTranslation();
  const theme = ORG_THEME_PALETTE[status];

  const menu = (
    <Menu>
      {onNewChat && (
        <Menu.Item key='new-chat' onClick={() => onNewChat()}>
          {t('team.organization.newChat', { defaultValue: 'New Chat' })}
        </Menu.Item>
      )}
      {onAddSubTeam && (
        <Menu.Item key='add-sub-team' disabled={!canAddSubTeam} onClick={() => onAddSubTeam()}>
          {t('team.organization.addSubTeam', { defaultValue: '+ Sub-team' })}
        </Menu.Item>
      )}
      <Menu.Item key='edit' onClick={() => onEdit()}>
        {t('team.organization.editTeam', { defaultValue: 'Edit Team' })}
      </Menu.Item>
      {onToggleExpand && (
        <Menu.Item key='toggle-roster' onClick={onToggleExpand}>
          {isExpanded
            ? t('team.organization.collapse', { defaultValue: 'Collapse' })
            : t('team.organization.expand', { defaultValue: 'Expand' })}
        </Menu.Item>
      )}
    </Menu>
  );

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        if (!loading) onSelect();
      }}
      className={classNames(
        'group flex items-center justify-between px-8px h-30px rounded-6px cursor-pointer transition-all text-12px select-none',
        isSelected
          ? `${styles.rowHighlightActive} font-medium`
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
            className='size-14px flex items-center justify-center text-t-tertiary hover:text-t-primary rounded hover:bg-fill-3 shrink-0 cursor-pointer transition-colors'
            aria-expanded={Boolean(isExpanded)}
            aria-label={`${
              isExpanded
                ? t('team.organization.collapse', { defaultValue: 'Collapse' })
                : t('team.organization.expand', { defaultValue: 'Expand' })
            }: ${team.name}`}
            title={
              isExpanded
                ? t('team.organization.collapse', { defaultValue: 'Collapse' })
                : t('team.organization.expand', { defaultValue: 'Expand' })
            }
          >
            {isExpanded ? <Down size={11} theme='outline' /> : <Right size={11} theme='outline' />}
          </span>
        )}
        <User
          size={13}
          theme='outline'
          className={classNames('shrink-0', isSelected ? 'text-primary' : 'text-t-tertiary group-hover:text-primary')}
        />
        <span className='truncate text-12px' title={team.name}>
          {team.name}
        </span>
      </div>
      <div className='flex items-center gap-2px shrink-0' onClick={(e) => e.stopPropagation()}>
        {status !== 'idle' && status !== 'dormant' && (
          <span
            className='size-5px rounded-full shrink-0 mr-2px'
            style={{ backgroundColor: theme.borderColor }}
            title={theme.label}
          />
        )}
        {onNewChat && (
          <Tooltip
            {...siderTooltipProps}
            content={t('team.organization.newChat', { defaultValue: 'New Chat' })}
            position='top'
          >
            <Button
              loading={loading}
              type='text'
              size='mini'
              className='!size-18px !p-0 rounded flex items-center justify-center text-t-tertiary hover:text-primary hover:bg-fill-3 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity border-none'
              onClick={(e) => onNewChat(e)}
              aria-label={t('team.organization.newChat', { defaultValue: 'New Chat' })}
            >
              <Plus size={12} theme='outline' />
            </Button>
          </Tooltip>
        )}
        <Dropdown trigger='click' position='br' droplist={menu}>
          <Button
            type='text'
            size='mini'
            className={classNames(
              '!size-18px !p-0 rounded flex items-center justify-center hover:bg-fill-3 transition-opacity border-none',
              isSelected
                ? 'text-t-primary opacity-90'
                : 'text-t-tertiary hover:text-t-primary opacity-55 group-hover:opacity-100'
            )}
            aria-label={`${t('team.organization.moreActions', { defaultValue: 'More actions' })}: ${team.name}`}
          >
            <MoreOne size={13} theme='outline' />
          </Button>
        </Dropdown>
      </div>
    </div>
  );
};

export default React.memo(SiderTeamRow);
