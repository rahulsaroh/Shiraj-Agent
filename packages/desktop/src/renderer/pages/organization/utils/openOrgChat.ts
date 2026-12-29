/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  OrgAgentMember,
  OrgAgentModelConfig,
  OrgConversation,
  OrgDepartmentNode,
  OrgHierarchy,
  OrgProject,
  OrgTeamNode,
} from '@/types/organization';
import type { OrgChatTarget } from './agentTurn';
import { flattenTeams } from './orgCoherence';

/** Resolve only teams explicitly assigned to this project, in assignment order. */
export function assignedProjectTeam(project: OrgProject, department?: OrgDepartmentNode) {
  const teams = flattenTeams(department?.teams ?? []);
  for (const id of project.teamIds ?? []) {
    const team = teams.find((item) => item.id === id && item.teamLeadAgent);
    if (team) return team;
  }
  return undefined;
}

export function hasProjectTeam(project: OrgProject, hierarchy: OrgHierarchy, conversations: OrgConversation[]) {
  return Boolean(
    project.cliDefaults ||
    project.backendTeamId ||
    conversations.some((chat) => chat.projectId === project.id && chat.backendTeamId && chat.mode !== 'workplace') ||
    assignedProjectTeam(
      project,
      hierarchy.departments.find((dept) => dept.id === project.departmentId)
    )
  );
}

export interface ResolvedChatTarget {
  agent: OrgAgentMember;
  conversation: OrgConversation;
  departmentId?: string;
  teamId?: string;
  projectId?: string;
  workspacePath?: string;
  mutatedHierarchy?: OrgHierarchy;
  /** If project head was created, project may need teamIds updated */
  updatedProject?: OrgProject;
}

function findLatestThread(
  conversations: OrgConversation[],
  predicate: (c: OrgConversation) => boolean
): OrgConversation | undefined {
  return conversations.filter(predicate).toSorted((a, b) => b.timestamp - a.timestamp)[0];
}

/**
 * Returns true if the conversation is a Root CEO thread, including legacy
 * threads that were previously misclassified as `agent_direct`.
 */
export function isRootCeoConversation(conv: OrgConversation, rootCeoAgentId?: string): boolean {
  if (conv.projectId || conv.backendTeamId) return false;
  if (conv.type === 'ceo_directive') return true;
  if (conv.targetNodeId === 'root-ceo') return true;
  if (rootCeoAgentId && conv.targetAgentId === rootCeoAgentId) return true;
  return false;
}

export interface ResolvedCeoWorkContext {
  departmentId?: string;
  projectId?: string;
}

function normalizeWorkPath(value: string): string {
  return value.replace(/\\/g, '/').toLowerCase();
}

function nameMatches(text: string, needle: string): boolean {
  return Boolean(needle) && text.toLowerCase().includes(needle);
}

/**
 * Resolves the department/project a Root CEO run is working on without changing
 * the conversation's `projectId`, so the thread stays a CEO thread.
 *
 * Order: a match in the new prompt (work can switch mid-chat) > the previous
 * link (resume keeps context). A dept-only match leaves the project unset so
 * the user can choose one in the chat header.
 */
export function resolveCeoWorkContext(args: {
  prompt: string;
  hierarchy: OrgHierarchy;
  projects: OrgProject[];
  resume?: ResolvedCeoWorkContext;
}): ResolvedCeoWorkContext | undefined {
  const { prompt, hierarchy, projects, resume } = args;

  const text = (prompt || '').trim();
  if (!text) return resume?.departmentId || resume?.projectId ? resume : undefined;
  const normText = normalizeWorkPath(text);

  const projectPaths = (project: OrgProject) =>
    [project.workspacePath, ...(project.workspacePaths ?? []), project.path].filter((value): value is string =>
      Boolean(value)
    );

  let bestProject: OrgProject | undefined;
  for (const project of projects) {
    const byName = nameMatches(text, project.name.toLowerCase());
    const byPath = projectPaths(project).some((path) => {
      const norm = normalizeWorkPath(path);
      return norm.length > 2 && normText.includes(norm);
    });
    if (byName || byPath) {
      bestProject = project;
      break;
    }
  }
  if (bestProject) {
    return { departmentId: bestProject.departmentId, projectId: bestProject.id };
  }

  const dept = hierarchy.departments.find((item) => nameMatches(text, item.name.toLowerCase()));
  if (dept) return { departmentId: dept.id };

  if (resume?.departmentId || resume?.projectId) return resume;

  return undefined;
}

export function resolveProjectHead(project: OrgProject, hierarchy: OrgHierarchy): OrgAgentMember {
  const department = hierarchy.departments.find((item) => item.id === project.departmentId);
  const fallback = department?.departmentCeoAgent ?? hierarchy.rootCeo.ceoAgent;
  return {
    id: `project-head-${project.id}`,
    name: project.name,
    role: 'project_head',
    canonicalAgentId: project.leadAssistantId || '',
    model: project.model || fallback.model,
    workspacePath: project.workspacePath || project.path || undefined,
    status: 'idle',
    assignedTeamIds: [],
    lastActiveAt: null,
  };
}

