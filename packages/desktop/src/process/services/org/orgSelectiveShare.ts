/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 9: IO-free selective-sharing comparison and merge contract between a
 * source member and a member hired from it. Callers supply already-loaded
 * snapshots (baseline recorded at hiring time, latest source state, current
 * hire state); this module never reads storage, never mutates its inputs and
 * never invents timestamps, so it is deterministic and testable in isolation.
 *
 * Comparison classifies each channel (rule, skills) as in-sync, a source
 * improvement, a local edit, or a conflict. A merge plan only ever contains
 * explicitly selected improvements and refuses to overwrite a detected local
 * edit unless the caller acknowledges it. Every applied change carries
 * mandatory rollback data: rule imports record the previous active version and
 * text (restorable through org rule history), while skills record the full
 * prior array, because skills are not versioned and that snapshot is the only
 * rollback source. The contract is per-hire and stateless, so other members
 * hired from the same source are never affected by planning a merge.
 */

/** One shareable rule revision (subset of the org rule-history contract). */
export type SelectiveShareRuleRevision = {
  version: number;
  ruleText: string;
};

/**
 * Hire provenance subset of `OrgAgentMember['hiredFrom']`. `ruleVersion` (when
 * present) is how callers resolve `baseline.rule` from the source rule history.
 */
export type SelectiveShareHireProvenance = {
  memberId: string;
  ruleVersion: number | null;
};

/** State captured when the hire was created. `skills: null` means "not recorded", so local skill edits are not detectable. */
export type SelectiveShareBaseline = {
  rule: SelectiveShareRuleRevision | null;
  skills: string[] | null;
};

/** Current rule and skills of a member (source or hire), as read now. */
export type SelectiveShareMemberState = {
  rule: SelectiveShareRuleRevision | null;
  skills: string[];
};

export type CompareSelectiveShareInput = {
  hiredFrom: SelectiveShareHireProvenance | null;
  baseline: SelectiveShareBaseline;
  source: SelectiveShareMemberState;
  hire: SelectiveShareMemberState;
};

export type SelectiveShareChannelFlags = {
  /** A recorded baseline exists for this channel, so local edits are detectable. */
  baselineAvailable: boolean;
  /** Source state differs from the recorded baseline. */
  sourceChangedSinceBaseline: boolean;
  /** Hire state differs from the recorded baseline (edits made after hiring). */
  locallyEdited: boolean;
  /** Hire state already equals the source state. */
  inSyncWithSource: boolean;
  /** A selected import would overwrite a detected local edit. */
  conflict: boolean;
};

export type SelectiveShareRuleComparison = {
  channel: 'rule';
  baseline: SelectiveShareRuleRevision | null;
  source: SelectiveShareRuleRevision | null;
  hire: SelectiveShareRuleRevision | null;
  /** The source rule differs from the hire's rule and can be offered for import. */
  importCandidate: boolean;
  flags: SelectiveShareChannelFlags;
};

export type SelectiveShareSkillsComparison = {
  channel: 'skills';
  /** Normalized baseline skills, or null when none were recorded. */
  baseline: string[] | null;
  /** Normalized source skills. */
  source: string[];
  /** Normalized hire skills. */
  hire: string[];
  /** Source skills the hire does not have (without a baseline this is all that is known). */
  sourceAdditions: string[];
  /** Baseline skills the source dropped since (informational; never applied). */
  sourceRemovals: string[];
  /** Baseline skills the hire dropped locally; re-adding them needs acknowledgement. */
  localRemovals: string[];
  flags: SelectiveShareChannelFlags;
};

export type SelectiveShareComparison = {
  sourceMemberId: string | null;
  rule: SelectiveShareRuleComparison;
  skills: SelectiveShareSkillsComparison;
};

export type SelectiveShareMergeDecision = 'import_source' | 'keep_hire';

export type SelectiveShareSkipReason =
  | 'not_selected'
  | 'no_source_value'
  | 'no_source_improvement'
  | 'already_in_sync'
  | 'conflict_requires_acknowledgement'
  | 'overwrites_local_removal';

export type SelectiveShareSelection = {
  rule?: { decision: SelectiveShareMergeDecision };
  /** Skill names to import; only names present on the source are considered. */
  skills?: string[];
  /** Explicit consent to overwrite detected local edits; without it conflicting imports are skipped. */
  acknowledgeLocalEdits?: boolean;
};

