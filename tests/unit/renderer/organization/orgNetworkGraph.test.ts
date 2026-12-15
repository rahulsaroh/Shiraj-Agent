/** @license Copyright 2025 AionUi (aionui.com) SPDX-License-Identifier: Apache-2.0 */
import { describe, expect, it } from 'vitest';
import {
  buildNetworkGraph,
  computeOrgNetworkActivity,
  filterNetworkGraph,
  networkConversationWork,
} from '@renderer/pages/organization/utils/orgNetworkGraph';
import type {
  OrgAgentMember,
  OrgConversation,
  OrgDepartmentNode,
  OrgHierarchy,
  OrgProject,
  OrgTeamNode,
} from '@/types/organization';
import { buildDenseOrgFixture } from '../../../e2e/cases/visual/fixtures/denseOrgFixture';

const member = (id: string, name = id, reportsToMemberId?: string): OrgAgentMember => ({
  id,
  canonicalAgentId: `canonical-${id}`,
  name,
  role: 'specialist',
  reportsToMemberId,
  assignedTeamIds: [],
  lastActiveAt: null,
  status: 'idle',
});
const team = (id: string, members: OrgAgentMember[]): OrgTeamNode => ({
  id,
  name: id,
  teamLeadAgent: members[0] ?? member('lead'),
  specialistMembers: members.slice(1),
  members,
});
const department = (teams: OrgTeamNode[]): OrgDepartmentNode => ({
  id: 'dept',
  name: 'Engineering',
  departmentCeoAgent: member('lead'),
  teams,
});
const hierarchy = (departments: OrgDepartmentNode[]): OrgHierarchy => ({
  rootCeo: { id: 'root', name: 'Root CEO', ceoAgent: member('ceo'), agentIds: [], context: {} },
  departments,
});

