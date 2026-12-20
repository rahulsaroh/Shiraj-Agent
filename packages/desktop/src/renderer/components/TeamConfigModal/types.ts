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
  model?: string;
  mode?: string;
};

export type TeamConfigMemberChange = {
  id: string;
  backendKey: string;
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
