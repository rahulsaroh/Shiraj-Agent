/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Payload contracts for the selective-sharing workflow, mirroring the
 * `rule_history` compare/import/rollback_import results produced by the
 * organization state executor.
 */

export type SelectiveShareSkipReason =
  | 'not_selected'
  | 'no_source_value'
  | 'no_source_improvement'
  | 'already_in_sync'
  | 'conflict_requires_acknowledgement'
  | 'overwrites_local_removal';

export type SelectiveShareRuleRevision = {
  version: number;
  ruleText: string;
};

export type SelectiveShareChannelFlags = {
  baselineAvailable: boolean;
  sourceChangedSinceBaseline: boolean;
  locallyEdited: boolean;
  inSyncWithSource: boolean;
  conflict: boolean;
};

export type SelectiveShareRuleComparison = {
  channel: 'rule';
  baseline: SelectiveShareRuleRevision | null;
  source: SelectiveShareRuleRevision | null;
  hire: SelectiveShareRuleRevision | null;
  importCandidate: boolean;
  flags: SelectiveShareChannelFlags;
};

export type SelectiveShareSkillsComparison = {
  channel: 'skills';
  baseline: string[] | null;
  source: string[];
  hire: string[];
  sourceAdditions: string[];
  sourceRemovals: string[];
  localRemovals: string[];
  flags: SelectiveShareChannelFlags;
};

export type SelectiveShareComparison = {
  sourceMemberId: string | null;
  rule: SelectiveShareRuleComparison;
  skills: SelectiveShareSkillsComparison;
};

export type SelectiveShareReview = {
  needsReview: boolean;
  notes: string[];
};

export type SelectiveShareCompareResult = {
  memberId: string;
  memberName: string;
  sourceMemberId: string;
  sourceMemberName: string;
  baselineRecorded: boolean;
  comparison: SelectiveShareComparison;
  review: SelectiveShareReview;
};

export type SelectiveShareSkillSkip = {
  name: string;
  reason: SelectiveShareSkipReason;
};

export type SelectiveShareImportResult = {
  memberId: string;
  memberName: string;
  sourceMemberId: string;
  applied: {
    rule: boolean;
    importedRuleVersion: number | null;
    skills: string[];
  };
  skipped: {
    rule: SelectiveShareSkipReason | null;
    skills: SelectiveShareSkillSkip[];
  };
  importId: string | null;
  comparison: SelectiveShareComparison;
  review: SelectiveShareReview;
};

export type SelectiveShareRollbackRuleOutcome = {
  restored: boolean;
  toVersion?: number;
  removed?: boolean;
  reason?: 'later_local_edit' | string;
  importedVersion?: number;
  currentVersion?: number;
};

export type SelectiveShareRollbackResult = {
  memberId: string;
  memberName: string;
  importId: string;
  rolledBack: boolean;
  reason?: 'already_rolled_back' | string;
  rule?: SelectiveShareRollbackRuleOutcome | null;
  skills?: { removed: string[] };
  review?: SelectiveShareReview;
};

export type SelectiveShareSelectionInput = {
  selectRule: boolean;
  selectSkills: string[];
  acknowledgeLocalEdits: boolean;
};
