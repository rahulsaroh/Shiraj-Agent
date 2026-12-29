/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { orgBackendFetch, orgBackendJson } from './orgBackendClient';
import { toBackendAssistant } from '@/common/adapter/teamMapper';
import { recommendModelCapacity, type ModelCapacityTier } from '@/common/team/modelCapacity';
import { isModelObviouslyIncompatibleWithCli, resolveCliFallbackModel } from '@/common/team/teamModelCompatibility';

type BackendTeamAssistant = {
  slot_id: string;
  role: string;
  assistant_id: string;
  assistant_name: string;
  conversation_id: string;
  model?: string;
  assistant_backend?: string;
  status?: string;
  knowledgeRepoIds?: string[];
  whenToUseHint?: string;
};

type BackendAssistantRecord = {
  id: string;
  name?: string;
  backend?: string;
  agent_id?: string;
  agent?: {
    type?: string;
    acp_backend?: string;
    source?: string;
  };
  source?: string;
  enabled?: boolean;
  team_selectable?: boolean;
};

type BackendProviderRecord = {
  id: string;
  name?: string;
  platform?: string;
  enabled?: boolean;
  models?: string[];
  model_enabled?: Record<string, boolean>;
};

type BackendTeamRecord = {
  id: string;
  name: string;
  session_mode?: string;
  assistants?: BackendTeamAssistant[];
  agents?: BackendTeamAssistant[];
};

type BackendConfigOption = {
  id: string;
  category?: string;
  current_value?: string | null;
  options?: Array<{
    value: string;
    label?: string;
    name?: string;
  }>;
};

export type UpdateTeamConfigArgs = {
  teamId?: string;
  teamName?: string;
  model?: string;
  permissionMode?: string;
  /** Target CLI / backend name (e.g. "codex", "claude", "antigravity", "gemini", "aionrs"). */
  cli?: string;
  /** Exact backend assistant ID (e.g. "bare:codex"). */
  assistantId?: string;
  /** Provider name or ID (e.g. "openai", "anthropic", "google", "openrouter"). */
  provider?: string;
  /** Filter targets to teammates currently using this CLI / backend (e.g. "antigravity"). */
  currentCli?: string;
  slotIds?: string[];
  memberNames?: string[];
  includeLeader?: boolean;
  /** Exact non-leader slot IDs to remove from the live backend team. */
  removeSlotIds?: string[];
  /** When true, removes duplicate non-leader teammate slots sharing the same display name. */
  removeDuplicateNames?: boolean;
};

export type GetTeamCapacityArgs = {
  teamId?: string;
  teamName?: string;
  /** When true, inspect all active backend teams instead of only one. */
  allTeams?: boolean;
  /** Optional filter by current CLI / backend (e.g. "antigravity"). */
  cliFilter?: string;
  compact?: boolean;
};

export type TeamCapacityMemberSummary = {
  slotId: string;
  name: string;
  role: string;
  isLeader: boolean;
  cli: string;
  assistantId: string;
  model?: string;
  capacityTier: ModelCapacityTier;
  capacityLabel: string;
  capacityReason?: string;
  suggestedModels: string[];
};

export type GetTeamCapacityResult = {
  success: boolean;
  data?: {
    teams: Array<{
      teamId: string;
      teamName: string;
      sessionMode?: string;
      members: TeamCapacityMemberSummary[];
      duplicateNames?: string[];
    }>;
    totalMembers: number;
    duplicateCount?: number;
    tierCounts: Record<ModelCapacityTier, number>;
  };
  error?: string;
};

export type UpdateTeamConfigContext = {
  teamId?: string;
};

export type UpdateTeamConfigResult = {
  success: boolean;
  data?: {
    teamId: string;
    teamName: string;
    model?: string;
    permissionMode?: string;
    cli?: string;
    provider?: string;
    updatedCount: number;
    updatedMembers: Array<{
      slotId: string;
      newSlotId?: string;
      name: string;
      role: string;
      modelUpdated?: boolean;
      permissionUpdated?: boolean;
      cliUpdated?: boolean;
      providerUpdated?: boolean;
      assistantId?: string;
      provider?: string;
    }>;
    removedCount?: number;
    removedMembers?: Array<{
      slotId: string;
      name: string;
      role: string;
    }>;
    warnings?: string[];
  };
  error?: string;
};

