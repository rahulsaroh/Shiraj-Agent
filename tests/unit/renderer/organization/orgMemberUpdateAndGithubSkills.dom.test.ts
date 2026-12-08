/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrgHierarchy, OrgAgentMember } from '@/types/organization';
import { executeOrgToolInStore } from '@/renderer/pages/organization/store/orgToolExecutor';
import { getOrgStoreSnapshot, setOrgStoreSnapshot } from '@/renderer/pages/organization/store/useOrgStore';

const mockImportSkills = vi.fn(async (_payload: { skill_path: string }) => ({
  skill_name: 'copywriting',
  skill_names: ['copywriting', 'seo-audit'],
  failed: [],
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      saveData: vi.fn(async () => undefined),
      loadData: vi.fn(async () => null),
      getMembers: vi.fn(async () => []),
      getProjects: vi.fn(async () => []),
      saveMembers: vi.fn(async () => true),
      saveProjects: vi.fn(async () => true),
      getMasterRoot: vi.fn(async () => '/root'),
      assertWithinScope: vi.fn(async (p: string) => ({ allowed: true, resolved: p })),
    },
    fs: {
      importSkills: {
        invoke: (payload: { skill_path: string }) => mockImportSkills(payload),
      },
    },
    conversation: {
      update: { invoke: vi.fn(async () => true) },
    },
  },
}));

vi.mock('@/renderer/services/i18n', () => ({
  default: {
    t: (key: string, opts?: Record<string, unknown>) => (opts?.defaultValue as string) || key,
  },
}));

describe('update_member and import_github_skills (executeOrgToolInStore)', () => {
  const member1: OrgAgentMember = {
    id: 'm-1',
    canonicalAgentId: 'c-m-1',
    name: 'Content Writer',
    role: 'writer',
    skills: ['blog-writing'],
    systemPrompt: 'Write clear blog posts.',
    assignedTeamIds: ['team-1'],
    departmentId: 'dept-1',
    lastActiveAt: 1000,
    status: 'idle',
  };

  const otherDeptMember: OrgAgentMember = {
    id: 'm-2',
    canonicalAgentId: 'c-m-2',
    name: 'Finance Analyst',
    role: 'analyst',
    skills: ['excel'],
    assignedTeamIds: ['team-2'],
    departmentId: 'dept-2',
    lastActiveAt: 1000,
    status: 'idle',
  };

  const buildHierarchy = (): OrgHierarchy => ({
    rootCeo: {
      id: 'root-ceo',
      name: 'Global Executive HQ',
      parentId: null,
      workspacePath: '/root',
      ceoAgent: {
        id: 'agent-ceo',
        canonicalAgentId: 'canonical-ceo',
        name: 'Chief Executive Officer',
        role: 'ceo',
        assignedTeamIds: [],
        lastActiveAt: 1000,
        status: 'idle',
      },
      lastActiveAt: 1000,
      status: 'idle',
    },
    departments: [
      {
        id: 'dept-1',
        name: 'Marketing',
        parentDepartmentId: null,
        workspacePath: '/root/marketing',
        departmentCeoAgent: {
          id: 'dept-head-1',
          canonicalAgentId: 'c-dept-head-1',
          name: 'Marketing Head',
          role: 'department_head',
          assignedTeamIds: [],
          lastActiveAt: 1000,
          status: 'idle',
        },
        teams: [
          {
            id: 'team-1',
            departmentId: 'dept-1',
            name: 'Content Team',
            teamLeadAgent: {
              id: 'lead-1',
              canonicalAgentId: 'c-lead-1',
              name: 'Content Lead',
              role: 'team_lead',
              assignedTeamIds: ['team-1'],
              lastActiveAt: 1000,
              status: 'idle',
            },
            specialistMembers: [{ ...member1 }],
            lastActiveAt: 1000,
            status: 'idle',
          },
        ],
      },
      {
        id: 'dept-2',
        name: 'Finance',
        parentDepartmentId: null,
        workspacePath: '/root/finance',
        departmentCeoAgent: {
          id: 'dept-head-2',
          canonicalAgentId: 'c-dept-head-2',
          name: 'Finance Head',
          role: 'department_head',
          assignedTeamIds: [],
          lastActiveAt: 1000,
          status: 'idle',
        },
        teams: [
          {
            id: 'team-2',
            departmentId: 'dept-2',
            name: 'Finance Team',
            teamLeadAgent: {
              id: 'lead-2',
              canonicalAgentId: 'c-lead-2',
              name: 'Finance Lead',
              role: 'team_lead',
              assignedTeamIds: ['team-2'],
              lastActiveAt: 1000,
              status: 'idle',
            },
            specialistMembers: [{ ...otherDeptMember }],
            lastActiveAt: 1000,
            status: 'idle',
          },
        ],
      },
    ],
    lastUpdated: 1000,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    setOrgStoreSnapshot({
      members: [{ ...member1 }, { ...otherDeptMember }],
      hierarchy: buildHierarchy(),
      projects: [],
    });
  });

  it('updates an existing member skills and systemPrompt across members and team hierarchy', async () => {
    const res = await executeOrgToolInStore(
      'update_member',
      {
        memberId: 'm-1',
        addSkills: ['seo-writing', 'Blog-Writing'],
        removeSkills: ['nonexistent'],
        systemPrompt: 'Write clear, SEO-friendly blog posts.',
        model: 'gemini-2.5-pro',
      },
      { role: 'department_head', deptId: 'dept-1' }
    );

    expect(res.updated).toBe(true);
    expect(res.skills).toEqual(['blog-writing', 'seo-writing']);
    expect(res.systemPrompt).toBe('Write clear, SEO-friendly blog posts.');
    expect(res.model).toEqual({ modelId: 'gemini-2.5-pro' });

    const snap = getOrgStoreSnapshot();
    const updatedInPool = snap.members.find((m) => m.id === 'm-1');
    const updatedInTeam = snap.hierarchy.departments[0].teams[0].specialistMembers.find((m) => m.id === 'm-1');
    expect(updatedInPool?.skills).toEqual(['blog-writing', 'seo-writing']);
    expect(updatedInTeam?.skills).toEqual(['blog-writing', 'seo-writing']);
    expect(updatedInTeam?.systemPrompt).toBe('Write clear, SEO-friendly blog posts.');
  });

  it('blocks department_head from updating a member in another department', async () => {
    const res = await executeOrgToolInStore(
      'update_member',
      { memberId: 'm-2', addSkills: ['hack'] },
      { role: 'department_head', deptId: 'dept-1' }
    );
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Access denied/i);
  });

  it('imports skills from cloned GitHub path and attaches them to a target member', async () => {
    const res = await executeOrgToolInStore(
      'import_github_skills',
      {
        repoUrl: 'https://github.com/anthropics/skills.git',
        localSkillPath: '/tmp/aionui-gh-skill-123',
        memberId: 'Content Writer',
      },
      { role: 'department_head', deptId: 'dept-1' }
    );

    expect(mockImportSkills).toHaveBeenCalledWith({ skill_path: '/tmp/aionui-gh-skill-123' });
    expect(res.importedSkills).toEqual(['copywriting', 'seo-audit']);
    expect(res.assignedToMember?.id).toBe('m-1');
    expect(res.assignedToMember?.skills).toEqual(['blog-writing', 'copywriting', 'seo-audit']);
  });
});
