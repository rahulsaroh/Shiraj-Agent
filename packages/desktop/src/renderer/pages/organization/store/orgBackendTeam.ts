/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { mutate } from 'swr';
import { isBackendHttpError } from '@/common/adapter/httpBridge';
import { onTeamModelsReady } from '@renderer/pages/team/hooks/teamConfigOptions';
import {
  findConfigOption,
  publishTeamModelChange,
  revalidateAcpConfigOptions,
} from '@renderer/hooks/agent/useAcpConfigOptions';
import { refreshConversationCache } from '@renderer/pages/conversation/utils/conversationCache';
import type { TeamCliChange } from '@/common/team/teamAdmin';
import type { TeamAssistant, TTeam } from '@/common/types/team/teamTypes';
import type {
  OrgAgentMember,
  OrgDepartmentNode,
  OrgProject,
  OrgTeamCliOverrides,
  OrgTeamNode,
} from '@/types/organization';
import { flattenTeams } from '../utils/orgCoherence';
import { teamRoster } from '../utils/orgRoster';
import { getAssignmentSlots, saveAssignmentSlots } from './useOrgStore';
import type { ICreateTeamParams, TeamAssistantInput } from '@/common/adapter/teamMapper';
import { assistantRuntimeKey, type Assistant } from '@/common/types/agent/assistantTypes';
import { resolveDefaultTeamAgentModel } from '@renderer/pages/team/components/teamCreateModelResolver';
import { isModelObviouslyIncompatibleWithCli } from '@/common/team/teamModelCompatibility';
import { resolveCurrentUserId } from '@renderer/hooks/system/currentUserId';
import { authorizeOrgWorkspaceFolder } from '../utils/orgPathUtils';

export type { OrgMemberCliOverride, OrgTeamCliOverrides } from '@/types/organization';

export type CreateProjectBackendTeamParams = {
  name: string;
  workspacePath: string;
  leaderName?: string;
  description?: string;
  preferredAssistantId?: string;
  preferredBackend?: string;
  preferredModel?: string | import('@/types/organization').OrgAgentModelConfig;
  explicitModel?: string;
  sessionMode?: string;
  masterRoot?: string | null;
  userId?: string;
};

// Older generated assistant records may have only a bare runtime ID.
function teamRuntimeKey(assistant: Assistant): string {
  return assistantRuntimeKey(assistant) || (assistant.id.startsWith('bare:') ? assistant.id.slice(5) : '');
}

/**
 * Resolve a candidate model against the target backend's available models so
 * stale/disabled values such as "Haiku" are never propagated into team slots.
 */
async function resolveValidatedTeamModel(params: {
  assistantId: string;
  backend?: string;
  candidateModel?: string;
}): Promise<string> {
  const candidate = params.candidateModel?.trim() || undefined;
  const normBackend = params.backend?.trim().toLowerCase();
  if (normBackend === 'aionrs' || normBackend === 'antigravity') {
    return resolveDefaultTeamAgentModel({
      assistant_id: params.assistantId,
      assistant_backend: params.backend,
      preferredModel: candidate,
    });
  }
  if (candidate && !isModelObviouslyIncompatibleWithCli(params.backend, candidate)) {
    return candidate;
  }
  return resolveDefaultTeamAgentModel({
    assistant_id: params.assistantId,
    assistant_backend: params.backend,
  });
}

