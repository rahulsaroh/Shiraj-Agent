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
import type { TTeam } from '@/common/types/team/teamTypes';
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

type ModalMode = 'switch' | 'backup' | null;

type LeaderModelOption = {
  value: string;
  label: string;
  group?: string;
  providerId?: string;
};

export const TeamLeaderControl: React.FC<Props> = ({
  team,
  backupLeader,
  onSetBackupLeader,
  onSwitchLeader,
  composer = false,
  disabled = false,
}) => {
  const { i18n } = useTranslation();
  const { presetAssistants } = useConversationAssistants();
  const runtimeCatalog = useManagedAgentRuntimeCatalog();
  const { providers: allProviders, getAvailableModels, formatModelLabel } = useModelProviderList();
  const [modalMode, setModalMode] = useState<ModalMode>(null);
  const [selectedAssistantId, setSelectedAssistantId] = useState<string | undefined>(undefined);
  const [selectedModel, setSelectedModel] = useState<string | undefined>(undefined);
  const leaderSwitchState = useTeamCliSwitchState(team.id);
  const isSwitching = leaderSwitchState?.status === 'switching';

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

  const cliOptions = useMemo(() => {
    const cliOnly = presetAssistants.filter((a) => a.source === 'generated');
    const source = cliOnly.length > 0 ? cliOnly : presetAssistants;
    return source.map((a) => {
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
        backend,
        label: resolveAssistantName(a, i18n.language) || a.name || a.id,
        models,
      };
    });
  }, [presetAssistants, runtimeCatalog, aionrsModels, i18n.language]);

  const selectedOption = useMemo(
    () => cliOptions.find((opt) => opt.id === selectedAssistantId),
    [cliOptions, selectedAssistantId]
  );

  const primaryLeader = useMemo(() => team.assistants.find((a) => a.role === 'leader'), [team.assistants]);

  const openModal = (mode: Exclude<ModalMode, null>, assistantId?: string) => {
    if (assistantId && !cliOptions.some((option) => option.id === assistantId)) return;
    setModalMode(mode);
    if (mode === 'backup' && backupLeader) {
      setSelectedAssistantId(backupLeader.assistantId);
      setSelectedModel(backupLeader.model);
    } else {
      const fallback =
        cliOptions.find((opt) => opt.id === assistantId) ??
        cliOptions.find((opt) => opt.id !== primaryLeader?.assistant_id) ??
        cliOptions[0];
      setSelectedAssistantId(fallback?.id);
      setSelectedModel(undefined);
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
      backend: selectedOption.backend,
      model: selectedModel || undefined,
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
          currentAssistantId={primaryLeader?.assistant_id ?? team.leader_assistant_id}
          className='sendbox-model-btn'
          disabled={disabled || isSwitching}
          onSelectAssistant={(id) => {
            if (id && id !== (primaryLeader?.assistant_id ?? team.leader_assistant_id)) openModal('switch', id);
          }}
        />
      ) : (
        <Dropdown droplist={menu} trigger='click' position='br'>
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
              ? 'If the primary leader hits a quota or rate limit, this backup leader automatically takes over with all teammates preserved.'
              : 'Creates a fresh leader session with the selected CLI/model while keeping every teammate in this team.'}
          </div>
          <div className='flex flex-col gap-4px'>
            <span className='text-12px font-medium text-t-primary'>CLI / Assistant</span>
            <Select
              value={selectedAssistantId}
              placeholder='Select CLI'
              onChange={(val) => {
                const nextId = String(val);
                setSelectedAssistantId(nextId);
                setSelectedModel(undefined);
              }}
              options={cliOptions.map((opt) => ({ value: opt.id, label: opt.label }))}
            />
          </div>
          {selectedOption && selectedOption.models.length > 0 && (
            <div className='flex flex-col gap-4px'>
              <span className='text-12px font-medium text-t-primary'>Model (optional)</span>
              <ProviderModelSelect
                allowClear
                value={selectedModel}
                placeholder='Default model'
                onChange={(val) => setSelectedModel(val ? String(val) : undefined)}
                models={selectedOption.models}
              />
            </div>
          )}
        </div>
      </Modal>
    </>
  );
};
