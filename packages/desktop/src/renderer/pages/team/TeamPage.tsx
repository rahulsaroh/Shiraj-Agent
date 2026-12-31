import { Button, Dropdown, Menu, Message, Modal, Spin, Tag, Tooltip } from '@arco-design/web-react';
import {
  Down,
  FullScreen,
  Left,
  MoreOne,
  NetworkTree,
  OffScreen,
  Peoples,
  Plus,
  Right,
  SettingConfig,
  Workbench,
} from '@icon-park/react';
import { SessionCostBadge } from '@/renderer/components/costs';
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import useSWR, { useSWRConfig } from 'swr';
import { useAuth } from '@renderer/hooks/context/AuthContext';
import { useLayoutContext } from '@/renderer/hooks/context/LayoutContext';
import { ipcBridge } from '@/common';
import type { ITeamSlotWork, TeamAssistant, TeamContextResetAvailability, TTeam } from '@/common/types/team/teamTypes';
import type { TChatConversation } from '@/common/config/storage';
import { getBaseAssistantId, isBareAssistant } from '@/common/team/assistantRuntimeResolver';
import { resolveDefaultTeamAgentModel } from './components/teamCreateModelResolver';
import { revalidateAcpConfigOptions } from '@/renderer/hooks/agent/useAcpConfigOptions';
import ChatLayout from '@/renderer/pages/conversation/components/ChatLayout';
import ChatSlider from '@renderer/pages/conversation/components/ChatSlider.tsx';
import BrowserPanel from '@/renderer/pages/conversation/components/BrowserPanel';
import {
  BROWSER_PANEL_DEFAULT_WIDTH,
  BROWSER_PANEL_MIN_WIDTH,
  useBrowserPanelState,
} from '@/renderer/pages/conversation/hooks/useBrowserPanelState';
import { ResizableChatPane, useResizableSplit } from '@/renderer/hooks/ui/useResizableSplit';
import { Browser } from '@icon-park/react';
import { useTeamPendingPermissions } from './hooks/useTeamPendingPermissions';
import { type AcpWarmupStatus } from '@/renderer/components/agent/AcpModelSelector';
import AcpRuntimeRestartButton, { useAcpRuntimeRestart } from '@/renderer/components/agent/AcpRuntimeRestartButton';
import { CronJobManager } from '@/renderer/pages/cron';
import { resolveCronJobId } from '@/renderer/pages/cron/cronUtils';
import { OrgEmptyState } from '@/renderer/components/org-states';
import { HeaderTools } from './components/UnifiedTeamHeader';
import TeamTabs, { TeamActiveMembers } from './components/TeamTabs';
import orgChatStyles from '@/renderer/pages/organization/components/teamChat/TeamChat.module.css';
import {
  ChatHistoryButton,
  nativeTeamsToHistoryItems,
  type ChatHistoryItem,
} from '@/renderer/pages/organization/components/teamChat/history';
import TeamChatView from './components/TeamChatView';
import TeamAgentIdentity from './components/TeamAgentIdentity';
import TeamViewToggle from './components/TeamViewToggle';
import TeamNewTaskButton from './components/TeamNewTaskButton';
import TeamActivityView from './activity/TeamActivityView';
import TeamWarmupOverlay from './components/TeamWarmupOverlay';
import { useTeamViewMode } from './hooks/useTeamViewMode';
import { useTeamList } from './hooks/useTeamList';
import type { ChatFileRef } from '@/common/types/chatFile';
import { TeamWatchdogToggle, useTeamWatchdog } from './watchdog';
import { useTeamWarmup, type TeamWarmupMemberState, type TeamWarmupPhase } from './hooks/useTeamWarmup';
import { TeamTabsProvider, useTeamTabs } from './hooks/TeamTabsContext';
import {
  getWorkplaceTeamChatGroups,
  renameWorkplaceTeamGroup,
  setGroupActiveChat,
  TeamChatSwitcher,
  useWorkplaceTeamChatGroups,
} from './chats';
import { TeamIdentityProvider } from './identity/TeamIdentityContext';
import { TeamPermissionProvider, useTeamPermission } from './hooks/TeamPermissionContext';
import { useTeamSession } from './hooks/useTeamSession';
import { useTeamRunView, type TeamRunViewState } from './hooks/useTeamRunView';
import { getConversationOrNull, refreshConversationCache } from '@/renderer/pages/conversation/utils/conversationCache';
import { useActiveLease } from '@/renderer/pages/conversation/hooks/useActiveLease';
import { resolveTeamWorkspaceView } from './utils/teamWorkspaceView';
import { usePreviewContext } from '@/renderer/pages/conversation/Preview';
import { previewScopeKey } from '@/renderer/pages/conversation/Preview/context/previewScope';
import { setCurrentProject } from '@/renderer/pages/conversation/explorer/currentProjectStore';
import { setCurrentConversation } from '@/renderer/pages/conversation/explorer/currentConversationStore';
import { getSnapshotConversationProjectId } from '@/renderer/pages/conversation/GroupedHistory/hooks/useConversationListSync';
import { isBackendHttpError } from '@/common/adapter/httpBridge';
import {
  getOrganizationBackendTeamIds,
  moveOrganizationTeamToWorkplace,
  useOrgStore,
} from '@/renderer/pages/organization/store/useOrgStore';
import { getDescendantTeamIds } from './utils/teamStorage';
import { TeamPageConfigModal } from '@/renderer/components/TeamConfigModal';
import { TeamLeaderControl, TeamMemberCliControl } from './components/TeamLeaderControl';
import {
  clearTeamCliSwitch,
  failTeamCliSwitch,
  getTeamCliSwitchState,
  isQuotaExhaustedError,
  startTeamCliSwitch,
  useTeamBackupLeader,
  type TeamLeaderProfile,
} from './hooks/useTeamBackupLeader';

const MoveToOrgModal = React.lazy(() => import('@/renderer/pages/organization/move/MoveToOrgModal'));

type Props = {
  team: TTeam;
  onNewChat?: () => void;
  onNewChatSideBySide?: () => void;
  onChatPromptSent?: (input: string) => void;
  headerExtra?: React.ReactNode;
};

const NON_ACP_BACKENDS = new Set(['aionrs', 'openclaw-gateway', 'nanobot', 'remote']);

function isAcpLikeBackend(backend: string | undefined): boolean {
  if (!backend) return false;
  return !NON_ACP_BACKENDS.has(backend);
}

type TeamPageContentProps = {
  team: TTeam;
  onNewChat?: () => void;
  onNewChatSideBySide?: () => void;
  onChatPromptSent?: (input: string) => void;
  headerExtra?: React.ReactNode;
  onRenameTeam: (new_name: string) => Promise<boolean>;
  warmupPhase: TeamWarmupPhase;
  warmupRuntimeStatus: Map<string, TeamWarmupMemberState>;
  onRetryWarmup: () => void;
};

const contextResetAvailabilityMessageKey = (availability: TeamContextResetAvailability) => {
  switch (availability) {
    case 'initializing':
      return 'team.agentActions.disabled.initializing' as const;
    case 'busy':
      return 'team.agentActions.disabled.busy' as const;
    case 'dormant':
      return 'team.agentActions.disabled.dormant' as const;
    case 'failed':
      return 'team.agentActions.disabled.failed' as const;
    case 'removing':
      return 'team.agentActions.disabled.removing' as const;
    case 'session_stopped':
      return 'team.agentActions.disabled.sessionStopped' as const;
    case 'unsupported':
      return 'team.agentActions.disabled.unsupported' as const;
    case 'leader_not_targetable':
      return 'team.agentActions.disabled.leaderNotTargetable' as const;
    case 'ready':
      return 'team.agentActions.label' as const;
  }
};

const resolveRuntimeActionAvailability = ({
  warmupStatus,
  warmupDisabled,
  slotWork,
  sessionStopped,
  fallbackAvailability,
}: {
  warmupStatus?: AcpWarmupStatus;
  warmupDisabled: boolean;
  slotWork?: ITeamSlotWork;
  sessionStopped: boolean;
  fallbackAvailability: TeamContextResetAvailability;
}): TeamContextResetAvailability => {
  if (sessionStopped || slotWork?.blocked_reason === 'session_stopped') return 'session_stopped';
  if (slotWork?.blocked_reason === 'removing') return 'removing';
  if (warmupDisabled || warmupStatus === 'pending' || slotWork?.blocked_reason === 'runtime_starting') {
    return 'initializing';
  }
  if (warmupStatus === 'dormant') return 'dormant';
  if (warmupStatus === 'failed' || slotWork?.blocked_reason === 'runtime_failed') return 'failed';
  if (
    slotWork?.active_turn_id ||
    (slotWork?.queued_foreground_count ?? 0) > 0 ||
    (slotWork?.queued_background_count ?? 0) > 0
  ) {
    return 'busy';
  }
  if (warmupStatus === 'ready') return 'ready';
  return fallbackAvailability;
};

const teamWarmupPhaseAvailability = (phase: TeamWarmupPhase): TeamContextResetAvailability => {
  switch (phase) {
    case 'ready':
      return 'ready';
    case 'error':
      return 'failed';
    case 'warming':
      return 'initializing';
  }
};