function normalizeLookupText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function getRemovalPriority(status?: string): number {
  const norm = (status || '').toLowerCase();
  if (norm === 'working' || norm === 'active' || norm === 'thinking' || norm === 'tool_use') return 4;
  if (norm === 'idle' || norm === 'completed' || norm === 'pending') return 3;
  if (norm === 'dormant') return 2;
  if (norm === 'error' || norm === 'failed') return 0;
  return 1;
}

function findDuplicateSlotIds(assistants: BackendTeamAssistant[]): {
  duplicateNames: string[];
  slotIdsToRemove: string[];
} {
  const groups = new Map<string, BackendTeamAssistant[]>();
  for (const member of assistants) {
    const key = normalizeLookupText(member.assistant_name || '');
    if (!key) continue;
    const list = groups.get(key) ?? [];
    list.push(member);
    groups.set(key, list);
  }

  const duplicateNames: string[] = [];
  const slotIdsToRemove: string[] = [];
  for (const group of groups.values()) {
    if (group.length <= 1) continue;
    duplicateNames.push(group[0].assistant_name);
    const sorted = [...group].toSorted((a, b) => {
      if (a.role === 'leader' && b.role !== 'leader') return -1;
      if (b.role === 'leader' && a.role !== 'leader') return 1;
      return getRemovalPriority(b.status) - getRemovalPriority(a.status);
    });
    for (const duplicate of sorted.slice(1)) {
      if (duplicate.role !== 'leader') {
        slotIdsToRemove.push(duplicate.slot_id);
      }
    }
  }

  return { duplicateNames, slotIdsToRemove };
}

function getTeamAssistants(team: BackendTeamRecord): BackendTeamAssistant[] {
  const members = Array.isArray(team.assistants) ? team.assistants : Array.isArray(team.agents) ? team.agents : [];
  return members.map((member) => (member.role === 'lead' ? { ...member, role: 'leader' } : member));
}

async function resolveTargetTeam(
  args: UpdateTeamConfigArgs,
  context: UpdateTeamConfigContext
): Promise<BackendTeamRecord> {
  const directTeamId = args.teamId?.trim() || context.teamId?.trim();
  if (directTeamId) {
    try {
      const team = await orgBackendJson<BackendTeamRecord>(`/api/teams/${encodeURIComponent(directTeamId)}`);
      if (team?.id) return team;
    } catch {
      // Fall through to team list lookup by name if direct ID is an org team ID rather than backend team ID.
    }
  }

  if (directTeamId) throw new Error('Team unavailable: ' + directTeamId);
  const teams = await orgBackendJson<BackendTeamRecord[]>('/api/teams');
  if (!Array.isArray(teams) || teams.length === 0) {
    throw new Error('No backend teams are currently available.');
  }

  if (args.teamName?.trim()) {
    const targetName = normalizeLookupText(args.teamName);
    const exact = teams.find((item) => normalizeLookupText(item.name) === targetName);
    if (exact) {
      return orgBackendJson<BackendTeamRecord>(`/api/teams/${encodeURIComponent(exact.id)}`);
    }
    const partial = teams.find((item) => normalizeLookupText(item.name).includes(targetName));
    if (partial) {
      return orgBackendJson<BackendTeamRecord>(`/api/teams/${encodeURIComponent(partial.id)}`);
    }
    throw new Error(`No team found matching name "${args.teamName}".`);
  }

  if (teams.length === 1) {
    return orgBackendJson<BackendTeamRecord>(`/api/teams/${encodeURIComponent(teams[0].id)}`);
  }

  throw new Error(
    `Multiple teams exist (${teams.map((t) => `${t.name} [${t.id}]`).join(', ')}). Specify teamId or teamName.`
  );
}