export type SelectiveShareRuleMergeResult = {
  decision: SelectiveShareMergeDecision;
  applied: boolean;
  skipReason: SelectiveShareSkipReason | null;
  /** Exact source revision selected for import; null when nothing was imported. */
  importedRevision: SelectiveShareRuleRevision | null;
  /** Rule the hire has after applying the plan (a copy; unchanged when nothing applied). */
  resultingRule: SelectiveShareRuleRevision | null;
};

export type SelectiveShareSkillSkip = {
  name: string;
  reason: SelectiveShareSkipReason;
};

export type SelectiveShareSkillsMergeResult = {
  /** Normalized skill names the caller asked to import. */
  requested: string[];
  /** Imported skills, in requested order, using the source spelling. */
  applied: string[];
  skipped: SelectiveShareSkillSkip[];
  /** Hire skills after applying the plan (normalized copy). */
  resultingSkills: string[];
};

export type SelectiveShareMergePlan = {
  rule: SelectiveShareRuleMergeResult;
  skills: SelectiveShareSkillsMergeResult;
  /**
   * Rollback data, present per channel whenever that channel applied something.
   * Skills are not versioned, so the prior array snapshot is the only rollback
   * source and is therefore always recorded when skills were imported.
   */
  rollback: {
    rule: { previousActiveVersion: number | null; previousRuleText: string | null } | null;
    skills: { previousSkills: string[] } | null;
  };
  /**
   * Import provenance to persist on the hire (`importedFrom`), kept separate
   * from rule promotion provenance. Null when nothing was applied; callers must
   * reject persisting a merge when `sourceMemberId` is null.
   */
  provenance: {
    sourceMemberId: string | null;
    /** Exact source rule version imported; null when only skills were imported. */
    sourceRuleVersion: number | null;
    importedSkills: string[];
  } | null;
};

/** Human-readable review notes that accompany a comparison result. */
export type SelectiveShareReview = {
  /** True when an import would need explicit acknowledgement or extra care. */
  needsReview: boolean;
  notes: string[];
};

/**
 * Explains a comparison for operators/agents: which imports need
 * acknowledgement and which local edits cannot be verified. Legacy hires
 * without a recorded baseline always surface review notes instead of being
 * silently treated as clean copies.
 */
export function describeSelectiveShareReview(comparison: SelectiveShareComparison): SelectiveShareReview {
  const { rule, skills } = comparison;
  const notes: string[] = [];
  const unverifiedRuleImport = !rule.flags.baselineAvailable && rule.importCandidate && rule.hire !== null;
  if (unverifiedRuleImport) {
    notes.push(
      'No rule baseline was recorded at hiring time: the hire owns an unverified rule, so importing the source rule requires acknowledge_local_edits.'
    );
  }
  const editedRuleConflict = rule.flags.conflict && rule.flags.baselineAvailable;
  if (editedRuleConflict) {
    notes.push(
      'The hire edited its rule after hiring while the source moved on as well; importing the source rule requires acknowledge_local_edits.'
    );
  }
  if (!skills.flags.baselineAvailable) {
    notes.push(
      'No skill baseline was recorded at hiring time, so locally removed skills cannot be detected for this member.'
    );
  }
  if (skills.flags.conflict) {
    notes.push(
      `The hire removed baseline skills the source still has (${skills.localRemovals.join(', ')}); re-importing them requires acknowledge_local_edits.`
    );
  }
  if (notes.length === 0) {
    notes.push(
      rule.flags.inSyncWithSource && skills.flags.inSyncWithSource
        ? 'The hire already matches the source rule and skills.'
        : 'No blocking conflicts detected.'
    );
  }
  const needsReview = unverifiedRuleImport || editedRuleConflict || skills.flags.conflict;
  return { needsReview, notes };
}

const normalizeSkill = (value: string): string => value.trim().toLowerCase();

/** Trim, drop empties, and dedupe case-insensitively preserving first-seen spelling (mirrors member skill merge). */
function normalizeSkills(skills: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of skills) {
    const value = String(raw).trim();
    const key = value.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    normalized.push(value);
  }
  return normalized;
}

