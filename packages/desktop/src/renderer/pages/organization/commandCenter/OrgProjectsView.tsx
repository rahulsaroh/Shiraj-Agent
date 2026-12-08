/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo } from 'react';
import { Button, Empty, Tag } from '@arco-design/web-react';
import { FolderOpen, MessageOne } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { OrgProject } from '@/types/organization';
import { useOrgStore } from '../store/useOrgStore';
import { useOrgTasksStore } from '../store/useOrgTasksStore';
import styles from './CommandCenter.module.css';

type OrgProjectsViewProps = {
  onOpenProjectChat: (project: OrgProject) => void;
  onViewProjectTasks: (projectId: string) => void;
};

export const OrgProjectsView: React.FC<OrgProjectsViewProps> = ({ onOpenProjectChat, onViewProjectTasks }) => {
  const { t } = useTranslation();
  const { hierarchy, projects } = useOrgStore();
  const { allTasks, refreshAllTasks } = useOrgTasksStore();

  useEffect(() => {
    void refreshAllTasks();
  }, [refreshAllTasks]);

  const tasksByProject = useMemo(() => {
    const map = new Map<string, typeof allTasks>();
    for (const task of allTasks) {
      if (!task.projectId) continue;
      const list = map.get(task.projectId) || [];
      list.push(task);
      map.set(task.projectId, list);
    }
    return map;
  }, [allTasks]);

  if (projects.length === 0) {
    return (
      <Empty
        description={t('team.organization.commandCenter.emptyProjects', {
          defaultValue: 'No organization projects yet.',
        })}
      />
    );
  }

  return (
    <div className={styles.grid2}>
      {projects.map((project) => {
        const dept = hierarchy.departments.find((d) => d.id === project.departmentId);
        const projTasks = tasksByProject.get(project.id) || [];
        const completedCount = projTasks.filter((item) => item.status === 'completed').length;
        const deliverableCount = projTasks.reduce((sum, item) => sum + item.deliverables.length, 0);

        return (
          <div key={project.id} className={styles.card}>
            <div className='flex items-start justify-between gap-8px'>
              <div className='min-w-0'>
                <div className='text-15px font-semibold truncate'>{project.name}</div>
                <div className='text-12px text-t-tertiary'>
                  {dept?.name || ''} · <Tag size='small'>{project.status}</Tag>
                </div>
              </div>
              <Button
                size='mini'
                type='primary'
                icon={<MessageOne size={13} />}
                onClick={() => onOpenProjectChat(project)}
              >
                {t('team.organization.commandCenter.actions.openChat', { defaultValue: 'Open Chat' })}
              </Button>
            </div>

            {project.goal && <div className='text-12px text-t-secondary'>{project.goal}</div>}
            {project.workspacePath && (
              <div className='text-11px text-t-tertiary flex items-center gap-4px truncate'>
                <FolderOpen size={12} />
                <span className='truncate'>{project.workspacePath}</span>
              </div>
            )}

            <div className='flex items-center justify-between text-12px pt-6px border-t border-[var(--color-border-1)]'>
              <span>
                {completedCount} / {projTasks.length}{' '}
                {t('team.organization.commandCenter.tasksCompleted', { defaultValue: 'tasks completed' })} ·{' '}
                {deliverableCount}{' '}
                {t('team.organization.commandCenter.deliverablesCount', { defaultValue: 'deliverables' })}
              </span>
              <Button type='text' size='mini' onClick={() => onViewProjectTasks(project.id)}>
                {t('team.organization.commandCenter.viewTasks', { defaultValue: 'View Tasks' })}
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
};
