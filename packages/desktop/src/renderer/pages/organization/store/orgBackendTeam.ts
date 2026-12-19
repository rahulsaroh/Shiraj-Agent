/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { TeamAssistant, TTeam } from '@/common/types/team/teamTypes';
import type { OrgAgentMember, OrgDepartmentNode, OrgProject, OrgTeamNode } from '@/types/organization';
import { flattenTeams } from '../utils/orgCoherence';
import { teamRoster } from '../utils/orgRoster';
import { getAssignmentSlots, saveAssignmentSlots } from './useOrgStore';
import type { ICreateTeamParams, TeamAssistantInput } from '@/common/adapter/teamMapper';
import { assistantRuntimeKey, type Assistant } from '@/common/types/agent/assistantTypes';
import { resolveDefaultTeamAgentModel } from '@renderer/pages/team/components/teamCreateModelResolver';
import { resolveCurrentUserId } from '@renderer/hooks/system/currentUserId';
import { authorizeOrgWorkspaceFolder } from '../utils/orgPathUtils';

export type OrgMemberCliOverride = {
  assistantId?: string;
  backend?: string;
};

export type OrgTeamCliOverrides = {
  leaderAssistantId?: string;
  leaderBackend?: string;
  byMemberId?: Record<string, OrgMemberCliOverride>;
};

export type CreateProjectBackendTeamParams = {
  name: string;
  workspacePath: string;
  leaderName?: string;
  description?: string;
  preferredAssistantId?: string;
  preferredBackend?: string;
  preferredModel?: string | import('@/types/organization').OrgAgentModelConfig;
  masterRoot?: string | null;
  userId?: string;
};

function isNetworkRefused(err: unknown): boolean {
  if (!err) return false;
  const msg = String(err);
  if (msg.includes('ECONNREFUSED') || msg.includes('fetch failed')) return true;
  const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
  if (cause?.code === 'ECONNREFUSED' || String(cause).includes('ECONNREFUSED')) return true;
  return false;
}

/**
 * Select an enabled, team-selectable assistant to lead a new project team.
 * Prefers Claude or Gemini assistants, then lead/manager profiles, then any available assistant.
 */
export async function pickLeadAssistant(preferredAssistantId?: string, preferredBackend?: string): Promise<Assistant> {
  let assistants: Assistant[] = [];
  try {
    assistants = ((await ipcBridge.assistants.list.invoke()) as Assistant[]) || [];
  } catch (err) {
    if (isNetworkRefused(err)) {
      throw new Error('AionCore backend is not reachable', { cause: err });
    }
    throw err;
  }

  if (!assistants || assistants.length === 0) {
    throw new Error('No assistants available in system to lead the team.');
  }

  if (preferredAssistantId) {
    const directMatch = assistants.find((a) => a.id === preferredAssistantId);
    if (directMatch) return directMatch;
  }

  const teamEligible = assistants.filter((a) => a.enabled !== false && a.team_selectable !== false);
  const candidates = teamEligible.length > 0 ? teamEligible : assistants;

  if (preferredBackend && preferredBackend !== 'settings') {
    const match = candidates.find((assistant) => assistantRuntimeKey(assistant) === preferredBackend);
    if (!match) throw new Error(`No enabled assistant available for ${preferredBackend}.`);
    return match;
  }

  const preferred =
    candidates.find((a) => a.id.toLowerCase().includes('aion') || a.name.toLowerCase().includes('aion')) ||
    candidates.find((a) => a.id.toLowerCase().includes('lead') || a.name.toLowerCase().includes('manager')) ||
    candidates.find((a) => a.id.toLowerCase().includes('gemini') || a.name.toLowerCase().includes('gemini')) ||
    candidates.find((a) => a.id.toLowerCase().includes('claude') || a.name.toLowerCase().includes('claude')) ||
    candidates[0];

  return preferred;
}

/**
 * Creates an AionCore team for an Organization project.
 * Validates workspace within the master root, resolves the lead assistant and model,
 * and calls ipcBridge.team.create. Fails visibly if creation fails.
 */
