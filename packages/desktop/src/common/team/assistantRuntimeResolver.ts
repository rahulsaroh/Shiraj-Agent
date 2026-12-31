/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Assistant, AssistantDetail, AssistantSource } from '../types/agent/assistantTypes';

/** Prefix for deterministic runtime-bound variant assistant IDs (`rtv--<baseId>--<agentId>`). */
export const RUNTIME_VARIANT_ID_PREFIX = 'rtv--';

const RUNTIME_VARIANT_SEP = '--';
const SAFE_CLI_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

/** Canonical set of known AionUi execution engines & ACP coding CLIs. */
export const KNOWN_EXECUTION_ENGINES: ReadonlySet<string> = new Set([
  'settings',
  'aionrs',
  'claude',
  'codex',
  'gemini',
  'antigravity',
  'opencode',
  'qwen',
  'goose',
  'auggie',
  'kimi',
  'iflow',
  'codebuddy',
  'cursor',
  'copilot',
  'droid',
  'mistral',
  'vibe',
  'amp',
  'kiro',
  'hermes',
  'deepagents',
  'acp',
  'remote',
  'openclaw',
  'openclaw-gateway',
  'nanobot',
]);

export type AssistantLike = Pick<Assistant, 'id' | 'source'> & {
  agent_id?: string;
  agent?: {
    type?: string;
    source?: string;
    acp_backend?: string;
  };
  enabled?: boolean;
  team_selectable?: boolean;
};

export type ManagedAgentLike = {
  id: string;
  backend?: string;
  agent_type?: string;
  enabled?: boolean;
  last_check_status?: string;
};

export type MergedAssistantPersona = {
  systemPrompt: string;
  skillIds: string[];
  customSkillNames: string[];
  disabledBuiltinSkills: string[];
};

export type ResolveRuntimeInput = {
  assistantId: string;
  targetAgentId?: string;
};

export type ResolveRuntimeResult = {
  assistantId: string;
  agentId: string;
  sourceAssistantId: string;
  reused: boolean;
};

export type ApplyDefaultCliInput = {
  targetAgentId: string;
  assistantIds?: string[];
};

export type ApplyDefaultCliResult = {
  updatedCount: number;
  failedIds: string[];
  targetAgentId: string;
};

function sanitizeIdSegment(value: string): string {
  const lowered = value.trim().toLowerCase();
  if (!lowered || !/[a-z0-9]/.test(lowered)) {
    throw new Error(`Invalid runtime variant ID segment: "${value}".`);
  }
  // Preserve '.' vs '-' distinction so IDs like 'org.writer' and 'org-writer' never collide.
  const encoded = lowered
    .replace(/[^a-z0-9._-]+/g, (ch) => `_${ch.charCodeAt(0).toString(16)}_`)
    .replace(/\.{2,}/g, '.');
  return encoded;
}

/**
 * Returns a deterministic assistant ID for a runtime-bound variant pairing
 * `sourceAssistantId` with `targetAgentId`.
 */
export function buildRuntimeVariantId(sourceAssistantId: string, targetAgentId: string): string {
  const baseId = getBaseAssistantIdFromString(sourceAssistantId);
  const safeBase = sanitizeIdSegment(baseId);
  const safeAgent = sanitizeIdSegment(targetAgentId);
  return `${RUNTIME_VARIANT_ID_PREFIX}${safeBase}${RUNTIME_VARIANT_SEP}${safeAgent}`;
}

/** Returns true when `assistant` is one of the built-in official assistants. */
export function isBuiltinAssistant(assistant?: Pick<AssistantLike, 'source'> | null): boolean {
  return assistant?.source === ('builtin' satisfies AssistantSource);
}

/** Returns true when `assistant` represents a bare CLI runtime (`bare:<agent_id>`). */
export function isBareAssistant(assistant?: Pick<AssistantLike, 'id'> | null): boolean {
  return Boolean(assistant?.id && assistant.id.startsWith('bare:'));
}

