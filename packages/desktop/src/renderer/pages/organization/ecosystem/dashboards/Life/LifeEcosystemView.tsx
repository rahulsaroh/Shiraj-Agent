/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Drawer, Empty, Message, Radio, Tag, Tooltip } from '@arco-design/web-react';
import { MessageOne, PauseOne, Refresh, SettingConfig, SunOne, Undo } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { ipcBridge } from '@/common';
import type { ICronJob } from '@/common/adapter/ipcBridge';
import { computeGoalProgress } from '@/common/org/orgTaskRules';
import type { ActiveOrgCardContext } from '@/common/lifeos/cardCommandProtocol';
import {
  getLifeWidgetDefaultTitle,
  matchesLifeFocusFilter,
  resolveLegacyTabToWidgetId,
  type LifeFocusFilter,
  type LifeTimeframe,
  type LifeWidgetId,
} from '@/common/lifeos/lifeLayoutRules';
import type { OrgProject } from '@/types/organization';
import type { OrgTask } from '@/types/orgTasks';
import { OnboardingChatPanel, OnboardingResumeBanner, useOnboardingChat } from '@/renderer/components/onboarding';
import { reconcilePins } from '../../../home/homeDataUtils';
import type { OrgHomeDateRange } from '../../../home/types';
import { useOrgHomeStore } from '../../../home/useOrgHomeStore';
import { buildLifeWidgetCardKey, openOrgCardPopout, parsePopoutQuery, useIsInsidePopoutCard } from '../../../popout';
import { OrgCardShell } from '../../../rightSidebar/DockedOrgChat';
import { useOrgStore } from '../../../store/useOrgStore';
import { useOrgTasksStore } from '../../../store/useOrgTasksStore';
import {
  useDockedOrgChatStore,
  useEcosystemConnectorsAndJobs,
  useEcosystemOverview,
  useLifeCockpitStore,
  useLifeHealthDashboard,
  useLifeLayoutStore,
  useMorningBriefing,
  useOrgTasksByHorizon,
  useSocialGrowth,
} from '../../store';
import { filterRecordsByTimeframe, timeframeToDays } from '../../charts/timeframeUtils';
import { CockpitRail } from './cockpit/CockpitRail';
import { calculateLifePillars, dailyRecords } from '@/common/lifeos/lifePillarCalculator';
import type { DailyCompanions } from '@/common/ecosystem/types';
import type { DailySourceProps } from './cockpit/DailySources';
import { dailyAutomation } from './scheduledTasksUtils';
import { TodayBentoGrid } from './cockpit/TodayBentoGrid';
import { BodySectionView } from './cockpit/views/BodySectionView';
import { GoalsSectionView } from './cockpit/views/GoalsSectionView';
import { PeopleSectionView } from './cockpit/views/PeopleSectionView';
import { ReadingSectionView } from './cockpit/views/ReadingSectionView';
import { WeekOverviewView } from './cockpit/views/WeekOverviewView';
import cockpitStyles from './cockpit/Cockpit.module.css';
import { LifeDailySummaryView } from './LifeDailySummaryView';
import { LifeDrilldownDrawer } from './LifeDrilldownDrawer';
import { LifeSummaryStrip, type LifeSummaryMetrics } from './LifeSummaryStrip';
import { LifeWidgetCatalogModal } from './LifeWidgetCatalogModal';
import { LifeWidgetFrame } from './LifeWidgetFrame';
import { LIFE_WIDGET_DESCRIPTORS, type LifeWidgetRenderContext } from './lifeWidgetRegistry';
import styles from './LifeEcosystem.module.css';

const FOCUS_FILTERS: Array<{ id: LifeFocusFilter; labelKey: string; defaultLabel: string }> = [
  { id: 'summary', labelKey: 'ecosystem.lifeCard.focusSummary', defaultLabel: 'Daily Summary' },
  { id: 'all', labelKey: 'ecosystem.lifeCard.focusAll', defaultLabel: 'All' },
  { id: 'health', labelKey: 'ecosystem.lifeCard.focusHealth', defaultLabel: 'Health & Habits' },
  { id: 'plans', labelKey: 'ecosystem.lifeCard.focusPlans', defaultLabel: 'Plans & Goals' },
  { id: 'social', labelKey: 'ecosystem.lifeCard.focusSocial', defaultLabel: 'YouTube & Social' },
  { id: 'org', labelKey: 'ecosystem.lifeCard.focusOrg', defaultLabel: 'Departments & Org' },
];

const TIMEFRAMES: readonly LifeTimeframe[] = ['7d', '30d', '90d', '2027'];

export type LifeEcosystemViewProps = {
  /** Optional focused Life widget when opened inside a dedicated widget pop-out window. */
  focusedWidgetId?: LifeWidgetId;
};

