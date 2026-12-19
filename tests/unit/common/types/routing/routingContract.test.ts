/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 4 routing contract unit tests.
 * Covers direct team, department-led, and CEO-default resolution.
 */

import { describe, it, expect } from 'vitest';
import {
  resolveOrgRouting,
  createDirectTeamContract,
  createDepartmentLedContract,
  createCeoDefaultContract,
  type OrgRoutingState,
  type OrgHierarchy,
  type OrgProject,
} from '@/common/types/routing/routingContract';

function makeHierarchy(): OrgHierarchy {
  return {
    rootCeo: { id: 'ceo-1', name: 'Root CEO', role: 'root_ceo', createdAt: Date.now() },
    departments: [
      {
        id: 'dept-eng',
        name: 'Engineering',
        description: '',
        departmentCeoAgent: { id: 'ceo-eng', name: 'Eng CEO', assistantId: 'assist-eng', createdAt: Date.now() },
        teams: [
          {
            id: 'team-fe',
            name: 'Frontend',
            status: 'active',
            backendTeamId: 'be-team-fe',
            linkedProjectId: 'proj-fe',
            departmentId: 'dept-eng',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
          {
            id: 'team-be',
            name: 'Backend',
            status: 'active',
            backendTeamId: 'be-team-be',
            linkedProjectId: 'proj-be',
            departmentId: 'dept-eng',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 'dept-mkt',
        name: 'Marketing',
        description: '',
        departmentCeoAgent: { id: 'ceo-mkt', name: 'Mkt CEO', assistantId: 'assist-mkt', createdAt: Date.now() },
        teams: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ],
    lastUpdated: Date.now(),
  };
}

function makeProjects(): OrgProject[] {
  return [
    {
      id: 'proj-fe',
      name: 'Frontend Project',
      departmentId: 'dept-eng',
      status: 'active',
      path: '/proj/fe',
      workspacePath: '/proj/fe',
      backendTeamId: 'be-team-fe',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
    {
      id: 'proj-be',
      name: 'Backend Project',
      departmentId: 'dept-eng',
      status: 'active',
      path: '/proj/be',
      workspacePath: '/proj/be',
      backendTeamId: 'be-team-be',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
  ];
}

const state: OrgRoutingState = {
  hierarchy: makeHierarchy(),
  projects: makeProjects(),
};

describe('resolveOrgRouting', () => {
  it('resolves direct team contract to the named team', () => {
    const contract = createDirectTeamContract('team-fe');
    const resolution = resolveOrgRouting(state, contract);
    expect(resolution.kind).toBe('team');
    expect(resolution.teamId).toBe('team-fe');
    expect(resolution.departmentId).toBe('dept-eng');
    expect(resolution.projectId).toBe('proj-fe');
    expect(resolution.mode).toBe('direct');
  });

  it('throws on unknown team for direct contract', () => {
    const contract = createDirectTeamContract('team-unknown');
    expect(() => resolveOrgRouting(state, contract)).toThrow('Unknown team: team-unknown');
  });

  it('resolves direct department contract to department head', () => {
    const contract = {
      policy: { mode: 'direct' as const, target: { kind: 'department' as const, departmentId: 'dept-eng' } },
    };
    const resolution = resolveOrgRouting(state, contract);
    expect(resolution.kind).toBe('member');
    expect(resolution.memberId).toBe('ceo-eng');
    expect(resolution.departmentId).toBe('dept-eng');
    expect(resolution.mode).toBe('direct');
  });

  it('resolves direct project contract to project', () => {
    const contract = {
      policy: { mode: 'direct' as const, target: { kind: 'project' as const, projectId: 'proj-fe' } },
    };
    const resolution = resolveOrgRouting(state, contract);
    expect(resolution.kind).toBe('project');
    expect(resolution.projectId).toBe('proj-fe');
    expect(resolution.departmentId).toBe('dept-eng');
    expect(resolution.mode).toBe('direct');
  });

  it('department-led picks first active team when preferTeamId not specified', () => {
    const contract = createDepartmentLedContract('dept-eng');
    const resolution = resolveOrgRouting(state, contract);
    expect(resolution.kind).toBe('team');
    expect(resolution.teamId).toBe('team-fe');
    expect(resolution.mode).toBe('department-led');
  });

  it('department-led honors preferTeamId when it belongs to department', () => {
    const contract = createDepartmentLedContract('dept-eng', 'team-be');
    const resolution = resolveOrgRouting(state, contract);
    expect(resolution.kind).toBe('team');
    expect(resolution.teamId).toBe('team-be');
    expect(resolution.mode).toBe('department-led');
  });

  it('department-led ignores preferTeamId from another department', () => {
    const contract = createDepartmentLedContract('dept-eng', 'team-unknown');
    const resolution = resolveOrgRouting(state, contract);
    expect(resolution.kind).toBe('team');
    expect(resolution.teamId).toBe('team-fe');
    expect(resolution.mode).toBe('department-led');
  });

  it('department-led falls back to department head when no active teams', () => {
    const contract = createDepartmentLedContract('dept-mkt');
    const resolution = resolveOrgRouting(state, contract);
    expect(resolution.kind).toBe('member');
    expect(resolution.memberId).toBe('ceo-mkt');
    expect(resolution.departmentId).toBe('dept-mkt');
    expect(resolution.mode).toBe('department-led');
  });

  it('ceo-default returns department head', () => {
    const contract = createCeoDefaultContract('dept-eng');
    const resolution = resolveOrgRouting(state, contract);
    expect(resolution.kind).toBe('member');
    expect(resolution.memberId).toBe('ceo-eng');
    expect(resolution.departmentId).toBe('dept-eng');
    expect(resolution.mode).toBe('ceo-default');
  });

  it('throws on unknown department for ceo-default', () => {
    const contract = createCeoDefaultContract('dept-unknown');
    expect(() => resolveOrgRouting(state, contract)).toThrow('Unknown department: dept-unknown');
  });
});