/** Switch models on existing slots without replacing a CLI, conversation or team. */
export async function applyOrgTeamCliChanges(team: TTeam, settings: OrgTeamCliOverrides): Promise<boolean> {
  const changes: TeamCliChange[] = [];
  const changedConversationIds: string[] = [];

  for (const slot of team.assistants) {
    const choice =
      slot.role === 'leader'
        ? {
            assistantId: settings.leaderAssistantId,
            backend: settings.leaderBackend,
            model: settings.leaderModel,
            providerId: settings.leaderProviderId,
          }
        : (settings.byMemberId?.[slot.slot_id] ?? settings.byMemberName?.[slot.assistant_name.trim().toLowerCase()]);
    if (!choice?.assistantId && !choice?.backend) continue;
    const nextBackend = choice.backend?.trim().toLowerCase();
    const currentBackend = slot.assistant_backend?.trim().toLowerCase();
    const assistantChanged = Boolean(choice.assistantId && choice.assistantId !== slot.assistant_id);
    const backendChanged = Boolean(nextBackend && nextBackend !== currentBackend);
    if (!assistantChanged && !backendChanged) continue;

    const effectiveCli = nextBackend || currentBackend;
    if (!effectiveCli) continue;
    const nextAssistantId = choice.assistantId || slot.assistant_id;
    const candidateModel = choice.model?.trim() || undefined;
    const resolvedModel =
      candidateModel && candidateModel !== 'default'
        ? candidateModel
        : await resolveValidatedTeamModel({
            assistantId: nextAssistantId,
            backend: effectiveCli,
          });

    changes.push({
      slotId: slot.slot_id,
      from: slot.assistant_backend,
      cli: effectiveCli,
      model: resolvedModel,
      assistantId: nextAssistantId,
      providerId: choice.providerId,
    });
    if (slot.conversation_id) {
      changedConversationIds.push(slot.conversation_id);
    }
  }

  if (changes.length === 0) return false;

  await ipcBridge.team.changeMemberClis.invoke({ id: team.id, changes });
  await Promise.all([
    mutate(`team/${team.id}`),
    ...changedConversationIds.flatMap((cid) => [
      mutate(['team-conversation', cid]),
      refreshConversationCache(cid).catch(() => {}),
    ]),
  ]);
  await ipcBridge.team.ensureSession.invoke({ team_id: team.id }).catch(() => {});
  await Promise.all(changedConversationIds.map((cid) => revalidateAcpConfigOptions(cid).catch(() => {})));
  return true;
}

