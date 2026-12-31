import { reconcileRuntime, reconcileTeamRuntimes } from '../admin/runtimeHealth';
import { revalidateAcpConfigOptions } from '@/renderer/hooks/agent/useAcpConfigOptions';
import { getLastAssistantText } from '@renderer/utils/chat/getLastAssistantText';
import { isShortRetry, isTeamConfigRetry, isTeamProposal, parseTeamAdmin } from '@/common/team/teamAdmin';
import { buildTeamCliHandoffBlock } from '@/common/team/teamCliHandoff';
import { stripTaskBreakdownPrompt } from '@/common/chat/slash/antigravityCommands';
import { showAdmin } from '@renderer/pages/team/admin/showAdmin';
import { ipcBridge } from '@/common';
import { resolveConversationCostMode } from '@/common/costs';
import { CostOwnerContext } from '@/renderer/components/costs/CostOwnerContext';
import { getOrgStoreSnapshot } from '@/renderer/pages/organization/store/useOrgStore';
import { KnowledgeChip } from '@/renderer/components/knowledge';
import {
  buildOrgTeamKnowledge,
  buildTeamLeaderConfigHint,
  isTeamConfigPrompt,
  TEAM_LEADER_DELEGATION_RULE,
} from '@renderer/pages/organization/store/orgTeamKnowledge';
import type { ChatFileRef } from '@/common/types/chatFile';
import type { IConversationMcpStatus, IProvider, TChatConversation, TProviderWithModel } from '@/common/config/storage';
import { Button, Message, Spin } from '@arco-design/web-react';
import { clearTeamCliSwitch, useTeamCliSwitchState } from '../hooks/useTeamBackupLeader';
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
  cli_handoff_from?: string;
  cli_handoff_at?: number;
};
/** Tracks `(conversation_id:cli_handoff_at)` pairs whose one-shot CLI handoff transcript has already been sent. */
const consumedTeamCliHandoffs = new Set<string>();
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
  modelWarmup?: TeamSendBoxRuntime['modelWarmup'];
  leaderControl?: React.ReactNode;
  teamRunView?: TeamRunViewState;
  onTeamEditor?: (proposal: string) => void;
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
  modelWarmup,
  leaderControl,
  teamRunView = EMPTY_TEAM_RUN_VIEW,
  onTeamEditor,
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

      const plain = stripTaskBreakdownPrompt(input);
      if (isLeader && onTeamEditor && !files?.length && isShortRetry(plain)) {
        const last = await ipcBridge.database.getConversationMessages
          .invoke({ conversation_id: conversation.id, limit: 40, content_mode: 'full' })
          .then(({ items }) => items.findLast((item) => item.type === 'text' && !item.hidden))
          .catch((): undefined => undefined);
        if (last && isTeamConfigRetry(plain, getLastAssistantText([last], false) ?? '')) {
          onTeamEditor('');
          return;
        }
      }
      const request = !files?.length && parseTeamAdmin(input);
      if (request) {
        if (!isLeader && !slot_id) throw new Error('Missing team slot');
        if (isLeader && request.teamEditor && onTeamEditor) {
          const proposal =
            request.teamEditor === 'retry'
              ? await ipcBridge.database.getConversationMessages
                  .invoke({ conversation_id: conversation.id, limit: 40, content_mode: 'full' })
                  .then((page) =>
                    page.items
                      .map((item) => getLastAssistantText([item], false))
                      .findLast((text) => text && isTeamProposal(text))
                  )
                  .catch((): null => null)
              : request.proposal;
          onTeamEditor(proposal ?? '');
          return;
        }
        await showAdmin(
          t,
          [team_id],
          request,
          Boolean(organizationTeam),
          request.self || !isLeader ? slot_id : undefined
        );
        return;
      }
      if (assignedModel && assignedModel !== 'default' && slot_id && assistant_backend !== 'aionrs') {
        try {
          await reconcileRuntime(ipcBridge, team_id, slot_id, conversation.id, true);
        } catch {
          throw new Error(t('agent.model.switchFailed'));
        }
      }
      if (isLeader) {
        await reconcileTeamRuntimes(ipcBridge, team_id, {
          attachDormant: true,
          excludeSlotId: slot_id,
          onReconciled: (conversationId) => {
            void Promise.resolve(revalidateAcpConfigOptions(conversationId)).catch(() => {});
          },
        }).catch(() => {});
      }
      const knowledge = organizationTeam ? await buildOrgTeamKnowledge(team_id, isLeader ? undefined : slot_id) : '';
      const leaderRule =
        isLeader && !knowledge.includes(TEAM_LEADER_DELEGATION_RULE) ? TEAM_LEADER_DELEGATION_RULE : '';
      const leaderConfigHint =
        isLeader && !knowledge.includes('update_team_config') && isTeamConfigPrompt(input)
          ? buildTeamLeaderConfigHint(team_id)
          : '';
      const effectiveBackend =
        resolveConversationBackend(conversation, assistant_backend || presetAssistantInfo?.backend) || 'claude';
      const handoffAt =
        typeof capabilitySnapshot?.cli_handoff_at === 'number' ? capabilitySnapshot.cli_handoff_at : undefined;
      const handoffKey = handoffAt !== undefined ? `${conversation.id}:${handoffAt}` : undefined;
      let cliHandoffBlock = '';
      if (handoffKey && effectiveBackend !== 'aionrs' && !consumedTeamCliHandoffs.has(handoffKey)) {
        const priorMessages = await ipcBridge.database.getConversationMessages
          .invoke({ conversation_id: conversation.id, limit: 40, content_mode: 'full' })
          .then((page) => page.items)
          .catch((): [] => []);
        const built = buildTeamCliHandoffBlock(priorMessages, {
          fromCli: capabilitySnapshot?.cli_handoff_from,
          toCli: effectiveBackend,
          cliHandoffAt: handoffAt,
          assistantName: assistant_name,
        });
        if (built) {
          cliHandoffBlock = built;
        } else {
          consumedTeamCliHandoffs.add(handoffKey);
        }
      }
      const context = [knowledge, leaderRule, leaderConfigHint].filter(Boolean).join('\n\n');
      const promptWithHandoff = cliHandoffBlock ? `${cliHandoffBlock}\n\n${input}` : input;
      const nativeInput = context ? `${promptWithHandoff}\n\n---\n${context}` : promptWithHandoff;
      if (isLeader) {
        const ack = await ipcBridge.team.sendMessage.invoke({ team_id, input: nativeInput, files });
        if (handoffKey) consumedTeamCliHandoffs.add(handoffKey);
        onTeamRunAck?.(ack);
        if (organizationTeam) onPromptSent?.({ input, files });
        return;
      }
      if (!slot_id) throw new Error('Missing slot id for team agent send');
      const ack = await ipcBridge.team.sendMessageToAgent.invoke({ team_id, slot_id, input: nativeInput, files });
      if (handoffKey) consumedTeamCliHandoffs.add(handoffKey);
      onTeamRunAck?.(ack);
      if (organizationTeam) onPromptSent?.({ input, files, slot_id });
    },
    [
      assignedModel,
      assistant_backend,
      assistant_name,
      capabilitySnapshot?.cli_handoff_at,
      capabilitySnapshot?.cli_handoff_from,
      conversation,
      isLeader,
      organizationTeam,
      onPromptSent,
      onTeamEditor,
      onTeamRunAck,
      presetAssistantInfo?.backend,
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
          modelWarmup,
          leaderControl,
          // Focus coordination: the active tab owns its column's sendbox focus,
          // and focusing that sendbox syncs the active tab back.
          isActive: slot_id === activeSlotId,
          onFocus: () => switchTab(slot_id),
        }
      : undefined;
  const org = organizationTeam && team_id ? getOrgStoreSnapshot() : undefined;
  const orgChats = org?.organizationConversations ?? org?.conversations;
  const orgProjects = org?.organizationProjects ?? org?.projects;
  const chat = orgChats?.find((item) => item.backendTeamId === team_id);
  const project = orgProjects?.find((item) => item.id === chat?.projectId || item.backendTeamId === team_id);
  const owner = team_id
    ? {
        team_id: chat?.teamId ?? team_id,
        chat_id: chat?.id ?? conversation.id,
        chat_title: chat?.title ?? conversation.name,
        project_id: chat?.projectId ?? project?.id ?? conversation.project_id,
        department_id: chat?.departmentId ?? project?.departmentId,
        mode: organizationTeam ? ('organization' as const) : resolveConversationCostMode(conversation),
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
            key={`${conversation.id}:${resolvedAssistantBackend}`}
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
            key={`${conversation.id}:aionrs`}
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

  const leaderCliSwitch = useTeamCliSwitchState(team_id);
  const slotCliSwitch = useTeamCliSwitchState(team_id, slot_id);
  const activeCliSwitch = isLeader ? leaderCliSwitch : slotCliSwitch;

  return (
    <div className='relative flex flex-col flex-1 h-full min-h-0 w-full min-w-0'>
      {/* Inline CLI switch status scoped strictly to this chatbox */}
      {activeCliSwitch && (
        <div
          role='status'
          aria-live='polite'
          className={`mx-3 mt-2 flex items-center justify-between gap-2 rounded-lg border border-solid px-3 py-2 text-12px ${
            activeCliSwitch.status === 'failed'
              ? 'border-[color:var(--danger-6)] bg-[color:var(--danger-1)] text-[color:var(--danger-6)]'
              : 'border-[color:var(--primary-3)] bg-[color:var(--color-fill-2)] text-t-primary'
          }`}
        >
          <span className='flex min-w-0 items-center gap-2'>
            {activeCliSwitch.status === 'switching' && <Spin size={14} />}
            <span className='truncate'>
              {activeCliSwitch.status === 'switching'
                ? t('team.organization.switchingCliInline', {
                    role:
                      activeCliSwitch.target === 'leader'
                        ? t('team.organization.leaderRole', { defaultValue: 'team leader' })
                        : t('team.organization.teammateRole', { defaultValue: 'teammate' }),
                    target: activeCliSwitch.targetLabel,
                    defaultValue: 'Switching {{role}} CLI to {{target}}… You can switch to other chats or projects.',
                  })
                : t('team.organization.switchCliInlineFailed', {
                    target: activeCliSwitch.targetLabel,
                    error: activeCliSwitch.error || 'Unknown error',
                    defaultValue: 'Failed to switch CLI to {{target}}: {{error}}',
                  })}
            </span>
          </span>
          {activeCliSwitch.status === 'failed' && team_id && (
            <Button size='mini' type='text' onClick={() => clearTeamCliSwitch(team_id, isLeader ? undefined : slot_id)}>
              {t('common.dismiss', { defaultValue: 'Dismiss' })}
            </Button>
          )}
        </div>
      )}
      {/* Active Knowledge Repo chip if member has assigned repos */}
      {organizationTeam && team_id && slot_id && (
        <div className='px-10 pt-1 flex items-center gap-2 empty:hidden'>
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
