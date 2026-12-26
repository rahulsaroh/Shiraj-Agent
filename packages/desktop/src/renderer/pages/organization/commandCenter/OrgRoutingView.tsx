/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Empty, Input, Message, Select, Tag, Tabs } from '@arco-design/web-react';
import { Peoples, Send, NetworkTree, Target, CheckOne, Close } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { OrgTeamNode } from '@/types/organization';
import { useOrgStore } from '../store/useOrgStore';
import { useOrgTasksStore } from '../store/useOrgTasksStore';
import {
  createDirectTeamContract,
  createDepartmentLedContract,
  type OrgRoutingContract,
} from '@/common/types/routing/routingContract';
import styles from './CommandCenter.module.css';

type OrgRoutingViewProps = {
  onOpenTeamChat: (team: OrgTeamNode, departmentId: string) => void;
};

type RoutingMode = 'direct' | 'department-led';
type PaneStatus = 'pending' | 'routing' | 'sent' | 'received' | 'completed' | 'failed';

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

export const OrgRoutingView: React.FC<OrgRoutingViewProps> = ({ onOpenTeamChat }) => {
  const { t } = useTranslation();
  const { hierarchy } = useOrgStore();
  const {
    allTasks,
    refreshAllTasks,
    routingPanes,
    routingActivePaneId,
    openRoutingPane,
    closeRoutingPane,
    focusRoutingPane,
    markRoutingPaneRouting,
    markRoutingPaneSent,
    markRoutingPaneFailed,
    reopenRoutingTask,
    isRoutingTaskReopened,
  } = useOrgTasksStore();

  const [routingMode, setRoutingMode] = useState<RoutingMode>('direct');
  const [selectedSenderTeam, setSelectedSenderTeam] = useState<string | null>(null);
  const [selectedReceiverTeam, setSelectedReceiverTeam] = useState<string | null>(null);
  const [selectedDepartment, setSelectedDepartment] = useState<string | null>(null);
  const [routingMessage, setRoutingMessage] = useState('');

  useEffect(() => {
    void refreshAllTasks();
  }, [refreshAllTasks]);

  const handleReopenTask = useCallback(
    async (taskId: string) => {
      try {
        await reopenRoutingTask(taskId);
      } catch {
        Message.error(t('team.routing.reopenFailed', { defaultValue: 'Failed to reopen task' }));
      }
    },
    [reopenRoutingTask, t]
  );

  const allTeams = useMemo(() => {
    const teams: Array<{ team: OrgTeamNode; deptId: string; deptName: string }> = [];
    for (const dept of hierarchy.departments) {
      const flattened = flattenTeamsWithDepth(dept.teams);
      for (const { team } of flattened) {
        teams.push({ team, deptId: dept.id, deptName: dept.name });
      }
    }
    return teams;
  }, [hierarchy]);

  const allDepartments = useMemo(() => {
    return hierarchy.departments.map((d) => ({ id: d.id, name: d.name }));
  }, [hierarchy]);

  const senderTeam = allTeams.find((entry) => entry.team.id === selectedSenderTeam)?.team;
  const receiverTeam = allTeams.find((entry) => entry.team.id === selectedReceiverTeam)?.team;

  const handleCreatePane = () => {
    if (!selectedSenderTeam || !routingMessage.trim()) {
      Message.warning(
        t('team.routing.selectSenderAndMessage', { defaultValue: 'Select sender team and enter message' })
      );
      return;
    }

    // Direct routing targets the receiver; department-led targets the department's
    // resolved receiver (falls back to the sender's own team when unset).
    const targetTeam = routingMode === 'direct' ? receiverTeam : (receiverTeam ?? senderTeam);
    if (!targetTeam) {
      Message.warning(t('team.routing.selectReceiverAndMessage', { defaultValue: 'Select a target team' }));
      return;
    }

    openRoutingPane({
      paneId: `pane-${Date.now()}`,
      teamId: targetTeam.id,
      teamName: targetTeam.name,
      taskId: null,
      senderTeamId: senderTeam?.id ?? null,
      departmentId: routingMode === 'department-led' ? selectedDepartment : null,
      status: 'pending',
      message: routingMessage.trim(),
    });
    setRoutingMessage('');
  };

  /**
   * Dispatch through the same main-process assignment path as Organization chats.
   */
  const handleExecuteRouting = async (paneId: string) => {
    const pane = routingPanes.find((entry) => entry.paneId === paneId);
    if (!pane || pane.taskId || pane.status !== 'pending') return;

    const receiverEntry = allTeams.find((entry) => entry.team.id === pane.teamId);
    if (!receiverEntry) {
      markRoutingPaneFailed(paneId);
      Message.error(t('team.routing.sendFailed', { defaultValue: 'Failed to route message' }));
      return;
    }

    const senderEntry = pane.senderTeamId ? allTeams.find((entry) => entry.team.id === pane.senderTeamId) : undefined;

    markRoutingPaneRouting(paneId);

    try {
      const contract: OrgRoutingContract =
        pane.departmentId && senderEntry
          ? createDepartmentLedContract(pane.departmentId, receiverEntry.team.id)
          : createDirectTeamContract(receiverEntry.team.id);

      const result = (await ipcBridge.org.executeStateTool(
        'assign_task',
        { text: pane.message, routing_contract: contract },
        { agentId: senderEntry?.team.teamLeadAgent.id, deptId: senderEntry?.deptId }
      )) as { success?: boolean; dispatched?: boolean; orgTaskId?: string; error?: string } | null;
      const taskId = result?.orgTaskId ?? null;
      if (!taskId || !result?.success || !result.dispatched) {
        markRoutingPaneFailed(paneId, taskId);
        void refreshAllTasks();
        Message.error(result?.error ?? t('team.routing.sendFailed', { defaultValue: 'Failed to route message' }));
        return;
      }

      markRoutingPaneSent(paneId, taskId);
      void refreshAllTasks();
      Message.success(t('team.routing.messageSent', { defaultValue: 'Message routed successfully' }));

      // Open the receiving team chat beside the CEO pane.
      onOpenTeamChat(receiverEntry.team, receiverEntry.deptId);
    } catch (error) {
      markRoutingPaneFailed(paneId);
      Message.error(
        error instanceof Error
          ? error.message
          : t('team.routing.sendFailed', { defaultValue: 'Failed to route message' })
      );
    }
  };

  const getPaneStatusColor = (status: PaneStatus) => {
    switch (status) {
      case 'pending':
        return 'gray';
      case 'routing':
        return 'arcoblue';
      case 'sent':
        return 'cyan';
      case 'received':
        return 'green';
      case 'completed':
        return 'green';
      case 'failed':
        return 'red';
      default:
        return 'gray';
    }
  };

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
      {/* Routing Configuration */}
      <div className={styles.card}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitle}>
            <NetworkTree size={16} />
            <span>{t('team.routing.title', { defaultValue: 'Team Routing' })}</span>
          </div>
        </div>

        <div className='flex flex-col gap-12px'>
          <div className='flex gap-8px items-center'>
            <span className='text-sm'>{t('team.routing.mode', { defaultValue: 'Routing Mode:' })}</span>
            <Tabs type='rounded' activeTab={routingMode} onChange={(key) => setRoutingMode(key as RoutingMode)}>
              <Tabs.TabPane key='direct' title={t('team.routing.directMode', { defaultValue: 'Direct Team' })} />
              <Tabs.TabPane
                key='department-led'
                title={t('team.routing.departmentMode', { defaultValue: 'Department-Led' })}
              />
            </Tabs>
          </div>

          <div className='flex gap-8px items-center'>
            <Select
              style={{ width: 200 }}
              placeholder={t('team.routing.selectSender', { defaultValue: 'Select Sender Team' })}
              value={selectedSenderTeam}
              onChange={setSelectedSenderTeam}
            >
              {allTeams.map(({ team, deptName }) => (
                <Select.Option key={team.id} value={team.id}>
                  {deptName} / {team.name}
                </Select.Option>
              ))}
            </Select>

            {routingMode === 'direct' ? (
              <Select
                style={{ width: 200 }}
                placeholder={t('team.routing.selectReceiver', { defaultValue: 'Select Receiver Team' })}
                value={selectedReceiverTeam}
                onChange={setSelectedReceiverTeam}
              >
                {allTeams.map(({ team, deptName }) => (
                  <Select.Option key={team.id} value={team.id}>
                    {deptName} / {team.name}
                  </Select.Option>
                ))}
              </Select>
            ) : (
              <Select
                style={{ width: 200 }}
                placeholder={t('team.routing.selectDepartment', { defaultValue: 'Select Department' })}
                value={selectedDepartment}
                onChange={setSelectedDepartment}
              >
                {allDepartments.map((dept) => (
                  <Select.Option key={dept.id} value={dept.id}>
                    {dept.name}
                  </Select.Option>
                ))}
              </Select>
            )}
          </div>

          <div className='flex gap-8px'>
            <Input.TextArea
              style={{ flex: 1 }}
              placeholder={t('team.routing.messagePlaceholder', { defaultValue: 'Enter message to route...' })}
              value={routingMessage}
              onChange={setRoutingMessage}
              autoSize={{ minRows: 2, maxRows: 4 }}
            />
            <Button
              type='primary'
              icon={<Send size={14} />}
              onClick={handleCreatePane}
              disabled={!selectedSenderTeam || !routingMessage.trim()}
            >
              {t('team.routing.createPane', { defaultValue: 'Create Pane' })}
            </Button>
          </div>
        </div>
      </div>

      {/* Parallel Panes & Task Status Panels */}
      <div className={styles.gridWide}>
        <div className={styles.card}>
          <div className={styles.sectionHeader}>
            <div className={styles.sectionTitle}>
              <Peoples size={16} />
              <span>{t('team.routing.parallelPanes', { defaultValue: 'Parallel Routing Panes' })}</span>
              <Tag size='small'>{routingPanes.length}</Tag>
            </div>
          </div>

          {routingPanes.length === 0 ? (
            <div className='text-xs text-t-tertiary'>
              {t('team.routing.noPanes', { defaultValue: 'No routing panes. Create one above to start routing.' })}
            </div>
          ) : (
            <div className='flex flex-col gap-8px'>
              {routingPanes.map((pane) => {
                const senderName = pane.senderTeamId
                  ? (allTeams.find((entry) => entry.team.id === pane.senderTeamId)?.team.name ?? null)
                  : null;
                const isActive = routingActivePaneId === pane.paneId;
                return (
                  <div
                    key={pane.paneId}
                    className={`p-12px rounded-8px border ${
                      isActive ? 'border-[var(--color-primary-6)] bg-bg-2' : 'border-[var(--color-border-2)] bg-bg-1'
                    } flex flex-col gap-8px cursor-pointer`}
                    onClick={() => focusRoutingPane(pane.paneId)}
                  >
                    <div className='flex items-center justify-between gap-8px'>
                      <div className='flex items-center gap-8px min-w-0'>
                        <div className='flex items-center gap-4px'>
                          <span className='text-xs text-t-tertiary'>
                            {t('team.routing.sender', { defaultValue: 'From:' })}
                          </span>
                          <span className='text-sm font-semibold truncate'>{senderName || '—'}</span>
                        </div>
                        <span className='text-xs text-t-tertiary'>→</span>
                        <div className='flex items-center gap-4px'>
                          <span className='text-xs text-t-tertiary'>
                            {t('team.routing.receiver', { defaultValue: 'To:' })}
                          </span>
                          <span className='text-sm font-semibold truncate'>{pane.teamName}</span>
                        </div>
                      </div>
                      <div className='flex items-center gap-6px shrink-0'>
                        <Tag size='small' color={getPaneStatusColor(pane.status)}>
                          {pane.status}
                        </Tag>
                        {pane.status === 'pending' && !pane.taskId && (
                          <Button
                            size='mini'
                            type='primary'
                            icon={<Send size={12} />}
                            onClick={() => void handleExecuteRouting(pane.paneId)}
                          >
                            {t('team.routing.execute', { defaultValue: 'Execute' })}
                          </Button>
                        )}
                        <Button
                          size='mini'
                          type='text'
                          icon={<Close size={12} />}
                          onClick={() => closeRoutingPane(pane.paneId)}
                        >
                          {t('team.routing.closePane', { defaultValue: 'Close' })}
                        </Button>
                      </div>
                    </div>

                    <div className='text-xs text-t-secondary truncate'>{pane.message}</div>

                    {pane.taskId && (
                      <div className='flex items-center gap-4px text-xs'>
                        <CheckOne size={12} />
                        <span>
                          {t('team.routing.taskCreated', { defaultValue: 'Task created' })}: {pane.taskId.slice(0, 8)}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Task Status Panels */}
        <div className={styles.card}>
          <div className={styles.sectionHeader}>
            <div className={styles.sectionTitle}>
              <Target size={16} />
              <span>{t('team.routing.taskStatus', { defaultValue: 'Task Status Panels' })}</span>
            </div>
          </div>

          <div className='flex flex-col gap-8px'>
            {allTasks.slice(0, 5).map((task) => {
              // Reopen only makes sense for terminal tasks; an already in-progress
              // task needs no reopen and the button would be misleading.
              const isTerminal = task.status === 'completed' || task.status === 'cancelled';
              const isReopened = isRoutingTaskReopened(task.id);
              return (
                <div
                  key={task.id}
                  className='p-8px rounded-8px border border-[var(--color-border-2)] bg-bg-1 flex items-center justify-between'
                >
                  <div className='flex items-center gap-8px min-w-0'>
                    <span className='text-sm font-medium truncate'>{task.title}</span>
                    <Tag
                      size='small'
                      color={
                        task.status === 'completed' ? 'green' : task.status === 'in_progress' ? 'arcoblue' : 'gray'
                      }
                    >
                      {task.status}
                    </Tag>
                    {isReopened && (
                      <Tag size='small' color='orange'>
                        {t('team.routing.reopened', { defaultValue: 'Reopened' })}
                      </Tag>
                    )}
                  </div>
                  <Button
                    size='mini'
                    disabled={!isTerminal || isReopened}
                    onClick={() => void handleReopenTask(task.id)}
                  >
                    {t('team.routing.reopen', { defaultValue: 'Reopen' })}
                  </Button>
                </div>
              );
            })}
            {allTasks.length === 0 && (
              <div className='text-xs text-t-tertiary'>
                {t('team.routing.noTasks', { defaultValue: 'No tasks to display' })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
