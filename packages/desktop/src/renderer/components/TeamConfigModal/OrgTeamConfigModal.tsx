/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { AcpConfigOptionDto } from '@/common/types/platform/acpTypes';
import type { OrgAgentMember, OrgAgentModelConfig, OrgConversation, OrgTeamNode } from '@/types/organization';
import { deriveSelectOption, revalidateAcpConfigOptions } from '@/renderer/hooks/agent/useAcpConfigOptions';
import { useManagedAgentRuntimeCatalog } from '@/renderer/hooks/agent/useManagedAgents';
import { useModelProviderList } from '@/renderer/hooks/agent/useModelProviderList';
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

type OrgTeamConfigModalProps = {
  visible: boolean;
  team: OrgTeamNode;
  members: OrgAgentMember[];
  getMemberConversation: (member: OrgAgentMember) => OrgConversation | undefined;
  onApplyModel: (
    member: OrgAgentMember,
    conversation: OrgConversation | undefined,
    model: OrgAgentModelConfig
  ) => Promise<void>;
  onApplySessionMode: (
    member: OrgAgentMember,
    conversation: OrgConversation | undefined,
    mode: string,
    modeOptionId?: string
  ) => Promise<void>;
  onClose: () => void;
};

const FALLBACK_PERMISSION_MODES: TeamConfigModeOption[] = [
  { value: 'default', label: 'Default' },
  { value: 'read-only', label: 'Read Only' },
  { value: 'auto_edit', label: 'Auto Edit' },
  { value: 'yolo', label: 'YOLO' },
];

function resolveOrgMemberBackendKey(member: OrgAgentMember): string {
  const backend = member.assistant_backend?.trim().toLowerCase();
  if (backend && backend !== 'acp') return backend;
  const engine = member.executionEngine?.trim().toLowerCase();
  if (engine && engine !== 'settings') return engine;
  return 'settings';
}

/**
 * Organization team chat adapter for TeamConfigModal.
 */
