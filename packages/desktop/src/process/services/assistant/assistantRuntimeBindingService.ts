/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  buildRuntimeVariantId,
  getBaseAssistantId,
  isBuiltinAssistant,
  isSafeAgentId,
  type ApplyDefaultCliInput,
  type ApplyDefaultCliResult,
  type ResolveRuntimeInput,
  type ResolveRuntimeResult,
} from '@/common/team/assistantRuntimeResolver';
import type { Assistant, AssistantDetail, CreateAssistantRequest } from '@/common/types/agent/assistantTypes';
import { orgBackendFetch, orgBackendJson } from '../org/orgBackendClient';

export type AssistantBackendDeps = {
  listAssistants: () => Promise<Assistant[]>;
  getAssistantDetail: (id: string) => Promise<AssistantDetail | null>;
  createAssistant: (req: CreateAssistantRequest) => Promise<Assistant>;
  updateAssistant: (req: {
    id: string;
    agent_id?: string;
    name?: string;
    description?: string;
    avatar?: string;
    enabled_skills?: string[];
    custom_skill_names?: string[];
    disabled_builtin_skills?: string[];
    prompts?: string[];
  }) => Promise<Assistant>;
  updateAssistantRules: (id: string, content: string) => Promise<void>;
};

const defaultDeps: AssistantBackendDeps = {
  listAssistants: async () => (await orgBackendJson<Assistant[]>('/api/assistants')) ?? [],
  getAssistantDetail: async (id: string) => {
    try {
      return await orgBackendJson<AssistantDetail>(`/api/assistants/${encodeURIComponent(id)}`);
    } catch {
      return null;
    }
  },
  createAssistant: async (req: CreateAssistantRequest) =>
    orgBackendJson<Assistant>('/api/assistants', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    }),
  updateAssistant: async (req) =>
    orgBackendJson<Assistant>(`/api/assistants/${encodeURIComponent(req.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    }),
  updateAssistantRules: async (id: string, content: string) => {
    const res = await orgBackendFetch(`/api/assistants/${encodeURIComponent(id)}/rules`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Failed to update rules for assistant "${id}": HTTP ${res.status}${body ? ` ${body}` : ''}`);
    }
  },
};

const inFlightResolutions = new Map<string, Promise<ResolveRuntimeResult>>();

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((val, idx) => val === b[idx]);
}

async function resolveAssistantForRuntimeInternal(
  assistantId: string,
  targetAgentId: string,
  deps: AssistantBackendDeps
): Promise<ResolveRuntimeResult> {
  const source = await deps.getAssistantDetail(assistantId);
  if (!source) {
    throw new Error(`Assistant "${assistantId}" not found.`);
  }

  const currentAgentId = source.engine?.agent_id ?? '';
  if (!targetAgentId || currentAgentId === targetAgentId) {
    return {
      assistantId: source.id,
      agentId: currentAgentId,
      sourceAssistantId: getBaseAssistantId(source),
      reused: true,
    };
  }

  const baseId = getBaseAssistantId(source);
  const variantId = buildRuntimeVariantId(baseId, targetAgentId);
  let existingVariant = await deps.getAssistantDetail(variantId);

  // If aioncore assigned a server-generated ID on a previous create, look up by agent_id + base marker.
  if (!existingVariant) {
    const all = await deps.listAssistants().catch((): Assistant[] => []);
    const matched = all.find(
      (a) =>
        a.id === variantId ||
        (a.agent_id === targetAgentId && a.source === 'user' && a.description?.includes(`[base:${baseId}]`))
    );
    if (matched) {
      existingVariant = await deps.getAssistantDetail(matched.id);
    }
  }

  const sourceSkills = source.capabilities?.default_skill_ids ?? [];
  const sourceCustomSkills = source.capabilities?.custom_skill_names ?? [];
  const sourceDisabledBuiltinSkills = source.capabilities?.default_disabled_builtin_skill_ids ?? [];
  const sourcePrompts = source.prompts?.recommended ?? [];
  const sourceRules = source.rules?.content ?? '';
  const sourceName = source.profile?.name || baseId;
  const sourceDescription = source.profile?.description;
  const sourceAvatar = source.profile?.avatar;

  if (existingVariant) {
    const needsMetaSync =
      existingVariant.engine?.agent_id !== targetAgentId ||
      existingVariant.profile?.name !== sourceName ||
      existingVariant.profile?.description !== sourceDescription ||
      existingVariant.profile?.avatar !== sourceAvatar ||
      !arraysEqual(existingVariant.capabilities?.default_skill_ids ?? [], sourceSkills) ||
      !arraysEqual(existingVariant.capabilities?.custom_skill_names ?? [], sourceCustomSkills) ||
      !arraysEqual(
        existingVariant.capabilities?.default_disabled_builtin_skill_ids ?? [],
        sourceDisabledBuiltinSkills
      ) ||
      !arraysEqual(existingVariant.prompts?.recommended ?? [], sourcePrompts);

    if (needsMetaSync) {
      await deps.updateAssistant({
        id: existingVariant.id,
        agent_id: targetAgentId,
        name: sourceName,
        description: sourceDescription,
        avatar: sourceAvatar,
        enabled_skills: sourceSkills,
        custom_skill_names: sourceCustomSkills,
        disabled_builtin_skills: sourceDisabledBuiltinSkills,
        prompts: sourcePrompts,
      });
    }
    if ((existingVariant.rules?.content ?? '') !== sourceRules) {
      await deps.updateAssistantRules(existingVariant.id, sourceRules);
    }

    return {
      assistantId: existingVariant.id,
      agentId: targetAgentId,
      sourceAssistantId: baseId,
      reused: true,
    };
  }

  const created = await deps.createAssistant({
    id: variantId,
    name: sourceName,
    description: sourceDescription,
    avatar: sourceAvatar,
    name_i18n: source.profile?.name_i18n,
    description_i18n: source.profile?.description_i18n,
    agent_id: targetAgentId,
    enabled_skills: sourceSkills,
    custom_skill_names: sourceCustomSkills,
    disabled_builtin_skills: sourceDisabledBuiltinSkills,
    prompts: sourcePrompts,
    prompts_i18n: source.prompts?.recommended_i18n,
    recommended_prompts: sourcePrompts,
    recommended_prompts_i18n: source.prompts?.recommended_i18n,
  });

  const resolvedId = typeof created?.id === 'string' && created.id.trim() ? created.id.trim() : '';
  if (!resolvedId) {
    throw new Error(`POST /api/assistants did not return a valid id for variant "${variantId}".`);
  }

  if (sourceRules.trim().length > 0) {
    await deps.updateAssistantRules(resolvedId, sourceRules);
  }

  return {
    assistantId: resolvedId,
    agentId: targetAgentId,
    sourceAssistantId: baseId,
    reused: false,
  };
}

