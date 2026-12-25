import { ProviderModelSelect } from '@/renderer/components/agent/runtimeSelectorOptions/ProviderModelSelect';
/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Message, Modal, Select, Spin, Tag, Tooltip } from '@arco-design/web-react';
import { Brain, Copy, Peoples, Robot, Shield } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { getCapacityTierColor, recommendModelCapacity } from '@/common/team/modelCapacity';
import {
  ALL_CLIS_SCOPE,
  applyMemberConfigToSameCli,
  applyModeToScope,
  applyModelToScope,
  buildCliGroups,
  buildInitialDrafts,
  computeTeamConfigChanges,
  draftTeamProposal,
  getEffectiveMemberConfig,
  getScopeModeOptions,
  getScopeModelOptions,
} from './teamConfigUtils';
import type {
  TeamConfigApplyResult,
  TeamConfigMemberChange,
  TeamConfigMemberDraft,
  TeamConfigMemberEntry,
  TeamConfigModeOption,
} from './types';

type TeamConfigModalProps = {
  visible: boolean;
  proposal?: string;
  teamName: string;
  members: TeamConfigMemberEntry[];
  loading?: boolean;
  onCancel: () => void;
  onApply: (changes: TeamConfigMemberChange[]) => Promise<TeamConfigApplyResult | void>;
};

