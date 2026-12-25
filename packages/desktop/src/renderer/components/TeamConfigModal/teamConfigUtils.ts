/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { parseTeamAssignment } from '@/common/team/teamAdmin';
import type {
  TeamConfigCliGroup,
  TeamConfigCliOption,
  TeamConfigMemberChange,
  TeamConfigMemberDraft,
  TeamConfigMemberEntry,
  TeamConfigModeOption,
  TeamConfigModelOption,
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
      cli: member.backendKey,
      model: member.currentModel,
      mode: member.currentMode,
    };
  }
  return drafts;
}

/** Draft only unique roster and catalog matches. Chat text must never authorize a write. */
export function draftTeamProposal(members: TeamConfigMemberEntry[], proposal = '') {
  const drafts = buildInitialDrafts(members);
  const key = (s: string) => s.trim().toLowerCase();
  const assignments = new Map<string, { runtime: string; model: string } | null>();
  for (const line of proposal.split(/\r?\n/)) {
    const match = parseTeamAssignment(line);
    if (!match) continue;
    assignments.set(match.name, assignments.has(match.name) ? null : match);
  }
  const unresolved: string[] = [];
  for (const [name, assignment] of assignments) {
    const matches = members.filter((m) => key(m.name) === name);
    const member = matches[0];
    if (!assignment || matches.length !== 1 || member.isLeader || member.disabled) {
      unresolved.push(name);
      continue;
    }
    const { runtime, model } = assignment;
    const options = [
      { value: member.backendKey, label: member.backendLabel, models: member.models },
      ...(member.cliOptions ?? []).filter((o) => o.value !== member.backendKey && o.assistantId),
    ];
    const candidates = options.flatMap((cli) =>
      cli.models
        .filter((m) => {
          if (m.modelId !== model) return false;
          if (m.providerId) {
            const group = key(m.group ?? '');
            return group === runtime || (runtime === 'google gemini' && group === 'gemini');
          }
          return key(cli.value) === runtime || key(cli.label) === runtime;
        })
        .map((m) => ({ cli: cli.value, model: m.value }))
    );
    if (candidates.length !== 1) {
      unresolved.push(member.name);
      continue;
    }
    const target = candidates[0];
    drafts[member.id] = { ...target, mode: target.cli === member.backendKey ? member.currentMode : undefined };
  }
  return { drafts, unresolved };
}

/**
 * Resolves the effective CLI, model options, and permission modes for a teammate
 * row taking any staged CLI change into account.
 */
export function getEffectiveMemberConfig(
  member: TeamConfigMemberEntry,
  draft?: TeamConfigMemberDraft
): {
  backendKey: string;
  backendLabel: string;
  cliOption?: TeamConfigCliOption;
  models: TeamConfigModelOption[];
  modes: TeamConfigModeOption[];
  cliChanged: boolean;
} {
  const nextBackend = draft?.cli?.trim().toLowerCase();
  const cliChanged = Boolean(nextBackend && nextBackend !== member.backendKey);
  if (cliChanged) {
    const matchedCli = member.cliOptions?.find((opt) => opt.value === nextBackend);
    if (matchedCli) {
      return {
        backendKey: matchedCli.value,
        backendLabel: matchedCli.label,
        cliOption: matchedCli,
        models: matchedCli.models,
        modes: matchedCli.modes,
        cliChanged: true,
      };
    }
  }
  return {
    backendKey: member.backendKey,
    backendLabel: member.backendLabel,
    cliOption: member.cliOptions?.find((opt) => opt.value === member.backendKey),
    models: member.models,
    modes: member.modes,
    cliChanged: false,
  };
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

    const effective = getEffectiveMemberConfig(member, draft);
    const cliChanged = effective.cliChanged;
    const modelChanged = cliChanged
      ? Boolean(draft.model)
      : Boolean(draft.model && draft.model !== member.currentModel);
    const modeChanged = cliChanged ? Boolean(draft.mode) : Boolean(draft.mode && draft.mode !== member.currentMode);

    if (!cliChanged && !modelChanged && !modeChanged) continue;

    const matchedModel = draft.model ? effective.models.find((m) => m.value === draft.model) : undefined;
    changes.push({
      id: member.id,
      backendKey: effective.backendKey,
      cliChanged: cliChanged || undefined,
      nextCli: cliChanged ? effective.cliOption : undefined,
      previousBackendKey: cliChanged ? member.backendKey : undefined,
      modelChanged,
      modeChanged,
      model: modelChanged ? matchedModel : undefined,
      rawModelValue: modelChanged ? draft.model : undefined,
      modelOptionId: cliChanged ? 'model' : member.modelOptionId,
      mode: modeChanged ? draft.mode : undefined,
      modeOptionId: cliChanged ? 'mode' : member.modeOptionId,
    });
  }

  return changes;
}
