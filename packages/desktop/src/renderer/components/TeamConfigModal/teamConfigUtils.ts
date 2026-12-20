/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  TeamConfigCliGroup,
  TeamConfigMemberChange,
  TeamConfigMemberDraft,
  TeamConfigMemberEntry,
  TeamConfigScopedModeOption,
  TeamConfigScopedModelOption,
} from './types';

export const ALL_CLIS_SCOPE = '__all__';

const KNOWN_BACKEND_LABELS: Record<string, string> = {
  aionrs: 'AionRS',
  antigravity: 'Antigravity',
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  nanobot: 'NanoBot',
  opencode: 'OpenCode',
  'openclaw-gateway': 'OpenClaw',
  qwen: 'Qwen Code',
  settings: 'Settings',
};

/**
 * Formats a normalized backend key into a human-readable CLI/runtime label.
 */
export function formatBackendLabel(backendKey: string | undefined): string {
  const normalized = (backendKey ?? '').trim().toLowerCase();
  if (!normalized) return 'Default';
  if (KNOWN_BACKEND_LABELS[normalized]) {
    return KNOWN_BACKEND_LABELS[normalized];
  }
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

/**
 * Groups teammates by their CLI / runtime backend key in first-appearance order.
 */
export function buildCliGroups(members: TeamConfigMemberEntry[]): TeamConfigCliGroup[] {
  const groups = new Map<string, TeamConfigCliGroup>();
  for (const member of members) {
    const key = member.backendKey || 'default';
    const existing = groups.get(key);
    if (existing) {
      existing.memberIds.push(member.id);
      existing.count += 1;
      if (!member.disabled) {
        existing.editableCount += 1;
      }
    } else {
      groups.set(key, {
        backendKey: key,
        backendLabel: member.backendLabel || formatBackendLabel(key),
        memberIds: [member.id],
        editableCount: member.disabled ? 0 : 1,
        count: 1,
      });
    }
  }
  return Array.from(groups.values());
}

/**
 * Creates the initial draft map from current teammate values.
 */
export function buildInitialDrafts(members: TeamConfigMemberEntry[]): Record<string, TeamConfigMemberDraft> {
  const drafts: Record<string, TeamConfigMemberDraft> = {};
  for (const member of members) {
    drafts[member.id] = {
      model: member.currentModel,
      mode: member.currentMode,
    };
  }
  return drafts;
}

function filterScopeMembers(members: TeamConfigMemberEntry[], scope: string): TeamConfigMemberEntry[] {
  return members.filter((member) => !member.disabled && (scope === ALL_CLIS_SCOPE || member.backendKey === scope));
}

/**
 * Computes all selectable model options for the given CLI scope, annotated with
 * how many editable teammates in that scope support each model.
 */
export function getScopeModelOptions(members: TeamConfigMemberEntry[], scope: string): TeamConfigScopedModelOption[] {
  const scoped = filterScopeMembers(members, scope);
  const totalInScope = scoped.length;
  const byValue = new Map<string, TeamConfigScopedModelOption>();

  for (const member of scoped) {
    const seenForMember = new Set<string>();
    for (const model of member.models) {
      if (seenForMember.has(model.value)) continue;
      seenForMember.add(model.value);
      const existing = byValue.get(model.value);
      if (existing) {
        existing.matchingCount += 1;
      } else {
        byValue.set(model.value, {
          ...model,
          matchingCount: 1,
          totalInScope,
        });
      }
    }
  }

  return Array.from(byValue.values());
}

/**
 * Computes all selectable permission / session modes for the given CLI scope,
 * annotated with how many editable teammates in that scope support each mode.
 */
export function getScopeModeOptions(members: TeamConfigMemberEntry[], scope: string): TeamConfigScopedModeOption[] {
  const scoped = filterScopeMembers(members, scope);
  const totalInScope = scoped.length;
  const byValue = new Map<string, TeamConfigScopedModeOption>();

  for (const member of scoped) {
    const seenForMember = new Set<string>();
    for (const mode of member.modes) {
      if (seenForMember.has(mode.value)) continue;
      seenForMember.add(mode.value);
      const existing = byValue.get(mode.value);
      if (existing) {
        existing.matchingCount += 1;
      } else {
        byValue.set(mode.value, {
          ...mode,
          matchingCount: 1,
          totalInScope,
        });
      }
    }
  }

  return Array.from(byValue.values());
}

/**
 * Assigns a model to all editable teammates in `scope` whose runtime supports that model.
 */
export function applyModelToScope(
  members: TeamConfigMemberEntry[],
  drafts: Record<string, TeamConfigMemberDraft>,
  scope: string,
  modelValue: string
): { nextDrafts: Record<string, TeamConfigMemberDraft>; updatedCount: number } {
  if (!modelValue) {
    return { nextDrafts: drafts, updatedCount: 0 };
  }
  const nextDrafts: Record<string, TeamConfigMemberDraft> = { ...drafts };
  let updatedCount = 0;

  for (const member of filterScopeMembers(members, scope)) {
    const supported = member.models.some((m) => m.value === modelValue);
    if (!supported) continue;
    nextDrafts[member.id] = {
      ...nextDrafts[member.id],
      model: modelValue,
    };
    updatedCount += 1;
  }

  return { nextDrafts, updatedCount };
}

/**
 * Assigns a permission / session mode to all editable teammates in `scope` whose runtime supports it.
 */
export function applyModeToScope(
  members: TeamConfigMemberEntry[],
  drafts: Record<string, TeamConfigMemberDraft>,
  scope: string,
  modeValue: string
): { nextDrafts: Record<string, TeamConfigMemberDraft>; updatedCount: number } {
  if (!modeValue) {
    return { nextDrafts: drafts, updatedCount: 0 };
  }
  const nextDrafts: Record<string, TeamConfigMemberDraft> = { ...drafts };
  let updatedCount = 0;

  for (const member of filterScopeMembers(members, scope)) {
    const supported = member.modes.some((m) => m.value === modeValue);
    if (!supported) continue;
    nextDrafts[member.id] = {
      ...nextDrafts[member.id],
      mode: modeValue,
    };
    updatedCount += 1;
  }

  return { nextDrafts, updatedCount };
}

/**
 * Copies the drafted model and permission mode from one teammate to all other
 * editable teammates sharing the same CLI / runtime backend.
 */
export function applyMemberConfigToSameCli(
  members: TeamConfigMemberEntry[],
  drafts: Record<string, TeamConfigMemberDraft>,
  sourceMemberId: string
): { nextDrafts: Record<string, TeamConfigMemberDraft>; updatedCount: number } {
  const sourceMember = members.find((m) => m.id === sourceMemberId);
  if (!sourceMember) {
    return { nextDrafts: drafts, updatedCount: 0 };
  }
  const sourceDraft = drafts[sourceMemberId];
  if (!sourceDraft) {
    return { nextDrafts: drafts, updatedCount: 0 };
  }

  const nextDrafts: Record<string, TeamConfigMemberDraft> = { ...drafts };
  let updatedCount = 0;

  for (const member of members) {
    if (member.id === sourceMemberId || member.disabled || member.backendKey !== sourceMember.backendKey) {
      continue;
    }

    const prev = nextDrafts[member.id] ?? { model: member.currentModel, mode: member.currentMode };
    let changed = false;
    const updated: TeamConfigMemberDraft = { ...prev };

    if (sourceDraft.model && member.models.some((m) => m.value === sourceDraft.model)) {
      if (updated.model !== sourceDraft.model) {
        updated.model = sourceDraft.model;
        changed = true;
      }
    }

    if (sourceDraft.mode && member.modes.some((m) => m.value === sourceDraft.mode)) {
      if (updated.mode !== sourceDraft.mode) {
        updated.mode = sourceDraft.mode;
        changed = true;
      }
    }

    if (changed) {
      nextDrafts[member.id] = updated;
      updatedCount += 1;
    }
  }

  return { nextDrafts, updatedCount };
}

/**
 * Computes the list of teammates whose drafted model or permission mode differs
 * from their current value.
 */
export function computeTeamConfigChanges(
  members: TeamConfigMemberEntry[],
  drafts: Record<string, TeamConfigMemberDraft>
): TeamConfigMemberChange[] {
  const changes: TeamConfigMemberChange[] = [];

  for (const member of members) {
    if (member.disabled) continue;
    const draft = drafts[member.id];
    if (!draft) continue;

    const modelChanged = Boolean(draft.model && draft.model !== member.currentModel);
    const modeChanged = Boolean(draft.mode && draft.mode !== member.currentMode);

    if (!modelChanged && !modeChanged) continue;

    const matchedModel = draft.model ? member.models.find((m) => m.value === draft.model) : undefined;
    changes.push({
      id: member.id,
      backendKey: member.backendKey,
      modelChanged,
      modeChanged,
      model: modelChanged ? matchedModel : undefined,
      rawModelValue: modelChanged ? draft.model : undefined,
      modelOptionId: member.modelOptionId,
      mode: modeChanged ? draft.mode : undefined,
      modeOptionId: member.modeOptionId,
    });
  }

  return changes;
}
