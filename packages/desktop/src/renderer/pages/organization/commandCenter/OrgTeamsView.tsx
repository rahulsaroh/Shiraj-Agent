/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo } from 'react';
import { Button, Empty, Tag } from '@arco-design/web-react';
import { MessageOne, Peoples } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { OrgTeamNode } from '@/types/organization';
import { useOrgStore } from '../store/useOrgStore';
import { useOrgTasksStore } from '../store/useOrgTasksStore';
import { useOrgTelemetryStore } from '../store/useOrgTelemetryStore';
import styles from './CommandCenter.module.css';

type OrgTeamsViewProps = {
  onOpenTeamChat: (team: OrgTeamNode, departmentId: string) => void;
};

export const OrgTeamsView: React.FC<OrgTeamsViewProps> = ({ onOpenTeamChat }) => {
  const { t } = useTranslation();
  const { hierarchy } = useOrgStore();
  const { allTasks, refreshAllTasks } = useOrgTasksStore();
  const telemetry = useOrgTelemetryStore();

  useEffect(() => {
    void refreshAllTasks();
  }, [refreshAllTasks]);

  const tasksByOwner = useMemo(() => {
    const map = new Map<string, typeof allTasks>();
    for (const task of allTasks) {
      if (!task.ownerMemberId || task.status === 'completed' || task.status === 'cancelled') continue;
      const list = map.get(task.ownerMemberId) || [];
      list.push(task);
      map.set(task.ownerMemberId, list);
    }
    return map;
  }, [allTasks]);

  if (hierarchy.departments.length === 0) {
    return (
      <Empty
        description={t('team.organization.commandCenter.emptyTeams', {
          defaultValue: 'No departments or teams configured.',
        })}
      />
    );
  }

  return (
    <div className='flex flex-col gap-16px'>
      {hierarchy.departments.map((dept) => (
        <div key={dept.id} className={styles.card}>
          <div className={styles.sectionHeader}>
            <div className={styles.sectionTitle}>
              <Peoples size={16} />
              <span>{dept.name}</span>
              <Tag size='small'>{dept.teams.length} team(s)</Tag>
            </div>
            <span className='text-12px text-t-tertiary'>Head: {dept.departmentCeoAgent?.name}</span>
          </div>

          {dept.teams.length === 0 ? (
            <div className='text-12px text-t-tertiary'>
              {t('team.organization.commandCenter.noTeamsInDept', { defaultValue: 'No teams in this department.' })}
            </div>
          ) : (
            <div className={styles.grid2}>
              {dept.teams.map((team) => {
                const roster = [
                  team.teamLeadAgent,
                  ...(team.hrCoordinatorAgent ? [team.hrCoordinatorAgent] : []),
                  ...team.specialistMembers,
                ].filter(Boolean);
                const ticker = telemetry.activityTicker[team.id];

                return (
                  <div
                    key={team.id}
                    className='p-12px rounded-8px border border-[var(--color-border-2)] bg-bg-1 flex flex-col gap-8px'
                  >
                    <div className='flex items-center justify-between gap-8px'>
                      <div className='min-w-0'>
                        <div className='text-13px font-semibold truncate'>{team.name}</div>
                        {ticker && (
                          <div className='text-11px text-t-tertiary truncate'>
                            {ticker.message} · {new Date(ticker.timestamp).toLocaleTimeString()}
                          </div>
                        )}
                      </div>
                      <Button size='mini' icon={<MessageOne size={13} />} onClick={() => onOpenTeamChat(team, dept.id)}>
                        {t('team.organization.commandCenter.actions.chat', { defaultValue: 'Chat' })}
                      </Button>
                    </div>

                    <div className='flex flex-col gap-4px'>
                      {roster.map((member) => {
                        const activeTasks = tasksByOwner.get(member.id) || [];
                        const liveStatus = telemetry.nodeStatuses[member.id] || member.status;
                        return (
                          <div key={member.id} className='flex items-center justify-between text-12px py-2px'>
                            <div className='flex items-center gap-6px min-w-0'>
                              <span className='font-medium truncate'>{member.name}</span>
                              <span className='text-11px text-t-tertiary'>({member.role})</span>
                            </div>
                            <div className='flex items-center gap-6px shrink-0'>
                              <Tag size='small'>{activeTasks.length} active</Tag>
                              <Tag size='small' color={liveStatus === 'working' ? 'arcoblue' : 'gray'}>
                                {liveStatus || 'idle'}
                              </Tag>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};
