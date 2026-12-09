/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  MAX_TEAM_DEPTH,
  type OrgAgentMember,
  type OrgDepartmentNode,
  type OrgHierarchy,
  type OrgProject,
  type OrgTeamNode,
} from '@/types/organization';
import {
  applyTransferTeam,
  createTeamShell,
  findTeamInHierarchy,
  flattenTeams,
  getTeamDepth,
  getTeamSubtreeHeight,
  insertSubTeamInTree,
  removeTeamFromTree,
  updateTeamInHierarchy,
  wouldCreateTeamCycle,
} from '@/renderer/pages/organization/utils/orgCoherence';
import {
  migrateOrgStorageV2,
  normalizeTeamTree,
  ORG_STORAGE_VERSION,
} from '@/renderer/pages/organization/utils/orgMigration';
import {
  listDepartmentTeamMembers,
  listOrganizationTeammates,
  listProjectTeamMembers,
} from '@/renderer/pages/organization/utils/orgRoster';
import { buildOrgDirectory, renderOrgDirectoryMarkdown } from '@/renderer/pages/organization/utils/orgDirectory';

const now = 1_700_000_000_000;

function makeMember(id: string, name: string, teamId: string): OrgAgentMember {
  return {
    id,
    canonicalAgentId: `canonical-${id}`,
    name,
    role: 'specialist',
    title: 'Specialist',
    assignedTeamIds: [teamId],
    lastActiveAt: now,
    status: 'idle',
  };
}

function makeTeam(
  departmentId: string,
  id: string,
  name: string,
  parentTeamId: string | null = null,
  subTeams: OrgTeamNode[] = [],
  specialistMembers: OrgAgentMember[] = []
): OrgTeamNode {
  return {
    id,
    departmentId,
    parentTeamId,
    name,
    teamLeadAgent: {
      id: `lead-${id}`,
      canonicalAgentId: `canonical-lead-${id}`,
      name: `${name} Lead`,
      title: 'Team Lead',
      role: 'team_lead',
      assignedTeamIds: [id],
      lastActiveAt: now,
      status: 'idle',
    },
    specialistMembers,
    subTeams,
    lastActiveAt: now,
    status: 'idle',
  };
}

function makeDepartment(id: string, name: string, teams: OrgTeamNode[]): OrgDepartmentNode {
  return {
    id,
    name,
    parentDepartmentId: 'root-ceo',
    departmentCeoAgent: {
      id: `head-${id}`,
      canonicalAgentId: `canonical-head-${id}`,
      name: `${name} Head`,
      title: 'Department Head',
      role: 'department_head',
      assignedTeamIds: [],
      lastActiveAt: now,
      status: 'idle',
    },
    teams,
    linkedProjects: [],
    lastActiveAt: now,
    status: 'idle',
  };
}

function makeHierarchy(departments: OrgDepartmentNode[]): OrgHierarchy {
  return {
    rootCeo: {
      id: 'root-ceo',
      name: 'Root',
      parentId: null,
      ceoAgent: {
        id: 'root-ceo-agent',
        canonicalAgentId: 'canonical-root-ceo',
        name: 'Root CEO',
        title: 'CEO',
        role: 'ceo',
        assignedTeamIds: [],
        lastActiveAt: now,
        status: 'idle',
      },
      lastActiveAt: now,
      status: 'idle',
    },
    departments,
    lastUpdated: now,
  };
}

function buildFiveLevelTree(deptId = 'dept-1'): OrgTeamNode {
  const l5 = makeTeam(deptId, 'team-l5', 'Level 5 Team', 'team-l4', [], [makeMember('spec-l5', 'Spec L5', 'team-l5')]);
  const l4 = makeTeam(deptId, 'team-l4', 'Level 4 Team', 'team-l3', [l5]);
  const l3 = makeTeam(
    deptId,
    'team-l3',
    'Level 3 Team',
    'team-l2',
    [l4],
    [makeMember('spec-l3', 'Spec L3', 'team-l3')]
  );
  const l2 = makeTeam(deptId, 'team-l2', 'Level 2 Team', 'team-l1', [l3]);
  return makeTeam(deptId, 'team-l1', 'Level 1 Team', null, [l2], [makeMember('spec-l1', 'Spec L1', 'team-l1')]);
}

