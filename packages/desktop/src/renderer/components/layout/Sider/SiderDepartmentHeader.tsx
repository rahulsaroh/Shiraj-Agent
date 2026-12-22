/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Dropdown, Menu, Tooltip } from '@arco-design/web-react';
import {
  Announcement,
  Attention,
  Balance,
  BankCard,
  Briefcase,
  Code,
  Down,
  Earth,
  Experiment,
  Folder,
  Hotel,
  MessageOne,
  MoreOne,
  Movie,
  Peoples,
  Right,
} from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';
import type { OrgDepartmentNode, OrgNodeStatus } from '@/types/organization';
import { ORG_THEME_PALETTE } from '@/renderer/pages/organization/utils/orgTheme';
import githubLogo from '@renderer/assets/icons/github-icon.svg';
import youtubeLogo from '@renderer/assets/icons/youtube-icon.svg';
import styles from './Sider.module.css';

const departmentIconRules = [
  { kind: 'youtube', pattern: /\byou[\s-]*tube\b/i, logo: youtubeLogo },
  { kind: 'github', pattern: /\bgithub\b/i, logo: githubLogo },
  { kind: 'legal', pattern: /\b(legal|law|compliance)\b/i, Icon: Balance },
  { kind: 'finance', pattern: /\b(finance|accounting|payroll|billing|treasury)\b/i, Icon: BankCard },
  { kind: 'social', pattern: /\b(social media|community|public relations)\b/i, Icon: Peoples },
  { kind: 'marketing', pattern: /\b(marketing|advertising|campaigns?|brand)\b/i, Icon: Announcement },
  { kind: 'web', pattern: /\b(website|web site|web design|web portal)\b/i, Icon: Earth },
  {
    kind: 'code',
    pattern: /\b(app dev(?:elopment)?|software|engineering|coding|code|programming|developer)\b/i,
    Icon: Code,
  },
  { kind: 'research', pattern: /\b(research|science|labs?|analytics)\b/i, Icon: Experiment },
  { kind: 'media', pattern: /\b(video|podcast|media|production)\b/i, Icon: Movie },
  { kind: 'business', pattern: /\b(freelanc(?:e|ing)|clients?|sales|consulting)\b/i, Icon: Briefcase },
  { kind: 'people', pattern: /\b(hr|human resources|recruitment|people operations)\b/i, Icon: Peoples },
] as const;

function DepartmentIcon({ department }: { department: OrgDepartmentNode }) {
  if (department.icon && /\p{Extended_Pictographic}/u.test(department.icon)) {
    return (
      <span className={styles.departmentIcon} aria-hidden='true'>
        {department.icon}
      </span>
    );
  }

  const folderName = department.workspacePath
    ?.split(/[\\/]+/)
    .filter(Boolean)
    .at(-1);
  const match = [department.name, department.description, folderName]
    .filter(Boolean)
    .map((value) => departmentIconRules.find(({ pattern }) => pattern.test(value?.replace(/[_-]+/g, ' ') ?? '')))
    .find(Boolean);
  const Icon = match && 'Icon' in match ? match.Icon : Hotel;

  return (
    <span className={styles.departmentIcon} data-department-icon={match?.kind ?? 'department'} aria-hidden='true'>
      {match && 'logo' in match ? (
        <img src={match.logo} alt='' />
      ) : (
        <Icon size={12} theme='two-tone' fill={['currentColor', 'var(--department-icon-detail)']} />
      )}
    </span>
  );
}

export type DepartmentRowAction = 'edit' | 'set-folder' | 'add-project' | 'add-team' | 'add-repo-team' | 'merge';

