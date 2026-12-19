/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 9: pure selective-sharing comparison/merge contract. No IO and no
 * database here; the production wiring (rule_history compare/import/
 * rollback_import in the org executor) is covered end-to-end by
 * phase9SelectiveSharing.test.ts, so these tests exercise only the
 * deterministic contract exported by orgSelectiveShare.
 */

import { describe, expect, it } from 'vitest';
import {
  compareSelectiveShare,
  describeSelectiveShareReview,
  planSelectiveShareMerge,
  type CompareSelectiveShareInput,
} from '@/process/services/org/orgSelectiveShare';

const SOURCE_ID = 'source-member';

const rule = (version: number, ruleText: string) => ({ version, ruleText });

const scenario = (overrides: Partial<CompareSelectiveShareInput> = {}): CompareSelectiveShareInput => ({
  hiredFrom: { memberId: SOURCE_ID, ruleVersion: 1 },
  baseline: { rule: rule(1, 'V1 rule'), skills: ['code review', 'typescript'] },
  source: { rule: rule(1, 'V1 rule'), skills: ['code review', 'typescript'] },
  hire: { rule: rule(1, 'V1 rule'), skills: ['code review', 'typescript'] },
  ...overrides,
});

describe('compareSelectiveShare', () => {
  it('reports in-sync when the hire already matches the source', () => {
    const result = compareSelectiveShare(scenario());
    expect(result.sourceMemberId).toBe(SOURCE_ID);
    expect(result.rule.flags).toEqual({
      baselineAvailable: true,
      sourceChangedSinceBaseline: false,
      locallyEdited: false,
      inSyncWithSource: true,
      conflict: false,
    });
    expect(result.rule.importCandidate).toBe(false);
    expect(result.skills.flags.inSyncWithSource).toBe(true);
    expect(result.skills.sourceAdditions).toEqual([]);
  });

  it('offers a source improvement when the source advanced and the hire stayed on the baseline', () => {
    const result = compareSelectiveShare(
      scenario({
        source: { rule: rule(2, 'V2 rule'), skills: ['code review', 'typescript', 'deploy to prod via ssh'] },
      })
    );
    expect(result.rule.flags).toMatchObject({
      sourceChangedSinceBaseline: true,
      locallyEdited: false,
      conflict: false,
    });
    expect(result.rule.importCandidate).toBe(true);
    expect(result.skills.sourceAdditions).toEqual(['deploy to prod via ssh']);
    expect(result.skills.flags).toMatchObject({ sourceChangedSinceBaseline: true, conflict: false });
  });

  it('flags a conflict when both the source and the hire moved and disagree', () => {
    const result = compareSelectiveShare(
      scenario({
        source: { rule: rule(2, 'V2 rule'), skills: ['code review', 'typescript'] },
        hire: { rule: rule(3, 'Hire rule v3'), skills: ['code review', 'typescript'] },
      })
    );
    expect(result.rule.flags).toMatchObject({ locallyEdited: true, conflict: true });
    expect(result.rule.importCandidate).toBe(true);
  });

  it('reports no rule candidate while the source is unchanged and the hire edited locally', () => {
    const comparison = compareSelectiveShare(
      scenario({ hire: { rule: rule(2, 'Locally coached rule'), skills: ['code review', 'typescript'] } })
    );
    expect(comparison.rule.flags).toMatchObject({
      locallyEdited: true,
      sourceChangedSinceBaseline: false,
      conflict: false,
    });
    expect(comparison.rule.importCandidate).toBe(false);
    const plan = planSelectiveShareMerge({ comparison, selection: { rule: { decision: 'import_source' } } });
    expect(plan.rule).toMatchObject({ applied: false, skipReason: 'no_source_improvement', importedRevision: null });
    expect(plan.rule.resultingRule).toEqual(rule(2, 'Locally coached rule'));
    expect(plan.rollback.rule).toBeNull();
  });

  it('marks an unverifiable overwrite as a conflict when no rule baseline was recorded', () => {
    const result = compareSelectiveShare(
      scenario({
        hiredFrom: null,
        baseline: { rule: null, skills: null },
        source: { rule: rule(2, 'Source rule'), skills: ['code review'] },
        hire: { rule: rule(4, 'Hire-owned rule'), skills: ['code review'] },
      })
    );
    expect(result.sourceMemberId).toBeNull();
    expect(result.rule.flags).toMatchObject({ baselineAvailable: false, conflict: true });
    expect(result.skills.flags).toMatchObject({ baselineAvailable: false, locallyEdited: false, conflict: false });
    expect(result.skills.localRemovals).toEqual([]);
  });

  it('detects locally removed skills as an overlap between source additions and local removals', () => {
    const result = compareSelectiveShare(scenario({ hire: { rule: rule(1, 'V1 rule'), skills: ['code review'] } }));
    expect(result.skills.localRemovals).toEqual(['typescript']);
    expect(result.skills.sourceAdditions).toEqual(['typescript']);
    expect(result.skills.flags).toMatchObject({ locallyEdited: true, conflict: true });
  });

  it('matches skill names case-insensitively and reports source removals informationally', () => {
    const result = compareSelectiveShare(
      scenario({
        source: { rule: rule(1, 'V1 rule'), skills: ['CODE REVIEW', 'Deploy to Prod via SSH'] },
        hire: { rule: rule(1, 'V1 rule'), skills: ['code review', 'typescript'] },
      })
    );
    expect(result.skills.sourceAdditions).toEqual(['Deploy to Prod via SSH']);
    expect(result.skills.sourceRemovals).toEqual(['typescript']);
  });
});

