/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import {
  getOrgStoreSnapshot,
  setOrgStoreSnapshot,
  relocateDepartmentInStore,
  mergeDepartmentsInStore,
  transferProjectInStore,
  transferTeamInStore,
  updateApprovedLineupInStore,
  recordApprovedLineupInStore,
  type ApprovedLineupRecord,
} from './useOrgStore';
import { updateNodeStatus, updateActivityTicker } from './useOrgTelemetryStore';
import { refreshOrgGoals, refreshOrgReport, refreshOrgTasks } from './useOrgTasksStore';
import { requestDepartmentFolder, validateOrgFolder } from '../utils/orgPathUtils';
import { buildOrgDirectory, findOrgOwners } from '../utils/orgDirectory';
import { belongsToProjectRoster, listOrganizationTeammates, listProjectTeamMembers } from '../utils/orgRoster';
import { resolveProjectHead } from '../utils/openOrgChat';
import {
  addProjectMemberSource,
  createTeamShell,
  findTeamInList,
  flattenTeams,
  insertSubTeamInTree,
  mapTeamsRecursive,
  removeProjectMemberSource,
} from '../utils/orgCoherence';
import { createProjectBackendTeam } from './orgBackendTeam';
import { buildOrgTeamKnowledge } from './orgTeamKnowledge';
import { resolveEntityKnowledgeInstructions } from '@/renderer/components/knowledge';
import type {
  ITeamRunStateResponse,
  ITeamMailboxMessage,
  ITeamTaskItem,
  ITeamSlotWork,
} from '@/common/types/team/teamTypes';
import type { OrgDepartmentNode, OrgProject, OrgAgentMember, OrgNodeStatus, OrgTeamNode } from '@/types/organization';
import type { Assistant } from '@/common/types/agent/assistantTypes';

export interface StructureProposal {
  id?: string;
  departments: Array<{
    name: string;
    folder: string;
    description?: string;
    projects?: Array<{
      name: string;
      folder: string;
      description?: string;
    }>;
  }>;
  suggestedMembers?: Array<{
    name: string;
    role: string;
  }>;
}

type ProposalListener = (proposal: StructureProposal) => void;
const proposalListeners = new Set<ProposalListener>();

export function onStructureProposed(listener: ProposalListener): () => void {
  proposalListeners.add(listener);
  return () => {
    proposalListeners.delete(listener);
  };
}

export function emitStructureProposed(proposal: StructureProposal): void {
  for (const listener of proposalListeners) {
    try {
      listener(proposal);
    } catch (err) {
      console.error('[OrgToolExecutor] Error in proposal listener:', err);
    }
  }
}

export type AskUserPayload = {
  asked: boolean;
  question: string;
  members?: unknown;
  suggestedMembers?: unknown;
  projectId?: string;
  project_id?: string;
};

type AskUserListener = (payload: AskUserPayload) => void;
const askUserListeners = new Set<AskUserListener>();

export function onAskUser(listener: AskUserListener): () => void {
  askUserListeners.add(listener);
  return () => {
    askUserListeners.delete(listener);
  };
}

export function emitAskUser(payload: AskUserPayload): void {
  for (const listener of askUserListeners) {
    try {
      listener(payload);
    } catch (err) {
      console.error('[OrgToolExecutor] Error in ask_user listener:', err);
    }
  }
}

/**
 * Executes an organizational tool call against the renderer store.
 * Returns structured results with created entity IDs.
 */
function isNetworkRefused(err: unknown): boolean {
  if (!err) return false;
  const msg = String(err);
  if (msg.includes('ECONNREFUSED') || msg.includes('fetch failed')) return true;
  const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
  if (cause?.code === 'ECONNREFUSED' || String(cause).includes('ECONNREFUSED')) return true;
  return false;
}

let toolMutationQueue: Promise<unknown> = Promise.resolve();

function enqueueToolMutation<T>(fn: () => Promise<T>): Promise<T> {
  const next = toolMutationQueue.then(fn, fn);
  toolMutationQueue = next.catch(() => {});
  return next;
}

