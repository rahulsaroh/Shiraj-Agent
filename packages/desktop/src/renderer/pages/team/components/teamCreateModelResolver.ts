/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { isModelObviouslyIncompatibleWithCli, resolveCliFallbackModel } from '@/common/team/teamModelCompatibility';
import { assistantRuntimeKey, type AssistantDetail } from '@/common/types/agent/assistantTypes';

/**
 * Resolve the `model` value a team agent should send to `POST /api/teams`.
 *
 * Backend `service.rs` consumes `input.model` verbatim with no default, so an
 * empty or backend-name-only value (e.g. "gemini") ends up persisted as
 * `use_model: null`. Downstream, GeminiSendBox / AionrsSendBox gate the
 * textarea on `current_model?.useModel` and render disabled. See mnemo #297.
 *
 * This resolver reads assistant-owned defaults first and then falls back to
 * backend-safe defaults when the selected assistant has no explicit model.
 *
 * For ACP backends (claude, codex, acp) the model is resolved from the
 * agent's handshake data or cached model info so the backend receives a
 * valid model ID (e.g. "claude-sonnet-4-5-20250514") instead of the bare
 * backend name.
 */
export async function resolveDefaultTeamAgentModel(params: {
  assistant_id?: string;
  assistant_backend?: string;
  preferredModel?: string;
}): Promise<string> {
  const { assistant_id, assistant_backend } = params;
  const explicitPreferredModel = params.preferredModel?.trim() || undefined;

  const assistantDetail = await resolveAssistantDetail(assistant_id);
  if (assistantDetail) {
    const detailBackend = assistantDetail.engine?.agent
      ? assistantRuntimeKey({ agent: assistantDetail.engine.agent })
      : undefined;
    const requestedBackend = assistant_backend?.trim().toLowerCase() || undefined;
    const normalizedDetailBackend = detailBackend?.trim().toLowerCase() || undefined;
    const effectiveBackend = requestedBackend ?? normalizedDetailBackend;
    const backendSwitched = Boolean(
      requestedBackend && normalizedDetailBackend && requestedBackend !== normalizedDetailBackend
    );

    const assistantModel = backendSwitched ? undefined : resolveAssistantModel(assistantDetail);
    const candidateModel = explicitPreferredModel ?? assistantModel;
    if (effectiveBackend === 'aionrs') {
      return resolveAionrsDefaultModel(candidateModel);
    }
    if (effectiveBackend === 'gemini') {
      if (candidateModel && !isModelObviouslyIncompatibleWithCli('gemini', candidateModel)) {
        return candidateModel;
      }
      return resolveGeminiDefaultModel();
    }
    if (effectiveBackend === 'antigravity') {
      const isFixed = Boolean(explicitPreferredModel || assistantDetail.defaults.model.mode === 'fixed');
      if (isFixed && candidateModel && !isModelObviouslyIncompatibleWithCli('antigravity', candidateModel)) {
        return resolveAntigravityDefaultModel(candidateModel);
      }
      return resolveAntigravityDefaultModel();
    }
    if (candidateModel) {
      if (effectiveBackend) {
        return resolveAcpDefaultModel(effectiveBackend, candidateModel);
      }
      return candidateModel;
    }

    return resolveBackendDefaultModel(effectiveBackend, explicitPreferredModel);
  }

  return resolveBackendDefaultModel(assistant_backend, explicitPreferredModel);
}

async function resolveAssistantDetail(assistant_id?: string): Promise<AssistantDetail | undefined> {
  if (!assistant_id) return undefined;

  try {
    const detail = (await ipcBridge.assistants.get.invoke({ id: assistant_id })) as AssistantDetail | null;
    return detail ?? undefined;
  } catch {
    return undefined;
  }
}

function resolveAssistantModel(detail: AssistantDetail): string | undefined {
  if (detail.defaults.model.mode === 'fixed' && detail.defaults.model.value) {
    return detail.defaults.model.value;
  }

  if (detail.defaults.model.mode === 'auto' && detail.preferences.last_model_id) {
    return detail.preferences.last_model_id;
  }

  return undefined;
}