async function fetchConversationConfigOptions(teamId: string, conversationId: string): Promise<BackendConfigOption[]> {
  try {
    const res = await orgBackendJson<{ config_options?: BackendConfigOption[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/conversations/${encodeURIComponent(conversationId)}/config-options`
    );
    return Array.isArray(res?.config_options) ? res.config_options : [];
  } catch {
    return [];
  }
}

function resolveOptionValue(
  options: BackendConfigOption[],
  category: 'model' | 'mode',
  requested: string
): { optionId: string; value: string } {
  const opt = options.find((item) => item.category === category || item.id === category);
  const optionId = opt?.id || category;
  const choices = opt?.options ?? [];
  if (choices.length === 0) {
    return { optionId, value: requested.trim() };
  }

  const trimmed = requested.trim();
  const exact = choices.find((c) => c.value === trimmed || c.value.toLowerCase() === trimmed.toLowerCase());
  if (exact) return { optionId, value: exact.value };

  const normRequested = normalizeLookupText(trimmed);
  const byLabel = choices.find(
    (c) =>
      normalizeLookupText(c.label || c.name || '') === normRequested || normalizeLookupText(c.value) === normRequested
  );
  if (byLabel) return { optionId, value: byLabel.value };

  const partial = choices.find((c) => {
    const labelNorm = normalizeLookupText(c.label || c.name || '');
    const valueNorm = normalizeLookupText(c.value);
    return (
      labelNorm.includes(normRequested) ||
      valueNorm.includes(normRequested) ||
      normRequested
        .split(' ')
        .filter(Boolean)
        .every((token) => labelNorm.includes(token) || valueNorm.includes(token))
    );
  });
  if (partial) return { optionId, value: partial.value };

  return { optionId, value: trimmed };
}

async function fetchAssistants(): Promise<BackendAssistantRecord[]> {
  try {
    const res = await orgBackendJson<BackendAssistantRecord[] | { assistants?: BackendAssistantRecord[] }>(
      '/api/assistants'
    );
    if (Array.isArray(res)) return res;
    if (Array.isArray(res?.assistants)) return res.assistants;
    return [];
  } catch {
    return [];
  }
}

async function fetchProviders(): Promise<BackendProviderRecord[]> {
  try {
    const res = await orgBackendJson<BackendProviderRecord[] | { providers?: BackendProviderRecord[] }>(
      '/api/providers'
    );
    if (Array.isArray(res)) return res;
    if (Array.isArray(res?.providers)) return res.providers;
    return [];
  } catch {
    return [];
  }
}

function getAssistantCli(assistant: BackendAssistantRecord): string {
  return (assistant.agent?.acp_backend || assistant.backend || assistant.agent?.type || '').trim().toLowerCase();
}

function assistantMatchesCli(assistant: BackendAssistantRecord, norm: string): boolean {
  return (
    normalizeLookupText(assistant.agent?.acp_backend || '') === norm ||
    normalizeLookupText(assistant.agent?.type || '') === norm ||
    normalizeLookupText(assistant.backend || '') === norm ||
    normalizeLookupText(assistant.agent_id || '') === norm ||
    normalizeLookupText(assistant.name || '') === norm
  );
}

function resolveAssistant(
  assistants: BackendAssistantRecord[],
  assistantId?: string,
  cli?: string
): BackendAssistantRecord | undefined {
  const exactId = assistantId?.trim();
  if (exactId) {
    const exact = assistants.find((a) => a.id === exactId || a.id.toLowerCase() === exactId.toLowerCase());
    if (exact) return exact;
    return undefined;
  }
  const target = cli?.trim();
  if (!target) return undefined;
  const norm = normalizeLookupText(target);
  const selectable = assistants.filter((a) => a.enabled !== false && a.team_selectable !== false);
  const pool = selectable.length > 0 ? selectable : assistants;
  const directBare = pool.find((a) => normalizeLookupText(a.id) === normalizeLookupText(`bare:${target}`));
  if (directBare) return directBare;
  const bareByBackend = pool.find((a) => a.id.startsWith('bare:') && assistantMatchesCli(a, norm));
  if (bareByBackend) return bareByBackend;
  return pool.find((a) => assistantMatchesCli(a, norm));
}

function resolveProvider(
  providers: BackendProviderRecord[],
  requested: string,
  preferredModel?: string
): { provider: BackendProviderRecord; model?: string } | undefined {
  const norm = normalizeLookupText(requested);
  const enabled = providers.filter((p) => p.enabled !== false);
  const pool = enabled.length > 0 ? enabled : providers;
  const matched =
    pool.find(
      (p) =>
        normalizeLookupText(p.id) === norm ||
        normalizeLookupText(p.name || '') === norm ||
        normalizeLookupText(p.platform || '') === norm
    ) ??
    pool.find(
      (p) =>
        normalizeLookupText(p.name || '').includes(norm) ||
        normalizeLookupText(p.platform || '').includes(norm) ||
        normalizeLookupText(p.id).includes(norm)
    );
  if (!matched) return undefined;
  const models = (matched.models ?? []).filter((m) => matched.model_enabled?.[m] !== false);
  const model =
    preferredModel && models.includes(preferredModel)
      ? preferredModel
      : preferredModel && matched.models?.includes(preferredModel)
        ? preferredModel
        : models[0] || preferredModel;
  return { provider: matched, model };
}

/**
 * Updates CLI/assistant, model, provider, and/or permission mode for teammates in an active AionCore team.
 */
export async function executeUpdateTeamConfig(
  args: UpdateTeamConfigArgs,
  context: UpdateTeamConfigContext = {}
): Promise<UpdateTeamConfigResult> {
  const requestedModel = args.model?.trim();
  const requestedPermission = args.permissionMode?.trim();
  const requestedCli = args.cli?.trim();
  const requestedAssistantId = args.assistantId?.trim();
  const requestedProvider = args.provider?.trim();
  const explicitRemoveIds = (args.removeSlotIds ?? []).map((id) => id.trim()).filter(Boolean);
  const hasRemoveRequest = explicitRemoveIds.length > 0 || Boolean(args.removeDuplicateNames);
  const hasUpdateRequest = Boolean(
    requestedModel || requestedPermission || requestedCli || requestedAssistantId || requestedProvider
  );
  if (!hasUpdateRequest && !hasRemoveRequest) {
    return {
      success: false,
      error:
        'update_team_config requires at least one of "model", "permissionMode", "cli", "assistantId", "provider", "removeSlotIds", or "removeDuplicateNames".',
    };
  }

  const team = await resolveTargetTeam(args, context);
  const rawAssistants = getTeamAssistants(team);
  if (rawAssistants.length === 0) {
    return {
      success: false,
      error: `Team "${team.name}" (${team.id}) has no assistants.`,
    };
  }

  const warnings: string[] = [];
  const removedMembers: NonNullable<UpdateTeamConfigResult['data']>['removedMembers'] = [];
  const removedSlotIdSet = new Set<string>();

  if (hasRemoveRequest) {
    const toRemoveSet = new Set<string>(explicitRemoveIds);
    if (args.removeDuplicateNames) {
      for (const dupId of findDuplicateSlotIds(rawAssistants).slotIdsToRemove) {
        toRemoveSet.add(dupId);
      }
    }
    for (const slotId of toRemoveSet) {
      const target = rawAssistants.find((m) => m.slot_id === slotId);
      if (!target) {
        warnings.push(`Slot "${slotId}" was not found on team "${team.name}".`);
        continue;
      }
      if (target.role === 'leader') {
        warnings.push(`Cannot remove leader slot "${target.assistant_name}" (${target.slot_id}).`);
        continue;
      }
      const delRes = await orgBackendFetch(
        `/api/teams/${encodeURIComponent(team.id)}/agents/${encodeURIComponent(target.slot_id)}`,
        { method: 'DELETE' }
      ).catch((): Response | null => null);
      if (!delRes?.ok) {
        const body = delRes ? await delRes.text().catch(() => '') : 'network error';
        warnings.push(
          `Failed to remove ${target.assistant_name} (${target.slot_id}): ${delRes?.status ?? 'ERR'} ${body}`
        );
        continue;
      }
      removedSlotIdSet.add(target.slot_id);
      removedMembers.push({
        slotId: target.slot_id,
        name: target.assistant_name,
        role: target.role,
      });
    }

    if (!hasUpdateRequest) {
      const success = warnings.length === 0;
      return {
        success,
        ...(!success ? { error: warnings.join(' ') } : {}),
        data: {
          teamId: team.id,
          teamName: team.name,
          updatedCount: 0,
          updatedMembers: [],
          removedCount: removedMembers.length,
          removedMembers,
          ...(warnings.length > 0 ? { warnings } : {}),
        },
      };
    }
  }

  const assistants = rawAssistants.filter((member) => !removedSlotIdSet.has(member.slot_id));
  if (assistants.length === 0) {
    return {
      success: false,
      error: `Team "${team.name}" (${team.id}) has no remaining assistants to update.`,
    };
  }

  const leader =
    assistants.find((a) =>
      args.currentCli
        ? normalizeLookupText(a.assistant_backend || a.assistant_id) === normalizeLookupText(args.currentCli)
        : a.role === 'leader'
    ) ?? assistants[0];
  const leaderOptions = leader?.conversation_id
    ? await fetchConversationConfigOptions(team.id, leader.conversation_id)
    : [];

  const resolvedModel = requestedModel ? resolveOptionValue(leaderOptions, 'model', requestedModel) : undefined;
  const resolvedPermission = requestedPermission
    ? resolveOptionValue(leaderOptions, 'mode', requestedPermission)
    : undefined;
  const targetAssistant =
    requestedAssistantId || requestedCli
      ? resolveAssistant(await fetchAssistants(), requestedAssistantId, requestedCli)
      : undefined;
  const targetProvider = requestedProvider
    ? resolveProvider(await fetchProviders(), requestedProvider, resolvedModel?.value ?? requestedModel)
    : undefined;

  const slotFilter = new Set((args.slotIds ?? []).map((id) => id.trim()).filter(Boolean));
  const nameFilter = new Set((args.memberNames ?? []).map((n) => normalizeLookupText(n)).filter(Boolean));
  const currentCliFilter = args.currentCli ? normalizeLookupText(args.currentCli) : '';
  if (args.currentCli !== undefined && !currentCliFilter) return { success: false, error: 'Invalid CLI filter' };
  const hasExplicitFilter = slotFilter.size > 0 || nameFilter.size > 0 || Boolean(currentCliFilter);

  const targets = assistants.filter((member) => {
    if (currentCliFilter) {
      const memberCli = normalizeLookupText(member.assistant_backend || member.assistant_id || '');
      if (memberCli !== currentCliFilter) return false;
      if (!args.includeLeader && member.role === 'leader' && slotFilter.size === 0 && nameFilter.size === 0) {
        return false;
      }
    }
    if (slotFilter.size > 0 || nameFilter.size > 0) {
      return slotFilter.has(member.slot_id) || nameFilter.has(normalizeLookupText(member.assistant_name));
    }
    if (hasExplicitFilter) return true;
    if (args.includeLeader) return true;
    return member.role !== 'leader';
  });

  if (targets.length === 0) {
    return {
      success: false,
      error: 'No matching teammates found to update.',
    };
  }

  if ((requestedAssistantId || requestedCli) && !targetAssistant)
    return { success: false, error: 'Unknown assistant or CLI' };
  if (requestedProvider && !targetProvider) return { success: false, error: 'Unknown provider' };

  // Persist team-wide session mode when updating permissions for the team so dormant teammates inherit it on wake.
  let teamSessionModeUpdated = false;
  if (resolvedPermission && !hasExplicitFilter) {
    const modeRes = await orgBackendFetch(`/api/teams/${encodeURIComponent(team.id)}/session-mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: resolvedPermission.value }),
    });
    if (modeRes.ok) {
      teamSessionModeUpdated = true;
    } else {
      const body = await modeRes.text().catch(() => '');
      warnings.push(`Team session-mode update returned ${modeRes.status}: ${body}`);
    }
  }

  const updatedMembers: NonNullable<UpdateTeamConfigResult['data']>['updatedMembers'] = [];

  const expectedModels = new Map<string, string>();
  for (const member of targets) {
    const memberOptions =
      member.conversation_id === leader.conversation_id
        ? leaderOptions
        : await fetchConversationConfigOptions(team.id, member.conversation_id);
    const options = memberOptions.length
      ? memberOptions
      : (member.assistant_backend || member.assistant_id) === (leader.assistant_backend || leader.assistant_id)
        ? leaderOptions
        : [];
    const resolvedModel = requestedModel ? resolveOptionValue(options, 'model', requestedModel) : undefined;
    const choices = options.find((o) => o.category === 'model' || o.id === 'model')?.options;
    const memberCli = (member.assistant_backend || '').trim().toLowerCase();
    const targetCli = targetAssistant ? getAssistantCli(targetAssistant) : undefined;
    const switchingCli = Boolean(targetAssistant && targetAssistant.id !== member.assistant_id);
    if (
      resolvedModel &&
      !targetProvider &&
      !switchingCli &&
      ((choices?.length && !choices.some((c) => c.value === resolvedModel.value)) ||
        (!choices?.length && isModelObviouslyIncompatibleWithCli(memberCli, resolvedModel.value)))
    ) {
      warnings.push('Unsupported model for ' + member.assistant_name);
      continue;
    }
    if (switchingCli && requestedModel && isModelObviouslyIncompatibleWithCli(targetCli, requestedModel)) {
      warnings.push(`Model "${requestedModel}" is incompatible with CLI "${targetCli}" for ${member.assistant_name}.`);
      continue;
    }
    if (resolvedModel) expectedModels.set(member.slot_id, resolvedModel.value);
    let modelUpdated: boolean | undefined;
    let permissionUpdated: boolean | undefined;
    let cliUpdated: boolean | undefined;
    let providerUpdated: boolean | undefined;
    let newSlotId: string | undefined;
    let activeConversationId = member.conversation_id;
    let activeSlotId = member.slot_id;
    let activeAssistantId = member.assistant_id;

    // Switching CLI/assistant replaces the teammate slot with the new runtime while preserving name/role/knowledge.
    if (targetAssistant && targetAssistant.id !== member.assistant_id) {
      if (member.role === 'leader') {
        warnings.push(
          `Cannot replace leader slot "${member.assistant_name}" in place via MCP; use the Team Leader switcher in the header instead.`
        );
        cliUpdated = false;
      } else {
        const delRes = await orgBackendFetch(
          `/api/teams/${encodeURIComponent(team.id)}/agents/${encodeURIComponent(member.slot_id)}`,
          { method: 'DELETE' }
        ).catch((): Response | null => null);
        if (!delRes?.ok) {
          const body = delRes ? await delRes.text().catch(() => '') : 'network error';
          warnings.push(`Failed to remove old slot for ${member.assistant_name}: ${delRes?.status ?? 'ERR'} ${body}`);
          cliUpdated = false;
        } else {
          const nextModel = requestedModel
            ? requestedModel
            : (targetProvider?.model ?? resolveCliFallbackModel(targetCli));
          const addRes = await orgBackendFetch(`/api/teams/${encodeURIComponent(team.id)}/agents`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              assistant: toBackendAssistant({
                role: member.role === 'leader' ? 'leader' : 'teammate',
                assistant_id: targetAssistant.id,
                assistant_name: member.assistant_name,
                model: nextModel,
              }),
            }),
          }).catch((): Response | null => null);
          if (addRes?.ok) {
            cliUpdated = true;
            activeAssistantId = targetAssistant.id;
            const rawCreated = (await addRes.json().catch((): null => null)) as {
              slot_id?: string;
              conversation_id?: string;
              data?: {
                slot_id?: string;
                conversation_id?: string;
              };
            } | null;
            const created = rawCreated?.data ?? rawCreated;
            if (created?.slot_id) {
              newSlotId = created.slot_id;
              activeSlotId = created.slot_id;
            }
            if (created?.conversation_id) {
              activeConversationId = created.conversation_id;
            }
          } else {
            const body = addRes ? await addRes.text().catch(() => '') : 'network error';
            warnings.push(
              `Failed to re-add ${member.assistant_name} on "${targetAssistant.id}": ${addRes?.status ?? 'ERR'} ${body}`
            );
            cliUpdated = false;
          }
        }
      }
    } else if (targetAssistant) {
      cliUpdated = true;
    }

    if (cliUpdated === false) continue;
    if (targetProvider && !activeConversationId) {
      warnings.push('No provider conversation for ' + member.assistant_name);
      continue;
    }
    if (targetProvider && activeConversationId) {
      const nextModel = resolvedModel?.value ?? requestedModel ?? targetProvider.model ?? member.model;
      const patchConvRes = await orgBackendFetch(`/api/conversations/${encodeURIComponent(activeConversationId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: {
            ...targetProvider.provider,
            ...(nextModel ? { use_model: nextModel } : {}),
          },
        }),
      }).catch((): Response | null => null);
      providerUpdated = Boolean(patchConvRes?.ok);
      if (!patchConvRes?.ok) {
        const body = patchConvRes ? await patchConvRes.text().catch(() => '') : 'network error';
        warnings.push(
          `Failed to switch provider for ${member.assistant_name} to "${targetProvider.provider.name || targetProvider.provider.id}": ${patchConvRes?.status ?? 'ERR'} ${body}`
        );
      }
    }

    if (resolvedModel && !newSlotId && providerUpdated !== false) {
      const patchRes = await orgBackendFetch(
        `/api/teams/${encodeURIComponent(team.id)}/agents/${encodeURIComponent(activeSlotId)}/model`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model_id: resolvedModel.value }),
        }
      );
      modelUpdated = patchRes.ok;
      if (!patchRes.ok) {
        const body = await patchRes.text().catch(() => '');
        warnings.push(`Failed to persist model for ${member.assistant_name}: ${patchRes.status} ${body}`);
      }

      if (modelUpdated && activeConversationId && member.status !== 'dormant') {
        const live = await orgBackendFetch(
          `/api/teams/${encodeURIComponent(team.id)}/conversations/${encodeURIComponent(activeConversationId)}/config-options/${encodeURIComponent(resolvedModel.optionId)}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ value: resolvedModel.value }),
          }
        ).catch((): null => null);
        if (!live?.ok) warnings.push('Live model unconfirmed for ' + member.assistant_name);
      }
    } else if (resolvedModel && cliUpdated && newSlotId) {
      modelUpdated = true;
    }

    if (resolvedPermission) {
      permissionUpdated = teamSessionModeUpdated;
      if (activeConversationId) {
        const putRes = await orgBackendFetch(
          `/api/teams/${encodeURIComponent(team.id)}/conversations/${encodeURIComponent(activeConversationId)}/config-options/${encodeURIComponent(resolvedPermission.optionId)}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ value: resolvedPermission.value }),
          }
        ).catch((): Response | null => null);
        if (putRes?.ok) {
          permissionUpdated = true;
        }
      }
    }

    updatedMembers.push({
      slotId: member.slot_id,
      ...(newSlotId ? { newSlotId } : {}),
      name: member.assistant_name,
      role: member.role,
      ...(resolvedModel ? { modelUpdated } : {}),
      ...(resolvedPermission ? { permissionUpdated } : {}),
      ...(targetAssistant ? { cliUpdated, assistantId: activeAssistantId } : {}),
      ...(requestedProvider
        ? {
            providerUpdated,
            provider: targetProvider?.provider.name || targetProvider?.provider.id || requestedProvider,
          }
        : {}),
    });
  }

  if (
    args.currentCli &&
    requestedModel &&
    !targetAssistant &&
    !targetProvider &&
    updatedMembers.some((m) => m.modelUpdated)
  ) {
    const actual = getTeamAssistants(await resolveTargetTeam({ teamId: team.id }, {}));
    for (const row of updatedMembers) {
      const slot = actual.find((a) => a.slot_id === row.slotId);
      if (row.modelUpdated && (!slot || slot.model !== expectedModels.get(row.slotId))) {
        row.modelUpdated = false;
        warnings.push('Model readback failed for ' + row.name);
      }
    }
  }
  const succeeded = updatedMembers.filter(
    (m) =>
      m.modelUpdated !== false && m.permissionUpdated !== false && m.providerUpdated !== false && m.cliUpdated !== false
  );
  const success = succeeded.length === targets.length && !warnings.length;
  return {
    success,
    ...(!success ? { error: warnings.join(' ') || 'Partial update' } : {}),
    data: {
      teamId: team.id,
      teamName: team.name,
      ...(resolvedModel ? { model: resolvedModel.value } : {}),
      ...(resolvedPermission ? { permissionMode: resolvedPermission.value } : {}),
      ...(targetAssistant ? { cli: targetAssistant.id } : {}),
      ...(requestedProvider
        ? { provider: targetProvider?.provider.name || targetProvider?.provider.id || requestedProvider }
        : {}),
      updatedCount: succeeded.length,
      updatedMembers,
      ...(hasRemoveRequest ? { removedCount: removedMembers.length, removedMembers } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    },
  };
}

/**
 * Returns a deterministic roster of teammates across one or all active teams,
 * including current CLI/model and recommended capacity tier (low / medium / high)
 * so leaders can plan cost-effective model assignments in a single tool call.
 */
export async function executeGetTeamCapacity(
  args: GetTeamCapacityArgs = {},
  context: UpdateTeamConfigContext = {}
): Promise<GetTeamCapacityResult> {
  const cliFilter = args.cliFilter ? normalizeLookupText(args.cliFilter) : '';
  const shouldListAll =
    Boolean(args.allTeams) || (!args.teamId?.trim() && !args.teamName?.trim() && !context.teamId?.trim());

  let targetTeams: BackendTeamRecord[] = [];
  if (shouldListAll) {
    const listed = await orgBackendJson<BackendTeamRecord[]>('/api/teams');
    targetTeams = Array.isArray(listed) ? listed : [];
  } else {
    targetTeams = [await resolveTargetTeam(args, context)];
  }

  const tierCounts: Record<ModelCapacityTier, number> = { low: 0, medium: 0, high: 0 };
  let totalMembers = 0;
  let duplicateCount = 0;

  const teamsData: Array<{
    teamId: string;
    teamName: string;
    sessionMode?: string;
    members: TeamCapacityMemberSummary[];
    duplicateNames?: string[];
  }> = [];

  for (const team of targetTeams) {
    const rawAssistants = getTeamAssistants(team);
    const { duplicateNames, slotIdsToRemove } = findDuplicateSlotIds(rawAssistants);
    duplicateCount += slotIdsToRemove.length;
    const members: TeamCapacityMemberSummary[] = [];
    for (const member of rawAssistants) {
      const cli = (member.assistant_backend || member.assistant_id || '').trim();
      if (cliFilter && normalizeLookupText(cli) !== cliFilter) continue;

      const options = member.conversation_id
        ? await fetchConversationConfigOptions(team.id, member.conversation_id)
        : [];
      const modelOption = options.find((opt) => opt.id === 'model' || opt.category === 'model');
      const availableModels = (modelOption?.options ?? []).map((o) => ({
        value: o.value,
        label: o.label || o.name || o.value,
      }));

      const isLeader = member.role === 'leader';
      const recommendation = recommendModelCapacity({
        name: member.assistant_name,
        roleLabel: member.role,
        isLeader,
        availableModels,
      });

      tierCounts[recommendation.tier] += 1;
      totalMembers += 1;

      members.push({
        slotId: member.slot_id,
        name: member.assistant_name,
        role: member.role,
        isLeader,
        cli,
        assistantId: member.assistant_id,
        model: member.model,
        capacityTier: recommendation.tier,
        capacityLabel: recommendation.label,
        ...(args.compact ? {} : { capacityReason: recommendation.reason }),
        suggestedModels: recommendation.suggestedModels,
      });
    }

    if (members.length > 0 || !cliFilter) {
      teamsData.push({
        teamId: team.id,
        teamName: team.name,
        sessionMode: team.session_mode,
        members,
        ...(duplicateNames.length > 0 ? { duplicateNames } : {}),
      });
    }
  }

  return {
    success: true,
    data: {
      teams: teamsData,
      totalMembers,
      ...(duplicateCount > 0 ? { duplicateCount } : {}),
      tierCounts,
    },
  };
}
