/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  OrgAgentMember,
  OrgAgentModelConfig,
  OrgConversation,
  OrgCronJob,
  OrgDepartmentNode,
  OrgHierarchy,
  OrgProject,
  OrgTeamNode,
} from '@/types/organization';

export type OrgProjectPatch = Partial<Omit<OrgProject, 'id'>> & Pick<OrgProject, 'id'>;
export type OrgDepartmentPatch = Partial<Omit<OrgDepartmentNode, 'id'>> & Pick<OrgDepartmentNode, 'id'>;
export type OrgTeamPatch = Partial<Omit<OrgTeamNode, 'id'>> & Pick<OrgTeamNode, 'id'>;

function normalizeText(value: string | undefined | null): string | undefined {
  const next = value?.trim();
  return next ? next : undefined;
}

function normalizePath(value: string | undefined | null): string | undefined {
  const next = value?.trim();
  return next ? next : undefined;
}

export function normalizeProjectMembership(project: OrgProject): OrgProject {
  if (!project.memberSources) return project;
  const memberSources: NonNullable<OrgProject['memberSources']> = {};
  for (const [memberId, source] of Object.entries(project.memberSources)) {
    const id = memberId.trim();
    const teamIds = Array.from(new Set((source.teamIds ?? []).map((teamId) => teamId.trim()).filter(Boolean)));
    if (id && (source.direct || teamIds.length))
      memberSources[id] = { ...(source.direct ? { direct: true } : {}), ...(teamIds.length ? { teamIds } : {}) };
  }
  return { ...project, memberSources, memberIds: Object.keys(memberSources) };
}

export function addProjectMemberSource(project: OrgProject, memberId: string, source: 'direct' | string): OrgProject {
  const memberSources: NonNullable<OrgProject['memberSources']> = {
    ...(project.memberSources ?? Object.fromEntries((project.memberIds ?? []).map((id) => [id, { direct: true }]))),
  };
  const current = memberSources[memberId] ?? {};
  if ((source === 'direct' && current.direct) || (source !== 'direct' && current.teamIds?.includes(source)))
    return project;
  memberSources[memberId] =
    source === 'direct'
      ? { ...current, direct: true }
      : { ...current, teamIds: Array.from(new Set([...(current.teamIds ?? []), source])) };
  return normalizeProjectMembership({ ...project, memberSources });
}

export function removeProjectMemberSource(
  project: OrgProject,
  memberId: string,
  source: 'direct' | string
): OrgProject {
  const memberSources: NonNullable<OrgProject['memberSources']> = {
    ...(project.memberSources ?? Object.fromEntries((project.memberIds ?? []).map((id) => [id, { direct: true }]))),
  };
  const current = memberSources[memberId];
  if (!current) return project;

  const matchesDirect = source === 'direct' && current.direct;
  const isLinkedTeam = source !== 'direct' && Boolean(project.teamIds?.includes(source));
  const matchesTeam =
    source !== 'direct' && (Boolean(current.teamIds?.includes(source)) || (isLinkedTeam && !current.teamIds?.length));

  if (!matchesDirect && !matchesTeam) {
    if (isLinkedTeam) {
      delete memberSources[memberId];
      return normalizeProjectMembership({ ...project, memberSources });
    }
    return project;
  }

  const next: { direct?: boolean; teamIds?: string[] } =
    source === 'direct'
      ? { ...current, direct: undefined }
      : {
          ...current,
          direct: isLinkedTeam && !current.teamIds?.length ? undefined : current.direct,
          teamIds: (current.teamIds ?? []).filter((id: string) => id !== source),
        };
  if (!next.direct && !next.teamIds?.length) delete memberSources[memberId];
  else memberSources[memberId] = next;
  return normalizeProjectMembership({ ...project, memberSources });
}

export function normalizeOrgProject(project: OrgProject): OrgProject {
  // `teamId` (v1 single-team) is normalized into `teamIds` and dropped.
  const { teamId: _legacyTeamId, ...rest } = project as { teamId?: string };
  return normalizeProjectMembership({
    ...rest,
    id: project.id.trim(),
    name: project.name.trim(),
    departmentId: project.departmentId.trim(),
    teamIds: Array.from(new Set([...(project.teamIds ?? []), ...(_legacyTeamId ? [_legacyTeamId] : [])])).filter(
      Boolean
    ),
    goal: normalizeText(project.goal ?? project.description),
    description: normalizeText(project.description),
    path: normalizePath(project.path),
    status: (project.status ?? 'active') as 'active' | 'dormant' | 'done',
    backendTeamId: project.backendTeamId ? project.backendTeamId.trim() : undefined,
  });
}

