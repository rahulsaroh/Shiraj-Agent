/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSWRConfig } from 'swr';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { IProvider, TChatConversation, TProviderWithModel } from '@/common/config/storage';
import type { AcpConfigOptionDto } from '@/common/types/platform/acpTypes';
import type { TeamAssistant, TTeam } from '@/common/types/team/teamTypes';
import {
  classifyConfigSetError,
  deriveSelectOption,
  revalidateAcpConfigOptions,
} from '@/renderer/hooks/agent/useAcpConfigOptions';
import { useManagedAgentRuntimeCatalog } from '@/renderer/hooks/agent/useManagedAgents';
import { useModelProviderList } from '@/renderer/hooks/agent/useModelProviderList';
import { getConversationOrNull } from '@/renderer/pages/conversation/utils/conversationCache';
import { buildAgentRuntimeModeState, buildAgentRuntimeModelInfo } from '@/renderer/utils/model/agentRuntimeCatalog';
import { TeamConfigModal } from './TeamConfigModal';
import { formatBackendLabel } from './teamConfigUtils';
import type {
  TeamConfigApplyResult,
  TeamConfigMemberChange,
  TeamConfigMemberEntry,
  TeamConfigModeOption,
  TeamConfigModelOption,
} from './types';

type WarmupStatusEntry = {
  status?: 'dormant' | 'pending' | 'ready' | 'failed';
};

type TeamPageConfigModalProps = {
  visible: boolean;
  team: TTeam;
  assistants: TeamAssistant[];
  warmupRuntimeStatus?: ReadonlyMap<string, WarmupStatusEntry>;
  onClose: () => void;
};

type LoadedSlotSnapshot = {
  configOptions: AcpConfigOptionDto[] | null;
  conversation: TChatConversation | null;
};

const NON_ACP_BACKENDS = new Set(['aionrs', 'openclaw-gateway', 'nanobot', 'remote']);

function isAcpLikeBackend(backend: string | undefined): boolean {
  if (!backend) return false;
  return !NON_ACP_BACKENDS.has(backend);
}

const configErrorMessageKey = (error: unknown) => {
  const errorKind = classifyConfigSetError(error);
  if (errorKind === 'command_ack') return 'agent.config.commandAck';
  if (errorKind === 'confirmation_timeout') return 'agent.config.timeout';
  if (errorKind === 'config_update_in_progress') return 'agent.config.busy';
  return 'agent.config.failed';
};

/**
 * TeamPage adapter for TeamConfigModal (covers Workplace teams and Organization parallel teams).
 */
