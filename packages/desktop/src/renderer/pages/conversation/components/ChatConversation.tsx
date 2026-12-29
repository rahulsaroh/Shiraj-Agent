/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { IConversationMcpStatus, IProvider, TChatConversation, TProviderWithModel } from '@/common/config/storage';
import { uuid } from '@/common/utils';
import addChatIcon from '@/renderer/assets/icons/add-chat.svg';
import { CronJobManager } from '@/renderer/pages/cron';
import { resolveCronJobId } from '@/renderer/pages/cron/cronUtils';
import { useLayoutContext } from '@/renderer/hooks/context/LayoutContext';
import { usePresetAssistantInfo } from '@/renderer/hooks/agent/usePresetAssistantInfo';
import { iconColors } from '@/renderer/styles/colors';
import { Button, Dropdown, Menu, Message, Tooltip, Typography } from '@arco-design/web-react';
import { History } from '@icon-park/react';
import BrowserPanel from './BrowserPanel';
import { useResizableSplit } from '@/renderer/hooks/ui/useResizableSplit';
import {
  BROWSER_PANEL_DEFAULT_WIDTH,
  BROWSER_PANEL_MIN_WIDTH,
  useBrowserPanelState,
} from '../hooks/useBrowserPanelState';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { SessionCostBadge } from '@/renderer/components/costs';
import useSWR from 'swr';
import { emitter } from '../../../utils/emitter';
import AcpChat from '../platforms/acp/AcpChat';
import ChatLayout from './ChatLayout';
import ChatSlider from './ChatSlider.tsx';
import { HeaderRow, HeaderTools } from '@renderer/pages/team/components/UnifiedTeamHeader';
import { ChatHeaderActions } from './ChatHeaderActions';
import AcpRuntimeRestartButton from '@/renderer/components/agent/AcpRuntimeRestartButton';
import { getConversationOrNull } from '@/renderer/pages/conversation/utils/conversationCache';
import { getConversationCreateErrorMessage } from '@/renderer/pages/conversation/utils/conversationCreateError';
import AionrsChat from '../platforms/aionrs/AionrsChat';
import { useAionrsModelSelection } from '../platforms/aionrs/useAionrsModelSelection';
import { useConversationRuntimeView } from '../runtime/useConversationRuntimeView';
import { isLegacyReadOnlyConversationType } from '../utils/conversationRuntime';
import { resolveConversationBackend } from '../utils/conversationAssistantIdentity';
import LegacyReadOnlyConversation from '../platforms/legacy/LegacyReadOnlyConversation';
import SingleChatEmptyState from './SingleChatEmptyState';
import { useActiveLease } from '../hooks/useActiveLease';
import { useAcpConfigOptions } from '@/renderer/hooks/agent/useAcpConfigOptions';
import { markPendingInitialAcpModel } from '../platforms/acp/reconcileInitialModel';

const _AssociatedConversation: React.FC<{ conversation_id: string }> = ({ conversation_id }) => {
  const { data } = useSWR(['getAssociateConversation', conversation_id], () =>
    ipcBridge.conversation.getAssociateConversation.invoke({ conversation_id })
  );
  const navigate = useNavigate();
  const list = useMemo(() => {
    if (!data?.length) return [];
    return data.filter((conversation) => conversation.id !== conversation_id);
  }, [data]);
  if (!list.length) return null;
  return (
    <Dropdown
      droplist={
        <Menu
          onClickMenuItem={(key) => {
            Promise.resolve(navigate(`/conversation/${key}`)).catch((error) => {
              console.error('Navigation failed:', error);
            });
          }}
        >
          {list.map((conversation) => {
            return (
              <Menu.Item key={conversation.id}>
                <Typography.Ellipsis className={'max-w-300px'}>{conversation.name}</Typography.Ellipsis>
              </Menu.Item>
            );
          })}
        </Menu>
      }
      trigger={['click']}
    >
      <Button
        size='mini'
        icon={
          <History
            theme='filled'
            size='14'
            fill={iconColors.primary}
            strokeWidth={2}
            strokeLinejoin='miter'
            strokeLinecap='square'
          />
        }
      ></Button>
    </Dropdown>
  );
};

