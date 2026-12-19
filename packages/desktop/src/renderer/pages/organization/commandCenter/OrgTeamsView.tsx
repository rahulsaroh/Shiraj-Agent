/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Button, Empty, Input, Message, Modal, Tag } from '@arco-design/web-react';
import { MessageOne, Peoples, Plus, ShareTwo } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { MAX_TEAM_DEPTH, type OrgTeamNode } from '@/types/organization';
import { useOrgStore } from '../store/useOrgStore';
import { useOrgTasksStore } from '../store/useOrgTasksStore';
import { useOrgTelemetryStore } from '../store/useOrgTelemetryStore';
import { createTeamShell } from '../utils/orgCoherence';
import OrgSelectiveShareModal, { type OrgSelectiveShareTarget } from '../selectiveShare/OrgSelectiveShareModal';
import styles from './CommandCenter.module.css';

type OrgTeamsViewProps = {
  onOpenTeamChat: (team: OrgTeamNode, departmentId: string) => void;
};

function flattenTeamsWithDepth(teams: OrgTeamNode[], depth = 1): Array<{ team: OrgTeamNode; depth: number }> {
  const result: Array<{ team: OrgTeamNode; depth: number }> = [];
  for (const team of teams) {
    result.push({ team, depth });
    if (team.subTeams && team.subTeams.length > 0) {
      result.push(...flattenTeamsWithDepth(team.subTeams, depth + 1));
    }
  }
  return result;
}

export const OrgTeamsView: React.FC<OrgTeamsViewProps> = ({ onOpenTeamChat }) => {
  const { t } = useTranslation();
  const { hierarchy, addSubTeam } = useOrgStore();
  const { allTasks, refreshAllTasks } = useOrgTasksStore();
  const telemetry = useOrgTelemetryStore();
  const [subTeamModal, setSubTeamModal] = useState<{ deptId: string; parentTeam: OrgTeamNode } | null>(null);
  const [subTeamName, setSubTeamName] = useState('');
  const [shareTarget, setShareTarget] = useState<OrgSelectiveShareTarget | null>(null);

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

  const handleCreateSubTeam = () => {
    if (!subTeamModal) return;
    const trimmed = subTeamName.trim();
    if (!trimmed) return;
    const newTeam = createTeamShell(subTeamModal.deptId, trimmed, undefined, subTeamModal.parentTeam.id);
    const res = addSubTeam(subTeamModal.deptId, newTeam, subTeamModal.parentTeam.id);
    if (res && res.ok === false) {
      Message.error(res.error);
      return;
    }
    setSubTeamName('');
    setSubTeamModal(null);
  };

  return (
    <div className='flex flex-col gap-16px'>
      {hierarchy.departments.map((dept) => {
        const flattenedTeams = flattenTeamsWithDepth(dept.teams);
        return (
          <div key={dept.id} className={styles.card}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitle}>
                <Peoples size={16} />
                <span>{dept.name}</span>
                <Tag size='small'>{flattenedTeams.length} team(s)</Tag>
              </div>
              <span className='text-xs text-t-tertiary'>Head: {dept.departmentCeoAgent?.name}</span>
            </div>

            {flattenedTeams.length === 0 ? (
              <div className='text-xs text-t-tertiary'>
                {t('team.organization.commandCenter.noTeamsInDept', { defaultValue: 'No teams in this department.' })}
              </div>
            ) : (
              <div className='flex flex-col gap-8px'>
                {flattenedTeams.map(({ team, depth }) => {
                  const roster = [
                    team.teamLeadAgent,
                    ...(team.hrCoordinatorAgent ? [team.hrCoordinatorAgent] : []),
                    ...team.specialistMembers,
                  ].filter(Boolean);
                  const ticker = telemetry.activityTicker[team.id];
                  const atMaxDepth = depth >= MAX_TEAM_DEPTH;

                  return (
                    <div
                      key={team.id}
                      style={{ marginLeft: `${(depth - 1) * 16}px` }}
                      className='p-12px rounded-8px border border-[var(--color-border-2)] bg-bg-1 flex flex-col gap-8px'
                    >
                      <div className='flex items-center justify-between gap-8px'>
                        <div className='min-w-0 flex items-center gap-6px'>
                          <Tag size='small' color={depth > 1 ? 'arcoblue' : 'gray'}>
                            L{depth}
                          </Tag>
                          <div className='min-w-0'>
                            <div className='text-sm font-semibold truncate'>{team.name}</div>
                            {ticker && (
                              <div className='text-xs text-t-tertiary truncate'>
                                {ticker.message} · {new Date(ticker.timestamp).toLocaleTimeString()}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className='flex items-center gap-6px shrink-0'>
                          <Button
                            size='mini'
                            icon={<Plus size={12} />}
                            disabled={atMaxDepth}
                            onClick={() => {
                              setSubTeamName('');
                              setSubTeamModal({ deptId: dept.id, parentTeam: team });
                            }}
                          >
                            {t('team.organization.addSubTeam', { defaultValue: '+ Sub-team' })}
                          </Button>
                          <Button
                            size='mini'
                            icon={<MessageOne size={13} />}
                            onClick={() => onOpenTeamChat(team, dept.id)}
                          >
                            {t('team.organization.commandCenter.actions.chat', { defaultValue: 'Chat' })}
                          </Button>
                        </div>
                      </div>

                      <div className='flex flex-col gap-4px'>
                        {roster.map((member) => {
                          const activeTasks = tasksByOwner.get(member.id) || [];
                          const liveStatus = telemetry.nodeStatuses[member.id] || member.status;
                          return (
                            <div key={member.id} className='flex items-center justify-between text-xs py-2px'>
                              <div className='flex items-center gap-6px min-w-0'>
                                <span className='font-medium truncate'>{member.name}</span>
                                <span className='text-xs text-t-tertiary'>({member.role})</span>
                              </div>
                              <div className='flex items-center gap-6px shrink-0'>
                                {member.hiredFrom ? (
                                  <Button
                                    size='mini'
                                    type='text'
                                    icon={<ShareTwo size={12} />}
                                    onClick={() => setShareTarget({ id: member.id, name: member.name })}
                                  >
                                    {t('team.organization.selectiveShare.openAction', {
                                      defaultValue: 'Selective share',
                                    })}
                                  </Button>
                                ) : null}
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
        );
      })}
      <Modal
        visible={Boolean(subTeamModal)}
        title={t('team.organization.createSubTeamTitle', {
          defaultValue: 'Create Sub-team',
        })}
        onOk={handleCreateSubTeam}
        onCancel={() => setSubTeamModal(null)}
        okButtonProps={{ disabled: !subTeamName.trim() }}
      >
        <div className='flex flex-col gap-8px'>
          <span className='text-xs text-t-secondary'>
            {subTeamModal
              ? t('team.organization.subTeamParentLabel', {
                  defaultValue: `Parent: ${subTeamModal.parentTeam.name}`,
                })
              : ''}
          </span>
          <Input
            value={subTeamName}
            onChange={setSubTeamName}
            placeholder={t('team.organization.subTeamNamePlaceholder', { defaultValue: 'Sub-team name' })}
            onPressEnter={handleCreateSubTeam}
            autoFocus
          />
        </div>
      </Modal>
      <OrgSelectiveShareModal member={shareTarget} onClose={() => setShareTarget(null)} />
    </div>
  );
};
