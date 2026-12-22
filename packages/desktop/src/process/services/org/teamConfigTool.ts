/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { orgBackendFetch, orgBackendJson } from './orgBackendClient';
import { recommendModelCapacity, type ModelCapacityTier } from '@/common/team/modelCapacity';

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
  source?: string;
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
    }>;
    totalMembers: number;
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
      '/api/mode/providers'
    );
    if (Array.isArray(res)) return res;
    if (Array.isArray(res?.providers)) return res.providers;
    return [];
  } catch {
    return [];
  }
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
  const directBare = assistants.find((a) => normalizeLookupText(a.id) === normalizeLookupText(`bare:${target}`));
  if (directBare) return directBare;
  const byBackend = assistants.find(
    (a) =>
      normalizeLookupText(a.backend || '') === norm ||
      normalizeLookupText(a.agent_id || '') === norm ||
      normalizeLookupText(a.name || '') === norm
  );
  if (byBackend) return byBackend;
  return undefined;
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
  if (!requestedModel && !requestedPermission && !requestedCli && !requestedAssistantId && !requestedProvider) {
    return {
      success: false,
      error:
        'update_team_config requires at least one of "model", "permissionMode", "cli", "assistantId", or "provider".',
    };
  }

  const team = await resolveTargetTeam(args, context);
  const assistants = getTeamAssistants(team);
  if (assistants.length === 0) {
    return {
      success: false,
      error: `Team "${team.name}" (${team.id}) has no assistants.`,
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
  const warnings: string[] = [];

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
    if (
      resolvedModel &&
      !targetProvider &&
      !targetAssistant &&
      choices?.length &&
      !choices.some((c) => c.value === resolvedModel.value)
    ) {
      warnings.push('Unsupported model for ' + member.assistant_name);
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
          const addRes = await orgBackendFetch(`/api/teams/${encodeURIComponent(team.id)}/agents`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              assistant: {
                role: member.role,
                assistant_id: targetAssistant.id,
                assistant_name: member.assistant_name,
                model: resolvedModel?.value ?? requestedModel ?? targetProvider?.model ?? member.model,
                ...(member.knowledgeRepoIds ? { knowledgeRepoIds: member.knowledgeRepoIds } : {}),
                ...(member.whenToUseHint ? { whenToUseHint: member.whenToUseHint } : {}),
              },
            }),
          }).catch((): Response | null => null);
          if (addRes?.ok) {
            cliUpdated = true;
            activeAssistantId = targetAssistant.id;
            const created = (await addRes.json().catch((): null => null)) as {
              slot_id?: string;
              conversation_id?: string;
            } | null;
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

  const teamsData: Array<{
    teamId: string;
    teamName: string;
    sessionMode?: string;
    members: TeamCapacityMemberSummary[];
  }> = [];

  for (const team of targetTeams) {
    const rawAssistants = getTeamAssistants(team);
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
      });
    }
  }

  return {
    success: true,
    data: {
      teams: teamsData,
      totalMembers,
      tierCounts,
    },
  };
}
