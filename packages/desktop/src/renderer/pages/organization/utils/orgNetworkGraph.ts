/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OrgAgentMember, OrgConversation, OrgHierarchy, OrgProject, OrgTeamNode } from '@/types/organization';

export type NetworkEntityKind = 'ceo' | 'department' | 'project' | 'team' | 'member';
export type NetworkKindFilter = 'all' | Exclude<NetworkEntityKind, 'ceo'>;
export type NetworkEdgeKind = 'hierarchy' | 'membership' | 'assignment' | 'reporting';
type NetworkNode = {
  id: string;
  entityId: string;
  kind: NetworkEntityKind;
  label: string;
  parent?: string;
  departmentId?: string;
  groupId?: string;
  layoutParent?: string;
  position: { x: number; y: number };
};
type NetworkEdge = { id: string; source: string; target: string; kind: NetworkEdgeKind };
export type NetworkGraph = { nodes: NetworkNode[]; edges: NetworkEdge[] };

const byNodeId = (a: NetworkNode, b: NetworkNode) => a.id.localeCompare(b.id);

function layoutNetwork(nodes: Map<string, NetworkNode>, edges: NetworkEdge[]) {
  const ordered = [...nodes.values()].toSorted(byNodeId);
  for (const node of ordered) {
    const seen = new Set<string>();
    let ancestor: NetworkNode | undefined = node;
    while (ancestor && ancestor.kind !== 'department' && !seen.has(ancestor.id)) {
      seen.add(ancestor.id);
      ancestor = ancestor.parent ? nodes.get(ancestor.parent) : undefined;
    }
    node.departmentId = ancestor?.kind === 'department' ? ancestor.id : undefined;
  }
  const teamSizes = new Map<string, number>();
  for (const { source, kind } of edges) {
    if (kind === 'membership' && nodes.get(source)?.kind === 'team') {
      teamSizes.set(source, (teamSizes.get(source) ?? 0) + 1);
    }
  }
  for (const { source, target, kind } of edges) {
    const teamSize = teamSizes.get(source);
    if (kind !== 'membership' || !teamSize) continue;
    const member = nodes.get(target);
    if (member?.kind !== 'member' || member.departmentId !== nodes.get(source)?.departmentId) continue;
    const previous = member.groupId ?? member.parent;
    const previousSize = teamSizes.get(previous ?? '') ?? Infinity;
    if (teamSize < previousSize || (teamSize === previousSize && source.localeCompare(previous ?? '') < 0)) {
      member.groupId = source;
    }
  }

  const projectsByTarget = new Map<string, Set<string>>();
  for (const { source, target, kind } of edges) {
    if (kind !== 'assignment' || nodes.get(source)?.departmentId !== nodes.get(target)?.departmentId) continue;
    const projects = projectsByTarget.get(target) ?? new Set<string>();
    projects.add(source);
    projectsByTarget.set(target, projects);
  }

  const departments = new Map<string, NetworkNode[]>();
  for (const node of ordered) {
    if (node.kind === 'ceo') continue;
    const clusterId = node.departmentId ?? 'ceo';
    const cluster = departments.get(clusterId) ?? [];
    const parent = node.parent ? nodes.get(node.parent) : undefined;
    const team = node.groupId ?? (parent?.kind === 'team' ? parent.id : undefined);
    const projects = projectsByTarget.get(node.id);
    const project = projects?.size === 1 ? projects.values().next().value : undefined;
    node.layoutParent = node.kind === 'department' ? 'ceo' : (team ?? project ?? clusterId);
    node.groupId = node.kind === 'team' ? node.id : (team ?? project ?? clusterId);
    cluster.push(node);
    departments.set(clusterId, cluster);
  }

  const sectors = [...departments]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([id, members]) => {
      const children = new Map<string, NetworkNode[]>();
      for (const node of members) {
        const key = node.layoutParent ?? 'ceo';
        const siblings = children.get(key) ?? [];
        siblings.push(node);
        children.set(key, siblings);
      }
      const ranks = new Map<number, NetworkNode[]>();
      const visited = new Set<string>();
      const visit = (node: NetworkNode, depth: number) => {
        if (visited.has(node.id)) return;
        visited.add(node.id);
        const layer = node.kind === 'member' ? Math.max(3, depth) : depth;
        const rank = ranks.get(layer) ?? [];
        rank.push(node);
        ranks.set(layer, rank);
        for (const child of children.get(node.id) ?? []) visit(child, layer + 1);
      };
      for (const root of children.get('ceo') ?? []) visit(root, root.kind === 'department' ? 1 : 2);
      for (const node of members) visit(node, 2);
      return { id, ranks, weight: Math.min(2.5, 1 + Math.sqrt(members.length) / 12) };
    });
  const fullCircle = 2 * Math.PI;
  const totalWeight = sectors.reduce((sum, { weight }) => sum + weight, 0);
  let boundary = -Math.PI / 2;
  const wedges = sectors.map((sector) => {
    const span = (sector.weight / totalWeight) * fullCircle;
    const start = boundary + span * 0.08;
    boundary += span;
    return { ...sector, start, span: span * 0.84 };
  });
  const maxDepth = Math.max(0, ...wedges.map(({ ranks }) => Math.max(...ranks.keys())));
  const angles = new Map<string, number>();
  let radius = Math.max(235, sectors.length * 13);
  for (let depth = 1; depth <= maxDepth; depth++) {
    let outerRadius = radius;
    for (const { ranks, start, span } of wedges) {
      const rank = ranks.get(depth) ?? [];
      let offset = 0;
      let lane = radius;
      // Overflow takes more lanes inside its wedge without crowding out adjacent departments.
      while (offset < rank.length) {
        const count = Math.min(rank.length - offset, Math.max(1, Math.floor((lane * span) / 29)));
        const step = Math.min(span / count, 29 / lane);
        let minimum = start + step / 2;
        for (let index = 0; index < count; index++) {
          const node = rank[offset + index];
          const even = start + ((index + 0.5) / count) * span;
          const parentAngle = angles.get(node.layoutParent ?? '');
          const preferred = parentAngle === undefined ? even : parentAngle * 0.6 + even * 0.4;
          const maximum = start + span - step * (count - index - 0.5);
          const angle = Math.max(minimum, Math.min(maximum, preferred));
          angles.set(node.id, angle);
          node.position = { x: lane * Math.cos(angle), y: lane * Math.sin(angle) };
          minimum = angle + step;
        }
        outerRadius = Math.max(outerRadius, lane);
        offset += count;
        lane += 31;
      }
    }
    radius = outerRadius + (depth === 1 ? 112 : 84);
  }
}