const _AddNewConversation: React.FC<{ conversation: TChatConversation }> = ({ conversation }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isCreatingRef = useRef(false);
  if (!conversation.extra?.workspace) return null;
  return (
    <Tooltip content={t('conversation.workspace.createNewConversation')}>
      <Button
        size='mini'
        icon={<img src={addChatIcon} alt='Add chat' className='w-14px h-14px block m-auto' />}
        onClick={async () => {
          if (isCreatingRef.current) return;
          isCreatingRef.current = true;
          try {
            const id = uuid();
            // Fetch latest conversation from DB to ensure session_mode is current
            const latest = await getConversationOrNull(conversation.id);
            const source = latest || conversation;
            await ipcBridge.conversation.createWithConversation.invoke({
              conversation: {
                ...source,
                id,
                created_at: Date.now(),
                modified_at: Date.now(),
                // Clear ACP session fields to prevent new conversation from inheriting old session context
                extra:
                  // Antigravity stores its resume anchor in the same fields, so
                  // it must be cleared too — otherwise the clone resumes the
                  // source conversation's agy session instead of starting clean.
                  source.type === 'acp' || source.type === 'antigravity'
                    ? { ...source.extra, acp_session_id: undefined, acp_session_updated_at: undefined }
                    : source.extra,
              } as TChatConversation,
            });
            if (source.type === 'acp' || source.type === 'antigravity') {
              markPendingInitialAcpModel(id, source.extra?.current_model_id);
            }
            void navigate(`/conversation/${id}`);
            emitter.emit('chat.history.refresh');
          } catch (error) {
            console.error('Failed to create conversation:', error);
            Message.error(getConversationCreateErrorMessage(error, t));
          } finally {
            isCreatingRef.current = false;
          }
        }}
      />
    </Tooltip>
  );
};

type AionrsConversation = Extract<TChatConversation, { type: 'aionrs' }>;

