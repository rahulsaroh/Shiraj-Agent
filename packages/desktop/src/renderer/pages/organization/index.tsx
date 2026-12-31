/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { PaneActions, PaneHeaderProvider, PaneTitle } from '@renderer/pages/team/components/UnifiedTeamHeader';
import React, { useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import useSWR from 'swr';
import { Button, Message, Tooltip } from '@arco-design/web-react';
import { CloseSmall, Github, Plus, Robot } from '@icon-park/react';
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
import { OrgHomeView } from './home/OrgHomeView';
import { LifeEcosystemView } from './ecosystem/dashboards/Life';
import { resolveLegacyTabToWidgetId } from '@/common/lifeos/lifeLayoutRules';
import { OrgCardShell } from './rightSidebar/DockedOrgChat';
import { useOnboardingChat } from '@/renderer/components/onboarding';
import { OrgMasterFolderModal } from './components/OrgMasterFolderModal';
import { OrgParallelTeamModal, type ParallelTeamRosterMember } from './components/teamChat/OrgParallelTeamModal';
import { OrgErrorState, OrgLoadingState } from '@/renderer/components/org-states';
import { useOrgStore } from './store/useOrgStore';
import { initTelemetryBridge } from './store/useOrgTelemetryStore';
import { applyOrgTeamCliChanges, applyOrgTeamModels, deduplicateTeamAgents } from './store/orgBackendTeam';
import {
  clearTeamCliSwitch,
  failTeamCliSwitch,
  startTeamCliSwitch,
} from '@/renderer/pages/team/hooks/useTeamBackupLeader';
import { ORG_THEME_PALETTE } from './utils/orgTheme';
import { flattenTeams } from './utils/orgCoherence';

export const OrgSideBySideChatPane: React.FC<{ conversationId: string }> = ({ conversationId }) => {
  const {
    hierarchy,
    conversations: scopedConversations,
    organizationConversations,
    openTeamChat,
    openProjectTeamChat,
    openDepartmentTeamChat,
    recordTeamChatPrompt,
  } = useOrgStore();
  const conversations = organizationConversations ?? scopedConversations;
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
    return deduplicateTeamAgents(team);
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
          chat?.projectId
            ? () => {
                void openProjectTeamChat(chat.projectId!, true, undefined, conversationId).catch((error: unknown) => {
                  Message.error(t('team.organization.openChatFailed', { error: String(error) }));
                });
              }
            : orgTeam
              ? () => {
                  void openTeamChat(orgTeam.id, true, conversationId).catch((error: unknown) => {
                    Message.error(t('team.organization.openChatFailed', { error: String(error) }));
                  });
                }
              : chat?.departmentId && !chat.teamId
                ? () => {
                    void openDepartmentTeamChat(chat.departmentId!, true, undefined, conversationId).catch(
                      (error: unknown) => {
                        Message.error(t('team.organization.openChatFailed', { error: String(error) }));
                      }
                    );
                  }
                : undefined
        }
        onNewChatSideBySide={
          chat?.projectId
            ? () => {
                void openProjectTeamChat(chat.projectId!, true, undefined, undefined, true).catch((error: unknown) => {
                  Message.error(t('team.organization.openChatFailed', { error: String(error) }));
                });
              }
            : orgTeam
              ? () => {
                  void openTeamChat(orgTeam.id, true, undefined, true).catch((error: unknown) => {
                    Message.error(t('team.organization.openChatFailed', { error: String(error) }));
                  });
                }
              : chat?.departmentId && !chat.teamId
                ? () => {
                    void openDepartmentTeamChat(chat.departmentId!, true, undefined, undefined, true).catch(
                      (error: unknown) => {
                        Message.error(t('team.organization.openChatFailed', { error: String(error) }));
                      }
                    );
                  }
                : undefined
        }
        onChatPromptSent={chat ? (input) => recordTeamChatPrompt(chat.id, input) : undefined}
      />
    );
  }
  if (teamError) {
    const errorMessage = teamError instanceof Error ? teamError.message : String(teamError);
    return (
      <OrgErrorState
        message={t('team.organization.openChatFailed', { error: errorMessage })}
        onRetry={() => void retryTeam()}
      />
    );
  }
  return <OrgLoadingState />;
};

