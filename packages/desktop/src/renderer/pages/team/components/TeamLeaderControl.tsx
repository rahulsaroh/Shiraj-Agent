/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Dropdown, Menu, Message, Modal, Select, Tag, Tooltip } from '@arco-design/web-react';
import { Crown, Switch } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { assistantRuntimeKey } from '@/common/types/agent/assistantTypes';
import { getBaseAssistantId, isRuntimeVariantAssistant } from '@/common/team/assistantRuntimeResolver';
import type { TeamAssistant, TTeam } from '@/common/types/team/teamTypes';
import { ProviderModelSelect } from '@/renderer/components/agent/runtimeSelectorOptions/ProviderModelSelect';
import { useManagedAgentRuntimeCatalog } from '@/renderer/hooks/agent/useManagedAgents';
import { useModelProviderList } from '@/renderer/hooks/agent/useModelProviderList';
import { useConversationAssistants } from '@/renderer/pages/conversation/hooks/useConversationAssistants';
import { buildAgentRuntimeModelInfo } from '@/renderer/utils/model/agentRuntimeCatalog';
import { resolveAssistantName } from '@/renderer/utils/model/assistantDisplay';
import { OrgCliSelector } from '@/renderer/pages/organization/components/OrgModelSelector';
import { type TeamLeaderProfile, useTeamCliSwitchState } from '../hooks/useTeamBackupLeader';

type Props = {
  team: TTeam;
  backupLeader: TeamLeaderProfile | null;
  onSetBackupLeader: (profile: TeamLeaderProfile | null) => void;
  onSwitchLeader: (nextLeader: TeamLeaderProfile) => Promise<void>;
  composer?: boolean;
  disabled?: boolean;
};

type TeammateCliControlProps = {
  team: TTeam;
  assistant: TeamAssistant;
  onSwitchTeammate: (assistant: TeamAssistant, nextProfile: TeamLeaderProfile) => Promise<void>;
  disabled?: boolean;
};

type ModalMode = 'switch' | 'backup' | null;

type LeaderModelOption = {
  value: string;
  label: string;
  group?: string;
  providerId?: string;
};

type TeamCliOption = {
  id: string;
  agentId?: string;
  backend: string;
  source?: string;
  label: string;
  models: LeaderModelOption[];
};

function useTeamCliOptions() {
  const { i18n } = useTranslation();
  const { presetAssistants } = useConversationAssistants();
  const runtimeCatalog = useManagedAgentRuntimeCatalog();
  const { providers: allProviders, getAvailableModels, formatModelLabel } = useModelProviderList();

  const aionrsModels = useMemo<LeaderModelOption[]>(() => {
    const items: LeaderModelOption[] = [];
    for (const provider of allProviders ?? []) {
      if (provider.platform?.toLowerCase().includes('gemini-with-google-auth')) continue;
      for (const modelName of getAvailableModels(provider)) {
        items.push({
          value: modelName,
          providerId: provider.id,
          group: provider.name || provider.platform || provider.id,
          label: formatModelLabel ? formatModelLabel(provider, modelName) : modelName,
        });
      }
    }
    return items;
  }, [allProviders, getAvailableModels, formatModelLabel]);

  const cliOptions = useMemo<TeamCliOption[]>(() => {
    const visible = presetAssistants.filter((a) => a.enabled !== false && !isRuntimeVariantAssistant(a));
    return visible.map((a) => {
      const backend = assistantRuntimeKey(a);
      const runtime = runtimeCatalog.find(
        (agent) => (a.agent_id && agent.id === a.agent_id) || agent.backend === backend || agent.id === backend
      );
      const runtimeModelInfo = buildAgentRuntimeModelInfo(runtime);
      const models: LeaderModelOption[] =
        backend === 'aionrs'
          ? aionrsModels
          : (runtimeModelInfo?.available_models?.map((m) => ({ value: m.id, label: m.label || m.id })) ??
            (a.models ?? []).map((id) => ({ value: id, label: id })));
      return {
        id: a.id,
        agentId: a.agent_id || runtime?.id,
        backend,
        source: a.source,
        label: resolveAssistantName(a, i18n.language) || a.name || a.id,
        models,
      };
    });
  }, [presetAssistants, runtimeCatalog, aionrsModels, i18n.language]);

  const cliAgentOptions = useMemo(() => cliOptions.filter((opt) => opt.source === 'generated'), [cliOptions]);
  const specialistOptions = useMemo(() => cliOptions.filter((opt) => opt.source !== 'generated'), [cliOptions]);

  return { cliOptions, cliAgentOptions, specialistOptions };
}

