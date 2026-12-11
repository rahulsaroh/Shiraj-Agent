/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process Organization target resolution (Phase R2): every execution
 * target (CEO / department head / team lead / project head / member) is
 * resolved from SQLite org data, fail-closed when data is missing.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrgAgentMember, OrgHierarchy, OrgProject } from '@/types/organization';
import { orgStorageService } from '@/process/services/org/orgStorageService';
import { resolveOrgTarget } from '@/process/services/org/orgTargetResolver';

function member(
  id: string,
  name: string,
  role: OrgAgentMember['role'],
  extra: Partial<OrgAgentMember> = {}
): OrgAgentMember {
  return {
    id,
    canonicalAgentId: `c-${id}`,
    name,
    role,
    status: 'idle',
    assignedTeamIds: [],
    lastActiveAt: null,
    ...extra,
  } as OrgAgentMember;
}

const hierarchy: OrgHierarchy = {
  rootCeo: {
    id: 'root-ceo',
    name: 'Root CEO',
    parentId: null,
    status: 'idle',
    lastActiveAt: null,
    workspacePath: '/root',
    ceoAgent: member('ceo-1', 'Root CEO', 'ceo', { workspacePath: '/root' }),
  },
  departments: [
    {
      id: 'dept-eng',
      name: 'Engineering',
      parentDepartmentId: null,
      workspacePath: '/root/engineering',
      status: 'idle',
      lastActiveAt: null,
      linkedProjects: [],
      departmentCeoAgent: member('head-eng', 'Eng Head', 'department_head', { workspacePath: '/root/engineering' }),
      teams: [
        {
          id: 'team-1',
          name: 'Team One',
          departmentId: 'dept-eng',
          parentTeamId: null,
          status: 'idle',
          lastActiveAt: null,
          workspacePath: '/root/engineering/team-one',
          teamLeadAgent: member('lead-1', 'Team Lead', 'team_lead'),
          specialistMembers: [
            member('spec-1', 'Specialist', 'specialist', { workspacePath: '/root/engineering/spec' }),
          ],
        },
      ],
    },
    {
      id: 'dept-growth',
      name: 'Growth',
      parentDepartmentId: null,
      workspacePath: '/root/growth',
      status: 'idle',
      lastActiveAt: null,
      linkedProjects: [],
      departmentCeoAgent: member('head-growth', 'Growth Head', 'department_head'),
      teams: [],
    },
  ],
  lastUpdated: 1,
};

const project: OrgProject = {
  id: 'proj-1',
  name: 'Alpha',
  departmentId: 'dept-eng',
  teamIds: ['team-1'],
  workspacePath: '/root/engineering/alpha',
  leadAssistantId: 'lead-assistant-1',
  approvalPolicy: 'all',
  status: 'active',
} as OrgProject;

let bundleSpy: ReturnType<typeof vi.spyOn<typeof orgStorageService, 'getFullBundle'>>;
let projectsSpy: ReturnType<typeof vi.spyOn<typeof orgStorageService, 'getProjects'>>;
let membersSpy: ReturnType<typeof vi.spyOn<typeof orgStorageService, 'getMembers'>>;

beforeEach(() => {
  bundleSpy = vi.spyOn(orgStorageService, 'getFullBundle').mockResolvedValue({
    hierarchy,
    projects: [project],
    members: [],
    activeScope: 'organization',
  } as never);
  projectsSpy = vi.spyOn(orgStorageService, 'getProjects').mockResolvedValue([project]);
  membersSpy = vi.spyOn(orgStorageService, 'getMembers').mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  void bundleSpy;
  void projectsSpy;
  void membersSpy;
});