describe('planSelectiveShareMerge', () => {
  it('plans nothing when there is no selection, keeping the hire untouched', () => {
    const comparison = compareSelectiveShare(
      scenario({ source: { rule: rule(2, 'V2 rule'), skills: ['code review', 'typescript'] } })
    );
    const plan = planSelectiveShareMerge({ comparison, selection: {} });
    expect(plan.rule).toMatchObject({ decision: 'keep_hire', applied: false, skipReason: 'not_selected' });
    expect(plan.skills).toMatchObject({ requested: [], applied: [], skipped: [] });
    expect(plan.rollback).toEqual({ rule: null, skills: null });
    expect(plan.provenance).toBeNull();
    expect(plan.rule.resultingRule).toEqual(comparison.rule.hire);
    expect(plan.rule.resultingRule).not.toBe(comparison.rule.hire);
    expect(plan.skills.resultingSkills).toEqual(comparison.skills.hire);
  });

  it('imports the selected source rule and records the exact version plus a rollback snapshot', () => {
    const comparison = compareSelectiveShare(
      scenario({ source: { rule: rule(2, 'V2 rule'), skills: ['code review', 'typescript'] } })
    );
    const plan = planSelectiveShareMerge({ comparison, selection: { rule: { decision: 'import_source' } } });
    expect(plan.rule).toMatchObject({ applied: true, skipReason: null, importedRevision: rule(2, 'V2 rule') });
    expect(plan.rule.resultingRule).toEqual(rule(2, 'V2 rule'));
    expect(plan.rollback).toEqual({ rule: { previousActiveVersion: 1, previousRuleText: 'V1 rule' }, skills: null });
    expect(plan.provenance).toEqual({ sourceMemberId: SOURCE_ID, sourceRuleVersion: 2, importedSkills: [] });
  });

  it('refuses to overwrite a conflicting local rule without acknowledgement and preserves it in the snapshot when acknowledged', () => {
    const comparison = compareSelectiveShare(
      scenario({
        source: { rule: rule(2, 'V2 rule'), skills: ['code review', 'typescript'] },
        hire: { rule: rule(3, 'Hire rule v3'), skills: ['code review', 'typescript'] },
      })
    );
    const refused = planSelectiveShareMerge({ comparison, selection: { rule: { decision: 'import_source' } } });
    expect(refused.rule).toMatchObject({
      applied: false,
      skipReason: 'conflict_requires_acknowledgement',
      importedRevision: null,
    });
    expect(refused.rule.resultingRule).toEqual(rule(3, 'Hire rule v3'));
    expect(refused.rollback.rule).toBeNull();
    expect(refused.provenance).toBeNull();

    const acknowledged = planSelectiveShareMerge({
      comparison,
      selection: { rule: { decision: 'import_source' }, acknowledgeLocalEdits: true },
    });
    expect(acknowledged.rule.applied).toBe(true);
    expect(acknowledged.rollback.rule).toEqual({ previousActiveVersion: 3, previousRuleText: 'Hire rule v3' });
    expect(acknowledged.provenance).toEqual({ sourceMemberId: SOURCE_ID, sourceRuleVersion: 2, importedSkills: [] });
  });

  it('skips an import with no source rule even when nothing else would change', () => {
    const comparison = compareSelectiveShare(
      scenario({
        hiredFrom: null,
        baseline: { rule: null, skills: null },
        source: { rule: null, skills: [] },
        hire: { rule: null, skills: [] },
      })
    );
    const plan = planSelectiveShareMerge({ comparison, selection: { rule: { decision: 'import_source' } } });
    expect(plan.rule).toMatchObject({ decision: 'import_source', applied: false, skipReason: 'no_source_value' });
  });

  it('reports already_in_sync when the hire has already adopted the source rule', () => {
    const comparison = compareSelectiveShare(
      scenario({
        source: { rule: rule(2, 'V2 rule'), skills: ['code review', 'typescript'] },
        hire: { rule: rule(5, 'V2 rule'), skills: ['code review', 'typescript'] },
      })
    );
    expect(comparison.rule.flags.inSyncWithSource).toBe(true);
    const plan = planSelectiveShareMerge({ comparison, selection: { rule: { decision: 'import_source' } } });
    expect(plan.rule).toMatchObject({ applied: false, skipReason: 'already_in_sync' });
    expect(plan.rollback.rule).toBeNull();
  });

  it('applies only explicitly selected skills and reports each skip reason', () => {
    const comparison = compareSelectiveShare(
      scenario({
        source: { rule: rule(1, 'V1 rule'), skills: ['code review', 'typescript', 'deploy to prod via ssh'] },
        hire: { rule: rule(1, 'V1 rule'), skills: ['code review'] },
      })
    );
    const plan = planSelectiveShareMerge({
      comparison,
      selection: { skills: ['deploy to prod via ssh', 'code review', 'unknown skill', 'typescript'] },
    });
    expect(plan.rule).toMatchObject({ decision: 'keep_hire', applied: false });
    expect(plan.skills.applied).toEqual(['deploy to prod via ssh']);
    expect(plan.skills.skipped).toEqual([
      { name: 'code review', reason: 'already_in_sync' },
      { name: 'unknown skill', reason: 'no_source_value' },
      { name: 'typescript', reason: 'overwrites_local_removal' },
    ]);
    expect(plan.skills.resultingSkills).toEqual(['code review', 'deploy to prod via ssh']);
    expect(plan.rollback.skills).toEqual({ previousSkills: ['code review'] });
    expect(plan.provenance).toEqual({
      sourceMemberId: SOURCE_ID,
      sourceRuleVersion: null,
      importedSkills: ['deploy to prod via ssh'],
    });
  });

  it('re-adds a locally removed skill only with acknowledgement and snapshots the prior skills', () => {
    const comparison = compareSelectiveShare(
      scenario({
        source: { rule: rule(1, 'V1 rule'), skills: ['code review', 'typescript'] },
        hire: { rule: rule(1, 'V1 rule'), skills: ['code review'] },
      })
    );
    const refused = planSelectiveShareMerge({ comparison, selection: { skills: ['typescript'] } });
    expect(refused.skills.skipped).toEqual([{ name: 'typescript', reason: 'overwrites_local_removal' }]);
    expect(refused.rollback.skills).toBeNull();
    expect(refused.provenance).toBeNull();

    const acknowledged = planSelectiveShareMerge({
      comparison,
      selection: { skills: ['typescript'], acknowledgeLocalEdits: true },
    });
    expect(acknowledged.skills.applied).toEqual(['typescript']);
    expect(acknowledged.skills.resultingSkills).toEqual(['code review', 'typescript']);
    expect(acknowledged.rollback.skills).toEqual({ previousSkills: ['code review'] });
    expect(acknowledged.provenance?.importedSkills).toEqual(['typescript']);
  });

  it('adopts the source spelling for case-insensitive matches and dedupes requested skills', () => {
    const comparison = compareSelectiveShare(
      scenario({
        source: { rule: rule(1, 'V1 rule'), skills: ['code review', 'Deploy to Prod via SSH'] },
        hire: { rule: rule(1, 'V1 rule'), skills: ['CODE REVIEW'] },
      })
    );
    const plan = planSelectiveShareMerge({
      comparison,
      selection: { skills: ['DEPLOY TO PROD VIA SSH', 'code review', 'deploy to prod via ssh'] },
    });
    expect(comparison.skills.sourceAdditions).toEqual(['Deploy to Prod via SSH']);
    expect(plan.skills.requested).toEqual(['DEPLOY TO PROD VIA SSH', 'code review']);
    expect(plan.skills.applied).toEqual(['Deploy to Prod via SSH']);
    expect(plan.skills.skipped).toEqual([{ name: 'code review', reason: 'already_in_sync' }]);
  });

  it('never mutates its inputs and returns independent copies', () => {
    const input = scenario({
      source: { rule: rule(2, 'V2 rule'), skills: ['code review', 'typescript', 'deploy to prod via ssh'] },
    });
    const snapshot = structuredClone(input);

    const comparison = compareSelectiveShare(input);
    expect(input).toEqual(snapshot);
    expect(comparison.skills.source).not.toBe(input.source.skills);
    expect(comparison.skills.baseline).not.toBe(input.baseline.skills);
    expect(comparison.rule.source).not.toBe(input.source.rule);

    const plan = planSelectiveShareMerge({
      comparison,
      selection: { rule: { decision: 'import_source' }, skills: ['deploy to prod via ssh'] },
    });
    expect(input).toEqual(snapshot);
    expect(plan.rollback.skills?.previousSkills).not.toBe(comparison.skills.hire);
    plan.skills.resultingSkills.push('mutated');
    plan.skills.applied.push('mutated');
    expect(comparison.skills.hire).toEqual(['code review', 'typescript']);
    expect(comparison.skills.source).toEqual(['code review', 'typescript', 'deploy to prod via ssh']);
  });
});

