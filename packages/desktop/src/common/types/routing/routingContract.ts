/**
 * Shared organization routing contract, used by both the renderer and the backend
 * tool executor. Routing is expressed with stable entity IDs — never display names
 * or task titles — so the same request resolves identically on either side.
 *
 * Supported policies:
 * - `direct`         : caller names the exact team to execute the task.
 * - `department-led` : caller names a department; the department's own team (or its
 *                      head when no active team exists) executes the task.
 * - `ceo-default`    : no team signal; the department head owns the task.
 */
import type { OrgDepartmentNode, OrgHierarchy, OrgProject, OrgTeamNode } from '@/types/organization';

export type OrgRoutingTarget =
  | { kind: 'team'; teamId: string }
  | { kind: 'department'; departmentId: string }
  | { kind: 'project'; projectId: string };

export type OrgRoutingPolicy =
  | { mode: 'direct'; target: OrgRoutingTarget }
  | { mode: 'department-led'; departmentId: string; preferTeamId?: string }
  | { mode: 'ceo-default'; departmentId: string };

export type OrgRoutingContract = {
  policy: OrgRoutingPolicy;
  /** Optional explicit member override within the resolved team. */
  memberId?: string;
};

export type OrgRoutingResolution = {
  kind: 'team' | 'member' | 'project';
  mode: OrgRoutingPolicy['mode'];
  teamId?: string;
  memberId?: string;
  departmentId?: string;
  projectId?: string;
};

export type OrgRoutingState = {
  hierarchy: OrgHierarchy;
  projects: OrgProject[];
};

export function flattenOrgTeams(teams: OrgTeamNode[] | undefined): OrgTeamNode[] {
  const result: OrgTeamNode[] = [];
  for (const team of teams ?? []) {
    result.push(team);
    if (team.subTeams?.length) result.push(...flattenOrgTeams(team.subTeams));
  }
  return result;
}

export function collectOrgTeams(hierarchy: OrgHierarchy): OrgTeamNode[] {
  return flattenOrgTeams(hierarchy.departments.flatMap((department) => department.teams ?? []));
}

/** Resolve a routing contract to a concrete execution target. Throws on unknown IDs. */
export function resolveOrgRouting(state: OrgRoutingState, contract: OrgRoutingContract): OrgRoutingResolution {
  const { policy } = contract;
  const teams = collectOrgTeams(state.hierarchy);
  const findDepartment = (id: string): OrgDepartmentNode | undefined =>
    state.hierarchy.departments.find((department) => department.id === id);

  if (policy.mode === 'direct') {
    const { target } = policy;
    if (target.kind === 'team') {
      const team = teams.find((candidate) => candidate.id === target.teamId);
      if (!team) throw new Error(`Unknown team: ${target.teamId}`);
      return {
        kind: 'team',
        mode: 'direct',
        teamId: team.id,
        departmentId: team.departmentId,
        projectId: team.linkedProjectId,
      };
    }
    if (target.kind === 'department') {
      const department = findDepartment(target.departmentId);
      if (!department) throw new Error(`Unknown department: ${target.departmentId}`);
      const head = department.departmentCeoAgent;
      if (!head) throw new Error(`Department ${target.departmentId} has no department head.`);
      return { kind: 'member', mode: 'direct', memberId: head.id, departmentId: department.id };
    }
    const project = state.projects.find((candidate) => candidate.id === target.projectId);
    if (!project) throw new Error(`Unknown project: ${target.projectId}`);
    return {
      kind: 'project',
      mode: 'direct',
      projectId: project.id,
      departmentId: project.departmentId,
    };
  }

  const department = findDepartment(policy.departmentId);
  if (!department) throw new Error(`Unknown department: ${policy.departmentId}`);

  if (policy.mode === 'department-led') {
    const departmentTeams = flattenOrgTeams(department.teams).filter((team) => team.status !== 'dormant');
    const preferred = policy.preferTeamId ? departmentTeams.find((team) => team.id === policy.preferTeamId) : undefined;
    const chosen = preferred ?? departmentTeams[0];
    if (chosen) {
      return {
        kind: 'team',
        mode: 'department-led',
        teamId: chosen.id,
        departmentId: department.id,
        projectId: chosen.linkedProjectId,
      };
    }
  }

  const head = department.departmentCeoAgent;
  if (!head) throw new Error(`Department ${policy.departmentId} has no department head.`);
  return {
    kind: 'member',
    mode: policy.mode === 'department-led' ? 'department-led' : 'ceo-default',
    memberId: head.id,
    departmentId: department.id,
  };
}

export function createDirectTeamContract(teamId: string): OrgRoutingContract {
  return { policy: { mode: 'direct', target: { kind: 'team', teamId } } };
}

export function createDepartmentLedContract(departmentId: string, preferTeamId?: string): OrgRoutingContract {
  return { policy: { mode: 'department-led', departmentId, preferTeamId } };
}

export function createCeoDefaultContract(departmentId: string): OrgRoutingContract {
  return { policy: { mode: 'ceo-default', departmentId } };
}
