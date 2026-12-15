/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { OrgAgentMember, OrgDepartmentNode, OrgHierarchy, OrgProject } from '@/types/organization';
import { computeOrgStatusPropagation } from '@/renderer/pages/organization/utils/orgStatusPropagation';
import { isRootCeoConversation, resolveCeoWorkContext } from '@/renderer/pages/organization/utils/openOrgChat';

const agent = (id: string, name: string): OrgAgentMember => ({
  id,
  name,
  role: 'ceo',
  status: 'idle',
  assignedTeamIds: [],
  lastActiveAt: null,
});

const dept = (id: string, name: string, workspacePath?: string): OrgDepartmentNode => ({
  id,
  name,
  parentDepartmentId: null,
  departmentCeoAgent: agent(`${id}-ceo`, `${name} Head`),
  teams: [],
  linkedProjects: [],
  lastActiveAt: null,
  status: 'idle',
  ...(workspacePath ? { workspacePath } : {}),
});

const hierarchy: OrgHierarchy = {
  rootCeo: {
    id: 'root-ceo',
    name: 'Root CEO',
    parentId: null,
    ceoAgent: agent('root-ceo-agent', 'Root'),
    lastActiveAt: null,
    status: 'idle',
  },
  departments: [dept('dept-web', 'Web'), dept('dept-ops', 'Operations')],
  lastUpdated: 0,
};

const projects: OrgProject[] = [
  {
    id: 'proj-shiraj',
    name: 'Shiraj Life Website',
    departmentId: 'dept-web',
    teamIds: [],
    status: 'active',
    workspacePath: 'C:/work/shirajlife',
  },
  { id: 'proj-browser', name: 'AI Browser', departmentId: 'dept-web', teamIds: [], status: 'active' },
];

describe('resolveCeoWorkContext', () => {
  it('matches an explicitly named project', () => {
    expect(resolveCeoWorkContext({ prompt: 'Polish the Shiraj Life Website hero', hierarchy, projects })).toEqual({
      departmentId: 'dept-web',
      projectId: 'proj-shiraj',
    });
  });

  it('matches a registered workspace path', () => {
    expect(resolveCeoWorkContext({ prompt: 'fix the nav in C:/work/shirajlife/src', hierarchy, projects })).toEqual({
      departmentId: 'dept-web',
      projectId: 'proj-shiraj',
    });
  });

  it('links only the department when no project is named', () => {
    expect(resolveCeoWorkContext({ prompt: 'check in with Operations', hierarchy, projects })).toEqual({
      departmentId: 'dept-ops',
    });
  });

  it('switches projects mid-conversation when the prompt changes', () => {
    const resume = { departmentId: 'dept-web', projectId: 'proj-shiraj' };
    expect(resolveCeoWorkContext({ prompt: 'now work on AI Browser', hierarchy, projects, resume })).toEqual({
      departmentId: 'dept-web',
      projectId: 'proj-browser',
    });
  });

  it('keeps the previous link for a resume prompt with no new match', () => {
    const resume = { departmentId: 'dept-web', projectId: 'proj-shiraj' };
    expect(resolveCeoWorkContext({ prompt: 'Resume', hierarchy, projects, resume })).toEqual(resume);
  });

  it('returns nothing when nothing matches', () => {
    expect(resolveCeoWorkContext({ prompt: 'say hello', hierarchy, projects })).toBeUndefined();
  });

  it('never sets projectId on the conversation (CEO stays CEO)', () => {
    expect(
      isRootCeoConversation({
        id: 'c',
        title: 't',
        type: 'ceo_directive',
        sourceNodeId: 'root-ceo',
        targetNodeId: 'root-ceo',
        timestamp: 0,
        messages: [],
        linkedDepartmentId: 'dept-web',
        linkedProjectId: 'proj-shiraj',
      })
    ).toBe(true);
  });
});

describe('computeOrgStatusPropagation with linked CEO runs', () => {
  it('lights the linked department when a CEO run is working', () => {
    const result = computeOrgStatusPropagation(hierarchy, projects, {}, [{ departmentId: 'dept-web' }]);
    expect(result.workingNodeIds.has('dept-web')).toBe(true);
    expect(result.workingEdgeIds.has('edge-root-ceo->dept-web')).toBe(true);
  });

  it('lights the linked project as the union of concurrent runs', () => {
    const result = computeOrgStatusPropagation(hierarchy, projects, {}, [
      { departmentId: 'dept-web', projectId: 'proj-shiraj' },
      { departmentId: 'dept-ops' },
    ]);
    expect(result.workingNodeIds.has('project-proj-shiraj')).toBe(true);
    expect(result.workingNodeIds.has('dept-ops')).toBe(true);
  });

  it('leaves the department idle once no linked run is working', () => {
    const result = computeOrgStatusPropagation(hierarchy, projects, {}, []);
    expect(result.workingNodeIds.has('dept-web')).toBe(false);
  });
});