describe('orgNetworkGraph', () => {
  it('includes every entity once and deduplicates shared teammates', () => {
    const shared = member('shared', 'Shared');
    shared.assignedTeamIds = ['team-a', 'team-b'];
    const graph = buildNetworkGraph(
      hierarchy([department([team('team-a', [shared]), team('team-b', [shared])])]),
      [
        {
          id: 'project',
          name: 'Project',
          departmentId: 'dept',
          projectCeoAgentId: 'lead',
          teamIds: ['team-b'],
          memberIds: ['shared'],
          status: 'active',
        } as OrgProject,
      ],
      [member('ceo'), member('lead'), shared]
    );
    expect(graph.nodes.filter(({ kind }) => kind === 'member')).toHaveLength(2);
    expect(graph.nodes.filter(({ kind }) => kind === 'project')).toHaveLength(1);
    expect(graph.nodes.filter(({ kind }) => kind === 'team')).toHaveLength(2);
    expect(graph.edges.filter(({ target }) => target === 'member:shared')).toHaveLength(3);
    expect(new Set(graph.nodes.map(({ id }) => id)).size).toBe(graph.nodes.length);
    expect(
      buildNetworkGraph(
        hierarchy([department([team('team-a', [shared]), team('team-b', [shared])])]),
        [],
        [member('ceo'), member('lead'), shared]
      )
    ).toEqual(
      buildNetworkGraph(
        hierarchy([department([team('team-a', [shared]), team('team-b', [shared])])]),
        [],
        [member('ceo'), member('lead'), shared]
      )
    );
  });

  it('keeps distinct teammates who use the same assistant and resolves their exact IDs', () => {
    const first = { ...member('first'), canonicalAgentId: 'assistant', backendSlotId: 'slot-one' };
    const second = { ...member('second', 'Second', 'first'), canonicalAgentId: 'assistant', backendSlotId: 'slot-two' };
    const graph = buildNetworkGraph(hierarchy([department([team('team-a', [first, second])])]), [], [first, second]);

    expect(graph.nodes.filter(({ entityId }) => entityId === 'first' || entityId === 'second')).toHaveLength(2);
    expect(graph.edges).toContainEqual(
      expect.objectContaining({ source: 'member:first', target: 'member:second', kind: 'reporting' })
    );
  });

  it('places a shared teammate by their smaller team while keeping both links', () => {
    const shared = member('shared');
    const graph = buildNetworkGraph(
      hierarchy([department([team('large', [shared, member('other')]), team('small', [shared])])]),
      [],
      []
    );
    expect(graph.nodes.find(({ id }) => id === 'member:shared')?.groupId).toBe('team:small');
    expect(graph.edges.filter(({ target }) => target === 'member:shared')).toHaveLength(2);
  });

  it('layers departments, project teams, subteams, and their teammates around the CEO', () => {
    const subTeam = team('sub', [member('specialist')]);
    const division = department([
      { ...team('delivery', [member('coordinator')]), subTeams: [subTeam] },
      team('ops', []),
    ]);
    const project = { id: 'project', name: 'Project', departmentId: division.id, teamIds: ['delivery'] } as OrgProject;
    const graph = buildNetworkGraph(hierarchy([division, { ...department([]), id: 'other' }]), [project], []);
    const radius = (id: string) => {
      const { x, y } = graph.nodes.find((node) => node.id === id)!.position;
      return Math.hypot(x, y);
    };
    const branch = ['ceo', 'department:dept', 'project:project', 'team:delivery', 'team:sub', 'member:specialist'].map(
      radius
    );
    expect(branch[0]).toBe(0);
    expect(branch.every((value, index) => index === 0 || value > branch[index - 1])).toBe(true);
    expect(radius('department:other')).toBeCloseTo(radius('department:dept'));
    expect(radius('team:ops')).toBeCloseTo(radius('project:project'));
  });

  it('keeps a dense graph compact and computes its layout within an interactive budget', () => {
    const fixture = buildDenseOrgFixture();
    const start = performance.now();
    const graph = buildNetworkGraph(fixture.hierarchy, fixture.projects, []);
    const elapsed = performance.now() - start;
    const extent = (axis: 'x' | 'y') => {
      const values = graph.nodes.map(({ position }) => position[axis]);
      return Math.max(...values) - Math.min(...values);
    };

    expect(graph.nodes.length).toBeGreaterThan(1_300);
    expect(Math.max(extent('x'), extent('y'))).toBeLessThan(5_400);
    expect(elapsed).toBeLessThan(150);
  });

  it('retains missing references as separate nodes and terminates cyclic parents', () => {
    const dept = department([]);
    dept.id = 'a';
    dept.parentDepartmentId = 'a';
    const ceo = member('ceo');
    ceo.reportsToMemberId = 'ceo';
    const graph = buildNetworkGraph(hierarchy([dept]), [], [ceo, member('lead')]);
    expect(graph.edges.some(({ kind }) => kind === 'reporting')).toBe(false);
    expect(graph.nodes.map(({ id }) => id)).toContain('department:a');
  });

  it('filters types with structural context, hides reporting links, and collapses branches', () => {
    const lead = member('lead');
    lead.reportsToMemberId = 'ceo';
    const graph = buildNetworkGraph(
      hierarchy([department([team('team-a', [member('shared', 'Shared')])])]),
      [],
      [member('ceo'), lead, member('shared')]
    );
    expect(
      filterNetworkGraph(graph, 'team', '', false, new Set())
        .nodes.map(({ kind }) => kind)
        .toSorted()
    ).toEqual(['ceo', 'department', 'team']);
    expect(
      filterNetworkGraph(graph, 'all', 'Shared', false, new Set())
        .nodes.map(({ id }) => id)
        .toSorted()
    ).toEqual(['ceo', 'department:dept', 'member:shared', 'team:team-a']);
    expect(
      filterNetworkGraph(graph, 'all', '', false, new Set(['department:dept']))
        .nodes.map(({ id }) => id)
        .toSorted()
    ).toEqual(['ceo', 'department:dept']);
    expect(graph.edges.some(({ kind }) => kind === 'reporting')).toBe(true);
    expect(filterNetworkGraph(graph, 'all', '', false, new Set()).edges.every(({ kind }) => kind !== 'reporting')).toBe(
      true
    );
  });
});

