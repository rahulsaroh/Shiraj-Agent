/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { Button } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { OrgAgentMember, OrgConversation } from '@/types/organization';
import { refreshAllOrgTasks, useOrgTasksStore } from '../../store/useOrgTasksStore';

type Props = {
  members: OrgAgentMember[];
  conversationFor: (member: OrgAgentMember) => OrgConversation | undefined;
  working: (member: OrgAgentMember) => boolean;
  onSelect: (id: string) => void;
  projectId?: string;
  teamId?: string;
  departmentId?: string;
};

/** Read-only activity scoped to the visible conversations and their assigned tasks. */
export function OrgMemberBoard({
  members,
  conversationFor,
  working,
  onSelect,
  projectId,
  teamId,
  departmentId,
}: Props) {
  const { t } = useTranslation();
  const { allTasks, loadingAllTasks, allTasksError } = useOrgTasksStore();
  useEffect(() => {
    void refreshAllOrgTasks();
  }, []);
  return (
    <div
      data-testid='org-member-board'
      className='flex-1 min-h-0 min-w-0 overflow-auto grid gap-12px p-12px content-start'
      style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(min(280px,100%),1fr))' }}
    >
      {members.map((member) => {
        const chat = conversationFor(member);
        const recent =
          chat?.messages
            .filter((m) => m.content?.trim())
            .slice(-3)
            .toReversed() ?? [];
        const tasks = allTasks.filter((task) => {
          if (task.conversationId) return task.conversationId === chat?.id;
          if (
            !task.ownerMemberId ||
            (task.ownerMemberId !== member.id && task.ownerMemberId !== member.canonicalAgentId)
          )
            return false;
          if (projectId) return task.projectId === projectId;
          if (teamId) return task.teamId === teamId && !task.projectId;
          return Boolean(departmentId && task.departmentId === departmentId && !task.projectId);
        });
        return (
          <section key={member.id} className='min-w-0 rounded-8px bg-fill-1 p-12px flex flex-col gap-8px'>
            <div className='flex items-center justify-between gap-4px'>
              <Button type='text' size='small' className='min-w-0' onClick={() => onSelect(member.id)}>
                <span className='truncate'>{member.name}</span>
              </Button>
              {working(member) && <span className='text-xs text-success'>{t('team.organization.statusRunning')}</span>}
            </div>
            <div className='text-xs font-medium text-t-secondary'>{t('team.activity.control.filterMessages')}</div>
            {recent.length ? (
              recent.map((m) => (
                <div key={m.id} className='text-13px line-clamp-3 break-words'>
                  <strong>{m.sender}</strong> {m.content}
                </div>
              ))
            ) : (
              <span className='text-xs text-t-tertiary'>{t('team.noMessages')}</span>
            )}
            <div className='text-xs font-medium text-t-secondary'>
              {t('team.activity.control.filterTasks')} ·{' '}
              {loadingAllTasks ? t('common.loading') : allTasksError ? t('common.loadFailed') : tasks.length}
            </div>
            {tasks.map((task) => (
              <div key={task.id} className='text-13px break-words'>
                {task.title} ·{' '}
                {t(`team.organization.commandCenter.status.${task.status}`, { defaultValue: task.status })}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
