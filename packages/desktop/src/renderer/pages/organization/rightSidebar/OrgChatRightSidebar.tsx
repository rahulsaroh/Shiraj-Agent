/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Tag, Tooltip } from '@arco-design/web-react';
import { BookOne, Edit, ExpandRight } from '@icon-park/react';
import React from 'react';
import { useResizableSplit } from '@/renderer/hooks/ui/useResizableSplit';
import { useTranslation } from 'react-i18next';
import { OrgWorkspaceTree } from './OrgWorkspaceTree';

export type OrgChatRightSidebarProps = {
  collapsed: boolean;
  onToggle: () => void;
  workspacePath?: string | null;
  agentName: string;
  agentRole?: string;
  departmentName?: string;
  teamName?: string;
  projectName?: string;
  isCeoChat: boolean;
  onOpenWorkspaceFolder: () => void;
  onOpenKnowledge?: () => void;
  onEditTeammate?: () => void;
};

/**
 * Right sidebar for Organization direct/CEO/department chats (`OrgChatView`).
 * Responds to the titlebar right-sidebar toggle so Organization views have a
 * functional workspace & context panel even when no backend Project Explorer is bound.
 */
export const OrgChatRightSidebar: React.FC<OrgChatRightSidebarProps> = ({
  collapsed,
  onToggle,
  workspacePath,
  agentName,
  agentRole,
  departmentName,
  teamName,
  projectName,
  isCeoChat,
  onOpenWorkspaceFolder,
  onOpenKnowledge,
  onEditTeammate,
}) => {
  const { t } = useTranslation();
  const { splitRatio: width, createDragHandle } = useResizableSplit({
    unit: 'px',
    defaultWidth: 300,
    minWidth: 220,
    maxWidth: 600,
    measureStartWidth: true,
    storageKey: 'org:chat-workspace-width',
  });

  if (collapsed) {
    return null;
  }

  return (
    <aside
      data-testid='org-chat-right-sidebar'
      aria-label={t('conversation.workspace.title', { defaultValue: 'Workspace' })}
      className='relative shrink-0 h-full flex flex-col border-s border-[var(--color-border-2)] bg-[var(--color-bg-1)] overflow-hidden'
      style={{ width, maxWidth: '45%' }}
    >
      {createDragHandle({
        className: 'start-0',
        reverse: true,
        label: t('conversation.resizeChatPane', { defaultValue: 'Resize chat pane' }),
      })}
      <div className='h-54px px-14px border-b border-[var(--color-border-2)] bg-[var(--color-bg-2)] flex items-center justify-between shrink-0 select-none'>
        <span className='text-14px font-semibold text-t-primary truncate'>
          {t('conversation.workspace.title', { defaultValue: 'Workspace' })}
        </span>
        <Tooltip content={t('common.collapse', { defaultValue: 'Collapse' })}>
          <Button
            type='text'
            size='small'
            icon={<ExpandRight size={16} theme='outline' />}
            onClick={onToggle}
            aria-label={t('common.collapse', { defaultValue: 'Collapse' })}
          />
        </Tooltip>
      </div>

      <div className='px-12px py-10px border-b border-[var(--color-border-2)] bg-[var(--color-bg-2)]/40 flex flex-col gap-6px shrink-0'>
        <div className='flex items-center justify-between gap-8px min-w-0'>
          <span className='text-13px font-semibold text-t-primary truncate' title={agentName}>
            {agentName}
          </span>
          {agentRole && (
            <Tag size='small' className='shrink-0'>
              {agentRole}
            </Tag>
          )}
        </div>
        {(departmentName || teamName || (projectName && projectName !== agentName)) && (
          <div className='flex flex-wrap gap-4px'>
            {departmentName && <Tag size='small'>{departmentName}</Tag>}
            {teamName && <Tag size='small'>{teamName}</Tag>}
            {projectName && projectName !== agentName && <Tag size='small'>{projectName}</Tag>}
          </div>
        )}
        {!isCeoChat && (onOpenKnowledge || onEditTeammate) && (
          <div className='flex items-center gap-6px pt-2px'>
            {onOpenKnowledge && (
              <Button
                size='mini'
                type='secondary'
                icon={<BookOne size={12} theme='outline' />}
                onClick={onOpenKnowledge}
              >
                {t('team.knowledgeRepos.chipLabel', { defaultValue: 'Knowledge & Documents' })}
              </Button>
            )}
            {onEditTeammate && (
              <Button size='mini' type='secondary' icon={<Edit size={12} theme='outline' />} onClick={onEditTeammate}>
                {t('common.edit', { defaultValue: 'Edit' })}
              </Button>
            )}
          </div>
        )}
      </div>

      <div className='flex-1 min-h-0 overflow-hidden'>
        <OrgWorkspaceTree workspacePath={workspacePath} onOpenWorkspaceFolder={onOpenWorkspaceFolder} />
      </div>
    </aside>
  );
};

export default OrgChatRightSidebar;
