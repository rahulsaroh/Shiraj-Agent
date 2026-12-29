/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

const CLAUDE_MODEL_PATTERN = /^(?:claude[-_. ]|\b(?:haiku|sonnet|opus)\b)/i;
const CODEX_OPENAI_MODEL_PATTERN = /^(?:gpt[-_. ]|o[134](?:[-_. ]|$)|codex(?:[-_. ]|$))/i;
const GEMINI_MODEL_PATTERN = /^gemini[-_. ]/i;

function normalizeCli(cli?: string): string {
  return (cli ?? '').trim().toLowerCase();
}

/**
 * Returns true when a model identifier unmistakably belongs to a different
 * single-family CLI than `cli`, so stale defaults can be rejected even when
 * live `available_models` discovery has not completed yet.
 *
 * Multi-provider runtimes (`aionrs`, `opencode`, `settings`) and `antigravity`
 * (which serves both Gemini and Claude/GPT models) are intentionally permissive.
 */
export function isModelObviouslyIncompatibleWithCli(cli: string | undefined, model: string | undefined): boolean {
  const normCli = normalizeCli(cli);
  const trimmedModel = (model ?? '').trim();
  if (!normCli || !trimmedModel) return false;

  if (normCli === 'antigravity') {
    return trimmedModel.toLowerCase() === 'default';
  }

  if (trimmedModel.toLowerCase() === 'default' || trimmedModel.toLowerCase() === 'auto') {
    return false;
  }

  if (normCli === 'codex') {
    return CLAUDE_MODEL_PATTERN.test(trimmedModel) || GEMINI_MODEL_PATTERN.test(trimmedModel);
  }

  if (normCli === 'claude') {
    return CODEX_OPENAI_MODEL_PATTERN.test(trimmedModel) || GEMINI_MODEL_PATTERN.test(trimmedModel);
  }

  if (normCli === 'gemini') {
    return CLAUDE_MODEL_PATTERN.test(trimmedModel) || CODEX_OPENAI_MODEL_PATTERN.test(trimmedModel);
  }

  return false;
}

/**
 * Returns true when `model` is non-empty and compatible with `cli`.
 * When `availableModelIds` is populated, membership in that list is authoritative.
 */
export function isModelCompatibleWithCli(
  cli: string | undefined,
  model: string | undefined,
  availableModelIds?: readonly string[]
): boolean {
  const trimmedModel = (model ?? '').trim();
  if (!trimmedModel) return false;

  if (availableModelIds && availableModelIds.length > 0) {
    const lower = trimmedModel.toLowerCase();
    return availableModelIds.some((id) => id.trim().toLowerCase() === lower);
  }

  return !isModelObviouslyIncompatibleWithCli(cli, trimmedModel);
}

/**
 * Returns the backend-safe fallback model string when a CLI has no explicit
 * compatible model selected and no cached model list is available.
 */
export function resolveCliFallbackModel(cli: string | undefined): string {
  const normCli = normalizeCli(cli);
  if (normCli === 'antigravity') return '';
  if (normCli === 'gemini') return 'auto';
  return 'default';
}