const AionrsConversationPanel: React.FC<{
  conversation: AionrsConversation;
  sliderTitle: React.ReactNode;
  /** Side-by-side chats share the pane title bar instead of mounting ChatLayout. */
  embedded?: boolean;
}> = ({ conversation, sliderTitle, embedded }) => {
  const runtimeView = useConversationRuntimeView(conversation.id);
  const onSelectModel = useCallback(
    async (_provider: IProvider, modelName: string) => {
      const selected = { ..._provider, use_model: modelName } as TProviderWithModel;
      // Kill running agent on model switch — will be rebuilt with new model on next message
      if (runtimeView.activeTurnId) {
        const result = await ipcBridge.conversation.stop.invoke({
          conversation_id: conversation.id,
          turn_id: runtimeView.activeTurnId,
        });
        runtimeView.markStopAcknowledged(runtimeView.activeTurnId, result.runtime);
      }
      const ok = await ipcBridge.conversation.update.invoke({ id: conversation.id, updates: { model: selected } });
      return Boolean(ok);
    },
    [conversation.id, runtimeView]
  );

  const modelSelection = useAionrsModelSelection({
    initialModel: conversation.model,
    onSelectModel,
  });
  // Project conversations get the Layout-level Explorer column (stage3 FULL);
  // ChatLayout's own right sider is only for no-project (legacy tree), so it does
  // not double up or reserve an empty column.
  const workspaceEnabled = !conversation.project_id;
  const cronJobId = resolveCronJobId(conversation.extra);
  const { info: presetAssistantInfo } = usePresetAssistantInfo(conversation);
  const aionrsAssistantId = presetAssistantInfo?.assistantId;
  const { isBrowserOpen, setIsBrowserOpen, toggleBrowserOpen, browserUrl, setBrowserUrl, maxBrowserWidth } =
    useBrowserPanelState(`conversation:${conversation.id}`);
  const { splitRatio: browserWidthPx, createDragHandle: createBrowserDragHandle } = useResizableSplit({
    unit: 'px',
    defaultWidth: BROWSER_PANEL_DEFAULT_WIDTH,
    minWidth: BROWSER_PANEL_MIN_WIDTH,
    maxWidth: maxBrowserWidth,
    storageKey: 'aionui-browser-width-px',
  });

  const chatLayoutProps = {
    title: conversation.name,
    projectId: conversation.project_id,
    siderTitle: sliderTitle,
    sider: <ChatSlider conversation={conversation} />,
    headerExtra: (
      <HeaderTools expandAt={720}>
        <CronJobManager conversation_id={conversation.id} cron_job_id={cronJobId} />
        <ChatHeaderActions
          conversation={conversation}
          isBrowserOpen={isBrowserOpen}
          onToggleBrowser={toggleBrowserOpen}
        />
      </HeaderTools>
    ),
    workspaceEnabled,
    // For project conversations the preview panel is hoisted to the Layout-level
    // project host (structurally persistent across same-project conversation
    // switches — no remount). ChatLayout then renders chat only.
    previewHosted: Boolean(conversation.project_id),
    workspacePath: conversation.extra?.workspace,
    // Key the workspace-panel collapse preference per-project (falls back to
    // conversation_id inside ChatLayout when there is no project) so the panel's
    // open/closed state restores when switching conversations within a project.
    workspacePreferenceKey: conversation.project_id,
    isTemporaryWorkspace: (conversation.extra as { is_temporary_workspace?: boolean } | undefined)
      ?.is_temporary_workspace,
    backend: 'aionrs' as const,
    presetAssistant: presetAssistantInfo ? { ...presetAssistantInfo, id: aionrsAssistantId } : undefined,
  };

  const emptySlot = (
    <SingleChatEmptyState
      conversation_id={conversation.id}
      assistant_name={presetAssistantInfo?.name}
      assistant_backend={presetAssistantInfo?.backend}
    />
  );

  const aionrsChatNode = (
    <div className='relative flex flex-row flex-1 h-full w-full overflow-hidden'>
      <div className='relative flex flex-col flex-1 h-full min-w-0 overflow-hidden'>
        <AionrsChat
          conversation_id={conversation.id}
          workspace={conversation.extra.workspace}
          emptySlot={emptySlot}
          modelSelection={modelSelection}
          session_mode={conversation.extra?.session_mode}
          cron_job_id={cronJobId}
          loadedSkills={(conversation.extra as { skills?: string[] } | undefined)?.skills}
          workProjectInstructions={(conversation.extra as { context?: string } | undefined)?.context}
          loadedMcpServers={(conversation.extra as { mcp_servers?: string[] } | undefined)?.mcp_servers}
          loadedMcpStatuses={
            (conversation.extra as { mcp_statuses?: IConversationMcpStatus[] } | undefined)?.mcp_statuses
          }
          agent_name={presetAssistantInfo?.name}
          assistantId={aionrsAssistantId}
          forkCapability={conversation.fork_capability}
        />
      </div>
      {(!embedded || isBrowserOpen) && (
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
            initialUrl={browserUrl}
            onUrlChange={setBrowserUrl}
            visible={isBrowserOpen}
            onClose={() => setIsBrowserOpen(false)}
          />
        </div>
      )}
    </div>
  );

  if (embedded)
    return (
      <>
        <HeaderRow title={conversation.name}>{chatLayoutProps.headerExtra}</HeaderRow>
        {aionrsChatNode}
      </>
    );

  return (
    <ChatLayout {...chatLayoutProps} conversation_id={conversation.id}>
      {aionrsChatNode}
    </ChatLayout>
  );
};

