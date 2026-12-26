/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo } from 'react';
import { Button, Drawer, Message, Radio, Tag } from '@arco-design/web-react';
import { Home, Lightning, NetworkTree, ChartHistogram, Mail, SunOne } from '@icon-park/react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { OrgProject } from '@/types/organization';
import { OnboardingChatPanel, OnboardingResumeBanner, useOnboardingChat } from '@/renderer/components/onboarding';
import { useOrgStore } from '../store/useOrgStore';
import { reconcilePins } from './homeDataUtils';
import { OrgHomeDepartmentsTab } from './OrgHomeDepartmentsTab';
import { OrgHomeActiveTab } from './OrgHomeActiveTab';
import { OrgDepartmentOverview } from './OrgDepartmentOverview';
import { OrgProjectDashboard } from './OrgProjectDashboard';
import { useOrgHomeStore } from './useOrgHomeStore';
import { SocialAnalyticsView } from '../dashboards/SocialAnalyticsView';
import { FreelanceInboxView } from '../dashboards/FreelanceInboxView';
import { useDashboardsStore } from '../dashboards/useDashboardsStore';
import { EcosystemCommandHub, resolveEcosystemTabFromLocation, type EcosystemHubTabKey } from '../ecosystem';
import type { OrgHomeTab } from './types';
import styles from './OrgHome.module.css';