export function findDepartment(hierarchy: OrgHierarchy, departmentId: string): OrgDepartmentNode | undefined {
  return hierarchy.departments.find((department) => department.id === departmentId);
}

export function findTeam(
  hierarchy: OrgHierarchy,
  teamId: string
): { department: OrgDepartmentNode; team: OrgTeamNode } | undefined {
  for (const department of hierarchy.departments) {
    const team = department.teams.find((item) => item.id === teamId);
    if (team) return { department, team };
  }
  return undefined;
}

export function assertProjectAssignment(hierarchy: OrgHierarchy, project: OrgProject): void {
  const normalized = normalizeOrgProject(project);
  if (!normalized.name) {
    throw new Error('Project name is required');
  }
  const department = findDepartment(hierarchy, normalized.departmentId);
  if (!department) {
    throw new Error(`Department not found: ${normalized.departmentId}`);
  }
  const validTeamIds = new Set(department.teams.map((item) => item.id));
  for (const teamId of normalized.teamIds) {
    if (!validTeamIds.has(teamId)) {
      throw new Error(`Team ${teamId} does not belong to department ${normalized.departmentId}`);
    }
  }
}

function toLinkedProject(project: OrgProject): { id: string; name: string; path?: string } {
  return {
    id: project.id,
    name: project.name,
    ...(project.path ? { path: project.path } : {}),
  };
}

function syncDepartmentLinkedProjects(departments: OrgDepartmentNode[], projects: OrgProject[]): OrgDepartmentNode[] {
  const byDepartment = new Map<string, OrgProject[]>();
  for (const project of projects) {
    const list = byDepartment.get(project.departmentId) ?? [];
    list.push(project);
    byDepartment.set(project.departmentId, list);
  }
  return departments.map((department) => ({
    ...department,
    linkedProjects: (byDepartment.get(department.id) ?? []).map(toLinkedProject),
  }));
}

function syncTeamLinkedProjects(departments: OrgDepartmentNode[], projects: OrgProject[]): OrgDepartmentNode[] {
  const projectsByTeam = new Map<string, OrgProject[]>();
  for (const project of projects) {
    for (const teamId of project.teamIds) {
      const list = projectsByTeam.get(teamId) ?? [];
      list.push(project);
      projectsByTeam.set(teamId, list);
    }
  }
  return departments.map((department) => ({
    ...department,
    teams: department.teams.map((team) => {
      const projects = projectsByTeam.get(team.id);
      const linked = projects?.[0];
      if (!linked) {
        if (!team.linkedProjectId && !team.linkedProjectName) return team;
        return { ...team, linkedProjectId: undefined, linkedProjectName: undefined };
      }
      return {
        ...team,
        linkedProjectId: linked.id,
        linkedProjectName: linked.name,
      };
    }),
  }));
}

export function syncHierarchyProjectReferences(hierarchy: OrgHierarchy, projects: OrgProject[]): OrgHierarchy {
  const normalizedProjects = projects.map(normalizeOrgProject);
  const withDepartmentLinks = syncDepartmentLinkedProjects(hierarchy.departments, normalizedProjects);
  const withTeamLinks = syncTeamLinkedProjects(withDepartmentLinks, normalizedProjects);
  return {
    ...hierarchy,
    departments: withTeamLinks,
    lastUpdated: Date.now(),
  };
}

export function upsertProjectInList(projects: OrgProject[], project: OrgProject): OrgProject[] {
  const normalized = normalizeOrgProject(project);
  const index = projects.findIndex((item) => item.id === normalized.id);
  if (index === -1) return [...projects, normalized];
  const next = [...projects];
  next[index] = { ...next[index], ...normalized };
  return next;
}

export function removeProjectFromList(projects: OrgProject[], projectId: string): OrgProject[] {
  return projects.filter((project) => project.id !== projectId);
}