function resolveBackendDefaultModel(assistant_backend?: string, preferredModel?: string): Promise<string> {
  if (assistant_backend === 'gemini') {
    return resolveGeminiDefaultModel();
  }

  if (assistant_backend === 'aionrs') {
    return resolveAionrsDefaultModel(preferredModel);
  }

  if (assistant_backend === 'antigravity') {
    return resolveAntigravityDefaultModel(preferredModel);
  }

  return resolveAcpDefaultModel(assistant_backend ?? 'acp', preferredModel);
}

async function resolveAcpDefaultModel(assistant_backend: string, preferredModel?: string): Promise<string> {
  let hasAuthoritativeCatalog = false;
  try {
    const agents = (await ipcBridge.acpConversation?.getManagedAgents?.invoke()) ?? [];
    const agent = agents.find((item) => item.backend === assistant_backend || item.id === assistant_backend);
    const modelData = (agent?.available_models ?? agent?.handshake?.available_models) as
      | { current_model_id?: string | null; available_models?: Array<{ id?: string }> }
      | undefined;
    if (modelData) {
      const availableIds =
        modelData.available_models?.map((m) => m.id?.trim()).filter((id): id is string => Boolean(id)) ?? [];
      if (availableIds.length > 0) {
        hasAuthoritativeCatalog = true;
        if (preferredModel) {
          const matched = availableIds.find((id) => id.toLowerCase() === preferredModel.toLowerCase());
          if (matched) return matched;
        }
      }
      const current = modelData.current_model_id?.trim();
      if (current && current !== 'open' && current !== 'default') {
        return current;
      }
      const firstValid = availableIds.find((id) => id !== 'default' && id !== 'auto');
      if (firstValid) {
        return firstValid;
      }
    }
  } catch (err) {
    console.warn('[teamCreateModelResolver] Failed to resolve ACP default model:', err);
  }
  if (
    preferredModel &&
    !hasAuthoritativeCatalog &&
    !isModelObviouslyIncompatibleWithCli(assistant_backend, preferredModel)
  ) {
    return preferredModel;
  }
  return resolveCliFallbackModel(assistant_backend);
}

async function resolveAntigravityDefaultModel(preferredModel?: string): Promise<string> {
  if (preferredModel) {
    try {
      const agents = (await ipcBridge.acpConversation?.getManagedAgents?.invoke()) ?? [];
      const agent = agents.find((item) => item.backend === 'antigravity' || item.id === 'antigravity');
      const modelData = (agent?.available_models ?? agent?.handshake?.available_models) as
        | { current_model_id?: string | null; available_models?: Array<{ id?: string }> }
        | undefined;
      const availableIds =
        modelData?.available_models?.map((m) => m.id?.trim()).filter((id): id is string => Boolean(id)) ?? [];
      if (availableIds.length > 0) {
        const matched = availableIds.find((id) => id.toLowerCase() === preferredModel.toLowerCase());
        if (matched) return matched;
      }
    } catch (err) {
      console.warn('[teamCreateModelResolver] Failed to resolve antigravity available models:', err);
    }
  }
  // An empty model means "no --model flag": team provisioning persists it
  // verbatim, the session layer filters empty ids to None, and agy runs on
  // its own default model — the exact path direct chat already uses. The
  // 'default' placeholder is not a real agy model id and fails every team
  // turn with UserLlmProviderModelNotFound while agy's discovery is empty.
  return '';
}

async function resolveGeminiDefaultModel(): Promise<string> {
  // The legacy 'gemini.defaultModel' config key has been removed after the
  // Gemini → ACP consolidation. Always fall back to the 'auto' alias.
  return 'auto';
}

async function resolveAionrsDefaultModel(preferredModel?: string): Promise<string> {
  try {
    const providers = (await ipcBridge.mode.listProviders.invoke()) ?? [];
    const enabledProviders = providers.filter(
      (p) => p.enabled !== false && Array.isArray(p.models) && p.models.length > 0
    );
    const getEnabledModels = (provider: (typeof enabledProviders)[number]) =>
      provider.models.filter((m) => provider.model_enabled?.[m] !== false);

    if (preferredModel) {
      const matched = enabledProviders.find((p) => getEnabledModels(p).includes(preferredModel));
      if (matched) {
        return preferredModel;
      }
    }

    for (const provider of enabledProviders) {
      const firstModel = getEnabledModels(provider)[0];
      if (firstModel) {
        return firstModel;
      }
    }
  } catch (err) {
    console.warn('[teamCreateModelResolver] Failed to resolve aionrs default provider:', err);
  }
  return 'default';
}