type SiderDepartmentHeaderProps = {
  department: OrgDepartmentNode;
  status: OrgNodeStatus;
  isSelected: boolean;
  isDuplicate?: boolean;
  isExpanded: boolean;
  teamsCount: number;
  projectsCount: number;
  subTab: 'chats' | 'teams' | 'projects';
  onOpenChat: () => void;
  onOpenOverview?: () => void;
  onNewChat?: () => void;
  onToggleExpand: () => void;
  onToggleSubTab?: (tab: 'chats' | 'teams' | 'projects') => void;
  onAction: (action: DepartmentRowAction) => void;
  siderTooltipProps: SiderTooltipProps;
};

export const SiderDepartmentHeader: React.FC<SiderDepartmentHeaderProps> = ({
  department,
  status,
  isSelected,
  isDuplicate = false,
  isExpanded,
  teamsCount: _teamsCount,
  projectsCount: _projectsCount,
  subTab,
  onOpenChat,
  onOpenOverview,
  onNewChat,
  onToggleExpand,
  onToggleSubTab,
  onAction,
  siderTooltipProps,
}) => {
  const { t } = useTranslation();
  const theme = ORG_THEME_PALETTE[status];

  const moreLabel = t('team.organization.moreActions', { defaultValue: 'More actions' });
  const talkToHeadLabel = t('team.organization.talkToDepartmentHead', { defaultValue: 'Talk to Department Head' });
  const newHeadChatLabel = t('team.organization.newDepartmentHeadChat', {
    defaultValue: 'New Chat with Department Head',
  });

  const menu = (
    <Menu className='!max-h-none'>
      <Menu.Item key='chat' onClick={() => onOpenChat()}>
        {talkToHeadLabel}
      </Menu.Item>
      {onNewChat && (
        <Menu.Item key='new-chat' onClick={() => onNewChat()}>
          {newHeadChatLabel}
        </Menu.Item>
      )}
      {isDuplicate && (
        <Menu.Item key='merge' onClick={() => onAction('merge')}>
          {t('team.organization.mergeAction')}
        </Menu.Item>
      )}
      <Menu.Item key='edit' onClick={() => onAction('edit')}>
        {t('team.organization.editDepartment', { defaultValue: 'Edit Department' })}
      </Menu.Item>
      <Menu.Item key='set-folder' onClick={() => onAction('set-folder')}>
        {t('team.organization.setFolder', { defaultValue: 'Set Folder' })}
      </Menu.Item>
      <Menu.Item key='add-project' onClick={() => onAction('add-project')}>
        {t('team.organization.addProject', { defaultValue: 'Add Project' })}
      </Menu.Item>
      <Menu.Item key='add-team' onClick={() => onAction('add-team')}>
        {t('team.organization.addTeammate')}
      </Menu.Item>
      <Menu.Item key='add-repo-team' onClick={() => onAction('add-repo-team')}>
        {t('team.organization.addRepoTeam', { defaultValue: 'Add GitHub Repo Team' })}
      </Menu.Item>
    </Menu>
  );

  const subTabs: Array<{
    key: 'chats' | 'teams' | 'projects';
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      key: 'chats',
      label: t('team.organization.chatsTab'),
      icon: <MessageOne size={12} theme='outline' />,
    },
    {
      key: 'teams',
      label: t('team.organization.teammates'),
      icon: <Peoples size={12} theme='outline' />,
    },
    {
      key: 'projects',
      label: t('team.organization.projectsTab', { defaultValue: 'Projects' }),
      icon: <Folder size={12} theme='outline' />,
    },
  ];

  return (
    <div
      className={classNames(
        'group flex items-center gap-4px px-8px py-1px transition-colors text-xs select-none',
        styles.departmentHeader,
        isExpanded && 'border-b border-[var(--color-border-2)]/75',
        isSelected
          ? 'bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-t-primary shadow-[inset_2px_0_0_var(--primary)]'
          : 'hover:bg-fill-2/60 text-t-primary'
      )}
    >
      <div className='flex min-w-0 flex-1 items-center gap-6px'>
        <span
          role='button'
          tabIndex={0}
          className='size-16px rounded-4px flex items-center justify-center shrink-0 cursor-pointer text-t-tertiary hover:text-t-primary hover:bg-fill-3 transition-colors'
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
          aria-expanded={isExpanded}
          aria-label={
            isExpanded
              ? t('team.organization.collapse', { defaultValue: 'Collapse' })
              : t('team.organization.expand', { defaultValue: 'Expand' })
          }
        >
          {isExpanded ? <Down size={11} theme='outline' /> : <Right size={11} theme='outline' />}
        </span>
        <span
          className='size-6px rounded-full shrink-0'
          style={{
            backgroundColor: theme.borderColor,
            boxShadow: status === 'working' ? `0 0 6px ${theme.borderColor}` : undefined,
          }}
        />
        <Tooltip {...siderTooltipProps} content={department.name} position='right'>
          <Button
            type='text'
            size='mini'
            className='min-w-0 !h-auto !p-0 !inline-flex items-center gap-5px !text-t-primary'
            onClick={(e) => {
              e.stopPropagation();
              if (onOpenOverview) onOpenOverview();
              else onOpenChat();
            }}
            aria-label={
              onOpenOverview
                ? t('team.organization.home.openDepartmentOverview', {
                    defaultValue: 'Open overview for {{name}}',
                    name: department.name,
                  })
                : t('team.organization.openDepartmentChat', {
                    defaultValue: 'Open chat with {{name}}',
                    name: department.name,
                  })
            }
          >
            <DepartmentIcon department={department} />
            <span className='block truncate text-xs font-semibold'>{department.name}</span>
          </Button>
        </Tooltip>
      </div>
      <div className='ms-auto flex shrink-0 items-center gap-4px'>
        {isDuplicate && (
          <Tooltip
            {...siderTooltipProps}
            content={t('team.organization.possibleDuplicate', { defaultValue: 'Possible duplicate name' })}
            position='top'
          >
            <Button
              type='text'
              size='mini'
              className='shrink-0 !size-20px !p-0 !rounded-full !border-warning/50 !bg-fill-2 !text-warning'
              data-testid='duplicate-badge'
              aria-label={`${t('team.organization.possibleDuplicate')} · ${t('team.organization.mergeAction')}`}
              icon={<Attention aria-hidden='true' />}
              onClick={() => onAction('merge')}
            />
          </Tooltip>
        )}
        {onToggleSubTab && (
          <div className='flex items-center bg-[var(--bg-2)] border border-[var(--color-border-2)] rounded-6px p-1px shrink-0'>
            {subTabs.map((tab) => {
              const isActive = subTab === tab.key;
              return (
                <Tooltip key={tab.key} {...siderTooltipProps} content={tab.label} position='top'>
                  <Button
                    type='text'
                    size='mini'
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSubTab(tab.key);
                    }}
                    className={classNames(
                      '!px-5px !py-0 !h-18px !min-w-20px flex items-center justify-center transition-colors shrink-0 rounded-4px leading-none border-none',
                      isActive
                        ? '!bg-[var(--color-fill-3)] !text-t-primary'
                        : '!bg-transparent !text-t-tertiary hover:!text-t-primary'
                    )}
                    aria-label={tab.label}
                    aria-pressed={isActive}
                  >
                    {tab.icon}
                  </Button>
                </Tooltip>
              );
            })}
          </div>
        )}
        <div className='flex items-center shrink-0' onClick={(e) => e.stopPropagation()}>
          <Dropdown trigger='click' position='br' droplist={menu}>
            <Button
              type='text'
              size='mini'
              className='!p-0 !h-20px !w-18px flex items-center justify-center text-t-tertiary hover:text-t-primary transition-colors shrink-0 border-none opacity-65 group-hover:opacity-100'
              aria-label={moreLabel}
            >
              <MoreOne size={13} theme='outline' />
            </Button>
          </Dropdown>
        </div>
      </div>
    </div>
  );
};

export default React.memo(SiderDepartmentHeader);
