import { reconcileRuntime } from '../admin/runtimeHealth';
import { parseTeamAdmin } from '@/common/team/teamAdmin';
import { showAdmin } from '@renderer/pages/team/admin/showAdmin';
import { ipcBridge } from '@/common';
import { CostOwnerContext } from '@/renderer/components/costs/CostOwnerContext';
import { getOrgStoreSnapshot } from '@/renderer/pages/organization/store/useOrgStore';
import { KnowledgeChip } from '@/renderer/components/knowledge';
import { buildOrgTeamKnowledge } from '@renderer/pages/organization/store/orgTeamKnowledge';
import type { ChatFileRef } from '@/common/types/chatFile';
import type { IConversationMcpStatus, IProvider, TChatConversation, TProviderWithModel } from '@/common/config/storage';
import { Message, Spin } from '@arco-design/web-react';
import React, { Suspense, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useAionrsModelSelection } from '@/renderer/pages/conversation/platforms/aionrs/useAionrsModelSelection';
import { isLegacyReadOnlyConversationType } from '@/renderer/pages/conversation/utils/conversationRuntime';
import type { ITeamRunAck } from '@/common/types/team/teamTypes';
import {
  buildTeamRetryStartHandler,
  buildTeamSendRuntime,
  buildTeamStopHandler,
  buildTeamWorkStatusText,
} from './teamSendRuntime';
import type { TeamSendBoxRuntime } from './teamSendRuntime';
import type { TeamRunReconcileResult, TeamRunViewState } from '../hooks/useTeamRunView';
import TeamChatEmptyState from './TeamChatEmptyState';
import { useTeamTabs } from '@/renderer/pages/team/hooks/TeamTabsContext';
import { usePresetAssistantInfo } from '@/renderer/hooks/agent/usePresetAssistantInfo';
import { resolveConversationBackend } from '@/renderer/pages/conversation/utils/conversationAssistantIdentity';

import AcpChat from '@/renderer/pages/conversation/platforms/acp/AcpChat';
import AionrsChat from '@/renderer/pages/conversation/platforms/aionrs/AionrsChat';
import LegacyReadOnlyConversation from '@/renderer/pages/conversation/platforms/legacy/LegacyReadOnlyConversation';

// Narrow to Aionrs conversations so model field is always available
type AionrsConversation = Extract<TChatConversation, { type: 'aionrs' }>;
type TeamSendOverride = (payload: { input: string; files: ChatFileRef[] }) => Promise<void>;
type TeamConversationCapabilitySnapshot = {
  skills?: string[];
  mcp_servers?: string[];
  mcp_statuses?: IConversationMcpStatus[];
};
const EMPTY_TEAM_RUN_VIEW: TeamRunViewState = {
  activeRun: undefined,
  childTurnsBySlot: {},
  slotWorkBySlot: {},
  sessionStopped: false,
};

const resolveAssistantDisplayName = (
  conversation: TChatConversation,
  presetAssistantName: string | null,
  explicitAssistantName?: string
): string | undefined => {
  if (presetAssistantName) return presetAssistantName;
  const trimmedExplicitAssistantName = explicitAssistantName?.trim();
  if (trimmedExplicitAssistantName) return trimmedExplicitAssistantName;
  const extraAgentName = (conversation.extra as { agent_name?: string } | undefined)?.agent_name;
  if (extraAgentName?.trim()) return extraAgentName.trim();
  return undefined;
};

