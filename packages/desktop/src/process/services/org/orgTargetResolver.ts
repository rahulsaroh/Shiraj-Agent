/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Resolves an Organization execution target (Root CEO, department head,
 * project head, team lead, or a plain member/specialist) from SQLite-backed
 * org data. This is the main-process replacement for the member/project/team
 * lookup the renderer delegation engine used to perform against its store.
 */

import type { OrgAgentMember, OrgDepartmentNode, OrgHierarchy, OrgProject, OrgTeamNode } from '@/types/organization';
import type { OrgRole } from '../../resources/builtinMcp/orgBridgeServer';
import { orgStorageService } from './orgStorageService';

export type OrgTargetType = 'ceo' | 'department_head' | 'project_head' | 'team_lead' | 'member';

export type OrgResolvedTarget = {
  targetType: OrgTargetType;
  /** Resolved member record (real record, or a synthetic project-head record). */
  agent: OrgAgentMember;
  /** MCP role attached to the session (renderer mapping preserved). */
  mcpRole: OrgRole;
  deptId?: string;
  teamId?: string;
  projectId?: string;
  project?: OrgProject;
  department?: OrgDepartmentNode;
  team?: OrgTeamNode;
  /** Candidate workspace (not yet scope-validated). */
  workspacePath?: string;
  /** Per-project approval policy when bound to a project. */
  approvalPolicy?: string;
  /** Project-configured model (project heads). */
  projectModel?: OrgAgentMember['model'];
};

export type OrgTargetRequest = {
  targetType?: OrgTargetType;
  targetId?: string;
  agentId?: string;
  projectId?: string;
  departmentId?: string;
  teamId?: string;
  fromNodeId?: string;
  toNodeId?: string;
};

function findTeam(
  hierarchy: OrgHierarchy,
  teamId?: string
): { team: OrgTeamNode; department: OrgDepartmentNode } | undefined {
  if (!teamId) return undefined;
  const walk = (teams: OrgTeamNode[]): OrgTeamNode | undefined => {
    for (const team of teams) {
      if (team.id === teamId) return team;
      const nested = walk(team.subTeams ?? []);
      if (nested) return nested;
    }
    return undefined;
  };
  for (const dept of hierarchy.departments) {
    const team = walk(dept.teams);
    if (team) return { team, department: dept };
  }
  return undefined;
}

export function findOrgTeamByMember(hierarchy: OrgHierarchy, memberId: string | undefined): OrgTeamNode | undefined {
  if (!memberId) return undefined;
  let found: OrgTeamNode | undefined;
  const visit = (team: OrgTeamNode) => {
    if (found) return;
    const ids = [team.teamLeadAgent?.id, ...(team.members ?? team.specialistMembers ?? []).map((m) => m.id)];
    if (ids.includes(memberId)) {
      found = team;
      return;
    }
    (team.subTeams ?? []).forEach(visit);
  };
  hierarchy.departments.forEach((dept) => dept.teams.forEach(visit));
  return found;
}

export function collectOrgMembers(hierarchy: OrgHierarchy, stored: OrgAgentMember[]): OrgAgentMember[] {
  const byId = new Map<string, OrgAgentMember>();
  for (const member of stored) byId.set(member.id, member);
  const add = (member?: OrgAgentMember | null) => {
    if (member && !byId.has(member.id)) byId.set(member.id, member);
  };
  add(hierarchy.rootCeo.ceoAgent);
  add(hierarchy.rootCeo.chiefOfStaffAgent);
  const visitTeam = (team: OrgTeamNode) => {
    add(team.teamLeadAgent);
    add(team.hrCoordinatorAgent);
    (team.members ?? team.specialistMembers ?? []).forEach(add);
    (team.subTeams ?? []).forEach(visitTeam);
  };
  for (const dept of hierarchy.departments) {
    add(dept.departmentCeoAgent);
    add(dept.pmAgent);
    dept.teams.forEach(visitTeam);
  }
  return [...byId.values()];
}

function mcpRoleForAgent(agent: OrgAgentMember): OrgRole {
  if (agent.role === 'ceo') return 'ceo';
  if (agent.role === 'department_head') return 'department_head';
  if (agent.role === 'team_lead') return 'team_lead';
  return 'project_head';
}

function syntheticProjectHead(project: OrgProject, members: OrgAgentMember[]): OrgAgentMember {
  const lead = members.find((m) => m.id === project.leadAssistantId);
  if (lead) return lead;
  return {
    id: project.leadAssistantId || `project-head-${project.id}`,
    canonicalAgentId: project.leadAssistantId || `canonical-project-head-${project.id}`,
    name: `${project.name} Lead`,
    role: 'project_head',
    assignedTeamIds: project.teamIds ?? [],
    lastActiveAt: null,
    status: 'idle',
    workspacePath: project.workspacePath ?? null,
    model: project.model,
  };
}

/**
 * Resolve the execution target from SQLite org data.
 * Throws (fail-closed) when the requested target cannot be found; project
 * mismatch checks mirror the previous execution-service behavior.
 */