/** Convert an agent's persisted permanent CLI/model/thought-level preference into conversation runtime fields. */
export function agentPermanentRuntime(agent?: OrgAgentMember): {
  assistantId?: string;
  assistantModel?: OrgAgentModelConfig;
  assistantThoughtLevel?: string;
} {
  const saved = agent?.permanentCli;
  if (!saved?.assistantId) return {};
  return {
    assistantId: saved.assistantId,
    assistantModel: saved.model
      ? {
          modelId: saved.model,
          ...(saved.providerId ? { providerId: saved.providerId } : {}),
          ...(saved.modelName ? { modelName: saved.modelName } : {}),
        }
      : undefined,
    assistantThoughtLevel: saved.thoughtLevel,
  };
}

/**
 * Carry the CLI/model/thought-level settings into a fresh conversation for the same agent.
 * Prefers the agent's persisted permanent CLI choice when set so starting a new chat never
 * reverts to the default AionUi backend, falling back to the previous conversation's pin.
 */
export function newChatRuntime(previous?: OrgConversation, agent?: OrgAgentMember) {
  const permanent = agentPermanentRuntime(agent);
  if (permanent.assistantId) return permanent;
  if (!previous?.assistantId || previous.backendTeamId) return {};
  const { assistantId, assistantModel, assistantThoughtLevel } = previous;
  return { assistantId, assistantModel, assistantThoughtLevel };
}