const contextResetErrorMessageKey = (error: unknown) => {
  if (!isBackendHttpError(error)) return 'team.agentActions.contextReset.failed' as const;
  switch (error.code) {
    case 'TEAM_MEMBER_BUSY':
      return 'team.agentActions.disabled.busy' as const;
    case 'TEAM_MEMBER_RUNTIME_STARTING':
      return 'team.agentActions.disabled.initializing' as const;
    case 'TEAM_MEMBER_DORMANT':
      return 'team.agentActions.disabled.dormant' as const;
    case 'TEAM_MEMBER_RUNTIME_FAILED':
      return 'team.agentActions.disabled.failed' as const;
    case 'TEAM_MEMBER_REMOVING':
      return 'team.agentActions.disabled.removing' as const;
    case 'TEAM_SESSION_STOPPED':
      return 'team.agentActions.disabled.sessionStopped' as const;
    case 'TEAM_MEMBER_UNSUPPORTED':
      return 'team.agentActions.disabled.unsupported' as const;
    case 'TEAM_CONTEXT_RESET_LEADER_NOT_TARGETABLE':
      return 'team.agentActions.disabled.leaderNotTargetable' as const;
    default:
      return 'team.agentActions.contextReset.failed' as const;
  }
};

const TeamAgentActions: React.FC<{
  assistant: TeamAssistant;
  team_id: string;
  runtimeAvailability: TeamContextResetAvailability;
  contextResetAvailability: TeamContextResetAvailability;
  onRuntimeChanged: () => Promise<void>;
}> = ({ assistant, team_id, runtimeAvailability, contextResetAvailability, onRuntimeChanged }) => {
  const { t } = useTranslation();
  const teamTarget = useMemo(() => ({ team_id, slot_id: assistant.slot_id }), [assistant.slot_id, team_id]);
  const { restart, restarting } = useAcpRuntimeRestart({
    conversation_id: assistant.conversation_id,
    team: teamTarget,
  });
  const [resetting, setResetting] = useState(false);
  const reconnectDisabled = runtimeAvailability !== 'ready';
  const reconnectDisabledReason = reconnectDisabled
    ? t(contextResetAvailabilityMessageKey(runtimeAvailability))
    : undefined;
  const contextResetDisabled = contextResetAvailability !== 'ready';
  const contextResetDisabledReason = contextResetDisabled
    ? t(contextResetAvailabilityMessageKey(contextResetAvailability))
    : undefined;

  const confirmReconnect = useCallback(() => {
    if (reconnectDisabled || restarting || resetting) return;
    Modal.confirm({
      title: t('agent.runtimeRestart.tooltip'),
      content: t('agent.runtimeRestart.confirmContent'),
      okText: t('common.confirm'),
      cancelText: t('common.cancel'),
      onOk: async () => {
        try {
          await restart();
          await onRuntimeChanged();
        } catch {
          // The shared restart action already presents the localized failure.
        }
      },
    });
  }, [onRuntimeChanged, reconnectDisabled, restart, restarting, resetting, t]);

  const confirmContextReset = useCallback(() => {
    if (contextResetDisabled || restarting || resetting) return;
    Modal.confirm({
      title: t('team.agentActions.contextReset.confirmTitle', { memberName: assistant.assistant_name }),
      content: t('team.agentActions.contextReset.confirmContent'),
      okText: t('team.agentActions.contextReset.confirm'),
      cancelText: t('common.cancel'),
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        setResetting(true);
        try {
          const outcome = await ipcBridge.team.resetAgentContext.invoke(teamTarget);
          if (outcome.reset_status === 'completed' && outcome.runtime_status === 'ready') {
            Message.success(t('team.agentActions.contextReset.success', { memberName: assistant.assistant_name }));
          } else if (outcome.reset_status === 'completed') {
            Message.warning(
              t('team.agentActions.contextReset.partialSuccess', { memberName: assistant.assistant_name })
            );
          } else {
            Message.error(t('team.agentActions.contextReset.notApplied'));
          }
          await Promise.all([revalidateAcpConfigOptions(assistant.conversation_id), onRuntimeChanged()]);
        } catch (error) {
          Message.error(t(contextResetErrorMessageKey(error)));
        } finally {
          setResetting(false);
        }
      },
    });
  }, [
    assistant.assistant_name,
    assistant.conversation_id,
    contextResetDisabled,
    onRuntimeChanged,
    restarting,
    resetting,
    t,
    teamTarget,
  ]);

  const actionContent = (title: string, description: string, reason?: string) => (
    <Tooltip content={reason} disabled={!reason} position='right'>
      <div className='flex min-w-220px flex-col py-2px'>
        <span className='text-13px'>{title}</span>
        <span className='text-12px text-t-secondary whitespace-normal'>{reason ?? description}</span>
      </div>
    </Tooltip>
  );
  const menu = (
    <Menu
      onClickMenuItem={(key) => {
        if (key === 'reconnect') confirmReconnect();
        if (key === 'context-reset') confirmContextReset();
      }}
    >
      <Menu.Item key='reconnect' disabled={reconnectDisabled || restarting || resetting}>
        {actionContent(
          t('agent.runtimeRestart.tooltip'),
          t('team.agentActions.reconnectDescription'),
          reconnectDisabledReason
        )}
      </Menu.Item>
      <Menu.Item
        key='context-reset'
        disabled={contextResetDisabled || restarting || resetting}
        style={{ color: 'rgb(var(--danger-6))' }}
      >
        {actionContent(
          t('team.agentActions.contextReset.title'),
          t('team.agentActions.contextReset.description'),
          contextResetDisabledReason
        )}
      </Menu.Item>
    </Menu>
  );

  return (
    <Dropdown trigger='click' droplist={menu} position='br' disabled={restarting || resetting}>
      <Tooltip content={t('team.agentActions.label')}>
        <Button
          type='text'
          size='mini'
          className='h-28px w-28px'
          loading={restarting || resetting}
          icon={<MoreOne theme='outline' size='14' fill='currentColor' />}
          aria-label={t('team.agentActions.label')}
        />
      </Tooltip>
    </Dropdown>
  );
};

/** Teammate action & model controls rendered either in Row 2 (single view / 1-agent) or in the column header (parallel view) */
const TeamAgentControls: React.FC<{
  assistant: TeamAssistant;
  team_id: string;
  isLeader: boolean;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  teamRunView: TeamRunViewState;
  onRunStateStale: ReturnType<typeof useTeamRunView>['reconcile'];
  warmupStatus?: AcpWarmupStatus;
  fallbackAvailability: TeamContextResetAvailability;
  warmupDisabled?: boolean;
  conversation?: TChatConversation | null;
  onRuntimeChanged?: () => Promise<void>;
  historyItems?: ChatHistoryItem[];
  onSelectHistory?: (teamId: string) => void;
}> = ({
  assistant,
  team_id,
  isLeader,
  isFullscreen = false,
  onToggleFullscreen,
  teamRunView,
  onRunStateStale,
  warmupStatus,
  fallbackAvailability,
  warmupDisabled,
  conversation: propConversation,
  onRuntimeChanged: propOnRuntimeChanged,
  historyItems,
  onSelectHistory,
}) => {
  const { t } = useTranslation();

  const { data: fetchedConversation, mutate: mutateConversation } = useSWR(
    !propConversation && assistant.conversation_id ? ['team-conversation', assistant.conversation_id] : null,
    () => getConversationOrNull(assistant.conversation_id)
  );
  const conversation = propConversation ?? fetchedConversation;

  const isAionrs = conversation?.type === 'aionrs';
  const isAcpLike = conversation?.type === 'acp' || isAcpLikeBackend(assistant.assistant_backend);
  const cronJobId = resolveCronJobId(conversation?.extra);

  const runtimeActionAvailability = resolveRuntimeActionAvailability({
    warmupStatus,
    warmupDisabled: Boolean(warmupDisabled),
    slotWork: teamRunView.slotWorkBySlot[assistant.slot_id],
    sessionStopped: teamRunView.sessionStopped,
    fallbackAvailability,
  });
  const restartDisabled = runtimeActionAvailability !== 'ready';
  const contextResetAvailability =
    assistant.role === 'leader'
      ? 'leader_not_targetable'
      : assistant.context_reset.supported
        ? runtimeActionAvailability
        : assistant.context_reset.availability;

  const handleRuntimeChanged = useCallback(async () => {
    if (propOnRuntimeChanged) {
      await propOnRuntimeChanged();
    } else {
      await Promise.all([mutateConversation(), onRunStateStale('context-reset.result')]);
    }
  }, [propOnRuntimeChanged, mutateConversation, onRunStateStale]);

  return (
    <div className='flex items-center gap-8px shrink-0'>
      {conversation && <CronJobManager conversation_id={conversation.id} cron_job_id={cronJobId} />}
      {assistant.conversation_id && !isAionrs && isAcpLike && isLeader && (
        <div className='shrink-0'>
          <AcpRuntimeRestartButton
            conversation_id={assistant.conversation_id}
            team={{ team_id, slot_id: assistant.slot_id }}
            availability={restartDisabled ? 'initializing' : 'ready'}
            disabled={restartDisabled}
            disabledReason={
              restartDisabled ? t(contextResetAvailabilityMessageKey(runtimeActionAvailability)) : undefined
            }
          />
        </div>
      )}
      {assistant.conversation_id && !isAionrs && isAcpLike && !isLeader && (
        <div className='shrink-0'>
          <TeamAgentActions
            assistant={assistant}
            team_id={team_id}
            runtimeAvailability={runtimeActionAvailability}
            contextResetAvailability={contextResetAvailability}
            onRuntimeChanged={handleRuntimeChanged}
          />
        </div>
      )}
      {historyItems && onSelectHistory && (
        <ChatHistoryButton
          items={historyItems}
          activeId={team_id}
          onSelect={onSelectHistory}
          size='mini'
          title={t('team.history.entityTitle', {
            defaultValue: '{{name}} history',
            name: assistant.assistant_name,
          })}
          testId={`team-slot-history-btn-${assistant.slot_id}`}
        />
      )}
      {onToggleFullscreen && (
        <Tooltip content={isFullscreen ? t('team.view.parallel') : t('team.view.single')} position='bottom'>
          <Button
            type='text'
            size='mini'
            aria-label={t(isFullscreen ? 'team.view.parallel' : 'team.view.single')}
            className='shrink-0 flex items-center justify-center leading-none cursor-pointer hover:bg-[var(--fill-3)] p-4px rd-4px text-[color:var(--color-text-3)] hover:text-[color:var(--color-text-1)] transition-colors'
            onClick={() => onToggleFullscreen()}
          >
            {isFullscreen ? <OffScreen size='16' fill='currentColor' /> : <FullScreen size='16' fill='currentColor' />}
          </Button>
        </Tooltip>
      )}
    </div>
  );
};