export async function resolveOrgTarget(request: OrgTargetRequest): Promise<OrgResolvedTarget> {
  const bundle = await orgStorageService.getFullBundle();
  if (!bundle?.hierarchy) {
    throw new Error('Organization data is not initialized in SQLite; complete the localStorage migration first.');
  }
  const hierarchy = bundle.hierarchy;
  const projects = await orgStorageService.getProjects('organization');
  const members = collectOrgMembers(hierarchy, await orgStorageService.getMembers());

  const targetId = request.targetId || request.agentId || request.toNodeId;
  const project =
    (request.projectId ? projects.find((p) => p.id === request.projectId) : undefined) ||
    (targetId ? projects.find((p) => p.id === targetId) : undefined);

  // Explicit CEO target (or no other target signals at all).
  if (
    request.targetType === 'ceo' ||
    (!request.targetType && !project && !request.departmentId && !request.teamId && !targetId)
  ) {
    const agent = hierarchy.rootCeo.ceoAgent;
    return {
      targetType: 'ceo',
      agent,
      mcpRole: 'ceo',
      workspacePath: agent.workspacePath || hierarchy.rootCeo.workspacePath || undefined,
    };
  }

  // Department head.
  const deptId = request.departmentId || (request.targetType === 'department_head' ? targetId : undefined);
  const department = deptId ? hierarchy.departments.find((d) => d.id === deptId) : undefined;
  if (deptId && !department && request.targetType !== 'member') {
    throw new Error(`Department "${deptId}" was not found in Organization data.`);
  }
  if (
    request.targetType === 'department_head' ||
    (department &&
      !project &&
      !request.teamId &&
      request.targetType !== 'member' &&
      request.targetType !== 'project_head' &&
      request.targetType !== 'team_lead')
  ) {
    if (!department) throw new Error(`Department "${deptId}" was not found in Organization data.`);
    const agent = department.departmentCeoAgent;
    return {
      targetType: 'department_head',
      agent,
      mcpRole: 'department_head',
      deptId: department.id,
      department,
      projectId: project?.id,
      project,
      workspacePath:
        project?.workspacePath ||
        agent.workspacePath ||
        department.workspacePath ||
        hierarchy.rootCeo.workspacePath ||
        undefined,
      approvalPolicy: project?.approvalPolicy,
      projectModel: project?.model,
    };
  }

  // Team lead.
  const memberTeam = findOrgTeamByMember(hierarchy, targetId);
  const memberTeamDept = memberTeam
    ? hierarchy.departments.find((d) => findTeam(hierarchy, memberTeam.id)?.department.id === d.id)
    : undefined;
  const teamLookup =
    (memberTeam && memberTeamDept ? { team: memberTeam, department: memberTeamDept } : undefined) ||
    findTeam(hierarchy, request.teamId);
  if (
    request.targetType === 'team_lead' ||
    (teamLookup && !project && request.targetType !== 'member' && request.targetType !== 'project_head')
  ) {
    if (!teamLookup) throw new Error('Team lead target team was not found in Organization data.');
    const agent = teamLookup.team.teamLeadAgent;
    return {
      targetType: 'team_lead',
      agent,
      mcpRole: 'team_lead',
      deptId: teamLookup.department.id,
      teamId: teamLookup.team.id,
      department: teamLookup.department,
      team: teamLookup.team,
      projectId: project?.id,
      project,
      workspacePath:
        project?.workspacePath ||
        agent.workspacePath ||
        teamLookup.team.workspacePath ||
        teamLookup.department.workspacePath ||
        undefined,
      approvalPolicy: project?.approvalPolicy,
      projectModel: project?.model,
    };
  }

  // Project head (explicit, or a project is bound and no member target given).
  if (request.targetType === 'project_head' || (project && request.targetType !== 'member' && !targetId)) {
    if (!project) throw new Error('Project-head execution requires a project.');
    if (request.departmentId && project.departmentId !== request.departmentId) {
      throw new Error('Project does not belong to the requested department.');
    }
    const agent = syntheticProjectHead(project, members);
    const dept = hierarchy.departments.find((d) => d.id === project.departmentId);
    return {
      targetType: 'project_head',
      agent,
      mcpRole: 'project_head',
      deptId: project.departmentId,
      projectId: project.id,
      project,
      department: dept,
      workspacePath:
        project.workspacePath ||
        agent.workspacePath ||
        dept?.workspacePath ||
        hierarchy.rootCeo.workspacePath ||
        undefined,
      approvalPolicy: project.approvalPolicy,
      projectModel: project.model,
    };
  }

  // Plain member / specialist (also the fallback for unknown target ids).
  const agent =
    members.find((m) => m.id === targetId) ||
    members.find((m) => m.canonicalAgentId === targetId) ||
    (request.fromNodeId ? members.find((m) => m.id === request.fromNodeId) : undefined) ||
    hierarchy.rootCeo.ceoAgent;
  const team = findOrgTeamByMember(hierarchy, agent.id);
  const dept =
    hierarchy.departments.find((d) => d.id === (request.departmentId || agent.departmentId || undefined)) ||
    (team ? hierarchy.departments.find((d) => findTeam(hierarchy, team.id)?.department.id === d.id) : undefined);
  const inferredType: OrgTargetType =
    agent.role === 'ceo'
      ? 'ceo'
      : agent.role === 'department_head'
        ? 'department_head'
        : agent.role === 'team_lead'
          ? 'team_lead'
          : 'member';
  return {
    targetType: request.targetType === 'member' ? 'member' : inferredType,
    agent,
    mcpRole: mcpRoleForAgent(agent),
    deptId: dept?.id,
    teamId: team?.id,
    department: dept,
    team,
    projectId: project?.id,
    project,
    workspacePath:
      project?.workspacePath ||
      agent.workspacePath ||
      team?.workspacePath ||
      dept?.workspacePath ||
      hierarchy.rootCeo.workspacePath ||
      undefined,
    approvalPolicy: project?.approvalPolicy,
    projectModel: project?.model,
  };
}