export async function createProjectBackendTeam(params: CreateProjectBackendTeamParams): Promise<string> {
  const trimmedName = params.name.trim();
  const trimmedPath = params.workspacePath.trim();

  if (!trimmedName) {
    throw new Error('Project name is required to create a backend team.');
  }
  if (!trimmedPath) {
    throw new Error('Project workspace path is required to create a backend team.');
  }

  // Authorize workspace folder (inside master root or any valid non-forbidden external folder)
  const check = await authorizeOrgWorkspaceFolder(trimmedPath);
  if (!check.valid) {
    throw new Error(`Invalid project workspace: ${check.error || trimmedPath}`);
  }
  const authorizedPath = check.resolvedPath || trimmedPath;

  const lead = await pickLeadAssistant(params.preferredAssistantId, params.preferredBackend);
  const leadBackend = assistantRuntimeKey(lead);
  let model: string;
  if (leadBackend === 'aionrs' && params.preferredModel) {
    model = typeof params.preferredModel === 'string' ? params.preferredModel : params.preferredModel.modelId;
  } else {
    model = await resolveDefaultTeamAgentModel({
      assistant_id: lead.id,
      assistant_backend: leadBackend,
    });
  }

  const agentInput: TeamAssistantInput = {
    role: 'leader',
    assistant_name: params.leaderName?.trim() || lead.name,
    assistant_id: lead.id,
    model,
  };

  const userId = params.userId ?? (await resolveCurrentUserId()) ?? 'system_default_user';

  const createPayload: ICreateTeamParams = {
    user_id: userId,
    name: trimmedName,
    workspace: authorizedPath,
    workspace_mode: 'shared',
    description: params.description?.trim(),
    agents: [agentInput],
    mode: 'organization',
  };

  let newTeam: unknown;
  try {
    newTeam = await ipcBridge.team.create.invoke(createPayload);
  } catch (err) {
    if (isNetworkRefused(err)) {
      throw new Error('AionCore backend is not reachable', { cause: err });
    }
    throw err;
  }

  const result = newTeam as { __bridgeError?: boolean; message?: string; id?: string };

  if (result.__bridgeError || !result.id) {
    throw new Error(`Failed to create team backend: ${result.message || 'Team creation rejected by backend'}`);
  }

  return result.id;
}

/** Map a permanent employee to their slot in this assignment. Legacy copies carry the employee name and profile. */
export function assignmentSlotForMember(
  assignment: TTeam,
  team: OrgTeamNode,
  member: OrgAgentMember
): TeamAssistant | undefined {
  const bindings = getAssignmentSlots(assignment.id);
  const binding = bindings?.[member.id];
  if (binding) return assignment.assistants.find((slot) => slot.slot_id === binding);
  if (member.id === team.teamLeadAgent.id) return assignment.assistants.find((slot) => slot.role === 'leader');
  const exact = assignment.assistants.find((slot) => slot.slot_id === member.backendSlotId);
  if (exact) return exact;
  const matches = assignment.assistants.filter(
    (slot) =>
      slot.role !== 'leader' &&
      !Object.values(bindings ?? {}).includes(slot.slot_id) &&
      slot.assistant_name?.trim().toLowerCase() === member.name.trim().toLowerCase() &&
      (member.linkedAssistantId === slot.assistant_id ||
        !member.canonicalAgentId ||
        member.canonicalAgentId === slot.assistant_id ||
        member.canonicalAgentId === `canonical-${slot.assistant_id}`)
  );
  return matches.length === 1 ? matches[0] : undefined;
}

const rosterUpdates = new Map<string, Promise<TTeam>>();

export function isSyncingAssignmentRoster(backendTeamId: string): boolean {
  return rosterUpdates.has(backendTeamId);
}