function skillKeySet(skills: readonly string[]): Set<string> {
  const keys = new Set<string>();
  for (const skill of skills) {
    const key = normalizeSkill(skill);
    if (key) keys.add(key);
  }
  return keys;
}

/** Values whose case-insensitive skill key is absent from `excluded`, preserving spelling and order. */
function skillDifference(values: readonly string[], excluded: readonly string[]): string[] {
  const excludedKeys = skillKeySet(excluded);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const value = String(raw).trim();
    const key = value.toLowerCase();
    if (!key || excludedKeys.has(key) || seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function sameSkillSets(a: readonly string[], b: readonly string[]): boolean {
  const keysA = skillKeySet(a);
  const keysB = skillKeySet(b);
  if (keysA.size !== keysB.size) return false;
  for (const key of keysA) {
    if (!keysB.has(key)) return false;
  }
  return true;
}

function sameRuleText(a: SelectiveShareRuleRevision | null, b: SelectiveShareRuleRevision | null): boolean {
  return (a?.ruleText ?? null) === (b?.ruleText ?? null);
}

function copyRule(rule: SelectiveShareRuleRevision | null): SelectiveShareRuleRevision | null {
  return rule === null ? null : { version: rule.version, ruleText: rule.ruleText };
}

/**
 * Classifies the gap between the recorded baseline, the latest source state and
 * the current hire state. A rule import is only offered when the source rule
 * exists, differs from the hire's, and (when a baseline is recorded) the source
 * actually moved past the baseline; it counts as a conflict when the hire has a
 * rule that cannot be proven to be an untouched baseline copy.
 */
export function compareSelectiveShare(input: CompareSelectiveShareInput): SelectiveShareComparison {
  const baselineRule = input.baseline.rule;
  const baselineSkills = input.baseline.skills === null ? null : normalizeSkills(input.baseline.skills);
  const sourceSkills = normalizeSkills(input.source.skills);
  const hireSkills = normalizeSkills(input.hire.skills);

  const ruleBaselineAvailable = baselineRule !== null;
  const ruleSourceChanged = ruleBaselineAvailable && !sameRuleText(baselineRule, input.source.rule);
  const ruleLocallyEdited = ruleBaselineAvailable && !sameRuleText(baselineRule, input.hire.rule);
  const ruleInSync = sameRuleText(input.source.rule, input.hire.rule);
  const ruleImportCandidate =
    input.source.rule !== null && !ruleInSync && (ruleBaselineAvailable ? ruleSourceChanged : true);
  const ruleConflict =
    ruleImportCandidate && input.hire.rule !== null && (ruleBaselineAvailable ? ruleLocallyEdited : true);

  const skillsBaselineAvailable = baselineSkills !== null;
  const skillsSourceChanged = skillsBaselineAvailable && !sameSkillSets(baselineSkills, sourceSkills);
  const skillsLocallyEdited = skillsBaselineAvailable && !sameSkillSets(baselineSkills, hireSkills);
  const skillsInSync = sameSkillSets(sourceSkills, hireSkills);
  const sourceAdditions = skillDifference(sourceSkills, hireSkills);
  const sourceRemovals = baselineSkills === null ? [] : skillDifference(baselineSkills, sourceSkills);
  const localRemovals = baselineSkills === null ? [] : skillDifference(baselineSkills, hireSkills);
  const localRemovalKeys = skillKeySet(localRemovals);
  const skillsConflict = sourceAdditions.some((skill) => localRemovalKeys.has(normalizeSkill(skill)));

  return {
    sourceMemberId: input.hiredFrom?.memberId ?? null,
    rule: {
      channel: 'rule',
      baseline: copyRule(baselineRule),
      source: copyRule(input.source.rule),
      hire: copyRule(input.hire.rule),
      importCandidate: ruleImportCandidate,
      flags: {
        baselineAvailable: ruleBaselineAvailable,
        sourceChangedSinceBaseline: ruleSourceChanged,
        locallyEdited: ruleLocallyEdited,
        inSyncWithSource: ruleInSync,
        conflict: ruleConflict,
      },
    },
    skills: {
      channel: 'skills',
      baseline: baselineSkills === null ? null : [...baselineSkills],
      source: [...sourceSkills],
      hire: [...hireSkills],
      sourceAdditions,
      sourceRemovals,
      localRemovals,
      flags: {
        baselineAvailable: skillsBaselineAvailable,
        sourceChangedSinceBaseline: skillsSourceChanged,
        locallyEdited: skillsLocallyEdited,
        inSyncWithSource: skillsInSync,
        conflict: skillsConflict,
      },
    },
  };
}

/**
 * Builds a pure merge plan from a comparison plus an explicit selection.
 * `keep_hire` (the default) and unselected skills are never touched; conflicting
 * or locally-removed values are skipped unless `acknowledgeLocalEdits` is true.
 * Inputs are not mutated and every returned array and snapshot is a fresh copy.
 */
export function planSelectiveShareMerge(input: {
  comparison: SelectiveShareComparison;
  selection: SelectiveShareSelection;
}): SelectiveShareMergePlan {
  const { comparison, selection } = input;
  const acknowledgeLocalEdits = selection.acknowledgeLocalEdits === true;

  const decision: SelectiveShareMergeDecision =
    selection.rule?.decision === 'import_source' ? 'import_source' : 'keep_hire';
  let importedRevision: SelectiveShareRuleRevision | null = null;
  let ruleSkipReason: SelectiveShareSkipReason | null = 'not_selected';
  if (decision === 'import_source') {
    if (comparison.rule.source === null) ruleSkipReason = 'no_source_value';
    else if (comparison.rule.flags.inSyncWithSource) ruleSkipReason = 'already_in_sync';
    else if (!comparison.rule.importCandidate) ruleSkipReason = 'no_source_improvement';
    else if (comparison.rule.flags.conflict && !acknowledgeLocalEdits)
      ruleSkipReason = 'conflict_requires_acknowledgement';
    else {
      importedRevision = copyRule(comparison.rule.source);
      ruleSkipReason = null;
    }
  }
  const ruleApplied = importedRevision !== null;

  const requested = normalizeSkills(selection.skills ?? []);
  const hireSkills = [...comparison.skills.hire];
  const hireKeys = skillKeySet(hireSkills);
  const sourceByKey = new Map<string, string>();
  for (const skill of comparison.skills.source) {
    const key = normalizeSkill(skill);
    if (!sourceByKey.has(key)) sourceByKey.set(key, skill);
  }
  const localRemovalKeys = skillKeySet(comparison.skills.localRemovals);
  const appliedSkills: string[] = [];
  const skippedSkills: SelectiveShareSkillSkip[] = [];
  for (const name of requested) {
    const key = normalizeSkill(name);
    const canonical = sourceByKey.get(key);
    if (canonical === undefined) {
      skippedSkills.push({ name, reason: 'no_source_value' });
    } else if (hireKeys.has(key)) {
      skippedSkills.push({ name, reason: 'already_in_sync' });
    } else if (localRemovalKeys.has(key) && !acknowledgeLocalEdits) {
      skippedSkills.push({ name, reason: 'overwrites_local_removal' });
    } else {
      appliedSkills.push(canonical);
      hireKeys.add(key);
    }
  }
  const resultingSkills = [...hireSkills, ...appliedSkills];

  const nothingApplied = !ruleApplied && appliedSkills.length === 0;
  return {
    rule: {
      decision,
      applied: ruleApplied,
      skipReason: ruleSkipReason,
      importedRevision,
      resultingRule: ruleApplied ? copyRule(importedRevision) : copyRule(comparison.rule.hire),
    },
    skills: {
      requested,
      applied: appliedSkills,
      skipped: skippedSkills,
      resultingSkills,
    },
    rollback: {
      rule: ruleApplied
        ? {
            previousActiveVersion: comparison.rule.hire?.version ?? null,
            previousRuleText: comparison.rule.hire?.ruleText ?? null,
          }
        : null,
      skills: appliedSkills.length > 0 ? { previousSkills: [...comparison.skills.hire] } : null,
    },
    provenance: nothingApplied
      ? null
      : {
          sourceMemberId: comparison.sourceMemberId,
          sourceRuleVersion: ruleApplied ? (comparison.rule.source?.version ?? null) : null,
          importedSkills: [...appliedSkills],
        },
  };
}
