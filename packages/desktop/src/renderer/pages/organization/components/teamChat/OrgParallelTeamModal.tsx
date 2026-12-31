import { ProviderModelSelect } from '@/renderer/components/agent/runtimeSelectorOptions/ProviderModelSelect';
/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Message, Modal, Select, Tag } from '@arco-design/web-react';
import { Brain, Peoples, Robot, Shield } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { assistantRuntimeKey } from '@/common/types/agent/assistantTypes';
import type { OrgAgentMember } from '@/types/organization';
import { resolveAssistantName } from '@/renderer/utils/model/assistantDisplay';
import { useConversationAssistants } from '@/renderer/pages/conversation/hooks/useConversationAssistants';
import { useManagedAgentRuntimeCatalog } from '@/renderer/hooks/agent/useManagedAgents';
import { useModelProviderList } from '@/renderer/hooks/agent/useModelProviderList';
import { buildAgentRuntimeModelInfo, buildAgentRuntimeModeState } from '@/renderer/utils/model/agentRuntimeCatalog';
import type { AgentModeOption } from '@/renderer/utils/model/agentTypes';
import type { OrgTeamCliOverrides } from '../../store/orgBackendTeam';

export type ParallelTeamRosterMember = {
  id: string;
  slotId?: string;
  name: string;
  roleLabel: string;
  isLeader: boolean;
  teamId?: string;
  member?: OrgAgentMember;
  defaultAssistantId?: string;
  defaultBackend?: string;
  defaultModel?: string;
  defaultSessionMode?: string;
};

type CliOptionItem = {
  assistantId: string;
  backend: string;
  label: string;
  models: Array<{ id: string; label: string; providerId?: string; group?: string }>;
  defaultModel?: string;
  modes: AgentModeOption[];
  defaultMode?: string;
};

export type OrgParallelTeamAssignment = {
  id: string;
  isLeader: boolean;
  teamId?: string;
  assistantId: string;
  backend: string;
  model?: string;
  sessionMode?: string;
};

type OrgParallelTeamModalProps = {
  visible: boolean;
  title: string;
  roster: ParallelTeamRosterMember[];
  /** Currently active CLI assistant id selected in the chat's Switch CLI dropdown, if any. */
  initialCliAssistantId?: string;
  cliDefaults?: OrgTeamCliOverrides;
  hasExistingBackendTeam: boolean;
  onCancel: () => void;
  onSave: (settings: OrgTeamCliOverrides, assignments?: OrgParallelTeamAssignment[]) => Promise<void>;
  onConfirm: (params: {
    cliOverrides: OrgTeamCliOverrides;
    startFresh: boolean;
    assignments: OrgParallelTeamAssignment[];
  }) => Promise<void>;
};