const ChatConversation: React.FC<{
  conversation?: TChatConversation;
  hideSendBox?: boolean;
  /**
   * Render the chat body only: skip `ChatLayout` (layout header, global
   * sider, workspace/preview/browser panels). Used for side-by-side panes so
   * several chats can share one route layout without clobbering its panels.
   */
  embedded?: boolean;
}> = ({ conversation, hideSendBox, embedded }) => {
  const { isBrowserOpen, setIsBrowserOpen, toggleBrowserOpen, browserUrl, setBrowserUrl, maxBrowserWidth } =
    useBrowserPanelState(conversation?.id ? `conversation:${conversation.id}` : '');
  const { splitRatio: browserWidthPx, createDragHandle: createBrowserDragHandle } = useResizableSplit({
    unit: 'px',
    defaultWidth: BROWSER_PANEL_DEFAULT_WIDTH,
    minWidth: BROWSER_PANEL_MIN_WIDTH,
    maxWidth: maxBrowserWidth,
    storageKey: 'aionui-chat-browser-width-px',
  });
  const { t } = useTranslation();
  const navigate = useNavigate();
  useActiveLease({ type: 'conversation', id: conversation?.id });
  const isAionrsConversation = conversation?.type === 'aionrs';
  const isLegacyReadOnlyConversation = isLegacyReadOnlyConversationType(conversation?.type);
  const resolvedHideSendBox = hideSendBox || isLegacyReadOnlyConversationType(conversation?.type);
  const workspaceEnabled = !conversation?.project_id && !isLegacyReadOnlyConversation;
  const cronJobId = resolveCronJobId(conversation?.extra);
  const layout = useLayoutContext();
  const isMobile = Boolean(layout?.isMobile);

  // 使用统一的 Hook 获取预设助手信息（ACP/Codex 会话）
  // Use unified hook for preset assistant info (ACP/Codex conversations)
  const acpConversation = isAionrsConversation ? undefined : conversation;
  const { info: presetAssistantInfo, isLoading: isLoadingPreset } = usePresetAssistantInfo(acpConversation);
  const acpAssistantId = presetAssistantInfo?.assistantId;
  const resolvedConversationBackend = resolveConversationBackend(conversation, presetAssistantInfo?.backend);
  const { isRuntimeReady } = useAcpConfigOptions({
    conversation_id: conversation?.id ?? '',
    backend: resolvedConversationBackend,
    enabled: conversation?.type === 'acp' && !isMobile,
  });

  const conversationAgentName = (conversation?.extra as { agent_name?: string } | undefined)?.agent_name;
  const assistantDisplayName = presetAssistantInfo?.name || conversationAgentName;

  const conversationNode = useMemo(() => {
    if (!conversation || isAionrsConversation) return null;
    // Greeting shown while the conversation has no messages yet (freshly created
    // or cloned window). Each *Chat forwards it to MessageList's empty slot.
    const emptySlot = (
      <SingleChatEmptyState
        conversation_id={conversation.id}
        assistant_name={assistantDisplayName}
        assistant_backend={resolvedConversationBackend}
      />
    );
    if (isLegacyReadOnlyConversation) {
      return <LegacyReadOnlyConversation key={conversation.id} conversation={conversation} emptySlot={emptySlot} />;
    }
    switch (conversation.type) {
      case 'acp':
      // Antigravity reports its own conversation type but renders through the
      // ACP chat surface: same extra payload, same event stream, same send box.
      // Without this case it falls to `default: null` — the chat area renders
      // empty, no send box mounts, and the queued initial message in
      // `acp_initial_message_<id>` is never delivered, so the turn never starts.
      case 'antigravity':
        return (
          <AcpChat
            key={conversation.id}
            conversation_id={conversation.id}
            workspace={conversation.extra?.workspace}
            backend={resolvedConversationBackend || 'claude'}
            initialModelId={conversation.extra?.current_model_id}
            session_mode={conversation.extra?.session_mode}
            agent_name={assistantDisplayName}
            cron_job_id={cronJobId}
            hideSendBox={resolvedHideSendBox}
            emptySlot={emptySlot}
            loadedSkills={(conversation.extra as { skills?: string[] } | undefined)?.skills}
            workProjectInstructions={(conversation.extra as { context?: string } | undefined)?.context}
            loadedMcpServers={(conversation.extra as { mcp_servers?: string[] } | undefined)?.mcp_servers}
            loadedMcpStatuses={
              (conversation.extra as { mcp_statuses?: IConversationMcpStatus[] } | undefined)?.mcp_statuses
            }
            assistantId={acpAssistantId}
            forkCapability={conversation.fork_capability}
            promptCapability={conversation.prompt_capability}
          ></AcpChat>
        );
      default:
        return null;
    }
  }, [
    conversation,
    isAionrsConversation,
    isLegacyReadOnlyConversation,
    resolvedConversationBackend,
    assistantDisplayName,
    cronJobId,
    resolvedHideSendBox,
    acpAssistantId,
  ]);

  const sliderTitle = useMemo(() => {
    return (
      <div className='flex items-center justify-between'>
        <span className='text-lg font-bold text-t-primary'>{t('conversation.workspace.title')}</span>
      </div>
    );
  }, [t]);

  if (conversation && conversation.type === 'aionrs') {
    return (
      <AionrsConversationPanel
        key={conversation.id}
        conversation={conversation}
        sliderTitle={sliderTitle}
        embedded={embedded}
      />
    );
  }

  // 如果有预设助手信息，使用预设助手的 logo 和名称；加载中时不进入 fallback；否则使用 backend 的 logo
  // If preset assistant info exists, use preset logo/name; while loading, avoid fallback; otherwise use backend logo
  const chatLayoutProps = presetAssistantInfo
    ? {
        presetAssistant: { ...presetAssistantInfo, id: acpAssistantId },
      }
    : isLoadingPreset
      ? {} // Still loading custom agents — avoid showing backend logo prematurely
      : {
          backend: resolvedConversationBackend,
          agent_name: conversationAgentName,
        };

  const headerExtraNode = (
    <HeaderTools
      expandAt={720}
      primary={
        <>
          {conversation && (
            <div className='shrink-0'>
              <SessionCostBadge
                compact
                conversationId={conversation.id}
                onClick={() => void navigate('/settings/costs')}
              />
            </div>
          )}
        </>
      }
    >
      {' '}
      {conversation && (
        <div className='shrink-0'>
          <CronJobManager conversation_id={conversation.id} cron_job_id={cronJobId} />
        </div>
      )}
      {conversation && conversation.type === 'acp' && !isMobile && !isLegacyReadOnlyConversation && (
        <div className='shrink-0'>
          <AcpRuntimeRestartButton
            conversation_id={conversation.id}
            availability={isRuntimeReady ? 'ready' : 'initializing'}
          />
        </div>
      )}
      <ChatHeaderActions
        conversation={conversation}
        isBrowserOpen={isBrowserOpen}
        onToggleBrowser={toggleBrowserOpen}
      />
    </HeaderTools>
  );

  const body = (
    <div className='relative flex flex-row flex-1 h-full w-full overflow-hidden'>
      <div className='relative flex flex-col flex-1 h-full min-w-0 overflow-hidden'>{conversationNode}</div>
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
          key={conversation?.id ?? 'default'}
          initialUrl={browserUrl}
          onUrlChange={setBrowserUrl}
          visible={isBrowserOpen}
          onClose={() => setIsBrowserOpen(false)}
        />
      </div>
    </div>
  );
  if (embedded)
    return (
      <>
        <HeaderRow title={conversation?.name}>{headerExtraNode}</HeaderRow>
        {body}
      </>
    );
  return (
    <ChatLayout
      title={conversation?.name}
      projectId={conversation?.project_id}
      {...chatLayoutProps}
      headerExtra={headerExtraNode}
      siderTitle={sliderTitle}
      sider={<ChatSlider conversation={conversation} />}
      workspaceEnabled={workspaceEnabled}
      previewHosted={Boolean(conversation?.project_id)}
      workspacePath={conversation?.extra?.workspace}
      workspacePreferenceKey={conversation?.project_id}
      isTemporaryWorkspace={
        (conversation?.extra as { is_temporary_workspace?: boolean } | undefined)?.is_temporary_workspace
      }
      conversation_id={conversation?.id}
    >
      {body}{' '}
    </ChatLayout>
  );
};

export default ChatConversation;