const employee = (id: string) => ({
  id,
  name: id,
  canonicalAgentId: id,
  role: 'specialist' as const,
  assignedTeamIds: [],
  lastActiveAt: null,
  status: 'idle' as const,
});
const shared = employee('shared');
const makeTeam = (id: string): OrgTeamNode => ({
  id,
  name: id,
  teamLeadAgent: employee(`lead-${id}`),
  specialistMembers: [shared],
});
const activityHierarchy: OrgHierarchy = {
  rootCeo: { id: 'root', name: 'Root', ceoAgent: employee('root-agent'), agentIds: [], context: {} },
  departments: [
    {
      id: 'dept',
      name: 'Dept',
      departmentCeoAgent: employee('head'),
      teams: [{ ...makeTeam('lead'), subTeams: [makeTeam('child')] }, makeTeam('other')],
    },
  ],
};
const projects = [{ id: 'project', departmentId: 'dept', name: 'Project', teamIds: ['lead'] } as OrgProject];
const graph = buildNetworkGraph(activityHierarchy, projects, []);

describe('radial network activity', () => {
  it('lights only the CEO until there is a recorded link', () => {
    const conversation = { type: 'ceo_directive', title: 'Tell Dept to do this' } as OrgConversation;
    const activity = computeOrgNetworkActivity(graph, [networkConversationWork(conversation)]);
    expect([...activity.marks]).toEqual([['ceo', 'running']]);
    expect(activity.edges.size).toBe(0);
  });

  it('traces a recorded assignment through its subteam and project', () => {
    const activity = computeOrgNetworkActivity(graph, [
      { entityId: 'shared', teamId: 'child', projectId: 'project', status: 'working' },
    ]);
    expect([...activity.marks]).toEqual([
      ['member:shared', 'running'],
      ['team:child', 'branch'],
      ['team:lead', 'branch'],
      ['project:project', 'branch'],
      ['department:dept', 'branch'],
      ['ceo', 'branch'],
    ]);
    expect(activity.edges.size).toBe(5);
  });

  it('leaves competing teams dim if the shared teammate has no run context', () => {
    expect([...computeOrgNetworkActivity(graph, [{ entityId: 'shared', status: 'working' }]).marks]).toEqual([
      ['member:shared', 'running'],
    ]);
  });

  it('leaves a branch marker on the visible parent when its working subteam is collapsed', () => {
    const activity = computeOrgNetworkActivity(graph, [{ entityId: 'child', status: 'working' }]);
    const visible = filterNetworkGraph(graph, 'all', '', false, new Set(['team:lead']));
    expect(visible.nodes.some(({ id }) => id === 'team:child')).toBe(false);
    expect(activity.marks.get('team:lead')).toBe('branch');
  });

  it('keeps the shared ancestor lit when either of two simultaneous runs finishes', () => {
    const records = [
      { entityId: 'child', status: 'working' as const },
      { entityId: 'other', status: 'working' as const },
    ];
    expect(computeOrgNetworkActivity(graph, records).marks.get('ceo')).toBe('branch');
    for (const record of records) expect(computeOrgNetworkActivity(graph, [record]).marks.get('ceo')).toBe('branch');
    expect(computeOrgNetworkActivity(graph, []).marks.size).toBe(0);
  });

  it('keeps queued and blocked destinations distinct from working paths', () => {
    const activity = computeOrgNetworkActivity(graph, [
      { entityId: 'child', status: 'queued_next' },
      { entityId: 'other', status: 'error' },
    ]);
    expect([...activity.marks]).toEqual([
      ['team:child', 'queued'],
      ['team:other', 'blocked'],
    ]);
    expect(activity.edges.size).toBe(0);
  });
});
