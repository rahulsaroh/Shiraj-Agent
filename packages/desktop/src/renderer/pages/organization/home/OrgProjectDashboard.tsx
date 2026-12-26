/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Alert, Button, Empty, Message, Progress, Tag, Tooltip } from '@arco-design/web-react';
import {
  ApplicationOne,
  Left,
  Link,
  MessageOne,
  Pushpin,
  Refresh,
  SettingConfig,
  Sport,
  Wallet,
} from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  formatCost,
  type CostDateRange,
  type CostModeClassificationContext,
  type CostPeriodPreset,
} from '@/common/costs';
import type { OrgConversation, OrgDepartmentNode, OrgProject } from '@/types/organization';
import { formatTokenCount } from '@/renderer/components/agent/ContextUsageIndicator';
import { CostPeriodSelector, createDefaultCustomRange, useCostSummary } from '@/renderer/components/costs';
import { costItems, summarize } from '@renderer/pages/costs/costReport';
import { useTeamList } from '@renderer/pages/team/hooks/useTeamList';
import { flattenTeams } from '../utils/orgCoherence';
import { buildWorkoutSourceEvents, summarizeGymMentorRows } from './gymMentorFixture';
import { buildDefaultConnection, getScopedChats, isGymMentorProject } from './homeDataUtils';
import { AppLauncherAndSyncBar } from '../dashboards/AppLauncherAndSyncBar';
import { DashboardEditDrawer } from '../dashboards/DashboardEditDrawer';
import { GymSheetConnectorPanel, HabitsDashboardPanel } from '../dashboards/HabitsAndGymPanel';
import { useDashboardsStore } from '../dashboards/useDashboardsStore';
import type { OrgHomeDateRange, OrgHomeSourceEvent, ProjectConnectionState } from './types';
import styles from './OrgHome.module.css';

type OrgProjectDashboardProps = {
  department: OrgDepartmentNode;
  project: OrgProject;
  departments: OrgDepartmentNode[];
  projects: OrgProject[];
  conversations: OrgConversation[];
  dateRange: OrgHomeDateRange;
  focusPanel?: string;
  connectionOverride?: ProjectConnectionState;
  onUpdateConnection: (projectId: string, connection: ProjectConnectionState) => void;
  onRecordEvents: (events: OrgHomeSourceEvent[]) => number;
  onBackHome: () => void;
  onBackDepartment: (departmentId: string) => void;
  onOpenProjectChat: (project: OrgProject) => void;
  onOpenConversation: (conversationId: string) => void;
  isPinned: (pinId: string) => boolean;
  onTogglePinProject: (project: OrgProject) => void;
  onTogglePinPanel: (project: OrgProject, panelKey: string, title: string) => void;
};