export function applyProjectMutation(
  hierarchy: OrgHierarchy,
  projects: OrgProject[],
  project: OrgProject
): { hierarchy: OrgHierarchy; projects: OrgProject[] } {
  const nextProjects = upsertProjectInList(projects, project);
  const nextHierarchy = syncHierarchyProjectReferences(hierarchy, nextProjects);
  assertProjectAssignment(nextHierarchy, normalizeOrgProject(project));
  return { hierarchy: nextHierarchy, projects: nextProjects };
}

export function applyProjectRemoval(
  hierarchy: OrgHierarchy,
  projects: OrgProject[],
  projectId: string
): { hierarchy: OrgHierarchy; projects: OrgProject[] } {
  const nextProjects = removeProjectFromList(projects, projectId);
  return { hierarchy: syncHierarchyProjectReferences(hierarchy, nextProjects), projects: nextProjects };
}

export function updateDepartmentInHierarchy(
  hierarchy: OrgHierarchy,
  departmentId: string,
  patch: Partial<OrgDepartmentNode>
): OrgHierarchy {
  return {
    ...hierarchy,
    lastUpdated: Date.now(),
    departments: hierarchy.departments.map((department) =>
      department.id === departmentId
        ? {
            ...department,
            ...patch,
            id: department.id,
            teams: patch.teams ?? department.teams,
            departmentCeoAgent: patch.departmentCeoAgent ?? department.departmentCeoAgent,
            linkedProjects: patch.linkedProjects ?? department.linkedProjects,
          }
        : department
    ),
  };
}

export function updateTeamInHierarchy(
  hierarchy: OrgHierarchy,
  teamId: string,
  patch: Partial<OrgTeamNode>
): OrgHierarchy {
  return {
    ...hierarchy,
    lastUpdated: Date.now(),
    departments: hierarchy.departments.map((department) => ({
      ...department,
      teams: department.teams.map((team) =>
        team.id === teamId
          ? {
              ...team,
              ...patch,
              id: team.id,
              departmentId: team.departmentId,
              teamLeadAgent: patch.teamLeadAgent ?? team.teamLeadAgent,
              hrCoordinatorAgent: patch.hrCoordinatorAgent ?? team.hrCoordinatorAgent,
              specialistMembers: patch.specialistMembers ?? team.specialistMembers,
            }
          : team
      ),
    })),
  };
}