/** Builds a read-only, deterministic graph from the current organization records. */
export function buildNetworkGraph(
  hierarchy: OrgHierarchy,
  projects: OrgProject[],
  registry: OrgAgentMember[]
): NetworkGraph {
  const nodes = new Map<string, NetworkNode>();
  const edges = new Map<string, NetworkEdge>();
  const memberIds = new Map<string, string>();
  const slots = new Map<string, string>();
  const aliases = new Map<string, string | null>();
  const pending: { projectId: string; memberId: string }[] = [];
  const reports: [string, string][] = [];
  const add = (id: string, entityId: string, kind: NetworkEntityKind, label: string, parent?: string) => {
    if (!nodes.has(id)) nodes.set(id, { id, entityId, kind, label, parent, position: { x: 0, y: 0 } });
    return id;
  };
  const connect = (source: string, target: string, kind: NetworkEdgeKind) => {
    if (source === target) return;
    const id = JSON.stringify([source, target, kind]);
    edges.set(id, { id, source, target, kind });
  };
  const rememberAlias = (alias: string | undefined, id: string) => {
    const key = alias?.trim();
    if (!key) return;
    aliases.set(key, !aliases.has(key) || aliases.get(key) === id ? id : null);
  };
  const resolveMember = (reference: string) =>
    memberIds.get(reference) ?? slots.get(reference) ?? aliases.get(reference.trim());
  const addMember = (record: OrgAgentMember, parent: string) => {
    const slot = record.backendSlotId;
    const id =
      memberIds.get(record.id) ??
      (slot ? slots.get(slot) : undefined) ??
      add(`member:${record.id}`, record.id, 'member', record.name || record.id, parent);
    memberIds.set(record.id, id);
    if (slot) slots.set(slot, id);
    rememberAlias(record.canonicalAgentId, id);
    if (record.reportsToMemberId) reports.push([record.reportsToMemberId, id]);
    return id;
  };
  const addTeam = (team: OrgTeamNode, parent: string) => {
    const id = add(`team:${team.id}`, team.id, 'team', team.name, parent);
    connect(parent, id, 'hierarchy');
    const members = team.members ?? [
      team.teamLeadAgent,
      ...(team.hrCoordinatorAgent ? [team.hrCoordinatorAgent] : []),
      ...team.specialistMembers,
    ];
    members.forEach((record) => connect(id, addMember(record, id), 'membership'));
    team.subTeams?.forEach((child) => addTeam(child, id));
  };

  add('ceo', hierarchy.rootCeo.id, 'ceo', hierarchy.rootCeo.name);
  memberIds.set(hierarchy.rootCeo.ceoAgent.id, 'ceo');
  const ceoSlot = hierarchy.rootCeo.ceoAgent.backendSlotId;
  if (ceoSlot) slots.set(ceoSlot, 'ceo');
  rememberAlias(hierarchy.rootCeo.ceoAgent.canonicalAgentId, 'ceo');
  const chief = hierarchy.rootCeo.chiefOfStaffAgent;
  if (chief) connect('ceo', addMember(chief, 'ceo'), 'membership');
  hierarchy.departments.forEach((department) => {
    const parent =
      department.parentDepartmentId && department.parentDepartmentId !== department.id
        ? `department:${department.parentDepartmentId}`
        : 'ceo';
    const id = add(`department:${department.id}`, department.id, 'department', department.name, parent);
    connect(parent, id, 'hierarchy');
    connect(id, addMember(department.departmentCeoAgent, id), 'membership');
    if (department.pmAgent) connect(id, addMember(department.pmAgent, id), 'membership');
    department.teams.forEach((team) => addTeam(team, id));
  });
  registry.forEach((record) => {
    const id = addMember(
      record,
      nodes.has(`department:${record.departmentId}`) ? `department:${record.departmentId}` : 'ceo'
    );
    const node = nodes.get(id);
    if (node?.kind === 'member' && !edges.has(JSON.stringify([node.parent, id, 'membership'])))
      connect(node.parent ?? 'ceo', id, 'membership');
    record.assignedTeamIds.forEach((teamId) => connect(`team:${teamId}`, id, 'membership'));
  });
  projects.forEach((project) => {
    const parent = hierarchy.departments.some(({ id }) => id === project.departmentId)
      ? `department:${project.departmentId}`
      : 'ceo';
    const id = add(`project:${project.id}`, project.id, 'project', project.name, parent);
    connect(parent, id, 'hierarchy');
    project.teamIds.forEach((teamId) => connect(id, `team:${teamId}`, 'assignment'));
    project.memberIds?.forEach((memberId) => pending.push({ projectId: id, memberId }));
  });
  pending.forEach(({ projectId, memberId }) => {
    const target = resolveMember(memberId);
    if (target) connect(projectId, target, 'assignment');
  });
  reports.forEach(([managerId, target]) => {
    const source = resolveMember(managerId);
    if (source) connect(source, target, 'reporting');
  });

  const validEdges = [...edges.values()].filter(({ source, target }) => nodes.has(source) && nodes.has(target));
  layoutNetwork(nodes, validEdges);
  return {
    nodes: [...nodes.values()],
    edges: validEdges,
  };
}