export const OrgProjectDashboard: React.FC<OrgProjectDashboardProps> = ({
  department,
  project,
  departments,
  projects,
  conversations,
  dateRange,
  focusPanel,
  connectionOverride,
  onUpdateConnection,
  onRecordEvents,
  onBackHome,
  onBackDepartment,
  onOpenProjectChat,
  onOpenConversation,
  isPinned,
  onTogglePinProject,
  onTogglePinPanel,
}) => {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language ?? 'en-US';
  const { teams } = useTeamList();
  const [refreshing, setRefreshing] = useState(false);
  const [editDrawerOpen, setEditDrawerOpen] = useState(false);
  const [costPreset, setCostPreset] = useState<CostPeriodPreset>(() =>
    dateRange === '7d' ? 'weekly' : dateRange === '30d' ? 'monthly' : 'all'
  );
  const [costCustomRange, setCostCustomRange] = useState<CostDateRange>(() => createDefaultCustomRange());

  const {
    gymSheetLink,
    importedGymRows,
    habits,
    openModesByProject,
    syncMerged,
    syncConflicts,
    draftSharedLayouts,
    editHistory,
    embeddedTab,
    setGymSheetLink,
    setImportedGymRows,
    addHabit,
    toggleHabitCheckIn,
    setProjectOpenMode,
    resolveSyncConflict,
    getPersonalLayout,
    editPersonalDashboard,
    undoPersonalDashboard,
    stageSharedDraft,
    publishSharedDraft,
    openEmbeddedTab,
    closeEmbeddedTab,
  } = useDashboardsStore();

  const isGym = isGymMentorProject(project);
  const isHabits = /\b(habit|daily os|routine)\b/i.test(`${project.id} ${project.name}`);
  const layout = getPersonalLayout(project.id);
  const hiddenPanels = new Set(layout.hiddenPanels);
  const connection = useMemo(
    () => connectionOverride ?? buildDefaultConnection(project),
    [connectionOverride, project]
  );

  const modeContext = useMemo<CostModeClassificationContext>(() => {
    const orgConversationIds = new Set<string>();
    for (const chat of conversations) {
      orgConversationIds.add(chat.id);
      if (chat.backendConversationId) orgConversationIds.add(chat.backendConversationId);
    }
    const orgProjectIds = new Set(projects.map((p) => p.id));
    const orgTeamIds = new Set<string>();
    for (const dept of departments) {
      for (const team of flattenTeams(dept.teams)) {
        orgTeamIds.add(team.id);
        if (team.backendTeamId) orgTeamIds.add(team.backendTeamId);
      }
    }
    return { orgConversationIds, orgProjectIds, orgTeamIds };
  }, [conversations, projects, departments]);

  const costSummary = useCostSummary({
    scope: 'organization',
    preset: costPreset,
    customRange: costCustomRange,
    modeContext,
  });

  const gymSummary = useMemo(
    () => (isGym && importedGymRows.length > 0 ? summarizeGymMentorRows(importedGymRows) : null),
    [isGym, importedGymRows]
  );

  const effectiveConnectionStatus = isGym
    ? importedGymRows.length > 0 || gymSheetLink.spreadsheetId
      ? 'connected'
      : 'disconnected'
    : connection.status;

  const projectChats = useMemo(() => {
    const raw = getScopedChats(conversations, { departmentId: department.id, projectId: project.id }, 6);
    if (!layout.chatFilter) return raw;
    const q = layout.chatFilter.toLowerCase();
    return raw.filter((chat) => chat.title.toLowerCase().includes(q));
  }, [conversations, department.id, project.id, layout.chatFilter]);

  const projectCost = useMemo(() => {
    const items = costItems(costSummary.data.entries, costSummary.data.runs, {
      departments,
      projects,
      conversations,
      teams,
    });
    const scoped = items.filter((item) => item.project.id === project.id);
    return summarize(scoped);
  }, [costSummary.data.entries, costSummary.data.runs, departments, projects, conversations, teams, project.id]);

  const maxTrendVolume = useMemo(() => {
    if (!gymSummary?.trend.length) return 1;
    return Math.max(1, ...gymSummary.trend.map((pt) => pt.volumeKg));
  }, [gymSummary]);

  const projectPinId = `project:${project.id}`;
  const workoutsPinId = `panel:${project.id}:workouts`;
  const costPinId = `panel:${project.id}:cost`;

  const handleRefresh = () => {
    setRefreshing(true);
    window.setTimeout(() => {
      const now = Date.now();
      if (gymSummary) {
        const events = buildWorkoutSourceEvents(gymSummary.sessions, project.id, department.id, connection.id);
        const added = onRecordEvents(events);
        onUpdateConnection(project.id, {
          ...connection,
          status: 'connected',
          lastRefreshedAt: now,
          errorMessage: undefined,
        });
        Message.success(
          added > 0
            ? t('team.organization.home.refreshAdded', {
                defaultValue: 'Refreshed. Added {{count}} new update(s).',
                count: added,
              })
            : t('team.organization.home.refreshNoChanges', {
                defaultValue: 'Refreshed. No new updates found.',
              })
        );
      } else {
        onUpdateConnection(project.id, {
          ...connection,
          lastRefreshedAt: now,
        });
        Message.info(
          t('team.organization.home.noSourceConfigured', {
            defaultValue: 'No data source is linked for this project yet.',
          })
        );
      }
      setRefreshing(false);
    }, 180);
  };

  const statusColor =
    effectiveConnectionStatus === 'connected'
      ? 'green'
      : effectiveConnectionStatus === 'error'
        ? 'red'
        : effectiveConnectionStatus === 'loading'
          ? 'arcoblue'
          : 'gray';

  return (
    <div className='flex flex-col gap-16px w-full min-w-0' data-testid='org-project-dashboard'>
      <div className='flex items-center justify-between gap-12px flex-wrap'>
        <div className='flex items-center gap-6px min-w-0 flex-wrap'>
          <Button type='text' size='small' icon={<Left size={14} />} onClick={onBackHome}>
            {t('team.organization.home.breadcrumbHome', { defaultValue: 'Home' })}
          </Button>
          <span className='text-t-tertiary'>/</span>
          <Button type='text' size='small' onClick={() => onBackDepartment(department.id)}>
            {department.name}
          </Button>
          <span className='text-t-tertiary'>/</span>
          <h2 className='text-16px font-semibold text-t-primary m-0 truncate' title={project.name}>
            {project.name}
          </h2>
        </div>

        <div className='flex items-center gap-8px flex-wrap'>
          <Button
            size='small'
            type={isPinned(projectPinId) ? 'primary' : 'outline'}
            icon={<Pushpin size={13} theme={isPinned(projectPinId) ? 'filled' : 'outline'} />}
            onClick={() => onTogglePinProject(project)}
          >
            {isPinned(projectPinId)
              ? t('team.organization.home.pinned', { defaultValue: 'Pinned' })
              : t('team.organization.home.pinProject', { defaultValue: 'Pin project' })}
          </Button>

          <Tooltip
            content={
              connection.externalApp?.setupHint ??
              t('team.organization.home.openAppSetupHint', {
                defaultValue: 'Windows build is not yet installed (Phase 3A).',
              })
            }
          >
            <Button size='small' type='outline' icon={<ApplicationOne size={13} />} disabled>
              {connection.externalApp?.launchActionLabel ??
                t('team.organization.home.openApp', { defaultValue: 'Open app' })}
            </Button>
          </Tooltip>

          <Button
            size='small'
            type='outline'
            icon={<SettingConfig size={13} />}
            onClick={() => setEditDrawerOpen(true)}
          >
            {t('team.organization.home.editLayout', { defaultValue: 'Layout & head' })}
          </Button>

          <Button
            size='small'
            type='primary'
            icon={<MessageOne size={13} />}
            onClick={() => onOpenProjectChat(project)}
          >
            {t('team.organization.home.openChat', { defaultValue: 'Open chat' })}
          </Button>
        </div>
      </div>

      {/* Connections panel */}
      <section className={styles.card} data-testid='org-project-connections'>
        <div className={styles.sectionHeader}>
          <div className='flex items-center gap-6px'>
            <Link size={14} />
            <h3 className={styles.sectionTitle}>
              {t('team.organization.home.connectionsTitle', { defaultValue: 'Connections' })}
            </h3>
            <Tag size='small' color={statusColor}>
              {effectiveConnectionStatus === 'connected'
                ? t('ecosystem.provenance.live')
                : effectiveConnectionStatus === 'error'
                  ? t('ecosystem.provenance.authRequired')
                  : t('ecosystem.provenance.unconnected')}
            </Tag>
          </div>
          <Button size='mini' type='outline' loading={refreshing} icon={<Refresh size={12} />} onClick={handleRefresh}>
            {t('team.organization.home.refresh', { defaultValue: 'Refresh' })}
          </Button>
        </div>

        <div className='flex flex-wrap items-center gap-16px text-12px text-t-secondary'>
          <span>
            {t('team.organization.home.sourceLabel', { defaultValue: 'Source' })}:{' '}
            <strong className='text-t-primary'>
              {isGym
                ? gymSheetLink.spreadsheetId || t('ecosystem.provenance.unconnected')
                : (connection.sourceName ?? connection.label)}
            </strong>
          </span>
          {(gymSheetLink.accountLabel || connection.account) && (
            <span>
              {t('team.organization.home.accountLabel', { defaultValue: 'Account' })}:{' '}
              <strong className='text-t-primary'>{gymSheetLink.accountLabel || connection.account}</strong>
            </span>
          )}
          <span>
            {t('team.organization.home.lastRefreshed', { defaultValue: 'Last refreshed' })}:{' '}
            <strong className='text-t-primary'>
              {gymSheetLink.lastSyncedAt || connection.lastRefreshedAt
                ? new Date(gymSheetLink.lastSyncedAt ?? connection.lastRefreshedAt ?? 0).toLocaleString()
                : t('team.organization.home.neverRefreshed', { defaultValue: 'Not yet refreshed' })}
            </strong>
          </span>
        </div>

        {connection.status === 'error' && connection.errorMessage && (
          <Alert type='error' content={connection.errorMessage} />
        )}
        {isGym && (
          <GymSheetConnectorPanel
            config={gymSheetLink}
            onSaveConfig={setGymSheetLink}
            onImportRows={setImportedGymRows}
          />
        )}
      </section>

      {isGym && !hiddenPanels.has('sync') && (
        <AppLauncherAndSyncBar
          projectId={project.id}
          projectName={project.name}
          openMode={openModesByProject[project.id] ?? 'windows_app'}
          onChangeOpenMode={(mode) => setProjectOpenMode(project.id, mode)}
          conflicts={syncConflicts}
          mergedCount={syncMerged.length}
          onResolveConflict={resolveSyncConflict}
          embeddedTab={embeddedTab}
          onOpenEmbeddedTab={openEmbeddedTab}
          onCloseEmbeddedTab={closeEmbeddedTab}
        />
      )}

      {isHabits && !hiddenPanels.has('habits') && (
        <HabitsDashboardPanel habits={habits} onToggleCheckIn={toggleHabitCheckIn} onAddHabit={addHabit} />
      )}

      {/* Gym Mentor workout empty state */}
      {isGym && !gymSummary && !hiddenPanels.has('workouts') && (
        <section
          className={`${styles.card} ${focusPanel === 'workouts' ? styles.focusedPanel : ''}`}
          data-testid='org-project-gym-empty'
        >
          <div className={styles.sectionHeader}>
            <div className='flex items-center gap-6px'>
              <Sport size={14} />
              <h3 className={styles.sectionTitle}>
                {t('team.organization.home.workoutOverview', { defaultValue: 'Workout overview' })}
              </h3>
              <Tag size='small' color='gray'>
                {t('ecosystem.provenance.unconnected')}
              </Tag>
            </div>
          </div>
          <Empty
            description={
              <div className='flex flex-col items-center gap-6px py-6px'>
                <span className='text-14px font-semibold text-t-primary'>{t('ecosystem.empty.gym.title')}</span>
                <span className='text-12px text-t-secondary max-w-440px text-center'>
                  {t('ecosystem.empty.gym.description')}
                </span>
              </div>
            }
          />
        </section>
      )}

      {/* Gym Mentor workout live panel */}
      {gymSummary && !hiddenPanels.has('workouts') && (
        <section
          className={`${styles.card} ${focusPanel === 'workouts' ? styles.focusedPanel : ''}`}
          data-testid='org-project-gym-panel'
        >
          <div className={styles.sectionHeader}>
            <div className='flex items-center gap-6px'>
              <Sport size={14} />
              <h3 className={styles.sectionTitle}>
                {t('team.organization.home.workoutOverview', { defaultValue: 'Workout overview' })}
              </h3>
              <Tag size='small' bordered={false}>
                {gymSummary.unit}
              </Tag>
            </div>
            <Button
              size='mini'
              type='text'
              icon={<Pushpin size={12} theme={isPinned(workoutsPinId) ? 'filled' : 'outline'} />}
              onClick={() => onTogglePinPanel(project, 'workouts', `${project.name} · Workouts`)}
            >
              {isPinned(workoutsPinId)
                ? t('team.organization.home.pinned', { defaultValue: 'Pinned' })
                : t('team.organization.home.pinPanel', { defaultValue: 'Pin panel' })}
            </Button>
          </div>

          <div className={styles.statRow}>
            <div className={styles.statBox}>
              <span className={styles.muted}>
                {t('team.organization.home.totalSessions', { defaultValue: 'Sessions' })}
              </span>
              <span className={styles.statValue}>{gymSummary.totalSessions}</span>
            </div>
            <div className={styles.statBox}>
              <span className={styles.muted}>
                {t('team.organization.home.totalVolume', { defaultValue: 'Volume' })}
              </span>
              <span className={styles.statValue}>{gymSummary.totalVolumeKg} kg</span>
            </div>
            <div className={styles.statBox}>
              <span className={styles.muted}>{t('team.organization.home.totalPrs', { defaultValue: 'PRs' })}</span>
              <span className={styles.statValue}>{gymSummary.totalPrs}</span>
            </div>
            <div className={styles.statBox}>
              <span className={styles.muted}>
                {t('team.organization.home.latestWorkout', { defaultValue: 'Latest workout' })}
              </span>
              <span className='text-13px font-semibold text-t-primary truncate'>
                {gymSummary.latestSession?.workoutName ?? '—'}
              </span>
            </div>
          </div>

          <div className='flex flex-col gap-6px'>
            <span className={styles.muted}>
              {t('team.organization.home.volumeTrend', { defaultValue: 'Session volume trend (kg)' })}
            </span>
            <div className={styles.trendChart}>
              {gymSummary.trend.map((pt) => {
                const heightPct = Math.max(8, Math.round((pt.volumeKg / maxTrendVolume) * 100));
                return (
                  <Tooltip key={pt.date} content={`${pt.date}: ${pt.volumeKg} kg (${pt.sets} sets)`}>
                    <div className={styles.trendBarWrap}>
                      <div className={styles.trendBar} style={{ height: `${heightPct}%` }} />
                      <span className='text-10px text-t-tertiary tabular-nums'>{pt.label}</span>
                    </div>
                  </Tooltip>
                );
              })}
            </div>
          </div>

          <div className='flex flex-col gap-6px'>
            {gymSummary.sessions.slice(0, 4).map((session) => (
              <div key={session.workoutSyncId} className={styles.listRow}>
                <div className='flex flex-col min-w-0'>
                  <div className='flex items-center gap-6px'>
                    <span className='text-13px font-medium text-t-primary truncate'>{session.workoutName}</span>
                    {session.prCount > 0 && (
                      <Tag size='small' color='green'>
                        {session.prCount} PR
                      </Tag>
                    )}
                  </div>
                  <span className='text-11px text-t-tertiary truncate'>
                    {session.date} · {session.exerciseCount} exercises · {session.setCount} sets · {session.durationMin}
                    m
                  </span>
                </div>
                <span className='text-12px font-medium text-t-primary tabular-nums shrink-0'>
                  {session.totalVolumeKg} kg
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className={styles.panelGrid}>
        <section
          className={`${styles.card} ${focusPanel === 'cost' ? styles.focusedPanel : ''}`}
          data-testid='org-project-cost-card'
        >
          <div className={styles.sectionHeader}>
            <div className='flex items-center gap-6px'>
              <Wallet size={14} />
              <h3 className={styles.sectionTitle}>
                {t('team.organization.home.projectCost', { defaultValue: 'Project cost' })}
              </h3>
            </div>
            <Button
              size='mini'
              type='text'
              icon={<Pushpin size={12} theme={isPinned(costPinId) ? 'filled' : 'outline'} />}
              onClick={() => onTogglePinPanel(project, 'cost', `${project.name} · Cost`)}
            >
              {isPinned(costPinId)
                ? t('team.organization.home.pinned', { defaultValue: 'Pinned' })
                : t('team.organization.home.pinPanel', { defaultValue: 'Pin panel' })}
            </Button>
          </div>
          <CostPeriodSelector
            size='mini'
            preset={costPreset}
            onPresetChange={setCostPreset}
            customRange={costCustomRange}
            onCustomRangeChange={setCostCustomRange}
            rangeError={costSummary.rangeError}
            loading={costSummary.loading}
            onRefresh={costSummary.refresh}
            testIdPrefix='org-project-cost'
          />
          <div className='flex items-baseline gap-8px flex-wrap'>
            <span className={styles.statValue}>{formatCost(projectCost.amount, { locale })}</span>
            <span className={styles.muted}>
              {formatTokenCount(projectCost.tokens, locale)} {t('costs.settings.colTokens', { defaultValue: 'Tokens' })}
            </span>
            <Tag size='small' color='arcoblue'>
              {t('team.organization.home.estimatedLabel', { defaultValue: 'Estimate' })}
            </Tag>
          </div>
          <Progress
            percent={projectCost.count > 0 ? Math.min(100, Math.round((projectCost.count / 25) * 100)) : 0}
            showText={false}
            size='small'
          />
          <span className={styles.muted}>
            {projectCost.count} {t('team.organization.home.turnsTracked', { defaultValue: 'turns tracked' })}
            {projectCost.unknown > 0 ? ` · ${projectCost.unknown} unpriced` : ''}
          </span>
        </section>

        <section className={styles.card}>
          <div className={styles.sectionHeader}>
            <div className='flex items-center gap-6px'>
              <MessageOne size={14} />
              <h3 className={styles.sectionTitle}>
                {t('team.organization.home.projectChats', { defaultValue: 'Project chats' })}
              </h3>
            </div>
            <Tag size='small' bordered={false}>
              {projectChats.length}
            </Tag>
          </div>
          {projectChats.length === 0 ? (
            <span className={styles.muted}>
              {t('team.organization.home.noProjectChats', {
                defaultValue: 'No chats scoped to this project yet.',
              })}
            </span>
          ) : (
            <div className='flex flex-col gap-6px'>
              {projectChats.map((chat) => (
                <div key={chat.id} className={styles.listRow}>
                  <span className='text-12px text-t-primary truncate'>{chat.title}</span>
                  <Button type='text' size='mini' onClick={() => onOpenConversation(chat.id)}>
                    {t('team.organization.home.open', { defaultValue: 'Open' })}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
      <DashboardEditDrawer
        visible={editDrawerOpen}
        onClose={() => setEditDrawerOpen(false)}
        scopeKey={project.id}
        projectId={project.id}
        projectName={project.name}
        layout={layout}
        hasSharedDraft={Boolean(draftSharedLayouts[project.id])}
        history={editHistory}
        onApplyCommand={(cmd, actor) => editPersonalDashboard(project.id, cmd, actor)}
        onUndo={() => undoPersonalDashboard(project.id)}
        onStageSharedDraft={() => stageSharedDraft(project.id)}
        onPublishSharedDraft={() => publishSharedDraft(project.id)}
      />
    </div>
  );
};
