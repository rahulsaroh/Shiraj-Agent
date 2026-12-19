/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import useSWR from 'swr';
import { Button, Message } from '@arco-design/web-react';
import { CloseSmall, Github, Plus } from '@icon-park/react';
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
import { syncAssignmentRoster, syncDepartmentRoster, syncProjectRoster } from './store/orgBackendTeam';
import { ORG_THEME_PALETTE } from './utils/orgTheme';
import { flattenTeams } from './utils/orgCoherence';

export const OrgSideBySideChatPane: React.FC<{ conversationId: string }> = ({ conversationId }) => {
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
    members,
    conversations,
    selectedProjectId,
    selectedTeamId,
    selectedConversationId,
    openConversationIds = [],
    workingConversationIds = [],
    setSelectedConversationId,
    closeOpenConversation,
    recordTeamChatPrompt,
    consultRepoTeamInProject,
    openChatError,
    clearOpenChatError,
  } = useOrgStore();
  const { t } = useTranslation();
  const [consultingRepoTeamId, setConsultingRepoTeamId] = useState<string | null>(null);
  const selectedChat = conversations.find((chat) => chat.id === selectedConversationId);
  const orgTeam = hierarchy.departments
    .flatMap((department) => flattenTeams(department.teams))
    .find((team) => team.id === (selectedChat?.teamId || selectedTeamId));
  const activeProject = useMemo(() => {
    const projectId = selectedChat?.projectId || selectedProjectId;
    return projectId ? projects.find((p) => p.id === projectId) : undefined;
  }, [selectedChat?.projectId, selectedProjectId, projects]);
  const orgDepartment = useMemo(() => {
    if (activeProject || orgTeam) return undefined;
    const deptId = selectedChat?.departmentId;
    return deptId ? hierarchy.departments.find((d) => d.id === deptId) : undefined;
  }, [activeProject, orgTeam, selectedChat?.departmentId, hierarchy.departments]);
  const deptRepoTeams = useMemo(() => {
    const deptId = activeProject?.departmentId || orgDepartment?.id;
    if (!deptId) return [];
    const dept = hierarchy.departments.find((d) => d.id === deptId);
    if (!dept) return [];
    return flattenTeams(dept.teams).filter((team) => Boolean(team.repoUrl));
  }, [activeProject?.departmentId, orgDepartment?.id, hierarchy.departments]);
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
    if (orgTeam) return syncAssignmentRoster(team, orgTeam);
    if (activeProject) {
      const projDept = hierarchy.departments.find((d) => d.id === activeProject.departmentId);
      return syncProjectRoster(team, activeProject, projDept, members);
    }
    if (orgDepartment) return syncDepartmentRoster(team, orgDepartment);
    return team;
  });
  const rosterVersion = orgTeam?.specialistMembers.map((member) => member.id).join(',');
  const projectRosterVersion = activeProject
    ? [...(activeProject.teamIds ?? []), ...(activeProject.memberIds ?? [])].join(',')
    : '';
  const deptRosterVersion = orgDepartment
    ? flattenTeams(orgDepartment.teams)
        .flatMap((team) => [team.teamLeadAgent?.id, ...(team.specialistMembers ?? []).map((m) => m.id)])
        .filter(Boolean)
        .join(',')
    : '';
  React.useEffect(() => {
    if (activeBackendTeamId && (rosterVersion || projectRosterVersion || deptRosterVersion)) void retryTeam();
  }, [activeBackendTeamId, rosterVersion, projectRosterVersion, deptRosterVersion, retryTeam]);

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
              <div className='flex flex-col h-full w-full min-h-0 min-w-0'>
                {activeProject && deptRepoTeams.length > 0 && (
                  <div className='flex items-center gap-8px px-12px py-6px border-b border-[var(--color-border-2)] bg-[var(--bg-2)] overflow-x-auto shrink-0'>
                    <span className='flex items-center gap-4px text-xs font-medium text-t-secondary shrink-0'>
                      <Github size={13} theme='outline' />
                      {t('team.organization.departmentRepoTeams', { defaultValue: 'Repo Teams' })}:
                    </span>
                    {deptRepoTeams.map((repoTeam) => {
                      const expectedHeadName =
                        repoTeam.teamLeadAgent?.name && repoTeam.teamLeadAgent.name !== 'Team Lead'
                          ? repoTeam.teamLeadAgent.name
                          : `${repoTeam.name} Head`;
                      const isAttached = backendTeam.assistants.some(
                        (assistant) =>
                          assistant.assistant_name.trim().toLowerCase() === expectedHeadName.trim().toLowerCase()
                      );
                      return (
                        <div
                          key={repoTeam.id}
                          className='flex items-center gap-6px px-8px py-2px rounded-full border border-[var(--color-border-2)] bg-[var(--bg-1)] text-xs shrink-0'
                          title={repoTeam.repoUrl}
                        >
                          <span className='font-medium text-t-primary'>{repoTeam.name}</span>
                          {isAttached ? (
                            <span className='text-[11px] text-success font-medium'>
                              {t('team.organization.activeInParallel', { defaultValue: 'Active' })}
                            </span>
                          ) : (
                            <Button
                              type='text'
                              size='mini'
                              loading={consultingRepoTeamId === repoTeam.id}
                              icon={<Plus size={11} theme='outline' />}
                              className='!h-18px !px-4px !text-[11px] !text-primary'
                              onClick={() => {
                                setConsultingRepoTeamId(repoTeam.id);
                                void consultRepoTeamInProject(activeProject.id, repoTeam.id)
                                  .then(async ({ headName }) => {
                                    await retryTeam();
                                    Message.success(
                                      t('team.organization.repoTeamConsulted', {
                                        defaultValue: '{{name}} joined this project in parallel',
                                        name: headName,
                                      })
                                    );
                                  })
                                  .catch((err: unknown) => {
                                    Message.error(
                                      t('team.organization.openChatFailed', {
                                        defaultValue: 'Failed to open team chat: {{error}}',
                                        error: err instanceof Error ? err.message : String(err),
                                      })
                                    );
                                  })
                                  .finally(() => setConsultingRepoTeamId(null));
                              }}
                            >
                              {t('team.organization.consultInParallel', { defaultValue: 'Consult' })}
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                <div className='flex-1 min-h-0 min-w-0 overflow-hidden'>
                  <TeamPage
                    key={backendTeam.id}
                    team={backendTeam}
                    onChatPromptSent={
                      selectedChat ? (input) => recordTeamChatPrompt(selectedChat.id, input) : undefined
                    }
                  />
                </div>
              </div>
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
