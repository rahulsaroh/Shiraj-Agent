/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { AcpConfigOptionDto } from '@/common/types/platform/acpTypes';
import {
  classifyConfigSetError,
  findConfigOption,
  publishAcpConfigOptions,
  registerConfigSyncInFlight,
} from '@/renderer/hooks/agent/useAcpConfigOptions';
import { ensureConversationRuntime } from '@/renderer/pages/conversation/utils/ensureConversationRuntime';

const INITIAL_MODEL_KEY_PREFIX = 'acp_initial_model_';
const MAX_RECONCILE_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 250;

const inflightByConversation = new Map<string, Promise<boolean>>();

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const getInitialModelStorageKey = (conversationId: string): string =>
  `${INITIAL_MODEL_KEY_PREFIX}${conversationId}`;

/**
 * Record an explicit model selected for a newly created ACP/Antigravity
 * conversation so the live runtime switches to it before the first turn.
 */
export function markPendingInitialAcpModel(conversationId: string, modelId?: string | null): void {
  const normalized = modelId?.trim();
  if (!conversationId || !normalized || normalized === 'default') return;
  try {
    sessionStorage.setItem(getInitialModelStorageKey(conversationId), normalized);
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function readPendingInitialAcpModel(conversationId: string): string | null {
  if (!conversationId) return null;
  try {
    const value = sessionStorage.getItem(getInitialModelStorageKey(conversationId))?.trim();
    return value && value !== 'default' ? value : null;
  } catch {
    return null;
  }
}

export function clearPendingInitialAcpModel(conversationId: string): void {
  if (!conversationId) return;
  try {
    sessionStorage.removeItem(getInitialModelStorageKey(conversationId));
  } catch {
    // Ignore storage errors.
  }
}

function isModelSelectable(option: AcpConfigOptionDto | null, targetModelId: string): boolean {
  if (!option || !option.options?.length) return true;
  return option.options.some((choice) => choice.value === targetModelId);
}

/**
 * Ensure a newly created ACP/Antigravity conversation's live runtime has
 * switched to the model the user selected before the first prompt is sent.
 *
 * Antigravity (`agy acp`) does not accept a `--model` CLI flag, so brand-new
 * sessions boot on Antigravity's default model (e.g. `gemini-4-neon-high`)
 * until `session/set_config_option` / `session/set_model` is dispatched.
 * Reconciling here before `sendMessage` prevents the first turn from silently
 * running on the default model and overwriting the user's chosen model.
 */
export function reconcileInitialAcpModel(params: {
  conversationId: string;
  backend?: string;
  desiredModelId?: string | null;
}): Promise<boolean> {
  const { conversationId, backend, desiredModelId } = params;
  const existing = inflightByConversation.get(conversationId);
  if (existing) return existing;

  const pendingStored = readPendingInitialAcpModel(conversationId);
  const targetModelId = desiredModelId?.trim() || pendingStored || '';
  clearPendingInitialAcpModel(conversationId);

  if (!conversationId || !targetModelId || targetModelId === 'default') {
    return Promise.resolve(false);
  }

  const setConfigOptionInvoke = ipcBridge.acpConversation?.setConfigOption?.invoke;
  if (typeof setConfigOptionInvoke !== 'function') {
    return Promise.resolve(false);
  }

  const run = (async (): Promise<boolean> => {
    let configOptions: AcpConfigOptionDto[] | undefined;
    try {
      if (typeof ipcBridge.conversation?.ensureRuntime?.invoke === 'function') {
        const ensured = await ensureConversationRuntime(conversationId);
        configOptions = ensured?.config_options;
      }
    } catch (error) {
      console.warn('[reconcileInitialAcpModel] Failed to ensure runtime before model sync:', {
        conversationId,
        backend,
        targetModelId,
        error,
      });
    }

    const modelOption = findConfigOption(configOptions, 'model', ['model']);
    if (!isModelSelectable(modelOption, targetModelId)) {
      return false;
    }

    // For Antigravity (`agy acp`), `ensureRuntime` can return pre-bind config
    // options before `session/new` finishes, so always dispatch `setConfigOption`
    // to force the live `agy` session off its vendor default. Other ACP backends
    // only need an explicit switch when the observed current value differs.
    const mustForceDispatch = backend === 'antigravity';
    if (!mustForceDispatch && modelOption?.current_value === targetModelId) {
      return false;
    }

    const optionId = modelOption?.id ?? 'model';

    for (let attempt = 1; attempt <= MAX_RECONCILE_ATTEMPTS; attempt++) {
      try {
        const response = await setConfigOptionInvoke({
          conversation_id: conversationId,
          option_id: optionId,
          value: targetModelId,
        });
        if (response?.config_options?.length) {
          await publishAcpConfigOptions(conversationId, response.config_options, backend);
        }
        return true;
      } catch (error) {
        const kind = classifyConfigSetError(error);
        if (attempt < MAX_RECONCILE_ATTEMPTS && kind === 'config_update_in_progress') {
          await delay(RETRY_BASE_DELAY_MS * attempt);
          continue;
        }
        console.warn('[reconcileInitialAcpModel] Failed to apply initial model before send:', {
          conversationId,
          backend,
          targetModelId,
          attempt,
          error,
        });
        return false;
      }
    }

    return false;
  })();

  inflightByConversation.set(conversationId, run);
  registerConfigSyncInFlight(conversationId, run);
  return run.finally(() => {
    if (inflightByConversation.get(conversationId) === run) {
      inflightByConversation.delete(conversationId);
    }
  });
}

export function resetInitialAcpModelStateForTests(): void {
  inflightByConversation.clear();
}