export const OrgTeamConfigModal: React.FC<OrgTeamConfigModalProps> = ({
  visible,
  team,
  members,
  getMemberConversation,
  onApplyModel,
  onApplySessionMode,
  onClose,
}) => {
  const { t } = useTranslation();
  const runtimeCatalog = useManagedAgentRuntimeCatalog();
  const { providers, getAvailableModels, formatModelLabel } = useModelProviderList();
  const [loading, setLoading] = useState(false);
  const [liveConfigByMemberId, setLiveConfigByMemberId] = useState<Record<string, AcpConfigOptionDto[] | null>>({});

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

    const loadLiveOptions = async () => {
      const results = await Promise.all(
        members.map(async (member): Promise<[string, AcpConfigOptionDto[] | null]> => {
          const conv = getMemberConversation(member);
          const backendConvId = conv?.backendConversationId;
          const backendKey = resolveOrgMemberBackendKey(member);
          if (!backendConvId || backendKey === 'settings' || backendKey === 'aionrs') {
            return [member.id, null];
          }
          try {
            if (!team.backendTeamId) {
              return [member.id, null];
            }
            const response = await ipcBridge.team.getConfigOptions.invoke({
              team_id: team.backendTeamId,
              conversation_id: backendConvId,
            });
            return [member.id, response?.config_options ?? null];
          } catch {
            return [member.id, null];
          }
        })
      );
      if (!cancelled) {
        setLiveConfigByMemberId(Object.fromEntries(results));
        setLoading(false);
      }
    };

    void loadLiveOptions();
    return () => {
      cancelled = true;
    };
  }, [visible, members, team.backendTeamId, getMemberConversation]);

  const memberEntries = useMemo<TeamConfigMemberEntry[]>(() => {
    return members.map((member) => {
      const isLeader = member.id === team.teamLeadAgent.id;
      const isHr = member.id === team.hrCoordinatorAgent?.id;
      const roleLabel = isLeader ? 'LEAD' : isHr ? 'HR' : member.title || member.role || 'SPEC';
      const backendKey = resolveOrgMemberBackendKey(member);
      const isProviderBacked = backendKey === 'settings' || backendKey === 'aionrs';
      const runtime = runtimeCatalog.find((agent) => agent.backend === backendKey || agent.id === backendKey);
      const runtimeModelInfo = buildAgentRuntimeModelInfo(runtime);
      const runtimeModeState = buildAgentRuntimeModeState(runtime);
      const liveConfig = liveConfigByMemberId[member.id];

      let models: TeamConfigModelOption[] = [];
      let currentModel: string | undefined;
      let modelOptionId = 'model';
      let modes: TeamConfigModeOption[] = [];
      let currentMode: string | undefined;
      let modeOptionId = 'mode';

      if (isProviderBacked) {
        models = [...providerModelOptions];
        if (member.model?.modelId) {
          if (member.model.providerId) {
            currentModel = `${member.model.providerId}::${member.model.modelId}`;
          } else {
            const matched = providerModelOptions.find((m) => m.modelId === member.model?.modelId);
            currentModel = matched?.value ?? member.model.modelId;
          }
        }
        if (currentModel && !models.some((m) => m.value === currentModel)) {
          models.unshift({
            value: currentModel,
            modelId: member.model?.modelId || currentModel,
            providerId: member.model?.providerId,
            label: member.model?.modelName || member.model?.modelId || currentModel,
          });
        }
        modes = FALLBACK_PERMISSION_MODES;
        currentMode = member.sessionMode || 'default';
      } else {
        const liveModel = deriveSelectOption(liveConfig, 'model');
        if (liveModel && liveModel.options.length > 0) {
          modelOptionId = liveModel.id;
          models = liveModel.options.map((opt) => ({
            value: opt.value,
            modelId: opt.value,
            label: opt.label || opt.value,
          }));
          currentModel = liveModel.currentValue ?? member.model?.modelId ?? undefined;
        } else if (runtimeModelInfo?.available_models?.length) {
          models = runtimeModelInfo.available_models.map((m) => ({
            value: m.id,
            modelId: m.id,
            label: m.label || m.id,
          }));
          currentModel = member.model?.modelId || runtimeModelInfo.current_model_id || undefined;
        } else {
          models = [...providerModelOptions];
          if (member.model?.modelId) {
            currentModel = member.model.providerId
              ? `${member.model.providerId}::${member.model.modelId}`
              : (providerModelOptions.find((m) => m.modelId === member.model?.modelId)?.value ?? member.model.modelId);
          }
        }

        if (currentModel && !models.some((m) => m.value === currentModel)) {
          models = [
            {
              value: currentModel,
              modelId: member.model?.modelId || currentModel,
              providerId: member.model?.providerId,
              label: member.model?.modelName || member.model?.modelId || currentModel,
            },
            ...models,
          ];
        }

        const liveMode = deriveSelectOption(liveConfig, 'mode');
        if (liveMode && liveMode.options.length > 0) {
          modeOptionId = liveMode.id;
          modes = liveMode.options.map((opt) => ({
            value: opt.value,
            label: opt.label || opt.value,
            description: opt.description ?? undefined,
          }));
          currentMode = liveMode.currentValue ?? member.sessionMode ?? undefined;
        } else if (runtimeModeState.options.length > 0) {
          modes = runtimeModeState.options.map((opt) => ({
            value: opt.value,
            label: opt.label,
            description: opt.description,
          }));
          currentMode = member.sessionMode || runtimeModeState.currentMode || undefined;
        } else {
          modes = FALLBACK_PERMISSION_MODES;
          currentMode = member.sessionMode || 'default';
        }
      }

      if (currentMode && !modes.some((m) => m.value === currentMode)) {
        modes = [{ value: currentMode, label: currentMode }, ...modes];
      }

      return {
        id: member.id,
        name: member.name,
        roleLabel,
        isLeader,
        backendKey,
        backendLabel: formatBackendLabel(backendKey),
        models,
        currentModel,
        modelOptionId,
        modes,
        currentMode,
        modeOptionId,
      };
    });
  }, [
    members,
    team.teamLeadAgent.id,
    team.hrCoordinatorAgent?.id,
    runtimeCatalog,
    providerModelOptions,
    liveConfigByMemberId,
  ]);

  const handleApply = useCallback(
    async (changes: TeamConfigMemberChange[]): Promise<TeamConfigApplyResult> => {
      const errors: Record<string, string> = {};

      for (const change of changes) {
        const member = members.find((m) => m.id === change.id);
        if (!member) continue;
        const conv = getMemberConversation(member);

        try {
          if (change.modelChanged) {
            const nextModel: OrgAgentModelConfig = {
              providerId: change.model?.providerId,
              modelId: change.model?.modelId || change.rawModelValue || '',
              modelName: change.model?.label || change.model?.modelId || change.rawModelValue,
            };
            if (nextModel.modelId) {
              await onApplyModel(member, conv, nextModel);
              if (conv?.backendConversationId) {
                await revalidateAcpConfigOptions(conv.backendConversationId);
              }
            }
          }

          if (change.modeChanged && change.mode) {
            await onApplySessionMode(member, conv, change.mode, change.modeOptionId);
            if (conv?.backendConversationId) {
              await revalidateAcpConfigOptions(conv.backendConversationId);
            }
          }
        } catch (error) {
          errors[change.id] =
            error instanceof Error
              ? error.message
              : t('agent.config.failed', { defaultValue: 'Failed to update configuration' });
        }
      }

      return { errors };
    },
    [members, getMemberConversation, onApplyModel, onApplySessionMode, t]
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

export default OrgTeamConfigModal;