/** Aionrs sub-component manages model selection state without adding a ChatLayout wrapper */
const AionrsTeamChat: React.FC<{
  conversation: AionrsConversation;
  emptySlot?: React.ReactNode;
  assistant_name?: string;
  teamSendMessage?: TeamSendOverride;
  teamRuntime?: ReturnType<typeof buildTeamSendRuntime>;
  loadedSkills?: string[];
  loadedMcpServers?: string[];
  loadedMcpStatuses?: IConversationMcpStatus[];
}> = ({
  conversation,
  emptySlot,
  assistant_name,
  teamSendMessage,
  teamRuntime,
  loadedSkills,
  loadedMcpServers,
  loadedMcpStatuses,
}) => {
  const onSelectModel = useCallback(
    async (_provider: IProvider, modelName: string) => {
      const selected = { ..._provider, use_model: modelName } as TProviderWithModel;
      const ok = await ipcBridge.conversation.update.invoke({ id: conversation.id, updates: { model: selected } });
      return Boolean(ok);
    },
    [conversation.id]
  );

  const modelSelection = useAionrsModelSelection({ initialModel: conversation.model, onSelectModel });

  return (
    <AionrsChat
      conversation_id={conversation.id}
      workspace={conversation.extra.workspace}
      modelSelection={modelSelection}
      emptySlot={emptySlot}
      agent_name={assistant_name}
      teamSendMessage={teamSendMessage}
      teamRuntime={teamRuntime}
      loadedSkills={loadedSkills}
      loadedMcpServers={loadedMcpServers}
      loadedMcpStatuses={loadedMcpStatuses}
    />
  );
};

type TeamChatViewProps = {
  conversation: TChatConversation;
  hideSendBox?: boolean;
  /** When set, shows the team greeting empty state */
  team_id?: string;
  slot_id?: string;
  assistant_name?: string;
  assistant_backend?: string;
  agent_icon?: string;
  isLeader?: boolean;
  organizationTeam?: boolean;
  assignedModel?: string;
  teamRunView?: TeamRunViewState;
  onTeamRunAck?: (ack: ITeamRunAck) => void;
  onRunStateStale?: () => Promise<TeamRunReconcileResult>;
  onTeamSlotPaused?: (slot_id: string) => void;
  onPromptSent?: (payload: { input: string; files?: ChatFileRef[]; slot_id?: string }) => void;
};

/**
 * Routes to the correct platform chat component based on conversation type.
 * Does NOT wrap in ChatLayout — that is done by the parent TeamPage.
 */
