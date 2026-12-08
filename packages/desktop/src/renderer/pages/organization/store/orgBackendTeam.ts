/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { TeamAssistant, TTeam } from '@/common/types/team/teamTypes';
import type { OrgAgentMember, OrgTeamNode } from '@/types/organization';
import { teamRoster } from '../utils/orgRoster';
import { getAssignmentSlots, saveAssignmentSlots } from './useOrgStore';
import type { ICreateTeamParams, TeamAssistantInput } from '@/common/adapter/teamMapper';
import { assistantRuntimeKey, type Assistant } from '@/common/types/agent/assistantTypes';
import { resolveDefaultTeamAgentModel } from '@renderer/pages/team/components/teamCreateModelResolver';
import { resolveCurrentUserId } from '@renderer/hooks/system/currentUserId';
import { validateWithinMaster } from '../utils/orgPathUtils';

export type CreateProjectBackendTeamParams = {
  name: string;
  workspacePath: string;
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

  // Validate workspace is within the organization master root
  const masterRoot = params.masterRoot ?? (await ipcBridge.org.getMasterRoot());
  if (masterRoot) {
    const check = await validateWithinMaster(trimmedPath, masterRoot);
    if (!check.valid) {
      throw new Error(`Project workspace is outside the master root: ${check.error || trimmedPath}`);
    }
  }

  const lead = await pickLeadAssistant(params.preferredAssistantId, params.preferredBackend);
  let model: string;
  if (params.preferredModel) {
    model = typeof params.preferredModel === 'string' ? params.preferredModel : params.preferredModel.modelId;
  } else {
    model = await resolveDefaultTeamAgentModel({
      assistant_id: lead.id,
      assistant_backend: assistantRuntimeKey(lead),
    });
  }

  const agentInput: TeamAssistantInput = {
    role: 'leader',
    assistant_name: lead.name,
    assistant_id: lead.id,
    model,
  };

  const userId = params.userId ?? (await resolveCurrentUserId()) ?? 'system_default_user';

  const createPayload: ICreateTeamParams = {
    user_id: userId,
    name: trimmedName,
    workspace: trimmedPath,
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
