/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Button, Empty, Input, Message, Modal, Select, Tag } from '@arco-design/web-react';
import { FolderOpen, MessageOne, Peoples, Plus } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { OrgProject, OrgTeamNode } from '@/types/organization';
import { useOrgStore } from '../store/useOrgStore';
import { useOrgTasksStore } from '../store/useOrgTasksStore';
import { OrgProjectMigrationModal } from './OrgProjectMigrationModal';
import styles from './CommandCenter.module.css';

type OrgProjectsViewProps = {
  onOpenProjectChat: (project: OrgProject) => void;
  onViewProjectTasks: (projectId: string) => void;
};

function flattenTeams(teams: OrgTeamNode[]): OrgTeamNode[] {
  const result: OrgTeamNode[] = [];
  for (const team of teams) {
    result.push(team);
    if (team.subTeams?.length) {
      result.push(...flattenTeams(team.subTeams));
    }
  }
  return result;
}

export const OrgProjectsView: React.FC<OrgProjectsViewProps> = ({ onOpenProjectChat, onViewProjectTasks }) => {
  const { t } = useTranslation();
  const { hierarchy, projects, members, addOrgProject, upsertOrgProject } = useOrgStore();
  const { allTasks, refreshAllTasks } = useOrgTasksStore();
  const [migrateProject, setMigrateProject] = useState<OrgProject | null>(null);
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');

  // Create project modal state
  const [createVisible, setCreateVisible] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDeptId, setNewDeptId] = useState<string>('');
  const [newGoal, setNewGoal] = useState('');
  const [newWorkspacePath, setNewWorkspacePath] = useState('');
  const [newTeamIds, setNewTeamIds] = useState<string[]>([]);
  const [newMemberIds, setNewMemberIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Assign teams/teammates modal state
  const [assignProject, setAssignProject] = useState<OrgProject | null>(null);
  const [assignTeamIds, setAssignTeamIds] = useState<string[]>([]);
  const [assignMemberIds, setAssignMemberIds] = useState<string[]>([]);

  useEffect(() => {
    void refreshAllTasks();
  }, [refreshAllTasks]);

  const allTeams = useMemo(() => {
    const list: Array<{ team: OrgTeamNode; deptId: string; deptName: string }> = [];
    for (const dept of hierarchy.departments) {
      for (const team of flattenTeams(dept.teams)) {
        list.push({ team, deptId: dept.id, deptName: dept.name });
      }
    }
    return list;
  }, [hierarchy.departments]);

  const teamById = useMemo(() => new Map(allTeams.map((entry) => [entry.team.id, entry])), [allTeams]);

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

  const visibleProjects = useMemo(() => {
    if (departmentFilter === 'all') return projects;
    return projects.filter((p) => p.departmentId === departmentFilter);
  }, [projects, departmentFilter]);

  const openCreateModal = () => {
    setNewName('');
    setNewDeptId(departmentFilter !== 'all' ? departmentFilter : (hierarchy.departments[0]?.id ?? ''));
    setNewGoal('');
    setNewWorkspacePath('');
    setNewTeamIds([]);
    setNewMemberIds([]);
    setCreateVisible(true);
  };

  const handleCreateProject = async () => {
    const trimmedName = newName.trim();
    if (!trimmedName || !newDeptId) {
      Message.warning(
        t('team.organization.commandCenter.projectNameDeptRequired', {
          defaultValue: 'Enter a project name and select a department.',
        })
      );
      return;
    }
    setSaving(true);
    try {
      const now = Date.now();
      const trimmedPath = newWorkspacePath.trim();
      const project: OrgProject = {
        id: `proj-${now}-${Math.random().toString(36).slice(2, 7)}`,
        name: trimmedName,
        departmentId: newDeptId,
        teamIds: newTeamIds,
        memberIds: newMemberIds,
        goal: newGoal.trim() || undefined,
        workspacePath: trimmedPath || null,
        workspacePaths: trimmedPath ? [trimmedPath] : undefined,
        status: 'active',
        mode: 'organization',
        createdAt: now,
        updatedAt: now,
      };
      await addOrgProject(project);
      setCreateVisible(false);
      Message.success(t('team.organization.commandCenter.projectCreated', { defaultValue: 'Project created.' }));
    } finally {
      setSaving(false);
    }
  };

  const openAssignModal = (project: OrgProject) => {
    setAssignProject(project);
    setAssignTeamIds(project.teamIds || []);
    setAssignMemberIds(project.memberIds || []);
  };

  const handleSaveAssignment = async () => {
    if (!assignProject) return;
    setSaving(true);
    try {
      await upsertOrgProject({
        ...assignProject,
        teamIds: assignTeamIds,
        memberIds: assignMemberIds,
        updatedAt: Date.now(),
      });
      setAssignProject(null);
      Message.success(
        t('team.organization.commandCenter.projectTeamsUpdated', { defaultValue: 'Project assignments updated.' })
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className='flex flex-col gap-12px'>
      <div className='flex items-center justify-between gap-8px flex-wrap'>
        <div className='flex items-center gap-8px'>
          <Select
            size='small'
            style={{ width: 220 }}
            value={departmentFilter}
            onChange={(val) => setDepartmentFilter(String(val))}
          >
            <Select.Option value='all'>
              {t('team.organization.commandCenter.allDepartments', { defaultValue: 'All Departments' })}
            </Select.Option>
            {hierarchy.departments.map((dept) => (
              <Select.Option key={dept.id} value={dept.id}>
                {dept.name}
              </Select.Option>
            ))}
          </Select>
          <Tag size='small'>
            {visibleProjects.length}{' '}
            {t('team.organization.commandCenter.projectsCount', { defaultValue: 'project(s)' })}
          </Tag>
        </div>
        <Button
          size='small'
          type='primary'
          icon={<Plus size={13} />}
          disabled={hierarchy.departments.length === 0}
          onClick={openCreateModal}
        >
          {t('team.organization.commandCenter.newProject', { defaultValue: 'New Project' })}
        </Button>
      </div>

      {visibleProjects.length === 0 ? (
        <Empty
          description={t('team.organization.commandCenter.emptyProjects', {
            defaultValue: 'No organization projects yet.',
          })}
        />
      ) : (
        <div className={styles.grid2}>
          {visibleProjects.map((project) => {
            const dept = hierarchy.departments.find((d) => d.id === project.departmentId);
            const projTasks = tasksByProject.get(project.id) || [];
            const completedCount = projTasks.filter((item) => item.status === 'completed').length;
            const deliverableCount = projTasks.reduce((sum, item) => sum + item.deliverables.length, 0);
            const assignedTeams = (project.teamIds || [])
              .map((id) => teamById.get(id)?.team)
              .filter((team): team is OrgTeamNode => Boolean(team));
            const assignedMemberCount = (project.memberIds || []).length;

            return (
              <div key={project.id} className={styles.card}>
                <div className='flex items-start justify-between gap-8px'>
                  <div className='min-w-0'>
                    <div className='text-base font-semibold truncate'>{project.name}</div>
                    <div className='text-xs text-t-tertiary'>
                      {dept?.name || ''} · <Tag size='small'>{project.status}</Tag>
                    </div>
                  </div>
                  <div className='flex items-center gap-6px shrink-0 flex-wrap justify-end'>
                    <Button
                      size='mini'
                      type='primary'
                      icon={<MessageOne size={13} />}
                      onClick={() => onOpenProjectChat(project)}
                    >
                      {t('team.organization.commandCenter.actions.openChat', { defaultValue: 'Open Chat' })}
                    </Button>
                    <Button size='mini' icon={<Peoples size={12} />} onClick={() => openAssignModal(project)}>
                      {t('team.organization.commandCenter.assignTeams', { defaultValue: 'Assign Teams' })}
                    </Button>
                    <Button size='mini' onClick={() => setMigrateProject(project)}>
                      {t('team.organization.migration.action', { defaultValue: 'Migrate to team' })}
                    </Button>
                  </div>
                </div>

                {project.goal && <div className='text-xs text-t-secondary'>{project.goal}</div>}
                {project.workspacePath && (
                  <div className='text-xs text-t-tertiary flex items-center gap-4px truncate'>
                    <FolderOpen size={12} />
                    <span className='truncate'>{project.workspacePath}</span>
                  </div>
                )}

                <div className='flex items-center gap-6px flex-wrap text-xs'>
                  {assignedTeams.length > 0 ? (
                    assignedTeams.map((team) => (
                      <Tag key={team.id} size='small' color='arcoblue'>
                        {team.name}
                      </Tag>
                    ))
                  ) : (
                    <span className='text-t-tertiary'>
                      {t('team.organization.commandCenter.noTeamsAssigned', { defaultValue: 'No teams assigned' })}
                    </span>
                  )}
                  {assignedMemberCount > 0 && (
                    <Tag size='small' color='green'>
                      {assignedMemberCount}{' '}
                      {t('team.organization.commandCenter.teammatesCount', { defaultValue: 'teammate(s)' })}
                    </Tag>
                  )}
                </div>

                <div className='flex items-center justify-between text-xs pt-6px border-t border-[var(--color-border-1)]'>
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
      )}

      <Modal
        visible={createVisible}
        title={t('team.organization.commandCenter.newProject', { defaultValue: 'New Project' })}
        confirmLoading={saving}
        onOk={() => void handleCreateProject()}
        onCancel={() => setCreateVisible(false)}
        okButtonProps={{ disabled: !newName.trim() || !newDeptId }}
      >
        <div className='flex flex-col gap-10px'>
          <div>
            <div className='text-xs text-t-secondary mb-4px'>
              {t('team.organization.commandCenter.departmentLabel', { defaultValue: 'Department' })}
            </div>
            <Select
              value={newDeptId}
              onChange={(val) => setNewDeptId(String(val))}
              placeholder={t('team.organization.commandCenter.selectDepartment', {
                defaultValue: 'Select department',
              })}
            >
              {hierarchy.departments.map((dept) => (
                <Select.Option key={dept.id} value={dept.id}>
                  {dept.name}
                </Select.Option>
              ))}
            </Select>
          </div>
          <div>
            <div className='text-xs text-t-secondary mb-4px'>
              {t('team.organization.commandCenter.projectNameLabel', { defaultValue: 'Project Name' })}
            </div>
            <Input
              value={newName}
              onChange={setNewName}
              placeholder={t('team.organization.commandCenter.projectNamePlaceholder', {
                defaultValue: 'e.g. Tech YouTube Channel, Play Store App',
              })}
              autoFocus
            />
          </div>
          <div>
            <div className='text-xs text-t-secondary mb-4px'>
              {t('team.organization.commandCenter.projectFolderLabel', { defaultValue: 'Workspace Folder (optional)' })}
            </div>
            <Input
              value={newWorkspacePath}
              onChange={setNewWorkspacePath}
              placeholder={t('team.organization.commandCenter.projectFolderPlaceholder', {
                defaultValue: 'C:\\Projects\\MyChannel',
              })}
            />
          </div>
          <div>
            <div className='text-xs text-t-secondary mb-4px'>
              {t('team.organization.commandCenter.projectGoalLabel', { defaultValue: 'Goal (optional)' })}
            </div>
            <Input.TextArea
              value={newGoal}
              onChange={setNewGoal}
              rows={2}
              placeholder={t('team.organization.commandCenter.projectGoalPlaceholder', {
                defaultValue: 'What this project delivers',
              })}
            />
          </div>
          <div>
            <div className='text-xs text-t-secondary mb-4px'>
              {t('team.organization.commandCenter.assignTeamsLabel', { defaultValue: 'Assign Teams' })}
            </div>
            <Select
              mode='multiple'
              value={newTeamIds}
              onChange={(vals) => setNewTeamIds(Array.isArray(vals) ? vals.map(String) : [])}
              placeholder={t('team.organization.commandCenter.selectTeams', { defaultValue: 'Select teams' })}
            >
              {allTeams.map(({ team, deptName }) => (
                <Select.Option key={team.id} value={team.id}>
                  {team.name} ({deptName})
                </Select.Option>
              ))}
            </Select>
          </div>
          <div>
            <div className='text-xs text-t-secondary mb-4px'>
              {t('team.organization.commandCenter.assignTeammatesLabel', { defaultValue: 'Assign Teammates' })}
            </div>
            <Select
              mode='multiple'
              value={newMemberIds}
              onChange={(vals) => setNewMemberIds(Array.isArray(vals) ? vals.map(String) : [])}
              placeholder={t('team.organization.commandCenter.selectTeammates', {
                defaultValue: 'Select teammates',
              })}
            >
              {members.map((member) => (
                <Select.Option key={member.id} value={member.id}>
                  {member.name} ({member.role})
                </Select.Option>
              ))}
            </Select>
          </div>
        </div>
      </Modal>

      <Modal
        visible={Boolean(assignProject)}
        title={
          assignProject
            ? `${t('team.organization.commandCenter.assignTeams', { defaultValue: 'Assign Teams' })} — ${assignProject.name}`
            : ''
        }
        confirmLoading={saving}
        onOk={() => void handleSaveAssignment()}
        onCancel={() => setAssignProject(null)}
      >
        <div className='flex flex-col gap-10px'>
          <div>
            <div className='text-xs text-t-secondary mb-4px'>
              {t('team.organization.commandCenter.assignTeamsLabel', { defaultValue: 'Assign Teams' })}
            </div>
            <Select
              mode='multiple'
              value={assignTeamIds}
              onChange={(vals) => setAssignTeamIds(Array.isArray(vals) ? vals.map(String) : [])}
              placeholder={t('team.organization.commandCenter.selectTeams', { defaultValue: 'Select teams' })}
            >
              {allTeams.map(({ team, deptName }) => (
                <Select.Option key={team.id} value={team.id}>
                  {team.name} ({deptName})
                </Select.Option>
              ))}
            </Select>
          </div>
          <div>
            <div className='text-xs text-t-secondary mb-4px'>
              {t('team.organization.commandCenter.assignTeammatesLabel', { defaultValue: 'Assign Teammates' })}
            </div>
            <Select
              mode='multiple'
              value={assignMemberIds}
              onChange={(vals) => setAssignMemberIds(Array.isArray(vals) ? vals.map(String) : [])}
              placeholder={t('team.organization.commandCenter.selectTeammates', {
                defaultValue: 'Select teammates',
              })}
            >
              {members.map((member) => (
                <Select.Option key={member.id} value={member.id}>
                  {member.name} ({member.role})
                </Select.Option>
              ))}
            </Select>
          </div>
        </div>
      </Modal>

      <OrgProjectMigrationModal project={migrateProject} onClose={() => setMigrateProject(null)} />
    </div>
  );
};