describe('resolveOrgTarget', () => {
  it('fails closed when SQLite org data is not initialized', async () => {
    bundleSpy.mockResolvedValue(null);
    await expect(resolveOrgTarget({ targetType: 'ceo' })).rejects.toThrow(/not initialized in SQLite/);
  });

  it('resolves an explicit CEO target, and the no-signal default', async () => {
    const explicit = await resolveOrgTarget({ targetType: 'ceo' });
    expect(explicit.targetType).toBe('ceo');
    expect(explicit.agent.id).toBe('ceo-1');
    expect(explicit.mcpRole).toBe('ceo');
    expect(explicit.workspacePath).toBe('/root');

    const implicit = await resolveOrgTarget({});
    expect(implicit.targetType).toBe('ceo');
    expect(implicit.agent.id).toBe('ceo-1');
  });

  it('resolves a department head by departmentId and by explicit dept target', async () => {
    const byDept = await resolveOrgTarget({ departmentId: 'dept-eng' });
    expect(byDept.targetType).toBe('department_head');
    expect(byDept.agent.id).toBe('head-eng');
    expect(byDept.deptId).toBe('dept-eng');
    expect(byDept.mcpRole).toBe('department_head');

    const byTarget = await resolveOrgTarget({ targetType: 'department_head', targetId: 'dept-eng' });
    expect(byTarget.agent.id).toBe('head-eng');
  });

  it('throws for an unknown department', async () => {
    await expect(resolveOrgTarget({ departmentId: 'missing-dept' })).rejects.toThrow(/was not found/);
  });

  it('resolves a team lead by teamId and by lead member id', async () => {
    const byTeam = await resolveOrgTarget({ teamId: 'team-1' });
    expect(byTeam.targetType).toBe('team_lead');
    expect(byTeam.agent.id).toBe('lead-1');
    expect(byTeam.deptId).toBe('dept-eng');
    expect(byTeam.teamId).toBe('team-1');

    const byMember = await resolveOrgTarget({ targetType: 'team_lead', targetId: 'lead-1' });
    expect(byMember.agent.id).toBe('lead-1');
    expect(byMember.teamId).toBe('team-1');
  });

  it('throws when a team-lead target resolves to no team', async () => {
    await expect(resolveOrgTarget({ targetType: 'team_lead', targetId: 'nobody' })).rejects.toThrow(
      /team was not found/
    );
  });

  it('resolves a synthetic project head from the project leadAssistantId', async () => {
    const resolved = await resolveOrgTarget({ projectId: 'proj-1' });
    expect(resolved.targetType).toBe('project_head');
    expect(resolved.agent.id).toBe('lead-assistant-1');
    expect(resolved.agent.role).toBe('project_head');
    expect(resolved.deptId).toBe('dept-eng');
    expect(resolved.projectId).toBe('proj-1');
    expect(resolved.workspacePath).toBe('/root/engineering/alpha');
    expect(resolved.approvalPolicy).toBe('all');
  });

  it('throws when the project does not belong to the requested department', async () => {
    await expect(
      resolveOrgTarget({ targetType: 'project_head', projectId: 'proj-1', departmentId: 'dept-growth' })
    ).rejects.toThrow(/does not belong/);
  });

  it('throws for project_head without a resolvable project', async () => {
    projectsSpy.mockResolvedValue([]);
    await expect(resolveOrgTarget({ targetType: 'project_head' })).rejects.toThrow(/requires a project/);
  });

  it('resolves a plain member with inferred dept/team and project workspace precedence', async () => {
    const resolved = await resolveOrgTarget({ targetType: 'member', targetId: 'spec-1', projectId: 'proj-1' });
    expect(resolved.targetType).toBe('member');
    expect(resolved.agent.id).toBe('spec-1');
    expect(resolved.deptId).toBe('dept-eng');
    expect(resolved.teamId).toBe('team-1');
    expect(resolved.workspacePath).toBe('/root/engineering/alpha');
    expect(resolved.approvalPolicy).toBe('all');
  });

  it('falls back to the Root CEO for unknown member ids', async () => {
    const resolved = await resolveOrgTarget({ targetType: 'member', targetId: 'ghost-member' });
    expect(resolved.agent.id).toBe('ceo-1');
  });
});