/** Provision employees missing from an assignment while retaining its existing conversations. */
export function syncAssignmentRoster(assignment: TTeam, team: OrgTeamNode): Promise<TTeam> {
  const pending = rosterUpdates.get(assignment.id);
  if (pending) return pending;
  const operation = (async () => {
    const result = { ...assignment, assistants: [...assignment.assistants] };
    const bindings = { ...getAssignmentSlots(result.id) };
    for (const employee of teamRoster(team)) {
      const existing = assignmentSlotForMember(result, team, employee);
      if (existing && !Object.entries(bindings).some(([id, slot]) => slot === existing.slot_id && id !== employee.id)) {
        bindings[employee.id] = existing.slot_id;
        continue;
      }
      if (employee.id === team.teamLeadAgent.id) continue;
      const assistantId =
        employee.linkedAssistantId ||
        (employee.backendSlotId ? employee.canonicalAgentId?.replace(/^canonical-/, '') : undefined);
      if (!assistantId) continue;
      const created = await ipcBridge.team.addAgent.invoke({
        team_id: result.id,
        assistant: {
          role: 'teammate',
          assistant_id: assistantId,
          assistant_name: employee.name,
          model: employee.model?.modelId,
          whenToUseHint: employee.title,
        },
      });
      if (!created?.slot_id) throw new Error('Could not add employee to the assignment.');
      result.assistants.push(created);
      bindings[employee.id] = created.slot_id;
      saveAssignmentSlots(result.id, bindings);
    }
    saveAssignmentSlots(result.id, bindings);
    return result;
  })();
  rosterUpdates.set(assignment.id, operation);
  void operation.finally(() => rosterUpdates.delete(assignment.id)).catch(() => {});
  return operation;
}

/** Start an independent chat with the current roster and folder, preserving the source history. */
export async function createTeamChatBackend(sourceId: string, orgTeam?: OrgTeamNode): Promise<string> {
  const existing = await ipcBridge.team.get.invoke({ id: sourceId });
  const source = existing && orgTeam ? await syncAssignmentRoster(existing, orgTeam) : existing;
  if (!source?.assistants.some((assistant) => assistant.role === 'leader')) {
    throw new Error('The team has no available leader.');
  }
  const created = await ipcBridge.team.create.invoke({
    name: source.name,
    user_id: source.user_id,
    workspace: source.workspace,
    workspace_mode: source.workspace_mode,
    mode: 'organization',
    agents: source.assistants.map(({ role, assistant_id, assistant_name, model, knowledgeRepoIds, whenToUseHint }) => ({
      role,
      assistant_id,
      assistant_name,
      model,
      knowledgeRepoIds,
      whenToUseHint,
    })),
  });
  if (!created?.id) throw new Error('Failed to create team chat.');
  return created.id;
}

/**
 * Attach a department's GitHub Repo Team Head as a live parallel teammate inside
 * a project's backend Workplace team (`TeamPage`). Idempotent if already attached.
 */
export async function attachRepoTeamHeadToBackendTeam(backendTeamId: string, repoTeam: OrgTeamNode): Promise<TTeam> {
  const existing = await ipcBridge.team.get.invoke({ id: backendTeamId });
  if (!existing?.id) {
    throw new Error('Project parallel team is unavailable.');
  }
  const headName =
    repoTeam.teamLeadAgent?.name && repoTeam.teamLeadAgent.name !== 'Team Lead'
      ? repoTeam.teamLeadAgent.name
      : `${repoTeam.name} Head`;
  const normalizedTarget = headName.trim().toLowerCase();
  const alreadyAttached = existing.assistants.some(
    (assistant) => assistant.assistant_name.trim().toLowerCase() === normalizedTarget
  );
  if (alreadyAttached) {
    return existing;
  }
  const leadAssistant = await pickLeadAssistant(
    repoTeam.teamLeadAgent?.linkedAssistantId,
    repoTeam.teamLeadAgent?.assistant_backend || repoTeam.teamLeadAgent?.executionEngine
  );
  const leaderSlotModel = existing.assistants.find((a) => a.role === 'leader')?.model;
  const resolvedModel =
    repoTeam.teamLeadAgent?.model?.modelId ||
    (leaderSlotModel && leaderSlotModel !== 'default' ? leaderSlotModel : undefined) ||
    (await resolveDefaultTeamAgentModel({
      assistant_id: leadAssistant.id,
      assistant_backend: assistantRuntimeKey(leadAssistant),
    }));
  const created = await ipcBridge.team.addAgent.invoke({
    team_id: existing.id,
    assistant: {
      role: 'teammate',
      assistant_id: leadAssistant.id,
      assistant_name: headName,
      model: resolvedModel,
    },
  });
  if (!created?.slot_id) {
    throw new Error(`Could not attach ${headName} to the project team.`);
  }
  return {
    ...existing,
    assistants: [...existing.assistants, created],
  };
}

