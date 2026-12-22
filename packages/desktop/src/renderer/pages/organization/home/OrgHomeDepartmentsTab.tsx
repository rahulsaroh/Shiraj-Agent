/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Empty, Tag } from '@arco-design/web-react';
import { ArrowRight, Folder, Peoples } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { OrgConversation, OrgDepartmentNode, OrgNodeStatus, OrgProject } from '@/types/organization';
import { flattenTeams } from '../utils/orgCoherence';
import { ORG_THEME_PALETTE } from '../utils/orgTheme';
import styles from './OrgHome.module.css';

type OrgHomeDepartmentsTabProps = {
  departments: OrgDepartmentNode[];
  projects: OrgProject[];
  conversations: OrgConversation[];
  nodeStatuses: Record<string, OrgNodeStatus>;
  onOpenDepartment: (departmentId: string) => void;
};

export const OrgHomeDepartmentsTab: React.FC<OrgHomeDepartmentsTabProps> = ({
  departments,
  projects,
  conversations,
  nodeStatuses,
  onOpenDepartment,
}) => {
  const { t } = useTranslation();

  if (departments.length === 0) {
    return (
      <div className={styles.card}>
        <Empty
          description={t('team.organization.home.noDepartments', {
            defaultValue: 'No departments found yet. Create a department from the sidebar to see it here.',
          })}
        />
      </div>
    );
  }

  return (
    <div className={styles.cardGrid} data-testid='org-home-departments-grid'>
      {departments.map((dept) => {
        const deptProjects = projects.filter((p) => p.departmentId === dept.id);
        const deptChats = conversations.filter((c) => c.departmentId === dept.id);
        const teamCount = flattenTeams(dept.teams).length;
        const memberCount = flattenTeams(dept.teams).reduce((acc, team) => acc + team.specialistMembers.length + 1, 0);
        const status = nodeStatuses[dept.id] ?? dept.status ?? 'idle';
        const palette = ORG_THEME_PALETTE[status];

        return (
          <div
            key={dept.id}
            role='button'
            tabIndex={0}
            className={`${styles.card} ${styles.cardInteractive}`}
            data-testid={`org-home-dept-card-${dept.id}`}
            onClick={() => onOpenDepartment(dept.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onOpenDepartment(dept.id);
              }
            }}
          >
            <div className={styles.sectionHeader}>
              <div className='flex items-center gap-8px min-w-0'>
                <span
                  className='size-8px rounded-full shrink-0'
                  style={{ backgroundColor: palette.borderColor }}
                  aria-hidden='true'
                />
                <span className='text-14px font-semibold truncate text-t-primary' title={dept.name}>
                  {dept.name}
                </span>
              </div>
              <Tag size='small' bordered={false}>
                {status}
              </Tag>
            </div>

            {dept.description && <div className='text-12px text-t-secondary line-clamp-2'>{dept.description}</div>}

            <div className='flex items-center gap-12px text-12px text-t-tertiary flex-wrap'>
              <span className='inline-flex items-center gap-4px'>
                <Folder size={13} />
                {deptProjects.length} {t('team.organization.home.projectsUnit', { defaultValue: 'projects' })}
              </span>
              <span className='inline-flex items-center gap-4px'>
                <Peoples size={13} />
                {memberCount} {t('team.organization.home.membersUnit', { defaultValue: 'members' })}
                {teamCount > 0 ? ` · ${teamCount}` : ''}
              </span>
            </div>

            <div className='flex items-center justify-between pt-4px border-t border-[var(--color-border-1)] mt-auto'>
              <span className='text-12px text-t-tertiary tabular-nums'>
                {deptChats.length} {t('team.organization.home.chatsUnit', { defaultValue: 'chats' })}
              </span>
              <Button
                type='text'
                size='mini'
                icon={<ArrowRight size={13} />}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenDepartment(dept.id);
                }}
              >
                {t('team.organization.home.openOverview', { defaultValue: 'Open' })}
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
};
