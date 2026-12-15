/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import useSWR from 'swr';
import { Button, Message } from '@arco-design/web-react';
import { CloseSmall } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import TeamPage from '@renderer/pages/team/TeamPage';
import { ResizableChatPane, useResizableSplit } from '@renderer/hooks/ui/useResizableSplit';
import OrganizationCanvasView from './OrganizationCanvasView';
import OrgChatView, { OrgChatErrorPanel } from './components/OrgChatView';
import {
  dedupeOrganizationError,
  ORGANIZATION_ERROR_EVENT,
  type OrganizationErrorNotification,
} from '@/renderer/components/chat/chatError';
import { OrgCommandCenter } from './commandCenter';
import { OrgMasterFolderModal } from './components/OrgMasterFolderModal';
import { OrgErrorState, OrgLoadingState } from '@/renderer/components/org-states';
import { useOrgStore } from './store/useOrgStore';
import { initTelemetryBridge } from './store/useOrgTelemetryStore';
import { syncAssignmentRoster } from './store/orgBackendTeam';
import { ORG_THEME_PALETTE } from './utils/orgTheme';
import { flattenTeams } from './utils/orgCoherence';

const OrgSideBySideChatPane: React.FC<{ conversationId: string }> = ({ conversationId }) => {
  const { hierarchy, conversations, openTeamChat, recordTeamChatPrompt } = useOrgStore();
  const { t } = useTranslation();
  const chat = conversations.find((item) => item.id === conversationId);
  const orgTeam = hierarchy.departments
    .flatMap((department) => flattenTeams(department.teams))
    .find((team) => team.id === chat?.teamId);
  const backendTeamId = chat?.backendTeamId || null;

  const {
    data: backendTeam,
    error: teamError,
    mutate: retryTeam,
  } = useSWR(backendTeamId ? `team/${backendTeamId}` : null, async () => {
    const team = await ipcBridge.team.get.invoke({ id: backendTeamId! });
    if (!team?.id) throw new Error('Team is unavailable.');
    return orgTeam ? syncAssignmentRoster(team, orgTeam) : team;
  });

  if (!backendTeamId) {
    return <OrgChatView key={conversationId} conversationId={conversationId} isSideBySidePane />;
  }
  if (backendTeam) {
    return (
      <TeamPage
        key={backendTeam.id}
        team={backendTeam}
        onNewChat={
          orgTeam && !chat?.projectId
            ? () => {
                void openTeamChat(orgTeam.id, true, conversationId).catch((error: unknown) => {
                  Message.error(t('team.organization.openChatFailed', { error: String(error) }));
                });
              }
            : undefined
        }
        onChatPromptSent={chat ? (input) => recordTeamChatPrompt(chat.id, input) : undefined}
      />
    );
  }
  if (teamError) {
    return <OrgErrorState message={t('team.organization.openChatFailed')} onRetry={() => void retryTeam()} />;
  }
  return <OrgLoadingState />;
};