/**
 * Sync all teammates (specialists + named team leads) across a department's teams
 * into its Parallel Team Mode backend team (`TeamPage`). Idempotent and serialized
 * per backend team id so concurrent refreshes never add duplicate slots.
 */
export function syncDepartmentRoster(
  assignment: TTeam,
  department: OrgDepartmentNode,
  cliOverrides?: OrgTeamCliOverrides
): Promise<TTeam> {
  const pending = rosterUpdates.get(assignment.id);
  if (pending) return pending;
  const operation = (async () => {
    const result = { ...assignment, assistants: [...assignment.assistants] };
    const seenNames = new Set(result.assistants.map((a) => a.assistant_name.trim().toLowerCase()));
    const allTeams = flattenTeams(department.teams);
    const candidates: Array<{ member: OrgAgentMember; teamName: string }> = [];
    const seenMemberIds = new Set<string>();

    for (const team of allTeams) {
      for (const specialist of team.specialistMembers ?? []) {
        if (!specialist || seenMemberIds.has(specialist.id)) continue;
        seenMemberIds.add(specialist.id);
        candidates.push({ member: specialist, teamName: team.name });
      }
      const lead = team.teamLeadAgent;
      if (lead && !seenMemberIds.has(lead.id)) {
        const isGenericLead = lead.name.trim().toLowerCase() === 'team lead';
        const displayName = isGenericLead ? `${team.name} Lead` : lead.name;
        // Include named leads (or repo-team leads); skip redundant generic leads when specialists already exist
        if (!isGenericLead || team.repoUrl || (team.specialistMembers?.length ?? 0) === 0) {
          seenMemberIds.add(lead.id);
          candidates.push({
            member: isGenericLead ? { ...lead, name: displayName } : lead,
            teamName: team.name,
          });
        }
      }
    }

    const leaderSlot = result.assistants.find((a) => a.role === 'leader');
    const deptDefaultModel =
      department.departmentCeoAgent?.model?.modelId ||
      (leaderSlot?.model && leaderSlot.model !== 'default' ? leaderSlot.model : undefined);

    for (const { member } of candidates) {
      const normName = member.name.trim().toLowerCase();
      if (!normName || seenNames.has(normName)) continue;
      const override = cliOverrides?.byMemberId?.[member.id];
      let resolvedAssistant: Assistant;
      try {
        resolvedAssistant = await pickLeadAssistant(
          override?.assistantId || member.linkedAssistantId,
          override?.backend || member.assistant_backend || member.executionEngine
        );
      } catch {
        resolvedAssistant = await pickLeadAssistant();
      }
      const resolvedBackend = assistantRuntimeKey(resolvedAssistant);
      const resolvedModel =
        (resolvedBackend === 'aionrs' ? member.model?.modelId || deptDefaultModel : undefined) ||
        (await resolveDefaultTeamAgentModel({
          assistant_id: resolvedAssistant.id,
          assistant_backend: resolvedBackend,
        }));
      const created = await ipcBridge.team.addAgent.invoke({
        team_id: result.id,
        assistant: {
          role: 'teammate',
          assistant_id: resolvedAssistant.id,
          assistant_name: member.name,
          model: resolvedModel,
        },
      });
      if (created?.slot_id) {
        result.assistants.push(created);
        seenNames.add(normName);
      }
    }
    return result;
  })();
  rosterUpdates.set(assignment.id, operation);
  void operation.finally(() => rosterUpdates.delete(assignment.id)).catch(() => {});
  return operation;
}