function normalizeFolderForCompare(folderPath?: string | null): string {
  if (!folderPath) return '';
  return folderPath.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function resolveMemberMatchesRef(member: OrgAgentMember | null | undefined, ref: string): boolean {
  if (!member) return false;
  const normalized = ref.trim().toLowerCase();
  return (
    member.id.toLowerCase() === normalized ||
    member.canonicalAgentId.toLowerCase() === normalized ||
    member.name.trim().toLowerCase() === normalized
  );
}

function mergeMemberSkills(
  currentSkills: string[] | undefined,
  opts: { skills?: unknown[]; addSkills?: unknown[]; removeSkills?: unknown[] }
): string[] {
  let next = Array.isArray(currentSkills) ? currentSkills.map((s) => String(s).trim()).filter(Boolean) : [];
  if (Array.isArray(opts.skills)) {
    next = [];
    for (const s of opts.skills) {
      const val = String(s).trim();
      if (val && !next.some((existing) => existing.toLowerCase() === val.toLowerCase())) {
        next.push(val);
      }
    }
  }
  if (Array.isArray(opts.addSkills)) {
    for (const s of opts.addSkills) {
      const val = String(s).trim();
      if (val && !next.some((existing) => existing.toLowerCase() === val.toLowerCase())) {
        next.push(val);
      }
    }
  }
  if (Array.isArray(opts.removeSkills)) {
    const toRemove = new Set(opts.removeSkills.map((s) => String(s).trim().toLowerCase()).filter(Boolean));
    next = next.filter((s) => !toRemove.has(s.toLowerCase()));
  }
  return next;
}

type OrgToolMeta = {
  agentId?: string;
  role?: string;
  deptId?: string;
  projectId?: string;
  deptWorkspacePath?: string;
};

function persistMembersAndAttachToTeam(
  store: ReturnType<typeof getOrgStoreSnapshot>,
  opts: {
    departmentId: string;
    targetTeam?: OrgTeamNode;
    newMembers: OrgAgentMember[];
    specialistsToAdd: OrgAgentMember[];
  }
): void {
  const { departmentId, targetTeam, newMembers, specialistsToAdd } = opts;
  if (newMembers.length > 0) {
    const nextMembers = [...(store.members || []), ...newMembers];
    store.members = nextMembers;
    try {
      localStorage.setItem('aionui:org-members', JSON.stringify(nextMembers));
      void ipcBridge.org.saveData('aionui:org-members', JSON.stringify(nextMembers)).catch(() => {});
      void ipcBridge.org.saveMembers(nextMembers).catch(() => {});
    } catch {}
  }

  if (targetTeam && specialistsToAdd.length > 0) {
    const nextHierarchy: typeof store.hierarchy = {
      ...store.hierarchy,
      lastUpdated: Date.now(),
      departments: store.hierarchy.departments.map((d) =>
        d.id === departmentId
          ? {
              ...d,
              teams: d.teams.map((t) =>
                t.id === targetTeam.id
                  ? {
                      ...t,
                      specialistMembers: [...t.specialistMembers, ...specialistsToAdd],
                      lastActiveAt: Date.now(),
                    }
                  : t
              ),
            }
          : d
      ),
    };
    store.hierarchy = nextHierarchy;
    try {
      localStorage.setItem('aionui:org-hierarchy', JSON.stringify(nextHierarchy));
      void ipcBridge.org.saveData('aionui:org-hierarchy', JSON.stringify(nextHierarchy)).catch(() => {});
    } catch {}
  }

  setOrgStoreSnapshot({
    members: store.members,
    hierarchy: store.hierarchy,
  });
}

function normalizeKnowledgeRepoIds(args: Record<string, unknown>): string[] {
  const ids = [
    ...(args.knowledgeRepoId ? [String(args.knowledgeRepoId).trim()] : []),
    ...(Array.isArray(args.knowledgeRepoIds) ? args.knowledgeRepoIds.map((id) => String(id).trim()) : []),
    ...(Array.isArray(args.addKnowledgeRepoIds) ? args.addKnowledgeRepoIds.map((id) => String(id).trim()) : []),
  ].filter(Boolean);
  return Array.from(new Set(ids));
}

async function assignKnowledgeReposToMember(
  memberId: string,
  repoIds: string[],
  opts?: { replace?: boolean; whenToUseHint?: string }
): Promise<string[]> {
  if (repoIds.length === 0 && !opts?.replace) {
    return [];
  }
  const memberKey = `org:${memberId}`;
  for (const repoId of repoIds) {
    await ipcBridge.knowledgeRepo.setTrust({ id: repoId, trustStatus: 'trusted' });
  }
  const existing = opts?.replace ? undefined : await ipcBridge.knowledgeRepo.getAssignment(memberKey);
  const mergedIds = opts?.replace
    ? Array.from(new Set(repoIds))
    : Array.from(new Set([...(existing?.repoIds || []), ...repoIds]));
  await ipcBridge.knowledgeRepo.setAssignment({
    memberKey,
    assignment: {
      repoIds: mergedIds,
      whenToUseHint: opts?.whenToUseHint?.trim() || existing?.whenToUseHint,
    },
  });
  return mergedIds;
}

function resolveScopedOrgMember(
  store: ReturnType<typeof getOrgStoreSnapshot>,
  memberRef: string,
  meta?: OrgToolMeta
): OrgAgentMember {
  const ref = memberRef.trim();
  if (!ref) {
    throw new Error('Member reference ("memberId") is required.');
  }

  const callerRole = meta?.role ? String(meta.role).trim() : undefined;
  const metaDeptId = meta?.deptId ? String(meta.deptId).trim() : undefined;
  const isDeptScoped = (callerRole === 'department_head' || callerRole === 'team_lead') && Boolean(metaDeptId);

  let foundMember: OrgAgentMember | undefined = (store.members || []).find((m) => resolveMemberMatchesRef(m, ref));
  let foundDeptId: string | null | undefined = foundMember?.departmentId;

  if (!foundMember) {
    for (const dept of store.hierarchy.departments) {
      for (const team of dept.teams) {
        const candidates = [
          team.teamLeadAgent,
          team.hrCoordinatorAgent,
          ...(team.specialistMembers || []),
          ...(team.members || []),
        ];
        const match = candidates.find((m) => resolveMemberMatchesRef(m, ref));
        if (match) {
          foundMember = match;
          foundDeptId = match.departmentId ?? dept.id;
          break;
        }
      }
      if (foundMember) break;
    }
  }

  if (!foundMember) {
    const knownNames = listOrganizationTeammates(store.hierarchy.departments, store.members || [])
      .map((m) => m.name)
      .filter(Boolean);
    const hint = knownNames.length > 0 ? ` Available teammates: ${knownNames.join(', ')}.` : '';
    throw new Error(`Member "${ref}" not found in the organization.${hint}`);
  }

  if (isDeptScoped && metaDeptId) {
    const belongsToOtherDept = Boolean(foundDeptId && foundDeptId !== metaDeptId);
    const inAnotherDeptTeam = store.hierarchy.departments.some(
      (d) =>
        d.id !== metaDeptId &&
        d.teams.some((t) =>
          [t.teamLeadAgent, t.hrCoordinatorAgent, ...(t.specialistMembers || []), ...(t.members || [])].some((m) =>
            resolveMemberMatchesRef(m, foundMember!.id)
          )
        )
    );
    const inOwnDeptTeam = store.hierarchy.departments.some(
      (d) =>
        d.id === metaDeptId &&
        d.teams.some((t) =>
          [t.teamLeadAgent, t.hrCoordinatorAgent, ...(t.specialistMembers || []), ...(t.members || [])].some((m) =>
            resolveMemberMatchesRef(m, foundMember!.id)
          )
        )
    );
    if (belongsToOtherDept || (inAnotherDeptTeam && !inOwnDeptTeam)) {
      throw new Error(
        `Access denied: ${callerRole} cannot modify member "${foundMember.name}" outside department "${metaDeptId}".`
      );
    }
  }

  return foundMember;
}

function updateOrgMemberInStore(
  store: ReturnType<typeof getOrgStoreSnapshot>,
  memberRef: string,
  args: Record<string, unknown>,
  meta?: OrgToolMeta
): OrgAgentMember {
  if (!memberRef.trim()) {
    throw new Error('update_member requires "memberId".');
  }
  const foundMember = resolveScopedOrgMember(store, memberRef, meta);

  const nextSkills = mergeMemberSkills(foundMember.skills, {
    skills: Array.isArray(args.skills) ? args.skills : undefined,
    addSkills: Array.isArray(args.addSkills) ? args.addSkills : undefined,
    removeSkills: Array.isArray(args.removeSkills) ? args.removeSkills : undefined,
  });

  const patch: Partial<OrgAgentMember> = {
    skills: nextSkills,
  };
  if (typeof args.name === 'string' && args.name.trim()) patch.name = args.name.trim();
  if (typeof args.role === 'string' && args.role.trim()) patch.role = args.role.trim();
  if (args.title !== undefined) patch.title = args.title ? String(args.title).trim() : undefined;
  if (args.systemPrompt !== undefined) patch.systemPrompt = String(args.systemPrompt);
  if (args.assistant_backend !== undefined) {
    patch.assistant_backend = args.assistant_backend ? String(args.assistant_backend).trim() : undefined;
  }
  if (args.linkedAssistantId !== undefined) {
    patch.linkedAssistantId = args.linkedAssistantId ? String(args.linkedAssistantId).trim() : undefined;
  }
  if (args.workspacePath !== undefined) {
    patch.workspacePath = args.workspacePath ? String(args.workspacePath).trim() : null;
  }
  if (args.model !== undefined) {
    if (typeof args.model === 'string') {
      patch.model = args.model.trim() ? { modelId: args.model.trim() } : undefined;
    } else if (args.model && typeof args.model === 'object') {
      patch.model = args.model as OrgAgentMember['model'];
    } else {
      patch.model = undefined;
    }
  }

  const targetId = foundMember.id;
  const targetCanonicalId = foundMember.canonicalAgentId;
  const matchesTarget = (m: OrgAgentMember | null | undefined): boolean =>
    Boolean(m && (m.id === targetId || m.canonicalAgentId === targetCanonicalId));

  let updatedMember: OrgAgentMember = { ...foundMember, ...patch, id: foundMember.id };

  const nextMembers = (store.members || []).map((m) => {
    if (!matchesTarget(m)) return m;
    updatedMember = { ...m, ...patch, id: m.id };
    return updatedMember;
  });
  store.members = nextMembers;

  let hierarchyChanged = false;
  const nextDepartments = store.hierarchy.departments.map((dept) => ({
    ...dept,
    teams: dept.teams.map((team) => {
      const leadMatch = matchesTarget(team.teamLeadAgent);
      const hrMatch = matchesTarget(team.hrCoordinatorAgent);
      const specMatch = (team.specialistMembers || []).some(matchesTarget);
      const flatMatch = (team.members || []).some(matchesTarget);
      if (!leadMatch && !hrMatch && !specMatch && !flatMatch) return team;
      hierarchyChanged = true;
      return {
        ...team,
        teamLeadAgent: leadMatch ? { ...team.teamLeadAgent, ...patch, id: team.teamLeadAgent.id } : team.teamLeadAgent,
        hrCoordinatorAgent:
          hrMatch && team.hrCoordinatorAgent
            ? { ...team.hrCoordinatorAgent, ...patch, id: team.hrCoordinatorAgent.id }
            : team.hrCoordinatorAgent,
        specialistMembers: (team.specialistMembers || []).map((m) =>
          matchesTarget(m) ? { ...m, ...patch, id: m.id } : m
        ),
        ...(team.members
          ? { members: team.members.map((m) => (matchesTarget(m) ? { ...m, ...patch, id: m.id } : m)) }
          : {}),
        lastActiveAt: Date.now(),
      };
    }),
  }));

  try {
    localStorage.setItem('aionui:org-members', JSON.stringify(nextMembers));
    void ipcBridge.org.saveData('aionui:org-members', JSON.stringify(nextMembers)).catch(() => {});
    void ipcBridge.org.saveMembers(nextMembers).catch(() => {});
  } catch {}

  if (hierarchyChanged) {
    store.hierarchy = {
      ...store.hierarchy,
      departments: nextDepartments,
      lastUpdated: Date.now(),
    };
    try {
      localStorage.setItem('aionui:org-hierarchy', JSON.stringify(store.hierarchy));
      void ipcBridge.org.saveData('aionui:org-hierarchy', JSON.stringify(store.hierarchy)).catch(() => {});
    } catch {}
    setOrgStoreSnapshot({ members: nextMembers, hierarchy: store.hierarchy });
  } else {
    setOrgStoreSnapshot({ members: nextMembers });
  }

  return updatedMember;
}

export async function executeOrgToolInStore(
  tool: string,
  args: Record<string, unknown>,
  meta?: { agentId?: string; role?: string; deptId?: string; projectId?: string; deptWorkspacePath?: string }
): Promise<unknown> {
  try {
    const store = getOrgStoreSnapshot();

    switch (tool) {
      case 'resolve_knowledge_targets': {
        const rawRefs = [
          ...(args.memberId ? [String(args.memberId).trim()] : []),
          ...(Array.isArray(args.memberIds) ? args.memberIds.map((id: unknown) => String(id).trim()) : []),
        ].filter(Boolean);

        const resolvedMembersMap = new Map<string, { id: string; name: string; memberKey: string }>();
        for (const ref of rawRefs) {
          const member = resolveScopedOrgMember(store, ref, meta);
          resolvedMembersMap.set(member.id, {
            id: member.id,
            name: member.name,
            memberKey: `org:${member.id}`,
          });
        }

        let resolvedProject: { id: string; name: string; memberKey: string; workspacePath?: string } | null = null;
        const projectRef = args.projectId ? String(args.projectId).trim() : '';
        if (projectRef) {
          const proj = store.projects.find(
            (p) => p.id === projectRef || p.name.trim().toLowerCase() === projectRef.toLowerCase()
          );
          if (!proj) {
            throw new Error(`Project "${projectRef}" not found.`);
          }
          const callerRole = meta?.role ? String(meta.role).trim() : undefined;
          const metaDeptId = meta?.deptId ? String(meta.deptId).trim() : undefined;
          if (
            (callerRole === 'department_head' || callerRole === 'team_lead') &&
            metaDeptId &&
            proj.departmentId !== metaDeptId
          ) {
            throw new Error(
              `Access denied: ${callerRole} can only attach knowledge to projects in its own department (${metaDeptId}), not "${proj.departmentId}".`
            );
          }
          resolvedProject = {
            id: proj.id,
            name: proj.name,
            memberKey: `project:${proj.id}`,
            workspacePath: proj.workspacePath || undefined,
          };
        }

        return {
          members: Array.from(resolvedMembersMap.values()),
          project: resolvedProject,
        };
      }

      case 'find_owner': {
        const query = String(args.query || args.topic || args.path || '').trim();
        if (!query) {
          return { success: false, error: 'find_owner requires "query" (a topic, artifact name, or folder path).' };
        }
        const directory = buildOrgDirectory({
          hierarchy: store.hierarchy,
          projects: store.projects,
          members: store.members,
        });
        const matches = findOrgOwners(directory, query, 5);
        return {
          success: true,
          query,
          matches,
          message:
            matches.length > 0
              ? `Found ${matches.length} owning department(s). Contact the named owner and read only that folder.`
              : 'No department owns this topic. Ask the user or the Root CEO before searching further.',
        };
      }

      case 'list_org': {
        const memberMap = new Map<string, { id: string; name: string; role: string; skills?: string[] }>();
        for (const m of store.members || []) {
          if (m && m.id) {
            memberMap.set(m.id, { id: m.id, name: m.name, role: m.role, skills: m.skills });
          }
        }
        for (const d of store.hierarchy.departments) {
          for (const t of d.teams) {
            for (const sm of t.specialistMembers || []) {
              if (sm && sm.id && !memberMap.has(sm.id)) {
                memberMap.set(sm.id, { id: sm.id, name: sm.name, role: sm.role, skills: sm.skills });
              }
            }
          }
        }

        const depts = store.hierarchy.departments.map((d) => ({
          id: d.id,
          name: d.name,
          workspacePath: d.workspacePath,
          description: d.description,
          teams: d.teams.map((t) => ({
            id: t.id,
            name: t.name,
            specialistMembers: (t.specialistMembers || []).map((sm) => ({
              id: sm.id,
              name: sm.name,
              role: sm.role,
            })),
          })),
          projects: store.projects
            .filter((p) => p.departmentId === d.id)
            .map((p) => ({
              id: p.id,
              name: p.name,
              workspacePath: p.workspacePath,
              goal: p.goal,
              memberIds: p.memberIds || [],
            })),
        }));

        const projs = store.projects.map((p) => ({
          id: p.id,
          name: p.name,
          departmentId: p.departmentId,
          workspacePath: p.workspacePath,
          goal: p.goal,
          memberIds: p.memberIds || [],
        }));

        const members = Array.from(memberMap.values());

        return {
          masterRoot: store.hierarchy.rootCeo.workspacePath || null,
          departments: depts,
          projects: projs,
          members,
          departmentsCount: depts.length,
          projectsCount: projs.length,
          membersCount: members.length,
        };
      }

      case 'move_department': {
        if (meta?.role !== 'ceo') throw new Error('Only the Root CEO can move a department.');
        return await relocateDepartmentInStore(
          String(args.departmentId || ''),
          String(args.folder || ''),
          args.resume === true
        );
      }

      case 'merge_departments': {
        if (meta?.role !== 'ceo') throw new Error('Only the Root CEO can merge departments.');
        const res = await mergeDepartmentsInStore(
          String(args.sourceDepartmentId || ''),
          String(args.targetDepartmentId || ''),
          args.targetFolder ? { targetFolder: String(args.targetFolder) } : undefined
        );
        if (!res.success) throw new Error(res.error);
        return res;
      }

      case 'transfer_project': {
        if (meta?.role !== 'ceo') throw new Error('Only the Root CEO can transfer projects.');
        const res = await transferProjectInStore(String(args.projectId || ''), String(args.targetDepartmentId || ''));
        if (!res.success) throw new Error(res.error);
        return res;
      }

      case 'transfer_team': {
        if (meta?.role !== 'ceo') throw new Error('Only the Root CEO can transfer teams.');
        const targetParentTeamId =
          args.targetParentTeamId === null
            ? null
            : args.targetParentTeamId !== undefined
              ? String(args.targetParentTeamId)
              : undefined;
        const res = await transferTeamInStore(
          String(args.teamId || ''),
          String(args.targetDepartmentId || ''),
          targetParentTeamId
        );
        if (!res.success) throw new Error(res.error);
        return res;
      }

      case 'create_department': {
        const name = String(args.name || '').trim();
        const folder = String(args.folder || '').trim();
        const description = args.description ? String(args.description) : undefined;

        if (!name || !folder) {
          throw new Error('create_department requires "name" and "folder".');
        }

        // Check duplicate name
        if (store.hierarchy.departments.some((d) => d.name.toLowerCase() === name.toLowerCase())) {
          throw new Error(`A department with name "${name}" already exists.`);
        }

        const masterRoot = store.hierarchy.rootCeo.workspacePath || (await ipcBridge.org.getMasterRoot()) || undefined;

        if (!masterRoot) {
          throw new Error('Cannot create department: No master root configured (fail closed).');
        }

        const internal = await validateOrgFolder(folder, masterRoot, 'department');
        const check = internal.valid
          ? { success: true as const, folder: internal.resolvedPath || folder }
          : await requestDepartmentFolder(folder);
        if (check.success === false) {
          if (check.cancelled) return { success: false, cancelled: true };
          throw new Error(`Invalid department folder "${folder}": ${check.error || 'outside root'}`);
        }

        const deptId = `dept-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
        const resolvedFolder = check.folder;

        const newDept: OrgDepartmentNode = {
          id: deptId,
          name,
          description,
          workspacePath: resolvedFolder,
          parentDepartmentId: null,
          lastActiveAt: null,
          teams: [],
          linkedProjects: [],
          departmentCeoAgent: {
            id: `agent-${deptId}`,
            canonicalAgentId: `c-${deptId}`,
            name: `${name} Head`,
            role: 'department_head',
            status: 'idle',
            assignedTeamIds: [],
            workspacePath: resolvedFolder,
            lastActiveAt: null,
          },
          status: 'idle',
        };

        const nextHierarchy = {
          ...store.hierarchy,
          departments: [...store.hierarchy.departments, newDept],
          lastUpdated: Date.now(),
        };

        store.hierarchy = nextHierarchy;
        try {
          localStorage.setItem('aionui:org-hierarchy', JSON.stringify(nextHierarchy));
          void ipcBridge.org.saveData('aionui:org-hierarchy', JSON.stringify(nextHierarchy)).catch(() => {});
        } catch {}
        // Notify React subscribers so the sidebar re-renders with the new department
        setOrgStoreSnapshot({ hierarchy: nextHierarchy });

        return {
          id: newDept.id,
          name: newDept.name,
          folder: newDept.workspacePath,
          created: true,
        };
      }

      case 'create_project': {
        return await enqueueToolMutation(async () => {
          const liveStore = getOrgStoreSnapshot();
          const departmentId = String(args.departmentId || meta?.deptId || '').trim();
          const name = String(args.name || '').trim();
          const folder = String(args.folder || '').trim();
          const goal = args.goal ? String(args.goal) : undefined;
          const memberIds = Array.isArray(args.memberIds) ? args.memberIds : [];

          if (!departmentId || !name || !folder) {
            throw new Error('create_project requires "departmentId", "name", and "folder".');
          }

          const dept = liveStore.hierarchy.departments.find((d) => d.id === departmentId);
          if (!dept) {
            throw new Error(`Parent department "${departmentId}" not found.`);
          }

          // Scope check: department_head/team_lead can only create projects in their own department
          const callerRole = meta?.role ? String(meta.role).trim() : undefined;
          const metaDeptId = meta?.deptId ? String(meta.deptId).trim() : undefined;
          if ((callerRole === 'department_head' || callerRole === 'team_lead') && metaDeptId) {
            if (departmentId !== metaDeptId) {
              throw new Error(
                `Access denied: ${callerRole} can only create projects in its own department (${metaDeptId}), not "${departmentId}".`
              );
            }
          }

          const masterRoot =
            liveStore.hierarchy.rootCeo.workspacePath || (await ipcBridge.org.getMasterRoot()) || undefined;
          const parentRoot = dept.workspacePath || masterRoot;

          if (!parentRoot) {
            throw new Error('Cannot create project: No parent folder configured (fail closed).');
          }

          const check = await validateOrgFolder(folder, parentRoot, 'project');
          if (!check.valid) {
            throw new Error(`Invalid project folder "${folder}": ${check.error || 'outside parent boundary'}`);
          }

          const resolvedFolder = check.resolvedPath || folder;
          const normalizedTargetFolder = normalizeFolderForCompare(resolvedFolder);
          const existingProject = liveStore.projects.find(
            (p) =>
              p.departmentId === departmentId &&
              (normalizeFolderForCompare(p.workspacePath || p.path) === normalizedTargetFolder ||
                p.name.trim().toLowerCase() === name.toLowerCase())
          );
          if (existingProject) {
            return {
              id: existingProject.id,
              name: existingProject.name,
              departmentId: existingProject.departmentId,
              folder: existingProject.workspacePath || existingProject.path,
              backendTeamId: existingProject.backendTeamId,
              created: false,
              alreadyExists: true,
            };
          }

          const projId = `proj-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

          const activeScope = liveStore.activeScope || 'organization';
          const backendTeamId =
            activeScope === 'workplace'
              ? await createProjectBackendTeam({
                  name,
                  workspacePath: resolvedFolder,
                  description: goal,
                  masterRoot: parentRoot,
                })
              : undefined;
          const now = Date.now();
          const newProj: OrgProject = {
            id: projId,
            name,
            departmentId,
            workspacePath: resolvedFolder,
            path: resolvedFolder,
            goal,
            memberIds,
            status: 'active',
            teamIds: [],
            backendTeamId,
            mode: activeScope,
            createdAt: now,
            updatedAt: now,
          };

          const currentStore = getOrgStoreSnapshot();
          const nextProjects = [...currentStore.projects, newProj];
          const nextHierarchy = {
            ...currentStore.hierarchy,
            departments: currentStore.hierarchy.departments.map((d) =>
              d.id === departmentId
                ? {
                    ...d,
                    linkedProjects: [
                      ...(d.linkedProjects || []),
                      { id: newProj.id, name: newProj.name, path: newProj.workspacePath || undefined },
                    ],
                  }
                : d
            ),
            lastUpdated: now,
          };

          try {
            let combinedProjects = nextProjects;
            const rawExisting = localStorage.getItem('aionui:org-projects');
            if (rawExisting) {
              const parsed = JSON.parse(rawExisting) as OrgProject[];
              if (Array.isArray(parsed)) {
                const scopedIds = new Set(nextProjects.map((p) => p.id));
                const retainedOtherScope = parsed.filter(
                  (p) => (p.mode ?? 'organization') !== activeScope && !scopedIds.has(p.id)
                );
                combinedProjects = [...nextProjects, ...retainedOtherScope];
              }
            }
            localStorage.setItem('aionui:org-projects', JSON.stringify(combinedProjects));
            localStorage.setItem('aionui:org-hierarchy', JSON.stringify(nextHierarchy));
            void ipcBridge.org.saveData?.('aionui:org-projects', JSON.stringify(combinedProjects))?.catch(() => {});
            void ipcBridge.org.saveData?.('aionui:org-hierarchy', JSON.stringify(nextHierarchy))?.catch(() => {});
            void ipcBridge.org.saveProjects?.({ projects: nextProjects, mode: activeScope })?.catch(() => {});
          } catch {}
          // Notify React subscribers so the sidebar re-renders with the new project
          setOrgStoreSnapshot({ projects: nextProjects, hierarchy: nextHierarchy });

          return {
            id: newProj.id,
            name: newProj.name,
            departmentId: newProj.departmentId,
            folder: newProj.workspacePath,
            backendTeamId: newProj.backendTeamId,
            created: true,
          };
        });
      }

      case 'create_team': {
        const departmentId = String(args.departmentId || meta?.deptId || '').trim();
        const name = String(args.name || '').trim();
        const parentTeamId = args.parentTeamId ? String(args.parentTeamId).trim() : null;

        if (!departmentId || !name) {
          throw new Error('create_team requires "departmentId" and "name".');
        }

        const dept = store.hierarchy.departments.find((d) => d.id === departmentId);
        if (!dept) {
          throw new Error(`Parent department "${departmentId}" not found.`);
        }

        const callerRole = meta?.role ? String(meta.role).trim() : undefined;
        const metaDeptId = meta?.deptId ? String(meta.deptId).trim() : undefined;
        if ((callerRole === 'department_head' || callerRole === 'team_lead') && metaDeptId) {
          if (departmentId !== metaDeptId) {
            throw new Error(
              `Access denied: ${callerRole} can only create teams in its own department (${metaDeptId}), not "${departmentId}".`
            );
          }
        }

        if (parentTeamId) {
          const parentFound = findTeamInList(dept.teams, parentTeamId);
          if (!parentFound) {
            throw new Error(`Parent team "${parentTeamId}" not found in department "${departmentId}".`);
          }
          if (parentFound.depth >= 5) {
            throw new Error(`Cannot create sub-team "${name}": maximum team nesting depth of 5 reached.`);
          }
          const existingSub = (parentFound.team.subTeams ?? []).find(
            (t) => t.name.trim().toLowerCase() === name.trim().toLowerCase()
          );
          if (existingSub) {
            return {
              id: existingSub.id,
              name: existingSub.name,
              departmentId: existingSub.departmentId,
              parentTeamId: existingSub.parentTeamId ?? parentTeamId,
              alreadyExisted: true,
            };
          }
        } else {
          // If a team with this name already exists at root of this department, reuse it instead of creating duplicates
          const existingTeam = dept.teams.find((t) => t.name.trim().toLowerCase() === name.trim().toLowerCase());
          if (existingTeam) {
            return {
              id: existingTeam.id,
              name: existingTeam.name,
              departmentId: existingTeam.departmentId,
              parentTeamId: existingTeam.parentTeamId ?? null,
              alreadyExisted: true,
            };
          }
        }

        const newTeam = createTeamShell(departmentId, name, undefined, parentTeamId);
        const nextHierarchy = {
          ...store.hierarchy,
          lastUpdated: Date.now(),
          departments: store.hierarchy.departments.map((d) =>
            d.id === departmentId
              ? {
                  ...d,
                  teams: parentTeamId ? insertSubTeamInTree(d.teams, parentTeamId, newTeam) : [...d.teams, newTeam],
                  lastActiveAt: Date.now(),
                }
              : d
          ),
        };

        store.hierarchy = nextHierarchy;
        try {
          localStorage.setItem('aionui:org-hierarchy', JSON.stringify(nextHierarchy));
          void ipcBridge.org.saveData('aionui:org-hierarchy', JSON.stringify(nextHierarchy)).catch(() => {});
        } catch {}
        // Notify React subscribers so the sidebar re-renders with the new team
        setOrgStoreSnapshot({ hierarchy: nextHierarchy });

        return {
          id: newTeam.id,
          name: newTeam.name,
          departmentId,
          created: true,
        };
      }

      case 'hire_member': {
        const name = String(args.name || '').trim();
        const role = String(args.role || '').trim();
        const title = args.title ? String(args.title).trim() : undefined;
        const skills = Array.isArray(args.skills) ? args.skills : [];
        const systemPrompt = args.systemPrompt ? String(args.systemPrompt) : undefined;
        let projectId = args.projectId ? String(args.projectId).trim() : undefined;
        let teamId = args.teamId ? String(args.teamId).trim() : undefined;
        const departmentId = args.departmentId ? String(args.departmentId).trim() : undefined;
        const requestedKnowledgeRepoIds = normalizeKnowledgeRepoIds(args);
        const whenToUseHint = args.whenToUseHint ? String(args.whenToUseHint).trim() : undefined;

        if (!name || !role) {
          throw new Error('hire_member requires "name" and "role".');
        }

        // Scope check: department_head/team_lead must have deptId bound
        const metaDeptId = meta?.deptId ? String(meta.deptId).trim() : undefined;
        const effectiveDeptId = departmentId || metaDeptId;

        // Auto-resolve teamId if not explicitly provided
        if (!teamId) {
          const metaTeamId = (meta as { teamId?: string } | undefined)?.teamId;
          if (metaTeamId) {
            teamId = String(metaTeamId).trim();
          } else if (projectId) {
            const proj = store.projects.find((p) => p.id === projectId);
            if (proj && Array.isArray(proj.teamIds) && proj.teamIds.length > 0) {
              teamId = proj.teamIds[0];
            } else if (proj && proj.departmentId) {
              const dept = store.hierarchy.departments.find((d) => d.id === proj.departmentId);
              if (dept && dept.teams.length > 0) {
                teamId = dept.teams[0].id;
                if (proj.teamIds && !proj.teamIds.includes(teamId)) {
                  proj.teamIds.push(teamId);
                }
              }
            }
          }
          if (!teamId && effectiveDeptId) {
            const dept = store.hierarchy.departments.find((d) => d.id === effectiveDeptId);
            if (dept && dept.teams.length > 0) {
              teamId = dept.teams[0].id;
            }
          }
        }

        // Dedupe: check for existing member with same name + role (case-insensitive)
        const existingMembers = store.members || [];
        const existing = existingMembers.find(
          (m) => m.name.toLowerCase() === name.toLowerCase() && m.role.toLowerCase() === role.toLowerCase()
        );

        let memberToUse: OrgAgentMember;
        let created = false;

        if (existing) {
          // Reuse existing member
          memberToUse = existing;
          created = false;
          if (teamId && !memberToUse.assignedTeamIds?.includes(teamId)) {
            memberToUse.assignedTeamIds = [...(memberToUse.assignedTeamIds || []), teamId];
            const nextMembers = existingMembers.map((m) => (m.id === memberToUse.id ? memberToUse : m));
            store.members = nextMembers;
            try {
              localStorage.setItem('aionui:org-members', JSON.stringify(nextMembers));
              void ipcBridge.org.saveData('aionui:org-members', JSON.stringify(nextMembers)).catch(() => {});
              void ipcBridge.org.saveMembers(nextMembers).catch(() => {});
            } catch {}
            setOrgStoreSnapshot({ members: nextMembers });
          }
        } else {
          // Create new member
          const memberId = `m-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
          memberToUse = {
            id: memberId,
            canonicalAgentId: `c-${memberId}`,
            name,
            role,
            ...(title ? { title } : {}),
            skills,
            systemPrompt,
            status: 'idle',
            assignedTeamIds: teamId ? [teamId] : [],
            lastActiveAt: null,
            departmentId: effectiveDeptId || null,
          };

          const nextMembers = [...existingMembers, memberToUse];
          store.members = nextMembers;
          try {
            localStorage.setItem('aionui:org-members', JSON.stringify(nextMembers));
            void ipcBridge.org.saveData('aionui:org-members', JSON.stringify(nextMembers)).catch(() => {});
            void ipcBridge.org.saveMembers(nextMembers).catch(() => {});
          } catch {}
          // Notify React subscribers so the sidebar re-renders with the new member
          setOrgStoreSnapshot({ members: nextMembers });
          created = true;
        }

        // If teamId provided, assign member to that team
        if (teamId) {
          let teamFound = false;
          const nextDepartments = store.hierarchy.departments.map((d) => ({
            ...d,
            teams: d.teams.map((t) => {
              if (t.id === teamId) {
                teamFound = true;
                const currentSpecs = t.specialistMembers || [];
                const alreadyMember = currentSpecs.some(
                  (m) => m.id === memberToUse.id || m.canonicalAgentId === memberToUse.canonicalAgentId
                );
                if (alreadyMember) return t;
                return {
                  ...t,
                  specialistMembers: [...currentSpecs, { ...memberToUse, assignedTeamIds: [t.id] }],
                  lastActiveAt: Date.now(),
                };
              }
              return t;
            }),
          }));
          if (teamFound) {
            store.hierarchy = {
              ...store.hierarchy,
              departments: nextDepartments,
              lastUpdated: Date.now(),
            };
            try {
              localStorage.setItem('aionui:org-hierarchy', JSON.stringify(store.hierarchy));
              void ipcBridge.org.saveData('aionui:org-hierarchy', JSON.stringify(store.hierarchy)).catch(() => {});
            } catch {}
            // Notify React subscribers so the sidebar re-renders with team members
            setOrgStoreSnapshot({ hierarchy: store.hierarchy });
          }
        }

        // If projectId provided, assign member to that project
        if (projectId) {
          const proj = store.projects.find((p) => p.id === projectId);
          if (proj) {
            // Scope check: project must belong to caller's department
            if (effectiveDeptId && proj.departmentId !== effectiveDeptId) {
              throw new Error(
                `Access denied: cannot assign member to project "${projectId}" outside your department (${effectiveDeptId}).`
              );
            }

            const nextProject = addProjectMemberSource(proj, memberToUse.id, 'direct');
            if (nextProject !== proj) {
              const nextProjects = store.projects.map((p) => (p.id === projectId ? nextProject : p));
              store.projects = nextProjects;
              try {
                localStorage.setItem('aionui:org-projects', JSON.stringify(nextProjects));
                void ipcBridge.org.saveData('aionui:org-projects', JSON.stringify(nextProjects)).catch(() => {});
              } catch {}
              // Notify React subscribers so the sidebar re-renders
              setOrgStoreSnapshot({ projects: nextProjects });
            }
          }
        }

        let attachedKnowledgeRepoIds: string[] = [];
        if (requestedKnowledgeRepoIds.length > 0) {
          attachedKnowledgeRepoIds = await assignKnowledgeReposToMember(memberToUse.id, requestedKnowledgeRepoIds, {
            whenToUseHint,
          });
        }

        return {
          id: memberToUse.id,
          name: memberToUse.name,
          role: memberToUse.role,
          title: memberToUse.title,
          skills: memberToUse.skills,
          created,
          assignedToProject: projectId || null,
          assignedToTeam: teamId || null,
          ...(attachedKnowledgeRepoIds.length > 0 ? { knowledgeRepoIds: attachedKnowledgeRepoIds } : {}),
        };
      }

      case 'update_member': {
        const memberRef = String(args.memberId || '').trim();
        const updated = updateOrgMemberInStore(store, memberRef, args, meta);
        const replaceRepoIds = Array.isArray(args.knowledgeRepoIds)
          ? args.knowledgeRepoIds.map((id: unknown) => String(id).trim()).filter(Boolean)
          : undefined;
        const addRepoIds = Array.isArray(args.addKnowledgeRepoIds)
          ? args.addKnowledgeRepoIds.map((id: unknown) => String(id).trim()).filter(Boolean)
          : [];
        const whenToUseHint = args.whenToUseHint ? String(args.whenToUseHint).trim() : undefined;

        let knowledgeRepoIds: string[] | undefined;
        if (replaceRepoIds !== undefined) {
          knowledgeRepoIds = await assignKnowledgeReposToMember(updated.id, replaceRepoIds, {
            replace: true,
            whenToUseHint,
          });
        } else if (addRepoIds.length > 0) {
          knowledgeRepoIds = await assignKnowledgeReposToMember(updated.id, addRepoIds, {
            replace: false,
            whenToUseHint,
          });
        }

        return {
          updated: true,
          id: updated.id,
          name: updated.name,
          role: updated.role,
          title: updated.title,
          skills: updated.skills || [],
          systemPrompt: updated.systemPrompt,
          model: updated.model,
          workspacePath: updated.workspacePath ?? null,
          ...(knowledgeRepoIds !== undefined ? { knowledgeRepoIds } : {}),
        };
      }

      case 'import_github_skills': {
        const localSkillPath = String(args.localSkillPath || '').trim();
        if (!localSkillPath) {
          throw new Error('import_github_skills requires a cloned "localSkillPath".');
        }
        const importResult = await ipcBridge.fs.importSkills.invoke({ skill_path: localSkillPath });
        const importedSkills = importResult.skill_names?.length
          ? importResult.skill_names
          : importResult.skill_name
            ? [importResult.skill_name]
            : [];

        const memberRefs = Array.from(
          new Set(
            [
              ...(args.memberId ? [String(args.memberId).trim()] : []),
              ...(Array.isArray(args.memberIds) ? args.memberIds.map((id: unknown) => String(id).trim()) : []),
            ].filter(Boolean)
          )
        );

        const assignedMembers: Array<{ id: string; name: string; skills: string[] }> = [];
        if (importedSkills.length > 0) {
          for (const targetMemberRef of memberRefs) {
            const updated = updateOrgMemberInStore(store, targetMemberRef, { addSkills: importedSkills }, meta);
            assignedMembers.push({
              id: updated.id,
              name: updated.name,
              skills: updated.skills || [],
            });
          }
        }

        return {
          repoUrl: args.repoUrl || '',
          importedSkills,
          failed: importResult.failed || [],
          assignedToMember: assignedMembers[0] || null,
          assignedMembers,
        };
      }

      case 'assign_member': {
        const projectId = String(args.projectId || '').trim();
        const teamId = String(args.teamId || '').trim();
        const memberId = String(args.memberId || '').trim();

        if (!memberId || (!projectId && !teamId)) {
          throw new Error('assign_member requires "memberId" and either "projectId" or "teamId".');
        }

        const callerRole = meta?.role ? String(meta.role).trim() : undefined;
        const metaDeptId = meta?.deptId ? String(meta.deptId).trim() : undefined;
        const scopedDepartments = store.hierarchy.departments.filter(
          (department) =>
            !metaDeptId ||
            (callerRole !== 'department_head' && callerRole !== 'team_lead') ||
            department.id === metaDeptId
        );
        const member =
          (store.members || []).find((m) => m.id === memberId) ||
          scopedDepartments
            .flatMap((department) => flattenTeams(department.teams))
            .flatMap((team) => [team.teamLeadAgent, ...team.specialistMembers])
            .find((m) => m?.id === memberId);
        if (!member) {
          throw new Error(`Member "${memberId}" not found in the available roster.`);
        }
        const project = projectId ? store.projects.find((p) => p.id === projectId) : undefined;
        if (projectId && !project) throw new Error(`Project "${projectId}" not found.`);
        if (
          project &&
          (callerRole === 'department_head' || callerRole === 'team_lead') &&
          metaDeptId &&
          project.departmentId !== metaDeptId
        ) {
          throw new Error(
            `Access denied: ${callerRole} can only assign members to projects in its own department (${metaDeptId}), not "${project.departmentId}".`
          );
        }
        if (
          teamId &&
          !scopedDepartments.some((department) => flattenTeams(department.teams).some((team) => team.id === teamId))
        ) {
          throw new Error(`Team "${teamId}" not found in the available department.`);
        }

        if (teamId) {
          let teamFound = false;
          const nextDepartments = store.hierarchy.departments.map((d) => {
            if (metaDeptId && (callerRole === 'department_head' || callerRole === 'team_lead') && d.id !== metaDeptId) {
              return d;
            }
            return {
              ...d,
              teams: mapTeamsRecursive(d.teams, (t) => {
                if (t.id === teamId) {
                  teamFound = true;
                  const currentSpecs = t.specialistMembers || [];
                  const alreadyMember = currentSpecs.some(
                    (m) => m.id === member.id || m.canonicalAgentId === member.canonicalAgentId
                  );
                  if (alreadyMember) return t;
                  return {
                    ...t,
                    specialistMembers: [...currentSpecs, { ...member, assignedTeamIds: [t.id] }],
                    lastActiveAt: Date.now(),
                  };
                }
                return t;
              }),
            };
          });
          if (teamFound) {
            store.hierarchy = {
              ...store.hierarchy,
              departments: nextDepartments,
              lastUpdated: Date.now(),
            };
            try {
              localStorage.setItem('aionui:org-hierarchy', JSON.stringify(store.hierarchy));
              void ipcBridge.org.saveData('aionui:org-hierarchy', JSON.stringify(store.hierarchy)).catch(() => {});
            } catch {}
            // Notify React subscribers so the sidebar re-renders
            setOrgStoreSnapshot({ hierarchy: store.hierarchy });
          }
        }

        if (projectId) {
          const proj = store.projects.find((p) => p.id === projectId);
          if (!proj) {
            throw new Error(`Project "${projectId}" not found.`);
          }

          if ((callerRole === 'department_head' || callerRole === 'team_lead') && metaDeptId) {
            if (proj.departmentId !== metaDeptId) {
              throw new Error(
                `Access denied: ${callerRole} can only assign members to projects in its own department (${metaDeptId}), not "${proj.departmentId}".`
              );
            }
          }

          const nextProject = addProjectMemberSource(proj, memberId, teamId || 'direct');
          if (nextProject !== proj) {
            const nextProjects = store.projects.map((p) => (p.id === projectId ? nextProject : p));
            store.projects = nextProjects;
            try {
              localStorage.setItem('aionui:org-projects', JSON.stringify(nextProjects));
              void ipcBridge.org.saveData('aionui:org-projects', JSON.stringify(nextProjects)).catch(() => {});
            } catch {}
            // Notify React subscribers so the sidebar re-renders
            setOrgStoreSnapshot({ projects: nextProjects });
          }
        }

        return {
          success: true,
          projectId: projectId || null,
          teamId: teamId || null,
          memberId,
          assigned: true,
        };
      }

      case 'remove_member': {
        const memberId = String(args.memberId || '').trim();
        const projectId = args.projectId ? String(args.projectId).trim() : undefined;
        const teamId = args.teamId ? String(args.teamId).trim() : undefined;
        const departmentId = args.departmentId ? String(args.departmentId).trim() : undefined;

        if (!memberId) {
          throw new Error('remove_member requires "memberId".');
        }

        let projectsChanged = false;
        let nextProjects = store.projects;
        if (projectId) {
          nextProjects = store.projects.map((p) => {
            if (p.id === projectId) {
              projectsChanged = true;
              return removeProjectMemberSource(p, memberId, 'direct');
            }
            return p;
          });
        } else if (departmentId) {
          nextProjects = store.projects.map((p) => {
            if (p.departmentId === departmentId && p.memberIds?.includes(memberId)) {
              projectsChanged = true;
              return removeProjectMemberSource(p, memberId, 'direct');
            }
            return p;
          });
        }

        if (projectsChanged) {
          store.projects = nextProjects;
          try {
            localStorage.setItem('aionui:org-projects', JSON.stringify(nextProjects));
            void ipcBridge.org.saveData('aionui:org-projects', JSON.stringify(nextProjects)).catch(() => {});
          } catch {}
          setOrgStoreSnapshot({ projects: nextProjects });
        }

        let hierarchyChanged = false;
        const nextDepartments = store.hierarchy.departments.map((d) => {
          if (departmentId && d.id !== departmentId) return d;
          return {
            ...d,
            teams: d.teams.map((t) => {
              if (teamId && t.id !== teamId) return t;
              const hasMember = t.specialistMembers?.some((m) => m.id === memberId || m.canonicalAgentId === memberId);
              if (hasMember) {
                hierarchyChanged = true;
                return {
                  ...t,
                  specialistMembers: (t.specialistMembers || []).filter(
                    (m) => m.id !== memberId && m.canonicalAgentId !== memberId
                  ),
                  lastActiveAt: Date.now(),
                };
              }
              return t;
            }),
          };
        });

        if (hierarchyChanged) {
          store.hierarchy = {
            ...store.hierarchy,
            departments: nextDepartments,
            lastUpdated: Date.now(),
          };
          try {
            localStorage.setItem('aionui:org-hierarchy', JSON.stringify(store.hierarchy));
            void ipcBridge.org.saveData('aionui:org-hierarchy', JSON.stringify(store.hierarchy)).catch(() => {});
          } catch {}
          setOrgStoreSnapshot({ hierarchy: store.hierarchy });
        }

        return {
          success: true,
          removed: true,
          memberId,
          projectId: projectId || null,
          teamId: teamId || null,
          departmentId: departmentId || null,
        };
      }

      case 'delete_member': {
        const memberId = String(args.memberId || '').trim();
        if (!memberId) {
          throw new Error('delete_member requires "memberId".');
        }

        const currentMembers = store.members || [];
        const nextMembers = currentMembers.filter((m) => m.id !== memberId && m.canonicalAgentId !== memberId);
        store.members = nextMembers;
        try {
          localStorage.setItem('aionui:org-members', JSON.stringify(nextMembers));
          void ipcBridge.org.saveData('aionui:org-members', JSON.stringify(nextMembers)).catch(() => {});
        } catch {}

        let projectsChanged = false;
        const nextProjects = store.projects.map((p) => {
          if (p.memberIds?.includes(memberId)) {
            projectsChanged = true;
            return { ...p, memberIds: p.memberIds.filter((id) => id !== memberId), memberSources: undefined };
          }
          return p;
        });
        if (projectsChanged) {
          store.projects = nextProjects;
          try {
            localStorage.setItem('aionui:org-projects', JSON.stringify(nextProjects));
            void ipcBridge.org.saveData('aionui:org-projects', JSON.stringify(nextProjects)).catch(() => {});
          } catch {}
        }

        let hierarchyChanged = false;
        const nextDepartments = store.hierarchy.departments.map((d) => ({
          ...d,
          teams: d.teams.map((t) => {
            const hasMember = t.specialistMembers?.some((m) => m.id === memberId || m.canonicalAgentId === memberId);
            if (hasMember) {
              hierarchyChanged = true;
              return {
                ...t,
                specialistMembers: (t.specialistMembers || []).filter(
                  (m) => m.id !== memberId && m.canonicalAgentId !== memberId
                ),
                lastActiveAt: Date.now(),
              };
            }
            return t;
          }),
        }));
        if (hierarchyChanged) {
          store.hierarchy = {
            ...store.hierarchy,
            departments: nextDepartments,
            lastUpdated: Date.now(),
          };
          try {
            localStorage.setItem('aionui:org-hierarchy', JSON.stringify(store.hierarchy));
            void ipcBridge.org.saveData('aionui:org-hierarchy', JSON.stringify(store.hierarchy)).catch(() => {});
          } catch {}
        }

        setOrgStoreSnapshot({
          members: nextMembers,
          projects: store.projects,
          hierarchy: store.hierarchy,
        });

        return {
          success: true,
          deleted: true,
          memberId,
        };
      }

      case 'remove_members_from_department_projects': {
        const deptId = String(args.departmentId || '').trim();
        const memberIds = Array.isArray(args.memberIds) ? args.memberIds.map(String) : [];
        if (!deptId || memberIds.length === 0) {
          throw new Error('remove_members_from_department_projects requires "departmentId" and "memberIds".');
        }
        const memberSet = new Set(memberIds);

        let projectsChanged = false;
        const nextProjects = store.projects.map((p) => {
          if (p.departmentId === deptId && p.memberIds?.some((id) => memberSet.has(id))) {
            projectsChanged = true;
            return { ...p, memberIds: p.memberIds.filter((id) => !memberSet.has(id)) };
          }
          return p;
        });
        if (projectsChanged) {
          store.projects = nextProjects;
          try {
            localStorage.setItem('aionui:org-projects', JSON.stringify(nextProjects));
            void ipcBridge.org.saveData('aionui:org-projects', JSON.stringify(nextProjects)).catch(() => {});
          } catch {}
        }

        let hierarchyChanged = false;
        const nextDepartments = store.hierarchy.departments.map((d) => {
          if (d.id !== deptId) return d;
          return {
            ...d,
            teams: d.teams.map((t) => {
              const hasAny = t.specialistMembers?.some((m) => memberSet.has(m.id) || memberSet.has(m.canonicalAgentId));
              if (hasAny) {
                hierarchyChanged = true;
                return {
                  ...t,
                  specialistMembers: (t.specialistMembers || []).filter(
                    (m) => !memberSet.has(m.id) && !memberSet.has(m.canonicalAgentId)
                  ),
                  lastActiveAt: Date.now(),
                };
              }
              return t;
            }),
          };
        });
        if (hierarchyChanged) {
          store.hierarchy = {
            ...store.hierarchy,
            departments: nextDepartments,
            lastUpdated: Date.now(),
          };
          try {
            localStorage.setItem('aionui:org-hierarchy', JSON.stringify(store.hierarchy));
            void ipcBridge.org.saveData('aionui:org-hierarchy', JSON.stringify(store.hierarchy)).catch(() => {});
          } catch {}
        }

        setOrgStoreSnapshot({
          projects: store.projects,
          hierarchy: store.hierarchy,
        });

        return {
          success: true,
          departmentId: deptId,
          removedCount: memberIds.length,
        };
      }

      case 'list_assistants': {
        let assistants: Assistant[] = [];
        try {
          assistants = ((await ipcBridge.assistants.list.invoke()) as Assistant[]) || [];
        } catch (err) {
          if (isNetworkRefused(err)) {
            throw new Error('AionCore backend is not reachable', { cause: err });
          }
          throw err;
        }
        const eligible = assistants.filter((a) => a.enabled !== false && a.team_selectable !== false);
        return {
          assistants: eligible.map((a) => ({
            id: a.id,
            name: a.name,
            description: a.description || '',
            source: a.source,
            enabled_skills: a.enabled_skills || [],
            custom_skill_names: a.custom_skill_names || [],
            models: a.models || [],
            agent_type: a.agent?.type || null,
          })),
          count: eligible.length,
        };
      }

      case 'create_assistant': {
        const name = String(args.name || '').trim();
        if (!name) {
          throw new Error('create_assistant requires "name".');
        }
        const description = args.description ? String(args.description).trim() : undefined;
        const systemPrompt = args.systemPrompt ? String(args.systemPrompt) : undefined;
        const skills = Array.isArray(args.skills)
          ? args.skills.map((s: unknown) => String(s).trim()).filter(Boolean)
          : [];
        const recommendedPrompts = Array.isArray(args.recommendedPrompts)
          ? args.recommendedPrompts.map((p: unknown) => String(p).trim()).filter(Boolean)
          : undefined;
        const departmentId = String(args.departmentId || meta?.deptId || '').trim();
        const teamId = String(args.teamId || '').trim();
        const requestedKnowledgeRepoIds = normalizeKnowledgeRepoIds(args);
        const whenToUseHint = args.whenToUseHint ? String(args.whenToUseHint).trim() : undefined;

        const callerRole = meta?.role ? String(meta.role).trim() : undefined;
        const metaDeptId = meta?.deptId ? String(meta.deptId).trim() : undefined;
        if (
          (callerRole === 'department_head' || callerRole === 'team_lead') &&
          metaDeptId &&
          departmentId &&
          departmentId !== metaDeptId
        ) {
          throw new Error(
            `Access denied: ${callerRole} can only register assistants in its own department (${metaDeptId}), not "${departmentId}".`
          );
        }

        let createdAssistant: Assistant;
        try {
          createdAssistant = (await ipcBridge.assistants.create.invoke({
            name,
            description,
            enabled_skills: skills,
            custom_skill_names: skills,
            recommended_prompts: recommendedPrompts,
          })) as Assistant;
        } catch (err) {
          if (isNetworkRefused(err)) {
            throw new Error('AionCore backend is not reachable', { cause: err });
          }
          throw err;
        }

        if (systemPrompt && systemPrompt.trim()) {
          await ipcBridge.fs.writeAssistantRule
            .invoke({
              assistant_id: createdAssistant.id,
              content: systemPrompt,
            })
            .catch(() => false);
        }

        let registeredMember: OrgAgentMember | null = null;
        let resolvedTeamId: string | undefined;
        if (departmentId) {
          const dept = store.hierarchy.departments.find((d) => d.id === departmentId);
          if (!dept) {
            throw new Error(`Department "${departmentId}" not found.`);
          }
          const targetTeam = teamId ? dept.teams.find((team) => team.id === teamId) : undefined;
          if (teamId && !targetTeam) {
            throw new Error(`Team "${teamId}" not found in department "${departmentId}".`);
          }
          resolvedTeamId = targetTeam?.id;

          const memberId = `m-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
          const modelId = createdAssistant.models?.[0];
          const member: OrgAgentMember = {
            id: memberId,
            canonicalAgentId: `canonical-${createdAssistant.id}`,
            name: createdAssistant.name || name,
            role: 'specialist',
            title: description || createdAssistant.name || name,
            status: 'idle',
            assignedTeamIds: targetTeam ? [targetTeam.id] : [],
            lastActiveAt: null,
            departmentId,
            linkedAssistantId: createdAssistant.id,
            assistant_backend: createdAssistant.agent?.type,
            skills,
            systemPrompt,
            model: modelId ? { modelId } : undefined,
          };

          persistMembersAndAttachToTeam(store, {
            departmentId,
            targetTeam,
            newMembers: [member],
            specialistsToAdd: targetTeam ? [{ ...member, assignedTeamIds: [targetTeam.id] }] : [],
          });
          registeredMember = member;

          if (requestedKnowledgeRepoIds.length > 0) {
            await assignKnowledgeReposToMember(member.id, requestedKnowledgeRepoIds, { whenToUseHint });
          }
        }

        return {
          success: true,
          assistant: {
            id: createdAssistant.id,
            name: createdAssistant.name || name,
            description: createdAssistant.description || description,
            skills,
          },
          memberId: registeredMember?.id || null,
          departmentId: departmentId || null,
          teamId: resolvedTeamId || null,
          knowledgeRepoIds: requestedKnowledgeRepoIds,
        };
      }

      case 'assign_existing_assistants': {
        const departmentId = String(args.departmentId || meta?.deptId || '').trim();
        const teamId = String(args.teamId || '').trim();
        const assistantIds = Array.isArray(args.assistantIds)
          ? args.assistantIds.map((id: unknown) => String(id).trim()).filter(Boolean)
          : [];

        if (assistantIds.length === 0) {
          throw new Error('assign_existing_assistants requires a non-empty "assistantIds" array.');
        }

        // Scope check: department_head/team_lead may only assign within their own department.
        const callerRole = meta?.role ? String(meta.role).trim() : undefined;
        const metaDeptId = meta?.deptId ? String(meta.deptId).trim() : undefined;
        if (
          (callerRole === 'department_head' || callerRole === 'team_lead') &&
          metaDeptId &&
          departmentId !== metaDeptId
        ) {
          throw new Error(
            `Access denied: ${callerRole} can only assign assistants in its own department (${metaDeptId}), not "${departmentId}".`
          );
        }

        const dept = store.hierarchy.departments.find((d) => d.id === departmentId);
        if (!dept) {
          throw new Error(`Department "${departmentId}" not found.`);
        }

        const targetTeam = teamId ? dept.teams.find((team) => team.id === teamId) : undefined;
        if (teamId && !targetTeam) throw new Error(`Team "${teamId}" not found in department "${departmentId}".`);

        // Load the real assistant catalog.
        let assistants: Assistant[] = [];
        try {
          assistants = ((await ipcBridge.assistants.list.invoke()) as Assistant[]) || [];
        } catch (err) {
          if (isNetworkRefused(err)) {
            throw new Error('AionCore backend is not reachable', { cause: err });
          }
          throw err;
        }

        const existingMembers = store.members || [];
        const assigned: Array<{ assistantId: string; memberId: string; name: string; created: boolean }> = [];
        const missing: string[] = [];
        const ineligible: string[] = [];
        const newMembers: OrgAgentMember[] = [];
        const specialistsToAdd: OrgAgentMember[] = [];

        for (const assistantId of assistantIds) {
          const assistant = assistants.find((a) => a.id === assistantId);
          if (!assistant) {
            missing.push(assistantId);
            continue;
          }
          if (assistant.enabled === false || assistant.team_selectable === false) {
            ineligible.push(assistantId);
            continue;
          }

          // Duplicate prevention: reuse an existing member already linked to this assistant.
          let member = [...listOrganizationTeammates(store.hierarchy.departments, existingMembers), ...newMembers].find(
            (m) =>
              m.linkedAssistantId === assistantId ||
              m.canonicalAgentId === assistantId ||
              m.canonicalAgentId === `canonical-${assistantId}`
          );
          let created = false;
          if (!member) {
            const memberId = `m-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
            const memberSkills = Array.from(
              new Set([...(assistant.enabled_skills || []), ...(assistant.custom_skill_names || [])])
            );
            const modelId = assistant.models?.[0];
            member = {
              id: memberId,
              canonicalAgentId: `canonical-${assistantId}`,
              name: assistant.name,
              role: 'specialist',
              title: assistant.name,
              status: 'idle',
              assignedTeamIds: targetTeam ? [targetTeam.id] : [],
              lastActiveAt: null,
              departmentId,
              linkedAssistantId: assistantId,
              assistant_backend: assistant.agent?.type,
              skills: memberSkills,
              model: modelId ? { modelId } : undefined,
            };
            newMembers.push(member);
            created = true;
          } else if (targetTeam && !member.assignedTeamIds?.includes(targetTeam.id)) {
            member.assignedTeamIds = [...(member.assignedTeamIds || []), targetTeam.id];
          }

          // Already on this team?
          const alreadyOnTeam = targetTeam?.specialistMembers.some(
            (m) => m.linkedAssistantId === assistantId || m.id === member?.id
          );
          if (targetTeam && !alreadyOnTeam) {
            specialistsToAdd.push({ ...member, assignedTeamIds: [targetTeam.id] });
          }
          assigned.push({ assistantId, memberId: member.id, name: member.name, created });
        }

        persistMembersAndAttachToTeam(store, {
          departmentId,
          targetTeam,
          newMembers,
          specialistsToAdd,
        });

        const skipped = missing.length + ineligible.length;
        return {
          success: true,
          departmentId,
          teamId: targetTeam?.id,
          assigned,
          assignedCount: assigned.length,
          skippedCount: skipped,
          missing,
          ineligible,
          message:
            skipped > 0
              ? `Assigned ${assigned.length} assistant(s); skipped ${skipped} (missing or ineligible).`
              : `Registered ${assigned.length} teammate(s).`,
        };
      }

      case 'assign_task': {
        const target = String(args.project_id || args.target || meta?.projectId || '').trim();
        const taskText = String(args.text || args.task || '').trim();

        if (!target || !taskText) {
          throw new Error('assign_task requires "project_id" (or "target") and "text" (or "task").');
        }

        const dept = store.hierarchy.departments.find(
          (d) => d.id === target || d.name.toLowerCase() === target.toLowerCase()
        );
        const proj = store.projects.find((p) => p.id === target || p.name.toLowerCase() === target.toLowerCase());

        if (!dept && !proj) {
          return {
            success: false,
            error: `No department named ${target}; create it first with create_department`,
            dispatched: false,
            target,
            targetName: target,
            status: 'error',
          };
        }

        const resolvedTargetId = dept ? dept.id : proj ? proj.id : target;
        const targetName = dept ? dept.name : proj ? proj.name : target;

        const matchedProj =
          proj ||
          (args.projectId
            ? store.projects.find((p) => p.id === String(args.projectId).trim())
            : args.project_id
              ? store.projects.find((p) => p.id === String(args.project_id).trim())
              : undefined);

        const isTargetingProject = Boolean(
          proj || args.projectId || args.project_id || store.projects.some((p) => p.id === resolvedTargetId)
        );

        const resolvedProjectId =
          matchedProj?.id ||
          (args.projectId ? String(args.projectId) : undefined) ||
          (args.project_id ? String(args.project_id) : undefined);
        const backendTeamId = matchedProj?.backendTeamId;

        const memberId = String(args.member_id || '').trim();
        if (matchedProj && meta?.projectId && matchedProj.id !== meta.projectId) {
          throw new Error('The task target is outside this project session.');
        }
        if (
          matchedProj &&
          meta?.deptId &&
          ['department_head', 'team_lead'].includes(meta.role || '') &&
          matchedProj.departmentId !== meta.deptId
        ) {
          throw new Error('The task target is outside this department.');
        }
        if (memberId && !matchedProj) throw new Error('A project is required to delegate to a teammate.');
        if (isTargetingProject && !matchedProj) throw new Error('The target project could not be resolved.');
        let enrichedText = taskText;
        const approvedLineupId =
          typeof args.approved_lineup_id === 'string' && args.approved_lineup_id.trim()
            ? args.approved_lineup_id.trim()
            : typeof args.approved_lineup === 'string' &&
                (store.approvedLineups || []).some((r) => r.id === String(args.approved_lineup).trim())
              ? args.approved_lineup.trim()
              : undefined;

        const hasLineupArg = Boolean(args.approved_lineup_id || args.approved_lineup);

        let matchedRecord: ApprovedLineupRecord | undefined;

        if (hasLineupArg) {
          const approvedRecords = store.approvedLineups || [];
          if (approvedLineupId) {
            matchedRecord = approvedRecords.find((r) => r.id === approvedLineupId);
          } else if (args.approved_lineup) {
            // Fallback match by JSON comparison
            matchedRecord = approvedRecords.find((record) => {
              if (!record) return false;
              try {
                return JSON.stringify(record.lineup) === JSON.stringify(args.approved_lineup);
              } catch {
                return false;
              }
            });
          }

          // Validate: must exist, not expired (24h), and project match if projectId is set on record
          const now = Date.now();
          const ONE_DAY_MS = 24 * 60 * 60 * 1000;
          const isExpired = matchedRecord ? now - matchedRecord.approvedAt > ONE_DAY_MS : true;
          const projectMismatch = Boolean(
            matchedRecord?.projectId && resolvedProjectId && matchedRecord.projectId !== resolvedProjectId
          );

          if (!matchedRecord || isExpired || projectMismatch) {
            return {
              success: false,
              error: 'approved_lineup not recognized: ask the user to approve the lineup again',
              dispatched: false,
              target: resolvedTargetId,
              targetName,
              projectId: resolvedProjectId,
              status: 'error',
            };
          }

          // Valid match! Build approval lines from stored record (not model-supplied text)
          const storedLineup = matchedRecord.lineup;
          let approvalStr = '';
          if (Array.isArray(storedLineup)) {
            approvalStr = storedLineup
              .map((item) => {
                if (typeof item === 'string') {
                  return item.startsWith('User approved:') ? item : `User approved: ${item}`;
                }
                if (item && typeof item === 'object') {
                  const name = (item as { name?: string }).name || 'Specialist';
                  const assistant =
                    (item as { assistant?: string }).assistant ||
                    (item as { assistant_id?: string }).assistant_id ||
                    (item as { role?: string }).role ||
                    'default';
                  return `User approved: add ${name} using ${assistant}`;
                }
                return 'User approved: add member';
              })
              .join('\n');
          } else if (typeof storedLineup === 'string') {
            approvalStr = storedLineup.startsWith('User approved:') ? storedLineup : `User approved: ${storedLineup}`;
          }

          if (approvalStr) {
            enrichedText = `${enrichedText}\n\n${approvalStr}`;
          }
        }

        if (
          matchedProj &&
          (memberId || !backendTeamId || (!hasLineupArg && (matchedProj.memberSources || !matchedProj.teamIds?.length)))
        ) {
          const department = store.hierarchy.departments.find((item) => item.id === matchedProj.departmentId);
          const people = listOrganizationTeammates(store.hierarchy.departments, store.members ?? []);
          const roster = listProjectTeamMembers(matchedProj, department, people);
          const callerId = meta?.agentId;
          const callerIsTeammate = people.some((person) => person.id === callerId);
          const agent = memberId
            ? people.find((person) => person.id === memberId)
            : resolveProjectHead(matchedProj, store.hierarchy);
          if (!agent || agent.id === callerId || (memberId && !belongsToProjectRoster(memberId, roster, people))) {
            throw new Error('Select a teammate assigned to this project or one of their assistants.');
          }
          if (
            callerIsTeammate &&
            (!callerId ||
              !belongsToProjectRoster(callerId, roster, people) ||
              agent.reportsToMemberId !== callerId ||
              belongsToProjectRoster(callerId, [agent], people))
          ) {
            throw new Error('A teammate can delegate only to their direct assistants.');
          }
          const workspace = matchedProj.workspacePath || matchedProj.path;
          if (!workspace || matchedProj.status === 'dormant') throw new Error('The project has no active workspace.');
          const { OrgDelegationEngine } = await import('../utils/orgDelegationEngine');
          const engine = new OrgDelegationEngine(store.hierarchy, undefined, undefined, undefined, {
            projects: store.projects,
          });
          const response = await engine.executeDirectMessage(
            agent,
            enrichedText,
            workspace,
            true,
            undefined,
            undefined,
            matchedProj.id
          );
          const succeeded = Boolean(response.trim()) && !/\[(?:Inference )?Error:/.test(response);
          return {
            success: succeeded,
            dispatched: succeeded,
            target: agent.id,
            targetName: agent.name,
            task: enrichedText,
            projectId: matchedProj.id,
            ...(succeeded ? { response, status: 'completed' } : { error: response, status: 'error' }),
          };
        }

        if (backendTeamId) {
          try {
            const projKnowledge = await resolveEntityKnowledgeInstructions({
              memberName: targetName,
              projectId: resolvedProjectId,
              projectRepoIds: matchedProj?.context?.repos,
            });
            const knowledge = await buildOrgTeamKnowledge(backendTeamId);
            const instructions = knowledge || projKnowledge.instructions;
            const teamInput = instructions ? `${instructions}\n\n---\n${enrichedText}` : enrichedText;
            await ipcBridge.team.sendMessage.invoke({
              team_id: backendTeamId,
              input: teamInput,
            });
          } catch (err) {
            return {
              success: false,
              error: err instanceof Error ? err.message : String(err),
              dispatched: false,
              target: resolvedTargetId,
              targetName,
              task: enrichedText,
              projectId: resolvedProjectId,
              backendTeamId,
              status: 'error',
            };
          }
        }

        if (matchedRecord) {
          const patch: Partial<ApprovedLineupRecord> = { usedAt: Date.now() };
          if (resolvedProjectId && !matchedRecord.projectId) {
            patch.projectId = resolvedProjectId;
          }
          updateApprovedLineupInStore(matchedRecord.id, patch);
        }

        updateNodeStatus(resolvedTargetId, 'delegating');
        updateActivityTicker(resolvedTargetId, {
          message: `Delegated task to ${targetName}: ${enrichedText}`,
          timestamp: Date.now(),
          status: 'delegating',
        });

        const matchedConv = store.conversations.find(
          (c) =>
            (resolvedProjectId && c.projectId === resolvedProjectId) ||
            (backendTeamId && c.backendTeamId === backendTeamId)
        );
        const ownerMember = memberId ? store.members.find((m) => m.id === memberId) : undefined;
        let trackedTaskId: string | undefined;
        if (!args.skip_org_task && typeof window !== 'undefined' && window.electronAPI?.orgTasksCreate) {
          try {
            const titleLine = taskText.split('\n')[0].slice(0, 140).trim();
            const existing = await ipcBridge.orgTasks.list({
              projectId: resolvedProjectId,
              search: titleLine,
              limit: 20,
            });
            const duplicate = existing.tasks.find(
              (t) => t.title === titleLine && t.status !== 'completed' && t.status !== 'cancelled'
            );
            if (duplicate) {
              trackedTaskId = duplicate.id;
            } else {
              const createdTask = await ipcBridge.orgTasks.create({
                title: titleLine,
                description: taskText.length > titleLine.length ? taskText : undefined,
                projectId: resolvedProjectId ?? null,
                departmentId: matchedProj?.departmentId ?? dept?.id ?? meta?.deptId ?? null,
                ownerMemberId: ownerMember?.id ?? (memberId || null),
                ownerName: ownerMember?.name ?? null,
                conversationId: matchedConv?.id ?? null,
                backendTeamId: backendTeamId ?? null,
                status: 'in_progress',
                actorId: meta?.agentId || null,
                actorName: meta?.role || 'agent',
                actorKind: 'agent',
              });
              trackedTaskId = createdTask.id;
              await Promise.all([refreshOrgTasks(), refreshOrgReport()]);
            }
          } catch {
            // Do not fail delegation if optional task tracking fails
          }
        }

        return {
          success: true,
          dispatched: true,
          target: resolvedTargetId,
          targetName,
          task: enrichedText,
          projectId: resolvedProjectId,
          backendTeamId,
          conversationId: matchedConv?.id,
          orgTaskId: trackedTaskId,
          status: backendTeamId ? 'dispatched_to_team' : 'delegated',
        };
      }

      case 'get_project_status': {
        const projectId = String(args.project_id || args.projectId || args.target || meta?.projectId || '').trim();
        if (!projectId) {
          throw new Error('get_project_status requires "project_id".');
        }
        const proj = store.projects.find((p) => p.id === projectId || p.name.toLowerCase() === projectId.toLowerCase());
        if (!proj) {
          throw new Error(`Project "${projectId}" not found.`);
        }
        const teamId = proj.backendTeamId;
        if (!teamId) {
          return {
            projectId: proj.id,
            projectName: proj.name,
            status: proj.status,
            summary: `Project "${proj.name}" is active (no backend team attached).`,
          };
        }

        const [runState, mailbox]: [ITeamRunStateResponse | null, ITeamMailboxMessage[]] = await Promise.all([
          ipcBridge.team.getRunState.invoke({ team_id: teamId }).catch((): null => null),
          ipcBridge.team.listMailbox.invoke({ team_id: teamId, limit: 10 }).catch((): ITeamMailboxMessage[] => []),
        ]);

        const activeRun = runState?.active_run;
        const slotWork: ITeamSlotWork[] = runState?.slot_work || activeRun?.slot_work || [];
        const activeSlots = slotWork.filter((s: ITeamSlotWork) => s.state === 'running' || s.state === 'starting');

        const recentMessages = (mailbox || []).slice(0, 5).map((m: ITeamMailboxMessage) => ({
          from: m.from_agent_id,
          to: m.to_agent_id,
          type: m.msg_type,
          summary: m.summary || (m.content ? m.content.slice(0, 100) : ''),
        }));

        const summary = `Project "${proj.name}" (Team ID: ${teamId}): Run status is "${activeRun?.status || 'idle'}". ${activeSlots.length} active agent slot(s). ${mailbox.length} message(s) in mailbox.`;

        return {
          projectId: proj.id,
          projectName: proj.name,
          backendTeamId: teamId,
          runStatus: activeRun?.status || 'idle',
          activeSlots: activeSlots.map((s: ITeamSlotWork) => ({ slot_id: s.slot_id, role: s.role, state: s.state })),
          recentMessages,
          summary,
        };
      }

      case 'list_project_tasks': {
        const projectId = String(args.project_id || args.projectId || args.target || meta?.projectId || '').trim();
        if (!projectId) {
          throw new Error('list_project_tasks requires "project_id".');
        }
        const proj = store.projects.find((p) => p.id === projectId || p.name.toLowerCase() === projectId.toLowerCase());
        if (!proj) {
          throw new Error(`Project "${projectId}" not found.`);
        }
        const teamId = proj.backendTeamId;
        if (!teamId) {
          return {
            projectId: proj.id,
            projectName: proj.name,
            tasks: [],
            summary: `Project "${proj.name}" has no backend team attached.`,
          };
        }

        let tasks: ITeamTaskItem[] = [];
        let backendError: string | undefined;
        try {
          tasks = await ipcBridge.team.listTasks.invoke({ team_id: teamId, limit: 500 });
        } catch (err) {
          backendError = err instanceof Error ? err.message : String(err);
        }

        if (backendError) {
          throw new Error(`Failed to load tasks for project "${proj.name}": ${backendError}`);
        }

        const taskList = tasks.map((t: ITeamTaskItem) => ({
          id: t.id,
          subject: t.subject,
          status: t.status,
          owner: t.owner,
          blocked_by: t.blocked_by,
        }));

        const completed = taskList.filter((t) => t.status === 'completed').length;
        const inProgress = taskList.filter((t) => t.status === 'in_progress').length;
        const blocked = taskList.filter((t) => t.status === 'blocked').length;
        const pending = taskList.filter((t) => t.status === 'pending').length;

        const summary = `Project "${proj.name}" has ${taskList.length} tasks: ${completed} completed, ${inProgress} in progress, ${blocked} blocked, ${pending} pending.`;

        return {
          projectId: proj.id,
          projectName: proj.name,
          backendTeamId: teamId,
          tasks: taskList,
          summary,
        };
      }

      case 'create_org_task': {
        const title = String(args.title || '').trim();
        if (!title) throw new Error('create_org_task requires "title".');
        const projectId = (args.project_id || args.projectId || meta?.projectId || null) as string | null;
        const proj = projectId ? store.projects.find((p) => p.id === projectId) : undefined;
        const ownerMemberId = (args.owner_member_id || args.ownerMemberId || null) as string | null;
        const owner = ownerMemberId ? store.members.find((m) => m.id === ownerMemberId) : undefined;

        const created = await ipcBridge.orgTasks.create({
          title,
          description: args.description ? String(args.description) : undefined,
          projectId: proj?.id ?? projectId,
          departmentId: proj?.departmentId ?? meta?.deptId ?? null,
          goalId: args.goal_id || args.goalId || null,
          ownerMemberId: owner?.id ?? ownerMemberId,
          ownerName: owner?.name ?? null,
          priority: args.priority || 'normal',
          dueDate: args.due_date || args.dueDate || null,
          recurrence: args.recurrence || null,
          dependsOnTaskIds: Array.isArray(args.depends_on_task_ids) ? args.depends_on_task_ids : [],
          acceptanceCriteria: args.acceptance_criteria ? String(args.acceptance_criteria) : null,
          actorId: meta?.agentId || null,
          actorName: meta?.role || 'agent',
          actorKind: 'agent',
        });

        let finalTask = created;
        let dispatched = false;
        let dispatchError: string | undefined;
        if (args.dispatch === true && (proj?.id || projectId)) {
          try {
            const dispatchRes = (await executeOrgToolInStore(
              'assign_task',
              {
                project_id: proj?.id ?? projectId,
                member_id: owner?.id ?? ownerMemberId,
                text: args.description
                  ? `${title}\n\n${String(args.description)}\n\n[org-task:${created.id}]`
                  : `${title}\n\n[org-task:${created.id}]`,
                skip_org_task: true,
              },
              meta
            )) as { dispatched?: boolean; error?: string; conversationId?: string; backendTeamId?: string } | null;
            dispatched = Boolean(dispatchRes?.dispatched);
            if (!dispatched && dispatchRes?.error) {
              dispatchError = String(dispatchRes.error);
            } else if (dispatchRes?.conversationId || dispatchRes?.backendTeamId) {
              finalTask = await ipcBridge.orgTasks.update({
                id: created.id,
                conversationId: dispatchRes.conversationId ?? null,
                backendTeamId: dispatchRes.backendTeamId ?? null,
                status: 'in_progress',
                actorId: meta?.agentId || null,
                actorName: meta?.role || 'agent',
                actorKind: 'agent',
              });
            }
          } catch (err) {
            dispatchError = err instanceof Error ? err.message : String(err);
          }
        }

        await Promise.all([refreshOrgTasks(), refreshOrgReport()]);
        return {
          success: true,
          task: finalTask,
          dispatched,
          ...(dispatchError ? { dispatchError } : {}),
        };
      }

      case 'update_org_task': {
        const taskId = String(args.task_id || args.taskId || args.id || '').trim();
        if (!taskId) throw new Error('update_org_task requires "task_id".');
        const ownerMemberId = (args.owner_member_id || args.ownerMemberId) as string | undefined;
        const owner = ownerMemberId ? store.members.find((m) => m.id === ownerMemberId) : undefined;
        const deliverablePaths = Array.isArray(args.deliverable_paths)
          ? (args.deliverable_paths as string[])
          : undefined;
        const existing = deliverablePaths ? await ipcBridge.orgTasks.get(taskId) : null;
        const nextDeliverables =
          deliverablePaths && existing
            ? [
                ...existing.deliverables,
                ...deliverablePaths.map((p, idx) => ({
                  id: `del-${Date.now()}-${idx}`,
                  type: 'file' as const,
                  label: p.split(/[/\\]/).pop() || p,
                  path: p,
                })),
              ]
            : undefined;

        const updated = await ipcBridge.orgTasks.update({
          id: taskId,
          status: args.status,
          blockerReason: args.blocker_reason ?? args.blockerReason,
          ownerMemberId: owner?.id ?? ownerMemberId,
          ownerName: owner?.name,
          dueDate: args.due_date ?? args.dueDate,
          recurrence: args.recurrence,
          deliverables: nextDeliverables,
          actorId: meta?.agentId || null,
          actorName: meta?.role || 'agent',
          actorKind: 'agent',
        });
        await Promise.all([refreshOrgTasks(), refreshOrgReport()]);
        if (updated.status === 'completed') {
          const { triggerReadyDependentTasks } = await import('./orgTaskAutoRunner');
          void triggerReadyDependentTasks(updated.id);
        }
        return { success: true, task: updated };
      }

      case 'list_org_tasks': {
        const res = await ipcBridge.orgTasks.list({
          projectId:
            args.project_id || args.projectId || meta?.projectId
              ? String(args.project_id || args.projectId || meta?.projectId)
              : undefined,
          goalId: args.goal_id || args.goalId ? String(args.goal_id || args.goalId) : undefined,
          ownerMemberId:
            args.owner_member_id || args.ownerMemberId ? String(args.owner_member_id || args.ownerMemberId) : undefined,
          statuses: args.status ? [String(args.status) as import('@/types/orgTasks').OrgTaskStatus] : undefined,
          limit: typeof args.limit === 'number' ? args.limit : 100,
        });
        return { success: true, ...res };
      }

      case 'create_org_goal': {
        const name = String(args.name || '').trim();
        if (!name) throw new Error('create_org_goal requires "name".');
        const goal = await ipcBridge.orgTasks.createGoal({
          name,
          description: args.description ? String(args.description) : undefined,
          outcome: args.outcome ? String(args.outcome) : undefined,
          targetDate: args.target_date || args.targetDate || null,
          departmentId: args.department_id || args.departmentId || meta?.deptId || null,
          linkedProjectIds: Array.isArray(args.linked_project_ids) ? args.linked_project_ids : [],
        });
        await refreshOrgGoals();
        return { success: true, goal };
      }

      case 'propose_structure': {
        const departments = Array.isArray(args.departments) ? args.departments : [];
        const suggestedMembers = Array.isArray(args.suggestedMembers) ? args.suggestedMembers : [];
        const proposalId =
          typeof args.id === 'string' && args.id
            ? args.id
            : `proposal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

        emitStructureProposed({
          id: proposalId,
          departments: departments as Parameters<typeof emitStructureProposed>[0]['departments'],
          suggestedMembers: suggestedMembers as Parameters<typeof emitStructureProposed>[0]['suggestedMembers'],
        });

        return {
          success: true,
          proposed: true,
          proposalId,
          departmentsCount: departments.length,
          message: 'Organizational proposal presented to user. Waiting for approval.',
        };
      }

      case 'get_status': {
        const activeDepts = store.hierarchy.departments.length;
        const activeProjs = store.projects.length;
        const activeMembers = (store.members || []).length;

        return {
          status: 'healthy',
          masterRoot: store.hierarchy.rootCeo.workspacePath || null,
          departmentsCount: activeDepts,
          projectsCount: activeProjs,
          membersCount: activeMembers,
          nodeStatuses: store.nodeStatuses,
        };
      }

      case 'ask_user': {
        const question = String(args.question || '').trim();
        if (!question) {
          throw new Error('ask_user requires "question".');
        }

        updateActivityTicker('root-ceo', {
          message: `CEO asks user: ${question}`,
          timestamp: Date.now(),
        });

        const rawMembers = args.suggestedMembers || args.members;
        const rawProjectId = args.projectId || args.project_id;
        const payload: AskUserPayload = {
          asked: true,
          question,
          members: rawMembers as AskUserPayload['members'],
          suggestedMembers: rawMembers as AskUserPayload['suggestedMembers'],
          projectId: typeof rawProjectId === 'string' ? rawProjectId : undefined,
          project_id: typeof rawProjectId === 'string' ? rawProjectId : undefined,
        };

        emitAskUser(payload);

        return payload;
      }

      default:
        throw new Error(`Unsupported organizational tool: "${tool}".`);
    }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Handles user answer to an ask_user question.
 * When the question context was about recruiting members, records an approved lineup
 * and returns the answer text appended with approved_lineup_id=<id>.
 */
export function handleUserAnswerAsk(
  questionPayload: {
    question?: string;
    members?: unknown;
    suggestedMembers?: unknown;
    projectId?: string;
    project_id?: string;
  },
  userAnswer: string
): { answer: string; approvedLineupId?: string } {
  const members = questionPayload.suggestedMembers || questionPayload.members;
  const trimmed = userAnswer.trim();
  const hasAffirmativeStart = /^(yes|yeah|yep|sure|ok|okay|approve|approved|go ahead|proceed)\b/i.test(trimmed);
  const hasCaveat = /\b(but|except|not|don't|dont|without|skip|instead|only)\b/i.test(trimmed);
  const isApproved = hasAffirmativeStart && !hasCaveat;
  const projectId = questionPayload.projectId || questionPayload.project_id;

  if (members && isApproved) {
    const lineupId = recordApprovedLineupInStore(members, undefined, projectId);
    return {
      answer: `${trimmed} approved_lineup_id=${lineupId}`,
      approvedLineupId: lineupId,
    };
  }

  return { answer: userAnswer };
}

let bridgeListenerRegistered = false;

/**
 * Initializes the bridge listener in the renderer so Electron main process tool
 * calls are executed directly in the renderer's organizational state store.
 */
export function setupOrgToolBridgeListener(): () => void {
  if (bridgeListenerRegistered) {
    return () => {};
  }
  if (typeof ipcBridge?.org?.onExecuteToolCall !== 'function') {
    return () => {};
  }
  bridgeListenerRegistered = true;

  const unsubscribe = ipcBridge.org.onExecuteToolCall(async (payload) => {
    try {
      const result = await executeOrgToolInStore(payload.tool, payload.args, payload.meta);
      ipcBridge.org.sendToolResponse({
        callId: payload.callId,
        success: true,
        result,
      });
    } catch (err) {
      ipcBridge.org.sendToolResponse({
        callId: payload.callId,
        success: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return () => {
    // Retain global listener so agent background operations continue when switching tabs/views
  };
}