const TeamChatView: React.FC<TeamChatViewProps> = ({
  conversation,
  hideSendBox,
  team_id,
  slot_id,
  assistant_name,
  assistant_backend,
  agent_icon,
  isLeader,
  organizationTeam = false,
  assignedModel,
  teamRunView = EMPTY_TEAM_RUN_VIEW,
  onTeamRunAck,
  onRunStateStale,
  onTeamSlotPaused,
  onPromptSent,
}) => {
  const { t } = useTranslation();
  const { activeSlotId, switchTab } = useTeamTabs();
  const { info: presetAssistantInfo } = usePresetAssistantInfo(conversation);
  const capabilitySnapshot = conversation.extra as TeamConversationCapabilitySnapshot | undefined;
  // Single source of truth for the team greeting. Each *Chat simply forwards
  // `emptySlot` to MessageList. The empty state can derive preset assistant
  // details from the shared SWR-cached conversation record, but it should
  // prefer the assistant identity already carried by the team runtime.
  const resolvedHideSendBox = hideSendBox || isLegacyReadOnlyConversationType(conversation.type);
  const emptySlot = team_id ? (
    <TeamChatEmptyState
      conversation_id={conversation.id}
      assistant_name={assistant_name}
      assistant_backend={assistant_backend}
      icon={agent_icon}
      isLeader={isLeader}
    />
  ) : undefined;

  const teamSendMessage = useCallback<TeamSendOverride>(
    async ({ input, files }) => {
      if (!team_id) throw new Error('Missing team id for team send');

      const request = !files?.length && parseTeamAdmin(input);
      if (request) {
        if (!isLeader && !slot_id) throw new Error('Missing team slot');
        await showAdmin(
          t,
          [team_id],
          request,
          Boolean(organizationTeam),
          request.self || !isLeader ? slot_id : undefined
        );
        return;
      }
      if (
        organizationTeam &&
        assignedModel &&
        assignedModel !== 'default' &&
        slot_id &&
        assistant_backend !== 'aionrs'
      ) {
        try {
          await reconcileRuntime(ipcBridge, team_id, slot_id, conversation.id, true);
        } catch {
          throw new Error(t('agent.model.switchFailed'));
        }
      }
      const knowledge = organizationTeam ? await buildOrgTeamKnowledge(team_id, isLeader ? undefined : slot_id) : '';
      const nativeInput = knowledge ? `${input}\n\n---\n${knowledge}` : input;
      if (isLeader) {
        const ack = await ipcBridge.team.sendMessage.invoke({ team_id, input: nativeInput, files });
        onTeamRunAck?.(ack);
        if (organizationTeam) onPromptSent?.({ input, files });
        return;
      }
      if (!slot_id) throw new Error('Missing slot id for team agent send');
      const ack = await ipcBridge.team.sendMessageToAgent.invoke({ team_id, slot_id, input: nativeInput, files });
      onTeamRunAck?.(ack);
      if (organizationTeam) onPromptSent?.({ input, files, slot_id });
    },
    [
      assignedModel,
      assistant_backend,
      conversation.id,
      isLeader,
      organizationTeam,
      onPromptSent,
      onTeamRunAck,
      slot_id,
      team_id,
      t,
    ]
  );
  const teamSendMessageOverride = team_id ? teamSendMessage : undefined;
  const resolvedAssistantBackend =
    resolveConversationBackend(conversation, assistant_backend || presetAssistantInfo?.backend) || 'claude';
  const resolvedAssistantName = resolveAssistantDisplayName(
    conversation,
    presetAssistantInfo?.name ?? null,
    assistant_name
  );
  const slotWork = slot_id ? teamRunView.slotWorkBySlot[slot_id] : undefined;
  // Prefer the event-driven stopped flag so the prompt shows even when the stale
  // slot has no `blocked_reason`; fall back to slot-derived status text otherwise.
  const teamWorkStatusText = teamRunView.sessionStopped
    ? t('team.work.sessionStopped', { defaultValue: 'The team session has stopped.' })
    : buildTeamWorkStatusText(slotWork, {
        processing: () => t('conversation.chat.processing', { defaultValue: 'Processing…' }),
        processingWithQueued: (count) =>
          t('team.work.processingWithQueued', {
            count,
            defaultValue: `Processing… ${count} queued`,
          }),
        runtimeStarting: () => t('team.work.runtimeStarting', { defaultValue: 'Waiting for this assistant to start…' }),
        runtimeFailed: () => t('team.work.runtimeFailed', { defaultValue: 'This assistant failed to start.' }),
        removing: () => t('team.work.removing', { defaultValue: 'Removing this assistant…' }),
        sessionStopped: () => t('team.work.sessionStopped', { defaultValue: 'The team session has stopped.' }),
      });
  const isRuntimeFailed = slot_id ? slotWork?.blocked_reason === 'runtime_failed' : false;
  const interruptAndSend =
    team_id && slot_id && !isLeader && slotWork?.active_turn_id
      ? async ({ input, files }: Parameters<NonNullable<TeamSendBoxRuntime['onInterruptSend']>>[0]) => {
          try {
            await ipcBridge.team.interruptAgent.invoke({
              team_id,
              slot_id,
              input,
              files,
              reason: 'leader_intervention',
              queued_policy: 'retain',
            });
          } catch (error) {
            console.error('[TeamChatView] interrupt agent failed', error);
            Message.error(t('team.interruptAgentFailed'));
            throw error;
          }
        }
      : undefined;
  const teamRuntime =
    team_id && slot_id
      ? {
          ...buildTeamSendRuntime({
            slot_id,
            runView: teamRunView,
            statusText: teamWorkStatusText,
            sessionStopped: teamRunView.sessionStopped,
            onStop: buildTeamStopHandler({
              team_id,
              slot_id,
              runView: teamRunView,
              pauseSlotWork: (params) => ipcBridge.team.pauseSlotWork.invoke(params),
              onStopSucceeded: () => onTeamSlotPaused?.(slot_id),
              onStopFailed: () => {
                Message.error(
                  t('team.stopAgentFailed', { defaultValue: 'Failed to stop this agent. Please try again.' })
                );
              },
              onRunStateStale,
            }),
          }),
          // Only offer "retry start" when this slot's runtime failed; it triggers
          // a directed per-member attach (not warmupSession/ensure_session).
          onRetryStart: isRuntimeFailed ? buildTeamRetryStartHandler({ team_id, slot_id }) : undefined,
          onInterruptSend: interruptAndSend,
          assignedModel: assignedModel && assignedModel !== 'default' ? assignedModel : undefined,
          // Focus coordination: the active tab owns its column's sendbox focus,
          // and focusing that sendbox syncs the active tab back.
          isActive: slot_id === activeSlotId,
          onFocus: () => switchTab(slot_id),
        }
      : undefined;
  const org = organizationTeam && team_id ? getOrgStoreSnapshot() : undefined;
  const chat = org?.conversations.find((item) => item.backendTeamId === team_id);
  const project = org?.projects.find((item) => item.id === chat?.projectId || item.backendTeamId === team_id);
  const owner = team_id
    ? {
        team_id: chat?.teamId ?? team_id,
        chat_id: chat?.id ?? conversation.id,
        chat_title: chat?.title ?? conversation.name,
        project_id: chat?.projectId ?? project?.id ?? conversation.project_id,
        department_id: chat?.departmentId ?? project?.departmentId,
      }
    : undefined;
  const content = (() => {
    if (isLegacyReadOnlyConversationType(conversation.type)) {
      return <LegacyReadOnlyConversation key={conversation.id} conversation={conversation} emptySlot={emptySlot} />;
    }

    switch (conversation.type) {
      case 'acp':
      // Antigravity renders through the ACP chat surface here for the same
      // reason it does outside a team: same extra payload, same event stream,
      // same send box. Without this it falls to `default: null` and the
      // teammate shows neither a message list nor an input box.
      case 'antigravity':
        return (
          <AcpChat
            key={conversation.id}
            conversation_id={conversation.id}
            workspace={conversation.extra?.workspace}
            backend={resolvedAssistantBackend}
            session_mode={conversation.extra?.session_mode}
            agent_name={resolvedAssistantName}
            hideSendBox={resolvedHideSendBox}
            emptySlot={emptySlot}
            teamSendMessage={teamSendMessageOverride}
            teamRuntime={teamRuntime}
            loadedSkills={capabilitySnapshot?.skills}
            loadedMcpServers={capabilitySnapshot?.mcp_servers}
            loadedMcpStatuses={capabilitySnapshot?.mcp_statuses}
          />
        );
      case 'aionrs':
        return (
          <AionrsTeamChat
            key={conversation.id}
            conversation={conversation as AionrsConversation}
            emptySlot={emptySlot}
            assistant_name={resolvedAssistantName}
            teamSendMessage={teamSendMessageOverride}
            teamRuntime={teamRuntime}
            loadedSkills={capabilitySnapshot?.skills}
            loadedMcpServers={capabilitySnapshot?.mcp_servers}
            loadedMcpStatuses={capabilitySnapshot?.mcp_statuses}
          />
        );
      default:
        return null;
    }
  })();

  return (
    <div className='relative flex flex-col flex-1 h-full min-h-0 w-full min-w-0'>
      {/* Active Knowledge Repo chip if member has assigned repos */}
      {organizationTeam && team_id && slot_id && (
        <div className='px-3 empty:hidden'>
          <KnowledgeChip
            memberKey={`team:${team_id}:${slot_id}`}
            memberName={resolvedAssistantName}
            className='my-1 inline-flex'
          />
        </div>
      )}
      <Suspense fallback={<Spin loading className='flex flex-1 items-center justify-center' />}>
        <CostOwnerContext.Provider value={owner}>{content}</CostOwnerContext.Provider>
      </Suspense>
    </div>
  );
};

export default React.memo(TeamChatView);