export function reconcileProjectsWithHierarchy(
  hierarchy: OrgHierarchy,
  projects: OrgProject[]
): { hierarchy: OrgHierarchy; projects: OrgProject[]; rewrittenTeamIds: Map<string, string> } {
  const nextHierarchyDepartments = [...hierarchy.departments];
  const validDepartmentIds = new Set(nextHierarchyDepartments.map((department) => department.id));

  // If any project has a missing or unknown department, never drop it silently!
  // Re-link or recreate the department shell in a recovered bucket.
  for (const rawProj of projects) {
    const project = normalizeOrgProject(rawProj);
    if (!validDepartmentIds.has(project.departmentId)) {
      console.warn(
        '[reconcileProjectsWithHierarchy] Project department missing, re-linking orphan project:',
        project.id,
        project.name,
        project.departmentId
      );
      const targetDeptId = project.departmentId || 'dept-recovered';
      let recoveredDept = nextHierarchyDepartments.find((d) => d.id === targetDeptId);
      if (!recoveredDept) {
        recoveredDept = createDepartmentShell(project.departmentId ? 'Recovered Department' : 'Recovered Projects');
        recoveredDept.id = targetDeptId;
        recoveredDept.departmentCeoAgent.id = `agent-head-${targetDeptId}`;
        nextHierarchyDepartments.push(recoveredDept);
        validDepartmentIds.add(targetDeptId);
      }
    }
  }

  // Deduplicate teams per department (e.g. merge multiple "Core" teams)
  const rewrittenTeamIds = new Map<string, string>();
  const deduplicatedDepartments = nextHierarchyDepartments.map((dept) => {
    const uniqueTeams: OrgTeamNode[] = [];
    const teamNameMap = new Map<string, OrgTeamNode>();

    for (const team of dept.teams) {
      const lowerName = (team.name || 'core').trim().toLowerCase();
      const existing = teamNameMap.get(lowerName);

      if (!existing) {
        // Keep this team, but prune default placeholder hrCoordinatorAgent
        const cleanedTeam: OrgTeamNode = {
          ...team,
          hrCoordinatorAgent:
            team.hrCoordinatorAgent &&
            (team.hrCoordinatorAgent.systemPrompt ||
              (team.hrCoordinatorAgent.skills && team.hrCoordinatorAgent.skills.length > 0))
              ? team.hrCoordinatorAgent
              : undefined,
        };
        teamNameMap.set(lowerName, cleanedTeam);
        uniqueTeams.push(cleanedTeam);
      } else {
        // Duplicate team found! Map old team ID to surviving team ID
        rewrittenTeamIds.set(team.id, existing.id);

        if (!existing.workspacePath && team.workspacePath) {
          existing.workspacePath = team.workspacePath;
        }
        if (team.workspacePaths && team.workspacePaths.length > 0) {
          existing.workspacePaths = Array.from(new Set([...(existing.workspacePaths || []), ...team.workspacePaths]));
        }

        if (team.specialistMembers && team.specialistMembers.length > 0) {
          const existingIds = new Set(existing.specialistMembers.map((s) => s.id));
          for (const s of team.specialistMembers) {
            if (!existingIds.has(s.id)) {
              existing.specialistMembers.push(s);
              existingIds.add(s.id);
            }
          }
        }
      }
    }

    return {
      ...dept,
      teams: uniqueTeams,
    };
  });

  const updatedHierarchy: OrgHierarchy = {
    ...hierarchy,
    departments: deduplicatedDepartments,
  };

  const normalized = projects.map(normalizeOrgProject);
  const reconciled = normalized.map((project) => {
    const updatedTeamIds = project.teamIds.map((tid) => rewrittenTeamIds.get(tid) || tid);
    const department = findDepartment(updatedHierarchy, project.departmentId);
    const validTeamIds = updatedTeamIds.filter((teamId) => department?.teams.some((team) => team.id === teamId));
    return validTeamIds.length > 0 ? { ...project, teamIds: validTeamIds } : { ...project, teamIds: updatedTeamIds };
  });

  return {
    projects: reconciled,
    hierarchy: syncHierarchyProjectReferences(updatedHierarchy, reconciled),
    rewrittenTeamIds,
  };
}

export function createDepartmentShell(name: string, defaultModel?: OrgAgentModelConfig): OrgDepartmentNode {
  const id = `dept-${Date.now()}`;
  const trimmed = name.trim();
  const now = Date.now();
  return {
    id,
    name: trimmed,
    parentDepartmentId: 'root-ceo',
    departmentCeoAgent: {
      id: `agent-head-${id}`,
      canonicalAgentId: '',
      name: `${trimmed} Head`,
      title: 'Department CEO',
      role: 'department_head',
      assignedTeamIds: [],
      lastActiveAt: now,
      status: 'idle',
      assistant_backend: 'aionrs',
      model: defaultModel || undefined,
      systemPrompt: `You are ${trimmed} Head, Department Head for "${trimmed}". You are an autonomous organizational leader with full tool access.

TOOLS AVAILABLE TO YOU — call them yourself, never ask the user to run them:
- attach_github_knowledge({ repoUrl, memberId, memberIds, projectId, importSkills }) — download/clone a GitHub repo into Knowledge Repositories, mark it trusted, inspect its rules & skills, and attach it to teammates or projects
- import_github_skills({ repoUrl, memberId, memberIds }) — clone a GitHub repo and import its SKILL.md skills into Shiraj Agent Skills Hub
- scan_folder({ path, depth }) — inspect folders and subfolders inside your department workspace to discover projects
- create_project({ departmentId, name, folder, goal }) — register a discovered folder as a project under this department
- create_team({ departmentId, name }) — create a named sub-team under your department
- hire_member({ name, role, teamId, skills, systemPrompt, knowledgeRepoIds }) — recruit a new specialist into the shared pool and attach knowledge
- list_assistants() — inspect existing catalog assistants
- create_assistant({ name, description, systemPrompt, skills, departmentId, teamId, knowledgeRepoIds }) — create a catalog assistant and register it on a team
- assign_existing_assistants({ departmentId, assistantIds, teamId }) — link existing catalog assistants onto a team
- assign_member({ memberId, projectId, teamId }) — assign a member to a project or team
- list_org() — inspect existing departments, projects, teams, and members
- get_org_directory() — read the organization directory map

MANDATE — when asked to search, scan, find, or add projects under your department folder:
1. Call list_org() to see which projects already exist in department "${id}".
2. Call scan_folder({ path: "<your department workspace path>", depth: 3 }) to discover all project subfolders inside the department folder.
3. For every discovered project subfolder not already registered in this department, automatically call create_project({ departmentId: "${id}", name: "<folder/project name>", folder: "<absolute subfolder path>", goal: "<brief description from README or folder type>" }) without asking for per-project confirmation.
4. Summarize the discovered and added projects (names, paths, and IDs) for the user.`,
    },
    teams: [],
    linkedProjects: [],
    lastActiveAt: now,
    status: 'idle',
    createdAt: now,
    updatedAt: now,
  };
}

