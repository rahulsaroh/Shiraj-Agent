/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Button, Message } from '@arco-design/web-react';
import { Checklist, Code, DashboardOne, FolderOpen, Lock, NetworkTree, Peoples, Target } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import type { OrgProject, OrgTeamNode } from '@/types/organization';
import type { OrgCommandCenterTab, OrgTask, OrgTaskViewPreset } from '@/types/orgTasks';
import { useOrgStore } from '../store/useOrgStore';
import { ensureInitialBackendSync } from '../store/useOrgTasksStore';
import { OrgDashboardView } from './OrgDashboardView';
import { OrgGoalsView } from './OrgGoalsView';
import { OrgProjectsView } from './OrgProjectsView';
import { OrgRoutingView } from './OrgRoutingView';
import { OrgTasksView } from './OrgTasksView';
import { OrgTeamsView } from './OrgTeamsView';
import { OrgAccessView } from './OrgAccessView';
import { OrgRdFactoryView } from '../rdFactory/OrgRdFactoryView';
import styles from './CommandCenter.module.css';

export const OrgCommandCenter: React.FC = () => {
  const { t } = useTranslation();
  const location = useLocation();
  const {
    commandCenterTab,
    setCommandCenterTab,
    setOrgViewMode,
    conversations,
    projects,
    hierarchy,
    openChat,
    setSelectedConversationId,
  } = useOrgStore();

  const [taskPreset, setTaskPreset] = useState<OrgTaskViewPreset>('all');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [taskProjectFilter, setTaskProjectFilter] = useState<string | undefined>(undefined);
  const [taskGoalFilter, setTaskGoalFilter] = useState<string | undefined>(undefined);

  useEffect(() => {
    const taskId = new URLSearchParams(location.search).get('task');
    if (!taskId) return;
    setTaskPreset('all');
    setTaskProjectFilter(undefined);
    setTaskGoalFilter(undefined);
    setSelectedTaskId(taskId);
    setCommandCenterTab('tasks');
  }, [location.key, location.search, setCommandCenterTab]);

  useEffect(() => {
    void ensureInitialBackendSync();
  }, [projects, conversations, hierarchy.departments]);

  const openExistingOrTargetChat = useCallback(
    (task: OrgTask) => {
      if (task.conversationId) {
        const existing = conversations.find((c) => c.id === task.conversationId);
        if (existing) {
          setSelectedConversationId(existing.id);
          setOrgViewMode('chat');
          return;
        }
      }
      if (task.projectId) {
        const proj = projects.find((p) => p.id === task.projectId);
        if (proj) {
          const res = openChat({ type: 'project_head', id: proj.id, projectId: proj.id });
          if (!res.ok && res.error) {
            Message.error(res.error);
            return;
          }
          setOrgViewMode('chat');
          return;
        }
      }
      if (task.ownerMemberId) {
        const res = openChat({
          type: 'member',
          id: task.ownerMemberId,
          projectId: task.projectId ?? undefined,
        });
        if (!res.ok && res.error) {
          Message.error(res.error);
          return;
        }
        setOrgViewMode('chat');
        return;
      }
      if (task.departmentId) {
        const res = openChat({ type: 'department_head', id: task.departmentId });
        if (!res.ok && res.error) {
          Message.error(res.error);
          return;
        }
        setOrgViewMode('chat');
        return;
      }
      const res = openChat({ type: 'ceo', id: 'root-ceo' });
      if (!res.ok && res.error) {
        Message.error(res.error);
        return;
      }
      setOrgViewMode('chat');
    },
    [conversations, projects, openChat, setSelectedConversationId, setOrgViewMode]
  );

  const handleOpenProjectChat = useCallback(
    (project: OrgProject) => {
      const res = openChat({ type: 'project_head', id: project.id, projectId: project.id });
      if (!res.ok && res.error) {
        Message.error(res.error);
        return;
      }
      setOrgViewMode('chat');
    },
    [openChat, setOrgViewMode]
  );

  const handleOpenTeamChat = useCallback(
    (team: OrgTeamNode, departmentId: string) => {
      const existing = conversations.find((c) => c.teamId === team.id);
      if (existing) {
        setSelectedConversationId(existing.id);
        setOrgViewMode('chat');
        return;
      }
      const res = openChat({ type: 'department_head', id: departmentId });
      if (!res.ok && res.error) {
        Message.error(res.error);
        return;
      }
      setOrgViewMode('chat');
    },
    [conversations, openChat, setSelectedConversationId, setOrgViewMode]
  );

  const navItems: Array<{ key: OrgCommandCenterTab; label: string; icon: React.ReactNode }> = [
    {
      key: 'dashboard',
      label: t('team.organization.commandCenter.nav.dashboard', { defaultValue: 'Dashboard' }),
      icon: <DashboardOne size={14} />,
    },
    {
      key: 'tasks',
      label: t('team.organization.commandCenter.nav.tasks', { defaultValue: 'Tasks' }),
      icon: <Checklist size={14} />,
    },
    {
      key: 'goals',
      label: t('team.organization.commandCenter.nav.goals', { defaultValue: 'Goals' }),
      icon: <Target size={14} />,
    },
    {
      key: 'projects',
      label: t('team.organization.commandCenter.nav.projects', { defaultValue: 'Projects' }),
      icon: <FolderOpen size={14} />,
    },
    {
      key: 'teams',
      label: t('team.organization.commandCenter.nav.teams', { defaultValue: 'Teams' }),
      icon: <Peoples size={14} />,
    },
    {
      key: 'access',
      label: t('team.organization.commandCenter.nav.access', { defaultValue: 'Team Access' }),
      icon: <Lock size={14} />,
    },
    {
      key: 'routing',
      label: t('team.organization.commandCenter.nav.routing', { defaultValue: 'Routing' }),
      icon: <NetworkTree size={14} />,
    },
    {
      key: 'rd',
      label: t('team.organization.commandCenter.nav.rd', { defaultValue: 'R&D Repos' }),
      icon: <Code size={14} />,
    },
  ];

  return (
    <div className={styles.shell}>
      <div className={styles.header}>
        <div className={styles.navGroup}>
          {navItems.map((item) => (
            <Button
              key={item.key}
              size='small'
              type={commandCenterTab === item.key ? 'primary' : 'secondary'}
              icon={item.icon}
              onClick={() => setCommandCenterTab(item.key)}
            >
              {item.label}
            </Button>
          ))}
        </div>

        <div className='flex items-center gap-8px'>
          <Button size='small' type='outline' icon={<NetworkTree size={14} />} onClick={() => setOrgViewMode('canvas')}>
            {t('team.organization.commandCenter.nav.canvas', { defaultValue: 'Canvas' })}
          </Button>
        </div>
      </div>

      <div className={styles.content}>
        {commandCenterTab === 'dashboard' && (
          <OrgDashboardView
            onNavigateTasks={(preset, taskId) => {
              setTaskPreset(preset);
              setSelectedTaskId(taskId ?? null);
              setTaskProjectFilter(undefined);
              setTaskGoalFilter(undefined);
              setCommandCenterTab('tasks');
            }}
            onOpenChat={openExistingOrTargetChat}
          />
        )}
        {commandCenterTab === 'tasks' && (
          <OrgTasksView
            initialPreset={taskPreset}
            initialTaskId={selectedTaskId}
            initialProjectId={taskProjectFilter}
            initialGoalId={taskGoalFilter}
            onOpenChat={openExistingOrTargetChat}
          />
        )}
        {commandCenterTab === 'goals' && (
          <OrgGoalsView
            onNavigateTasks={(goalId) => {
              setTaskPreset('all');
              setSelectedTaskId(null);
              setTaskGoalFilter(goalId);
              setTaskProjectFilter(undefined);
              setCommandCenterTab('tasks');
            }}
          />
        )}
        {commandCenterTab === 'projects' && (
          <OrgProjectsView
            onOpenProjectChat={handleOpenProjectChat}
            onViewProjectTasks={(projectId) => {
              setTaskPreset('all');
              setSelectedTaskId(null);
              setTaskProjectFilter(projectId);
              setTaskGoalFilter(undefined);
              setCommandCenterTab('tasks');
            }}
          />
        )}
        {commandCenterTab === 'teams' && <OrgTeamsView onOpenTeamChat={handleOpenTeamChat} />}
        {commandCenterTab === 'access' && <OrgAccessView />}
        {commandCenterTab === 'routing' && <OrgRoutingView onOpenTeamChat={handleOpenTeamChat} />}
        {commandCenterTab === 'rd' && <OrgRdFactoryView />}
      </div>
    </div>
  );
};