/** Fetches conversation for a single assistant and renders TeamChatView */
const AssistantChatSlot: React.FC<{
  assistant: TeamAssistant;
  team_id: string;
  isLeader: boolean;
  organizationTeam: boolean;
  /** 成员身份色（列头名字 / 列身淡底）。 */
  color: string;
  onToggleFullscreen?: () => void;
  teamRunView: TeamRunViewState;
  onTeamEditor: (proposal: string) => void;
  onTeamRunAck: ReturnType<typeof useTeamRunView>['applyAck'];
  onTeamSlotPaused: ReturnType<typeof useTeamRunView>['applyLocalPause'];
  onRunStateStale: ReturnType<typeof useTeamRunView>['reconcile'];
  /** Teammate runtime status observed after subscribing to warmup events. */
  warmupStatus?: AcpWarmupStatus;
  /** Server-derived fallback used when the renderer subscribed after the runtime event. */
  fallbackAvailability: TeamContextResetAvailability;
  /** 整队 warming 期间为 true —— 此时不下发手动触发器。 */
  warmupDisabled?: boolean;
  /** 是否展示独立列头（单聊视图与单成员时隐藏，由顶部 Row 2 统一呈现） */
  showHeader?: boolean;
  leaderControl?: React.ReactNode;
  onPromptSent?: (payload: { input: string; files?: ChatFileRef[]; slot_id?: string }) => void;
  historyItems?: ChatHistoryItem[];
  onSelectHistory?: (teamId: string) => void;
}> = React.memo(
  ({
    assistant,
    team_id,
    isLeader,
    organizationTeam,
    color,
    onToggleFullscreen,
    teamRunView,
    onTeamEditor,
    onTeamRunAck,
    onTeamSlotPaused,
    onRunStateStale,
    warmupStatus,
    fallbackAvailability,
    warmupDisabled,
    showHeader = true,
    leaderControl,
    onPromptSent,
    historyItems,
    onSelectHistory,
  }) => {
    const { data: conversation, mutate: mutateConversation } = useSWR(
      assistant.conversation_id ? ['team-conversation', assistant.conversation_id] : null,
      () => getConversationOrNull(assistant.conversation_id)
    );

    const handleRuntimeChanged = useCallback(async () => {
      await Promise.all([mutateConversation(), onRunStateStale('context-reset.result')]);
    }, [mutateConversation, onRunStateStale]);

    const handleSlotRunStateStale = useCallback(() => onRunStateStale('pause.result'), [onRunStateStale]);

    return (
      <div
        className={classNames('flex flex-col h-full w-full min-w-0', organizationTeam && orgChatStyles.slot)}
        style={organizationTeam ? undefined : { background: `color-mix(in srgb, ${color} 4%, var(--bg-base))` }}
      >
        {showHeader && (
          <div
            className={classNames(
              'flex items-center justify-between gap-8px px-12px shrink-0 border-b border-solid border-[color:var(--border-base)] relative z-10',
              organizationTeam ? orgChatStyles.slotHeader : 'h-36px bg-1'
            )}
          >
            <TeamAgentIdentity
              assistant_name={assistant.assistant_name}
              assistant_backend={assistant.assistant_backend}
              icon={assistant.icon}
              conversation_id={assistant.conversation_id}
              isLeader={isLeader}
              className='min-w-0'
              nameClassName='text-13px font-600'
              nameStyle={{ color }}
            />
            <TeamAgentControls
              assistant={assistant}
              team_id={team_id}
              isLeader={isLeader}
              onToggleFullscreen={onToggleFullscreen}
              teamRunView={teamRunView}
              onRunStateStale={onRunStateStale}
              warmupStatus={warmupStatus}
              fallbackAvailability={fallbackAvailability}
              warmupDisabled={warmupDisabled}
              conversation={conversation}
              onRuntimeChanged={handleRuntimeChanged}
              historyItems={historyItems}
              onSelectHistory={onSelectHistory}
            />
          </div>
        )}
        <div className='relative flex flex-col flex-1 min-h-0 w-full min-w-0'>
          {conversation ? (
            <TeamChatView
              conversation={conversation as TChatConversation}
              organizationTeam={organizationTeam}
              assignedModel={assistant.model}
              modelWarmup={
                !isLeader
                  ? {
                      status:
                        warmupStatus ?? (!warmupDisabled && fallbackAvailability === 'ready' ? 'ready' : 'dormant'),
                      trigger: warmupDisabled
                        ? undefined
                        : async () => {
                            await ipcBridge.team.attachAgent.invoke({ team_id, slot_id: assistant.slot_id });
                          },
                    }
                  : undefined
              }
              leaderControl={leaderControl}
              team_id={team_id}
              slot_id={assistant.slot_id}
              assistant_name={assistant.assistant_name}
              assistant_backend={assistant.assistant_backend}
              agent_icon={assistant.icon}
              isLeader={isLeader}
              teamRunView={teamRunView}
              onTeamEditor={onTeamEditor}
              onTeamRunAck={onTeamRunAck}
              onTeamSlotPaused={onTeamSlotPaused}
              onRunStateStale={handleSlotRunStateStale}
              onPromptSent={onPromptSent}
            />
          ) : (
            <div className='flex flex-1 items-center justify-center'>
              <Spin loading />
            </div>
          )}
        </div>
      </div>
    );
  }
);

/** Top header "+ New chat" control with dropdown for current window vs side-by-side mode. */
export const TeamNewChatButton: React.FC<{
  onNewChat: () => void;
  onNewChatSideBySide?: () => void;
}> = ({ onNewChat, onNewChatSideBySide }) => {
  const { t } = useTranslation();
  if (!onNewChatSideBySide) {
    return (
      <Button type='text' size='small' icon={<Plus />} onClick={onNewChat} data-testid='team-header-new-chat-btn'>
        {t('team.organization.newChat')}
      </Button>
    );
  }
  return (
    <Dropdown
      trigger='click'
      position='br'
      droplist={
        <Menu>
          <Menu.Item key='current' onClick={onNewChat} data-testid='team-new-chat-current-window'>
            {t('team.organization.newChatCurrentWindow')}
          </Menu.Item>
          <Menu.Item key='split' onClick={onNewChatSideBySide} data-testid='team-new-chat-side-by-side'>
            {t('team.organization.newChatSideBySide')}
          </Menu.Item>
        </Menu>
      }
    >
      <Button type='text' size='small' icon={<Plus />} data-testid='team-header-new-chat-btn'>
        {t('team.organization.newChat')}
        <Down theme='outline' size='12' className='ml-4px' />
      </Button>
    </Dropdown>
  );
};

