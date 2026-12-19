/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Checkbox, Modal, Popconfirm, Spin, Tag, Typography } from '@arco-design/web-react';
import { Attention, Check, Undo } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { compareSelectiveShare, importSelectiveShare, rollbackSelectiveShareImport } from './selectiveShareApi';
import type {
  SelectiveShareCompareResult,
  SelectiveShareImportResult,
  SelectiveShareRollbackResult,
  SelectiveShareSkipReason,
} from './types';

export type OrgSelectiveShareTarget = {
  id: string;
  name: string;
};

type OrgSelectiveShareModalProps = {
  member: OrgSelectiveShareTarget | null;
  onClose: () => void;
};

const SKIP_REASONS: SelectiveShareSkipReason[] = [
  'not_selected',
  'no_source_value',
  'no_source_improvement',
  'already_in_sync',
  'conflict_requires_acknowledgement',
  'overwrites_local_removal',
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Read-only preview of one rule revision; keeps long rule texts scrollable. */
const RulePreview: React.FC<{ label: string; text: string | null }> = ({ label, text }) => (
  <div className='flex-1 min-w-0 border border-[var(--color-border-2)] rd-4px overflow-hidden'>
    <div className='px-8px py-4px text-12px text-[var(--color-text-3)] border-b border-[var(--color-border-2)] bg-[var(--color-fill-1)]'>
      {label}
    </div>
    <div className='max-h-140px overflow-auto px-8px py-6px text-12px whitespace-pre-wrap break-words text-[var(--color-text-2)]'>
      {text}
    </div>
  </div>
);

/** User-facing compare/review + import/rollback workflow for a hired member. */
const OrgSelectiveShareModal: React.FC<OrgSelectiveShareModalProps> = ({ member, onClose }) => {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compare, setCompare] = useState<SelectiveShareCompareResult | null>(null);
  const [selectRule, setSelectRule] = useState(false);
  const [selectSkills, setSelectSkills] = useState<string[]>([]);
  const [acknowledge, setAcknowledge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [importResult, setImportResult] = useState<SelectiveShareImportResult | null>(null);
  const [rollbackResult, setRollbackResult] = useState<SelectiveShareRollbackResult | null>(null);

  const load = useCallback(async (memberId: string) => {
    setLoading(true);
    setError(null);
    setCompare(null);
    setImportResult(null);
    setRollbackResult(null);
    try {
      const result = await compareSelectiveShare(memberId);
      setCompare(result);
      setSelectRule(result.comparison.rule.importCandidate && !result.comparison.rule.flags.conflict);
      setSelectSkills(result.comparison.skills.sourceAdditions);
      setAcknowledge(false);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (member) {
      void load(member.id);
    } else {
      setCompare(null);
      setError(null);
      setImportResult(null);
      setRollbackResult(null);
    }
  }, [member, load]);

  const comparison = compare?.comparison ?? null;
  const rule = comparison?.rule ?? null;
  const skills = comparison?.skills ?? null;

  const needsAcknowledgement = Boolean(
    rule &&
    ((rule.flags.conflict && selectRule) ||
      (skills &&
        selectSkills.some((skill) =>
          skills.localRemovals.some((removed) => removed.toLowerCase() === skill.toLowerCase())
        )))
  );
  const showAcknowledgement = Boolean(rule && (rule.flags.conflict || (skills && skills.localRemovals.length > 0)));
  const canImport =
    Boolean(compare) && (selectRule || selectSkills.length > 0) && (!needsAcknowledgement || acknowledge) && !busy;

  const skipLabel = useCallback(
    (reason: SelectiveShareSkipReason | string): string => {
      if ((SKIP_REASONS as string[]).includes(reason)) {
        return t(`team.organization.selectiveShare.reasons.${reason}`, { defaultValue: reason });
      }
      return t('team.organization.selectiveShare.reasons.unknown', { defaultValue: reason });
    },
    [t]
  );

  const handleImport = async () => {
    if (!member) return;
    setBusy(true);
    try {
      const result = await importSelectiveShare(member.id, {
        selectRule,
        selectSkills,
        acknowledgeLocalEdits: acknowledge,
      });
      setImportResult(result);
      setRollbackResult(null);
    } catch (importError) {
      setError(errorMessage(importError));
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async (importId?: string) => {
    if (!member) return;
    setBusy(true);
    try {
      const result = await rollbackSelectiveShareImport(member.id, importId);
      setRollbackResult(result);
    } catch (rollbackError) {
      setError(errorMessage(rollbackError));
    } finally {
      setBusy(false);
    }
  };

  const ruleStatusTags = useMemo(() => {
    if (!rule) return null;
    const tags: Array<{ key: string; color: string; label: string }> = [];
    if (rule.flags.inSyncWithSource) {
      tags.push({
        key: 'inSync',
        color: 'green',
        label: t('team.organization.selectiveShare.rule.inSync', { defaultValue: 'In sync' }),
      });
    }
    if (rule.flags.sourceChangedSinceBaseline) {
      tags.push({
        key: 'sourceChanged',
        color: 'blue',
        label: t('team.organization.selectiveShare.rule.sourceChanged', { defaultValue: 'Source changed' }),
      });
    }
    if (rule.flags.locallyEdited) {
      tags.push({
        key: 'locallyEdited',
        color: 'orange',
        label: t('team.organization.selectiveShare.rule.localEdited', { defaultValue: 'Locally edited' }),
      });
    }
    if (rule.flags.conflict) {
      tags.push({
        key: 'conflict',
        color: 'red',
        label: t('team.organization.selectiveShare.rule.conflict', { defaultValue: 'Conflict' }),
      });
    }
    return tags;
  }, [rule, t]);

  return (
    <Modal
      title={t('team.organization.selectiveShare.title', { defaultValue: 'Selective sharing' })}
      visible={Boolean(member)}
      onCancel={onClose}
      footer={null}
      style={{ width: 760 }}
      unmountOnExit
    >
      {member ? (
        <div className='flex flex-col gap-12px'>
          <div className='text-13px text-[var(--color-text-3)]'>
            {t('team.organization.selectiveShare.subtitle', {
              defaultValue: 'Compare {{member}} with its source {{source}} and import selected improvements.',
              member: compare?.memberName ?? member.name,
              source: compare?.sourceMemberName ?? '',
            })}
          </div>

          {loading ? (
            <div className='flex justify-center py-24px'>
              <Spin tip={t('team.organization.selectiveShare.loading', { defaultValue: 'Comparing…' })} />
            </div>
          ) : null}

          {error ? <Alert type='error' content={error} closable onClose={() => setError(null)} /> : null}

          {compare && comparison ? (
            <>
              {compare.review.needsReview ? (
                <Alert
                  type='warning'
                  content={t('team.organization.selectiveShare.needsReview', {
                    defaultValue: 'This hire needs manual review before importing.',
                  })}
                  icon={<Attention />}
                />
              ) : null}

              {compare.review.notes.length > 0 ? (
                <div className='rd-4px border border-[var(--color-border-2)] px-10px py-8px'>
                  <div className='text-12px text-[var(--color-text-3)] mb-4px'>
                    {t('team.organization.selectiveShare.notes', { defaultValue: 'Review notes' })}
                  </div>
                  <ul className='m-0 pl-16px text-12px text-[var(--color-text-2)]'>
                    {compare.review.notes.map((note, index) => (
                      <li key={index}>{note}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className='rd-4px border border-[var(--color-border-2)] px-10px py-8px flex flex-col gap-8px'>
                <div className='flex items-center gap-8px flex-wrap'>
                  <Typography.Text bold>
                    {t('team.organization.selectiveShare.rule.title', { defaultValue: 'Rule' })}
                  </Typography.Text>
                  {(ruleStatusTags ?? []).map((tag) => (
                    <Tag key={tag.key} color={tag.color} size='small'>
                      {tag.label}
                    </Tag>
                  ))}
                </div>
                {rule ? (
                  <>
                    <Checkbox
                      checked={selectRule}
                      disabled={!rule.importCandidate}
                      onChange={(checked) => setSelectRule(checked)}
                    >
                      {rule.importCandidate
                        ? t('team.organization.selectiveShare.rule.importCheckbox', {
                            defaultValue: 'Import the source rule',
                          })
                        : t('team.organization.selectiveShare.rule.noImportable', {
                            defaultValue: 'Nothing to import from the source rule.',
                          })}
                    </Checkbox>
                    <div className='flex gap-8px'>
                      <RulePreview
                        label={
                          rule.source
                            ? t('team.organization.selectiveShare.rule.sourceVersion', {
                                defaultValue: 'Source rule v{{version}}',
                                version: rule.source.version,
                              })
                            : t('team.organization.selectiveShare.rule.sourceNone', {
                                defaultValue: 'Source has no rule',
                              })
                        }
                        text={rule.source?.ruleText ?? null}
                      />
                      <RulePreview
                        label={
                          rule.hire
                            ? t('team.organization.selectiveShare.rule.hireVersion', {
                                defaultValue: 'Current rule v{{version}}',
                                version: rule.hire.version,
                              })
                            : t('team.organization.selectiveShare.rule.hireNone', { defaultValue: 'No rule yet' })
                        }
                        text={rule.hire?.ruleText ?? null}
                      />
                    </div>
                  </>
                ) : null}
              </div>

              <div className='rd-4px border border-[var(--color-border-2)] px-10px py-8px flex flex-col gap-8px'>
                <Typography.Text bold>
                  {t('team.organization.selectiveShare.skills.title', { defaultValue: 'Skills' })}
                </Typography.Text>
                {skills ? (
                  <>
                    <div className='text-12px text-[var(--color-text-3)]'>
                      {t('team.organization.selectiveShare.skills.additions', { defaultValue: 'Add from source' })}
                    </div>
                    {skills.sourceAdditions.length > 0 ? (
                      <div className='flex flex-col gap-4px'>
                        {skills.sourceAdditions.map((skill) => {
                          const isLocalRemoval = skills.localRemovals.some(
                            (removed) => removed.toLowerCase() === skill.toLowerCase()
                          );
                          return (
                            <div key={skill} className='flex items-center gap-8px'>
                              <Checkbox
                                checked={selectSkills.some(
                                  (selected) => selected.toLowerCase() === skill.toLowerCase()
                                )}
                                onChange={(checked) =>
                                  setSelectSkills((current) =>
                                    checked
                                      ? [
                                          ...current.filter(
                                            (selected) => selected.toLowerCase() !== skill.toLowerCase()
                                          ),
                                          skill,
                                        ]
                                      : current.filter((selected) => selected.toLowerCase() !== skill.toLowerCase())
                                  )
                                }
                              >
                                {skill}
                              </Checkbox>
                              {isLocalRemoval ? (
                                <Tag size='small' color='orange'>
                                  {t('team.organization.selectiveShare.skills.overwritesLocalRemoval', {
                                    defaultValue: 'Removed locally; importing adds it back',
                                  })}
                                </Tag>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className='text-12px text-[var(--color-text-3)]'>
                        {t('team.organization.selectiveShare.skills.empty', { defaultValue: 'No skill differences.' })}
                      </div>
                    )}
                    {skills.sourceRemovals.length > 0 ? (
                      <div className='text-12px text-[var(--color-text-3)]'>
                        {t('team.organization.selectiveShare.skills.removals', { defaultValue: 'Removed in source' })}:{' '}
                        {skills.sourceRemovals.join(', ')}
                      </div>
                    ) : null}
                    {skills.localRemovals.length > 0 ? (
                      <div className='text-12px text-[var(--color-text-3)]'>
                        {t('team.organization.selectiveShare.skills.localRemovals', {
                          defaultValue: 'Removed locally',
                        })}
                        : {skills.localRemovals.join(', ')}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>

              {showAcknowledgement ? (
                <Checkbox checked={acknowledge} onChange={(checked) => setAcknowledge(checked)}>
                  {t('team.organization.selectiveShare.acknowledge', {
                    defaultValue: 'I understand this overwrites local edits',
                  })}
                </Checkbox>
              ) : null}

              {importResult ? (
                <Alert
                  type={importResult.importId ? 'success' : 'info'}
                  content={
                    <div className='flex flex-col gap-2px'>
                      <div>
                        {importResult.importId
                          ? t('team.organization.selectiveShare.importSuccess', { defaultValue: 'Import applied.' })
                          : t('team.organization.selectiveShare.importNothingApplied', {
                              defaultValue: 'Nothing was imported.',
                            })}
                      </div>
                      {importResult.applied.rule && importResult.applied.importedRuleVersion !== null ? (
                        <div>
                          {t('team.organization.selectiveShare.importAppliedRule', {
                            defaultValue: 'Rule imported (v{{version}}).',
                            version: importResult.applied.importedRuleVersion,
                          })}
                        </div>
                      ) : null}
                      {importResult.applied.skills.length > 0 ? (
                        <div>
                          {t('team.organization.selectiveShare.importAppliedSkills', {
                            defaultValue: 'Skills imported: {{count}}.',
                            count: importResult.applied.skills.length,
                          })}
                        </div>
                      ) : null}
                      {importResult.skipped.rule && importResult.skipped.rule !== 'not_selected' ? (
                        <div>
                          {t('team.organization.selectiveShare.importSkippedRule', {
                            defaultValue: 'Rule skipped: {{reason}}.',
                            reason: skipLabel(importResult.skipped.rule),
                          })}
                        </div>
                      ) : null}
                      {importResult.skipped.skills.map((skipped) => (
                        <div key={skipped.name}>
                          {t('team.organization.selectiveShare.importSkippedSkill', {
                            defaultValue: '{{name}} skipped: {{reason}}.',
                            name: skipped.name,
                            reason: skipLabel(skipped.reason),
                          })}
                        </div>
                      ))}
                      {importResult.importId ? (
                        <div className='text-11px text-[var(--color-text-3)]'>
                          {t('team.organization.selectiveShare.importId', {
                            defaultValue: 'Import ID: {{id}}',
                            id: importResult.importId,
                          })}
                        </div>
                      ) : null}
                    </div>
                  }
                />
              ) : null}

              {rollbackResult ? (
                <Alert
                  type={rollbackResult.rolledBack ? 'success' : 'warning'}
                  content={
                    <div className='flex flex-col gap-2px'>
                      <div>
                        {rollbackResult.rolledBack
                          ? t('team.organization.selectiveShare.rollbackDone', { defaultValue: 'Rollback complete.' })
                          : rollbackResult.reason === 'already_rolled_back'
                            ? t('team.organization.selectiveShare.rollbackAlready', {
                                defaultValue: 'This import was already rolled back.',
                              })
                            : t('team.organization.selectiveShare.rollbackPartial', {
                                defaultValue: 'Rollback was partial.',
                              })}
                      </div>
                      {rollbackResult.rule?.restored && rollbackResult.rule.toVersion !== undefined ? (
                        <div>
                          {t('team.organization.selectiveShare.rollbackRuleRestored', {
                            defaultValue: 'Rule restored to v{{version}}.',
                            version: rollbackResult.rule.toVersion,
                          })}
                        </div>
                      ) : null}
                      {rollbackResult.rule?.removed ? (
                        <div>
                          {t('team.organization.selectiveShare.rollbackRuleRemovedFirst', {
                            defaultValue: 'The imported first rule was removed.',
                          })}
                        </div>
                      ) : null}
                      {rollbackResult.rule &&
                      !rollbackResult.rule.restored &&
                      rollbackResult.rule.reason === 'later_local_edit' ? (
                        <div>
                          {t('team.organization.selectiveShare.rollbackRuleKept', {
                            defaultValue: 'Rule kept at v{{version}} (edited after the import).',
                            version: rollbackResult.rule.currentVersion ?? 0,
                          })}
                        </div>
                      ) : null}
                      {rollbackResult.skills && rollbackResult.skills.removed.length > 0 ? (
                        <div>
                          {t('team.organization.selectiveShare.rollbackSkillsRemoved', {
                            defaultValue: 'Skills removed: {{count}}.',
                            count: rollbackResult.skills.removed.length,
                          })}
                        </div>
                      ) : null}
                    </div>
                  }
                />
              ) : null}

              <div className='flex items-center justify-between gap-8px pt-4px'>
                <div className='flex items-center gap-8px'>
                  <Popconfirm
                    title={t('team.organization.selectiveShare.rollbackConfirm', {
                      defaultValue:
                        'Roll back this selective import? Only changes introduced by the import are reverted.',
                    })}
                    onOk={() => void handleRollback(importResult?.importId ?? undefined)}
                    disabled={busy}
                  >
                    <Button size='small' icon={<Undo />} disabled={busy} loading={busy}>
                      {importResult?.importId
                        ? t('team.organization.selectiveShare.rollbackThis', { defaultValue: 'Roll back this import' })
                        : t('team.organization.selectiveShare.rollbackLatest', {
                            defaultValue: 'Roll back the latest import',
                          })}
                    </Button>
                  </Popconfirm>
                </div>
                <div className='flex items-center gap-8px'>
                  <Button size='small' onClick={onClose}>
                    {t('team.organization.selectiveShare.close', { defaultValue: 'Close' })}
                  </Button>
                  <Button
                    size='small'
                    type='primary'
                    icon={<Check />}
                    disabled={!canImport}
                    loading={busy}
                    onClick={() => void handleImport()}
                  >
                    {t('team.organization.selectiveShare.import', { defaultValue: 'Import selected' })}
                  </Button>
                </div>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
};

export default OrgSelectiveShareModal;