export const OrganizationPage: React.FC = () => {
  React.useEffect(() => {
    initTelemetryBridge();
  }, []);
  const location = useLocation();
  const navigate = useNavigate();
  const {
    orgViewMode,
    setOrgViewMode,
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
    saveTeamCliDefaults,
    openProjectTeamChat,
    openDepartmentTeamChat,
    updateMember = () => {},
    updateTeamMember = () => {},
    updateDepartment = async () => {},
    consultRepoTeamInProject,
    openChatError,
    clearOpenChatError,
  } = useOrgStore();
  const { t } = useTranslation();
  const [consultingRepoTeamId, setConsultingRepoTeamId] = useState<string | null>(null);
  const [assignClisVisible, setAssignClisVisible] = useState(false);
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
  const { splitRatio, createDragHandle: createSplitDragHandle } = useResizableSplit({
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

  // Deep-linking to `/organization?tab=<ecosystemTab>` opens Organization Home -> 2027 OS
  // only when `?tab=` genuinely changes on navigation (never fighting explicit view-mode switches).
  const lastHandledTabSearchRef = useRef<string | null>(null);
  const prevOrgViewModeRef = useRef(orgViewMode);

  React.useEffect(() => {
    const params = new URLSearchParams(location.search);
    const viewParam = params.get('view');
    if (
      (viewParam === 'life' || viewParam === 'home' || viewParam === 'canvas' || viewParam === 'command_center') &&
      lastHandledTabSearchRef.current !== location.search
    ) {
      lastHandledTabSearchRef.current = location.search;
      setOrgViewMode(viewParam);
      return;
    }
    const tabParam = params.get('tab');
    const isValidEcosystemTab =
      tabParam === 'summary' || tabParam === 'daily_summary' || Boolean(resolveLegacyTabToWidgetId(tabParam));
    if (isValidEcosystemTab && lastHandledTabSearchRef.current !== location.search) {
      lastHandledTabSearchRef.current = location.search;
      setOrgViewMode('life');
    } else if (!isValidEcosystemTab) {
      lastHandledTabSearchRef.current = null;
    }
  }, [location.search, setOrgViewMode]);

  // When the user explicitly leaves Organization Home / Life (e.g., clicks "Org chart" -> canvas),
  // strip `?tab=` from the URL so the route stays cleanly on the chosen view and future `?tab=` clicks re-trigger.
  React.useEffect(() => {
    const prevMode = prevOrgViewModeRef.current;
    prevOrgViewModeRef.current = orgViewMode;
    if (prevMode === orgViewMode || orgViewMode === 'home' || orgViewMode === 'life') return;

    const params = new URLSearchParams(location.search);
    const hasSearchTab = params.has('tab');
    const hash = typeof window !== 'undefined' ? window.location.hash : '';
    const hasHashTab = /[?&]tab=/.test(hash);
    if (!hasSearchTab && !hasHashTab) return;

    lastHandledTabSearchRef.current = null;
    if (hasSearchTab) {
      params.delete('tab');
      const nextSearch = params.toString();
      void navigate({ pathname: location.pathname, search: nextSearch ? `?${nextSearch}` : '' }, { replace: true });
    } else if (typeof window !== 'undefined') {
      const qIdx = hash.indexOf('?');
      if (qIdx >= 0) {
        const hashParams = new URLSearchParams(hash.slice(qIdx + 1));
        hashParams.delete('tab');
        const nextHashQuery = hashParams.toString();
        const nextHash = nextHashQuery ? `${hash.slice(0, qIdx)}?${nextHashQuery}` : hash.slice(0, qIdx);
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nextHash}`);
      }
    }
  }, [orgViewMode, location.pathname, location.search, navigate]);

  // Automation (cron + recurring tasks) runs in the main process; nothing to start here.
  const onboarding = useOnboardingChat();
  const defaultedHomeRef = useRef(false);

  React.useEffect(() => {
    if (defaultedHomeRef.current) return;
    defaultedHomeRef.current = true;
    const viewParam = new URLSearchParams(location.search).get('view');
    if (viewParam === 'life' || viewParam === 'home' || viewParam === 'canvas' || viewParam === 'command_center') {
      return;
    }
    if (orgViewMode === 'chat' && !selectedConversationId && !selectedProjectId && !selectedTeamId) {
      setOrgViewMode('life');
    }
  }, [location.search, orgViewMode, selectedConversationId, selectedProjectId, selectedTeamId, setOrgViewMode]);

  const shouldShowMasterModal =
    !hierarchy.rootCeo.workspacePath && !masterModalDismissed && !onboarding.loading && !onboarding.isOnboardingOpen;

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
    return deduplicateTeamAgents(team);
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

  const isLife = orgViewMode === 'life';
  const isHome = orgViewMode === 'home';
  const isCommandCenter = orgViewMode === 'command_center';
  const isSplitView = orgViewMode === 'split';
  const showChatPane = orgViewMode !== 'canvas' && !isCommandCenter && !isHome && !isLife;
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
        {isLife && (
          <div className='flex-1 h-full min-w-0'>
            <LifeEcosystemView />
          </div>
        )}
        {isHome && (
          <div className='flex-1 h-full min-w-0'>
            <OrgCardShell
              cardId='home'
              cardTitle={t('team.organization.home.title', { defaultValue: 'Home' })}
              routePath='/organization'
            >
              <OrgHomeView />
            </OrgCardShell>
          </div>
        )}
        {isCommandCenter && (
          <div className='flex-1 h-full min-w-0'>
            <OrgCardShell
              cardId='command_center'
              cardTitle={t('team.organization.commandCenter.nav.dashboard', { defaultValue: 'Command Center' })}
              routePath='/organization'
            >
              <OrgCommandCenter />
            </OrgCardShell>
          </div>
        )}
        {showChatPane && (
          <div
            data-testid='org-chat-pane'
            className={
              isSplitView
                ? 'relative flex h-full min-w-0 shrink-0 flex-row overflow-hidden'
                : 'flex-1 h-full min-w-0 overflow-hidden'
            }
            style={isSplitView ? { width: `${splitRatio}%` } : undefined}
          >
            <div className='h-full min-h-0 min-w-0 flex-1 overflow-hidden'>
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
                        data-chat-pane='true'
                        key={convId}
                        initialWidth={360}
                        minWidth={320}
                        resizable={index < validOpenConversationIds.length - 1}
                        onClick={() => {
                          setSelectedConversationId(convId, convId);
                        }}
                        className={classNames(
                          'h-full min-h-0 flex flex-col',
                          isFocused && 'ring-1 ring-inset ring-[rgba(var(--primary-6),0.35)]'
                        )}
                      >
                        <PaneHeaderProvider>
                          <div
                            data-header-row
                            className='flex items-center justify-between gap-8px px-12px h-40px shrink-0 border-b border-[var(--color-border-2)] bg-fill-1 select-none'
                          >
                            <div className='flex items-center gap-6px min-w-0 empty:hidden'>
                              {isPaneWorking && (
                                <span
                                  className='size-6px rounded-full shrink-0 animate-pulse'
                                  style={{
                                    backgroundColor: ORG_THEME_PALETTE.working.borderColor,
                                    boxShadow: `0 0 6px ${ORG_THEME_PALETTE.working.borderColor}`,
                                  }}
                                />
                              )}
                              <PaneTitle
                                className='text-xs font-medium truncate text-t-primary'
                                fallback={paneChat?.targetAgentName || paneChat?.title || convId}
                              />
                            </div>
                            <PaneActions />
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
                        </PaneHeaderProvider>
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
                      onNewChat={
                        activeProject || orgDepartment
                          ? () => {
                              const pending = activeProject
                                ? openProjectTeamChat(activeProject.id, true)
                                : openDepartmentTeamChat(orgDepartment!.id, true);
                              void pending.catch((error: unknown) => {
                                Message.error(t('team.organization.openChatFailed', { error: String(error) }));
                              });
                            }
                          : undefined
                      }
                      onNewChatSideBySide={
                        activeProject || orgDepartment
                          ? () => {
                              const pending = activeProject
                                ? openProjectTeamChat(activeProject.id, true, undefined, undefined, true)
                                : openDepartmentTeamChat(orgDepartment!.id, true, undefined, undefined, true);
                              void pending.catch((error: unknown) => {
                                Message.error(t('team.organization.openChatFailed', { error: String(error) }));
                              });
                            }
                          : undefined
                      }
                      headerExtra={
                        activeProject || orgDepartment ? (
                          <Tooltip
                            content={t('team.organization.assignClisButton', { defaultValue: 'Assign CLIs' })}
                            position='bottom'
                          >
                            <Button
                              size='small'
                              type='secondary'
                              icon={<Robot size={14} theme='outline' />}
                              aria-label={t('team.organization.assignClisButton', { defaultValue: 'Assign CLIs' })}
                              onClick={() => setAssignClisVisible(true)}
                            />
                          </Tooltip>
                        ) : undefined
                      }
                      onChatPromptSent={
                        selectedChat ? (input) => recordTeamChatPrompt(selectedChat.id, input) : undefined
                      }
                    />
                  </div>
                  {(activeProject || orgDepartment) && (
                    <OrgParallelTeamModal
                      visible={assignClisVisible}
                      cliDefaults={activeProject?.cliDefaults ?? orgDepartment?.cliDefaults}
                      title={activeProject?.name || orgDepartment?.name || backendTeam.name}
                      roster={(() => {
                        const seenRosterNames = new Set<string>();
                        const items: ParallelTeamRosterMember[] = [];
                        for (const slot of backendTeam.assistants) {
                          const normName = slot.assistant_name.trim().toLowerCase();
                          if (!normName || seenRosterNames.has(normName)) continue;
                          seenRosterNames.add(normName);
                          const dept = activeProject
                            ? hierarchy.departments.find((d) => d.id === activeProject.departmentId)
                            : orgDepartment;
                          const deptTeams = dept ? flattenTeams(dept.teams) : [];
                          let matchedMember = members.find((m) => m.name.trim().toLowerCase() === normName);
                          let matchedTeamId = matchedMember?.assignedTeamIds?.[0];
                          if (!matchedMember) {
                            for (const team of deptTeams) {
                              const spec = (team.specialistMembers ?? []).find(
                                (m) => m.name.trim().toLowerCase() === normName
                              );
                              if (spec) {
                                matchedMember = spec;
                                matchedTeamId = team.id;
                                break;
                              }
                              if (team.teamLeadAgent?.name.trim().toLowerCase() === normName) {
                                matchedMember = team.teamLeadAgent;
                                matchedTeamId = team.id;
                                break;
                              }
                            }
                          }
                          if (!matchedMember && dept?.departmentCeoAgent?.name.trim().toLowerCase() === normName) {
                            matchedMember = dept.departmentCeoAgent;
                          }
                          items.push({
                            id: matchedMember?.id || slot.slot_id,
                            slotId: slot.slot_id,
                            name: slot.assistant_name,
                            roleLabel:
                              slot.role === 'leader'
                                ? 'Leader'
                                : matchedMember?.title || matchedMember?.role || 'Teammate',
                            isLeader: slot.role === 'leader',
                            teamId: matchedTeamId,
                            member: matchedMember,
                            defaultAssistantId: matchedMember?.linkedAssistantId || slot.assistant_id,
                            defaultBackend: matchedMember?.assistant_backend || slot.assistant_backend,
                            defaultModel: slot.model || matchedMember?.model?.modelId,
                            defaultSessionMode: backendTeam.session_mode,
                          });
                        }
                        return items;
                      })()}
                      hasExistingBackendTeam
                      onCancel={() => setAssignClisVisible(false)}
                      onSave={async (settings, assignments) => {
                        const project = activeProject;
                        const department = orgDepartment;
                        const dept = project
                          ? hierarchy.departments.find((d) => d.id === project.departmentId)
                          : department;
                        if (project) await saveTeamCliDefaults('project', project.id, settings);
                        else if (department) await saveTeamCliDefaults('department', department.id, settings);
                        else throw new Error(t('common.saveFailed'));
                        for (const item of assignments ?? []) {
                          const nextModel = item.model ? { modelId: item.model } : undefined;
                          if (item.teamId) {
                            updateTeamMember(item.teamId, item.id, {
                              linkedAssistantId: item.assistantId,
                              assistant_backend: item.backend,
                              ...(nextModel ? { model: nextModel } : {}),
                            });
                          }
                          updateMember(item.id, {
                            linkedAssistantId: item.assistantId,
                            assistant_backend: item.backend,
                            ...(nextModel ? { model: nextModel } : {}),
                          });
                          if (item.isLeader && dept && dept.departmentCeoAgent.id === item.id) {
                            await updateDepartment(dept.id, {
                              departmentCeoAgent: {
                                ...dept.departmentCeoAgent,
                                linkedAssistantId: item.assistantId,
                                assistant_backend: item.backend,
                                ...(nextModel ? { model: nextModel } : {}),
                              },
                            });
                          }
                        }
                        const changedCliSlots = backendTeam.assistants.filter((slot) => {
                          const choice =
                            slot.role === 'leader'
                              ? { assistantId: settings.leaderAssistantId, backend: settings.leaderBackend }
                              : (settings.byMemberId?.[slot.slot_id] ??
                                settings.byMemberName?.[slot.assistant_name.trim().toLowerCase()]);
                          if (!choice?.assistantId && !choice?.backend) return false;
                          const assistantChanged = Boolean(
                            choice.assistantId && choice.assistantId !== slot.assistant_id
                          );
                          const backendChanged = Boolean(choice.backend && choice.backend !== slot.assistant_backend);
                          return assistantChanged || backendChanged;
                        });
                        if (changedCliSlots.length > 0) {
                          const sourceTeamId = backendTeam.id;
                          for (const slot of changedCliSlots) {
                            const choice =
                              slot.role === 'leader'
                                ? { assistantId: settings.leaderAssistantId, backend: settings.leaderBackend }
                                : (settings.byMemberId?.[slot.slot_id] ??
                                  settings.byMemberName?.[slot.assistant_name.trim().toLowerCase()]);
                            startTeamCliSwitch({
                              teamId: sourceTeamId,
                              slotId: slot.role === 'leader' ? undefined : slot.slot_id,
                              target: slot.role === 'leader' ? 'leader' : 'teammate',
                              targetLabel: choice?.backend || choice?.assistantId || 'CLI',
                            });
                          }
                          void (async () => {
                            try {
                              await applyOrgTeamCliChanges(backendTeam, settings);
                              const refreshed = (await ipcBridge.team.get.invoke({ id: sourceTeamId })) ?? backendTeam;
                              await applyOrgTeamModels(refreshed, settings).catch(() => {});
                              for (const slot of changedCliSlots) {
                                clearTeamCliSwitch(sourceTeamId, slot.role === 'leader' ? undefined : slot.slot_id);
                              }
                              await retryTeam();
                            } catch (err: unknown) {
                              const message = err instanceof Error ? err.message : String(err);
                              for (const slot of changedCliSlots) {
                                failTeamCliSwitch({
                                  teamId: sourceTeamId,
                                  slotId: slot.role === 'leader' ? undefined : slot.slot_id,
                                  error: message,
                                });
                              }
                              Message.error(
                                t('team.organization.openChatFailed', {
                                  defaultValue: 'Failed to apply CLI changes: {{error}}',
                                  error: message,
                                })
                              );
                            }
                          })();
                          return;
                        }
                        try {
                          await applyOrgTeamModels(backendTeam, settings);
                        } finally {
                          await retryTeam();
                        }
                      }}
                      onConfirm={async ({ cliOverrides, startFresh, assignments }) => {
                        try {
                          const dept = activeProject
                            ? hierarchy.departments.find((d) => d.id === activeProject.departmentId)
                            : orgDepartment;
                          for (const item of assignments) {
                            const nextModel = item.model ? { modelId: item.model } : undefined;
                            if (item.teamId) {
                              updateTeamMember(item.teamId, item.id, {
                                linkedAssistantId: item.assistantId,
                                assistant_backend: item.backend,
                                ...(nextModel ? { model: nextModel } : {}),
                              });
                            }
                            updateMember(item.id, {
                              linkedAssistantId: item.assistantId,
                              assistant_backend: item.backend,
                              ...(nextModel ? { model: nextModel } : {}),
                            });
                            if (item.isLeader && dept && dept.departmentCeoAgent.id === item.id) {
                              await updateDepartment(dept.id, {
                                departmentCeoAgent: {
                                  ...dept.departmentCeoAgent,
                                  linkedAssistantId: item.assistantId,
                                  assistant_backend: item.backend,
                                  ...(nextModel ? { model: nextModel } : {}),
                                },
                              });
                            }
                          }
                          if (startFresh) {
                            if (activeProject) {
                              await openProjectTeamChat(activeProject.id, true, cliOverrides);
                            } else if (orgDepartment) {
                              await openDepartmentTeamChat(orgDepartment.id, true, cliOverrides);
                            }
                            setAssignClisVisible(false);
                          } else {
                            if (activeProject) await saveTeamCliDefaults('project', activeProject.id, cliOverrides);
                            else if (orgDepartment)
                              await saveTeamCliDefaults('department', orgDepartment.id, cliOverrides);
                            setAssignClisVisible(false);
                            await applyOrgTeamCliChanges(backendTeam, cliOverrides);
                            const refreshed = (await ipcBridge.team.get.invoke({ id: backendTeam.id })) ?? backendTeam;
                            await applyOrgTeamModels(refreshed, cliOverrides).catch(() => {});
                            await retryTeam();
                          }
                        } catch (err: unknown) {
                          Message.error(
                            t('team.organization.openChatFailed', {
                              defaultValue: 'Failed to open team chat: {{error}}',
                              error: err instanceof Error ? err.message : String(err),
                            })
                          );
                        }
                      }}
                    />
                  )}
                </div>
              ) : activeBackendTeamId && teamError ? (
                <OrgErrorState
                  message={t('team.organization.openChatFailed', {
                    error: teamError instanceof Error ? teamError.message : String(teamError),
                  })}
                  onRetry={() => {
                    if (activeProject) {
                      void openProjectTeamChat(activeProject.id)
                        .then(() => retryTeam())
                        .catch((err: unknown) => {
                          Message.error(
                            t('team.organization.openChatFailed', {
                              error: err instanceof Error ? err.message : String(err),
                            })
                          );
                        });
                      return;
                    }
                    void retryTeam();
                  }}
                />
              ) : activeBackendTeamId ? (
                <OrgLoadingState />
              ) : (
                <OrgChatView />
              )}
            </div>
            {isSplitView &&
              createSplitDragHandle({
                positioning: 'gutter',
                label: t('conversation.resizeChatPane', { defaultValue: 'Resize chat pane' }),
              })}
          </div>
        )}
        {hasMountedCanvas && (
          <div
            className={
              isSplitView ? 'flex-1 h-full min-w-0' : orgViewMode === 'canvas' ? 'flex-1 h-full min-w-0' : 'hidden'
            }
          >
            {orgViewMode === 'canvas' ? (
              <OrgCardShell
                cardId='canvas'
                cardTitle={t('team.organization.canvas', { defaultValue: 'Organization Canvas' })}
                routePath='/organization'
              >
                <OrganizationCanvasView />
              </OrgCardShell>
            ) : (
              <OrganizationCanvasView />
            )}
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
