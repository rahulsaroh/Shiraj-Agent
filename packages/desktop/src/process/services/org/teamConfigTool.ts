/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { orgBackendFetch, orgBackendJson } from './orgBackendClient';

type BackendTeamAssistant = {
  slot_id: string;
  role: string;
  assistant_id: string;
  assistant_name: string;
  conversation_id: string;
  model?: string;
  assistant_backend?: string;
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
  slotIds?: string[];
  memberNames?: string[];
  includeLeader?: boolean;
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
    updatedCount: number;
    updatedMembers: Array<{
      slotId: string;
      name: string;
      role: string;
      modelUpdated?: boolean;
      permissionUpdated?: boolean;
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
  if (Array.isArray(team.assistants)) return team.assistants;
  if (Array.isArray(team.agents)) return team.agents;
  return [];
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

/**
 * Updates model and/or permission mode for teammates in an active AionCore team.
 */
export async function executeUpdateTeamConfig(
  args: UpdateTeamConfigArgs,
  context: UpdateTeamConfigContext = {}
): Promise<UpdateTeamConfigResult> {
  const requestedModel = args.model?.trim();
  const requestedPermission = args.permissionMode?.trim();
  if (!requestedModel && !requestedPermission) {
    return {
      success: false,
      error: 'update_team_config requires at least one of "model" or "permissionMode".',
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

  const leader = assistants.find((a) => a.role === 'leader') ?? assistants[0];
  const leaderOptions = leader?.conversation_id
    ? await fetchConversationConfigOptions(team.id, leader.conversation_id)
    : [];

  const resolvedModel = requestedModel ? resolveOptionValue(leaderOptions, 'model', requestedModel) : undefined;
  const resolvedPermission = requestedPermission
    ? resolveOptionValue(leaderOptions, 'mode', requestedPermission)
    : undefined;

  const slotFilter = new Set((args.slotIds ?? []).map((id) => id.trim()).filter(Boolean));
  const nameFilter = new Set((args.memberNames ?? []).map((n) => normalizeLookupText(n)).filter(Boolean));
  const hasExplicitFilter = slotFilter.size > 0 || nameFilter.size > 0;

  const targets = assistants.filter((member) => {
    if (hasExplicitFilter) {
      return slotFilter.has(member.slot_id) || nameFilter.has(normalizeLookupText(member.assistant_name));
    }
    if (args.includeLeader) return true;
    return member.role !== 'leader';
  });

  if (targets.length === 0) {
    return {
      success: false,
      error: 'No matching teammates found to update.',
    };
  }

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

  for (const member of targets) {
    let modelUpdated: boolean | undefined;
    let permissionUpdated: boolean | undefined;

    if (resolvedModel) {
      const patchRes = await orgBackendFetch(
        `/api/teams/${encodeURIComponent(team.id)}/agents/${encodeURIComponent(member.slot_id)}/model`,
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

      if (member.conversation_id) {
        // Best-effort live config update for already-awake runtimes; dormant runtimes pick up the persisted roster model on wake.
        await orgBackendFetch(
          `/api/teams/${encodeURIComponent(team.id)}/conversations/${encodeURIComponent(member.conversation_id)}/config-options/${encodeURIComponent(resolvedModel.optionId)}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ value: resolvedModel.value }),
          }
        ).catch(() => {});
      }
    }

    if (resolvedPermission) {
      permissionUpdated = teamSessionModeUpdated;
      if (member.conversation_id) {
        const putRes = await orgBackendFetch(
          `/api/teams/${encodeURIComponent(team.id)}/conversations/${encodeURIComponent(member.conversation_id)}/config-options/${encodeURIComponent(resolvedPermission.optionId)}`,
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
      name: member.assistant_name,
      role: member.role,
      ...(resolvedModel ? { modelUpdated } : {}),
      ...(resolvedPermission ? { permissionUpdated } : {}),
    });
  }

  return {
    success: true,
    data: {
      teamId: team.id,
      teamName: team.name,
      ...(resolvedModel ? { model: resolvedModel.value } : {}),
      ...(resolvedPermission ? { permissionMode: resolvedPermission.value } : {}),
      updatedCount: updatedMembers.length,
      updatedMembers,
      ...(warnings.length > 0 ? { warnings } : {}),
    },
  };
}