export const TeamConfigModal: React.FC<TeamConfigModalProps> = ({
  visible,
  proposal,
  teamName,
  members,
  loading = false,
  onCancel,
  onApply,
}) => {
  const { t } = useTranslation();
  const [drafts, setDrafts] = useState<Record<string, TeamConfigMemberDraft>>({});
  const [bulkScope, setBulkScope] = useState<string>(ALL_CLIS_SCOPE);
  const [bulkModelValue, setBulkModelValue] = useState<string | undefined>(undefined);
  const [bulkModeValue, setBulkModeValue] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  const cliGroups = useMemo(() => buildCliGroups(members), [members]);
  const sameCliCountByBackend = useMemo(() => {
    const map = new Map<string, number>();
    for (const group of cliGroups) {
      map.set(group.backendKey, group.editableCount);
    }
    return map;
  }, [cliGroups]);

  const initial = useMemo(() => draftTeamProposal(members, proposal), [members, proposal]);

  // Initialize drafts when modal opens or members finish loading
  useEffect(() => {
    if (!visible) return;
    setDrafts(initial.drafts);
    setBulkScope(cliGroups.length === 1 ? cliGroups[0].backendKey : ALL_CLIS_SCOPE);
    setBulkModelValue(undefined);
    setBulkModeValue(undefined);
    setRowErrors({});
  }, [visible, initial, cliGroups]);

  const scopeModelOptions = useMemo(() => getScopeModelOptions(members, bulkScope), [members, bulkScope]);
  const scopeModeOptions = useMemo(() => getScopeModeOptions(members, bulkScope), [members, bulkScope]);

  const changes = useMemo(() => computeTeamConfigChanges(members, drafts), [members, drafts]);
  const dirtyMemberIds = useMemo(() => new Set(changes.map((c) => c.id)), [changes]);

  const formatModeLabel = useCallback(
    (mode: TeamConfigModeOption) => t(`agentMode.${mode.value}`, { defaultValue: mode.label }),
    [t]
  );

  const handleBulkScopeChange = useCallback((nextScope: string) => {
    setBulkScope(nextScope);
    setBulkModelValue(undefined);
    setBulkModeValue(undefined);
  }, []);

  const handleBulkModelSelect = useCallback(
    (modelValue: string | undefined) => {
      setBulkModelValue(modelValue);
      if (!modelValue) return;
      const { nextDrafts, updatedCount } = applyModelToScope(members, drafts, bulkScope, modelValue);
      setDrafts(nextDrafts);
      if (updatedCount > 0) {
        Message.info(
          t('team.configModal.bulkModelApplied', {
            count: updatedCount,
            defaultValue: 'Model staged for {{count}} teammates',
          })
        );
      }
    },
    [members, drafts, bulkScope, t]
  );

  const handleBulkModeSelect = useCallback(
    (modeValue: string | undefined) => {
      setBulkModeValue(modeValue);
      if (!modeValue) return;
      const { nextDrafts, updatedCount } = applyModeToScope(members, drafts, bulkScope, modeValue);
      setDrafts(nextDrafts);
      if (updatedCount > 0) {
        Message.info(
          t('team.configModal.bulkModeApplied', {
            count: updatedCount,
            defaultValue: 'Permission staged for {{count}} teammates',
          })
        );
      }
    },
    [members, drafts, bulkScope, t]
  );

  const handleMemberCliChange = useCallback((member: TeamConfigMemberEntry, nextCliKey: string) => {
    const normalized = nextCliKey.trim().toLowerCase();
    const nextCli = member.cliOptions?.find((opt) => opt.value === normalized);
    setDrafts((prev) => {
      const current = prev[member.id] ?? {
        cli: member.backendKey,
        model: member.currentModel,
        mode: member.currentMode,
      };
      const isBackToOriginal = normalized === member.backendKey;
      const nextModels = isBackToOriginal ? member.models : (nextCli?.models ?? []);
      const nextModes = isBackToOriginal ? member.modes : (nextCli?.modes ?? []);
      const preferredModel = isBackToOriginal ? member.currentModel : current.model;
      const preferredMode = isBackToOriginal ? member.currentMode : current.mode;
      const nextModel =
        preferredModel && nextModels.some((m) => m.value === preferredModel) ? preferredModel : nextModels[0]?.value;
      const nextMode =
        preferredMode && nextModes.some((m) => m.value === preferredMode) ? preferredMode : nextModes[0]?.value;
      return {
        ...prev,
        [member.id]: {
          cli: normalized,
          model: nextModel,
          mode: nextMode,
        },
      };
    });
    setRowErrors((prev) => {
      if (!prev[member.id]) return prev;
      const next = { ...prev };
      delete next[member.id];
      return next;
    });
  }, []);

  const handleMemberModelChange = useCallback((memberId: string, modelValue: string | undefined) => {
    setDrafts((prev) => ({
      ...prev,
      [memberId]: {
        ...prev[memberId],
        model: modelValue,
      },
    }));
    setRowErrors((prev) => {
      if (!prev[memberId]) return prev;
      const next = { ...prev };
      delete next[memberId];
      return next;
    });
  }, []);

  const handleMemberModeChange = useCallback((memberId: string, modeValue: string | undefined) => {
    setDrafts((prev) => ({
      ...prev,
      [memberId]: {
        ...prev[memberId],
        mode: modeValue,
      },
    }));
    setRowErrors((prev) => {
      if (!prev[memberId]) return prev;
      const next = { ...prev };
      delete next[memberId];
      return next;
    });
  }, []);

  const handleCopyToSameCli = useCallback(
    (sourceMember: TeamConfigMemberEntry) => {
      const { nextDrafts, updatedCount } = applyMemberConfigToSameCli(members, drafts, sourceMember.id);
      setDrafts(nextDrafts);
      if (updatedCount > 0) {
        Message.info(
          t('team.configModal.copiedToSameCli', {
            count: updatedCount,
            cli: sourceMember.backendLabel,
            defaultValue: 'Applied to {{count}} other {{cli}} teammates',
          })
        );
      } else {
        Message.info(
          t('team.configModal.alreadyMatchesSameCli', {
            cli: sourceMember.backendLabel,
            defaultValue: 'All {{cli}} teammates already match this configuration',
          })
        );
      }
    },
    [members, drafts, t]
  );

  const handleReset = useCallback(() => {
    setDrafts(buildInitialDrafts(members));
    setBulkModelValue(undefined);
    setBulkModeValue(undefined);
    setRowErrors({});
  }, [members]);

  const handleSubmit = useCallback(async () => {
    if (changes.length === 0) {
      onCancel();
      return;
    }
    setSubmitting(true);
    setRowErrors({});
    try {
      const result = await onApply(changes);
      const errors = result && typeof result === 'object' && 'errors' in result ? (result.errors ?? {}) : {};
      const errorCount = Object.keys(errors).length;
      if (errorCount > 0) {
        setRowErrors(errors);
        Message.warning(
          t('team.configModal.partialApplyError', {
            count: errorCount,
            defaultValue: '{{count}} teammate(s) could not be updated',
          })
        );
        return;
      }
      Message.success(
        t('team.configModal.applySuccess', {
          count: changes.length,
          defaultValue: 'Updated {{count}} teammate(s)',
        })
      );
      onCancel();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      Message.error(msg || t('team.configModal.applyFailed', { defaultValue: 'Failed to update team configuration' }));
    } finally {
      setSubmitting(false);
    }
  }, [changes, onApply, onCancel, t]);

  const hasBulkOptions = scopeModelOptions.length > 0 || scopeModeOptions.length > 0;

  return (
    <Modal
      visible={visible}
      onCancel={submitting ? undefined : onCancel}
      maskClosable={!submitting}
      escToExit={!submitting}
      unmountOnExit
      title={
        <div className='flex items-center gap-8px'>
          <Peoples size='16' theme='outline' />
          <span className='truncate'>
            {t('team.configModal.title', {
              team: teamName,
              defaultValue: '{{team}} — Models & Permissions',
            })}
          </span>
          <Tag size='small' color='arcoblue'>
            {members.length}
          </Tag>
        </div>
      }
      footer={
        <div className='flex items-center justify-between gap-12px'>
          <div className='flex items-center gap-8px'>
            {changes.length > 0 && (
              <>
                <span className='text-12px text-t-secondary'>
                  {t('team.configModal.pendingChanges', {
                    count: changes.length,
                    defaultValue: '{{count}} teammate(s) modified',
                  })}
                </span>
                <Button size='mini' type='text' disabled={submitting} onClick={handleReset}>
                  {t('team.configModal.reset', { defaultValue: 'Reset' })}
                </Button>
              </>
            )}
          </div>
          <div className='flex items-center gap-8px'>
            <Button onClick={onCancel} disabled={submitting}>
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </Button>
            <Button
              type='primary'
              loading={submitting}
              disabled={loading || changes.length === 0}
              onClick={() => void handleSubmit()}
              data-testid='team-config-modal-apply-btn'
            >
              {t('team.configModal.applyChanges', { defaultValue: 'Apply Changes' })}
            </Button>
          </div>
        </div>
      }
      className='w-[94vw] max-w-[920px]'
    >
      {!loading && initial.unresolved.length > 0 && (
        <div className='text-12px text-t-secondary mb-8px'>
          {t('team.configModal.capacity.review')} — {initial.unresolved.join(', ')}
        </div>
      )}
      {loading ? (
        <div className='flex items-center justify-center py-48px'>
          <Spin tip={t('team.configModal.loadingOptions', { defaultValue: 'Loading teammate options...' })} />
        </div>
      ) : members.length === 0 ? (
        <div className='py-32px text-center text-13px text-t-secondary'>
          {t('team.configModal.noMembers', { defaultValue: 'No teammates found in this team.' })}
        </div>
      ) : (
        <div className='flex flex-col gap-14px'>
          {/* Bulk Assign Bar */}
          <div className='flex flex-col gap-10px p-12px rd-8px bg-fill-1 border border-border-1'>
            <div className='flex flex-wrap items-center justify-between gap-8px'>
              <div className='flex items-center gap-6px text-12px font-600 text-t-primary'>
                <Robot size='14' theme='outline' />
                <span>{t('team.configModal.bulkAssignTitle', { defaultValue: 'Bulk assign by CLI' })}</span>
              </div>
              {cliGroups.length > 1 ? (
                <Select
                  size='small'
                  className='w-[240px]'
                  value={bulkScope}
                  onChange={(val) => handleBulkScopeChange(val as string)}
                  data-testid='team-config-bulk-scope-select'
                >
                  <Select.Option value={ALL_CLIS_SCOPE}>
                    {t('team.configModal.allCompatibleClis', {
                      count: members.length,
                      defaultValue: 'All compatible CLIs ({{count}})',
                    })}
                  </Select.Option>
                  {cliGroups.map((group) => (
                    <Select.Option key={group.backendKey} value={group.backendKey}>
                      {`${group.backendLabel} (${group.count})`}
                    </Select.Option>
                  ))}
                </Select>
              ) : (
                cliGroups[0] && (
                  <Tag size='small' color='gray'>
                    {`${cliGroups[0].backendLabel} (${cliGroups[0].count})`}
                  </Tag>
                )
              )}
            </div>

            {hasBulkOptions ? (
              <div className='flex flex-wrap items-center gap-10px'>
                {scopeModelOptions.length > 0 && (
                  <div className='flex items-center gap-6px flex-1 min-w-[240px]'>
                    <Brain size='14' theme='outline' className='text-t-secondary shrink-0' />
                    <ProviderModelSelect
                      size='small'
                      allowClear
                      className='flex-1'
                      value={bulkModelValue}
                      onChange={(val) => handleBulkModelSelect(val as string | undefined)}
                      placeholder={t('team.configModal.bulkModelPlaceholder', {
                        defaultValue: 'Assign model to matching teammates...',
                      })}
                      data-testid='team-config-bulk-model-select'
                      models={scopeModelOptions.map((opt) => ({
                        ...opt,
                        label:
                          bulkScope === ALL_CLIS_SCOPE && cliGroups.length > 1
                            ? `${opt.label} (${opt.matchingCount}/${opt.totalInScope})`
                            : opt.label,
                      }))}
                    />
                  </div>
                )}
                {scopeModeOptions.length > 0 && (
                  <div className='flex items-center gap-6px flex-1 min-w-[200px]'>
                    <Shield size='14' theme='outline' className='text-t-secondary shrink-0' />
                    <Select
                      size='small'
                      allowClear
                      className='flex-1'
                      value={bulkModeValue}
                      onChange={(val) => handleBulkModeSelect(val as string | undefined)}
                      placeholder={t('team.configModal.bulkModePlaceholder', {
                        defaultValue: 'Assign permission to matching teammates...',
                      })}
                      data-testid='team-config-bulk-mode-select'
                    >
                      {scopeModeOptions.map((mode) => (
                        <Select.Option key={mode.value} value={mode.value}>
                          {bulkScope === ALL_CLIS_SCOPE && cliGroups.length > 1
                            ? `${formatModeLabel(mode)} (${mode.matchingCount}/${mode.totalInScope})`
                            : formatModeLabel(mode)}
                        </Select.Option>
                      ))}
                    </Select>
                  </div>
                )}
              </div>
            ) : (
              <div className='text-12px text-t-tertiary'>
                {t('team.configModal.noBulkOptions', {
                  defaultValue: 'No shared model or permission options available for the selected CLI.',
                })}
              </div>
            )}
          </div>

          {/* Teammate Rows */}
          <div className='flex flex-col gap-8px max-h-[400px] overflow-y-auto pr-4px'>
            {members.map((member) => {
              const draft = drafts[member.id] ?? {
                cli: member.backendKey,
                model: member.currentModel,
                mode: member.currentMode,
              };
              const effective = getEffectiveMemberConfig(member, draft);
              const isDirty = dirtyMemberIds.has(member.id);
              const rowError = rowErrors[member.id];
              const canCopyToSameCli =
                !member.disabled &&
                !effective.cliChanged &&
                (sameCliCountByBackend.get(effective.backendKey) ?? 0) > 1 &&
                Boolean(draft.model || draft.mode);
              const capacity = recommendModelCapacity({
                name: member.name,
                roleLabel: member.roleLabel,
                isLeader: member.isLeader,
                availableModels: effective.models,
              });
              const reason = t(`team.configModal.capacity.${capacity.tier}Reason`);
              const capacityTooltip =
                capacity.suggestedModels.length > 0
                  ? `${reason} ${t('team.configModal.capacity.suggested')} ${capacity.suggestedModels.join(', ')}`
                  : reason;

              return (
                <div
                  key={member.id}
                  className={classNames(
                    'flex flex-col gap-8px p-10px rd-8px border bg-bg-1 transition-colors',
                    rowError
                      ? 'border-[color:rgb(var(--danger-6))]'
                      : isDirty
                        ? 'border-[color:rgb(var(--primary-6))]'
                        : 'border-border-1'
                  )}
                  data-testid={`team-config-row-${member.id}`}
                >
                  <div className='flex flex-wrap items-center justify-between gap-10px'>
                    <div className='flex items-center gap-6px min-w-0 flex-1'>
                      <span className='font-600 text-13px text-t-primary truncate' title={member.name}>
                        {member.name}
                      </span>
                      <Tag size='small' color={member.isLeader ? 'arcoblue' : 'gray'}>
                        {member.isLeader
                          ? t('team.configModal.leaderRole', { defaultValue: 'Leader' })
                          : member.roleLabel || t('team.configModal.teammateRole', { defaultValue: 'Teammate' })}
                      </Tag>
                      {member.cliOptions && member.cliOptions.length > 1 ? (
                        <Select
                          size='mini'
                          className='w-[140px] shrink-0'
                          disabled={member.disabled}
                          value={effective.backendKey}
                          onChange={(val) => handleMemberCliChange(member, String(val))}
                          aria-label={t('team.configModal.cliSelectAriaLabel', {
                            name: member.name,
                            defaultValue: 'Select CLI for {{name}}',
                          })}
                          data-testid={`team-config-cli-select-${member.id}`}
                        >
                          {member.cliOptions.map((opt) => (
                            <Select.Option key={opt.value} value={opt.value}>
                              {opt.label}
                            </Select.Option>
                          ))}
                        </Select>
                      ) : (
                        <Tag size='small' bordered>
                          {effective.backendLabel}
                        </Tag>
                      )}
                      <Tooltip content={capacityTooltip}>
                        <Tag
                          size='small'
                          color={getCapacityTierColor(capacity.tier)}
                          data-testid={`team-config-capacity-${member.id}`}
                        >
                          {t(`team.configModal.capacity.${capacity.tier}`, {
                            defaultValue: `${capacity.label} capacity`,
                          })}
                        </Tag>
                      </Tooltip>
                      {isDirty && (
                        <Tag size='small' color='orangered'>
                          {t('team.configModal.modified', { defaultValue: 'Modified' })}
                        </Tag>
                      )}
                    </div>

                    <div className='flex flex-wrap items-center gap-8px'>
                      <Tooltip
                        content={
                          member.disabled
                            ? member.disabledReason ||
                              t('team.configModal.memberUnavailable', {
                                defaultValue: 'Teammate is currently busy or starting',
                              })
                            : effective.models.length === 0
                              ? t('conversation.welcome.modelSwitchNotSupported', {
                                  defaultValue: 'Model switching not available',
                                })
                              : undefined
                        }
                        disabled={!member.disabled && effective.models.length > 0}
                      >
                        <div className='flex items-center gap-4px'>
                          <Brain size='13' theme='outline' className='text-t-secondary shrink-0' />
                          <ProviderModelSelect
                            size='small'
                            className='w-[210px]'
                            disabled={member.disabled || effective.models.length === 0}
                            value={draft.model || undefined}
                            onChange={(val) => handleMemberModelChange(member.id, val as string | undefined)}
                            placeholder={t('common.defaultModel', { defaultValue: 'Default Model' })}
                            models={effective.models}
                          />
                        </div>
                      </Tooltip>

                      <Tooltip
                        content={
                          member.disabled
                            ? member.disabledReason ||
                              t('team.configModal.memberUnavailable', {
                                defaultValue: 'Teammate is currently busy or starting',
                              })
                            : effective.modes.length === 0
                              ? t('team.configModal.modeNotSupported', {
                                  defaultValue: 'Permission mode switching not available for this runtime',
                                })
                              : undefined
                        }
                        disabled={!member.disabled && effective.modes.length > 0}
                      >
                        <div className='flex items-center gap-4px'>
                          <Shield size='13' theme='outline' className='text-t-secondary shrink-0' />
                          <Select
                            size='small'
                            className='w-[170px]'
                            disabled={member.disabled || effective.modes.length === 0}
                            value={draft.mode || undefined}
                            onChange={(val) => handleMemberModeChange(member.id, val as string | undefined)}
                            placeholder={t('agentMode.permission', { defaultValue: 'Permission' })}
                          >
                            {effective.modes.map((mode) => (
                              <Select.Option key={mode.value} value={mode.value}>
                                {formatModeLabel(mode)}
                              </Select.Option>
                            ))}
                          </Select>
                        </div>
                      </Tooltip>

                      {canCopyToSameCli && (
                        <Tooltip
                          content={t('team.configModal.copyToSameCliTooltip', {
                            cli: effective.backendLabel,
                            defaultValue: 'Apply this model & permission to all {{cli}} teammates',
                          })}
                        >
                          <Button
                            size='mini'
                            type='secondary'
                            icon={<Copy size='13' theme='outline' />}
                            aria-label={t('team.configModal.copyToSameCliTooltip', {
                              cli: member.backendLabel,
                              defaultValue: 'Apply this model & permission to all {{cli}} teammates',
                            })}
                            onClick={() => handleCopyToSameCli(member)}
                            data-testid={`team-config-copy-same-cli-${member.id}`}
                          />
                        </Tooltip>
                      )}
                    </div>
                  </div>

                  {rowError && <div className='text-12px text-[color:rgb(var(--danger-6))]'>{rowError}</div>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
};

export default TeamConfigModal;