/** Switch models on existing slots without replacing a CLI, conversation or team. */
export async function applyOrgTeamModels(team: TTeam, settings: OrgTeamCliOverrides): Promise<void> {
  const failures: unknown[] = [];
  for (const slot of team.assistants) {
    const choice =
      slot.role === 'leader'
        ? { assistantId: settings.leaderAssistantId, backend: settings.leaderBackend, model: settings.leaderModel }
        : (settings.byMemberId?.[slot.slot_id] ?? settings.byMemberName?.[slot.assistant_name.trim().toLowerCase()]);
    const model = choice?.model?.trim();
    if (!model || !choice || model === 'default') continue;
    // A different CLI requires a new runtime. Save its preference for the next launch only.
    if (
      !(choice.assistantId && choice.assistantId === slot.assistant_id) &&
      !(choice.backend && choice.backend === slot.assistant_backend)
    )
      continue;
    try {
      const conversation_id = slot.conversation_id;
      const target = { team_id: team.id, conversation_id };
      if (slot.assistant_backend === 'aionrs' || choice.backend === 'aionrs') {
        const conversation = await ipcBridge.conversation.get.invoke({ id: conversation_id });
        if (conversation?.type !== 'aionrs') throw new Error('missing_team_conversation');
        if (conversation.model?.use_model !== model) {
          const providers = await ipcBridge.mode.listProviders.invoke();
          const available = providers.filter(
            (p) => p.enabled !== false && p.models?.includes(model) && p.model_enabled?.[model] !== false
          );
          const provider = available.find((p) => p.id === conversation.model?.id) ?? available[0];
          if (
            !provider ||
            !(await ipcBridge.conversation.update.invoke({
              id: conversation_id,
              updates: { model: { ...provider, use_model: model } },
            }))
          ) {
            throw new Error('model_update_failed');
          }
          await mutate(['team-conversation', conversation_id]);
        }
      } else {
        const snapshot = await ipcBridge.team.getConfigOptions.invoke(target).catch((error: unknown): null => {
          // A dormant teammate has no live options. Persist its next model without waking it.
          if (isBackendHttpError(error) && error.code === 'TEAM_RUNTIME_NOT_READY') return null;
          throw error;
        });
        const option = findConfigOption(snapshot?.config_options, 'model', ['model']);
        if (option && option.current_value !== model) {
          const response = await ipcBridge.team.setConfigOption.invoke({
            ...target,
            option_id: option.id,
            value: model,
          });
          await publishTeamModelChange(conversation_id, option.id, model, response);
          const confirmed =
            response.config_options ?? (await ipcBridge.team.getConfigOptions.invoke(target)).config_options;
          if (findConfigOption(confirmed, 'model', ['model'])?.current_value !== model)
            throw new Error('team_model_not_confirmed');
        }
        // Refresh even when the runtime already matches but the open picker is stale.
        if (!option || option.current_value === model)
          await mutate(['acp-config-options', conversation_id], snapshot?.config_options ?? null, {
            revalidate: false,
          });
      }
      if (slot.model !== model || slot.assistant_backend !== 'aionrs') {
        await ipcBridge.team.updateAgentModel.invoke({ team_id: team.id, slot_id: slot.slot_id, model_id: model });
      }
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, 'team_model_switch_failed');
}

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
    const match = candidates.find((assistant) => teamRuntimeKey(assistant) === preferredBackend);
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
  const leadBackend = teamRuntimeKey(lead);
  let model: string;
  if (leadBackend === 'aionrs') {
    const candidateModel =
      params.explicitModel?.trim() ||
      (typeof params.preferredModel === 'string' ? params.preferredModel : params.preferredModel?.modelId)?.trim() ||
      undefined;
    model = await resolveDefaultTeamAgentModel({
      assistant_id: lead.id,
      assistant_backend: leadBackend,
      preferredModel: candidateModel,
    });
  } else if (params.explicitModel?.trim()) {
    model = params.explicitModel.trim();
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

  if (params.sessionMode?.trim()) {
    await ipcBridge.team.setSessionMode
      .invoke({ team_id: result.id, session_mode: params.sessionMode.trim() })
      .catch(() => {});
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
  return matches.length > 0 ? matches[matches.length - 1] : undefined;
}

const dedupeInFlight = new Map<string, Promise<TTeam>>();

/**
 * Remove duplicate non-leader slots sharing the same normalized `assistant_name`,
 * keeping the most recently added slot for each name.
 */
export function deduplicateTeamAgents(team: TTeam): Promise<TTeam> {
  const grouped = new Map<string, TeamAssistant[]>();
  for (const slot of team.assistants) {
    if (slot.role === 'leader') continue;
    const key = slot.assistant_name.trim().toLowerCase();
    if (!key) continue;
    const list = grouped.get(key) ?? [];
    list.push(slot);
    grouped.set(key, list);
  }

  const duplicateSlotIds: string[] = [];
  for (const slots of grouped.values()) {
    if (slots.length <= 1) continue;
    // Keep the newest (last) slot so recent CLI reassignments are preserved.
    for (let i = 0; i < slots.length - 1; i++) {
      duplicateSlotIds.push(slots[i].slot_id);
    }
  }

  if (duplicateSlotIds.length === 0) {
    return Promise.resolve(team);
  }

  const pending = dedupeInFlight.get(team.id);
  if (pending) return pending;

  const operation = (async () => {
    const removed = new Set<string>();
    for (const slotId of duplicateSlotIds) {
      try {
        await ipcBridge.team.removeAgent.invoke({ team_id: team.id, slot_id: slotId });
        removed.add(slotId);
      } catch (err) {
        console.warn(`[orgBackendTeam] Failed to remove duplicate slot '${slotId}' from team '${team.id}':`, err);
      }
    }
    return {
      ...team,
      assistants: team.assistants.filter((slot) => !removed.has(slot.slot_id)),
    };
  })();

  dedupeInFlight.set(team.id, operation);
  void operation.finally(() => dedupeInFlight.delete(team.id)).catch(() => {});
  return operation;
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
      const targetBackend =
        employee.permanentCli?.backend || employee.assistant_backend || employee.executionEngine || undefined;
      const backendChanged = Boolean(
        employee.permanentCli?.backend &&
        employee.assistant_backend &&
        employee.permanentCli.backend !== employee.assistant_backend
      );
      const rawCandidate =
        employee.permanentCli?.model?.trim() || (backendChanged ? undefined : employee.model?.modelId?.trim());
      const resolvedModel = await resolveValidatedTeamModel({
        assistantId,
        backend: targetBackend,
        candidateModel: rawCandidate,
      });
      const created = await ipcBridge.team.addAgent.invoke({
        team_id: result.id,
        assistant: {
          role: 'teammate',
          assistant_id: assistantId,
          assistant_name: employee.name,
          model: resolvedModel,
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
export async function createTeamChatBackend(
  sourceId: string,
  orgTeam?: OrgTeamNode,
  cliOverrides?: OrgTeamCliOverrides
): Promise<string> {
  const existing = await ipcBridge.team.get.invoke({ id: sourceId });
  const source = existing && orgTeam ? await syncAssignmentRoster(existing, orgTeam) : existing;
  if (!source?.assistants.some((assistant) => assistant.role === 'leader')) {
    throw new Error('The team has no available leader.');
  }
  const needsAssistantLookup = source.assistants.some(({ slot_id, role, assistant_name }) => {
    const normName = assistant_name.trim().toLowerCase();
    const override =
      role === 'leader'
        ? { assistantId: cliOverrides?.leaderAssistantId, backend: cliOverrides?.leaderBackend }
        : (cliOverrides?.byMemberId?.[slot_id] ?? cliOverrides?.byMemberName?.[normName]);
    return Boolean(override?.assistantId || override?.backend);
  });
  const cachedAssistants = needsAssistantLookup
    ? await ipcBridge.assistants.list.invoke().catch((): Assistant[] => [])
    : [];
  const resolveOverriddenAssistant = async (
    preferredAssistantId?: string,
    preferredBackend?: string
  ): Promise<Assistant> => {
    if (cachedAssistants.length > 0) {
      if (preferredAssistantId) {
        const directMatch = cachedAssistants.find((a) => a.id === preferredAssistantId);
        if (directMatch) return directMatch;
      }
      const teamEligible = cachedAssistants.filter((a) => a.enabled !== false && a.team_selectable !== false);
      const candidates = teamEligible.length > 0 ? teamEligible : cachedAssistants;
      if (preferredBackend && preferredBackend !== 'settings') {
        const match = candidates.find((assistant) => teamRuntimeKey(assistant) === preferredBackend);
        if (match) return match;
      }
    }
    return pickLeadAssistant(preferredAssistantId, preferredBackend);
  };
  const agents = await Promise.all(
    source.assistants.map(
      async ({
        slot_id,
        role,
        assistant_id,
        assistant_backend,
        assistant_name,
        model,
        knowledgeRepoIds,
        whenToUseHint,
      }) => {
        const normName = assistant_name.trim().toLowerCase();
        const override =
          role === 'leader'
            ? {
                assistantId: cliOverrides?.leaderAssistantId,
                backend: cliOverrides?.leaderBackend,
                model: cliOverrides?.leaderModel,
              }
            : (cliOverrides?.byMemberId?.[slot_id] ?? cliOverrides?.byMemberName?.[normName]);
        let nextAssistantId = assistant_id;
        let nextBackend = override?.backend ?? assistant_backend;
        if (override?.assistantId || override?.backend) {
          try {
            const picked = await resolveOverriddenAssistant(override.assistantId, override.backend);
            nextAssistantId = picked.id;
            nextBackend = teamRuntimeKey(picked) || nextBackend;
          } catch {
            throw new Error('Assigned CLI unavailable for ' + assistant_name);
          }
        }
        const cliChanged =
          nextAssistantId !== assistant_id || Boolean(nextBackend && nextBackend !== assistant_backend);
        const explicitModel = override?.model?.trim();
        const compatibleExplicitModel =
          explicitModel && !isModelObviouslyIncompatibleWithCli(nextBackend, explicitModel) ? explicitModel : undefined;
        const compatibleExistingModel =
          !cliChanged && model && !isModelObviouslyIncompatibleWithCli(nextBackend, model) ? model : undefined;
        const nextModel = await resolveValidatedTeamModel({
          assistantId: nextAssistantId,
          backend: nextBackend,
          candidateModel: compatibleExplicitModel || compatibleExistingModel,
        });
        return {
          role,
          assistant_id: nextAssistantId,
          assistant_name,
          model: nextModel,
          knowledgeRepoIds,
          whenToUseHint,
        };
      }
    )
  );
  const created = await ipcBridge.team.create.invoke({
    name: source.name,
    user_id: source.user_id,
    workspace: source.workspace,
    workspace_mode: source.workspace_mode,
    mode: 'organization',
    agents,
  });
  if (!created?.id) throw new Error('Failed to create team chat.');
  const byMemberId = { ...cliOverrides?.byMemberId };
  for (const slot of created.assistants ?? []) {
    const requested = agents.find((a) => a.assistant_name === slot.assistant_name && a.role === slot.role);
    if (requested?.model && slot.role !== 'leader')
      byMemberId[slot.slot_id] = { assistantId: requested.assistant_id, model: requested.model };
  }
  if (created.assistants?.length)
    onTeamModelsReady(created.id, () =>
      applyOrgTeamModels(created, {
        ...cliOverrides,
        leaderModel: agents.find((a) => a.role === 'leader')?.model,
        leaderAssistantId: agents.find((a) => a.role === 'leader')?.assistant_id,
        byMemberId,
      })
    );
  const nextSessionMode = cliOverrides?.leaderSessionMode?.trim() || source.session_mode?.trim();
  if (nextSessionMode) {
    await ipcBridge.team.setSessionMode.invoke({ team_id: created.id, session_mode: nextSessionMode }).catch(() => {});
  }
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
  const leadBackend = teamRuntimeKey(leadAssistant);
  const leaderSlot = existing.assistants.find((a) => a.role === 'leader');
  const leaderSlotModel =
    leaderSlot?.model &&
    leaderSlot.model !== 'default' &&
    leaderSlot.assistant_backend === leadBackend &&
    !isModelObviouslyIncompatibleWithCli(leadBackend, leaderSlot.model)
      ? leaderSlot.model
      : undefined;
  const memberModel = repoTeam.teamLeadAgent?.model?.modelId?.trim();
  const compatibleMemberModel =
    memberModel && !isModelObviouslyIncompatibleWithCli(leadBackend, memberModel) ? memberModel : undefined;
  const resolvedModel = await resolveValidatedTeamModel({
    assistantId: leadAssistant.id,
    backend: leadBackend,
    candidateModel: compatibleMemberModel || leaderSlotModel,
  });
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
    const bySlot = { ...cliOverrides?.byMemberId };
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
      const override = cliOverrides?.byMemberId?.[member.id] ?? cliOverrides?.byMemberName?.[normName];
      let resolvedAssistant: Assistant;
      try {
        resolvedAssistant = await pickLeadAssistant(
          override?.assistantId || member.linkedAssistantId,
          override?.backend || member.assistant_backend || member.executionEngine
        );
      } catch {
        if (override?.assistantId || override?.backend) throw new Error('Assigned CLI unavailable for ' + member.name);
        resolvedAssistant = await pickLeadAssistant();
      }
      const resolvedBackend = teamRuntimeKey(resolvedAssistant);
      const overrideModel = override?.model?.trim();
      const compatibleOverrideModel =
        overrideModel && !isModelObviouslyIncompatibleWithCli(resolvedBackend, overrideModel)
          ? overrideModel
          : undefined;
      const resolvedModel = await resolveValidatedTeamModel({
        assistantId: resolvedAssistant.id,
        backend: resolvedBackend,
        candidateModel:
          compatibleOverrideModel ||
          (resolvedBackend === 'aionrs' ? member.model?.modelId || deptDefaultModel : undefined),
      });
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
        if (override) bySlot[created.slot_id] = override;
        result.assistants.push(created);
        seenNames.add(normName);
      }
    }
    if (cliOverrides)
      onTeamModelsReady(result.id, () => applyOrgTeamModels(result, { ...cliOverrides, byMemberId: bySlot }));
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
    const bySlot = { ...cliOverrides?.byMemberId };
    const seenNames = new Set(result.assistants.map((a) => a.assistant_name.trim().toLowerCase()));
    const candidates: OrgAgentMember[] = [];
    const seenIds = new Set<string>();

    const deptTeams = department ? flattenTeams(department.teams) : [];
    for (const teamId of project.teamIds ?? []) {
      const team = deptTeams.find((t) => t.id === teamId);
      if (!team) continue;
      for (const member of teamRoster(team)) {
        if (seenIds.has(member.id)) continue;
        seenIds.add(member.id);
        candidates.push(member);
      }
    }

    for (const memberId of project.memberIds ?? []) {
      if (seenIds.has(memberId)) continue;
      const fromTeams = deptTeams
        .flatMap(teamRoster)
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
      if (!normName) continue;
      const override =
        cliOverrides?.byMemberId?.[member.id] ??
        cliOverrides?.byMemberId?.[member.canonicalAgentId] ??
        cliOverrides?.byMemberName?.[normName] ??
        member.permanentCli;
      if (seenNames.has(normName)) {
        const matches = result.assistants.filter((slot) => slot.assistant_name.trim().toLowerCase() === normName);
        if (matches.length === 1 && override) bySlot[matches[0].slot_id] = override;
        continue;
      }
      let resolvedAssistant: Assistant;
      try {
        resolvedAssistant = await pickLeadAssistant(
          override?.assistantId || member.linkedAssistantId,
          override?.backend || member.assistant_backend || member.executionEngine
        );
      } catch {
        if (override?.assistantId || override?.backend) throw new Error('Assigned CLI unavailable for ' + member.name);
        resolvedAssistant = await pickLeadAssistant();
      }
      const resolvedBackend = teamRuntimeKey(resolvedAssistant);
      const overrideModel = override?.model?.trim();
      const compatibleOverrideModel =
        overrideModel && !isModelObviouslyIncompatibleWithCli(resolvedBackend, overrideModel)
          ? overrideModel
          : undefined;
      const sameAssistantAndBackend =
        (!override?.assistantId || override.assistantId === member.linkedAssistantId) &&
        (!override?.backend || override.backend === member.assistant_backend);
      const memberModel = sameAssistantAndBackend ? member.model?.modelId?.trim() : undefined;
      const compatibleMemberModel =
        memberModel && !isModelObviouslyIncompatibleWithCli(resolvedBackend, memberModel) ? memberModel : undefined;
      const resolvedModel = await resolveValidatedTeamModel({
        assistantId: resolvedAssistant.id,
        backend: resolvedBackend,
        candidateModel:
          compatibleOverrideModel ||
          compatibleMemberModel ||
          (resolvedBackend === 'aionrs' ? fallbackModel : undefined),
      });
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
        if (override) bySlot[created.slot_id] = override;
        result.assistants.push(created);
        seenNames.add(normName);
      }
    }
    if (cliOverrides)
      onTeamModelsReady(result.id, () => applyOrgTeamModels(result, { ...cliOverrides, byMemberId: bySlot }));
    return result;
  })();
  rosterUpdates.set(assignment.id, operation);
  void operation.finally(() => rosterUpdates.delete(assignment.id)).catch(() => {});
  return operation;
}
