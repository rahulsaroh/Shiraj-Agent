/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type TeamConfigModelOption = {
  /** Unique option value (e.g. model ID, or `providerId::modelId` for provider-backed models) */
  value: string;
  /** Raw model ID (e.g. `claude-sonnet-4-5`, `gpt-4o`) */
  modelId: string;
  /** Optional provider ID for provider-backed models (aionrs / settings) */
  providerId?: string;
  /** Human-readable display label */
  label: string;
  /** Optional group header (e.g. provider name) */
  group?: string;
};

export type TeamConfigModeOption = {
  value: string;
  label: string;
  description?: string;
};

export type TeamConfigCliOption = {
  /** Normalized CLI / backend key (e.g. 'claude', 'codex', 'aionrs', 'antigravity', 'cursor') */
  value: string;
  /** Human-readable CLI / runtime label (e.g. 'Claude Code', 'Codex', 'AionRS') */
  label: string;
  /** Optional assistant ID backing this CLI runtime (used by TeamPage addAgent / leader switch) */
  assistantId?: string;
  /** Optional managed agent ID backing this CLI runtime (used when binding specialist variants) */
  agentId?: string;
  /** True when backed by a generated CLI assistant rather than a custom specialist persona */
  isGeneratedCli?: boolean;
  /** Available models for this CLI runtime */
  models: TeamConfigModelOption[];
  /** Available permission / session modes for this CLI runtime */
  modes: TeamConfigModeOption[];
};

export type TeamConfigMemberEntry = {
  /** Unique identifier (slot_id in Workplace TeamPage, member.id in Organization view) */
  id: string;
  /** Display name */
  name: string;
  /** Role badge label (e.g. Leader, HR, Specialist, or custom title) */
  roleLabel?: string;
  /** Whether this teammate is the team leader */
  isLeader: boolean;
  /** Normalized CLI / runtime backend key used for grouping (e.g. 'claude', 'codex', 'aionrs', 'gemini') */
  backendKey: string;
  /** Human-readable CLI / runtime label (e.g. 'Claude Code', 'Codex', 'AionRS') */
  backendLabel: string;
  /** Available CLI / runtime choices for switching this teammate's CLI */
  cliOptions?: TeamConfigCliOption[];
  /** Available models for this teammate */
  models: TeamConfigModelOption[];
  /** Currently active model value (matches TeamConfigModelOption.value) */
  currentModel?: string;
  /** Config option ID for model (ACP config option id, default 'model') */
  modelOptionId?: string;
  /** Available permission / session modes for this teammate */
  modes: TeamConfigModeOption[];
  /** Currently active permission / session mode value */
  currentMode?: string;
  /** Config option ID for mode (ACP config option id, default 'mode') */
  modeOptionId?: string;
  /** Whether this teammate is currently busy/starting and cannot be updated right now */
  disabled?: boolean;
  /** Optional tooltip explaining why this teammate is disabled */
  disabledReason?: string;
};

export type TeamConfigMemberDraft = {
  cli?: string;
  model?: string;
  mode?: string;
};

export type TeamConfigMemberChange = {
  id: string;
  backendKey: string;
  cliChanged?: boolean;
  nextCli?: TeamConfigCliOption;
  previousBackendKey?: string;
  modelChanged: boolean;
  modeChanged: boolean;
  model?: TeamConfigModelOption;
  rawModelValue?: string;
  modelOptionId?: string;
  mode?: string;
  modeOptionId?: string;
};

export type TeamConfigApplyResult = {
  /** Map of memberId -> error message for any member that failed to apply */
  errors?: Record<string, string>;
};

export type TeamConfigCliGroup = {
  backendKey: string;
  backendLabel: string;
  memberIds: string[];
  editableCount: number;
  count: number;
};

export type TeamConfigScopedModelOption = TeamConfigModelOption & {
  matchingCount: number;
  totalInScope: number;
};

export type TeamConfigScopedModeOption = TeamConfigModeOption & {
  matchingCount: number;
  totalInScope: number;
};
