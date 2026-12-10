/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  applyMergeDepartments,
  applyTransferProject,
  applyTransferTeam,
  createDepartmentShell,
  createTeamShell,
} from '@/renderer/pages/organization/utils/orgCoherence';
import { executeOrgToolInStore } from '@/renderer/pages/organization/store/orgToolExecutor';
import { getOrgStoreSnapshot, setOrgStoreSnapshot } from '@/renderer/pages/organization/store/useOrgStore';
import { ipcBridge } from '@/common';
import type { OrgConversation, OrgCronJob, OrgHierarchy, OrgProject } from '@/types/organization';

function makeHierarchy(): OrgHierarchy {
  const deptA = {
    ...createDepartmentShell('YouTube Projects'),
    id: 'dept-yt-main',
    workspacePath: 'X:\\Example Workspace\\Video Projects',
  };
  const deptB = {
    ...createDepartmentShell('YouTube Weekly'),
    id: 'dept-yt-weekly',
    workspacePath: 'X:\\Example Workspace\\Video Projects\\Weekly Video',
  };
  const teamB = {
    ...createTeamShell(deptB.id, 'Weekly Tech Team'),
    id: 'team-weekly',
    workspacePath: 'X:\\Example Workspace\\Video Projects\\Weekly Video',
  };
  teamB.specialistMembers = [
    {
      id: 'member-editor',
      canonicalAgentId: 'c-member-editor',
      name: 'Video Editor',
      role: 'specialist',
      assignedTeamIds: [teamB.id],
      departmentId: deptB.id,
      lastActiveAt: 1000,
      status: 'idle',
    },
  ];
  deptB.teams = [teamB];

  return {
    rootCeo: {
      id: 'root-ceo',
      name: 'Global HQ',
      parentId: null,
      workspacePath: 'C:\\Organization',
      ceoAgent: {
        id: 'agent-ceo',
        canonicalAgentId: 'c-ceo',
        name: 'Global Organization CEO',
        role: 'ceo',
        assignedTeamIds: [],
        lastActiveAt: 1000,
        status: 'idle',
      },
      status: 'idle',
      lastActiveAt: 1000,
    },
    departments: [deptA, deptB],
    lastUpdated: 1000,
  };
}

function makeProjects(): OrgProject[] {
  return [
    {
      id: 'proj-main',
      name: 'Channel Ops',
      departmentId: 'dept-yt-main',
      teamIds: [],
      memberIds: [],
      workspacePath: 'X:\\Example Workspace\\Video Projects\\Channel Ops',
      workspacePaths: ['X:\\Example Workspace\\Video Projects\\Channel Ops'],
      status: 'active',
      createdAt: 1000,
      updatedAt: 1000,
    },
    {
      id: 'proj-weekly',
      name: 'Weekly Episode',
      departmentId: 'dept-yt-weekly',
      teamIds: ['team-weekly'],
      memberIds: ['member-editor'],
      workspacePath: 'X:\\Example Workspace\\Video Projects\\Weekly Video',
      workspacePaths: ['X:\\Example Workspace\\Video Projects\\Weekly Video'],
      status: 'active',
      createdAt: 1000,
      updatedAt: 1000,
    },
  ];
}

function makeConversations(): OrgConversation[] {
  return [
    {
      id: 'conv-dept-b',
      title: 'Weekly Dept Chat',
      targetNodeId: 'dept-yt-weekly',
      targetNodeType: 'department_head',
      departmentId: 'dept-yt-weekly',
      createdAt: 1000,
      updatedAt: 1000,
      messages: [],
    },
    {
      id: 'conv-proj-weekly',
      title: 'Weekly Episode Chat',
      targetNodeId: 'proj-weekly',
      targetNodeType: 'project_head',
      departmentId: 'dept-yt-weekly',
      projectId: 'proj-weekly',
      teamId: 'team-weekly',
      createdAt: 1000,
      updatedAt: 1000,
      messages: [],
    },
  ];
}

function makeCronJobs(): OrgCronJob[] {
  return [
    {
      id: 'cron-weekly',
      name: 'Weekly Digest',
      cronExpression: '0 9 * * 1',
      prompt: 'Prepare weekly digest',
      departmentId: 'dept-yt-weekly',
      projectId: 'proj-weekly',
      teamId: 'team-weekly',
      enabled: true,
      createdAt: 1000,
    },
  ];
}