/** Keeps structural context for search results and removes descendants of collapsed branches. */
export function filterNetworkGraph(
  graph: NetworkGraph,
  kind: NetworkKindFilter,
  query: string,
  showReporting: boolean,
  collapsed: ReadonlySet<string>
): NetworkGraph {
  const hidden = new Set<string>();
  if (collapsed.size) {
    const children = new Map<string, string[]>();
    for (const { id, parent } of graph.nodes) {
      if (!parent) continue;
      const siblings = children.get(parent) ?? [];
      siblings.push(id);
      children.set(parent, siblings);
    }
    const visited = new Set(collapsed);
    const pending = [...collapsed];
    for (let index = 0; index < pending.length; index++) {
      for (const child of children.get(pending[index]) ?? []) {
        if (visited.has(child)) continue;
        visited.add(child);
        hidden.add(child);
        pending.push(child);
      }
    }
  }
  const allowed: Record<NetworkKindFilter, ReadonlySet<NetworkEntityKind>> = {
    all: new Set(['ceo', 'department', 'project', 'team', 'member']),
    department: new Set(['ceo', 'department']),
    project: new Set(['ceo', 'department', 'project']),
    team: new Set(['ceo', 'department', 'team']),
    member: new Set(['member']),
  };
  const normalized = query.trim().toLocaleLowerCase();
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const visible = new Set<string>();
  graph.nodes.forEach((node) => {
    if (hidden.has(node.id) || !allowed[kind].has(node.kind) || !node.label.toLocaleLowerCase().includes(normalized))
      return;
    let current: NetworkNode | undefined = node;
    while (current && !visible.has(current.id) && !hidden.has(current.id)) {
      visible.add(current.id);
      current = current.parent ? byId.get(current.parent) : undefined;
    }
  });
  return {
    nodes: graph.nodes.filter(({ id }) => visible.has(id)),
    edges: graph.edges.filter(
      ({ source, target, kind: edgeKind }) =>
        visible.has(source) && visible.has(target) && (edgeKind !== 'reporting' || showReporting)
    ),
  };
}

