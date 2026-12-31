import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Message, Select } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { isBuiltinAssistant, isSupportedAssistantCli } from '@/common/team/assistantRuntimeResolver';
import type { TeamAssistant } from '@/common/types/team/teamTypes';
import type { TeamAssistantInput } from '@/common/adapter/teamMapper';
import { useManagedAgentRuntimeCatalog } from '@/renderer/hooks/agent/useManagedAgents';
import { getConversationCreateErrorMessage } from '@renderer/pages/conversation/utils/conversationCreateError';
import { getSendBoxDraftHook } from '@renderer/hooks/chat/useSendBoxDraft';
import { useTeamAssistantOptions } from '../../hooks/useTeamAssistantOptions';
import { useTeamTabs } from '../../hooks/TeamTabsContext';
import type { TeamAssistantOption } from '../assistantSelectUtils';
import { resolveDefaultTeamAgentModel } from '../teamCreateModelResolver';
import TeamAssistantPickerDropdown from './TeamAssistantPickerDropdown';

const useAcpDraft = getSendBoxDraftHook('acp', { _type: 'acp', atPath: [], content: '', uploadFile: [] });
const useAionrsDraft = getSendBoxDraftHook('aionrs', { _type: 'aionrs', atPath: [], content: '', uploadFile: [] });

type Props = {
  children: React.ReactElement;
  disabled?: boolean;
};