/** Returns true when `assistant` is a runtime-bound variant created for a specific CLI. */
export function isRuntimeVariantAssistant(assistant?: Pick<AssistantLike, 'id'> | null): boolean {
  return Boolean(assistant?.id && assistant.id.startsWith(RUNTIME_VARIANT_ID_PREFIX));
}

function getBaseAssistantIdFromString(id: string): string {
  if (!id.startsWith(RUNTIME_VARIANT_ID_PREFIX)) return id;
  const remainder = id.slice(RUNTIME_VARIANT_ID_PREFIX.length);
  const sepIndex = remainder.lastIndexOf(RUNTIME_VARIANT_SEP);
  if (sepIndex <= 0) return remainder;
  return remainder.slice(0, sepIndex);
}

/** Extracts the original source assistant ID from a runtime-bound variant (or returns `assistant.id`). */
export function getBaseAssistantId(assistant: Pick<AssistantLike, 'id'>): string {
  return getBaseAssistantIdFromString(assistant.id);
}

/**
 * Validates whether a managed agent / CLI descriptor is a supported runtime target
 * for hosting built-in assistants (supports all coding CLIs: `acp`, `aionrs`,
 * `antigravity`, `gemini`, `codex`, `claude`, `opencode`, `qwen`, etc.).
 */
export function isSupportedAssistantCli(agent?: ManagedAgentLike | null): boolean {
  if (!agent || typeof agent.id !== 'string' || !agent.id.trim()) return false;
  if (agent.enabled === false) return false;
  const candidate = (agent.backend || agent.agent_type || agent.id).trim();
  return SAFE_CLI_ID_RE.test(candidate);
}

/**
 * Returns true when `value` is an exact, non-padded identifier for a known
 * execution engine (rejects unknown strings like `'bogus'` and surrounding whitespace).
 */
export function isValidExecutionEngineId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && KNOWN_EXECUTION_ENGINES.has(value.toLowerCase());
}

/** Returns true when `value` is a safe agent/CLI identifier (used for managed agent UUIDs/slugs). */
export function isSafeAgentId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_CLI_ID_RE.test(value);
}

/**
 * Merges a base assistant's persona (rules, enabled skills, custom skills,
 * disabled built-in skills) with member-level overrides so switching CLIs
 * never drops specialist capabilities.
 */
export function mergeAssistantPersona(params: {
  baseAssistantDetail?: Pick<AssistantDetail, 'rules' | 'capabilities'> | null;
  baseSkills?: readonly string[];
  baseSystemPrompt?: string;
  memberSkills?: readonly string[];
  memberSystemPrompt?: string;
}): MergedAssistantPersona {
  const rulesContent = params.baseAssistantDetail?.rules?.content?.trim() || params.baseSystemPrompt?.trim() || '';
  const memberPrompt = params.memberSystemPrompt?.trim() || '';
  const systemPrompt =
    rulesContent && memberPrompt && memberPrompt !== rulesContent
      ? `${rulesContent}\n\n${memberPrompt}`
      : rulesContent || memberPrompt;

  const defaultSkills = params.baseAssistantDetail?.capabilities?.default_skill_ids ?? params.baseSkills ?? [];
  const customSkills = params.baseAssistantDetail?.capabilities?.custom_skill_names ?? [];
  const disabledBuiltinSkills = params.baseAssistantDetail?.capabilities?.default_disabled_builtin_skill_ids ?? [];
  const memberSkills = params.memberSkills ?? [];

  return {
    systemPrompt,
    skillIds: Array.from(new Set([...defaultSkills, ...memberSkills].map((s) => s.trim()).filter(Boolean))),
    customSkillNames: Array.from(new Set(customSkills.map((s) => s.trim()).filter(Boolean))),
    disabledBuiltinSkills: Array.from(new Set(disabledBuiltinSkills.map((s) => s.trim()).filter(Boolean))),
  };
}