export type OrgNetworkWork = {
  entityId: string;
  departmentId?: string;
  projectId?: string;
  teamId?: string;
  status: 'working' | 'queued_next' | 'error';
};

export type NetworkActivityMark = 'running' | 'branch' | 'queued' | 'blocked';
export type NetworkActivity = {
  marks: ReadonlyMap<string, NetworkActivityMark>;
  edges: ReadonlySet<string>;
};

const priority: Record<NetworkActivityMark, number> = { queued: 0, branch: 1, blocked: 2, running: 3 };

export function networkConversationWork(conversation: OrgConversation): OrgNetworkWork {
  const ceo = conversation.type === 'ceo_directive';
  return {
    entityId: ceo ? 'ceo' : (conversation.targetAgentId ?? conversation.agentId ?? conversation.targetNodeId),
    teamId: conversation.teamId,
    projectId: conversation.projectId ?? conversation.linkedProjectId,
    departmentId: conversation.departmentId ?? conversation.linkedDepartmentId,
    status: 'working',
  };
}

export function computeOrgNetworkActivity(graph: NetworkGraph, work: OrgNetworkWork[]): NetworkActivity {
  const marks = new Map<string, NetworkActivityMark>();
  const edges = new Set<string>();
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const byEntity = new Map<string, NetworkGraph['nodes']>();
  for (const node of graph.nodes) {
    const matches = byEntity.get(node.entityId) ?? [];
    matches.push(node);
    byEntity.set(node.entityId, matches);
  }
  const inbound = new Map<string, NetworkGraph['edges']>();
  for (const edge of graph.edges) {
    if (edge.kind === 'reporting') continue;
    const matches = inbound.get(edge.target) ?? [];
    matches.push(edge);
    inbound.set(edge.target, matches);
  }

  const resolve = (id: string | undefined, kind?: NetworkEntityKind) => {
    if (!id) return undefined;
    const exact = byId.get(id);
    if (exact && (!kind || exact.kind === kind)) return exact;
    const matches = byEntity.get(id)?.filter((node) => !kind || node.kind === kind);
    return matches?.length === 1 ? matches[0] : undefined;
  };
  const mark = (id: string, value: NetworkActivityMark) => {
    const previous = marks.get(id);
    if (!previous || priority[value] > priority[previous]) marks.set(id, value);
  };

  for (const record of work) {
    const team = resolve(record.teamId, 'team');
    const project = resolve(record.projectId, 'project');
    const department = resolve(record.departmentId, 'department');
    const actor = resolve(record.entityId) ?? team ?? project ?? department;
    if (!actor) continue;
    mark(actor.id, record.status === 'working' ? 'running' : record.status === 'error' ? 'blocked' : 'queued');
    if (record.status !== 'working') continue;

    const seen = new Set<string>();
    const follow = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      mark(id, 'branch');
      const node = byId.get(id);
      const candidates = inbound.get(id) ?? [];
      const memberships = candidates.filter(
        ({ kind, source }) => kind === 'membership' && byId.get(source)?.kind === 'team'
      );
      // Only an explicit assignment or a single membership can identify the team doing this work.
      const next =
        candidates.find(({ source }) => source === team?.id) ??
        candidates.find(({ source }) => source === project?.id) ??
        (memberships.length === 1 ? memberships[0] : undefined) ??
        (memberships.length === 0 ? candidates.find(({ source }) => source === node?.parent) : undefined);
      if (next) {
        edges.add(next.id);
        follow(next.source);
      }
    };

    follow(actor.id);
    for (const context of [team, project, department]) {
      if (context) follow(context.id);
    }
  }
  return { marks, edges };
}
