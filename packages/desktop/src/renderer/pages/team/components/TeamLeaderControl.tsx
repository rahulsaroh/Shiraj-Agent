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
import { useConversationAssistants } from '@/renderer/pages/conversation/hooks/useConversationAssistants';
import { resolveAssistantName } from '@/renderer/utils/model/assistantDisplay';
import { type TeamLeaderProfile } from '../hooks/useTeamBackupLeader';

type Props = {
  team: TTeam;
  backupLeader: TeamLeaderProfile | null;
  onSetBackupLeader: (profile: TeamLeaderProfile | null) => void;
  onSwitchLeader: (nextLeader: TeamLeaderProfile) => Promise<void>;
};

type ModalMode = 'switch' | 'backup' | null;

export const TeamLeaderControl: React.FC<Props> = ({ team, backupLeader, onSetBackupLeader, onSwitchLeader }) => {
  const { i18n } = useTranslation();
  const { presetAssistants } = useConversationAssistants();
  const [modalMode, setModalMode] = useState<ModalMode>(null);
  const [selectedAssistantId, setSelectedAssistantId] = useState<string | undefined>(undefined);
  const [selectedModel, setSelectedModel] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);

  const cliOptions = useMemo(() => {
    const cliOnly = presetAssistants.filter((a) => a.source === 'generated');
    const source = cliOnly.length > 0 ? cliOnly : presetAssistants;
    return source.map((a) => ({
      id: a.id,
      backend: assistantRuntimeKey(a),
      label: resolveAssistantName(a, i18n.language) || a.name || a.id,
      models: a.models ?? [],
    }));
  }, [presetAssistants]);

  const selectedOption = useMemo(
    () => cliOptions.find((opt) => opt.id === selectedAssistantId),
    [cliOptions, selectedAssistantId]
  );

  const primaryLeader = useMemo(() => team.assistants.find((a) => a.role === 'leader'), [team.assistants]);

  const openModal = (mode: Exclude<ModalMode, null>) => {
    setModalMode(mode);
    if (mode === 'backup' && backupLeader) {
      setSelectedAssistantId(backupLeader.assistantId);
      setSelectedModel(backupLeader.model);
    } else {
      const fallback = cliOptions.find((opt) => opt.id !== primaryLeader?.assistant_id) ?? cliOptions[0];
      setSelectedAssistantId(fallback?.id);
      setSelectedModel(fallback?.models?.[0]);
    }
  };

  const handleConfirm = async () => {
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
    setSubmitting(true);
    try {
      await onSwitchLeader(profile);
      Message.success(`Switched team leader to ${profile.label}.`);
      setModalMode(null);
    } catch (error) {
      Message.error(`Failed to switch team leader: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSubmitting(false);
    }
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

      <Modal
        visible={Boolean(modalMode)}
        title={modalMode === 'backup' ? 'Set Backup Team Leader' : 'Switch Team Leader'}
        okText={modalMode === 'backup' ? 'Save Backup Leader' : 'Switch Leader'}
        confirmLoading={submitting}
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
                const opt = cliOptions.find((item) => item.id === nextId);
                setSelectedModel(opt?.models?.[0]);
              }}
              options={cliOptions.map((opt) => ({ value: opt.id, label: opt.label }))}
            />
          </div>
          {selectedOption && selectedOption.models.length > 0 && (
            <div className='flex flex-col gap-4px'>
              <span className='text-12px font-medium text-t-primary'>Model (optional)</span>
              <Select
                allowClear
                value={selectedModel}
                placeholder='Default model'
                onChange={(val) => setSelectedModel(val ? String(val) : undefined)}
                options={selectedOption.models.map((m) => ({ value: m, label: m }))}
              />
            </div>
          )}
        </div>
      </Modal>
    </>
  );
};