export const OrgHomeView: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { hierarchy, projects, conversations, nodeStatuses, setOrgViewMode, setSelectedConversationId, openChat } =
    useOrgStore();

  const {
    route,
    pins,
    events,
    dateRange,
    connectionsByProject,
    setActiveTab,
    openDepartment,
    openProject,
    setDateRange,
    pinItem,
    unpinItem,
    reorderPins,
    isPinned,
    recordSourceEvents,
    setProjectConnection,
  } = useOrgHomeStore();

  const { socialSnapshots, freelanceMessages, markMessageRead, dismissMessage, reprocessFreelanceFixture } =
    useDashboardsStore();
  const onboarding = useOnboardingChat();

  const urlEcosystemTab = useMemo((): EcosystemHubTabKey | null => {
    const params = new URLSearchParams(location.search);
    const tab = params.get('tab');
    if (
      tab === 'briefing' ||
      tab === 'planner' ||
      tab === 'growth' ||
      tab === 'apps' ||
      tab === 'freelance' ||
      tab === 'life' ||
      tab === 'sync'
    ) {
      return tab;
    }
    return resolveEcosystemTabFromLocation();
  }, [location.search]);

  const [extraTab, setExtraTab] = React.useState<'none' | 'ecosystem' | 'social' | 'inbox'>(() =>
    urlEcosystemTab ? 'ecosystem' : 'none'
  );
  const [ecosystemInitialTab, setEcosystemInitialTab] = React.useState<EcosystemHubTabKey>(
    () => urlEcosystemTab ?? 'briefing'
  );

  useEffect(() => {
    if (urlEcosystemTab) {
      setEcosystemInitialTab(urlEcosystemTab);
      setExtraTab('ecosystem');
    }
  }, [urlEcosystemTab]);

  const reconciledPins = useMemo(
    () => reconcilePins(pins, hierarchy.departments, projects),
    [pins, hierarchy.departments, projects]
  );

  const handleOpenDepartmentChat = (departmentId: string) => {
    const res = openChat({ type: 'department_head', id: departmentId });
    if (!res.ok && res.error) {
      Message.error(res.error);
      return;
    }
    setOrgViewMode('chat');
  };

  const handleOpenProjectChat = (project: OrgProject) => {
    const res = openChat({ type: 'project_head', id: project.id, projectId: project.id });
    if (!res.ok && res.error) {
      Message.error(res.error);
      return;
    }
    setOrgViewMode('chat');
  };

  const handleOpenConversation = (conversationId: string) => {
    setSelectedConversationId(conversationId);
    setOrgViewMode('chat');
  };

  const handleTogglePinProject = (project: OrgProject) => {
    const pinId = `project:${project.id}`;
    if (isPinned(pinId)) {
      unpinItem(pinId);
      return;
    }
    pinItem({
      id: pinId,
      kind: 'project',
      departmentId: project.departmentId,
      projectId: project.id,
      title: project.name,
    });
  };

  const handleTogglePinPanel = (project: OrgProject, panelKey: string, title: string) => {
    const pinId = `panel:${project.id}:${panelKey}`;
    if (isPinned(pinId)) {
      unpinItem(pinId);
      return;
    }
    pinItem({
      id: pinId,
      kind: 'panel',
      departmentId: project.departmentId,
      projectId: project.id,
      panelKey,
      title,
      subtitle: project.name,
    });
  };

  const activeDepartment =
    route.level === 'department' || route.level === 'project'
      ? hierarchy.departments.find((d) => d.id === route.departmentId)
      : undefined;

  const activeProject = route.level === 'project' ? projects.find((p) => p.id === route.projectId) : undefined;

  const resolvedTab: OrgHomeTab = route.level === 'home' ? route.tab : 'departments';

  return (
    <div className={styles.shell} data-testid='org-home-view'>
      <header className={styles.header} data-testid='org-home-header'>
        <div className={styles.headerNav}>
          <Home size={16} className='shrink-0' />
          <h1 className='text-15px font-semibold text-t-primary m-0 shrink-0'>
            {t('team.organization.home.title', { defaultValue: 'Home' })}
          </h1>
          <Radio.Group
            type='button'
            size='small'
            value={extraTab !== 'none' ? extraTab : route.level === 'home' ? resolvedTab : ''}
            onChange={(value) => {
              if (onboarding.showHero) {
                void onboarding.pauseAndExplore();
              }
              if (value === 'ecosystem' || value === 'social' || value === 'inbox') {
                setExtraTab(value);
                return;
              }
              setExtraTab('none');
              setActiveTab(value as OrgHomeTab);
            }}
          >
            <Radio value='ecosystem'>
              <span className='inline-flex items-center gap-4px'>
                <SunOne size={12} />
                {t('ecosystem.hub.homeTab', { defaultValue: '2027 OS' })}
              </span>
            </Radio>
            <Radio value='departments'>
              <span className='inline-flex items-center gap-4px'>
                <NetworkTree size={12} />
                {t('team.organization.home.tabDepartments', { defaultValue: 'Departments' })}
              </span>
            </Radio>
            <Radio value='active'>
              <span className='inline-flex items-center gap-4px'>
                <Lightning size={12} />
                {t('team.organization.home.tabActive', { defaultValue: 'Active' })}
                {reconciledPins.length > 0 && (
                  <Tag size='small' bordered={false}>
                    {reconciledPins.length}
                  </Tag>
                )}
              </span>
            </Radio>
            <Radio value='social'>
              <span className='inline-flex items-center gap-4px'>
                <ChartHistogram size={12} />
                {t('team.organization.home.tabSocial', { defaultValue: 'Social' })}
              </span>
            </Radio>
            <Radio value='inbox'>
              <span className='inline-flex items-center gap-4px'>
                <Mail size={12} />
                {t('team.organization.home.tabInbox', { defaultValue: 'Inbox' })}
                {freelanceMessages.filter((m) => !m.read && !m.dismissed).length > 0 && (
                  <Tag size='small' bordered={false}>
                    {freelanceMessages.filter((m) => !m.read && !m.dismissed).length}
                  </Tag>
                )}
              </span>
            </Radio>
          </Radio.Group>
        </div>
        <div className='flex items-center gap-8px shrink-0'>
          {onboarding.state.status === 'completed' && (
            <Button
              size='small'
              type='outline'
              icon={<SunOne size={13} />}
              data-testid='org-home-guided-setup-btn'
              onClick={() => void onboarding.openDrawer()}
            >
              {t('common.onboarding.guidedSetup')}
            </Button>
          )}
          <Button size='small' type='text' className='shrink-0' onClick={() => setOrgViewMode('canvas')}>
            {t('team.organization.home.viewCanvas', { defaultValue: 'Org chart' })}
          </Button>
        </div>
      </header>

      <div className={styles.scrollBody}>
        <div className={styles.container} data-testid='org-home-container'>
          {onboarding.showHero ? (
            <OnboardingChatPanel variant='hero' />
          ) : (
            <>
              {onboarding.showResumeBanner && (
                <OnboardingResumeBanner
                  percent={onboarding.progress.percent}
                  currentStepId={onboarding.currentStep.id}
                  onResume={() => void onboarding.openDrawer()}
                />
              )}
              {extraTab === 'ecosystem' ? (
                <EcosystemCommandHub
                  initialTab={ecosystemInitialTab}
                  onAskJarvis={(prompt) => {
                    void navigate(`/jarvis?prompt=${encodeURIComponent(prompt)}`);
                  }}
                />
              ) : extraTab === 'social' ? (
                <SocialAnalyticsView
                  snapshots={socialSnapshots}
                  onPinChannel={(ch) => {
                    const targetDept = hierarchy.departments[0]?.id ?? '';
                    const targetProj = projects[0]?.id ?? '';
                    if (!targetDept || !targetProj) return;
                    pinItem({
                      id: `social:${ch.channelId}`,
                      kind: 'panel',
                      departmentId: targetDept,
                      projectId: targetProj,
                      panelKey: 'social',
                      title: `${ch.channelName} (${ch.windowDays}d)`,
                      subtitle: `${ch.views?.toLocaleString() ?? 'N/A'} views`,
                    });
                    Message.success(`Pinned ${ch.channelName} to Active.`);
                  }}
                />
              ) : extraTab === 'inbox' ? (
                <FreelanceInboxView
                  messages={freelanceMessages}
                  onMarkRead={markMessageRead}
                  onDismiss={dismissMessage}
                  onReprocess={reprocessFreelanceFixture}
                />
              ) : route.level === 'project' && activeDepartment && activeProject ? (
                <OrgProjectDashboard
                  department={activeDepartment}
                  project={activeProject}
                  departments={hierarchy.departments}
                  projects={projects}
                  conversations={conversations}
                  dateRange={dateRange}
                  focusPanel={route.focusPanel}
                  connectionOverride={connectionsByProject[activeProject.id]}
                  onUpdateConnection={setProjectConnection}
                  onRecordEvents={recordSourceEvents}
                  onBackHome={() => setActiveTab('departments')}
                  onBackDepartment={(departmentId) => openDepartment(departmentId)}
                  onOpenProjectChat={handleOpenProjectChat}
                  onOpenConversation={handleOpenConversation}
                  isPinned={isPinned}
                  onTogglePinProject={handleTogglePinProject}
                  onTogglePinPanel={handleTogglePinPanel}
                />
              ) : route.level === 'department' && activeDepartment ? (
                <OrgDepartmentOverview
                  department={activeDepartment}
                  departments={hierarchy.departments}
                  projects={projects}
                  conversations={conversations}
                  nodeStatuses={nodeStatuses}
                  dateRange={dateRange}
                  onChangeDateRange={setDateRange}
                  onBackHome={() => setActiveTab('departments')}
                  onOpenProject={(departmentId, projectId) => openProject(departmentId, projectId)}
                  onOpenDepartmentChat={handleOpenDepartmentChat}
                  onOpenConversation={handleOpenConversation}
                  isPinned={isPinned}
                  onTogglePinProject={handleTogglePinProject}
                />
              ) : resolvedTab === 'active' ? (
                <OrgHomeActiveTab
                  pins={reconciledPins}
                  events={events}
                  departments={hierarchy.departments}
                  projects={projects}
                  onOpenProject={openProject}
                  onReorderPin={reorderPins}
                  onUnpin={unpinItem}
                />
              ) : (
                <OrgHomeDepartmentsTab
                  departments={hierarchy.departments}
                  projects={projects}
                  conversations={conversations}
                  nodeStatuses={nodeStatuses}
                  onOpenDepartment={openDepartment}
                />
              )}
            </>
          )}
        </div>
      </div>

      <Drawer
        visible={onboarding.drawerOpen}
        title={t('common.onboarding.drawerTitle')}
        placement='right'
        width='min(560px, 100vw)'
        footer={null}
        unmountOnExit
        bodyStyle={{ padding: 0, height: '100%', display: 'flex', flexDirection: 'column' }}
        onCancel={() => void onboarding.closeDrawer()}
      >
        <OnboardingChatPanel variant='drawer' />
      </Drawer>
    </div>
  );
};

export default OrgHomeView;