describe('Department consolidation & transfer helpers', () => {
  it('transfers a project and updates its linked conversations and cron jobs', () => {
    const res = applyTransferProject({
      hierarchy: makeHierarchy(),
      projects: makeProjects(),
      conversations: makeConversations(),
      cronJobs: makeCronJobs(),
      projectId: 'proj-weekly',
      targetDepartmentId: 'dept-yt-main',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.projects.find((p) => p.id === 'proj-weekly')?.departmentId).toBe('dept-yt-main');
    expect(res.conversations.find((c) => c.id === 'conv-proj-weekly')?.departmentId).toBe('dept-yt-main');
    expect(res.cronJobs[0]?.departmentId).toBe('dept-yt-main');
  });

  it('rejects project transfer when target department does not exist', () => {
    const res = applyTransferProject({
      hierarchy: makeHierarchy(),
      projects: makeProjects(),
      conversations: makeConversations(),
      cronJobs: makeCronJobs(),
      projectId: 'proj-weekly',
      targetDepartmentId: 'dept-missing',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('not found');
    }
  });

  it('transfers a team and updates its members, conversations, and cron jobs', () => {
    const hierarchy = makeHierarchy();
    const editor = hierarchy.departments[1]!.teams[0]!.specialistMembers[0]!;
    const res = applyTransferTeam({
      hierarchy,
      projects: makeProjects(),
      members: [editor],
      conversations: makeConversations(),
      cronJobs: makeCronJobs(),
      teamId: 'team-weekly',
      targetDepartmentId: 'dept-yt-main',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const targetDept = res.hierarchy.departments.find((d) => d.id === 'dept-yt-main');
    const sourceDept = res.hierarchy.departments.find((d) => d.id === 'dept-yt-weekly');
    expect(targetDept?.teams.map((t) => t.id)).toContain('team-weekly');
    expect(sourceDept?.teams).toHaveLength(0);
    expect(res.members[0]?.departmentId).toBe('dept-yt-main');
  });

  it('rejects team transfer when team does not exist', () => {
    const res = applyTransferTeam({
      hierarchy: makeHierarchy(),
      projects: makeProjects(),
      members: [],
      conversations: makeConversations(),
      cronJobs: makeCronJobs(),
      teamId: 'team-missing',
      targetDepartmentId: 'dept-yt-main',
    });

    expect(res.ok).toBe(false);
  });

  it('merges source department into target department without losing teams, projects, members, or chats', () => {
    const hierarchy = makeHierarchy();
    const editor = hierarchy.departments[1]!.teams[0]!.specialistMembers[0]!;
    const res = applyMergeDepartments({
      hierarchy,
      projects: makeProjects(),
      members: [editor],
      conversations: makeConversations(),
      cronJobs: makeCronJobs(),
      sourceDepartmentId: 'dept-yt-weekly',
      targetDepartmentId: 'dept-yt-main',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.hierarchy.departments).toHaveLength(1);
    expect(res.targetDepartment.teams.map((t) => t.id)).toContain('team-weekly');
    expect(res.targetDepartment.retainedWorkspacePaths).toContain(
      'X:\\Example Workspace\\Video Projects\\Weekly Video'
    );
    expect(res.projects.every((p) => p.departmentId === 'dept-yt-main')).toBe(true);
    expect(res.conversations.every((c) => c.departmentId === 'dept-yt-main')).toBe(true);
  });

  it('rejects merging a department into itself', () => {
    const res = applyMergeDepartments({
      hierarchy: makeHierarchy(),
      projects: makeProjects(),
      members: [],
      conversations: makeConversations(),
      cronJobs: makeCronJobs(),
      sourceDepartmentId: 'dept-yt-main',
      targetDepartmentId: 'dept-yt-main',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('different');
    }
  });
});

describe('executeOrgToolInStore consolidation tools', () => {
  beforeEach(() => {
    setOrgStoreSnapshot({
      activeScope: 'organization',
      hierarchy: makeHierarchy(),
      projects: makeProjects(),
      members: [makeHierarchy().departments[1]!.teams[0]!.specialistMembers[0]!],
      conversations: makeConversations(),
      cronJobs: makeCronJobs(),
    });
  });

  it('rejects merge_departments from non-CEO callers', async () => {
    const res = (await executeOrgToolInStore(
      'merge_departments',
      { sourceDepartmentId: 'dept-yt-weekly', targetDepartmentId: 'dept-yt-main' },
      { role: 'department_head', deptId: 'dept-yt-main' }
    )) as { success: boolean; error?: string };

    expect(res.success).toBe(false);
    expect(res.error).toContain('Root CEO');
  });

  it('executes merge_departments in store for Root CEO', async () => {
    const res = (await executeOrgToolInStore(
      'merge_departments',
      { sourceDepartmentId: 'dept-yt-weekly', targetDepartmentId: 'dept-yt-main' },
      { role: 'ceo' }
    )) as { success: boolean; movedTeamsCount: number; movedProjectsCount: number };

    expect(res.success).toBe(true);
    expect(res.movedTeamsCount).toBe(1);
    expect(res.movedProjectsCount).toBe(1);
    expect(getOrgStoreSnapshot().hierarchy.departments).toHaveLength(1);
  });

  it('executes transfer_project and transfer_team in store for Root CEO', async () => {
    await executeOrgToolInStore(
      'transfer_project',
      { projectId: 'proj-weekly', targetDepartmentId: 'dept-yt-main' },
      { role: 'ceo' }
    );
    await executeOrgToolInStore(
      'transfer_team',
      { teamId: 'team-weekly', targetDepartmentId: 'dept-yt-main' },
      { role: 'ceo' }
    );

    const snap = getOrgStoreSnapshot();
    expect(snap.projects.find((p) => p.id === 'proj-weekly')?.departmentId).toBe('dept-yt-main');
    expect(snap.hierarchy.departments.find((d) => d.id === 'dept-yt-main')?.teams.map((t) => t.id)).toContain(
      'team-weekly'
    );
  });
});
