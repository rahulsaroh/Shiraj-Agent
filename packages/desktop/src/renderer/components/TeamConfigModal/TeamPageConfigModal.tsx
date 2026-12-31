/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSWRConfig } from 'swr';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { assistantRuntimeKey } from '@/common/types/agent/assistantTypes';
import { getBaseAssistantId, isBareAssistant } from '@/common/team/assistantRuntimeResolver';
import { resolveSessionModeForAgent, resolveTeamSessionMode } from '@/common/team/teamSessionMode';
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
import { useConversationAssistants } from '@/renderer/pages/conversation/hooks/useConversationAssistants';
import { getConversationOrNull, refreshConversationCache } from '@/renderer/pages/conversation/utils/conversationCache';
import { resolveDefaultTeamAgentModel } from '@/renderer/pages/team/components/teamCreateModelResolver';
import type { TeamLeaderProfile } from '@/renderer/pages/team/hooks/useTeamBackupLeader';
import { buildAgentRuntimeModeState, buildAgentRuntimeModelInfo } from '@/renderer/utils/model/agentRuntimeCatalog';
import { resolveAssistantName } from '@/renderer/utils/model/assistantDisplay';
import { TeamConfigModal } from './TeamConfigModal';
import { formatBackendLabel } from './teamConfigUtils';
import type {
  TeamConfigApplyResult,
  TeamConfigCliOption,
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
  proposal?: string;
  team: TTeam;
  assistants: TeamAssistant[];
  warmupRuntimeStatus?: ReadonlyMap<string, WarmupStatusEntry>;
  onSwitchLeader?: (nextLeader: TeamLeaderProfile) => Promise<void>;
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
  proposal,
  team,
  assistants,
  warmupRuntimeStatus,
  onSwitchLeader: _onSwitchLeader,
  onClose,
}) => {
  const { t, i18n } = useTranslation();
  const { mutate: globalMutate } = useSWRConfig();
  const { presetAssistants } = useConversationAssistants();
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

  const baseCliOptions = useMemo<TeamConfigCliOption[]>(() => {
    const cliOnly = presetAssistants.filter((a) => a.source === 'generated');
    const source = cliOnly.length > 0 ? cliOnly : presetAssistants;
    const byKey = new Map<string, TeamConfigCliOption>();
    for (const a of source) {
      const backendKey = assistantRuntimeKey(a).trim().toLowerCase();
      if (!backendKey || byKey.has(backendKey)) continue;
      const runtime = runtimeCatalog.find(
        (agent) => (a.agent_id && agent.id === a.agent_id) || agent.backend === backendKey || agent.id === backendKey
      );
      const runtimeModelInfo = buildAgentRuntimeModelInfo(runtime);
      const runtimeModeState = buildAgentRuntimeModeState(runtime);
      const models: TeamConfigModelOption[] =
        backendKey === 'aionrs'
          ? providerModelOptions
          : (runtimeModelInfo?.available_models?.map((m) => ({
              value: m.id,
              modelId: m.id,
              label: m.label || m.id,
            })) ?? (a.models ?? []).map((id) => ({ value: id, modelId: id, label: id })));
      const modes: TeamConfigModeOption[] = runtimeModeState.options.map((opt) => ({
        value: opt.value,
        label: opt.label,
        description: opt.description,
      }));
      byKey.set(backendKey, {
        value: backendKey,
        label: resolveAssistantName(a, i18n.language) || formatBackendLabel(backendKey),
        assistantId: a.id,
        agentId: a.agent_id || runtime?.id,
        isGeneratedCli: a.source === 'generated',
        models,
        modes,
      });
    }
    return Array.from(byKey.values());
  }, [presetAssistants, runtimeCatalog, providerModelOptions, i18n.language]);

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
      const cliOptions: TeamConfigCliOption[] = baseCliOptions.some((opt) => opt.value === backendKey)
        ? baseCliOptions
        : [
            {
              value: backendKey,
              label: formatBackendLabel(backendKey),
              assistantId: assistant.assistant_id,
              models,
              modes,
            },
            ...baseCliOptions,
          ];

      return {
        id: assistant.slot_id,
        name: assistant.assistant_name || 'Assistant',
        isLeader: assistant.role === 'leader',
        backendKey,
        backendLabel: formatBackendLabel(backendKey),
        cliOptions,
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
  }, [
    assistants,
    snapshots,
    runtimeCatalog,
    providerModelOptions,
    baseCliOptions,
    team.session_mode,
    warmupRuntimeStatus,
    t,
  ]);

  const handleApply = useCallback(
    async (changes: TeamConfigMemberChange[]): Promise<TeamConfigApplyResult> => {
      const errors: Record<string, string> = {};
      let leaderSessionMode: string | undefined;
      const confirmed: TeamAssistant[] = [];
      const setProvider = async (conversationId: string, providerId?: string, model?: string) => {
        const provider = providerId ? providerMap.get(providerId) : undefined;
        if (!conversationId || !provider || !model) throw new Error(t('agent.config.failed'));
        const selected = { ...provider, use_model: model } as TProviderWithModel;
        const ok = await ipcBridge.conversation.update.invoke({ id: conversationId, updates: { model: selected } });
        if (!ok) throw new Error(t('agent.config.failed'));
        await globalMutate(['team-conversation', conversationId]);
      };

      const pendingCliChanges: Array<{
        change: TeamConfigMemberChange;
        assistant: TeamAssistant;
        nextAssistantId: string;
        nextCliValue: string;
        resolvedModel: string;
        providerId?: string;
      }> = [];
      const nonCliChanges: Array<{ change: TeamConfigMemberChange; assistant: TeamAssistant }> = [];

      for (const change of changes) {
        const assistant = assistants.find((a) => a.slot_id === change.id);
        if (!assistant || !assistant.conversation_id) {
          errors[change.id] = t('agent.config.failed');
          continue;
        }
        if (change.cliChanged && change.nextCli) {
          try {
            let nextAssistantId = change.nextCli.assistantId || assistant.assistant_id;
            const baseAssistantId = assistant.assistant_id
              ? getBaseAssistantId({ id: assistant.assistant_id })
              : undefined;
            const shouldBindSpecialistRuntime =
              Boolean(baseAssistantId && !isBareAssistant({ id: baseAssistantId })) &&
              change.nextCli.isGeneratedCli === true &&
              Boolean(change.nextCli.agentId);
            if (shouldBindSpecialistRuntime && baseAssistantId && change.nextCli.agentId) {
              const resolveFn =
                typeof window !== 'undefined' ? window.electronAPI?.assistantResolveForRuntime : undefined;
              if (typeof resolveFn === 'function') {
                const resolved = await resolveFn({
                  assistantId: baseAssistantId,
                  targetAgentId: change.nextCli.agentId,
                }).catch((): null => null);
                if (resolved?.success && resolved.data?.assistantId) {
                  nextAssistantId = resolved.data.assistantId;
                }
              }
            }
            const resolvedModel =
              change.model?.modelId ||
              change.rawModelValue ||
              (await resolveDefaultTeamAgentModel({
                assistant_id: nextAssistantId,
                assistant_backend: change.nextCli.value,
              }));
            pendingCliChanges.push({
              change,
              assistant,
              nextAssistantId,
              nextCliValue: change.nextCli.value,
              resolvedModel,
              providerId: change.model?.providerId,
            });
          } catch (error) {
            errors[change.id] = t(configErrorMessageKey(error));
          }
        } else {
          nonCliChanges.push({ change, assistant });
        }
      }

      if (pendingCliChanges.length > 0) {
        try {
          await ipcBridge.team.changeMemberClis.invoke({
            id: team.id,
            changes: pendingCliChanges.map((item) => ({
              slotId: item.assistant.slot_id,
              from: item.assistant.assistant_backend,
              cli: item.nextCliValue,
              model: item.resolvedModel,
              assistantId: item.nextAssistantId,
              providerId: item.providerId,
            })),
          });
          await Promise.all(
            pendingCliChanges.flatMap((item) => [
              globalMutate(['team-conversation', item.assistant.conversation_id]),
              refreshConversationCache(item.assistant.conversation_id).catch(() => {}),
            ])
          );
          await ipcBridge.team.ensureSession.invoke({ team_id: team.id }).catch(() => {});
          for (const item of pendingCliChanges) {
            await revalidateAcpConfigOptions(item.assistant.conversation_id).catch(() => {});
            if (team.mode === 'organization') {
              confirmed.push({
                ...item.assistant,
                assistant_id: item.nextAssistantId,
                assistant_backend: item.nextCliValue,
                model: item.resolvedModel,
              });
            }
            if (item.change.modeChanged && item.change.mode && item.nextCliValue !== 'aionrs') {
              try {
                const modeValue = resolveSessionModeForAgent(item.change.mode, {
                  assistant_backend: item.nextCliValue,
                });
                await ipcBridge.team.setConfigOption.invoke({
                  team_id: team.id,
                  conversation_id: item.assistant.conversation_id,
                  option_id: item.change.modeOptionId || 'mode',
                  value: modeValue,
                });
                await revalidateAcpConfigOptions(item.assistant.conversation_id);
                if (item.assistant.role === 'leader') {
                  leaderSessionMode = modeValue;
                }
              } catch (error) {
                errors[item.change.id] = t(configErrorMessageKey(error));
              }
            }
          }
        } catch (error) {
          const message = t(configErrorMessageKey(error));
          for (const item of pendingCliChanges) {
            errors[item.change.id] = message;
          }
        }
      }

      for (const { change, assistant } of nonCliChanges) {
        try {
          if (change.modelChanged) {
            const snapshot = snapshots[assistant.slot_id];
            const isAionrs = snapshot?.conversation?.type === 'aionrs' || assistant.assistant_backend === 'aionrs';
            if (isAionrs) {
              await setProvider(assistant.conversation_id, change.model?.providerId, change.model?.modelId);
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
            if (model && assistant.model !== model) {
              await ipcBridge.team.updateAgentModel.invoke({
                team_id: team.id,
                slot_id: assistant.slot_id,
                model_id: model,
              });
            }
            if (team.mode === 'organization' && model) confirmed.push({ ...assistant, model });
          }

          if (change.modeChanged && change.mode) {
            const snapshot = snapshots[assistant.slot_id];
            const liveMode = deriveSelectOption(snapshot?.configOptions, 'mode');
            const modeValue = resolveSessionModeForAgent(change.mode, {
              assistant_backend: assistant.assistant_backend,
              available_modes: liveMode?.options?.map((o) => o.value),
            });
            await ipcBridge.team.setConfigOption.invoke({
              team_id: team.id,
              conversation_id: assistant.conversation_id,
              option_id: change.modeOptionId || 'mode',
              value: modeValue,
            });
            await revalidateAcpConfigOptions(assistant.conversation_id);
            if (assistant.role === 'leader') {
              leaderSessionMode = modeValue;
            }
          }
        } catch (error) {
          errors[change.id] = t(configErrorMessageKey(error));
        }
      }

      if (leaderSessionMode) {
        const teamSessionMode = resolveTeamSessionMode(leaderSessionMode, assistants);
        void ipcBridge.team.setSessionMode.invoke({ team_id: team.id, session_mode: teamSessionMode }).catch(() => {});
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
      proposal={proposal}
      teamName={team.name}
      members={memberEntries}
      loading={loading}
      onCancel={onClose}
      onApply={handleApply}
    />
  );
};

export default TeamPageConfigModal;