/**
 * Sync teammates assigned to a specific Organization project (via project.teamIds or
 * project.memberIds) into the project's Parallel Team Mode backend team (`TeamPage`).
 */
export function syncProjectRoster(
  assignment: TTeam,
  project: OrgProject,
  department: OrgDepartmentNode | undefined,
  allMembers: OrgAgentMember[],
  cliOverrides?: OrgTeamCliOverrides
): Promise<TTeam> {
  const pending = rosterUpdates.get(assignment.id);
  if (pending) return pending;
  const operation = (async () => {
    const result = { ...assignment, assistants: [...assignment.assistants] };
    const seenNames = new Set(result.assistants.map((a) => a.assistant_name.trim().toLowerCase()));
    const candidates: OrgAgentMember[] = [];
    const seenIds = new Set<string>();

    const deptTeams = department ? flattenTeams(department.teams) : [];
    for (const teamId of project.teamIds ?? []) {
      const team = deptTeams.find((t) => t.id === teamId);
      if (!team) continue;
      for (const spec of team.specialistMembers ?? []) {
        if (spec && !seenIds.has(spec.id)) {
          seenIds.add(spec.id);
          candidates.push(spec);
        }
      }
      if (team.teamLeadAgent && !seenIds.has(team.teamLeadAgent.id)) {
        const isGeneric = team.teamLeadAgent.name.trim().toLowerCase() === 'team lead';
        if (!isGeneric || team.repoUrl || (team.specialistMembers?.length ?? 0) === 0) {
          seenIds.add(team.teamLeadAgent.id);
          candidates.push(isGeneric ? { ...team.teamLeadAgent, name: `${team.name} Lead` } : team.teamLeadAgent);
        }
      }
    }

    for (const memberId of project.memberIds ?? []) {
      if (seenIds.has(memberId)) continue;
      const fromTeams = deptTeams
        .flatMap((t) => [t.teamLeadAgent, ...(t.specialistMembers ?? [])])
        .find((m) => m && (m.id === memberId || m.canonicalAgentId === memberId));
      const fromPool = allMembers.find((m) => m.id === memberId || m.canonicalAgentId === memberId);
      const member = fromTeams || fromPool;
      if (member) {
        seenIds.add(member.id);
        candidates.push(member);
      }
    }

    const leaderSlot = result.assistants.find((a) => a.role === 'leader');
    const fallbackModel =
      project.model?.modelId ||
      (leaderSlot?.model && leaderSlot.model !== 'default' ? leaderSlot.model : undefined) ||
      department?.departmentCeoAgent?.model?.modelId;

    for (const member of candidates) {
      const normName = member.name.trim().toLowerCase();
      if (!normName || seenNames.has(normName)) continue;
      const override = cliOverrides?.byMemberId?.[member.id];
      let resolvedAssistant: Assistant;
      try {
        resolvedAssistant = await pickLeadAssistant(
          override?.assistantId || member.linkedAssistantId,
          override?.backend || member.assistant_backend || member.executionEngine
        );
      } catch {
        resolvedAssistant = await pickLeadAssistant();
      }
      const resolvedBackend = assistantRuntimeKey(resolvedAssistant);
      const resolvedModel =
        (resolvedBackend === 'aionrs' ? member.model?.modelId || fallbackModel : undefined) ||
        (await resolveDefaultTeamAgentModel({
          assistant_id: resolvedAssistant.id,
          assistant_backend: resolvedBackend,
        }));
      const created = await ipcBridge.team.addAgent.invoke({
        team_id: result.id,
        assistant: {
          role: 'teammate',
          assistant_id: resolvedAssistant.id,
          assistant_name: member.name,
          model: resolvedModel,
        },
      });
      if (created?.slot_id) {
        result.assistants.push(created);
        seenNames.add(normName);
      }
    }
    return result;
  })();
  rosterUpdates.set(assignment.id, operation);
  void operation.finally(() => rosterUpdates.delete(assignment.id)).catch(() => {});
  return operation;
}