export const OrgParallelTeamModal: React.FC<OrgParallelTeamModalProps> = ({
  visible,
  title,
  roster,
  initialCliAssistantId,
  cliDefaults,
  hasExistingBackendTeam,
  onCancel,
  onSave,
  onConfirm,
}) => {
  const { t, i18n } = useTranslation();
  const { presetAssistants } = useConversationAssistants();
  const runtimeCatalog = useManagedAgentRuntimeCatalog();
  const { providers, getAvailableModels, formatModelLabel } = useModelProviderList();

  const aionrsModels = useMemo(() => {
    const items: Array<{ id: string; label: string; providerId?: string; group?: string }> = [];

    for (const provider of providers ?? []) {
      for (const modelName of getAvailableModels(provider)) {
        items.push({
          id: modelName,
          providerId: provider.id,
          group: provider.name,
          label: formatModelLabel ? formatModelLabel(provider, modelName) : modelName,
        });
      }
    }
    return items;
  }, [providers, getAvailableModels, formatModelLabel]);

  const cliOptions = useMemo<CliOptionItem[]>(() => {
    const cliOnly = presetAssistants.filter((a) => a.source === 'generated');
    const source = cliOnly.length > 0 ? cliOnly : presetAssistants;

    const seen = new Set<string>();
    const options: CliOptionItem[] = [];
    for (const assistant of source) {
      const backend = assistantRuntimeKey(assistant);
      if (seen.has(backend)) continue;
      seen.add(backend);
      const runtime = runtimeCatalog.find(
        (agent) =>
          (assistant.agent_id && agent.id === assistant.agent_id) || agent.backend === backend || agent.id === backend
      );
      const runtimeModelInfo = buildAgentRuntimeModelInfo(runtime);
      const runtimeModeState = buildAgentRuntimeModeState(runtime);
      const models =
        backend === 'aionrs'
          ? aionrsModels.filter((m) => !assistant.models?.length || assistant.models.includes(m.id))
          : (runtimeModelInfo?.available_models?.map((m) => ({ id: m.id, label: m.label || m.id })) ??
            (assistant.models ?? []).map((id) => ({ id, label: id })));
      options.push({
        assistantId: assistant.id,
        backend,
        label: `${resolveAssistantName(assistant, i18n.language)} (${backend})`,
        models,
        defaultModel: runtimeModelInfo?.current_model_id ?? undefined,
        modes: runtimeModeState.options,
        defaultMode: runtimeModeState.currentMode,
      });
    }
    return options;
  }, [presetAssistants, runtimeCatalog, aionrsModels, i18n.language]);

  const cliOptionById = useMemo(() => {
    const map = new Map<string, CliOptionItem>();
    for (const opt of cliOptions) {
      map.set(opt.assistantId, opt);
    }
    return map;
  }, [cliOptions]);

  const defaultOption = useMemo(() => {
    if (initialCliAssistantId) {
      const matched = cliOptions.find((o) => o.assistantId === initialCliAssistantId);
      if (matched) return matched;
    }
    return cliOptions.find((o) => o.backend === 'aionrs') ?? cliOptions[0];
  }, [cliOptions, initialCliAssistantId]);

  const [selectedByMemberId, setSelectedByMemberId] = useState<Record<string, string>>({});
  const [selectedModelByMemberId, setSelectedModelByMemberId] = useState<Record<string, string>>({});
  const [selectedProviderByMemberId, setSelectedProviderByMemberId] = useState<Record<string, string | undefined>>({});
  const [selectedModeByMemberId, setSelectedModeByMemberId] = useState<Record<string, string>>({});
  const [applyAllValue, setApplyAllValue] = useState<string | undefined>(undefined);
  const [applyAllModel, setApplyAllModel] = useState<string | undefined>(undefined);
  const [applyAllProviderId, setApplyAllProviderId] = useState<string | undefined>(undefined);
  const [applyAllMode, setApplyAllMode] = useState<string | undefined>(undefined);
  const [startFresh, setStartFresh] = useState(false);
  const [submitting, setSubmitting] = useState<'save' | 'launch' | null>(null);

  const formatModeLabel = useCallback(
    (mode: AgentModeOption) => t(`agentMode.${mode.value}`, { defaultValue: mode.label }),
    [t]
  );

  // Parent renders rebuild the roster. Only reset the draft when the actual defaults change.
  const initialized = React.useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!visible) {
      initialized.current = undefined;
      return;
    }
    const nextCli: Record<string, string> = {};
    const nextModel: Record<string, string> = {};
    const nextMode: Record<string, string> = {};
    for (const entry of roster) {
      const local =
        entry.isLeader && cliDefaults
          ? {
              assistantId: cliDefaults.leaderAssistantId,
              backend: cliDefaults.leaderBackend,
              model: cliDefaults.leaderModel,
              sessionMode: cliDefaults.leaderSessionMode,
            }
          : (cliDefaults?.byMemberId?.[entry.id] ?? cliDefaults?.byMemberName?.[entry.name.trim().toLowerCase()]);
      const saved = entry.member?.permanentCli ? { ...local, ...entry.member.permanentCli } : local;
      const savedOption =
        saved &&
        (cliOptionById.get(saved.assistantId ?? '') ?? cliOptions.find((option) => option.backend === saved.backend));
      const matchedByInitial =
        initialCliAssistantId && cliOptions.find((o) => o.assistantId === initialCliAssistantId)?.assistantId;
      const matchedByMemberId =
        entry.defaultAssistantId && cliOptions.find((o) => o.assistantId === entry.defaultAssistantId)?.assistantId;
      const matchedByBackend =
        entry.defaultBackend && cliOptions.find((o) => o.backend === entry.defaultBackend)?.assistantId;
      const chosenId =
        savedOption?.assistantId ||
        matchedByInitial ||
        matchedByMemberId ||
        matchedByBackend ||
        defaultOption?.assistantId ||
        '';
      nextCli[entry.id] = chosenId;

      const opt = cliOptionById.get(chosenId);
      const candidateModel = savedOption ? saved?.model : entry.defaultModel || entry.member?.model?.modelId || '';
      if (candidateModel && (!opt?.models.length || opt.models.some((m) => m.id === candidateModel))) {
        nextModel[entry.id] = candidateModel;
      } else if (opt?.defaultModel) {
        nextModel[entry.id] = opt.defaultModel;
      }

      const candidateMode = savedOption ? saved?.sessionMode : entry.defaultSessionMode || '';
      if (candidateMode && (!opt?.modes.length || opt.modes.some((m) => m.value === candidateMode))) {
        nextMode[entry.id] = candidateMode;
      } else if (opt?.defaultMode) {
        nextMode[entry.id] = opt.defaultMode;
      }
    }
    const signature = JSON.stringify([nextCli, nextModel, nextMode, hasExistingBackendTeam]);
    if (initialized.current === signature) return;
    initialized.current = signature;
    setSelectedByMemberId(nextCli);
    setSelectedModelByMemberId(nextModel);
    setSelectedProviderByMemberId({});
    setSelectedModeByMemberId(nextMode);
    setApplyAllValue(cliDefaults ? undefined : initialCliAssistantId || undefined);
    setApplyAllModel(undefined);
    setApplyAllProviderId(undefined);
    setApplyAllMode(undefined);
    setStartFresh(false);
  }, [
    visible,
    roster,
    cliDefaults,
    initialCliAssistantId,
    cliOptions,
    cliOptionById,
    defaultOption,
    hasExistingBackendTeam,
  ]);

  const applyAllOption = useMemo(
    () => (applyAllValue ? cliOptionById.get(applyAllValue) : defaultOption),
    [applyAllValue, cliOptionById, defaultOption]
  );

  const handleApplyAll = (assistantId: string) => {
    setApplyAllValue(assistantId);
    const opt = cliOptionById.get(assistantId);
    const nextCli: Record<string, string> = {};
    const nextModel: Record<string, string> = {};
    const nextMode: Record<string, string> = {};
    for (const entry of roster) {
      nextCli[entry.id] = assistantId;
      if (opt?.defaultModel) nextModel[entry.id] = opt.defaultModel;
      if (opt?.defaultMode) nextMode[entry.id] = opt.defaultMode;
    }
    setSelectedByMemberId(nextCli);
    setSelectedModelByMemberId(nextModel);
    setSelectedProviderByMemberId({});
    setSelectedModeByMemberId(nextMode);
    setApplyAllModel(opt?.defaultModel);
    setApplyAllProviderId(undefined);
    setApplyAllMode(opt?.defaultMode);
  };

  const handleApplyAllModel = (modelId: string | undefined, providerId?: string) => {
    setApplyAllModel(modelId);
    setApplyAllProviderId(providerId);
    const next: Record<string, string> = {};
    const nextProviders: Record<string, string | undefined> = {};
    for (const entry of roster) {
      if (modelId) {
        next[entry.id] = modelId;
        nextProviders[entry.id] = providerId;
      }
    }
    setSelectedModelByMemberId(next);
    setSelectedProviderByMemberId(nextProviders);
  };

  const handleApplyAllMode = (modeValue: string | undefined) => {
    setApplyAllMode(modeValue);
    const next: Record<string, string> = {};
    for (const entry of roster) {
      if (modeValue) next[entry.id] = modeValue;
    }
    setSelectedModeByMemberId(next);
  };

  const handleMemberChange = (memberId: string, assistantId: string) => {
    setSelectedByMemberId((prev) => ({ ...prev, [memberId]: assistantId }));
    const opt = cliOptionById.get(assistantId);
    setSelectedModelByMemberId((prev) => ({
      ...prev,
      [memberId]: opt?.defaultModel ?? '',
    }));
    setSelectedProviderByMemberId((prev) => ({
      ...prev,
      [memberId]: undefined,
    }));
    setSelectedModeByMemberId((prev) => ({
      ...prev,
      [memberId]: opt?.defaultMode ?? '',
    }));
  };

  const handleMemberModelChange = (memberId: string, modelId: string | undefined, providerId?: string) => {
    setSelectedModelByMemberId((prev) => ({ ...prev, [memberId]: modelId ?? '' }));
    setSelectedProviderByMemberId((prev) => ({ ...prev, [memberId]: providerId }));
  };

  const handleMemberModeChange = (memberId: string, modeValue: string | undefined) => {
    setSelectedModeByMemberId((prev) => ({ ...prev, [memberId]: modeValue ?? '' }));
  };

  const rosterReady = roster.length > 0 && roster.every((entry) => cliOptionById.has(selectedByMemberId[entry.id]));
  const handleSubmit = async (action: 'save' | 'launch') => {
    if (submitting) return;
    setSubmitting(action);
    try {
      const byMemberId: Record<
        string,
        { assistantId?: string; backend?: string; model?: string; providerId?: string; sessionMode?: string }
      > = {};
      const byMemberName: Record<
        string,
        { assistantId?: string; backend?: string; model?: string; providerId?: string; sessionMode?: string }
      > = {};
      const assignments: Array<{
        id: string;
        isLeader: boolean;
        teamId?: string;
        assistantId: string;
        backend: string;
        model?: string;
        sessionMode?: string;
      }> = [];
      let leaderAssistantId: string | undefined;
      let leaderBackend: string | undefined;
      let leaderModel: string | undefined;
      let leaderProviderId: string | undefined;
      let leaderSessionMode: string | undefined;

      for (const entry of roster) {
        const chosenId = selectedByMemberId[entry.id] || defaultOption?.assistantId || '';
        const opt = cliOptions.find((o) => o.assistantId === chosenId);
        if (!opt) continue;
        const chosenModel = selectedModelByMemberId[entry.id]?.trim() || undefined;
        const chosenProviderId = selectedProviderByMemberId[entry.id] || undefined;
        const chosenMode = selectedModeByMemberId[entry.id]?.trim() || undefined;
        assignments.push({
          id: entry.id,
          isLeader: entry.isLeader,
          teamId: entry.teamId,
          assistantId: opt.assistantId,
          backend: opt.backend,
          model: chosenModel,
          sessionMode: chosenMode,
        });
        if (entry.isLeader) {
          leaderAssistantId = opt.assistantId;
          leaderBackend = opt.backend;
          leaderModel = chosenModel;
          leaderProviderId = chosenProviderId;
          leaderSessionMode = chosenMode;
        }
        const override = {
          assistantId: opt.assistantId,
          backend: opt.backend,
          model: chosenModel,
          ...(chosenProviderId ? { providerId: chosenProviderId } : {}),
          sessionMode: chosenMode,
        };
        byMemberId[entry.id] = override;
        if (entry.slotId) {
          byMemberId[entry.slotId] = override;
        }
        const normName = entry.name.trim().toLowerCase();
        if (normName) {
          byMemberName[normName] = override;
        }
      }

      const cliOverrides = {
        leaderAssistantId,
        leaderBackend,
        leaderModel,
        ...(leaderProviderId ? { leaderProviderId } : {}),
        leaderSessionMode,
        byMemberId,
        byMemberName,
      };
      if (action === 'save') {
        try {
          await onSave(cliOverrides, assignments);
          Message.success(t('common.saveSuccess'));
          onCancel();
        } catch (error) {
          Message.error(error instanceof AggregateError ? t('agent.model.switchFailed') : t('common.saveFailed'));
        }
        return;
      }
      await onConfirm({ cliOverrides, startFresh, assignments });
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <Modal
      visible={visible}
      onCancel={submitting ? undefined : onCancel}
      title={
        <div className='flex items-center gap-8px'>
          <Peoples size='16' theme='outline' />
          <span>
            {t('team.organization.assignParallelClisTitle', {
              defaultValue: `${title} — Assign CLIs`,
            })}
          </span>
        </div>
      }
      footer={
        <div className='flex items-center justify-between gap-12px'>
          <div>
            {hasExistingBackendTeam && (
              <Checkbox checked={startFresh} onChange={(checked) => setStartFresh(Boolean(checked))}>
                <span className='text-12px text-t-secondary'>
                  {t('team.organization.recreateTeamWithClis', {
                    defaultValue: 'Start fresh parallel team with these CLIs',
                  })}
                </span>
              </Checkbox>
            )}
          </div>
          <div className='flex items-center gap-8px'>
            <Button onClick={onCancel} disabled={Boolean(submitting)}>
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </Button>
            <Button
              loading={submitting === 'save'}
              disabled={Boolean(submitting) || !rosterReady}
              onClick={() => void handleSubmit('save')}
            >
              {t('common.save')}
            </Button>
            <Button
              type='primary'
              loading={submitting === 'launch'}
              disabled={Boolean(submitting) || !rosterReady}
              onClick={() => void handleSubmit('launch')}
            >
              {t('team.organization.launchParallelTeam', { defaultValue: 'Launch Parallel Team' })}
            </Button>
          </div>
        </div>
      }
      className='w-[94vw] max-w-[740px]'
    >
      <div className='flex flex-col gap-14px'>
        <div className='flex flex-col gap-8px p-10px rd-8px bg-fill-1 border border-border-1'>
          <div className='flex items-center justify-between gap-10px'>
            <div className='flex items-center gap-6px text-12px text-t-secondary'>
              <Robot size='14' theme='outline' />
              <span>
                {t('team.organization.applyCliToAll', {
                  defaultValue: 'Apply CLI to all teammates:',
                })}
              </span>
            </div>
            <Select
              size='small'
              className='w-[260px]'
              value={applyAllValue}
              onChange={(val) => handleApplyAll(val as string)}
              placeholder={t('team.organization.selectCliPlaceholder', { defaultValue: 'Choose CLI for all...' })}
            >
              {cliOptions.map((opt) => (
                <Select.Option key={opt.assistantId} value={opt.assistantId}>
                  {opt.label}
                </Select.Option>
              ))}
            </Select>
          </div>
          {applyAllOption && (applyAllOption.models.length > 0 || applyAllOption.modes.length > 0) && (
            <div className='flex flex-wrap items-center justify-end gap-8px'>
              {applyAllOption.models.length > 0 && (
                <div className='flex items-center gap-6px'>
                  <Brain size='13' theme='outline' className='text-t-secondary shrink-0' />
                  <ProviderModelSelect
                    size='small'
                    allowClear
                    className='w-[220px]'
                    value={applyAllModel || undefined}
                    providerId={applyAllProviderId}
                    onChange={(val, providerId) => handleApplyAllModel(val as string | undefined, providerId)}
                    placeholder={t('common.defaultModel', { defaultValue: 'Default Model' })}
                    models={applyAllOption.models.map((m) => ({ ...m, value: m.id }))}
                  />
                </div>
              )}
              {applyAllOption.modes.length > 0 && (
                <div className='flex items-center gap-6px'>
                  <Shield size='13' theme='outline' className='text-t-secondary shrink-0' />
                  <Select
                    size='small'
                    allowClear
                    className='w-[190px]'
                    value={applyAllMode || undefined}
                    onChange={(val) => handleApplyAllMode(val as string | undefined)}
                    placeholder={t('agentMode.permission', { defaultValue: 'Permission' })}
                  >
                    {applyAllOption.modes.map((mode) => (
                      <Select.Option key={mode.value} value={mode.value}>
                        {formatModeLabel(mode)}
                      </Select.Option>
                    ))}
                  </Select>
                </div>
              )}
            </div>
          )}
        </div>

        <div className='flex flex-col gap-8px max-h-[380px] overflow-y-auto pr-4px'>
          {roster.map((entry) => {
            const selectedCliId = selectedByMemberId[entry.id] || defaultOption?.assistantId || '';
            const selectedOpt = cliOptionById.get(selectedCliId);
            const hasModels = Boolean(selectedOpt?.models.length);
            const hasModes = Boolean(selectedOpt?.modes.length);
            return (
              <div key={entry.id} className='flex flex-col gap-8px p-10px rd-8px border border-border-1 bg-bg-1'>
                <div className='flex items-center justify-between gap-12px'>
                  <div className='flex flex-col min-w-0 flex-1'>
                    <div className='flex items-center gap-6px'>
                      <span className='font-600 text-13px text-t-primary truncate'>{entry.name}</span>
                      <Tag size='small' color={entry.isLeader ? 'arcoblue' : 'gray'}>
                        {entry.isLeader ? t('team.role.leader', { defaultValue: 'Leader' }) : entry.roleLabel}
                      </Tag>
                    </div>
                  </div>
                  <Select
                    size='small'
                    className='w-[240px] shrink-0'
                    value={selectedByMemberId[entry.id] || undefined}
                    onChange={(val) => handleMemberChange(entry.id, val as string)}
                    placeholder={t('team.organization.defaultCli', { defaultValue: 'Agent default' })}
                  >
                    {cliOptions.map((opt) => (
                      <Select.Option key={opt.assistantId} value={opt.assistantId}>
                        {opt.label}
                      </Select.Option>
                    ))}
                  </Select>
                </div>
                {(hasModels || hasModes) && (
                  <div className='flex flex-wrap items-center justify-end gap-8px'>
                    {hasModels && (
                      <div className='flex items-center gap-6px'>
                        <Brain size='13' theme='outline' className='text-t-secondary shrink-0' />
                        <ProviderModelSelect
                          size='small'
                          allowClear
                          className='w-[220px]'
                          value={selectedModelByMemberId[entry.id] || undefined}
                          providerId={selectedProviderByMemberId[entry.id]}
                          onChange={(val, providerId) =>
                            handleMemberModelChange(entry.id, val as string | undefined, providerId)
                          }
                          placeholder={t('common.defaultModel', { defaultValue: 'Default Model' })}
                          models={selectedOpt!.models.map((m) => ({ ...m, value: m.id }))}
                        />
                      </div>
                    )}
                    {hasModes && (
                      <div className='flex items-center gap-6px'>
                        <Shield size='13' theme='outline' className='text-t-secondary shrink-0' />
                        <Select
                          size='small'
                          allowClear
                          className='w-[190px]'
                          value={selectedModeByMemberId[entry.id] || undefined}
                          onChange={(val) => handleMemberModeChange(entry.id, val as string | undefined)}
                          placeholder={t('agentMode.permission', { defaultValue: 'Permission' })}
                        >
                          {selectedOpt!.modes.map((mode) => (
                            <Select.Option key={mode.value} value={mode.value}>
                              {formatModeLabel(mode)}
                            </Select.Option>
                          ))}
                        </Select>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
};

export default OrgParallelTeamModal;
