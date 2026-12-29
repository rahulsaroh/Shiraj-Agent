/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  BackendTeammateStatus,
  TeamAssistant,
  TeamContextResetAvailability,
  TeamContextResetCapability,
  TeammateRole,
  TeammateStatus,
  TTeam,
  WorkspaceMode,
} from '../types/team/teamTypes';
import type { IProvider } from '../config/storage';
import type { ApiProviderWithModel } from './apiModelMapper';

/** Resolve the backend placeholder used when provisioning an Aion CLI team member. */
export function resolveTeamProviderModel(
  model: ApiProviderWithModel | undefined,
  providers: IProvider[]
): ApiProviderWithModel | undefined {
  if (model?.provider_id !== 'aionrs' || providers.some((provider) => provider.id === model.provider_id)) return;
  const requested = model.use_model || model.model;
  const enabledModelsOf = (provider: IProvider): string[] =>
    (provider.models ?? []).filter((candidate) => provider.model_enabled?.[candidate] !== false);
  const enabled = providers.filter((provider) => provider.enabled !== false && enabledModelsOf(provider).length > 0);
  const matchedProvider = enabled.find((candidate) => enabledModelsOf(candidate).includes(requested));
  if (matchedProvider) {
    return { provider_id: matchedProvider.id, model: requested, use_model: requested };
  }
  if (requested !== 'default') return;
  const fallbackProvider = enabled[0];
  if (!fallbackProvider) return;
  const fallbackModel = enabledModelsOf(fallbackProvider)[0];
  return { provider_id: fallbackProvider.id, model: fallbackModel, use_model: fallbackModel };
}

// ── Parameter types for team API calls ─────────────────────────────────

/**
 * Fields the backend actually consumes when creating a team member. The
 * runtime backend / conversation type are derived server-side from the
 * assistant, so callers only supply assistant identity, role, and model.
 */
export type TeamAssistantInput = Pick<
  TeamAssistant,
  'role' | 'assistant_name' | 'assistant_id' | 'model' | 'knowledgeRepoIds' | 'whenToUseHint'
>;

export type ICreateTeamParams = {
  user_id: string;
  name: string;
  workspace: string;
  workspace_mode: WorkspaceMode;
  agents: TeamAssistantInput[];
  parentId?: string | null;
  departmentRole?: string;
  description?: string;
  mode?: 'workplace' | 'organization';
};

export type IAddTeamAssistantParams = {
  team_id: string;
  assistant: TeamAssistantInput;
};

// ── Backend → Frontend ─────────────────────────────────────────────────

const VALID_ROLES = new Set<TeammateRole>(['leader', 'teammate']);
const VALID_WORKSPACE_MODES = new Set<WorkspaceMode>(['shared', 'isolated']);
const VALID_CONTEXT_RESET_AVAILABILITY = new Set<TeamContextResetAvailability>([
  'ready',
  'initializing',
  'busy',
  'dormant',
  'failed',
  'removing',
  'session_stopped',
  'unsupported',
  'leader_not_targetable',
]);

function toRole(raw: string | undefined): TeammateRole {
  if (raw === 'lead') return 'leader';
  return VALID_ROLES.has(raw as TeammateRole) ? (raw as TeammateRole) : 'teammate';
}

export function normalizeTeamStatus(raw: BackendTeammateStatus | undefined): TeammateStatus {
  const statusMap: Record<string, TeammateStatus> = {
    pending: 'pending',
    idle: 'idle',
    working: 'active',
    thinking: 'active',
    tool_use: 'active',
    completed: 'completed',
    error: 'failed',
    // Dormant (leader-only warmup): pass through so the badge can render an
    // asleep state distinct from idle, instead of collapsing to idle.
    dormant: 'dormant',
  };
  return statusMap[raw ?? ''] ?? 'idle';
}

function toWorkspaceMode(raw: string | undefined): WorkspaceMode {
  return VALID_WORKSPACE_MODES.has(raw as WorkspaceMode) ? (raw as WorkspaceMode) : 'shared';
}

function toContextResetCapability(raw: unknown): TeamContextResetCapability {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Invalid team context-reset capability');
  }
  const capability = raw as Record<string, unknown>;
  if (
    typeof capability.supported !== 'boolean' ||
    !VALID_CONTEXT_RESET_AVAILABILITY.has(capability.availability as TeamContextResetAvailability)
  ) {
    throw new Error('Invalid team context-reset capability');
  }
  return {
    supported: capability.supported,
    availability: capability.availability as TeamContextResetAvailability,
  };
}