const TeamAddMemberPopover: React.FC<Props> = ({ children, disabled = false }) => {
  const { t, i18n } = useTranslation();
  const { assistants } = useTeamAssistantOptions(i18n?.language ?? 'en-US');
  const runtimeCatalog = useManagedAgentRuntimeCatalog();
  const { addAssistant, switchTab, assistants: teamMembers = [] } = useTeamTabs();
  const [visible, setVisible] = useState(false);
  const [pendingAssistantId, setPendingAssistantId] = useState<string | undefined>();
  const [selectedCliAgentId, setSelectedCliAgentId] = useState<string>('__default__');

  const cliOptions = useMemo(
    () =>
      runtimeCatalog
        .filter((agent) => isSupportedAssistantCli(agent) && agent.status !== 'offline')
        .map((agent) => ({
          id: agent.id,
          label: agent.name_i18n?.[i18n?.language ?? 'en-US'] || agent.name || agent.backend || agent.id,
          backend: (agent.backend || agent.agent_type || agent.id).trim(),
        })),
    [runtimeCatalog, i18n?.language]
  );

  // Leader 会话草稿：用于「告诉 Leader」预填提示词。Hook 必须无条件调用，
  // 未知 Leader 会话时传空串（不写入）。按 Leader 后端选 acp/aionrs 草稿。
  const leader = teamMembers.find((m) => m.role === 'leader');
  const leaderConversationId = leader?.conversation_id ?? '';
  const acpDraft = useAcpDraft(leaderConversationId);
  const aionrsDraft = useAionrsDraft(leaderConversationId);

  useEffect(() => {
    if (disabled) setVisible(false);
  }, [disabled]);

  const handleTellLeader = useCallback(() => {
    if (!leader?.slot_id || !leaderConversationId) return;
    switchTab(leader.slot_id);
    const text = t('team.addMember.tellLeaderPrefill', {
      defaultValue: 'Help me add a member good at ___ to the team',
    });
    if (leader.assistant_backend === 'aionrs') {
      aionrsDraft.mutate((prev) => ({ ...prev, content: text }));
    } else {
      acpDraft.mutate((prev) => ({ ...prev, content: text }));
    }
    setVisible(false);
  }, [leader?.slot_id, leader?.assistant_backend, leaderConversationId, switchTab, t, acpDraft, aionrsDraft]);

  const handleSelect = async (assistant: TeamAssistantOption) => {
    if (disabled || !addAssistant || pendingAssistantId) return;
    setPendingAssistantId(assistant.id);
    try {
      let resolvedAssistantId = assistant.id;
      let effectiveBackend = assistant.backend;
      let targetAgentId = selectedCliAgentId !== '__default__' ? selectedCliAgentId : undefined;
      const needsBuiltinOverride =
        assistant.team_selectable === false &&
        isBuiltinAssistant({ source: assistant.source as 'builtin' | 'user' | 'generated' });
      if (needsBuiltinOverride && !targetAgentId) {
        if (!cliOptions[0]) {
          throw new Error(
            t('team.create.noOnlineCliForBuiltin', {
              defaultValue: 'No online coding agent CLI is available to run this built-in assistant.',
            })
          );
        }
        targetAgentId = cliOptions[0].id;
      }
      if (targetAgentId && targetAgentId !== assistant.agent_id) {
        const matchedCli = cliOptions.find((opt) => opt.id === targetAgentId);
        const resolveFn = typeof window !== 'undefined' ? window.electronAPI?.assistantResolveForRuntime : undefined;
        if (typeof resolveFn !== 'function') {
          throw new Error(
            t('team.create.runtimeResolveFailed', {
              defaultValue: 'Failed to bind assistant runtime.',
            })
          );
        }
        const resolved = await resolveFn({
          assistantId: assistant.id,
          targetAgentId,
        });
        if (!resolved || !resolved.success || !resolved.data?.assistantId) {
          const errMsg = resolved && 'error' in resolved ? resolved.error : undefined;
          throw new Error(
            errMsg ||
              t('team.create.runtimeResolveFailed', {
                defaultValue: 'Failed to bind assistant runtime.',
              })
          );
        }
        resolvedAssistantId = resolved.data.assistantId;
        if (matchedCli?.backend) {
          effectiveBackend = matchedCli.backend;
        }
      }
      const model = await resolveDefaultTeamAgentModel({
        assistant_id: resolvedAssistantId,
        assistant_backend: effectiveBackend,
      });
      const input: TeamAssistantInput = {
        role: 'teammate',
        assistant_name: assistant.name,
        assistant_id: resolvedAssistantId,
        model,
      };
      const created: TeamAssistant = await addAssistant(input);
      setVisible(false);
      switchTab(created.slot_id);
    } catch (error) {
      Message.error(getConversationCreateErrorMessage(error, t));
    } finally {
      setPendingAssistantId(undefined);
    }
  };

  const cliHeaderSlot =
    cliOptions.length > 0 ? (
      <div className='flex items-center justify-between gap-8px'>
        <span className='text-12px text-t-secondary shrink-0'>
          {t('team.addMember.runWithCli', { defaultValue: 'Run with CLI' })}
        </span>
        <Select
          size='mini'
          value={selectedCliAgentId}
          data-testid='team-add-member-cli-select'
          aria-label={t('team.addMember.runWithCli', { defaultValue: 'Run with CLI' })}
          style={{ width: 148 }}
          onChange={(val) => setSelectedCliAgentId(String(val))}
        >
          <Select.Option value='__default__'>
            {t('team.addMember.cliDefault', { defaultValue: 'Assistant default' })}
          </Select.Option>
          {cliOptions.map((opt) => (
            <Select.Option key={opt.id} value={opt.id}>
              {opt.label}
            </Select.Option>
          ))}
        </Select>
      </div>
    ) : undefined;

  return (
    <TeamAssistantPickerDropdown
      assistants={assistants}
      onSelect={handleSelect}
      visible={visible}
      onVisibleChange={setVisible}
      disabled={disabled || !addAssistant}
      pendingAssistantId={pendingAssistantId}
      testIdPrefix='team-add-member'
      panelTestId='team-add-member-panel'
      title={t('team.addMember.title', { defaultValue: 'Add member' })}
      subtitle={t('team.addMember.subtitle', { defaultValue: 'The same assistant can be added repeatedly' })}
      headerSlot={cliHeaderSlot}
      guidanceFooter={
        leader?.slot_id ? (
          <div className='text-12px leading-18px text-t-tertiary'>
            {t('team.addMember.tellLeaderHint', {
              defaultValue: 'Not a good fit? You can also ask the Leader to arrange it.',
            })}{' '}
            <Button
              type='text'
              size='mini'
              data-testid='team-add-member-tell-leader'
              className='!h-auto !p-0 !text-12px !font-500 !text-[color:var(--brand)] hover:underline'
              onClick={handleTellLeader}
            >
              {t('team.addMember.tellLeaderCta', { defaultValue: 'Tell the Leader →' })}
            </Button>
          </div>
        ) : undefined
      }
    >
      {children}
    </TeamAssistantPickerDropdown>
  );
};

export default TeamAddMemberPopover;