export const OrganizationPage: React.FC = () => {
  React.useEffect(() => {
    initTelemetryBridge();
  }, []);
  const {
    orgViewMode,
    hierarchy,
    projects,
    conversations,
    selectedProjectId,
    selectedTeamId,
    selectedConversationId,
    openConversationIds = [],
    workingConversationIds = [],
    setSelectedConversationId,
    closeOpenConversation,
    recordTeamChatPrompt,
    openChatError,
    clearOpenChatError,
  } = useOrgStore();
  const { t } = useTranslation();
  const selectedChat = conversations.find((chat) => chat.id === selectedConversationId);
  const orgTeam = hierarchy.departments
    .flatMap((department) => flattenTeams(department.teams))
    .find((team) => team.id === (selectedChat?.teamId || selectedTeamId));
  const [masterModalDismissed, setMasterModalDismissed] = useState(false);
  const [actionError, setActionError] = useState<OrganizationErrorNotification | null>(null);
  React.useEffect(() => {
    const handleError = (event: Event) => {
      const detail = (event as CustomEvent<OrganizationErrorNotification>).detail;
      setActionError((current) => dedupeOrganizationError(current, detail.payload, detail.onRetry, detail.occurredAt));
    };
    window.addEventListener(ORGANIZATION_ERROR_EVENT, handleError);
    return () => window.removeEventListener(ORGANIZATION_ERROR_EVENT, handleError);
  }, []);
  const [hasMountedCanvas, setHasMountedCanvas] = useState(() => orgViewMode === 'canvas' || orgViewMode === 'split');
  const { splitRatio, dragHandle } = useResizableSplit({
    defaultWidth: 50,
    minWidth: 28,
    maxWidth: 72,
    storageKey: 'org:split-canvas-ratio',
  });

  React.useEffect(() => {
    if ((orgViewMode === 'canvas' || orgViewMode === 'split') && !hasMountedCanvas) {
      setHasMountedCanvas(true);
    }
  }, [orgViewMode, hasMountedCanvas]);

  // Automation (cron + recurring tasks) runs in the main process; nothing to start here.

  const shouldShowMasterModal = !hierarchy.rootCeo.workspacePath && !masterModalDismissed;

  const activeBackendTeamId = useMemo(() => {
    if (selectedConversationId) return selectedChat?.backendTeamId || null;
    if (selectedProjectId) {
      const proj = projects.find((p) => p.id === selectedProjectId);
      if (proj?.backendTeamId) return proj.backendTeamId;
    }
    if (selectedTeamId) {
      for (const dept of hierarchy.departments) {
        const team = dept.teams.find((item) => item.id === selectedTeamId);
        if (team?.backendTeamId) return team.backendTeamId;
      }
    }
    return null;
  }, [
    selectedConversationId,
    selectedChat?.backendTeamId,
    selectedProjectId,
    selectedTeamId,
    projects,
    hierarchy.departments,
  ]);

  const {
    data: backendTeam,
    error: teamError,
    mutate: retryTeam,
  } = useSWR(activeBackendTeamId ? `team/${activeBackendTeamId}` : null, async () => {
    const team = await ipcBridge.team.get.invoke({ id: activeBackendTeamId! });
    if (!team?.id) throw new Error('Team is unavailable.');
    return orgTeam ? syncAssignmentRoster(team, orgTeam) : team;
  });
  const rosterVersion = orgTeam?.specialistMembers.map((member) => member.id).join(',');
  React.useEffect(() => {
    if (activeBackendTeamId && rosterVersion) void retryTeam();
  }, [activeBackendTeamId, rosterVersion, retryTeam]);

  const isCommandCenter = orgViewMode === 'command_center';
  const isSplitView = orgViewMode === 'split';
  const showChatPane = orgViewMode !== 'canvas' && !isCommandCenter;
  const validOpenConversationIds = useMemo(
    () => openConversationIds.filter((id) => conversations.some((chat) => chat.id === id)),
    [openConversationIds, conversations]
  );
  const isSideBySideMultiChat = validOpenConversationIds.length > 1;

  return (
    <div className='flex size-full min-h-0 flex-col'>
      <OrgChatErrorPanel
        error={actionError?.payload ?? openChatError}
        count={actionError?.count ?? 1}
        onRetry={
          actionError?.onRetry
            ? () => {
                clearOpenChatError();
                actionError.onRetry?.();
                setActionError((current) => (current === actionError ? null : current));
              }
            : undefined
        }
        onDismiss={() => {
          setActionError(null);
          clearOpenChatError();
        }}
      />
      <div className='flex min-h-0 flex-1 overflow-hidden'>
        {isCommandCenter && (
          <div className='flex-1 h-full min-w-0'>
            <OrgCommandCenter />
          </div>
        )}
        {showChatPane && (
          <div
            data-testid='org-chat-pane'
            className={
              isSplitView ? 'relative h-full min-w-0 shrink-0 overflow-hidden' : 'flex-1 h-full min-w-0 overflow-hidden'
            }
            style={isSplitView ? { width: `${splitRatio}%` } : undefined}
          >
            {isSideBySideMultiChat ? (
              <div
                className='flex size-full min-h-0 overflow-x-auto overflow-y-hidden'
                data-testid='org-side-by-side-panes'
              >
                {validOpenConversationIds.map((convId, index) => {
                  const paneChat = conversations.find((chat) => chat.id === convId);
                  const isFocused = selectedConversationId === convId;
                  const isPaneWorking = workingConversationIds.includes(convId);
                  return (
                    <ResizableChatPane
                      key={convId}
                      initialWidth={360}
                      minWidth={320}
                      resizable={index < validOpenConversationIds.length - 1}
                      onClick={() => {
                        setSelectedConversationId(convId, convId);
                      }}
                      className={classNames(
                        'h-full min-h-0 flex flex-col border-r last:border-r-0 border-[var(--color-border-2)]',
                        isFocused && 'ring-1 ring-inset ring-[rgba(var(--primary-6),0.35)]'
                      )}
                    >
                      <div className='flex items-center justify-between gap-8px px-12px h-32px shrink-0 border-b border-[var(--color-border-2)] bg-fill-1 select-none'>
                        <div className='flex items-center gap-6px min-w-0'>
                          {isPaneWorking && (
                            <span
                              className='size-6px rounded-full shrink-0 animate-pulse'
                              style={{
                                backgroundColor: ORG_THEME_PALETTE.working.borderColor,
                                boxShadow: `0 0 6px ${ORG_THEME_PALETTE.working.borderColor}`,
                              }}
                            />
                          )}
                          <span className='text-xs font-medium truncate text-t-primary' title={paneChat?.title}>
                            {paneChat?.title || convId}
                          </span>
                        </div>
                        <Button
                          type='text'
                          size='mini'
                          aria-label={t('common.close', { defaultValue: 'Close' })}
                          onClick={(e) => {
                            e.stopPropagation();
                            closeOpenConversation(convId);
                          }}
                        >
                          <CloseSmall size={14} theme='outline' />
                        </Button>
                      </div>
                      <div className='flex-1 min-h-0 overflow-hidden'>
                        <OrgSideBySideChatPane conversationId={convId} />
                      </div>
                    </ResizableChatPane>
                  );
                })}
              </div>
            ) : selectedConversationId && !selectedChat?.backendTeamId ? (
              <OrgChatView />
            ) : activeBackendTeamId && backendTeam ? (
              <TeamPage
                key={backendTeam.id}
                team={backendTeam}
                onChatPromptSent={selectedChat ? (input) => recordTeamChatPrompt(selectedChat.id, input) : undefined}
              />
            ) : activeBackendTeamId && teamError ? (
              <OrgErrorState message={t('team.organization.openChatFailed')} onRetry={() => void retryTeam()} />
            ) : activeBackendTeamId ? (
              <OrgLoadingState />
            ) : (
              <OrgChatView />
            )}
            {isSplitView && dragHandle}
          </div>
        )}
        {hasMountedCanvas && (
          <div
            className={
              isSplitView
                ? 'flex-1 h-full min-w-0 border-l border-[var(--color-border-2)]'
                : orgViewMode === 'canvas'
                  ? 'flex-1 h-full min-w-0'
                  : 'hidden'
            }
          >
            <OrganizationCanvasView />
          </div>
        )}
      </div>
      <OrgMasterFolderModal
        visible={shouldShowMasterModal}
        onClose={() => setMasterModalDismissed(true)}
        mandatory={true}
      />
    </div>
  );
};

export default OrganizationPage;
export { OrganizationCanvasView, OrgChatView };
export * from './types';