export function fromBackendAssistant(raw: unknown): TeamAssistant {
  const r = (raw ?? {}) as Record<string, unknown>;
  const agentType = (r.agent_type as string | undefined) ?? (r.backend as string | undefined) ?? '';
  const backend = (r.assistant_backend as string | undefined) ?? (r.backend as string | undefined) ?? agentType;
  return {
    slot_id: (r.slot_id as string | undefined) ?? '',
    conversation_id: (r.conversation_id as string | undefined) ?? '',
    role: toRole(r.role as string | undefined),
    assistant_backend: backend,
    icon: r.icon as string | undefined,
    assistant_name:
      (r.assistant_name as string | undefined) ??
      (r.agent_name as string | undefined) ??
      (r.name as string | undefined) ??
      '',
    status: normalizeTeamStatus(r.status as BackendTeammateStatus | undefined),
    cli_path: r.cli_path as string | undefined,
    assistant_id: r.assistant_id as string | undefined,
    model: r.model as string | undefined,
    pending_confirmations: (r.pending_confirmations ?? r.pendingConfirmations ?? 0) as number,
    context_reset: toContextResetCapability(r.context_reset),
    knowledgeRepoIds: Array.isArray(r.knowledgeRepoIds)
      ? (r.knowledgeRepoIds as string[])
      : Array.isArray(r.knowledge_repo_ids)
        ? (r.knowledge_repo_ids as string[])
        : undefined,
    whenToUseHint: (r.whenToUseHint as string | undefined) ?? (r.when_to_use_hint as string | undefined) ?? undefined,
  };
}

export function fromBackendTeam(raw: unknown): TTeam {
  const r = (raw ?? {}) as Record<string, unknown>;
  const rawAssistants = Array.isArray(r.assistants)
    ? (r.assistants as unknown[])
    : Array.isArray(r.agents)
      ? (r.agents as unknown[])
      : [];
  const assistants = rawAssistants.map(fromBackendAssistant);
  const leaderAssistantId =
    (r.leader_assistant_id as string | undefined) ?? (r.leader_agent_id as string | undefined) ?? '';
  let customMeta: Record<string, unknown> = {};
  if (typeof r.custom_metadata === 'string') {
    try {
      customMeta = JSON.parse(r.custom_metadata) as Record<string, unknown>;
    } catch {
      // ignore
    }
  }

  const parentId =
    (r.parent_id as string | undefined) ??
    (r.parentId as string | undefined) ??
    (customMeta.parentId as string | undefined) ??
    null;

  const departmentRole =
    (r.department_role as string | undefined) ??
    (r.departmentRole as string | undefined) ??
    (customMeta.departmentRole as string | undefined) ??
    undefined;

  const description =
    (r.description as string | undefined) ?? (customMeta.description as string | undefined) ?? undefined;

  const subTeamIds = Array.isArray(r.subTeamIds)
    ? (r.subTeamIds as string[])
    : Array.isArray(customMeta.subTeamIds)
      ? (customMeta.subTeamIds as string[])
      : [];

  const rawMode = (r.mode as string | undefined) ?? (customMeta.mode as string | undefined);
  const mode = rawMode === 'workplace' || rawMode === 'organization' ? rawMode : undefined;

  return {
    id: (r.id as string | undefined) ?? '',
    user_id: (r.user_id as string | undefined) ?? '',
    name: (r.name as string | undefined) ?? '',
    workspace: (r.workspace as string | undefined) ?? '',
    workspace_mode: toWorkspaceMode(r.workspace_mode as string | undefined),
    leader_assistant_id: leaderAssistantId,
    assistants,
    leader_agent_id: leaderAssistantId,
    agents: assistants,
    session_mode: r.session_mode as string | undefined,
    created_at: (r.created_at as number | undefined) ?? 0,
    updated_at: (r.updated_at as number | undefined) ?? 0,
    parentId,
    subTeamIds,
    departmentRole,
    description,
    ...(mode ? { mode } : {}),
  };
}

export function fromBackendTeamList(raw: unknown): TTeam[] {
  return Array.isArray(raw) ? (raw as unknown[]).map(fromBackendTeam) : [];
}

export function fromBackendTeamOptional(raw: unknown): TTeam | null {
  return raw == null ? null : fromBackendTeam(raw);
}

// ── Frontend → Backend ─────────────────────────────────────────────────

export function toBackendAssistant(a: TeamAssistantInput): Record<string, unknown> {
  if (!a.assistant_id) {
    throw new Error('assistant_id is required');
  }

  // Note: AionCore's TeamAgentInputCompat uses #[serde(deny_unknown_fields)] and
  // accepts only { assistant_id, name, role, model, conversation_id }. Do not
  // attach client-only metadata (whenToUseHint / knowledgeRepoIds) here.
  return {
    name: a.assistant_name,
    role: a.role === 'leader' ? 'lead' : a.role,
    model: a.model || 'default',
    assistant_id: a.assistant_id,
  };
}