/**
 * Resolves any built-in or custom assistant onto a requested runtime CLI/agent ID
 * without mutating the source assistant or losing its rules, prompts, or skills.
 * Concurrent calls for the same `(baseId, targetAgentId)` are deduplicated.
 */
export async function resolveAssistantForRuntime(
  input: ResolveRuntimeInput,
  deps: AssistantBackendDeps = defaultDeps
): Promise<ResolveRuntimeResult> {
  const assistantId = typeof input?.assistantId === 'string' ? input.assistantId.trim() : '';
  if (!assistantId) {
    throw new Error('assistantId must be a non-empty string.');
  }

  const targetAgentId = typeof input?.targetAgentId === 'string' ? input.targetAgentId.trim() : '';
  if (targetAgentId && !isSafeAgentId(targetAgentId)) {
    throw new Error(`Invalid targetAgentId: "${targetAgentId}".`);
  }

  const baseId = getBaseAssistantId({ id: assistantId });
  const dedupeKey = `${baseId}::${targetAgentId}`;

  // Only deduplicate when using default shared deps so isolated unit tests stay independent.
  if (deps === defaultDeps) {
    const existing = inFlightResolutions.get(dedupeKey);
    if (existing) return existing;
    const promise = resolveAssistantForRuntimeInternal(assistantId, targetAgentId, deps).finally(() => {
      inFlightResolutions.delete(dedupeKey);
    });
    inFlightResolutions.set(dedupeKey, promise);
    return promise;
  }

  return resolveAssistantForRuntimeInternal(assistantId, targetAgentId, deps);
}

/**
 * Re-binds the default `agent_id` for all enabled built-in assistants
 * (or a specified subset `assistantIds`) via `PUT /api/assistants/:id`.
 */
export async function applyDefaultCliToBuiltins(
  input: ApplyDefaultCliInput,
  deps: AssistantBackendDeps = defaultDeps
): Promise<ApplyDefaultCliResult> {
  const targetAgentId = typeof input?.targetAgentId === 'string' ? input.targetAgentId.trim() : '';
  if (!targetAgentId || !isSafeAgentId(targetAgentId)) {
    throw new Error(`Invalid targetAgentId: "${targetAgentId}".`);
  }

  if (input.assistantIds !== undefined) {
    if (!Array.isArray(input.assistantIds) || input.assistantIds.some((id) => typeof id !== 'string')) {
      throw new Error('assistantIds must be an array of strings.');
    }
  }

  const requestedIds = Array.isArray(input.assistantIds)
    ? new Set(input.assistantIds.map((id) => id.trim()).filter(Boolean))
    : null;

  const assistants = await deps.listAssistants();
  const targets = assistants.filter((a) => {
    if (!isBuiltinAssistant(a) || a.enabled === false) return false;
    if (requestedIds && !requestedIds.has(a.id)) return false;
    return true;
  });

  let updatedCount = 0;
  const failedIds: string[] = [];

  for (const assistant of targets) {
    try {
      await deps.updateAssistant({ id: assistant.id, agent_id: targetAgentId });
      updatedCount += 1;
    } catch {
      failedIds.push(assistant.id);
    }
  }

  return {
    updatedCount,
    failedIds,
    targetAgentId,
  };
}