export const LifeEcosystemView: React.FC<LifeEcosystemViewProps> = ({ focusedWidgetId }) => {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = Message.useMessage();
  const navigate = useNavigate();
  const location = useLocation();
  const isInsidePopout = useIsInsidePopoutCard();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const {
    hierarchy,
    projects,
    conversations,
    nodeStatuses,
    cronJobs = [],
    setOrgViewMode,
    setSelectedConversationId,
  } = useOrgStore();
  const { goals, allTasks, refreshGoals, refreshAllTasks } = useOrgTasksStore();
  const {
    pins,
    events,
    dateRange,
    connectionsByProject,
    setDateRange,
    pinItem,
    unpinItem,
    reorderPins,
    isPinned,
    recordSourceEvents,
    setProjectConnection,
  } = useOrgHomeStore();

  const {
    layout,
    sidebarCards,
    canUndo,
    drilldown,
    highlightedWidgetId,
    recentReceipts,
    applyCommand,
    undo,
    openDrilldown,
    closeDrilldown,
    focusWidget,
  } = useLifeLayoutStore();
  const cockpitStore = useLifeCockpitStore();
  const activeRail = cockpitStore.cockpit.activeSection;
  const focusFilter = activeRail === 'today' ? 'summary' : layout.focusFilter;
  const showingSummary = (activeRail === 'today' || activeRail === 'org') && focusFilter === 'summary';
  const { prefs: dockedPrefs, toggleCollapsed, openDockedChat, setSelectedTarget } = useDockedOrgChatStore();
  const onboarding = useOnboardingChat();

  const overview = useEcosystemOverview();
  const briefing = useMorningBriefing({ kind: 'morning' });
  const taskDateKey = cockpitStore.cockpit.dateKey;
  const lifeHealth = useLifeHealthDashboard(taskDateKey);
  const planner = useOrgTasksByHorizon('today', 500);
  const rawSources = lifeHealth.dashboard.data?.dailySources as DailyCompanions | undefined;
  const companions = rawSources?.dateKey === taskDateKey ? rawSources : null;
  const social = useSocialGrowth({
    windowDays: timeframeToDays(layout.timeframe),
  });
  const ops = useEcosystemConnectorsAndJobs();

  const [catalogOpen, setCatalogOpen] = useState(false);
  const [draggedWidgetId, setDraggedWidgetId] = useState<LifeWidgetId | null>(null);
  const [appCronJobsSummary, setAppCronJobsSummary] = useState<ICronJob[]>([]);
  const [schedulerAvailable, setSchedulerAvailable] = useState(false);
  const refreshSchedules = useCallback(async () => {
    try {
      const jobs = await ipcBridge?.cron?.listJobs?.invoke?.();
      setSchedulerAvailable(Array.isArray(jobs));
      if (Array.isArray(jobs)) setAppCronJobsSummary(jobs);
    } catch {
      setSchedulerAvailable(false);
    }
  }, []);

  useEffect(() => {
    void refreshGoals();
    void refreshAllTasks();
  }, [refreshGoals, refreshAllTasks]);

  useEffect(() => {
    void refreshSchedules();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshSchedules();
    }, 60000);
    window.addEventListener('focus', refreshSchedules);
    const unsubCreated = ipcBridge?.cron?.onJobCreated?.on?.((job: ICronJob) => {
      setAppCronJobsSummary((prev) => (prev.some((j) => j.id === job.id) ? prev : [...prev, job]));
    });
    const unsubUpdated = ipcBridge?.cron?.onJobUpdated?.on?.((job: ICronJob) => {
      setAppCronJobsSummary((prev) => prev.map((j) => (j.id === job.id ? job : j)));
    });
    const unsubRemoved = ipcBridge?.cron?.onJobRemoved?.on?.(({ job_id }: { job_id: string }) => {
      setAppCronJobsSummary((prev) => prev.filter((j) => j.id !== job_id));
    });
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshSchedules);
      unsubCreated?.();
      unsubUpdated?.();
      unsubRemoved?.();
    };
  }, [refreshSchedules, taskDateKey]);

  // Deep-linking `/organization?tab=planner|life|...`, `?widget=<widgetId>`, or `?rail=org` switches to the Org grid
  const lastHandledSearchRef = useRef<string>('');
  const setActiveSection = cockpitStore.setActiveSection;
  useEffect(() => {
    const popoutWidget = focusedWidgetId ?? parsePopoutQuery(location.search, location.hash).widgetId;
    const searchKey = `${location.search}|${popoutWidget ?? ''}`;
    if (searchKey === lastHandledSearchRef.current) return;
    const params = new URLSearchParams(location.search);
    const tab = params.get('tab');
    const railParam = params.get('rail');
    if (railParam === 'org') {
      lastHandledSearchRef.current = searchKey;
      setActiveSection('org');
      return;
    }
    if (tab === 'summary' || tab === 'daily_summary') {
      lastHandledSearchRef.current = searchKey;
      setActiveSection('org');
      applyCommand({ op: 'set_focus_filter', focusFilter: 'summary' });
      return;
    }
    const targetWidget = popoutWidget ?? resolveLegacyTabToWidgetId(tab);
    if (!targetWidget) return;
    lastHandledSearchRef.current = searchKey;
    setActiveSection('org');
    if (layout.focusFilter === 'summary' || !matchesLifeFocusFilter(targetWidget, layout.focusFilter)) {
      applyCommand({ op: 'set_focus_filter', focusFilter: 'all' });
    }
    focusWidget(targetWidget, { ensureVisible: true });
    requestAnimationFrame(() => {
      const el = document.getElementById(`life-widget-${targetWidget}`);
      el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    });
  }, [
    location.search,
    location.hash,
    focusedWidgetId,
    layout.focusFilter,
    applyCommand,
    focusWidget,
    setActiveSection,
  ]);

  // Auto-switch to 'org' when a layout/focus/summary command mutates the Org layout (e.g. via Docked Chat agent)
  const lastLayoutRef = useRef(layout);
  useEffect(() => {
    if (layout === lastLayoutRef.current) return;
    lastLayoutRef.current = layout;
    setActiveSection('org');
  }, [layout, setActiveSection]);

  const lastReceiptIdRef = useRef<string | null>(recentReceipts[0]?.id ?? null);
  useEffect(() => {
    const latest = recentReceipts[0];
    if (!latest || latest.id === lastReceiptIdRef.current) return;
    lastReceiptIdRef.current = latest.id;
    setActiveSection('org');
  }, [recentReceipts, setActiveSection]);

  const reconciledPins = useMemo(
    () => reconcilePins(pins, hierarchy.departments, projects),
    [pins, hierarchy.departments, projects]
  );

  const visibleWidgets = useMemo(() => {
    return layout.widgets.filter((w) => w.visible && matchesLifeFocusFilter(w.id, layout.focusFilter));
  }, [layout.widgets, layout.focusFilter]);

  const visibleWidgetIdSet = useMemo(() => new Set(visibleWidgets.map((w) => w.id)), [visibleWidgets]);

  const summaryMetrics = useMemo<LifeSummaryMetrics>(() => {
    const healthData = (lifeHealth.dashboard.data ?? {}) as {
      dateKey?: string;
      readiness?: { score?: number };
      todaySteps?: { steps?: number; goalSteps?: number };
      recentDays?: Array<{ dateKey: string; steps: number }>;
    };
    const filteredHealthDays = filterRecordsByTimeframe(
      healthData.recentDays ?? [],
      layout.timeframe,
      healthData.dateKey ?? null
    );
    const windowStepsTotal =
      filteredHealthDays.length > 0
        ? filteredHealthDays.reduce((sum, d) => sum + (d.steps ?? 0), 0)
        : (healthData.todaySteps?.steps ?? overview.data?.stepsToday ?? 0);
    const habits = lifeHealth.mountainHabits.data ?? [];
    const briefingData = (briefing.data ?? {}) as {
      snapshot?: { overnightSpendUsd?: number; nightlyBudgetUsd?: number };
      waitingForYou?: unknown[];
    };
    const socialData = (social.data ?? {}) as {
      channels?: unknown[];
      totalViews?: number;
      totalSubscribers?: number;
      totalComments?: number;
    };

    const activeGoals = goals.filter((g) => g.status === 'active' || g.status === 'at_risk');
    const avgGoalPct =
      activeGoals.length > 0
        ? Math.round(
            activeGoals.reduce((acc, g) => {
              const prog = computeGoalProgress(g, g.milestones || [], allTasks);
              if (prog.hasMilestones && prog.milestonePercent != null) return acc + prog.milestonePercent;
              if (prog.totalTasks > 0) return acc + Math.round((prog.completedTasks / prog.totalTasks) * 100);
              return acc;
            }, 0) / activeGoals.length
          )
        : 0;

    return {
      loading: overview.loading && !overview.data && lifeHealth.dashboard.loading,
      timeframe: layout.timeframe,
      readinessScore: healthData.readiness?.score ?? null,
      stepsInRange: windowStepsTotal,
      stepsToday: healthData.todaySteps?.steps ?? overview.data?.stepsToday ?? null,
      stepGoal: healthData.todaySteps?.goalSteps,
      habitsDone: habits.filter((h) => h.completedToday).length,
      habitsTotal: habits.length,
      activeGoalsCount: activeGoals.length,
      avgGoalPct,
      socialChannelsCount: socialData.channels?.length ?? overview.data?.socialChannelsCount ?? 0,
      socialViews: socialData.totalViews ?? null,
      socialSubscribers: socialData.totalSubscribers,
      socialComments: socialData.totalComments,
      departmentsCount: hierarchy.departments.length,
      projectsCount: projects.length,
      waitingApprovalsCount: briefingData.waitingForYou?.length ?? 0,
      overnightSpendUsd: briefingData.snapshot?.overnightSpendUsd ?? null,
      nightlyCapUsd: briefingData.snapshot?.nightlyBudgetUsd ?? null,
      inboxPendingCount: null,
      scheduledActiveCount:
        appCronJobsSummary.filter((j) => j.enabled).length +
        cronJobs.filter((c) => c.enabled && !appCronJobsSummary.some((a) => a.id === c.backendJobId || a.id === c.id))
          .length,
      scheduledErrorCount: appCronJobsSummary.filter(
        (j) => j.state?.last_status === 'error' || j.state?.last_status === 'missed'
      ).length,
    };
  }, [
    layout.timeframe,
    overview.loading,
    overview.data,
    lifeHealth.dashboard.loading,
    lifeHealth.dashboard.data,
    lifeHealth.mountainHabits.data,
    briefing.data,
    social.data,
    goals,
    allTasks,
    hierarchy.departments.length,
    projects.length,
    appCronJobsSummary,
    cronJobs,
  ]);

  const verdictHeadline = useMemo(() => {
    const raw = (briefing.data ?? {}) as { snapshot?: { verdictHeadline?: string } };
    return (
      raw.snapshot?.verdictHeadline ??
      t('ecosystem.lifeCard.defaultVerdict', {
        defaultValue: 'All your health, planners, goals, channels, departments & projects in one screen.',
      })
    );
  }, [briefing.data, t]);

  const handleScrollToWidget = useCallback(
    (widgetId: LifeWidgetId) => {
      setActiveSection('org');
      if (focusFilter === 'summary' || !matchesLifeFocusFilter(widgetId, focusFilter)) {
        applyCommand({ op: 'set_focus_filter', focusFilter: 'all' });
      }
      focusWidget(widgetId, { ensureVisible: true });
      requestAnimationFrame(() => {
        const el = document.getElementById(`life-widget-${widgetId}`);
        el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      });
    },
    [focusFilter, applyCommand, focusWidget, setActiveSection]
  );

  const handleRefreshSummary = useCallback(async () => {
    await Promise.all([
      planner.refresh(),
      refreshSchedules(),
      overview.refresh(),
      briefing.refresh(),
      lifeHealth.dashboard.refresh(),
      lifeHealth.mountainHabits.refresh(),
      social.refresh(),
      ops.refresh(),
      refreshGoals(),
      refreshAllTasks(),
    ]);
  }, [
    planner,
    refreshSchedules,
    overview,
    briefing,
    lifeHealth.dashboard,
    lifeHealth.mountainHabits,
    social,
    ops,
    refreshGoals,
    refreshAllTasks,
  ]);

  const handleTogglePinProject = useCallback(
    (project: OrgProject) => {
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
    },
    [isPinned, pinItem, unpinItem]
  );

  const handleTogglePinPanel = useCallback(
    (project: OrgProject, panelKey: string, title: string) => {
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
    },
    [isPinned, pinItem, unpinItem]
  );

  const handleOpenConversation = useCallback(
    (conversationId: string) => {
      if (isInsidePopout) {
        const matched = conversations.find((c) => c.id === conversationId);
        if (matched?.departmentId) {
          setSelectedTarget(`dept:${matched.departmentId}`, conversationId);
        } else if (matched?.targetAgentId) {
          setSelectedTarget(`member:${matched.targetAgentId}`, conversationId);
        }
        openDockedChat();
        return;
      }
      setSelectedConversationId(conversationId);
      setOrgViewMode('chat');
    },
    [isInsidePopout, conversations, setSelectedTarget, openDockedChat, setSelectedConversationId, setOrgViewMode]
  );

  const handleOpenChatForTask = useCallback(
    (task: OrgTask) => {
      if (task.ownerMemberId) {
        openDockedChat({ targetKey: `member:${task.ownerMemberId}` });
      } else if (task.departmentId) {
        openDockedChat({ targetKey: `dept:${task.departmentId}` });
      } else {
        openDockedChat();
      }
    },
    [openDockedChat]
  );

  const widgetContext = useMemo<LifeWidgetRenderContext>(
    () => ({
      departments: hierarchy.departments,
      projects,
      conversations,
      nodeStatuses,
      pins: reconciledPins,
      events,
      onOpenDrilldown: openDrilldown,
      onReorderPin: reorderPins,
      onUnpin: unpinItem,
      onAskJarvis: (prompt) => {
        const route = `/jarvis?prompt=${encodeURIComponent(prompt)}`;
        if (isInsidePopout) {
          void openOrgCardPopout({ cardKey: 'jarvis', route, title: 'Jarvis' });
          return;
        }
        void navigate(route);
      },
      onOpenSocialBrowser: () => {
        if (isInsidePopout) {
          void openOrgCardPopout({ cardKey: 'social_browser', route: '/social-browser', title: 'Social Browser' });
          return;
        }
        void navigate('/social-browser');
      },
      onOpenConversation: handleOpenConversation,
      onOpenAutomation: () => {
        if (isInsidePopout) {
          void openOrgCardPopout({ cardKey: 'automation', route: '/automation', title: 'Automation' });
          return;
        }
        void navigate('/automation');
      },
    }),
    [
      hierarchy.departments,
      projects,
      conversations,
      nodeStatuses,
      reconciledPins,
      events,
      openDrilldown,
      reorderPins,
      unpinItem,
      handleOpenConversation,
      isInsidePopout,
      navigate,
    ]
  );

  const cardContextExtras = useMemo<Omit<ActiveOrgCardContext, 'cardId' | 'cardTitle' | 'routePath'>>(
    () => ({
      drilldown: drilldown
        ? {
            kind: drilldown.kind,
            id: drilldown.id,
            title: drilldown.title ?? drilldown.id,
          }
        : null,
      lifeLayout: {
        visibleWidgets: layout.widgets
          .filter((w) => w.visible)
          .map((w, idx) => ({
            id: w.id,
            title: getLifeWidgetDefaultTitle(w.id),
            order: idx,
            span: w.span,
            density: w.density,
          })),
        hiddenWidgets: layout.widgets
          .filter((w) => !w.visible)
          .map((w) => ({ id: w.id, title: getLifeWidgetDefaultTitle(w.id) })),
        focusFilter,
        timeframe: layout.timeframe,
        summaryStripVisible: layout.summaryStripVisible,
      },
      sidebarCards: sidebarCards.cards.map((c, idx) => ({
        id: c.id,
        label: c.id,
        order: idx,
        visible: c.visible,
      })),
    }),
    [drilldown, layout, sidebarCards, focusFilter]
  );

  const automation = useMemo(
    () =>
      dailyAutomation(
        {
          appCronJobs: appCronJobsSummary,
          orgCronJobs: cronJobs,
          orgTasks: allTasks,
          queueJobs: ops.jobs ?? [],
          departments: hierarchy.departments,
          projects,
          conversations: conversations ?? [],
        },
        taskDateKey
      ),
    [appCronJobsSummary, cronJobs, allTasks, ops.jobs, hierarchy.departments, projects, conversations, taskDateKey]
  );
  const sources: DailySourceProps = {
    companions,
    planner:
      planner.data
        ?.filter((row) => row.status !== 'completed' && row.status !== 'cancelled' && typeof row.title === 'string')
        .map((row) => String(row.title)) ?? null,
    channels: Array.isArray(social.data?.channels) ? social.data.channels : null,
    automation,
    schedulerAvailable,
    onOpen: handleScrollToWidget,
  };
  const records = useMemo(() => dailyRecords(cockpitStore.cockpit), [cockpitStore.cockpit]);
  const todayBentoProps = {
    sources,
    cockpit: records,
    pillars: calculateLifePillars(records),
    canUndo: cockpitStore.canUndo,
    canUndoWater: records.water.entries.length > 0,
    previewSmartCapture: cockpitStore.previewSmartCapture,
    onApplySmartCapture: cockpitStore.applySmartCapture,
    onUndoLast: cockpitStore.undoLast,
    onUndoWater: cockpitStore.undoWater,
    onAddWater: cockpitStore.addWater,
    onToggleTask: cockpitStore.toggleTask,
    onAddTask: cockpitStore.addTask,
    onDeleteTask: cockpitStore.deleteTask,
    onToggleSupplement: cockpitStore.toggleSupplement,
    onAddSupplement: (name: string) => cockpitStore.addSupplement({ name, timing: 'anytime', doseLabel: '' }),
    onAddBookPages: cockpitStore.addBookPages,
    onAddBookQuote: cockpitStore.addBookQuote,
    onNavigateSection: cockpitStore.setActiveSection,
  };

  return (
    <OrgCardShell
      cardId='life'
      cardTitle={t('ecosystem.lifeCard.title', { defaultValue: 'Life' })}
      routePath='/organization'
      contextExtras={cardContextExtras}
    >
      <div ref={containerRef} className={styles.shell} data-testid='org-life-view'>
        {messageContextHolder}
        <div className={cockpitStyles.cockpitSurface}>
          <div className={cockpitStyles.skyBackdrop} aria-hidden='true'>
            <div className={cockpitStyles.skyStars} />
          </div>

          <CockpitRail
            activeSection={showingSummary ? 'today' : activeRail}
            onSelectSection={(section) => {
              if (section === 'today') {
                if (layout.focusFilter !== 'summary') applyCommand({ op: 'set_focus_filter', focusFilter: 'summary' });
                setActiveSection('org');
                return;
              }
              if (section === 'org' && layout.focusFilter === 'summary') {
                applyCommand({ op: 'set_focus_filter', focusFilter: 'all' });
              }
              setActiveSection(section);
            }}
          />

          {activeRail === 'org' || activeRail === 'today' ? (
            <div className={cockpitStyles.orgWrapper}>
              {/* Sticky Life Header */}
              <header className={styles.stickyHeader} data-testid='org-life-header'>
                <div className={styles.headerTopRow}>
                  <div className='flex items-center gap-10px min-w-0 flex-1'>
                    <div className='size-32px rounded-10px bg-fill-2 border border-b-light flex items-center justify-center text-primary shrink-0'>
                      <SunOne size={18} />
                    </div>
                    <div className='min-w-0'>
                      <div className='flex items-center gap-8px'>
                        <h1 className='m-0 text-16px font-bold text-t-primary leading-tight'>
                          {t('ecosystem.lifeCard.title', { defaultValue: 'Life' })}
                        </h1>
                        {ops.pauseAll && (
                          <Tag size='small' color='orangered' icon={<PauseOne size={11} />}>
                            {t('ecosystem.hub.pausedBadge', { defaultValue: 'Overnight Paused' })}
                          </Tag>
                        )}
                      </div>
                      <p className='m-0 text-xs text-t-secondary truncate' title={verdictHeadline}>
                        {verdictHeadline}
                      </p>
                    </div>
                  </div>

                  <div className='flex items-center gap-6px shrink-0 flex-wrap'>
                    {canUndo && (
                      <Tooltip content={t('org.dockedChat.undoAction', { defaultValue: 'Undo last layout change' })}>
                        <Button
                          size='small'
                          type='outline'
                          icon={<Undo size={13} />}
                          data-testid='life-undo-layout-btn'
                          onClick={() => {
                            if (undo()) {
                              messageApi.info?.(
                                t('org.dockedChat.undoSuccess', { defaultValue: 'Reverted layout change.' })
                              );
                            }
                          }}
                        >
                          {t('org.dockedChat.undoAction', { defaultValue: 'Undo' })}
                        </Button>
                      </Tooltip>
                    )}

                    <Button
                      size='small'
                      type='secondary'
                      icon={<SettingConfig size={13} />}
                      data-testid='life-customize-btn'
                      onClick={() => setCatalogOpen(true)}
                    >
                      {t('ecosystem.lifeCard.customizeBtn', { defaultValue: 'Customize' })}
                    </Button>

                    <Button
                      size='small'
                      type={dockedPrefs.collapsed ? 'primary' : 'outline'}
                      icon={<MessageOne size={13} />}
                      data-testid='life-toggle-docked-chat-btn'
                      onClick={toggleCollapsed}
                    >
                      {dockedPrefs.collapsed
                        ? t('ecosystem.lifeCard.openDockedChat', { defaultValue: 'Open Chat' })
                        : t('ecosystem.lifeCard.hideDockedChat', { defaultValue: 'Hide Chat' })}
                    </Button>
                  </div>
                </div>

                <div className={styles.headerControlsRow}>
                  <Radio.Group
                    type='button'
                    size='small'
                    value={focusFilter}
                    data-testid='life-focus-filter'
                    onChange={(val) => {
                      setActiveSection('org');
                      applyCommand({ op: 'set_focus_filter', focusFilter: val as LifeFocusFilter });
                    }}
                  >
                    {FOCUS_FILTERS.map((f) => (
                      <Radio key={f.id} value={f.id}>
                        {t(f.labelKey, { defaultValue: f.defaultLabel })}
                      </Radio>
                    ))}
                  </Radio.Group>

                  <Radio.Group
                    type='button'
                    size='mini'
                    value={layout.timeframe}
                    data-testid='life-timeframe-filter'
                    onChange={(val) => {
                      if (activeRail === 'today' && layout.focusFilter !== 'summary') {
                        applyCommand({ op: 'set_focus_filter', focusFilter: 'summary' });
                      }
                      const tf = val as LifeTimeframe;
                      applyCommand({ op: 'set_timeframe', timeframe: tf });
                      const mappedRange: OrgHomeDateRange = tf === '2027' ? 'all' : tf;
                      setDateRange(mappedRange);
                    }}
                  >
                    {TIMEFRAMES.map((tf) => (
                      <Radio key={tf} value={tf}>
                        {tf}
                      </Radio>
                    ))}
                  </Radio.Group>
                </div>
              </header>

              {/* Scrollable Single-Screen Body */}
              <div className={styles.scrollBody}>
                <div className={styles.contentStack}>
                  {onboarding.showResumeBanner && (
                    <OnboardingResumeBanner
                      percent={onboarding.progress.percent}
                      currentStepId={onboarding.currentStep.id}
                      onResume={() => void onboarding.openDrawer()}
                    />
                  )}

                  {layout.summaryStripVisible && !showingSummary && (
                    <LifeSummaryStrip
                      metrics={summaryMetrics}
                      focusFilter={layout.focusFilter}
                      visibleWidgetIds={visibleWidgetIdSet}
                      onSelectWidget={handleScrollToWidget}
                    />
                  )}

                  {showingSummary ? (
                    <LifeDailySummaryView
                      todayDashboard={<TodayBentoGrid {...todayBentoProps} />}
                      taskDateKey={cockpitStore.cockpit.dateKey}
                      timeframe={layout.timeframe}
                      verdictHeadline={verdictHeadline}
                      loading={summaryMetrics.loading}
                      healthData={lifeHealth.dashboard.data}
                      habits={companions?.habits ?? []}
                      socialData={social.data}
                      briefingData={briefing.data}
                      goals={goals}
                      allTasks={allTasks}
                      departments={hierarchy.departments}
                      projects={projects}
                      nodeStatuses={nodeStatuses}
                      appCronJobs={appCronJobsSummary}
                      orgCronJobs={cronJobs}
                      connectors={ops.connectors}
                      pauseAll={ops.pauseAll}
                      onSelectTab={(focus) => applyCommand({ op: 'set_focus_filter', focusFilter: focus })}
                      onJumpToWidget={handleScrollToWidget}
                      onOpenDrilldown={openDrilldown}
                      onOpenSocialBrowser={widgetContext.onOpenSocialBrowser}
                      onOpenAutomation={widgetContext.onOpenAutomation}
                      onRefreshAll={handleRefreshSummary}
                    />
                  ) : visibleWidgets.length === 0 ? (
                    <div className='p-24px rounded-12px bg-2 border border-b-light flex flex-col items-center gap-12px'>
                      <Empty
                        description={
                          layout.focusFilter !== 'all'
                            ? t('ecosystem.lifeCard.emptyFocusFilter', {
                                defaultValue: 'All widgets in this focus group are currently hidden.',
                              })
                            : t('ecosystem.lifeCard.allWidgetsHidden', {
                                defaultValue: 'All Life widgets are hidden. Restore defaults or pick widgets to show.',
                              })
                        }
                      />
                      <div className='flex items-center gap-8px'>
                        <Button
                          type='primary'
                          size='small'
                          icon={<Refresh size={13} />}
                          onClick={() => applyCommand({ op: 'reset' })}
                        >
                          {t('ecosystem.lifeCard.resetDefault', { defaultValue: 'Restore default layout' })}
                        </Button>
                        <Button size='small' type='outline' onClick={() => setCatalogOpen(true)}>
                          {t('ecosystem.lifeCard.customizeBtn', { defaultValue: 'Customize' })}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className={styles.widgetGrid} data-testid='life-widget-grid'>
                      {(() => {
                        const nonCollapsedCount = visibleWidgets.filter((w) => w.density !== 'collapsed').length;
                        return visibleWidgets.map((widget, visibleIdx) => {
                          const descriptor = LIFE_WIDGET_DESCRIPTORS[widget.id];
                          const fullIndex = layout.widgets.findIndex((w) => w.id === widget.id);
                          const title = t(descriptor.titleKey, { defaultValue: descriptor.defaultTitle });
                          // When filtered to a focus tab (e.g. Health) and only one active widget is expanded,
                          // auto-fit it across the full 12-column canvas unless the user dragged a custom colSpan.
                          const isSoloFocusedActive =
                            layout.focusFilter !== 'all' &&
                            nonCollapsedCount === 1 &&
                            widget.density !== 'collapsed' &&
                            widget.colSpan == null;
                          const effectiveSpan = isSoloFocusedActive ? 'full' : widget.span;
                          const effectiveColSpan = isSoloFocusedActive ? 12 : widget.colSpan;

                          return (
                            <LifeWidgetFrame
                              key={widget.id}
                              id={widget.id}
                              title={title}
                              icon={descriptor.icon}
                              span={effectiveSpan}
                              colSpan={effectiveColSpan}
                              heightPx={widget.heightPx}
                              density={widget.density}
                              isFirst={visibleIdx === 0}
                              isLast={visibleIdx === visibleWidgets.length - 1}
                              highlighted={highlightedWidgetId === widget.id}
                              dragging={draggedWidgetId === widget.id}
                              onMoveUp={() => {
                                const prevVisible = visibleWidgets[visibleIdx - 1];
                                if (prevVisible) {
                                  applyCommand({
                                    op: 'move_before',
                                    widgetId: widget.id,
                                    targetWidgetId: prevVisible.id,
                                  });
                                } else if (fullIndex > 0) {
                                  applyCommand({ op: 'move_to_index', widgetId: widget.id, index: fullIndex - 1 });
                                }
                              }}
                              onMoveDown={() => {
                                const nextVisible = visibleWidgets[visibleIdx + 1];
                                if (nextVisible) {
                                  applyCommand({
                                    op: 'move_after',
                                    widgetId: widget.id,
                                    targetWidgetId: nextVisible.id,
                                  });
                                } else if (fullIndex < layout.widgets.length - 1) {
                                  applyCommand({ op: 'move_to_index', widgetId: widget.id, index: fullIndex + 1 });
                                }
                              }}
                              onToggleSpan={() =>
                                applyCommand({
                                  op: 'set_span',
                                  widgetId: widget.id,
                                  span: effectiveSpan === 'full' ? 'half' : 'full',
                                })
                              }
                              onResize={(next) =>
                                applyCommand({
                                  op: 'resize_widget',
                                  widgetId: widget.id,
                                  colSpan: next.colSpan,
                                  heightPx: next.heightPx,
                                })
                              }
                              onChangeDensity={(density) =>
                                applyCommand({ op: 'set_density', widgetId: widget.id, density })
                              }
                              onHide={() => applyCommand({ op: 'set_visibility', widgetId: widget.id, visible: false })}
                              onAskInChat={() => openDockedChat({ widgetId: widget.id })}
                              onExpandDrilldown={() => openDrilldown({ kind: 'widget', id: widget.id, title })}
                              onPopOut={() => {
                                void openOrgCardPopout({
                                  cardKey: buildLifeWidgetCardKey(widget.id),
                                  route: `/organization?view=life&widget=${encodeURIComponent(widget.id)}`,
                                  title,
                                });
                              }}
                              onDragStart={(id) => setDraggedWidgetId(id)}
                              onDrop={(targetId) => {
                                if (draggedWidgetId && draggedWidgetId !== targetId) {
                                  applyCommand({
                                    op: 'move_before',
                                    widgetId: draggedWidgetId,
                                    targetWidgetId: targetId,
                                  });
                                }
                                setDraggedWidgetId(null);
                              }}
                              onDragEnd={() => setDraggedWidgetId(null)}
                            >
                              {descriptor.render(widgetContext)}
                            </LifeWidgetFrame>
                          );
                        });
                      })()}
                    </div>
                  )}
                </div>
              </div>

              {/* In-Place Drill-Down Drawer (scoped to Life canvas — keeps Docked Chat visible!) */}
              <LifeDrilldownDrawer
                drilldown={drilldown}
                containerRef={containerRef}
                departments={hierarchy.departments}
                projects={projects}
                conversations={conversations}
                nodeStatuses={nodeStatuses}
                dateRange={dateRange}
                connectionsByProject={connectionsByProject}
                widgetContext={widgetContext}
                onChangeDateRange={setDateRange}
                onUpdateConnection={setProjectConnection}
                onRecordEvents={recordSourceEvents}
                isPinned={isPinned}
                onTogglePinProject={handleTogglePinProject}
                onTogglePinPanel={handleTogglePinPanel}
                onOpenDepartment={(departmentId) => {
                  const dept = hierarchy.departments.find((d) => d.id === departmentId);
                  openDrilldown({ kind: 'department', id: departmentId, title: dept?.name ?? departmentId });
                }}
                onOpenProject={(departmentId, projectId, focusPanel) => {
                  const proj = projects.find((p) => p.id === projectId);
                  openDrilldown({
                    kind: 'project',
                    departmentId,
                    id: projectId,
                    focusPanel,
                    title: proj?.name ?? projectId,
                  });
                }}
                onOpenConversation={handleOpenConversation}
                onOpenChatForTask={handleOpenChatForTask}
                onClose={closeDrilldown}
              />

              {/* Widget Catalog & Presets Modal */}
              <LifeWidgetCatalogModal
                visible={catalogOpen}
                layout={layout}
                canUndo={canUndo}
                onClose={() => setCatalogOpen(false)}
                onApplyCommand={(cmd) => applyCommand(cmd, 'user')}
                onUndo={undo}
              />

              {/* Onboarding Drawer */}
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
          ) : (
            <main className={cockpitStyles.mainRegion}>
              <div className={cockpitStyles.cockpitScroll}>
                {activeRail === 'week' && (
                  <WeekOverviewView cockpit={cockpitStore.cockpit} pillars={cockpitStore.pillars} />
                )}
                {activeRail === 'body' && (
                  <BodySectionView
                    cockpit={cockpitStore.cockpit}
                    onToggleExercise={cockpitStore.toggleWorkoutExercise}
                    onToggleWorkoutDay={cockpitStore.toggleWorkoutDay}
                  />
                )}
                {activeRail === 'reading' && (
                  <ReadingSectionView
                    books={cockpitStore.cockpit.books}
                    dailyGoalPages={cockpitStore.cockpit.dailyReadingGoalPages}
                    onAddPages={cockpitStore.addBookPages}
                    onAddQuote={cockpitStore.addBookQuote}
                    onAddBook={cockpitStore.addBook}
                  />
                )}
                {activeRail === 'goals' && (
                  <GoalsSectionView
                    cockpit={cockpitStore.cockpit}
                    onToggleGoalStep={cockpitStore.toggleGoalStep}
                    onAddGoal={cockpitStore.addGoal}
                    onOpenOrgSection={() => cockpitStore.setActiveSection('org')}
                  />
                )}
                {activeRail === 'people' && (
                  <PeopleSectionView
                    people={cockpitStore.cockpit.people}
                    onLogContact={cockpitStore.logPersonContact}
                    onAddPerson={cockpitStore.addPerson}
                  />
                )}
              </div>
            </main>
          )}
        </div>
      </div>
    </OrgCardShell>
  );
};