describe('nested sub-teams', () => {
  it('enforces MAX_TEAM_DEPTH = 5 and computes depths and subtree heights', () => {
    expect(MAX_TEAM_DEPTH).toBe(5);
    const l1 = buildFiveLevelTree();
    const hierarchy = makeHierarchy([makeDepartment('dept-1', 'Engineering', [l1])]);

    expect(getTeamDepth(hierarchy, 'team-l1')).toBe(1);
    expect(getTeamDepth(hierarchy, 'team-l2')).toBe(2);
    expect(getTeamDepth(hierarchy, 'team-l3')).toBe(3);
    expect(getTeamDepth(hierarchy, 'team-l4')).toBe(4);
    expect(getTeamDepth(hierarchy, 'team-l5')).toBe(5);
    expect(getTeamDepth(hierarchy, 'missing')).toBeUndefined();

    expect(getTeamSubtreeHeight(l1)).toBe(5);
    expect(flattenTeams([l1]).map((t) => t.id)).toEqual(['team-l1', 'team-l2', 'team-l3', 'team-l4', 'team-l5']);
  });

  it('rejects reparenting that would exceed depth 5 and allows valid reparenting up to depth 5', () => {
    const l1 = buildFiveLevelTree('dept-1');
    const otherRoot = makeTeam('dept-1', 'team-other', 'Other Team');
    const leaf = makeTeam('dept-1', 'team-leaf', 'Leaf Team');
    const hierarchy = makeHierarchy([makeDepartment('dept-1', 'Engineering', [l1, otherRoot, leaf])]);

    // Moving leaf (height 1) under team-l5 (depth 5) would put it at depth 6 -> rejected
    const rejectL6 = applyTransferTeam({
      hierarchy,
      projects: [],
      members: [],
      conversations: [],
      cronJobs: [],
      teamId: 'team-leaf',
      targetDepartmentId: 'dept-1',
      targetParentTeamId: 'team-l5',
    });
    expect(rejectL6.ok).toBe(false);

    // Moving leaf (height 1) under team-l4 (depth 4) puts it at depth 5 -> allowed
    const allowL5 = applyTransferTeam({
      hierarchy,
      projects: [],
      members: [],
      conversations: [],
      cronJobs: [],
      teamId: 'team-leaf',
      targetDepartmentId: 'dept-1',
      targetParentTeamId: 'team-l4',
    });
    expect(allowL5.ok).toBe(true);
    if (allowL5.ok) {
      expect(getTeamDepth(allowL5.hierarchy, 'team-leaf')).toBe(5);
      expect(allowL5.team.parentTeamId).toBe('team-l4');
    }

    // Moving a 2-level subtree (team-l4 -> team-l5, height 2) under team-l4? Wait: under another L4 -> depth 6 -> rejected
    const l4Branch = findTeamInHierarchy(hierarchy, 'team-l4')!.team;
    expect(getTeamSubtreeHeight(l4Branch)).toBe(2);
  });

  it('prevents cycles when reparenting a team under itself or a descendant', () => {
    const l1 = buildFiveLevelTree();
    const hierarchy = makeHierarchy([makeDepartment('dept-1', 'Engineering', [l1])]);

    expect(wouldCreateTeamCycle(hierarchy, 'team-l2', 'team-l2')).toBe(true);
    expect(wouldCreateTeamCycle(hierarchy, 'team-l2', 'team-l5')).toBe(true);
    expect(wouldCreateTeamCycle(hierarchy, 'team-l3', 'team-l1')).toBe(false);

    const selfCycle = applyTransferTeam({
      hierarchy,
      projects: [],
      members: [],
      conversations: [],
      cronJobs: [],
      teamId: 'team-l2',
      targetDepartmentId: 'dept-1',
      targetParentTeamId: 'team-l4',
    });
    expect(selfCycle.ok).toBe(false);
  });

  it('updates, inserts, and removes nested teams recursively', () => {
    const l1 = buildFiveLevelTree();
    let hierarchy = makeHierarchy([makeDepartment('dept-1', 'Engineering', [l1])]);

    hierarchy = updateTeamInHierarchy(hierarchy, 'team-l5', { name: 'Renamed L5' });
    expect(findTeamInHierarchy(hierarchy, 'team-l5')?.team.name).toBe('Renamed L5');

    const newChild = createTeamShell('dept-1', 'Extra L5', undefined, 'team-l4');
    const inserted = insertSubTeamInTree(hierarchy.departments[0].teams, 'team-l4', newChild);
    expect(flattenTeams(inserted).some((t) => t.id === newChild.id)).toBe(true);

    const removed = removeTeamFromTree(inserted, 'team-l3');
    expect(removed.removed?.id).toBe('team-l3');
    expect(flattenTeams(removed.teams).map((t) => t.id)).toEqual(['team-l1', 'team-l2']);
  });

  it('looks up members recursively across nested teams', () => {
    const l1 = buildFiveLevelTree('dept-1');
    const dept = makeDepartment('dept-1', 'Engineering', [l1]);

    const deptMembers = listDepartmentTeamMembers(dept);
    const ids = deptMembers.map((m) => m.id);
    expect(ids).toContain('spec-l1');
    expect(ids).toContain('spec-l3');
    expect(ids).toContain('spec-l5');
    expect(ids).toContain('lead-team-l5');

    const allTeammates = listOrganizationTeammates([dept], []);
    expect(allTeammates.some((m) => m.id === 'spec-l5')).toBe(true);

    const project: OrgProject = {
      id: 'proj-1',
      name: 'Deep Project',
      departmentId: 'dept-1',
      teamIds: ['team-l5'],
      status: 'active',
    };
    const projectMembers = listProjectTeamMembers(project, dept, allTeammates);
    expect(projectMembers.map((m) => m.id)).toContain('spec-l5');
  });

  it('migrates legacy flat teams without breaking existing stored orgs', () => {
    const legacyTeam: OrgTeamNode = {
      id: 'team-legacy',
      departmentId: 'dept-1',
      name: 'Legacy Flat Team',
      teamLeadAgent: {
        id: 'lead-legacy',
        canonicalAgentId: 'canonical-lead-legacy',
        name: 'Legacy Lead',
        role: 'team_lead',
        assignedTeamIds: ['team-legacy'],
        lastActiveAt: now,
        status: 'idle',
      },
      specialistMembers: [],
      lastActiveAt: now,
      status: 'idle',
    };
    const normalized = normalizeTeamTree([legacyTeam]);
    expect(normalized[0].parentTeamId).toBeNull();
    expect(normalized[0].subTeams).toEqual([]);

    const hierarchy = makeHierarchy([makeDepartment('dept-1', 'Engineering', [legacyTeam])]);
    const result = migrateOrgStorageV2(hierarchy, [], [], 8);
    expect(result.migrated).toBe(true);
    expect(result.hierarchy.departments[0].teams[0].parentTeamId).toBeNull();
    expect(result.hierarchy.departments[0].teams[0].subTeams).toEqual([]);
    expect(ORG_STORAGE_VERSION).toBeGreaterThanOrEqual(9);
  });

  it('renders indented nested teams in the organization directory markdown', () => {
    const l1 = buildFiveLevelTree('dept-1');
    const hierarchy = makeHierarchy([makeDepartment('dept-1', 'Engineering', [l1])]);
    const doc = buildOrgDirectory({ hierarchy, projects: [], members: [] });
    const markdown = renderOrgDirectoryMarkdown(doc);

    expect(markdown).toContain('  - Level 1 Team (id: team-l1)');
    expect(markdown).toContain('    - Level 2 Team (id: team-l2)');
    expect(markdown).toContain('      - Level 3 Team (id: team-l3)');
    expect(markdown).toContain('        - Level 4 Team (id: team-l4)');
    expect(markdown).toContain('          - Level 5 Team (id: team-l5)');
  });
});