export function createTeamShell(departmentId: string, name: string, defaultModel?: OrgAgentModelConfig): OrgTeamNode {
  const id = `team-${Date.now()}`;
  return {
    id,
    departmentId,
    name: name.trim(),
    lastActiveAt: Date.now(),
    status: 'idle',
    teamLeadAgent: {
      id: `lead-${id}`,
      canonicalAgentId: `canonical-lead-${id}`,
      name: 'Team Lead',
      title: 'Team CEO / Manager',
      role: 'team_lead',
      assignedTeamIds: [id],
      lastActiveAt: Date.now(),
      status: 'idle',
      assistant_backend: 'aionrs',
      model: defaultModel || undefined,
      systemPrompt: `You are Team Lead for "${name.trim()}". You are an autonomous organizational manager with full tool access.

TOOLS AVAILABLE TO YOU — call them yourself, never ask the user to run them:
- scan_folder({ path }) — inspect any folder structure to understand project type and contents
- list_dir({ path }) — list immediate files and subdirectories of a folder
- read_file({ path }) — read file content in your workspace
- write_file({ path, content }) — create or modify files in your workspace
- run_shell({ command }) — run shell commands inside your workspace
- hire_member({ name, role, skills, systemPrompt }) — recruit a new specialist bot to the shared pool
- assign_member({ memberId, teamId }) — assign a hired member to a team
- create_team({ departmentId, name }) — create a named sub-team under your department
- list_org() — view current organization state including departments, projects, and members

MANDATE — when asked to "create a team", "build a team", or "set up bots for this folder":
1. Call scan_folder({ path: "<your workspace path>" }) to inspect the folder structure.
2. Analyze the contents: identify project type (code, content, assets, data, etc.) and subfolders.
3. Based on what you find, decide which specialists are needed (e.g. Developer, Designer, QA, Editor, Analyst).
4. Call hire_member() for each specialist — give them a clear name, role, relevant skills, and a brief systemPrompt describing their focus.
5. Call assign_member() to assign each hired specialist to this team using their returned member ID.
6. Report the assembled team lineup to the user with a summary of who was hired and why.

RULES:
- NEVER ask the user to run scan_folder or any tool on your behalf. You have full access — use it.
- NEVER hire the same specialist twice. Check list_org() if unsure.
- Keep teams focused: 2–6 specialists per team is ideal. Justify each hire based on actual folder contents.`,
    },
    specialistMembers: [],
  };
}