describe('describeSelectiveShareReview', () => {
  it('reports a clean in-sync comparison without review', () => {
    const review = describeSelectiveShareReview(compareSelectiveShare(scenario()));
    expect(review.needsReview).toBe(false);
    expect(review.notes).toEqual(['The hire already matches the source rule and skills.']);
  });

  it('flags a legacy hire without a baseline rule as unverifiable and review-worthy', () => {
    const review = describeSelectiveShareReview(
      compareSelectiveShare(
        scenario({
          baseline: { rule: null, skills: null },
          source: { rule: rule(2, 'V2 rule'), skills: ['code review', 'typescript'] },
          hire: { rule: rule(3, 'Hire-owned rule'), skills: ['code review', 'typescript'] },
        })
      )
    );
    expect(review.needsReview).toBe(true);
    expect(review.notes).toEqual([
      'No rule baseline was recorded at hiring time: the hire owns an unverified rule, so importing the source rule requires acknowledge_local_edits.',
      'No skill baseline was recorded at hiring time, so locally removed skills cannot be detected for this member.',
    ]);
  });

  it('flags locally removed skills as needing acknowledgement', () => {
    const review = describeSelectiveShareReview(
      compareSelectiveShare(scenario({ hire: { rule: rule(1, 'V1 rule'), skills: ['code review'] } }))
    );
    expect(review.needsReview).toBe(true);
    expect(review.notes).toEqual([
      'The hire removed baseline skills the source still has (typescript); re-importing them requires acknowledge_local_edits.',
    ]);
  });

  it('flags an acknowledged-only rule conflict when a baseline exists', () => {
    const review = describeSelectiveShareReview(
      compareSelectiveShare(
        scenario({
          source: { rule: rule(2, 'V2 rule'), skills: ['code review', 'typescript'] },
          hire: { rule: rule(3, 'Hire rule v3'), skills: ['code review', 'typescript'] },
        })
      )
    );
    expect(review.needsReview).toBe(true);
    expect(review.notes).toEqual([
      'The hire edited its rule after hiring while the source moved on as well; importing the source rule requires acknowledge_local_edits.',
    ]);
  });
});