export const TeamPageConfigModal: React.FC<TeamPageConfigModalProps> = ({
  visible,
  team,
  assistants,
  warmupRuntimeStatus,
  onClose,
}) => {
  const { t } = useTranslation();
  const { mutate: globalMutate } = useSWRConfig();
  const runtimeCatalog = useManagedAgentRuntimeCatalog();
  const { providers, getAvailableModels, formatModelLabel } = useModelProviderList();
  const [loading, setLoading] = useState(false);
  const [snapshots, setSnapshots] = useState<Record<string, LoadedSlotSnapshot>>({});

  const providerMap = useMemo(() => {
    const map = new Map<string, IProvider>();
    for (const provider of providers ?? []) {
      map.set(provider.id, provider);
    }
    return map;
  }, [providers]);

  const providerModelOptions = useMemo<TeamConfigModelOption[]>(() => {
    const list: TeamConfigModelOption[] = [];
    for (const provider of providers ?? []) {
      for (const modelName of getAvailableModels(provider)) {
        list.push({
          value: `${provider.id}::${modelName}`,
          modelId: modelName,
          providerId: provider.id,
          label: formatModelLabel ? formatModelLabel(provider, modelName) : `${provider.name} - ${modelName}`,
          group: provider.name || provider.platform || provider.id,
        });
      }
    }
    return list;
  }, [providers, getAvailableModels, formatModelLabel]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setLoading(true);

    const loadAll = async () => {
      const results = await Promise.all(
        assistants.map(async (assistant): Promise<[string, LoadedSlotSnapshot]> => {
          const isAcp = isAcpLikeBackend(assistant.assistant_backend);
          const [configOptions, conversation]: [AcpConfigOptionDto[] | null, TChatConversation | null] =
            await Promise.all([
              isAcp && assistant.conversation_id
                ? ipcBridge.team.getConfigOptions
                    .invoke({ team_id: team.id, conversation_id: assistant.conversation_id })
                    .then((res): AcpConfigOptionDto[] | null => res?.config_options ?? null)
                    .catch((): null => null)
                : Promise.resolve<AcpConfigOptionDto[] | null>(null),
              assistant.conversation_id
                ? getConversationOrNull(assistant.conversation_id).catch((): null => null)
                : Promise.resolve<TChatConversation | null>(null),
            ]);
          return [assistant.slot_id, { configOptions, conversation }];
        })
      );

      if (!cancelled) {
        setSnapshots(Object.fromEntries(results));
        setLoading(false);
      }
    };

    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [visible, team.id, assistants]);

  const memberEntries = useMemo<TeamConfigMemberEntry[]>(() => {
    return assistants.map((assistant) => {
      const snapshot = snapshots[assistant.slot_id];
      const backendKey = (assistant.assistant_backend || snapshot?.conversation?.type || 'default').toLowerCase();
      const isAionrs = snapshot?.conversation?.type === 'aionrs' || backendKey === 'aionrs';
      const runtime = runtimeCatalog.find((agent) => agent.backend === backendKey || agent.id === backendKey);
      const runtimeModelInfo = buildAgentRuntimeModelInfo(runtime);
      const runtimeModeState = buildAgentRuntimeModeState(runtime);

      let models: TeamConfigModelOption[] = [];
      let currentModel: string | undefined;
      let modelOptionId = 'model';
      let modes: TeamConfigModeOption[] = [];
      let currentMode: string | undefined;
      let modeOptionId = 'mode';

      if (isAionrs) {
        models = [...providerModelOptions];
        const convModel =
          snapshot?.conversation && snapshot.conversation.type === 'aionrs' ? snapshot.conversation.model : undefined;
        if (convModel?.id && convModel?.use_model) {
          currentModel = `${convModel.id}::${convModel.use_model}`;
        } else if (assistant.model) {
          const matched = providerModelOptions.find((opt) => opt.modelId === assistant.model);
          currentModel = matched?.value ?? assistant.model;
        }
        if (currentModel && !models.some((m) => m.value === currentModel)) {
          models.unshift({
            value: currentModel,
            modelId: convModel?.use_model || assistant.model || currentModel,
            providerId: convModel?.id,
            label: convModel?.use_model || assistant.model || currentModel,
          });
        }
      } else {
        const liveModel = deriveSelectOption(snapshot?.configOptions, 'model');
        if (liveModel && liveModel.options.length > 0) {
          modelOptionId = liveModel.id;
          models = liveModel.options.map((opt) => ({
            value: opt.value,
            modelId: opt.value,
            label: opt.label || opt.value,
          }));
          currentModel = liveModel.currentValue ?? assistant.model ?? undefined;
        } else if (runtimeModelInfo?.available_models?.length) {
          models = runtimeModelInfo.available_models.map((m) => ({
            value: m.id,
            modelId: m.id,
            label: m.label || m.id,
          }));
          currentModel = assistant.model || runtimeModelInfo.current_model_id || undefined;
        } else if (assistant.model) {
          currentModel = assistant.model;
        }

        if (currentModel && !models.some((m) => m.value === currentModel)) {
          models = [
            {
              value: currentModel,
              modelId: currentModel,
              label: currentModel,
            },
            ...models,
          ];
        }

        const liveMode = deriveSelectOption(snapshot?.configOptions, 'mode');
        if (liveMode && liveMode.options.length > 0) {
          modeOptionId = liveMode.id;
          modes = liveMode.options.map((opt) => ({
            value: opt.value,
            label: opt.label || opt.value,
            description: opt.description ?? undefined,
          }));
          currentMode = liveMode.currentValue ?? team.session_mode ?? undefined;
        } else if (runtimeModeState.options.length > 0) {
          modes = runtimeModeState.options.map((opt) => ({
            value: opt.value,
            label: opt.label,
            description: opt.description,
          }));
          currentMode = team.session_mode || runtimeModeState.currentMode || undefined;
        } else if (team.session_mode) {
          currentMode = team.session_mode;
        }

        if (currentMode && modes.length > 0 && !modes.some((m) => m.value === currentMode)) {
          modes = [{ value: currentMode, label: currentMode }, ...modes];
        }
      }

      const warmupEntry = warmupRuntimeStatus?.get(assistant.slot_id);
      const isStarting = warmupEntry?.status === 'pending';

      return {
        id: assistant.slot_id,
        name: assistant.assistant_name || 'Assistant',
        isLeader: assistant.role === 'leader',
        backendKey,
        backendLabel: formatBackendLabel(backendKey),
        models,
        currentModel,
        modelOptionId,
        modes,
        currentMode,
        modeOptionId,
        disabled: isStarting,
        disabledReason: isStarting
          ? t('team.agentActions.disabled.initializing', { defaultValue: 'Teammate runtime is still starting' })
          : undefined,
      };
    });
  }, [assistants, snapshots, runtimeCatalog, providerModelOptions, team.session_mode, warmupRuntimeStatus, t]);

  const handleApply = useCallback(
    async (changes: TeamConfigMemberChange[]): Promise<TeamConfigApplyResult> => {
      const errors: Record<string, string> = {};
      let leaderSessionMode: string | undefined;
      const confirmed: TeamAssistant[] = [];

      for (const change of changes) {
        const assistant = assistants.find((a) => a.slot_id === change.id);
        if (!assistant || !assistant.conversation_id) continue;

        try {
          if (change.modelChanged) {
            const snapshot = snapshots[assistant.slot_id];
            const isAionrs = snapshot?.conversation?.type === 'aionrs' || assistant.assistant_backend === 'aionrs';
            if (isAionrs) {
              const providerId = change.model?.providerId;
              const modelId = change.model?.modelId || change.rawModelValue || '';
              const provider = providerId ? providerMap.get(providerId) : undefined;
              if (!provider || !modelId) {
                throw new Error(t('agent.config.failed', { defaultValue: 'Failed to update configuration' }));
              }
              const selected = { ...provider, use_model: modelId } as TProviderWithModel;
              const ok = await ipcBridge.conversation.update.invoke({
                id: assistant.conversation_id,
                updates: { model: selected },
              });
              if (!ok) {
                throw new Error(t('agent.config.failed', { defaultValue: 'Failed to update configuration' }));
              }
              await globalMutate(['team-conversation', assistant.conversation_id]);
            } else {
              const modelValue = change.model?.modelId || change.rawModelValue;
              if (modelValue) {
                await ipcBridge.team.setConfigOption.invoke({
                  team_id: team.id,
                  conversation_id: assistant.conversation_id,
                  option_id: change.modelOptionId || 'model',
                  value: modelValue,
                });
                await revalidateAcpConfigOptions(assistant.conversation_id);
              }
            }
            const model = change.model?.modelId || change.rawModelValue;
            if (team.mode === 'organization' && model) confirmed.push({ ...assistant, model });
          }

          if (change.modeChanged && change.mode) {
            await ipcBridge.team.setConfigOption.invoke({
              team_id: team.id,
              conversation_id: assistant.conversation_id,
              option_id: change.modeOptionId || 'mode',
              value: change.mode,
            });
            await revalidateAcpConfigOptions(assistant.conversation_id);
            if (assistant.role === 'leader') {
              leaderSessionMode = change.mode;
            }
          }
        } catch (error) {
          errors[change.id] = t(configErrorMessageKey(error));
        }
      }

      if (leaderSessionMode) {
        void ipcBridge.team.setSessionMode
          .invoke({ team_id: team.id, session_mode: leaderSessionMode })
          .catch(() => {});
      }

      if (confirmed.length) {
        const { syncTeamDefaults } = await import('@renderer/pages/organization/store/useOrgStore');
        const saved = await syncTeamDefaults(team.id, confirmed);
        for (const m of confirmed) if (!saved.has(m.slot_id)) errors[m.slot_id] = t('common.saveFailed');
      }
      await globalMutate(`team/${team.id}`);
      return { errors };
    },
    [assistants, snapshots, providerMap, team.id, team.mode, globalMutate, t]
  );

  return (
    <TeamConfigModal
      visible={visible}
      teamName={team.name}
      members={memberEntries}
      loading={loading}
      onCancel={onClose}
      onApply={handleApply}
    />
  );
};

export default TeamPageConfigModal;