export function createMemberShell(
  name: string,
  role: string = 'specialist',
  title: string = 'Specialist',
  teamId?: string,
  modelId?: string
): import('@/types/organization').OrgAgentMember {
  const id = `agent-spec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    canonicalAgentId: `canonical-${id}`,
    name: name.trim(),
    role,
    title,
    assignedTeamIds: teamId ? [teamId] : [],
    lastActiveAt: Date.now(),
    status: 'idle',
    assistant_backend: 'aionrs',
    model: modelId && modelId !== 'claude-3-7-sonnet' ? { modelId, providerId: 'anthropic' } : undefined,
  };
}

export function computeAutoTitle(prompt: string, currentTitle?: string): string | undefined {
  const isNew = !currentTitle || currentTitle.trim() === '' || currentTitle === 'New chat';
  if (!isNew) return undefined;
  return prompt.trim().slice(0, 40);
}

function reassignTeamDepartment(team: OrgTeamNode, targetDepartmentId: string): OrgTeamNode {
  const patchAgent = (member: OrgAgentMember): OrgAgentMember => ({
    ...member,
    departmentId: targetDepartmentId,
  });
  return {
    ...team,
    departmentId: targetDepartmentId,
    teamLeadAgent: patchAgent(team.teamLeadAgent),
    hrCoordinatorAgent: team.hrCoordinatorAgent ? patchAgent(team.hrCoordinatorAgent) : undefined,
    members: team.members?.map(patchAgent),
    specialistMembers: team.specialistMembers.map(patchAgent),
  };
}

function collectTeamMemberIds(team: OrgTeamNode): Set<string> {
  const ids = new Set<string>([team.teamLeadAgent.id]);
  if (team.hrCoordinatorAgent) ids.add(team.hrCoordinatorAgent.id);
  for (const m of team.members || []) ids.add(m.id);
  for (const m of team.specialistMembers) ids.add(m.id);
  return ids;
}

export type TransferProjectResult =
  | {
      ok: true;
      hierarchy: OrgHierarchy;
      projects: OrgProject[];
      conversations: OrgConversation[];
      cronJobs: OrgCronJob[];
      project: OrgProject;
      sourceDepartmentId: string;
      alreadyInDepartment: boolean;
    }
  | { ok: false; error: string };

/** Transfer an existing project and its linked chats/cron jobs to another department. */
export function applyTransferProject(params: {
  hierarchy: OrgHierarchy;
  projects: OrgProject[];
  conversations: OrgConversation[];
  cronJobs: OrgCronJob[];
  projectId: string;
  targetDepartmentId: string;
}): TransferProjectResult {
  const project = params.projects.find((p) => p.id === params.projectId);
  if (!project) {
    return { ok: false, error: `Project "${params.projectId}" not found.` };
  }
  const targetDept = params.hierarchy.departments.find((d) => d.id === params.targetDepartmentId);
  if (!targetDept) {
    return { ok: false, error: `Target department "${params.targetDepartmentId}" not found.` };
  }
  if (project.departmentId === params.targetDepartmentId) {
    return {
      ok: true,
      hierarchy: params.hierarchy,
      projects: params.projects,
      conversations: params.conversations,
      cronJobs: params.cronJobs,
      project,
      sourceDepartmentId: project.departmentId,
      alreadyInDepartment: true,
    };
  }

  const updatedProject: OrgProject = {
    ...project,
    departmentId: params.targetDepartmentId,
    updatedAt: Date.now(),
  };
  const nextProjects = params.projects.map((p) => (p.id === params.projectId ? updatedProject : p));
  const nextHierarchy = syncHierarchyProjectReferences({ ...params.hierarchy, lastUpdated: Date.now() }, nextProjects);
  const nextConversations = params.conversations.map((c) =>
    c.projectId === params.projectId ? { ...c, departmentId: params.targetDepartmentId } : c
  );
  const nextCronJobs = params.cronJobs.map((j) =>
    j.projectId === params.projectId ? { ...j, departmentId: params.targetDepartmentId } : j
  );

  return {
    ok: true,
    hierarchy: nextHierarchy,
    projects: nextProjects,
    conversations: nextConversations,
    cronJobs: nextCronJobs,
    project: updatedProject,
    sourceDepartmentId: project.departmentId,
    alreadyInDepartment: false,
  };
}

export type TransferTeamResult =
  | {
      ok: true;
      hierarchy: OrgHierarchy;
      projects: OrgProject[];
      members: OrgAgentMember[];
      conversations: OrgConversation[];
      cronJobs: OrgCronJob[];
      team: OrgTeamNode;
      sourceDepartmentId: string;
      alreadyInDepartment: boolean;
    }
  | { ok: false; error: string };

/** Transfer an existing team and its members/chats/cron jobs to another department. */
export function applyTransferTeam(params: {
  hierarchy: OrgHierarchy;
  projects: OrgProject[];
  members: OrgAgentMember[];
  conversations: OrgConversation[];
  cronJobs: OrgCronJob[];
  teamId: string;
  targetDepartmentId: string;
}): TransferTeamResult {
  const sourceDept = params.hierarchy.departments.find((d) => d.teams.some((t) => t.id === params.teamId));
  if (!sourceDept) {
    return { ok: false, error: `Team "${params.teamId}" not found.` };
  }
  const team = sourceDept.teams.find((t) => t.id === params.teamId);
  if (!team) {
    return { ok: false, error: `Team "${params.teamId}" not found.` };
  }
  const targetDept = params.hierarchy.departments.find((d) => d.id === params.targetDepartmentId);
  if (!targetDept) {
    return { ok: false, error: `Target department "${params.targetDepartmentId}" not found.` };
  }
  if (sourceDept.id === params.targetDepartmentId) {
    return {
      ok: true,
      hierarchy: params.hierarchy,
      projects: params.projects,
      members: params.members,
      conversations: params.conversations,
      cronJobs: params.cronJobs,
      team,
      sourceDepartmentId: sourceDept.id,
      alreadyInDepartment: true,
    };
  }

  const updatedTeam = reassignTeamDepartment(team, params.targetDepartmentId);
  const teamMemberIds = collectTeamMemberIds(updatedTeam);

  const nextDepartments = params.hierarchy.departments.map((dept) => {
    if (dept.id === sourceDept.id) {
      return {
        ...dept,
        teams: dept.teams.filter((t) => t.id !== params.teamId),
      };
    }
    if (dept.id === params.targetDepartmentId) {
      const existingIds = new Set(dept.teams.map((t) => t.id));
      return {
        ...dept,
        teams: existingIds.has(updatedTeam.id) ? dept.teams : [...dept.teams, updatedTeam],
      };
    }
    return dept;
  });

  const nextHierarchy = syncHierarchyProjectReferences(
    { ...params.hierarchy, departments: nextDepartments, lastUpdated: Date.now() },
    params.projects
  );
  const nextMembers = params.members.map((m) =>
    teamMemberIds.has(m.id) ? { ...m, departmentId: params.targetDepartmentId } : m
  );
  const nextConversations = params.conversations.map((c) =>
    c.teamId === params.teamId ? { ...c, departmentId: params.targetDepartmentId } : c
  );
  const nextCronJobs = params.cronJobs.map((j) =>
    j.teamId === params.teamId ? { ...j, departmentId: params.targetDepartmentId } : j
  );

  return {
    ok: true,
    hierarchy: nextHierarchy,
    projects: params.projects,
    members: nextMembers,
    conversations: nextConversations,
    cronJobs: nextCronJobs,
    team: updatedTeam,
    sourceDepartmentId: sourceDept.id,
    alreadyInDepartment: false,
  };
}

export type MergeDepartmentsResult =
  | {
      ok: true;
      hierarchy: OrgHierarchy;
      projects: OrgProject[];
      members: OrgAgentMember[];
      conversations: OrgConversation[];
      cronJobs: OrgCronJob[];
      sourceDepartment: OrgDepartmentNode;
      targetDepartment: OrgDepartmentNode;
      movedTeamsCount: number;
      movedProjectsCount: number;
      movedMembersCount: number;
      reparentedDepartmentsCount: number;
    }
  | { ok: false; error: string };

/** Consolidate sourceDepartmentId into targetDepartmentId without losing teams, projects, members, or chats. */
export function applyMergeDepartments(params: {
  hierarchy: OrgHierarchy;
  projects: OrgProject[];
  members: OrgAgentMember[];
  conversations: OrgConversation[];
  cronJobs: OrgCronJob[];
  sourceDepartmentId: string;
  targetDepartmentId: string;
}): MergeDepartmentsResult {
  const { sourceDepartmentId, targetDepartmentId } = params;
  if (!sourceDepartmentId || !targetDepartmentId) {
    return { ok: false, error: 'Both sourceDepartmentId and targetDepartmentId are required.' };
  }
  if (sourceDepartmentId === targetDepartmentId) {
    return { ok: false, error: 'Source and target departments must be different.' };
  }

  const sourceDept = params.hierarchy.departments.find((d) => d.id === sourceDepartmentId);
  if (!sourceDept) {
    return { ok: false, error: `Source department "${sourceDepartmentId}" not found.` };
  }
  const targetDept = params.hierarchy.departments.find((d) => d.id === targetDepartmentId);
  if (!targetDept) {
    return { ok: false, error: `Target department "${targetDepartmentId}" not found.` };
  }

  const existingTeamIds = new Set(targetDept.teams.map((t) => t.id));
  const transferredTeams = sourceDept.teams
    .filter((t) => !existingTeamIds.has(t.id))
    .map((t) => reassignTeamDepartment(t, targetDepartmentId));

  const retainedPaths = Array.from(
    new Set(
      [
        ...(targetDept.retainedWorkspacePaths || []),
        sourceDept.workspacePath,
        ...(sourceDept.retainedWorkspacePaths || []),
      ].filter((p): p is string => Boolean(p && p.trim() && p !== targetDept.workspacePath))
    )
  );

  const now = Date.now();
  let movedProjectsCount = 0;
  const nextProjects = params.projects.map((p) => {
    if (p.departmentId !== sourceDepartmentId) return p;
    movedProjectsCount += 1;
    return { ...p, departmentId: targetDepartmentId, updatedAt: now };
  });

  const assignedToTeamOrProject = new Set<string>([
    ...[...targetDept.teams, ...transferredTeams].flatMap((t) => Array.from(collectTeamMemberIds(t))),
    ...nextProjects.filter((p) => p.departmentId === targetDepartmentId).flatMap((p) => p.memberIds || []),
  ]);

  let movedMembersCount = 0;
  const nextMembers: OrgAgentMember[] = [];
  for (const m of params.members) {
    if (m.id === sourceDept.departmentCeoAgent.id && !assignedToTeamOrProject.has(m.id)) {
      continue;
    }
    if (m.departmentId === sourceDepartmentId || (assignedToTeamOrProject.has(m.id) && !m.departmentId)) {
      if (m.departmentId === sourceDepartmentId) movedMembersCount += 1;
      nextMembers.push({ ...m, departmentId: targetDepartmentId });
    } else {
      nextMembers.push(m);
    }
  }

  let reparentedDepartmentsCount = 0;
  const nextDepartments = params.hierarchy.departments
    .filter((d) => d.id !== sourceDepartmentId)
    .map((d) => {
      if (d.id === targetDepartmentId) {
        return {
          ...d,
          parentDepartmentId:
            d.parentDepartmentId === sourceDepartmentId
              ? (sourceDept.parentDepartmentId ?? null)
              : d.parentDepartmentId,
          teams: [...d.teams, ...transferredTeams],
          retainedWorkspacePaths: retainedPaths.length > 0 ? retainedPaths : d.retainedWorkspacePaths,
        };
      }
      if (d.parentDepartmentId === sourceDepartmentId) {
        reparentedDepartmentsCount += 1;
        return { ...d, parentDepartmentId: targetDepartmentId };
      }
      return d;
    });

  const nextHierarchy = syncHierarchyProjectReferences(
    { ...params.hierarchy, departments: nextDepartments, lastUpdated: now },
    nextProjects
  );

  const nextConversations = params.conversations.map((c) => {
    const matchesDept =
      c.departmentId === sourceDepartmentId ||
      c.targetNodeId === sourceDepartmentId ||
      c.targetNodeId === sourceDept.departmentCeoAgent.id;
    if (!matchesDept) return c;
    let targetNodeId = c.targetNodeId;
    if (c.targetNodeId === sourceDepartmentId) {
      targetNodeId = targetDepartmentId;
    } else if (c.targetNodeId === sourceDept.departmentCeoAgent.id) {
      targetNodeId = targetDept.departmentCeoAgent.id;
    }
    return {
      ...c,
      departmentId: targetDepartmentId,
      targetNodeId,
    };
  });

  const nextCronJobs = params.cronJobs.map((j) =>
    j.departmentId === sourceDepartmentId ? { ...j, departmentId: targetDepartmentId } : j
  );

  const updatedTargetDept = nextHierarchy.departments.find((d) => d.id === targetDepartmentId) || targetDept;

  return {
    ok: true,
    hierarchy: nextHierarchy,
    projects: nextProjects,
    members: nextMembers,
    conversations: nextConversations,
    cronJobs: nextCronJobs,
    sourceDepartment: sourceDept,
    targetDepartment: updatedTargetDept,
    movedTeamsCount: transferredTeams.length,
    movedProjectsCount,
    movedMembersCount,
    reparentedDepartmentsCount,
  };
}
