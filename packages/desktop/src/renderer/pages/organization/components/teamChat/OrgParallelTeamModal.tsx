/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Modal, Select, Tag } from '@arco-design/web-react';
import { Peoples, Robot } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { assistantRuntimeKey } from '@/common/types/agent/assistantTypes';
import type { OrgAgentMember } from '@/types/organization';
import { resolveAssistantName } from '@/renderer/utils/model/assistantDisplay';
import { useConversationAssistants } from '@/renderer/pages/conversation/hooks/useConversationAssistants';
import type { OrgTeamCliOverrides } from '../../store/orgBackendTeam';

export type ParallelTeamRosterMember = {
  id: string;
  name: string;
  roleLabel: string;
  isLeader: boolean;
  teamId?: string;
  member?: OrgAgentMember;
  defaultAssistantId?: string;
  defaultBackend?: string;
};

type OrgParallelTeamModalProps = {
  visible: boolean;
  title: string;
  roster: ParallelTeamRosterMember[];
  /** Currently active CLI assistant id selected in the chat's Switch CLI dropdown, if any. */
  initialCliAssistantId?: string;
  hasExistingBackendTeam: boolean;
  onCancel: () => void;
  onConfirm: (params: {
    cliOverrides: OrgTeamCliOverrides;
    startFresh: boolean;
    assignments: Array<{
      id: string;
      isLeader: boolean;
      teamId?: string;
      assistantId: string;
      backend: string;
    }>;
  }) => Promise<void>;
};

export const OrgParallelTeamModal: React.FC<OrgParallelTeamModalProps> = ({
  visible,
  title,
  roster,
  initialCliAssistantId,
  hasExistingBackendTeam,
  onCancel,
  onConfirm,
}) => {
  const { t, i18n } = useTranslation();
  const { presetAssistants } = useConversationAssistants();

  const cliOptions = useMemo(() => {
    const cliOnly = presetAssistants.filter((a) => a.source === 'generated');
    const source = cliOnly.length > 0 ? cliOnly : presetAssistants;
    const seen = new Set<string>();
    const options: Array<{ assistantId: string; backend: string; label: string }> = [];
    for (const assistant of source) {
      const backend = assistantRuntimeKey(assistant);
      if (seen.has(backend)) continue;
      seen.add(backend);
      options.push({
        assistantId: assistant.id,
        backend,
        label: `${resolveAssistantName(assistant, i18n.language)} (${backend})`,
      });
    }
    return options;
  }, [presetAssistants, i18n.language]);

  const defaultOption = useMemo(() => {
    if (initialCliAssistantId) {
      const matched = cliOptions.find((o) => o.assistantId === initialCliAssistantId);
      if (matched) return matched;
    }
    return cliOptions.find((o) => o.backend === 'aionrs') ?? cliOptions[0];
  }, [cliOptions, initialCliAssistantId]);

  const [selectedByMemberId, setSelectedByMemberId] = useState<Record<string, string>>({});
  const [applyAllValue, setApplyAllValue] = useState<string | undefined>(undefined);
  const [startFresh, setStartFresh] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const next: Record<string, string> = {};
    for (const entry of roster) {
      const matchedByInitial =
        initialCliAssistantId && cliOptions.find((o) => o.assistantId === initialCliAssistantId)?.assistantId;
      const matchedByMemberId =
        entry.defaultAssistantId && cliOptions.find((o) => o.assistantId === entry.defaultAssistantId)?.assistantId;
      const matchedByBackend =
        entry.defaultBackend && cliOptions.find((o) => o.backend === entry.defaultBackend)?.assistantId;
      next[entry.id] = matchedByInitial || matchedByMemberId || matchedByBackend || defaultOption?.assistantId || '';
    }
    setSelectedByMemberId(next);
    setApplyAllValue(initialCliAssistantId || undefined);
    setStartFresh(Boolean(initialCliAssistantId && hasExistingBackendTeam));
  }, [visible, roster, initialCliAssistantId, cliOptions, defaultOption, hasExistingBackendTeam]);

  const handleApplyAll = (assistantId: string) => {
    setApplyAllValue(assistantId);
    const next: Record<string, string> = {};
    for (const entry of roster) {
      next[entry.id] = assistantId;
    }
    setSelectedByMemberId(next);
    if (hasExistingBackendTeam) setStartFresh(true);
  };

  const handleMemberChange = (memberId: string, assistantId: string) => {
    setSelectedByMemberId((prev) => ({ ...prev, [memberId]: assistantId }));
    if (hasExistingBackendTeam) setStartFresh(true);
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      const byMemberId: Record<string, { assistantId?: string; backend?: string }> = {};
      const assignments: Array<{
        id: string;
        isLeader: boolean;
        teamId?: string;
        assistantId: string;
        backend: string;
      }> = [];
      let leaderAssistantId: string | undefined;
      let leaderBackend: string | undefined;

      for (const entry of roster) {
        const chosenId = selectedByMemberId[entry.id] || defaultOption?.assistantId || '';
        const opt = cliOptions.find((o) => o.assistantId === chosenId);
        if (!opt) continue;
        assignments.push({
          id: entry.id,
          isLeader: entry.isLeader,
          teamId: entry.teamId,
          assistantId: opt.assistantId,
          backend: opt.backend,
        });
        if (entry.isLeader) {
          leaderAssistantId = opt.assistantId;
          leaderBackend = opt.backend;
        }
        byMemberId[entry.id] = {
          assistantId: opt.assistantId,
          backend: opt.backend,
        };
      }

      await onConfirm({
        cliOverrides: {
          leaderAssistantId,
          leaderBackend,
          byMemberId,
        },
        startFresh,
        assignments,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      onCancel={onCancel}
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
            <Button onClick={onCancel} disabled={submitting}>
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </Button>
            <Button type='primary' loading={submitting} onClick={() => void handleSubmit()}>
              {t('team.organization.launchParallelTeam', { defaultValue: 'Launch Parallel Team' })}
            </Button>
          </div>
        </div>
      }
      className='w-[92vw] max-w-[600px]'
    >
      <div className='flex flex-col gap-14px'>
        <div className='flex items-center justify-between gap-10px p-10px rd-8px bg-fill-1 border border-border-1'>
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
            className='w-[240px]'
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

        <div className='flex flex-col gap-8px max-h-[340px] overflow-y-auto pr-4px'>
          {roster.map((entry) => (
            <div
              key={entry.id}
              className='flex items-center justify-between gap-12px p-10px rd-8px border border-border-1 bg-bg-1'
            >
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
          ))}
        </div>
      </div>
    </Modal>
  );
};

export default OrgParallelTeamModal;