/** Inner component that reads active tab from context and renders the chat layout */
const TeamPageContent: React.FC<TeamPageContentProps> = ({
  team,
  onNewChat,
  onNewChatSideBySide,
  onChatPromptSent,
  headerExtra,
  onRenameTeam,
  warmupPhase,
  warmupRuntimeStatus,
  onRetryWarmup,
}) => {
  const { t } = useTranslation();
  const layoutContext = useLayoutContext();
  const organizationPreviewHosted = layoutContext?.organizationPreviewHosted;
  const isMobile = layoutContext?.isMobile ?? false;
  const navigate = useNavigate();
  const { mutate: globalMutate } = useSWRConfig();
  const { teams: allTeams, mutate: mutateTeams } = useTeamList();
  const { teams: workplaceTeams, mutate: mutateWorkplaceTeams } = useTeamList('workplace');
  const { groups: workplaceChatGroups } = useWorkplaceTeamChatGroups();
  const {
    activeScope: orgActiveScope,
    hierarchy: orgHierarchy,
    projects: orgStoreProjects,
    selectedProjectId,
  } = useOrgStore();
  const [isMoveToOrgVisible, setIsMoveToOrgVisible] = useState(false);
  const [teamProposal, setTeamProposal] = useState<string>();
  const isWorkplaceTeam = useMemo(() => {
    if (team.mode) return team.mode === 'workplace';
    if (orgActiveScope === 'organization') return false;
    return !getOrganizationBackendTeamIds().has(team.id);
  }, [orgActiveScope, team.id, team.mode, orgHierarchy, orgStoreProjects]);
  const historySourceTeams = isWorkplaceTeam ? workplaceTeams : allTeams;
  const teamHistoryItems = useMemo(
    () =>
      nativeTeamsToHistoryItems(historySourceTeams ?? [], {
        currentTeamId: team.id,
        untitledLabel: t('team.history.untitled', { defaultValue: 'Untitled chat' }),
      }),
    [historySourceTeams, team.id, t]
  );
  const handleSelectTeamHistory = useCallback(
    (targetTeamId: string) => {
      if (targetTeamId !== team.id) {
        void navigate(`/team/${targetTeamId}`);
      }
    },
    [navigate, team.id]
  );

  useEffect(() => {
    if (!isWorkplaceTeam || !team.id) return;
    const owningGroup = workplaceChatGroups.find(
      (g) => g.groupId === team.id || g.chats.some((c) => c.chatId === team.id)
    );
    if (owningGroup && owningGroup.activeChatId !== team.id) {
      setGroupActiveChat(owningGroup.groupId, team.id);
    }
  }, [isWorkplaceTeam, team.id, workplaceChatGroups]);
  const descendantSubTeams = useMemo(() => {
    if (!allTeams?.length) return [];
    const ids = new Set(getDescendantTeamIds(allTeams, team.id));
    return allTeams.filter((item) => ids.has(item.id));
  }, [allTeams, team.id]);
  const parentTeam = useMemo(
    () => (team.parentId ? allTeams?.find((t) => t.id === team.parentId) : undefined),
    [allTeams, team.parentId]
  );
  useActiveLease({ type: 'team', id: team.id });
  const location = useLocation();
  const { assistants, activeSlotId, switchTab, colorOf, colorOfConversation, statusMap } = useTeamTabs();
  const appliedNotificationConvRef = useRef<string | null>(null);
  const [, messageContext] = Message.useMessage({ maxCount: 1 });

  // Focus the specific teammate slot when arriving from a notification click (?conversationId=...).
  useEffect(() => {
    const targetConversationId = new URLSearchParams(location.search).get('conversationId');
    if (!targetConversationId) {
      appliedNotificationConvRef.current = null;
      return;
    }
    const key = `${team.id}:${targetConversationId}`;
    if (appliedNotificationConvRef.current === key) return;
    const matched = assistants.find((assistant) => assistant.conversation_id === targetConversationId);
    if (!matched) return;
    appliedNotificationConvRef.current = key;
    if (matched.slot_id !== activeSlotId) {
      switchTab(matched.slot_id);
    }
  }, [activeSlotId, assistants, location.search, switchTab, team.id]);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const assistantRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [showLeftArrow, setShowLeftArrow] = useState(false);
  const [showRightArrow, setShowRightArrow] = useState(false);
  const { backupLeader, setBackupLeader } = useTeamBackupLeader(team.id);
  const failoverInProgressRef = useRef(false);
  const teamRunRef = useRef<ReturnType<typeof useTeamRunView> | null>(null);

  const switchSlotCliInPlace = useCallback(
    async (
      targetAssistant: TeamAssistant,
      nextProfile: TeamLeaderProfile,
      options?: { isLeader?: boolean; failoverFromError?: string }
    ) => {
      const sourceTeamId = team.id;
      const switchSlotKey = options?.isLeader ? undefined : targetAssistant.slot_id;
      if (getTeamCliSwitchState(sourceTeamId, switchSlotKey)?.status === 'switching') return;
      startTeamCliSwitch({
        teamId: sourceTeamId,
        slotId: switchSlotKey,
        target: options?.isLeader ? 'leader' : 'teammate',
        targetLabel: nextProfile.label,
      });
      try {
        let effectiveAssistantId = nextProfile.assistantId;
        const baseAssistantId = targetAssistant.assistant_id
          ? getBaseAssistantId({ id: targetAssistant.assistant_id })
          : undefined;
        const shouldBindSpecialistRuntime =
          Boolean(baseAssistantId && !isBareAssistant({ id: baseAssistantId })) &&
          nextProfile.isGeneratedCli === true &&
          Boolean(nextProfile.agentId);
        if (shouldBindSpecialistRuntime && baseAssistantId && nextProfile.agentId) {
          const resolveFn = typeof window !== 'undefined' ? window.electronAPI?.assistantResolveForRuntime : undefined;
          if (typeof resolveFn === 'function') {
            const resolved = await resolveFn({
              assistantId: baseAssistantId,
              targetAgentId: nextProfile.agentId,
            }).catch((): null => null);
            if (resolved?.success && resolved.data?.assistantId) {
              effectiveAssistantId = resolved.data.assistantId;
            }
          }
        }

        const effectiveBackend = nextProfile.backend || targetAssistant.assistant_backend;
        const resolvedModel =
          nextProfile.model ||
          (await resolveDefaultTeamAgentModel({
            assistant_id: effectiveAssistantId,
            assistant_backend: effectiveBackend,
          }));

        await ipcBridge.team.changeMemberClis.invoke({
          id: sourceTeamId,
          changes: [
            {
              slotId: targetAssistant.slot_id,
              from: targetAssistant.assistant_backend,
              cli: effectiveBackend,
              model: resolvedModel,
              assistantId: effectiveAssistantId,
              providerId: nextProfile.providerId,
            },
          ],
        });

        if (options?.isLeader && options.failoverFromError) {
          setBackupLeader(null);
        }

        if (!isWorkplaceTeam) {
          const { syncTeamDefaults } = await import('@renderer/pages/organization/store/useOrgStore');
          await syncTeamDefaults(sourceTeamId, [
            {
              ...targetAssistant,
              assistant_id: effectiveAssistantId,
              assistant_backend: effectiveBackend,
              model: resolvedModel,
            },
          ]).catch(() => {});
        }

        await Promise.all([
          globalMutate(`team/${sourceTeamId}`),
          mutateTeams(),
          targetAssistant.conversation_id
            ? globalMutate(['team-conversation', targetAssistant.conversation_id])
            : Promise.resolve(),
          targetAssistant.conversation_id
            ? refreshConversationCache(targetAssistant.conversation_id).catch(() => {})
            : Promise.resolve(),
        ]);

        await ipcBridge.team.ensureSession.invoke({ team_id: sourceTeamId }).catch(() => {});
        await teamRunRef.current?.reconcile('cli-switch').catch(() => {});
        if (targetAssistant.conversation_id) {
          await revalidateAcpConfigOptions(targetAssistant.conversation_id).catch(() => {});
        }

        clearTeamCliSwitch(sourceTeamId, switchSlotKey);
        if (options?.isLeader) {
          Message.success(`Switched team leader for ${team.name} to ${nextProfile.label}.`);
          if (options.failoverFromError) {
            await ipcBridge.team.sendMessage
              .invoke({
                team_id: sourceTeamId,
                input: `[Leader Failover] The previous team leader hit a quota/rate limit (${options.failoverFromError}). You are now the active team leader (${nextProfile.label}). Review the current team state and continue the work without losing context.`,
              })
              .catch(() => {});
          }
        } else {
          Message.success(
            t('team.organization.switchTeammateCliSuccess', {
              name: targetAssistant.assistant_name,
              target: nextProfile.label,
              defaultValue: 'Switched {{name}} CLI to {{target}}.',
            })
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failTeamCliSwitch({ teamId: sourceTeamId, slotId: switchSlotKey, error: message });
        if (options?.isLeader) {
          Message.error(`Failed to switch team leader: ${message}`);
        } else {
          Message.error(
            t('team.organization.switchTeammateCliFailed', {
              name: targetAssistant.assistant_name,
              error: message,
              defaultValue: 'Failed to switch {{name}} CLI: {{error}}',
            })
          );
        }
      }
    },
    [globalMutate, isWorkplaceTeam, mutateTeams, setBackupLeader, t, team.id, team.name]
  );

  const handleSwitchLeader = useCallback(
    async (nextLeader: TeamLeaderProfile, options?: { failoverFromError?: string }) => {
      const primaryLeader =
        assistants.find((a) => a.role === 'leader') ?? team.assistants.find((a) => a.role === 'leader');
      if (!primaryLeader) {
        Message.error('Team leader is unavailable.');
        return;
      }
      await switchSlotCliInPlace(primaryLeader, nextLeader, {
        isLeader: true,
        failoverFromError: options?.failoverFromError,
      });
    },
    [assistants, switchSlotCliInPlace, team.assistants]
  );

  const handleSwitchTeammate = useCallback(
    async (assistant: TeamAssistant, nextProfile: TeamLeaderProfile) => {
      await switchSlotCliInPlace(assistant, nextProfile, { isLeader: false });
    },
    [switchSlotCliInPlace]
  );

  // 视图模式（并行/活跃/单聊/看板），按团队记忆。单聊 = 全屏当前选中成员。
  const [viewMode, setViewMode] = useTeamViewMode(team.id);
  const isSingleView = viewMode === 'single';
  const isActiveOnlyView = viewMode === 'active';
  const [taskEpoch, setTaskEpoch] = useState(0);

  const activeAssistant = assistants.find((assistant) => assistant.slot_id === activeSlotId);
  const leadAssistant = assistants.find((assistant) => assistant.role === 'leader');

  useEffect(() => {
    if (!backupLeader || !leadAssistant?.slot_id) return;
    const unsubscribe = ipcBridge.team.agentRuntimeStatusChanged.on((event) => {
      if (event.team_id !== team.id || event.slot_id !== leadAssistant.slot_id) return;
      if (event.status !== 'failed' || !isQuotaExhaustedError(event.error)) return;
      if (failoverInProgressRef.current) return;
      failoverInProgressRef.current = true;
      Message.warning(`Primary leader hit quota limit. Failing over to backup leader ${backupLeader.label}...`);
      void handleSwitchLeader(backupLeader, { failoverFromError: event.error }).catch((err: unknown) => {
        failoverInProgressRef.current = false;
        Message.error(`Automatic leader failover failed: ${err instanceof Error ? err.message : String(err)}`);
      });
    });
    return () => {
      unsubscribe?.();
    };
  }, [backupLeader, handleSwitchLeader, leadAssistant?.slot_id, team.id]);
  const teamRun = useTeamRunView(team.id);
  teamRunRef.current = teamRun;
  const watchdog = useTeamWatchdog({ team_id: team.id, teamRun, statusMap, assistants, enabled: !isWorkplaceTeam });

  // 进团队 warmup：以团队会话整体就绪为闸门（ensureSession resolve = 全员成功）。遮罩覆盖对话区。
  // runtimeStatus 是各成员逐个的真实唤醒信号，用于遮罩头像的「唤醒中→点亮」及失败态定位。
  // 仅在「唤醒进行中」禁用改成员；失败态（error/timeout）要放开，让用户能移除失败成员来自救。
  const isWarmingUp = warmupPhase === 'warming';
  const { isBrowserOpen, setIsBrowserOpen, browserUrl, setBrowserUrl, maxBrowserWidth } = useBrowserPanelState(
    team.id ? `team:${team.id}` : ''
  );

  const { splitRatio: browserWidthPx, createDragHandle: createBrowserDragHandle } = useResizableSplit({
    unit: 'px',
    defaultWidth: BROWSER_PANEL_DEFAULT_WIDTH,
    minWidth: BROWSER_PANEL_MIN_WIDTH,
    maxWidth: maxBrowserWidth,
    storageKey: 'aionui-team-browser-width-px',
  });

  const leaderConversationId = leadAssistant?.conversation_id ?? '';
  const isLeaderAssistant = activeAssistant?.role === 'leader';
  const allConversationIds = useMemo(
    () => assistants.map((assistant) => assistant.conversation_id).filter(Boolean),
    [assistants]
  );
  const runtimeStartingConversationIds = useMemo(
    () =>
      new Set(
        assistants
          .filter((assistant) => teamRun.state.slotWorkBySlot[assistant.slot_id]?.blocked_reason === 'runtime_starting')
          .map((assistant) => assistant.conversation_id)
          .filter(Boolean)
      ),
    [assistants, teamRun.state.slotWorkBySlot]
  );

  // Fetch leader assistant's conversation for the workspace sider. Its
  // project_id (populated by the shared mapper) is the team's project.
  const { data: dispatchConversation, mutate: mutateDispatchConversation } = useSWR(
    leadAssistant?.conversation_id ? ['team-conversation', leadAssistant.conversation_id] : null,
    () => getConversationOrNull(leadAssistant!.conversation_id)
  );
  const leaderConversationIdForProject = leadAssistant?.conversation_id;
  // Prefer the synchronous list-snapshot project id for the leader conversation
  // so switching teams publishes the project immediately. `dispatchConversation`
  // is an async SWR fetch that previously lagged the switch, leaving the prior
  // team's Explorer tree painted until it resolved. Snapshot miss (cold start /
  // row not yet loaded) falls back to the fetched conversation's project_id.
  const snapshotTeamProjectId = leaderConversationIdForProject
    ? getSnapshotConversationProjectId(leaderConversationIdForProject)
    : undefined;
  const teamProjectId =
    snapshotTeamProjectId !== undefined ? snapshotTeamProjectId : (dispatchConversation?.project_id ?? null);

  // Publish the team's project so the Layout-level Explorer host renders it —
  // mirrors conversation/index.tsx (project-scoped, persistent across agent-tab
  // switches; the Explorer host does not remount within the same team/project).
  useEffect(() => {
    setCurrentProject(teamProjectId);
  }, [teamProjectId]);

  // Publish the active member column's conversation id so the Explorer's "add to
  // chat" targets the focused column's send box (activeSlotId defaults to the
  // leader; every column is a real agent conversation). Only meaningful once the
  // team is project-bound (host visible).
  useEffect(() => {
    setCurrentConversation(teamProjectId ? (activeAssistant?.conversation_id ?? null) : null);
  }, [teamProjectId, activeAssistant?.conversation_id]);

  // Backfill catch-up: the leader conversation lazily backfills its project_id on
  // resume and the backend emits one `conversation.listChanged` when it lands;
  // refetch the leader conversation so the populated project_id flows through.
  // (Same responsive path as conversation/index.tsx — no polling.)
  useEffect(() => {
    if (!leaderConversationIdForProject) return;
    return ipcBridge.conversation.listChanged.on((event) => {
      if (event.conversation_id !== leaderConversationIdForProject) return;
      if (event.action !== 'updated' && event.action !== 'created') return;
      void mutateDispatchConversation();
    });
  }, [leaderConversationIdForProject, mutateDispatchConversation]);

  // Use team workspace if specified, otherwise fall back to leader assistant's conversation workspace (temp workspace)
  const teamWorkspaceView = resolveTeamWorkspaceView(
    team.workspace,
    (dispatchConversation?.extra as { workspace?: string } | undefined)?.workspace
  );
  const effectiveWorkspace = teamWorkspaceView.workspacePath;
  // For project teams the file panel is the Layout-level Explorer host (gated on
  // project_id), so ChatLayout's own workspace sider is disabled — mirrors
  // ChatConversation's `workspaceEnabled && !project_id`.
  const workspaceEnabled = !teamProjectId;
  // Team is "user-picked" only when team.workspace was explicitly set at team
  // creation. Falling back to a leader assistant's auto-temp workspace counts as
  // temporary, mirroring single-chat behavior.
  const isTeamWorkspaceTemporary = teamWorkspaceView.isTemporaryWorkspace;

  // Mirror conversation/index.tsx: close preview only when the isolation scope
  // changes, keep it open when switching between teams that share the same scope.
  // Scope is project (falling back to workspace until the leader conversation's
  // project_id is populated).
  const { closePreviewIfScopeChanged } = usePreviewContext();
  useEffect(() => {
    if (!organizationPreviewHosted)
      closePreviewIfScopeChanged(previewScopeKey(teamProjectId, effectiveWorkspace ?? null));
  }, [teamProjectId, effectiveWorkspace, closePreviewIfScopeChanged, organizationPreviewHosted]);

  const siderTitle = useMemo(
    () => (
      <div className='flex items-center justify-between'>
        <span className='text-16px font-bold text-t-primary'>{t('conversation.workspace.title')}</span>
      </div>
    ),
    [t]
  );

  const sider = useMemo(() => {
    if (!workspaceEnabled) return <div />;
    if (!dispatchConversation) {
      return (
        <div className='flex items-center justify-center h-full'>
          <Spin />
        </div>
      );
    }
    return <ChatSlider conversation={dispatchConversation} />;
  }, [workspaceEnabled, dispatchConversation]);

  const updateScrollArrows = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const hasOverflow = container.scrollWidth > container.clientWidth + 1;
    setShowLeftArrow(hasOverflow && container.scrollLeft > 10);
    setShowRightArrow(hasOverflow && container.scrollLeft + container.clientWidth < container.scrollWidth - 10);
  }, []);

  const visibleActiveSlotIds = useMemo(() => {
    if (!isActiveOnlyView) return null;
    const ids = new Set<string>();
    for (const assistant of assistants) {
      if (assistant.slot_id === leadAssistant?.slot_id || assistant.slot_id === activeSlotId) {
        ids.add(assistant.slot_id);
        continue;
      }
      const status = statusMap.get(assistant.slot_id)?.status;
      const work = teamRun.state.slotWorkBySlot?.[assistant.slot_id];
      if (status === 'active' || work?.state === 'starting' || work?.state === 'running') {
        ids.add(assistant.slot_id);
      }
    }
    return ids;
  }, [assistants, isActiveOnlyView, leadAssistant?.slot_id, activeSlotId, statusMap, teamRun.state.slotWorkBySlot]);

  const visiblePaneCount = visibleActiveSlotIds ? visibleActiveSlotIds.size : assistants.length;
  const lastVisibleSlotId = useMemo(() => {
    if (!visibleActiveSlotIds) return assistants[assistants.length - 1]?.slot_id;
    for (let i = assistants.length - 1; i >= 0; i--) {
      if (visibleActiveSlotIds.has(assistants[i].slot_id)) {
        return assistants[i].slot_id;
      }
    }
    return undefined;
  }, [assistants, visibleActiveSlotIds]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (isSingleView || !container) {
      setShowLeftArrow(false);
      setShowRightArrow(false);
      return;
    }
    container.addEventListener('scroll', updateScrollArrows, { passive: true });
    window.addEventListener('resize', updateScrollArrows);
    const observer = new ResizeObserver(updateScrollArrows);
    observer.observe(container);
    updateScrollArrows();
    return () => {
      container.removeEventListener('scroll', updateScrollArrows);
      window.removeEventListener('resize', updateScrollArrows);
      observer.disconnect();
    };
    // The board replaces the chat viewport. Adding or removing slots can
    // change scroll width without resizing it.
  }, [updateScrollArrows, isSingleView, viewMode, assistants.length, visiblePaneCount, team.id]);

  const handleTabClick = useCallback(
    (slot_id: string) => {
      switchTab(slot_id);
      if (viewMode === 'board') {
        setViewMode('single');
        return;
      }
      // 单聊视图只显示选中成员，无需滚动定位/闪动；并行视图滚动到对应列并闪一下。
      if (isSingleView) return;
      requestAnimationFrame(() => {
        const el = assistantRefs.current[slot_id];
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' });
          // Flash: opacity 1→0→1
          setTimeout(() => {
            el.style.transition = 'opacity 150ms ease-out';
            el.style.opacity = '0';
            setTimeout(() => {
              el.style.transition = 'opacity 150ms ease-in';
              el.style.opacity = '1';
              setTimeout(() => {
                el.style.transition = '';
              }, 200);
            }, 150);
          }, 200);
        }
      });
    },
    [switchTab, viewMode, setViewMode, isSingleView]
  );

  const scrollToPrev = useCallback(() => {
    const idx = assistants.findIndex((assistant) => assistant.slot_id === activeSlotId);
    const target = idx > 0 ? idx - 1 : 0;
    if (assistants[target]) handleTabClick(assistants[target].slot_id);
  }, [assistants, activeSlotId, handleTabClick]);

  const scrollToNext = useCallback(() => {
    const idx = assistants.findIndex((assistant) => assistant.slot_id === activeSlotId);
    const target = idx >= 0 && idx < assistants.length - 1 ? idx + 1 : 0;
    if (assistants[target]) handleTabClick(assistants[target].slot_id);
  }, [assistants, activeSlotId, handleTabClick]);

  // Keyboard navigation: Alt+Left / Alt+Right to cycle through members
  useEffect(() => {
    if (assistants.length <= 1) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = (target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) {
        return;
      }
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        scrollToPrev();
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        scrollToNext();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [assistants.length, scrollToPrev, scrollToNext]);

  // Every time the page mounts, scroll + flash the active tab
  useEffect(() => {
    if (!isSingleView && activeSlotId && assistants.length > 0) {
      const timer = setTimeout(() => {
        const el = assistantRefs.current[activeSlotId];
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' });
          setTimeout(() => {
            el.style.transition = 'opacity 150ms ease-out';
            el.style.opacity = '0';
            setTimeout(() => {
              el.style.transition = 'opacity 150ms ease-in';
              el.style.opacity = '1';
              setTimeout(() => {
                el.style.transition = '';
              }, 200);
            }, 150);
          }, 200);
        }
      }, 100);
      return () => clearTimeout(timer);
    }
  }, []); // empty deps = only on mount

  // 并行视图下：当 activeSlotId 因程序化切换而变化（如「告诉 Leader」切到 Leader），
  // 把对应列滚动到可视区，避免选中的成员列不在画面中。
  useEffect(() => {
    if (isSingleView || !activeSlotId) return;
    const el = assistantRefs.current[activeSlotId];
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' });
  }, [activeSlotId, isSingleView]);

  // Track pending permission confirmation counts per assistant (requirements 5, 6, 7, 8)
  const { pendingCounts } = useTeamPendingPermissions(team.id, allConversationIds);

  // Build slot_id → pendingCount map for tab badge display
  const slotPendingCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const assistant of assistants) {
      if (assistant.conversation_id) {
        map.set(assistant.slot_id, pendingCounts[assistant.conversation_id] ?? 0);
      }
    }
    return map;
  }, [assistants, pendingCounts]);

  // warmup 失败的成员 slot 集合：胶囊头像标红。仅在失败态计算（进行中/就绪都无需标红）。
  const warmupFailedSlotIds = useMemo(() => {
    if (warmupPhase !== 'error') return undefined;
    const ids = new Set<string>();
    warmupRuntimeStatus.forEach((state, slot_id) => {
      if (state.status === 'failed') ids.add(slot_id);
    });
    return ids.size > 0 ? ids : undefined;
  }, [warmupPhase, warmupRuntimeStatus]);

  const isSingle = isSingleView || assistants.length === 1;
  const currentAssistant = activeAssistant ?? leadAssistant ?? assistants[0];
  const isCurrentLeader = currentAssistant ? currentAssistant.slot_id === leadAssistant?.slot_id : false;
  const currentAssistantIndex = currentAssistant ? assistants.indexOf(currentAssistant) : -1;
  const showPreviousMember = isSingleView ? currentAssistantIndex > 0 : showLeftArrow;
  const showNextMember = isSingleView
    ? currentAssistantIndex >= 0 && currentAssistantIndex < assistants.length - 1
    : showRightArrow;

  const rightControls =
    isSingle && currentAssistant ? (
      <TeamAgentControls
        key={currentAssistant.slot_id}
        assistant={currentAssistant}
        team_id={team.id}
        isLeader={isCurrentLeader}
        isFullscreen={isSingleView}
        onToggleFullscreen={assistants.length > 1 ? () => setViewMode(isSingleView ? 'parallel' : 'single') : undefined}
        teamRunView={teamRun.state}
        onRunStateStale={teamRun.reconcile}
        warmupStatus={warmupRuntimeStatus.get(currentAssistant.slot_id)?.status}
        fallbackAvailability={
          isCurrentLeader ? teamWarmupPhaseAvailability(warmupPhase) : currentAssistant.context_reset.availability
        }
        warmupDisabled={isWarmingUp}
      />
    ) : undefined;

  const tabsSlot = useMemo(
    () => (
      <TeamTabs
        onTabClick={handleTabClick}
        slotWorkBySlot={teamRun.state.slotWorkBySlot}
        pendingCounts={slotPendingCounts}
        warmingUp={isWarmingUp}
        organizationTeam={!isWorkplaceTeam}
        failedSlotIds={warmupFailedSlotIds}
        rightSlot={rightControls}
      />
    ),
    [
      teamRun.state.slotWorkBySlot,
      handleTabClick,
      slotPendingCounts,
      isWarmingUp,
      isWorkplaceTeam,
      warmupFailedSlotIds,
      rightControls,
    ]
  );

  return (
    <TeamPermissionProvider
      team_id={team.id}
      isLeaderAgent={isLeaderAssistant}
      leaderConversationId={leaderConversationId}
      allConversationIds={allConversationIds}
      runtimeStartingConversationIds={runtimeStartingConversationIds}
    >
      <TeamIdentityProvider colorOfConversation={colorOfConversation}>
        {messageContext}
        <ChatLayout
          title={team.name}
          siderTitle={siderTitle}
          sider={sider}
          workspaceEnabled={workspaceEnabled}
          previewHosted={Boolean(teamProjectId)}
          tabsSlot={tabsSlot}
          conversation_id={undefined}
          agent_name={undefined}
          workspacePath={effectiveWorkspace}
          isTemporaryWorkspace={isTeamWorkspaceTemporary}
          workspacePreferenceKey={team.id}
          onRenameTitle={onRenameTeam}
          headerExtra={
            <>
              {!isMobile && (
                <div className='flex items-center min-w-0 flex-1 overflow-hidden'>
                  <TeamActiveMembers
                    team_id={team.id}
                    assistants={assistants}
                    statusMap={statusMap}
                    activeSlotId={activeSlotId}
                    colorOf={colorOf}
                    onSelectMember={handleTabClick}
                    slotWorkBySlot={teamRun.state.slotWorkBySlot}
                    className='py-0 px-0'
                  />
                </div>
              )}
              <HeaderTools
                pinned={
                  assistants.length > 0 ? (
                    <Tooltip
                      content={t('team.configModal.openButtonTooltip', {
                        defaultValue: 'Configure models & permissions for all teammates',
                      })}
                      position='bottom'
                    >
                      <Button
                        size='small'
                        type='secondary'
                        icon={<SettingConfig theme='outline' size='14' />}
                        aria-label={t('team.configModal.openButtonTooltip', {
                          defaultValue: 'Configure models & permissions for all teammates',
                        })}
                        onClick={() => setTeamProposal('')}
                        data-testid='team-header-config-modal-btn'
                      />
                    </Tooltip>
                  ) : undefined
                }
                primary={
                  <>
                    {' '}
                    {/* Team Session Spend Badge — sums all team members in the current chat/task */}
                    {!isWorkplaceTeam && (
                      <SessionCostBadge
                        compact
                        conversationIds={allConversationIds}
                        onClick={() => navigate('/settings/costs')}
                      />
                    )}
                    {assistants.length > 1 ? <TeamViewToggle value={viewMode} onChange={setViewMode} /> : undefined}
                    <ChatHistoryButton
                      items={teamHistoryItems}
                      activeId={team.id}
                      onSelect={handleSelectTeamHistory}
                      onNewChat={onNewChat}
                      title={t('team.history.entityTitle', {
                        defaultValue: '{{name}} history',
                        name: team.name,
                      })}
                      testId='team-header-history-btn'
                    />
                  </>
                }
              >
                {/* Raise budget and resume button when watchdog hard-paused */}
                {!isWorkplaceTeam && watchdog.budgetState.isBudgetPaused && (
                  <Button
                    size='small'
                    type='primary'
                    status='warning'
                    onClick={() => void watchdog.raiseBudgetAndResumeRun()}
                    data-testid='raise-budget-resume-btn'
                  >
                    {t('team.budget.raiseAndResume', { defaultValue: 'Raise budget and resume' })}
                  </Button>
                )}

                {!isWorkplaceTeam && (
                  <TeamWatchdogToggle
                    intervalMs={watchdog.intervalMs}
                    onChangeInterval={watchdog.setIntervalMs}
                    onCheckAndRetryNow={watchdog.checkAndRetryNow}
                    isMonitoring={watchdog.isMonitoring}
                    isRecovering={watchdog.isRecovering}
                  />
                )}
                <TeamLeaderControl
                  team={team}
                  backupLeader={backupLeader}
                  onSetBackupLeader={setBackupLeader}
                  onSwitchLeader={(nextLeader) => handleSwitchLeader(nextLeader)}
                  disabled={
                    isWarmingUp ||
                    Boolean(teamRun.state.activeRun) ||
                    (leadAssistant ? statusMap.get(leadAssistant.slot_id)?.status === 'active' : false)
                  }
                />
                {headerExtra}
                <Tooltip content={t('conversation.browser.title', 'Browser')} position='bottom'>
                  <Button
                    size='small'
                    type={isBrowserOpen ? 'primary' : 'secondary'}
                    icon={<Browser theme='outline' size='14' />}
                    onClick={() => setIsBrowserOpen((prev) => !prev)}
                  />
                </Tooltip>
                {isWorkplaceTeam && (
                  <Tooltip
                    content={t('team.sider.moveToOrg', { defaultValue: 'Move to Organization' })}
                    position='bottom'
                  >
                    <Button
                      size='small'
                      type='secondary'
                      icon={<NetworkTree theme='outline' size='14' />}
                      aria-label={t('team.sider.moveToOrg', { defaultValue: 'Move to Organization' })}
                      onClick={() => setIsMoveToOrgVisible(true)}
                      data-testid='team-header-move-to-org-btn'
                    />
                  </Tooltip>
                )}
                {!isWorkplaceTeam && (
                  <Tooltip content={t('team.moveToWorkplace')} position='bottom'>
                    <Button
                      size='small'
                      type='secondary'
                      icon={<Workbench theme='outline' size='14' />}
                      aria-label={t('team.moveToWorkplace')}
                      onClick={() =>
                        Modal.confirm({
                          title: t('team.moveToWorkplace'),
                          content: t('team.moveToWorkplacePrompt'),
                          onOk: async () => {
                            try {
                              await moveOrganizationTeamToWorkplace(team.id, selectedProjectId ?? undefined);
                              await Promise.all([mutateTeams(), globalMutate('team/' + team.id)]);
                              navigate('/team/' + team.id);
                            } catch (error) {
                              console.error('[TeamPage] Workplace transfer failed:', error);
                              Message.error(t('team.moveToWorkplaceFailed'));
                              throw error;
                            }
                          },
                        })
                      }
                    />
                  </Tooltip>
                )}
                {isWorkplaceTeam && (
                  <TeamChatSwitcher
                    team={team}
                    allTeams={workplaceTeams}
                    onRefreshTeams={async () => {
                      await Promise.all([mutateTeams(), mutateWorkplaceTeams()]);
                    }}
                  />
                )}
                {onNewChat ? (
                  <TeamNewChatButton onNewChat={onNewChat} onNewChatSideBySide={onNewChatSideBySide} />
                ) : null}
              </HeaderTools>
            </>
          }
          headerLeading={
            <div className='flex items-center gap-6px'>
              <span className='inline-flex w-24px h-24px rounded-6px bg-fill-2 items-center justify-center shrink-0 leading-none text-t-primary border border-solid border-[color:var(--border-base)]'>
                <Peoples theme='outline' size='14' fill='currentColor' style={{ lineHeight: 0 }} />
              </span>
              {parentTeam && (
                <span
                  role='button'
                  onClick={() => navigate(`/team/${parentTeam.id}`)}
                  className='text-12px text-t-tertiary hover:text-primary-6 cursor-pointer max-w-120px truncate'
                  title={parentTeam.name}
                >
                  {parentTeam.name} /
                </span>
              )}
            </div>
          }
        >
          <div className='relative flex flex-row flex-1 h-full w-full overflow-hidden'>
            <div className='relative flex flex-col flex-1 h-full min-w-0 overflow-hidden'>
              <TeamWarmupOverlay
                phase={warmupPhase}
                assistants={assistants}
                runtimeStatus={warmupRuntimeStatus}
                colorOf={colorOf}
                onRetry={onRetryWarmup}
              />
              {viewMode === 'board' ? (
                // 看板视图：只读展现全队 mailbox 与 task-board。
                <div className='flex-1 h-full min-w-0'>
                  <TeamActivityView team={team} />
                </div>
              ) : (
                <>
                  {showPreviousMember && (
                    <Tooltip content={`${t('team.prevMember')} (Alt+←)`} position='right'>
                      <Button
                        type='text'
                        aria-label={t('team.prevMember')}
                        data-testid='team-columns-previous'
                        className='absolute start-0 top-0 bottom-0 w-48px z-20 flex items-center justify-center cursor-pointer group'
                        style={{ background: 'linear-gradient(90deg, var(--color-bg-1) 40%, transparent)' }}
                        onClick={scrollToPrev}
                      >
                        <div
                          className='w-32px h-32px rd-full flex items-center justify-center transition-transform duration-150 group-hover:scale-110'
                          style={{
                            background: 'var(--color-bg-3)',
                            border: '1.5px solid var(--color-border-2)',
                            lineHeight: 0,
                          }}
                        >
                          <Left size='18' fill='currentColor' style={{ color: 'var(--color-text-1)' }} />
                        </div>
                      </Button>
                    </Tooltip>
                  )}
                  <div
                    ref={scrollContainerRef}
                    data-testid='team-columns-scroll'
                    data-chat-composer-layout={isSingle ? 'single' : 'parallel'}
                    className={classNames(
                      'flex h-full w-full overflow-y-hidden',
                      isSingleView ? 'overflow-x-hidden' : 'overflow-x-auto [scrollbar-width:none]'
                    )}
                    style={{ scrollSnapType: isSingleView ? undefined : 'x proximity' }}
                  >
                    {/* Keep each chat mounted while changing how its pane is displayed. */}
                    {assistants.length === 0 ? (
                      <div className='flex-1 flex items-center justify-center' data-testid='team-no-members-empty'>
                        <OrgEmptyState
                          title={t('team.noMembersTitle')}
                          description={t('team.noMembersDescription')}
                          primaryAction={{
                            label: t('team.addMember.title', { defaultValue: 'Add member' }),
                            onClick: () => {
                              document.querySelector<HTMLElement>('[data-testid="team-tab-add-member"]')?.click();
                            },
                          }}
                        />
                      </div>
                    ) : null}
                    {assistants.map((assistant) => {
                      const isVisibleInActive = !visibleActiveSlotIds || visibleActiveSlotIds.has(assistant.slot_id);
                      const isSingleCol = visiblePaneCount <= 2;
                      const isLeaderSlot = assistant.slot_id === leadAssistant?.slot_id;
                      const isLastColumn = assistant.slot_id === lastVisibleSlotId;
                      return (
                        <ResizableChatPane
                          key={`${assistant.slot_id}-${taskEpoch}`}
                          initialWidth={400}
                          minWidth={
                            isSingleView || (isActiveOnlyView && visiblePaneCount === 1) ? 0 : isSingleCol ? 240 : 400
                          }
                          resizable={!isSingleView && !isLastColumn && isVisibleInActive}
                          paneRef={(el) => {
                            assistantRefs.current[assistant.slot_id] = el;
                          }}
                          data-slot-id={assistant.slot_id}
                          data-role={isLeaderSlot ? 'leader' : 'member'}
                          // In-flow gutter handle inside ResizableChatPane renders the divider between columns
                          // without overlapping the pane's vertical scrollbar.
                          className='relative h-full'
                          style={
                            // Always flex-grow to fill available space; each slot starts at 400px
                            // basis so the layout is stable, but spare room is distributed evenly
                            // instead of leaving empty gaps to the right. When the team is wider
                            // than the viewport we preserve the 400px floor (prevents shrinking
                            // into unreadable cards) so horizontal scroll kicks in naturally.
                            isSingleView
                              ? {
                                  display: assistant.slot_id === currentAssistant?.slot_id ? 'flex' : 'none',
                                  flex: '1 1 0',
                                }
                              : isActiveOnlyView
                                ? isVisibleInActive
                                  ? visiblePaneCount === 1
                                    ? { flex: '1 1 0' }
                                    : { scrollSnapAlign: 'start' }
                                  : { display: 'none' }
                                : { scrollSnapAlign: 'start' }
                          }
                        >
                          <AssistantChatSlot
                            assistant={assistant}
                            team_id={team.id}
                            organizationTeam={!isWorkplaceTeam}
                            isLeader={isLeaderSlot}
                            leaderControl={
                              isLeaderSlot ? (
                                <TeamLeaderControl
                                  composer
                                  team={team}
                                  backupLeader={backupLeader}
                                  onSetBackupLeader={setBackupLeader}
                                  onSwitchLeader={handleSwitchLeader}
                                  disabled={
                                    isWarmingUp ||
                                    Boolean(teamRun.state.activeRun) ||
                                    statusMap.get(assistant.slot_id)?.status === 'active'
                                  }
                                />
                              ) : (
                                <TeamMemberCliControl
                                  team={team}
                                  assistant={assistant}
                                  onSwitchTeammate={handleSwitchTeammate}
                                  disabled={
                                    isWarmingUp ||
                                    statusMap.get(assistant.slot_id)?.status === 'active' ||
                                    teamRun.state.slotWorkBySlot[assistant.slot_id]?.state === 'starting' ||
                                    teamRun.state.slotWorkBySlot[assistant.slot_id]?.state === 'running'
                                  }
                                />
                              )
                            }
                            color={colorOf(assistant.slot_id)}
                            onToggleFullscreen={() => {
                              switchTab(assistant.slot_id);
                              setViewMode('single');
                            }}
                            teamRunView={teamRun.state}
                            onTeamEditor={setTeamProposal}
                            onTeamRunAck={teamRun.applyAck}
                            onTeamSlotPaused={teamRun.applyLocalPause}
                            onRunStateStale={teamRun.reconcile}
                            warmupStatus={warmupRuntimeStatus.get(assistant.slot_id)?.status}
                            fallbackAvailability={
                              isLeaderSlot
                                ? teamWarmupPhaseAvailability(warmupPhase)
                                : assistant.context_reset.availability
                            }
                            warmupDisabled={isWarmingUp}
                            showHeader={!isSingleView && assistants.length > 1}
                            historyItems={nativeTeamsToHistoryItems(historySourceTeams ?? [], {
                              currentTeamId: team.id,
                              matchAssistantId:
                                assistant.assistant_id || assistant.assistant_backend || assistant.assistant_name,
                              untitledLabel: t('team.history.untitled', { defaultValue: 'Untitled chat' }),
                            })}
                            onSelectHistory={handleSelectTeamHistory}
                            onPromptSent={(payload) => {
                              watchdog.recordSentPrompt(payload);
                              onChatPromptSent?.(payload.input);
                            }}
                          />
                        </ResizableChatPane>
                      );
                    })}
                  </div>
                  {showNextMember && (
                    <Tooltip content={`${t('team.nextMember')} (Alt+→)`} position='left'>
                      <Button
                        type='text'
                        aria-label={t('team.nextMember')}
                        data-testid='team-columns-next'
                        className='absolute end-0 top-0 bottom-0 w-48px z-20 flex items-center justify-center cursor-pointer group'
                        style={{ background: 'linear-gradient(270deg, var(--color-bg-1) 40%, transparent)' }}
                        onClick={scrollToNext}
                      >
                        <div
                          className='w-32px h-32px rd-full flex items-center justify-center transition-transform duration-150 group-hover:scale-110'
                          style={{
                            background: 'var(--color-bg-3)',
                            border: '1.5px solid var(--color-border-2)',
                            lineHeight: 0,
                          }}
                        >
                          <Right size='18' fill='currentColor' style={{ color: 'var(--color-text-1)' }} />
                        </div>
                      </Button>
                    </Tooltip>
                  )}
                </>
              )}
            </div>
            <div
              className='relative flex flex-col h-full bg-[var(--color-bg-2)] border-l border-[var(--color-border-2)]'
              style={{
                display: isBrowserOpen ? 'flex' : 'none',
                width: `${browserWidthPx}px`,
                minWidth: `${BROWSER_PANEL_MIN_WIDTH}px`,
                maxWidth: '80%',
              }}
            >
              {createBrowserDragHandle({
                className: 'absolute top-0 bottom-0 z-30 cursor-col-resize',
                style: { width: '8px', left: '-4px' },
                linePlacement: 'start',
                reverse: true,
              })}
              <BrowserPanel
                key={team.id}
                initialUrl={browserUrl}
                onUrlChange={setBrowserUrl}
                visible={isBrowserOpen}
                onClose={() => setIsBrowserOpen(false)}
              />
            </div>
          </div>
        </ChatLayout>
        {teamProposal !== undefined && (
          <TeamPageConfigModal
            visible
            proposal={teamProposal}
            team={team}
            assistants={assistants}
            warmupRuntimeStatus={warmupRuntimeStatus}
            onSwitchLeader={(nextLeader) => handleSwitchLeader(nextLeader)}
            onClose={() => setTeamProposal(undefined)}
          />
        )}
        {isMoveToOrgVisible && (
          <Suspense fallback={null}>
            <MoveToOrgModal
              visible={true}
              target={{ kind: 'team', team, subTeams: descendantSubTeams }}
              onClose={() => setIsMoveToOrgVisible(false)}
              onSuccess={() => {
                void mutateTeams();
              }}
            />
          </Suspense>
        )}
      </TeamIdentityProvider>
    </TeamPermissionProvider>
  );
};
const TeamPage: React.FC<Props> = ({ team, onNewChat, onNewChatSideBySide, onChatPromptSent, headerExtra }) => {
  const { t } = useTranslation();
  const { phase: warmupPhase, runtimeStatus: warmupRuntimeStatus, retry: retryWarmup } = useTeamWarmup(team.id);
  const { statusMap, membershipMutationBusy, addAssistant, renameAssistant, removeAssistant, mutateTeam } =
    useTeamSession(team, warmupPhase);
  const { user } = useAuth();
  const { mutate: globalMutate } = useSWRConfig();
  const defaultSlotId =
    team.assistants.find((assistant) => assistant.role === 'leader')?.slot_id ?? team.assistants[0]?.slot_id ?? '';

  const handleRemoveAssistantWithConfirm = useCallback(
    (slot_id: string) => {
      if (membershipMutationBusy) return;

      const doRemoveAssistant = async () => {
        try {
          await removeAssistant(slot_id);
          Message.success(t('common.deleteSuccess'));
        } catch (error) {
          Message.error(String(error));
        }
      };
      // 移除成员一律二次确认；成员正在工作中时用更强的措辞提示会打断其工作。
      const status = statusMap.get(slot_id)?.status;
      const isActive = status === 'active';
      Modal.confirm({
        title: t('team.removeAgent.confirmTitle', { defaultValue: 'Remove team member' }),
        content: isActive
          ? t('team.removeAgent.confirmContentActive', {
              defaultValue: 'This member is working. Remove it anyway? Its current work will be interrupted.',
            })
          : t('team.removeAgent.confirmContent', { defaultValue: 'Remove this member from the team?' }),
        okText: t('common.remove', { defaultValue: 'Remove' }),
        cancelText: t('common.cancel', { defaultValue: 'Cancel' }),
        okButtonProps: { status: 'danger' },
        onOk: doRemoveAssistant,
      });
    },
    [membershipMutationBusy, statusMap, removeAssistant, t]
  );

  const handleRenameTeam = useCallback(
    async (new_name: string): Promise<boolean> => {
      try {
        const isWorkplace = team.mode !== 'organization';
        const owningGroup = isWorkplace
          ? getWorkplaceTeamChatGroups().find((g) => g.groupId === team.id || g.chats.some((c) => c.chatId === team.id))
          : undefined;
        if (owningGroup && owningGroup.chats.length > 1) {
          await renameWorkplaceTeamGroup({
            groupId: owningGroup.groupId,
            newName: new_name,
            chatIds: owningGroup.chats.map((c) => c.chatId),
          });
          await Promise.all(owningGroup.chats.map((c) => globalMutate(`team/${c.chatId}`)));
        } else {
          await ipcBridge.team.renameTeam.invoke({ id: team.id, name: new_name });
        }
        await mutateTeam();
        await globalMutate(`teams/${user?.id ?? 'system_default_user'}`);
        return true;
      } catch (error) {
        console.error('Failed to rename team:', error);
        return false;
      }
    },
    [team.id, mutateTeam, globalMutate, user]
  );

  return (
    <TeamTabsProvider
      assistants={team.assistants}
      statusMap={statusMap}
      defaultActiveSlotId={defaultSlotId}
      team_id={team.id}
      addAssistant={addAssistant}
      renameAssistant={renameAssistant}
      removeAssistant={handleRemoveAssistantWithConfirm}
      membershipMutationBusy={membershipMutationBusy}
    >
      <TeamPageContent
        team={team}
        onNewChat={onNewChat}
        onNewChatSideBySide={onNewChatSideBySide}
        onChatPromptSent={onChatPromptSent}
        headerExtra={headerExtra}
        onRenameTeam={handleRenameTeam}
        warmupPhase={warmupPhase}
        warmupRuntimeStatus={warmupRuntimeStatus}
        onRetryWarmup={retryWarmup}
      />
    </TeamTabsProvider>
  );
};

export default TeamPage;