function resolveCurrentCliAssistantId(
  cliOptions: readonly TeamCliOption[],
  assistantId?: string,
  assistantBackend?: string
): string | undefined {
  if (assistantId && cliOptions.some((opt) => opt.id === assistantId)) {
    return assistantId;
  }
  const normalizedBackend = assistantBackend?.trim().toLowerCase();
  if (normalizedBackend) {
    const generatedMatch = cliOptions.find(
      (opt) => opt.source === 'generated' && opt.backend.trim().toLowerCase() === normalizedBackend
    );
    if (generatedMatch) return generatedMatch.id;
    const anyBackendMatch = cliOptions.find((opt) => opt.backend.trim().toLowerCase() === normalizedBackend);
    if (anyBackendMatch) return anyBackendMatch.id;
  }
  if (assistantId) {
    const baseId = getBaseAssistantId({ id: assistantId });
    if (cliOptions.some((opt) => opt.id === baseId)) {
      return baseId;
    }
  }
  return assistantId;
}

export const TeamLeaderControl: React.FC<Props> = ({
  team,
  backupLeader,
  onSetBackupLeader,
  onSwitchLeader,
  composer = false,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const { cliOptions, cliAgentOptions, specialistOptions } = useTeamCliOptions();
  const [modalMode, setModalMode] = useState<ModalMode>(null);
  const [selectedAssistantId, setSelectedAssistantId] = useState<string | undefined>(undefined);
  const [selectedModel, setSelectedModel] = useState<string | undefined>(undefined);
  const [selectedProviderId, setSelectedProviderId] = useState<string | undefined>(undefined);
  const leaderSwitchState = useTeamCliSwitchState(team.id);
  const isSwitching = leaderSwitchState?.status === 'switching';

  const selectedOption = useMemo(
    () => cliOptions.find((opt) => opt.id === selectedAssistantId),
    [cliOptions, selectedAssistantId]
  );

  const primaryLeader = useMemo(() => team.assistants.find((a) => a.role === 'leader'), [team.assistants]);
  const currentLeaderAssistantId = useMemo(
    () =>
      resolveCurrentCliAssistantId(
        cliOptions,
        primaryLeader?.assistant_id ?? team.leader_assistant_id,
        primaryLeader?.assistant_backend
      ),
    [cliOptions, primaryLeader?.assistant_backend, primaryLeader?.assistant_id, team.leader_assistant_id]
  );

  const openModal = (mode: Exclude<ModalMode, null>, assistantId?: string) => {
    if (assistantId && !cliOptions.some((option) => option.id === assistantId)) return;
    setModalMode(mode);
    if (mode === 'backup' && backupLeader) {
      setSelectedAssistantId(backupLeader.assistantId);
      setSelectedModel(backupLeader.model);
      setSelectedProviderId(backupLeader.providerId);
    } else {
      const primaryBaseId = primaryLeader?.assistant_id
        ? getBaseAssistantId({ id: primaryLeader.assistant_id })
        : undefined;
      const fallback =
        cliOptions.find((opt) => opt.id === assistantId) ??
        cliOptions.find(
          (opt) =>
            opt.id !== primaryLeader?.assistant_id && opt.id !== primaryBaseId && opt.id !== currentLeaderAssistantId
        ) ??
        cliOptions[0];
      setSelectedAssistantId(fallback?.id);
      setSelectedModel(undefined);
      setSelectedProviderId(undefined);
    }
  };

  const handleConfirm = async () => {
    if (disabled) return;
    if (!selectedOption) {
      Message.warning('Select a CLI for the team leader.');
      return;
    }
    const profile: TeamLeaderProfile = {
      assistantId: selectedOption.id,
      agentId: selectedOption.agentId,
      isGeneratedCli: selectedOption.source === 'generated',
      backend: selectedOption.backend,
      model: selectedModel || undefined,
      providerId: selectedProviderId || undefined,
      label: selectedModel ? `${selectedOption.label} (${selectedModel})` : selectedOption.label,
    };
    if (modalMode === 'backup') {
      onSetBackupLeader(profile);
      Message.success(`Backup leader set to ${profile.label}.`);
      setModalMode(null);
      return;
    }
    setModalMode(null);
    void onSwitchLeader(profile);
  };

  const menu = (
    <Menu>
      <Menu.Item key='switch-leader' onClick={() => openModal('switch')}>
        <span className='flex items-center gap-6px'>
          <Switch size={13} theme='outline' />
          Switch Team Leader...
        </span>
      </Menu.Item>
      <Menu.Item key='set-backup' onClick={() => openModal('backup')}>
        <span className='flex items-center gap-6px'>
          <Crown size={13} theme='outline' />
          {backupLeader ? `Change Backup Leader (${backupLeader.label})` : 'Add Backup Leader (Quota Failover)...'}
        </span>
      </Menu.Item>
      {backupLeader && (
        <Menu.Item
          key='switch-to-backup'
          onClick={() => {
            void onSwitchLeader(backupLeader).catch((error: unknown) => {
              Message.error(
                `Failed to switch to backup leader: ${error instanceof Error ? error.message : String(error)}`
              );
            });
          }}
        >
          <span className='flex items-center gap-6px'>
            <Switch size={13} theme='outline' />
            Promote Backup Now ({backupLeader.label})
          </span>
        </Menu.Item>
      )}
      {backupLeader && (
        <Menu.Item
          key='clear-backup'
          onClick={() => {
            onSetBackupLeader(null);
            Message.info('Backup leader cleared.');
          }}
        >
          Remove Backup Leader
        </Menu.Item>
      )}
    </Menu>
  );

  return (
    <>
      {composer ? (
        <OrgCliSelector
          allowDefault={false}
          currentAssistantId={currentLeaderAssistantId}
          className='sendbox-model-btn'
          disabled={disabled || isSwitching}
          onSelectAssistant={(id) => {
            if (id && id !== currentLeaderAssistantId) openModal('switch', id);
          }}
        />
      ) : (
        <Dropdown droplist={menu} trigger='click' position='br' disabled={disabled || isSwitching}>
          <Tooltip
            content={
              backupLeader
                ? `Backup leader for quota failover: ${backupLeader.label}`
                : 'Switch team leader or configure a backup leader for quota failover'
            }
          >
            <Button
              size='small'
              type='secondary'
              disabled={disabled || isSwitching}
              icon={<Crown size={13} theme='outline' />}
              aria-label='Team leader options'
            >
              {backupLeader ? (
                <Tag size='small' color='arcoblue' className='!m-0 !px-4px !text-[11px]'>
                  Backup
                </Tag>
              ) : (
                'Leader'
              )}
            </Button>
          </Tooltip>
        </Dropdown>
      )}

      <Modal
        visible={Boolean(modalMode)}
        title={modalMode === 'backup' ? 'Set Backup Team Leader' : 'Switch Team Leader'}
        okText={modalMode === 'backup' ? 'Save Backup Leader' : 'Switch Leader'}
        okButtonProps={{ disabled: disabled || isSwitching }}
        onOk={() => void handleConfirm()}
        onCancel={() => setModalMode(null)}
        unmountOnExit
      >
        <div className='flex flex-col gap-12px'>
          <div className='text-13px text-t-secondary'>
            {modalMode === 'backup'
              ? 'If the primary leader hits a quota or rate limit, this backup leader automatically takes over in the current chat with all teammates preserved.'
              : 'Switches the team leader CLI/model in the current chat while preserving chat history and teammates.'}
          </div>
          <div className='flex flex-col gap-4px'>
            <span className='text-12px font-medium text-t-primary'>CLI / Assistant</span>
            <Select
              value={selectedAssistantId}
              placeholder={t('team.leader.selectCliPlaceholder', { defaultValue: 'Select CLI or Assistant' })}
              onChange={(val) => {
                const nextId = String(val);
                setSelectedAssistantId(nextId);
                setSelectedModel(undefined);
                setSelectedProviderId(undefined);
              }}
            >
              {cliAgentOptions.length > 0 && (
                <Select.OptGroup label={t('team.selector.groupCliAgents', { defaultValue: 'CLI / Coding Agents' })}>
                  {cliAgentOptions.map((opt) => (
                    <Select.Option key={opt.id} value={opt.id}>
                      {opt.label}
                    </Select.Option>
                  ))}
                </Select.OptGroup>
              )}
              {specialistOptions.length > 0 && (
                <Select.OptGroup
                  label={t('team.selector.groupAssistants', { defaultValue: 'Built-in & Custom Assistants' })}
                >
                  {specialistOptions.map((opt) => (
                    <Select.Option key={opt.id} value={opt.id}>
                      {opt.label}
                    </Select.Option>
                  ))}
                </Select.OptGroup>
              )}
            </Select>
          </div>
          {selectedOption && selectedOption.models.length > 0 && (
            <div className='flex flex-col gap-4px'>
              <span className='text-12px font-medium text-t-primary'>Model (optional)</span>
              <ProviderModelSelect
                allowClear
                value={selectedModel}
                providerId={selectedProviderId}
                placeholder='Default model'
                onChange={(val, providerId) => {
                  setSelectedModel(val ? String(val) : undefined);
                  setSelectedProviderId(providerId);
                }}
                models={selectedOption.models}
              />
            </div>
          )}
        </div>
      </Modal>
    </>
  );
};

export const TeamMemberCliControl: React.FC<TeammateCliControlProps> = ({
  team,
  assistant,
  onSwitchTeammate,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const { cliOptions, cliAgentOptions, specialistOptions } = useTeamCliOptions();
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedAssistantId, setSelectedAssistantId] = useState<string | undefined>(undefined);
  const [selectedModel, setSelectedModel] = useState<string | undefined>(undefined);
  const [selectedProviderId, setSelectedProviderId] = useState<string | undefined>(undefined);
  const memberSwitchState = useTeamCliSwitchState(team.id, assistant.slot_id);
  const isSwitching = memberSwitchState?.status === 'switching';

  const currentAssistantId = useMemo(
    () => resolveCurrentCliAssistantId(cliOptions, assistant.assistant_id, assistant.assistant_backend),
    [cliOptions, assistant.assistant_backend, assistant.assistant_id]
  );

  const selectedOption = useMemo(
    () => cliOptions.find((opt) => opt.id === selectedAssistantId),
    [cliOptions, selectedAssistantId]
  );

  const openModal = (assistantId?: string) => {
    if (assistantId && !cliOptions.some((option) => option.id === assistantId)) return;
    const baseId = assistant.assistant_id ? getBaseAssistantId({ id: assistant.assistant_id }) : undefined;
    const fallback =
      cliOptions.find((opt) => opt.id === assistantId) ??
      cliOptions.find(
        (opt) => opt.id !== assistant.assistant_id && opt.id !== baseId && opt.id !== currentAssistantId
      ) ??
      cliOptions[0];
    setSelectedAssistantId(fallback?.id);
    setSelectedModel(undefined);
    setSelectedProviderId(undefined);
    setModalOpen(true);
  };

  const handleConfirm = async () => {
    if (disabled || isSwitching) return;
    if (!selectedOption) {
      Message.warning(t('team.teammate.selectCliWarning', { defaultValue: 'Select a CLI for this teammate.' }));
      return;
    }
    const profile: TeamLeaderProfile = {
      assistantId: selectedOption.id,
      agentId: selectedOption.agentId,
      isGeneratedCli: selectedOption.source === 'generated',
      backend: selectedOption.backend,
      model: selectedModel || undefined,
      providerId: selectedProviderId || undefined,
      label: selectedModel ? `${selectedOption.label} (${selectedModel})` : selectedOption.label,
    };
    setModalOpen(false);
    void onSwitchTeammate(assistant, profile);
  };

  return (
    <>
      <OrgCliSelector
        allowDefault={false}
        currentAssistantId={currentAssistantId}
        className='sendbox-model-btn'
        disabled={disabled || isSwitching}
        onSelectAssistant={(id) => {
          if (id && id !== currentAssistantId) openModal(id);
        }}
      />

      <Modal
        visible={modalOpen}
        title={t('team.teammate.switchCliTitle', {
          name: assistant.assistant_name,
          defaultValue: 'Switch CLI — {{name}}',
        })}
        okText={t('team.teammate.switchCliConfirm', { defaultValue: 'Switch CLI' })}
        okButtonProps={{ disabled: disabled || isSwitching }}
        onOk={() => void handleConfirm()}
        onCancel={() => setModalOpen(false)}
        unmountOnExit
      >
        <div className='flex flex-col gap-12px'>
          <div className='text-13px text-t-secondary'>
            {t('team.teammate.switchCliDescription', {
              name: assistant.assistant_name,
              defaultValue:
                'Switches {{name}} to the selected CLI/model in the current chat while preserving chat history and the rest of the team.',
            })}
          </div>
          <div className='flex flex-col gap-4px'>
            <span className='text-12px font-medium text-t-primary'>CLI / Assistant</span>
            <Select
              value={selectedAssistantId}
              placeholder={t('team.leader.selectCliPlaceholder', { defaultValue: 'Select CLI or Assistant' })}
              onChange={(val) => {
                const nextId = String(val);
                setSelectedAssistantId(nextId);
                setSelectedModel(undefined);
                setSelectedProviderId(undefined);
              }}
            >
              {cliAgentOptions.length > 0 && (
                <Select.OptGroup label={t('team.selector.groupCliAgents', { defaultValue: 'CLI / Coding Agents' })}>
                  {cliAgentOptions.map((opt) => (
                    <Select.Option key={opt.id} value={opt.id}>
                      {opt.label}
                    </Select.Option>
                  ))}
                </Select.OptGroup>
              )}
              {specialistOptions.length > 0 && (
                <Select.OptGroup
                  label={t('team.selector.groupAssistants', { defaultValue: 'Built-in & Custom Assistants' })}
                >
                  {specialistOptions.map((opt) => (
                    <Select.Option key={opt.id} value={opt.id}>
                      {opt.label}
                    </Select.Option>
                  ))}
                </Select.OptGroup>
              )}
            </Select>
          </div>
          {selectedOption && selectedOption.models.length > 0 && (
            <div className='flex flex-col gap-4px'>
              <span className='text-12px font-medium text-t-primary'>Model (optional)</span>
              <ProviderModelSelect
                allowClear
                value={selectedModel}
                providerId={selectedProviderId}
                placeholder='Default model'
                onChange={(val, providerId) => {
                  setSelectedModel(val ? String(val) : undefined);
                  setSelectedProviderId(providerId);
                }}
                models={selectedOption.models}
              />
            </div>
          )}
        </div>
      </Modal>
    </>
  );
};