export function resolveOrgChatTarget(
  target: OrgChatTarget,
  hierarchy: OrgHierarchy,
  projects: OrgProject[],
  conversations: OrgConversation[],
  activeScope: 'workplace' | 'organization',
  t: (key: string, opts?: Record<string, unknown>) => string,
  allMembers?: OrgAgentMember[]
): ResolvedChatTarget | { error: string } {
  const now = Date.now();

  if (target.type === 'ceo') {
    const agent = hierarchy.rootCeo.ceoAgent;
    const latest = findLatestThread(
      conversations,
      (c) => isRootCeoConversation(c, agent.id) && (!c.mode || c.mode === activeScope)
    );
    const existing = target.createNew
      ? undefined
      : (latest ?? findLatestThread(conversations, (c) => isRootCeoConversation(c, agent.id)));
    const conv: OrgConversation = existing ?? {
      ...newChatRuntime(latest, agent),
      id: `conv-ceo-${now}`,
      title: t('team.organization.newChat', { defaultValue: 'New chat' }),
      type: 'ceo_directive',
      sourceNodeId: 'root-ceo',
      targetNodeId: 'root-ceo',
      targetAgentId: agent.id,
      targetRole: agent.role || 'ceo',
      targetAgentName: agent.name,
      targetAgentModel: agent.model,
      timestamp: now,
      summary: '',
      messages: [],
      mode: activeScope,
    };
    return { agent, conversation: conv, workspacePath: hierarchy.rootCeo.workspacePath || undefined };
  }

  if (target.type === 'department_head') {
    const dept = hierarchy.departments.find((d) => d.id === target.id);
    if (!dept) return { error: t('team.organization.agentNotFound', { defaultValue: 'Agent could not be resolved' }) };
    const agent = dept.departmentCeoAgent || dept.pmAgent;
    if (!agent) return { error: t('team.organization.agentNotFound', { defaultValue: 'Agent could not be resolved' }) };
    const latest = findLatestThread(
      conversations,
      (c) => c.targetAgentId === agent.id && !c.projectId && !c.backendTeamId && (!c.mode || c.mode === activeScope)
    );
    const existing = target.createNew ? undefined : latest;
    const conv: OrgConversation = existing ?? {
      ...newChatRuntime(latest, agent),
      id: `conv-dept-${dept.id}-${now}`,
      title: t('team.organization.newChat', { defaultValue: 'New chat' }),
      type: 'agent_direct',
      departmentId: dept.id,
      sourceNodeId: dept.id,
      targetNodeId: dept.id,
      targetAgentId: agent.id,
      targetRole: 'department_head',
      targetAgentName: agent.name,
      targetAgentModel: agent.model,
      timestamp: now,
      summary: '',
      messages: [],
      mode: activeScope,
    };
    return {
      agent,
      conversation: conv,
      departmentId: dept.id,
      workspacePath: dept.workspacePath || hierarchy.rootCeo.workspacePath || undefined,
    };
  }

  if (target.type === 'project_head') {
    const project = projects.find((p) => p.id === target.id);
    if (!project)
      return { error: t('team.organization.agentNotFound', { defaultValue: 'Agent could not be resolved' }) };
    const dept = hierarchy.departments.find((item) => item.id === project.departmentId);
    const agent = resolveProjectHead(project, hierarchy);

    const latest = findLatestThread(
      conversations,
      (c) =>
        (!c.mode || c.mode === activeScope) &&
        !c.backendTeamId &&
        c.projectId === project.id &&
        (c.targetAgentId === agent.id || c.type === 'team_execution')
    );
    const existing = target.createNew ? undefined : latest;
    const conv: OrgConversation = {
      ...(existing ?? {
        ...(project.leadAssistantId
          ? { assistantId: project.leadAssistantId }
          : project.model
            ? {}
            : newChatRuntime(latest?.targetAgentId && latest.targetAgentId !== agent.id ? undefined : latest)),
        id: `conv-proj-${project.id}-${now}`,
        title: t('team.organization.newChat', { defaultValue: 'New chat' }),
        timestamp: now,
        summary: '',
        messages: [],
        mode: activeScope,
      }),
      type: 'team_execution',
      backendConversationId: existing?.targetAgentId === agent.id ? existing.backendConversationId : undefined,
      sourceNodeId: project.id,
      targetNodeId: project.id,
      projectId: project.id,
      teamId: undefined,
      targetAgentId: agent.id,
      targetRole: 'project_head',
      targetAgentName: agent.name,
      targetAgentModel: agent.model,
    };
    return {
      agent,
      conversation: conv,
      departmentId: project.departmentId,
      projectId: project.id,
      workspacePath: agent.workspacePath || dept?.workspacePath || hierarchy.rootCeo.workspacePath,
    };
  }

  if (target.type === 'member') {
    let found: { agent: OrgAgentMember; dept?: OrgDepartmentNode; team?: OrgTeamNode } | null = null;
    for (const dept of hierarchy.departments) {
      if (dept.departmentCeoAgent.id === target.id) {
        found = { agent: dept.departmentCeoAgent, dept };
        break;
      }
      if (dept.pmAgent?.id === target.id) {
        found = { agent: dept.pmAgent, dept };
        break;
      }
      for (const team of dept.teams) {
        if (team.teamLeadAgent.id === target.id) {
          found = { agent: team.teamLeadAgent, dept, team };
          break;
        }
        if (team.hrCoordinatorAgent?.id === target.id) {
          found = { agent: team.hrCoordinatorAgent, dept, team };
          break;
        }
        const spec = team.specialistMembers.find((m) => m.id === target.id || m.canonicalAgentId === target.id);
        if (spec) {
          found = { agent: spec, dept, team };
          break;
        }
      }
      if (found) break;
    }
    if (!found && hierarchy.rootCeo.chiefOfStaffAgent?.id === target.id) {
      found = { agent: hierarchy.rootCeo.chiefOfStaffAgent };
    }
    if (!found && allMembers) {
      const poolMember = allMembers.find((m) => m.id === target.id || m.canonicalAgentId === target.id);
      if (poolMember) {
        const project = target.projectId ? projects.find((p) => p.id === target.projectId) : undefined;
        const dept =
          (project && hierarchy.departments.find((d) => d.id === project.departmentId)) ||
          (poolMember.departmentId ? hierarchy.departments.find((d) => d.id === poolMember.departmentId) : undefined) ||
          hierarchy.departments[0];
        const team =
          dept?.teams.find((tm) => project?.teamIds?.includes(tm.id)) ||
          dept?.teams.find((tm) => poolMember.assignedTeamIds?.includes(tm.id)) ||
          dept?.teams[0];
        found = { agent: poolMember, dept, team };
      }
    }
    if (!found) return { error: t('team.organization.agentNotFound', { defaultValue: 'Agent could not be resolved' }) };

    const project = target.projectId ? projects.find((p) => p.id === target.projectId) : undefined;
    const latest = findLatestThread(
      conversations,
      (c) =>
        c.targetAgentId === found!.agent.id &&
        c.projectId === project?.id &&
        c.type === 'agent_direct' &&
        (!c.mode || c.mode === activeScope)
    );
    const existing = target.createNew
      ? undefined
      : (latest ??
        findLatestThread(
          conversations,
          (c) => c.targetAgentId === found!.agent.id && c.projectId === project?.id && c.type === 'agent_direct'
        ));
    const conv: OrgConversation = existing ?? {
      ...newChatRuntime(latest, found.agent),
      id: `conv-direct-${found.agent.id}-${now}`,
      title: found.agent.name || t('team.organization.newChat', { defaultValue: 'New chat' }),
      type: 'agent_direct',
      departmentId: found.dept?.id,
      sourceNodeId: found.team?.id || found.dept?.id || 'root-ceo',
      targetNodeId: found.agent.id,
      projectId: project?.id,
      teamId: found.team?.id || project?.teamIds?.[0],
      targetAgentId: found.agent.id,
      targetRole: found.agent.role,
      targetAgentName: found.agent.name,
      targetAgentModel: found.agent.model,
      timestamp: now,
      summary: '',
      messages: [],
      mode: activeScope,
    };
    return {
      agent: found.agent,
      conversation: conv,
      departmentId: found.dept?.id,
      teamId: found.team?.id || project?.teamIds?.[0],
      projectId: project?.id,
      workspacePath:
        project?.workspacePath ||
        project?.path ||
        found.team?.workspacePath ||
        found.dept?.workspacePath ||
        hierarchy.rootCeo.workspacePath ||
        undefined,
    };
  }

  return { error: t('team.organization.agentNotFound', { defaultValue: 'Agent could not be resolved' }) };
}
