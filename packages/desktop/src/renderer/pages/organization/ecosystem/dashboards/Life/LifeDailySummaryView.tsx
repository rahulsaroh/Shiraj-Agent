/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Button, Progress, Skeleton, Tag, Tooltip } from '@arco-design/web-react';
import {
  ApplicationOne,
  Calendar,
  Down,
  Heart,
  LinkCloud,
  Mail,
  NetworkTree,
  PauseOne,
  Refresh,
  Right,
  Shield,
  SunOne,
  Target,
  Time,
  VideoTwo,
} from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ecosystem as ecosystemIpc, type ICronJob } from '@/common/adapter/ipcBridge';
import type {
  ConnectorStatusSummary,
  EcoContentItem,
  EcoSocialChannel,
  EcoSocialMetricSnapshot,
} from '@/common/ecosystem/types';
import type { DailyCompanions } from '@/common/ecosystem/types';
import type { LifeDrilldownTarget } from '@/common/lifeos/cardCommandProtocol';
import type { LifeFocusFilter, LifeTimeframe, LifeWidgetId } from '@/common/lifeos/lifeLayoutRules';
import { computeGoalProgress } from '@/common/org/orgTaskRules';
import type { OrgCronJob, OrgDepartmentNode, OrgNodeStatus, OrgProject } from '@/types/organization';
import type { OrgGoal, OrgTask } from '@/types/orgTasks';
import { filterRecordsByTimeframe } from '../../charts/timeframeUtils';
import type { DailyPersonalDigestRow } from './lifeWidgetRegistry';
import styles from './LifeEcosystem.module.css';

type HealthDaySummary = {
  dateKey: string;
  steps?: number;
  exerciseMinutes?: number;
  activeCalories?: number;
  sleepHours?: number | null;
  weightKg?: number | null;
  bodyFatPct?: number | null;
};

type HealthDashboardSummaryShape = {
  dateKey?: string;
  readiness?: { score?: number; status?: string; label?: string };
  todaySteps?: { steps?: number; goalSteps?: number; activeMinutes?: number; calories?: number };
  todayHealth?: {
    exerciseMinutes?: number;
    steps?: number;
    activeCalories?: number;
    sleepHours?: number | null;
    weightKg?: number | null;
    moodScore?: number | null;
    energyScore?: number | null;
  };
  recentWorkoutsCount7d?: number;
  recentDays?: HealthDaySummary[];
  gymMentor?: {
    summary?: {
      workouts7d?: number;
      avgRecoveryPct?: number;
      latestWeightKg?: number | null;
      latestBodyFatPct?: number | null;
    };
  } | null;
};

type SocialDailyDeltaShape = {
  baselineDateKey?: string | null;
  viewsDelta?: number | null;
  subscribersDelta?: number | null;
  commentsDelta?: number | null;
  unrepliedCommentsDelta?: number | null;
};

type SocialChannelSummaryItem = {
  channel: EcoSocialChannel;
  latestSnapshot: EcoSocialMetricSnapshot | null;
  previousSnapshot?: EcoSocialMetricSnapshot | null;
  dailyDelta?: SocialDailyDeltaShape | null;
  scheduledCount?: number;
  publishedCount?: number;
};

type SocialSummaryShape = {
  channels?: SocialChannelSummaryItem[];
  totalViews?: number;
  totalSubscribers?: number;
  totalVideosPosted?: number;
  totalComments?: number;
  totalUnrepliedComments?: number | null;
  dailyDelta?: SocialDailyDeltaShape | null;
  contentItems?: EcoContentItem[];
};

type BriefingSummaryShape = {
  snapshot?: {
    dateKey?: string;
    verdictHeadline?: string;
    autoActionsCount?: number;
    waitingApprovalsCount?: number;
    alertsCount?: number;
    overnightSpendUsd?: number;
    nightlyBudgetUsd?: number;
  };
  waitingForYou?: unknown[];
};

type AppReadinessItemShape = {
  product?: { id: string; name: string; status?: string; isFeaturedActive?: boolean };
  latestMetrics?: { downloadsTotal?: number; bugsOpenCount?: number; activeUsers?: number } | null;
  readiness?: { score?: number };
};

type FreelanceSummaryShape = {
  totalLeads?: number;
  stageCounts?: Record<string, number>;
  draftProposalsCount?: number;
  pendingFollowupsCount?: number;
  leads?: Array<{ unreadMessagesCount?: number; stage?: string }>;
};

type OptionalSummaryBridge = {
  getDailyPersonalDigest?: (
    dateKey?: string
  ) => Promise<{ success?: boolean; data?: DailyPersonalDigestRow | null } | DailyPersonalDigestRow | null>;
  getAppDevSummaries?: () => Promise<{ success?: boolean; data?: AppReadinessItemShape[] }>;
  getFreelancePipelineSummary?: () => Promise<{ success?: boolean; data?: FreelanceSummaryShape }>;
};

function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  return Math.round(value).toLocaleString();
}

function formatSignedDelta(value: number, compact = false): string {
  const absFormatted = compact ? formatCompactNumber(Math.abs(value)) : Math.abs(Math.round(value)).toLocaleString();
  if (value > 0) return `+${absFormatted}`;
  if (value < 0) return `-${absFormatted}`;
  return '0';
}

function renderDeltaPill(
  delta: number | null | undefined,
  options?: { invertPolarity?: boolean; suffix?: string; compact?: boolean; testId?: string }
): React.ReactNode {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) return null;
  const invert = Boolean(options?.invertPolarity);
  const toneClass =
    delta === 0
      ? styles.dailyDeltaFlat
      : (delta > 0 && !invert) || (delta < 0 && invert)
        ? styles.dailyDeltaGain
        : styles.dailyDeltaLoss;
  const label = formatSignedDelta(delta, Boolean(options?.compact));
  return (
    <span className={`${styles.dailyDeltaPill} ${toneClass}`} data-testid={options?.testId}>
      {label}
      {options?.suffix ? ` ${options.suffix}` : ''}
    </span>
  );
}

function normalizeDigestForSummary(raw: DailyPersonalDigestRow | null): {
  total: number;
  useful: number;
  noise: number;
  pendingReplies: number;
  socialNeedsReply: number | null;
  summaryText: string | null;
  byAccount: Array<{ provider: string; accountLabel: string; total: number; useful: number; needsReply: number }>;
} | null {
  if (!raw) return null;
  const parts = [raw.mailSummary, raw.messagingSummary, raw.socialDigest].filter(Boolean);
  const hasTopLevel = raw.totalNotifications != null || (raw.byAccount && raw.byAccount.length > 0);
  if (!hasTopLevel && parts.length === 0 && !raw.spokenBriefingSummary) return null;

  const domainCount = (
    p:
      | {
          total?: number;
          totalMessages?: number;
          totalNotifications?: number;
        }
      | undefined
  ) => (typeof p?.total === 'number' ? p.total : Number(p?.totalMessages ?? 0) + Number(p?.totalNotifications ?? 0));

  const domainUseful = (
    p:
      | {
          useful?: number;
          usefulCount?: number;
          urgentCount?: number;
          needsReplyCount?: number;
        }
      | undefined
  ) =>
    typeof p?.useful === 'number'
      ? p.useful
      : Number(p?.usefulCount ?? 0) + Number(p?.urgentCount ?? 0) + Number(p?.needsReplyCount ?? 0);

  const domainNoise = (p: { noise?: number; noiseCount?: number } | undefined) =>
    typeof p?.noise === 'number' ? p.noise : Number(p?.noiseCount ?? 0);

  const total =
    raw.totalNotifications != null ? raw.totalNotifications : parts.reduce((sum, p) => sum + domainCount(p), 0);
  const useful = raw.usefulCount != null ? raw.usefulCount : parts.reduce((sum, p) => sum + domainUseful(p), 0);
  const noise = raw.noiseCount != null ? raw.noiseCount : parts.reduce((sum, p) => sum + domainNoise(p), 0);
  const pendingReplies =
    raw.approvalsSummary?.pendingApprovalCount ??
    raw.approvalsSummary?.pendingCount ??
    raw.pendingRepliesCount ??
    parts.reduce((sum, p) => sum + Number(p?.needsReplyCount ?? 0), 0);

  const socialNeedsReply =
    raw.socialDigest && raw.socialDigest.needsReplyCount != null ? Number(raw.socialDigest.needsReplyCount) : null;

  const byAccount =
    raw.byAccount && raw.byAccount.length > 0
      ? raw.byAccount.map((a) => ({
          provider: a.provider,
          accountLabel: a.accountLabel,
          total: a.total,
          useful: a.useful,
          needsReply: 0,
        }))
      : parts
          .flatMap((p) => p?.byAccount ?? [])
          .map((acct) => ({
            provider: acct.provider,
            accountLabel: acct.accountLabel || acct.displayName || acct.accountHandle || acct.provider,
            total:
              typeof acct.total === 'number'
                ? acct.total
                : Number(acct.messagesTotal ?? 0) + Number(acct.notificationsTotal ?? 0),
            useful:
              typeof acct.useful === 'number'
                ? acct.useful
                : Number(acct.usefulCount ?? 0) + Number(acct.urgentCount ?? 0) + Number(acct.needsReplyCount ?? 0),
            needsReply: Number(acct.needsReplyCount ?? 0),
          }));

  return {
    total,
    useful,
    noise,
    pendingReplies,
    socialNeedsReply,
    summaryText: raw.summary ?? raw.spokenBriefingSummary ?? null,
    byAccount,
  };
}

export type LifeDailySummaryViewProps = {
  todayDashboard: React.ReactNode;
  taskDateKey: string;
  timeframe: LifeTimeframe;
  verdictHeadline: string;
  loading: boolean;
  healthData: Record<string, unknown> | null;
  habits: DailyCompanions['habits'];
  socialData: Record<string, unknown> | null;
  briefingData: Record<string, unknown> | null;
  goals: OrgGoal[];
  allTasks: OrgTask[];
  departments: OrgDepartmentNode[];
  projects: OrgProject[];
  nodeStatuses: Record<string, OrgNodeStatus>;
  appCronJobs: ICronJob[];
  orgCronJobs: OrgCronJob[];
  connectors: ConnectorStatusSummary[];
  pauseAll: boolean;
  onSelectTab: (focus: LifeFocusFilter) => void;
  onJumpToWidget: (widgetId: LifeWidgetId) => void;
  onOpenDrilldown: (target: LifeDrilldownTarget) => void;
  onOpenSocialBrowser: () => void;
  onOpenAutomation: () => void;
  onRefreshAll?: () => Promise<void> | void;
};

export const LifeDailySummaryView: React.FC<LifeDailySummaryViewProps> = ({
  todayDashboard,
  taskDateKey,
  timeframe,
  verdictHeadline,
  loading,
  healthData,
  habits,
  socialData,
  briefingData,
  goals,
  allTasks,
  departments = [],
  projects = [],
  nodeStatuses = {},
  appCronJobs,
  orgCronJobs,
  connectors,
  pauseAll,
  onSelectTab,
  onJumpToWidget,
  onOpenDrilldown,
  onOpenSocialBrowser,
  onOpenAutomation,
  onRefreshAll,
}) => {
  const { t } = useTranslation();
  const [refreshing, setRefreshing] = useState(false);
  const [digestLoading, setDigestLoading] = useState(true);
  const [digestRaw, setDigestRaw] = useState<DailyPersonalDigestRow | null>(null);
  const [appSummaries, setAppSummaries] = useState<AppReadinessItemShape[]>([]);
  const [freelanceSummary, setFreelanceSummary] = useState<FreelanceSummaryShape | null>(null);

  useEffect(() => {
    let active = true;
    const bridge = ecosystemIpc as unknown as OptionalSummaryBridge;

    const loadExtras = async () => {
      try {
        const [digestRes, appsRes, freelanceRes] = await Promise.all([
          typeof bridge?.getDailyPersonalDigest === 'function'
            ? bridge.getDailyPersonalDigest().catch((): null => null)
            : Promise.resolve(null),
          typeof bridge?.getAppDevSummaries === 'function'
            ? bridge.getAppDevSummaries().catch((): null => null)
            : Promise.resolve(null),
          typeof bridge?.getFreelancePipelineSummary === 'function'
            ? bridge.getFreelancePipelineSummary().catch((): null => null)
            : Promise.resolve(null),
        ]);
        if (!active) return;
        if (digestRes) {
          const row =
            typeof digestRes === 'object' && 'data' in digestRes
              ? (digestRes.data ?? null)
              : (digestRes as DailyPersonalDigestRow | null);
          setDigestRaw(row);
        }
        if (appsRes && appsRes.success && Array.isArray(appsRes.data)) {
          setAppSummaries(appsRes.data);
        }
        if (freelanceRes && freelanceRes.success && freelanceRes.data) {
          setFreelanceSummary(freelanceRes.data);
        }
      } finally {
        if (active) setDigestLoading(false);
      }
    };

    void loadExtras();
    return () => {
      active = false;
    };
  }, []);

  const digest = useMemo(() => normalizeDigestForSummary(digestRaw), [digestRaw]);

  // ── 1. Health & Habits Summary ───────────────────────────────────────────
  const healthSummary = useMemo(() => {
    const h = (healthData ?? {}) as HealthDashboardSummaryShape;
    const recentDays = filterRecordsByTimeframe(h.recentDays ?? [], timeframe, h.dateKey ?? null);
    const todaySteps = h.todaySteps?.steps ?? h.todayHealth?.steps ?? 0;
    const goalSteps = h.todaySteps?.goalSteps ?? 10000;
    const windowSteps =
      recentDays.length > 0 ? recentDays.reduce((sum, d) => sum + Number(d.steps ?? 0), 0) : todaySteps;
    const latestWithSleep = [...(h.recentDays ?? [])].toReversed().find((d) => d.sleepHours != null);
    const sleepHours = h.todayHealth?.sleepHours ?? latestWithSleep?.sleepHours ?? null;
    const activeCalories = h.todaySteps?.calories ?? h.todayHealth?.activeCalories ?? 0;
    const exerciseMinutes = h.todaySteps?.activeMinutes ?? h.todayHealth?.exerciseMinutes ?? 0;
    const workouts7d = h.gymMentor?.summary?.workouts7d ?? h.recentWorkoutsCount7d ?? 0;
    const avgRecoveryPct = h.gymMentor?.summary?.avgRecoveryPct ?? null;
    const latestWeightKg =
      h.gymMentor?.summary?.latestWeightKg ??
      h.todayHealth?.weightKg ??
      [...(h.recentDays ?? [])].toReversed().find((d) => d.weightKg != null)?.weightKg ??
      null;

    const habitsDone = habits.filter((item) => item.completedToday).length;
    const habitsTotal = habits.length;
    const remainingHabits = habits.filter((item) => item.completedToday === false).map((item) => item.name);

    return {
      dateKey: h.dateKey ?? new Date().toISOString().slice(0, 10),
      readinessScore: h.readiness?.score ?? null,
      readinessLabel: h.readiness?.label ?? h.readiness?.status ?? null,
      todaySteps,
      goalSteps,
      stepsPct: goalSteps > 0 ? Math.min(100, Math.round((todaySteps / goalSteps) * 100)) : 0,
      windowSteps,
      sleepHours,
      activeCalories,
      exerciseMinutes,
      workouts7d,
      avgRecoveryPct,
      latestWeightKg,
      habitsKnown: habits.length > 0 && habits.every((item) => item.completedToday !== null),
      habitsDone,
      habitsTotal,
      habitsPct: habitsTotal > 0 ? Math.round((habitsDone / habitsTotal) * 100) : 0,
      remainingHabits,
    };
  }, [healthData, habits, timeframe]);

  // ── 2. YouTube & Social Channels Summary ─────────────────────────────────
  const socialSummary = useMemo(() => {
    const s = (socialData ?? {}) as SocialSummaryShape;
    const channels = Array.isArray(s.channels) ? s.channels : [];
    const sortedChannels = [...channels].toSorted(
      (a, b) => (b.latestSnapshot?.views ?? 0) - (a.latestSnapshot?.views ?? 0)
    );
    const totalViews = s.totalViews ?? channels.reduce((sum, c) => sum + Number(c.latestSnapshot?.views ?? 0), 0);
    const totalSubscribers =
      s.totalSubscribers ?? channels.reduce((sum, c) => sum + Number(c.latestSnapshot?.subscribersTotal ?? 0), 0);
    const subscriberDelta = channels.reduce((sum, c) => sum + Number(c.latestSnapshot?.subscriberDelta ?? 0), 0);
    const totalVideosPosted =
      s.totalVideosPosted ??
      channels.reduce((sum, c) => sum + Math.max(c.latestSnapshot?.videosPosted ?? 0, c.publishedCount ?? 0), 0);
    const scheduledCount = channels.reduce((sum, c) => sum + Number(c.scheduledCount ?? 0), 0);
    const totalComments =
      s.totalComments ?? channels.reduce((sum, c) => sum + Number(c.latestSnapshot?.comments ?? 0), 0);

    // Combine explicit channel unrepliedComments with triage socialDigest needsReplyCount if available
    let channelUnreplied: number | null = s.totalUnrepliedComments ?? null;
    if (channelUnreplied === null) {
      let sum = 0;
      let tracked = false;
      for (const ch of channels) {
        if (ch.latestSnapshot?.unrepliedComments != null) {
          sum += ch.latestSnapshot.unrepliedComments;
          tracked = true;
        }
      }
      if (tracked) channelUnreplied = sum;
    }

    const totalUnrepliedComments =
      channelUnreplied !== null
        ? channelUnreplied
        : digest?.socialNeedsReply !== null && digest?.socialNeedsReply !== undefined
          ? digest.socialNeedsReply
          : null;

    const youtubeCount = channels.filter((c) => c.channel?.platform === 'youtube').length;
    const otherSocialCount = channels.length - youtubeCount;

    const viewsDailyDelta =
      s.dailyDelta?.viewsDelta !== undefined
        ? s.dailyDelta.viewsDelta
        : channels.some((c) => c.dailyDelta?.viewsDelta != null)
          ? channels.reduce((sum, c) => sum + Number(c.dailyDelta?.viewsDelta ?? 0), 0)
          : null;
    const subscribersDailyDelta =
      s.dailyDelta?.subscribersDelta !== undefined
        ? s.dailyDelta.subscribersDelta
        : channels.some((c) => c.dailyDelta?.subscribersDelta != null)
          ? channels.reduce((sum, c) => sum + Number(c.dailyDelta?.subscribersDelta ?? 0), 0)
          : channels.length > 0
            ? subscriberDelta
            : null;
    const commentsDailyDelta =
      s.dailyDelta?.commentsDelta !== undefined
        ? s.dailyDelta.commentsDelta
        : channels.some((c) => c.dailyDelta?.commentsDelta != null)
          ? channels.reduce((sum, c) => sum + Number(c.dailyDelta?.commentsDelta ?? 0), 0)
          : null;
    const unrepliedDailyDelta =
      s.dailyDelta?.unrepliedCommentsDelta !== undefined
        ? s.dailyDelta.unrepliedCommentsDelta
        : channels.some((c) => c.dailyDelta?.unrepliedCommentsDelta != null)
          ? channels.reduce((sum, c) => sum + Number(c.dailyDelta?.unrepliedCommentsDelta ?? 0), 0)
          : null;

    return {
      channels: sortedChannels,
      channelCount: channels.length,
      youtubeCount,
      otherSocialCount,
      totalViews,
      totalSubscribers,
      subscriberDelta,
      totalVideosPosted,
      scheduledCount,
      totalComments,
      totalUnrepliedComments,
      dailyDelta: {
        baselineDateKey: s.dailyDelta?.baselineDateKey ?? null,
        viewsDelta: viewsDailyDelta,
        subscribersDelta: subscribersDailyDelta,
        commentsDelta: commentsDailyDelta,
        unrepliedCommentsDelta: unrepliedDailyDelta,
      },
    };
  }, [socialData, digest]);

  // ── 3. Plans, Goals & Morning Briefing Summary ───────────────────────────
  const plansSummary = useMemo(() => {
    const b = (briefingData ?? {}) as BriefingSummaryShape;
    const activeGoals = goals.filter((g) => g.status === 'active' || g.status === 'at_risk');
    const goalRows = activeGoals.map((g) => {
      const prog = computeGoalProgress(g, g.milestones || [], allTasks);
      const pct =
        prog.hasMilestones && prog.milestonePercent != null
          ? prog.milestonePercent
          : prog.totalTasks > 0
            ? Math.round((prog.completedTasks / prog.totalTasks) * 100)
            : 0;
      return {
        id: g.id,
        name: g.name,
        status: g.status,
        pct,
      };
    });
    const avgGoalPct =
      goalRows.length > 0 ? Math.round(goalRows.reduce((acc, g) => acc + g.pct, 0) / goalRows.length) : 0;

    const openTasks = allTasks.filter((task) => task.status !== 'completed' && task.status !== 'cancelled').length;
    const doneTasks = allTasks.filter((task) => task.status === 'completed').length;

    return {
      activeGoalsCount: activeGoals.length,
      avgGoalPct,
      topGoals: goalRows.slice(0, 3),
      openTasks,
      doneTasks,
      autoActionsCount: b.snapshot?.autoActionsCount ?? 0,
      waitingApprovalsCount: b.waitingForYou?.length ?? b.snapshot?.waitingApprovalsCount ?? 0,
      alertsCount: b.snapshot?.alertsCount ?? 0,
      overnightSpendUsd: b.snapshot?.overnightSpendUsd ?? 0,
      nightlyBudgetUsd: b.snapshot?.nightlyBudgetUsd ?? 5,
    };
  }, [briefingData, goals, allTasks]);

  // ── 4. Org, Projects, Apps & Freelance Summary ───────────────────────────
  const orgSummary = useMemo(() => {
    const workingCount = Object.values(nodeStatuses ?? {}).filter((s) => s === 'working').length;
    const featuredApp = appSummaries.find((a) => a.product?.isFeaturedActive) ?? appSummaries[0] ?? null;
    const totalDownloads = appSummaries.reduce((sum, a) => sum + Number(a.latestMetrics?.downloadsTotal ?? 0), 0);
    const openBugs = appSummaries.reduce((sum, a) => sum + Number(a.latestMetrics?.bugsOpenCount ?? 0), 0);

    const unreadClientMsgs = (freelanceSummary?.leads ?? []).reduce(
      (sum, l) => sum + Number(l.unreadMessagesCount ?? 0),
      0
    );

    return {
      departmentsCount: departments.length,
      projectsCount: projects.length,
      workingCount,
      topProjects: projects.slice(0, 4),
      appsCount: appSummaries.length,
      featuredAppName: featuredApp?.product?.name ?? null,
      featuredAppReadiness: featuredApp?.readiness?.score ?? null,
      totalDownloads,
      openBugs,
      freelanceLeads: freelanceSummary?.totalLeads ?? 0,
      freelanceFollowups: freelanceSummary?.pendingFollowupsCount ?? 0,
      freelanceDrafts: freelanceSummary?.draftProposalsCount ?? 0,
      unreadClientMsgs,
    };
  }, [departments.length, projects, nodeStatuses, appSummaries, freelanceSummary]);

  // ── 5. Scheduled Tasks, Ops & Connectors Summary ─────────────────────────
  const opsSummary = useMemo(() => {
    const activeAppJobs = appCronJobs.filter((j) => j.enabled);
    const dedupOrgJobs = orgCronJobs.filter(
      (c) => c.enabled && !appCronJobs.some((a) => a.id === c.backendJobId || a.id === c.id)
    );
    const scheduledActiveCount = activeAppJobs.length + dedupOrgJobs.length;
    const scheduledErrorCount = appCronJobs.filter(
      (j) => j.state?.last_status === 'error' || j.state?.last_status === 'missed'
    ).length;

    const nextJob = [...activeAppJobs]
      .filter((j) => typeof j.state?.next_run_at_ms === 'number' && j.state.next_run_at_ms > 0)
      .toSorted((a, b) => (a.state?.next_run_at_ms ?? Infinity) - (b.state?.next_run_at_ms ?? Infinity))[0];

    const liveConnectors = connectors.filter((c) => c.status === 'live').length;
    const attentionConnectors = connectors.filter(
      (c) => c.status === 'cached_stale' || c.status === 'degraded' || c.status === 'auth_required'
    ).length;

    return {
      scheduledActiveCount,
      scheduledErrorCount,
      nextJobName: nextJob?.name ?? null,
      nextJobAtMs: nextJob?.state?.next_run_at_ms ?? null,
      connectorsTotal: connectors.length,
      liveConnectors,
      attentionConnectors,
    };
  }, [appCronJobs, orgCronJobs, connectors]);

  const handleRefresh = async () => {
    if (!onRefreshAll) return;
    setRefreshing(true);
    try {
      await onRefreshAll();
    } finally {
      setRefreshing(false);
    }
  };

  const [reportsOpen, setReportsOpen] = useState(true);
  const todayFormatted = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }).format(new Date(`${taskDateKey}T12:00:00`));
    } catch {
      return taskDateKey;
    }
  }, [taskDateKey]);

  return (
    <div className={styles.dailySummaryRoot} data-testid='life-daily-summary-view'>
      {todayDashboard}

      {/* Daily Pulse Banner */}
      <section className={styles.dailyPulseCard} data-testid='daily-summary-pulse'>
        <div className='flex flex-wrap items-center justify-between gap-10px'>
          <div className='flex items-center gap-10px min-w-0 flex-1'>
            <div className='size-32px rounded-10px bg-fill-2 border border-b-light flex items-center justify-center text-primary shrink-0'>
              <SunOne size={17} />
            </div>
            <div className='min-w-0'>
              <div className='flex flex-wrap items-center gap-6px'>
                <h2 className='m-0 text-15px font-bold text-t-primary leading-tight'>
                  {t('ecosystem.lifeCard.dailySummaryTitle', { defaultValue: 'Daily Summary' })}
                </h2>
                <Tag size='small' bordered={false}>
                  {todayFormatted}
                </Tag>
                <Tag size='small' bordered={false} color='arcoblue'>
                  {timeframe}
                </Tag>
                {pauseAll && (
                  <Tag size='small' color='orangered' icon={<PauseOne size={11} />}>
                    {t('ecosystem.hub.pausedBadge', { defaultValue: 'Overnight Paused' })}
                  </Tag>
                )}
              </div>
              <p className='m-0 mt-2px text-xs text-t-secondary truncate' title={verdictHeadline}>
                {verdictHeadline}
              </p>
            </div>
          </div>

          {onRefreshAll && (
            <Button
              size='mini'
              type='outline'
              icon={<Refresh size={12} />}
              loading={refreshing}
              onClick={() => void handleRefresh()}
            >
              {t('common.refresh', { defaultValue: 'Refresh' })}
            </Button>
          )}
        </div>

        {/* Quick 1-Line Glance Strip */}
        <div className={styles.dailyPulseStats}>
          <button
            type='button'
            className={styles.dailyPulseStatBtn}
            onClick={() => onSelectTab('health')}
            data-testid='daily-pulse-health'
          >
            <span className='text-[11px] text-t-tertiary'>
              {t('ecosystem.lifeCard.summaryReadiness', { defaultValue: 'Readiness' })}
            </span>
            <span className='text-15px font-bold text-t-primary tabular-nums'>
              {healthSummary.readinessScore != null ? `${healthSummary.readinessScore}/100` : '—'}
            </span>
          </button>

          <button
            type='button'
            className={styles.dailyPulseStatBtn}
            onClick={() => onSelectTab('health')}
            data-testid='daily-pulse-habits'
          >
            <span className='text-[11px] text-t-tertiary'>
              {t('ecosystem.lifeCard.kpiHabitsSub', { defaultValue: 'Habits today' })}
            </span>
            <span className='text-15px font-bold text-t-primary tabular-nums'>
              {healthSummary.habitsKnown ? `${healthSummary.habitsDone}/${healthSummary.habitsTotal}` : '—'}
            </span>
          </button>

          <button
            type='button'
            className={styles.dailyPulseStatBtn}
            onClick={() => onSelectTab('social')}
            data-testid='daily-pulse-views'
          >
            <span className='text-[11px] text-t-tertiary'>
              {t('ecosystem.lifeCard.summaryTotalViews', { defaultValue: 'Total Views' })}
            </span>
            <span className='inline-flex items-baseline gap-6px'>
              <span className='text-15px font-bold text-t-primary tabular-nums'>
                {formatCompactNumber(socialSummary.totalViews)}
              </span>
              {renderDeltaPill(socialSummary.dailyDelta.viewsDelta, { compact: true })}
            </span>
          </button>

          <button
            type='button'
            className={styles.dailyPulseStatBtn}
            onClick={() => onSelectTab('social')}
            data-testid='daily-pulse-unreplied'
          >
            <span className='text-[11px] text-t-tertiary'>
              {t('ecosystem.lifeCard.summaryUnreplied', { defaultValue: 'Unreplied Comments' })}
            </span>
            <span
              className={`text-15px font-bold tabular-nums ${
                (socialSummary.totalUnrepliedComments ?? 0) > 0 ? 'text-warning' : 'text-t-primary'
              }`}
            >
              {socialSummary.totalUnrepliedComments != null ? socialSummary.totalUnrepliedComments : '—'}
            </span>
          </button>

          <button
            type='button'
            className={styles.dailyPulseStatBtn}
            onClick={() => onSelectTab('plans')}
            data-testid='daily-pulse-approvals'
          >
            <span className='text-[11px] text-t-tertiary'>
              {t('ecosystem.lifeCard.summaryApprovals', { defaultValue: 'Waiting Approvals' })}
            </span>
            <span
              className={`text-15px font-bold tabular-nums ${
                plansSummary.waitingApprovalsCount > 0 ? 'text-warning' : 'text-t-primary'
              }`}
            >
              {plansSummary.waitingApprovalsCount}
            </span>
          </button>

          <button
            type='button'
            className={styles.dailyPulseStatBtn}
            onClick={() => onJumpToWidget('scheduled_tasks')}
            data-testid='daily-pulse-schedules'
          >
            <span className='text-[11px] text-t-tertiary'>
              {t('ecosystem.lifeCard.kpiScheduledTasks', { defaultValue: 'Scheduled Tasks' })}
            </span>
            <span
              className={`text-15px font-bold tabular-nums ${
                opsSummary.scheduledErrorCount > 0 ? 'text-danger' : 'text-t-primary'
              }`}
            >
              {opsSummary.scheduledActiveCount}
              {opsSummary.scheduledErrorCount > 0 ? ` (${opsSummary.scheduledErrorCount}!)` : ''}
            </span>
          </button>
        </div>
      </section>

      <Button
        type='secondary'
        aria-expanded={reportsOpen}
        aria-controls='life-daily-reports'
        data-testid='daily-reports-toggle'
        icon={reportsOpen ? <Down size={14} /> : <Right size={14} />}
        onClick={() => setReportsOpen((open) => !open)}
      >
        {t('ecosystem.lifeCard.dailyReports')}
      </Button>
      <div
        id='life-daily-reports'
        className={styles.dailySummaryGrid}
        style={reportsOpen ? undefined : { display: 'none' }}
      >
        {/* 1. Health & Habits Summary */}
        <article className={styles.dailySummaryCard} data-testid='daily-summary-health'>
          <div className={styles.dailySummaryCardHeader}>
            <div className='flex items-center gap-8px min-w-0'>
              <Heart size={15} className='text-primary shrink-0' />
              <h3 className='m-0 text-13px font-semibold text-t-primary truncate'>
                {t('ecosystem.lifeCard.summaryHealthTitle', { defaultValue: 'Health & Habits Summary' })}
              </h3>
              {healthSummary.readinessLabel && (
                <Tag size='small' bordered={false} color='green'>
                  {healthSummary.readinessLabel}
                </Tag>
              )}
            </div>
            <Button size='mini' type='text' onClick={() => onSelectTab('health')}>
              <span className='inline-flex items-center gap-2px text-11px'>
                {t('ecosystem.lifeCard.openTab', { defaultValue: 'Full tab' })}
                <Right size={11} />
              </span>
            </Button>
          </div>

          <div className={styles.dailySummaryCardBody}>
            {loading ? (
              <Skeleton text={{ rows: 3 }} animation />
            ) : (
              <>
                <div className={styles.dailyMetricRow}>
                  <div className={styles.dailyMetricTile}>
                    <span className={styles.dailyMetricLabel}>
                      {t('ecosystem.lifeCard.summaryReadiness', { defaultValue: 'Readiness' })}
                    </span>
                    <span className={styles.dailyMetricValue}>
                      {healthSummary.readinessScore != null ? `${healthSummary.readinessScore}/100` : '—'}
                    </span>
                  </div>
                  <div className={styles.dailyMetricTile}>
                    <span className={styles.dailyMetricLabel}>
                      {t('ecosystem.lifeCard.summaryStepsToday', { defaultValue: 'Steps Today' })}
                    </span>
                    <span className={styles.dailyMetricValue}>{healthSummary.todaySteps.toLocaleString()}</span>
                    <span className={styles.dailyMetricSub}>
                      {healthSummary.stepsPct}% of {healthSummary.goalSteps.toLocaleString()}
                    </span>
                  </div>
                  <div className={styles.dailyMetricTile}>
                    <span className={styles.dailyMetricLabel}>
                      {t('ecosystem.lifeCard.summarySleep', { defaultValue: 'Sleep' })}
                    </span>
                    <span className={styles.dailyMetricValue}>
                      {healthSummary.sleepHours != null ? `${healthSummary.sleepHours.toFixed(1)}h` : '—'}
                    </span>
                    <span className={styles.dailyMetricSub}>
                      {healthSummary.workouts7d}{' '}
                      {t('ecosystem.lifeCard.summaryWorkouts7d', { defaultValue: 'workouts / 7d' })}
                    </span>
                  </div>
                  <div className={styles.dailyMetricTile}>
                    <span className={styles.dailyMetricLabel}>
                      {healthSummary.latestWeightKg != null
                        ? t('ecosystem.lifeCard.summaryWeight', { defaultValue: 'Weight' })
                        : t('ecosystem.lifeCard.summaryActivity', { defaultValue: 'Active' })}
                    </span>
                    <span className={styles.dailyMetricValue}>
                      {healthSummary.latestWeightKg != null
                        ? `${healthSummary.latestWeightKg.toFixed(1)} kg`
                        : `${healthSummary.exerciseMinutes}m`}
                    </span>
                    <span className={styles.dailyMetricSub}>
                      {healthSummary.avgRecoveryPct != null
                        ? `${Math.round(healthSummary.avgRecoveryPct)}% recovery`
                        : `${Math.round(healthSummary.activeCalories)} kcal`}
                    </span>
                  </div>
                </div>

                {/* Habits Progress */}
                <div className='flex flex-col gap-6px'>
                  <div className='flex items-center justify-between text-xs'>
                    <span className='font-medium text-t-secondary'>
                      {t('ecosystem.lifeCard.summaryHabitsProgress', { defaultValue: "Today's Habits" })}
                    </span>
                    <span className='text-t-primary font-semibold tabular-nums'>
                      {healthSummary.habitsKnown
                        ? `${healthSummary.habitsDone} / ${healthSummary.habitsTotal} (${healthSummary.habitsPct}%)`
                        : '—'}
                    </span>
                  </div>
                  {healthSummary.habitsKnown ? (
                    <Progress percent={healthSummary.habitsPct} size='small' showText={false} />
                  ) : (
                    <span className='text-xs text-t-secondary'>{t('ecosystem.lifeCard.noDailySync')}</span>
                  )}
                  {healthSummary.remainingHabits.length > 0 ? (
                    <div className='flex flex-wrap items-center gap-4px'>
                      <span className='text-[11px] text-t-tertiary'>
                        {t('ecosystem.lifeCard.summaryRemaining', { defaultValue: 'Remaining:' })}
                      </span>
                      {healthSummary.remainingHabits.slice(0, 4).map((name) => (
                        <Tag key={name} size='small' bordered={false}>
                          {name}
                        </Tag>
                      ))}
                      {healthSummary.remainingHabits.length > 4 && (
                        <span className='text-[11px] text-t-tertiary'>+{healthSummary.remainingHabits.length - 4}</span>
                      )}
                    </div>
                  ) : healthSummary.habitsKnown ? (
                    <span className='text-[11px] text-success'>
                      {t('ecosystem.lifeCard.summaryAllHabitsDone', { defaultValue: 'All daily habits completed.' })}
                    </span>
                  ) : null}
                </div>
              </>
            )}
          </div>
        </article>

        {/* 2. YouTube & Social Channels Summary */}
        <article className={styles.dailySummaryCard} data-testid='daily-summary-social'>
          <div className={styles.dailySummaryCardHeader}>
            <div className='flex items-center gap-8px min-w-0'>
              <VideoTwo size={15} className='text-primary shrink-0' />
              <h3 className='m-0 text-13px font-semibold text-t-primary truncate'>
                {t('ecosystem.lifeCard.summarySocialTitle', { defaultValue: 'YouTube & Social Summary' })}
              </h3>
              <Tag size='small' bordered={false}>
                {t('ecosystem.lifeCard.kpiChannelsCount', {
                  defaultValue: '{{count}} channel(s)',
                  count: socialSummary.channelCount,
                })}
              </Tag>
            </div>
            <Button size='mini' type='text' onClick={() => onSelectTab('social')}>
              <span className='inline-flex items-center gap-2px text-11px'>
                {t('ecosystem.lifeCard.openTab', { defaultValue: 'Full tab' })}
                <Right size={11} />
              </span>
            </Button>
          </div>

          <div className={styles.dailySummaryCardBody}>
            <div className={styles.dailyMetricRow}>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.summaryTotalViews', { defaultValue: 'Total Views' })}
                </span>
                <div className={styles.dailyMetricValueRow}>
                  <span className={styles.dailyMetricValue}>{socialSummary.totalViews.toLocaleString()}</span>
                  {renderDeltaPill(socialSummary.dailyDelta.viewsDelta, {
                    testId: 'daily-social-views-delta',
                  })}
                </div>
                <span className={styles.dailyMetricSub}>
                  {socialSummary.dailyDelta.viewsDelta != null
                    ? t('ecosystem.lifeCard.summaryWindowVsDay', {
                        defaultValue: '{{tf}} · today vs prev',
                        tf: timeframe,
                      })
                    : `${timeframe} window`}
                </span>
              </div>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.summarySubscribers', { defaultValue: 'Subscribers' })}
                </span>
                <div className={styles.dailyMetricValueRow}>
                  <span className={styles.dailyMetricValue}>{socialSummary.totalSubscribers.toLocaleString()}</span>
                  {renderDeltaPill(socialSummary.dailyDelta.subscribersDelta, {
                    testId: 'daily-social-subs-delta',
                  })}
                </div>
                <span className={styles.dailyMetricSub}>
                  {t('ecosystem.lifeCard.summaryTodayChange', { defaultValue: 'today gain / loss' })}
                </span>
              </div>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.summaryComments', { defaultValue: 'Comments' })}
                </span>
                <div className={styles.dailyMetricValueRow}>
                  <span className={styles.dailyMetricValue}>{socialSummary.totalComments.toLocaleString()}</span>
                  {renderDeltaPill(socialSummary.dailyDelta.commentsDelta, {
                    testId: 'daily-social-comments-delta',
                  })}
                </div>
                <span className={styles.dailyMetricSub}>
                  {socialSummary.totalVideosPosted} posted · {socialSummary.scheduledCount} sched
                </span>
              </div>
              <div className={styles.dailyMetricTile}>
                <Tooltip
                  content={
                    socialSummary.totalUnrepliedComments != null
                      ? t('ecosystem.lifeCard.summaryUnrepliedTip', {
                          defaultValue: 'Unreplied comments across synced channels & social triage',
                        })
                      : t('ecosystem.lifeCard.summaryUnrepliedEmptyTip', {
                          defaultValue:
                            'Add unrepliedComments to life_metrics.json or connect Social Triage to track unreplied comments per channel.',
                        })
                  }
                >
                  <div className='flex flex-col'>
                    <span className={styles.dailyMetricLabel}>
                      {t('ecosystem.lifeCard.summaryUnreplied', { defaultValue: 'Unreplied' })}
                    </span>
                    <div className={styles.dailyMetricValueRow}>
                      <span
                        className={`${styles.dailyMetricValue} ${
                          (socialSummary.totalUnrepliedComments ?? 0) > 0
                            ? 'text-warning'
                            : socialSummary.totalUnrepliedComments === 0
                              ? 'text-success'
                              : ''
                        }`}
                      >
                        {socialSummary.totalUnrepliedComments != null
                          ? socialSummary.totalUnrepliedComments.toLocaleString()
                          : '—'}
                      </span>
                      {renderDeltaPill(socialSummary.dailyDelta.unrepliedCommentsDelta, {
                        invertPolarity: true,
                        testId: 'daily-social-unreplied-delta',
                      })}
                    </div>
                    <span className={styles.dailyMetricSub}>
                      {socialSummary.totalUnrepliedComments != null
                        ? t('ecosystem.lifeCard.summaryNeedsReply', { defaultValue: 'comments waiting' })
                        : t('ecosystem.lifeCard.summaryNotSyncedYet', { defaultValue: 'not tracked yet' })}
                    </span>
                  </div>
                </Tooltip>
              </div>
            </div>

            {socialSummary.channels.length > 0 ? (
              <div className={styles.dailyCompactList}>
                {socialSummary.channels.map((item) => {
                  const snap = item.latestSnapshot;
                  const chDelta = item.dailyDelta;
                  const platformLabel =
                    item.channel?.platform === 'youtube' ? 'YT' : (item.channel?.platform ?? 'SOC').toUpperCase();
                  const unreplied = snap?.unrepliedComments ?? null;
                  const subsDelta =
                    chDelta?.subscribersDelta !== undefined
                      ? chDelta.subscribersDelta
                      : (snap?.subscriberDelta ?? null);
                  return (
                    <div key={item.channel.id} className={styles.dailyCompactRow}>
                      <div className='flex items-center gap-6px min-w-0 flex-1'>
                        <Tag
                          size='small'
                          bordered={false}
                          color={item.channel?.platform === 'youtube' ? 'red' : 'purple'}
                        >
                          {platformLabel}
                        </Tag>
                        <span className='text-xs font-medium text-t-primary truncate'>{item.channel.displayName}</span>
                      </div>
                      <div className='flex items-center gap-10px shrink-0 text-[11px] text-t-secondary tabular-nums'>
                        <span className='inline-flex items-center gap-4px'>
                          <span>{snap?.views != null ? formatCompactNumber(snap.views) : '—'} views</span>
                          {renderDeltaPill(chDelta?.viewsDelta, { compact: true })}
                        </span>
                        <span className='inline-flex items-center gap-4px'>
                          <span>
                            {snap?.subscribersTotal != null ? formatCompactNumber(snap.subscribersTotal) : '—'} subs
                          </span>
                          {renderDeltaPill(subsDelta, { compact: true })}
                        </span>
                        {unreplied != null ? (
                          <span className='inline-flex items-center gap-4px'>
                            <Tag size='small' bordered={false} color={unreplied > 0 ? 'orangered' : 'green'}>
                              {unreplied} unreplied
                            </Tag>
                            {renderDeltaPill(chDelta?.unrepliedCommentsDelta, { invertPolarity: true })}
                          </span>
                        ) : (
                          <span className='inline-flex items-center gap-4px'>
                            <span>{snap?.comments ?? '—'} cmt</span>
                            {renderDeltaPill(chDelta?.commentsDelta)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className='text-xs text-t-tertiary'>
                {t('ecosystem.lifeCard.summaryNoChannels', {
                  defaultValue: 'No YouTube or social channels synced yet. Sync channels in YouTube & Social.',
                })}
              </div>
            )}
          </div>
        </article>

        {/* 3. Plans, Goals & Morning Briefing Summary */}
        <article className={styles.dailySummaryCard} data-testid='daily-summary-plans'>
          <div className={styles.dailySummaryCardHeader}>
            <div className='flex items-center gap-8px min-w-0'>
              <Target size={15} className='text-primary shrink-0' />
              <h3 className='m-0 text-13px font-semibold text-t-primary truncate'>
                {t('ecosystem.lifeCard.summaryPlansTitle', { defaultValue: 'Plans, Goals & Briefing' })}
              </h3>
            </div>
            <Button size='mini' type='text' onClick={() => onSelectTab('plans')}>
              <span className='inline-flex items-center gap-2px text-11px'>
                {t('ecosystem.lifeCard.openTab', { defaultValue: 'Full tab' })}
                <Right size={11} />
              </span>
            </Button>
          </div>

          <div className={styles.dailySummaryCardBody}>
            <div className={styles.dailyMetricRow}>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.kpiGoals', { defaultValue: 'Goals' })}
                </span>
                <span className={styles.dailyMetricValue}>{plansSummary.activeGoalsCount}</span>
                <span className={styles.dailyMetricSub}>{plansSummary.avgGoalPct}% avg</span>
              </div>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.summaryTasks', { defaultValue: 'Tasks' })}
                </span>
                <span className={styles.dailyMetricValue}>{plansSummary.openTasks}</span>
                <span className={styles.dailyMetricSub}>{plansSummary.doneTasks} completed</span>
              </div>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.summaryApprovals', { defaultValue: 'Approvals' })}
                </span>
                <span
                  className={`${styles.dailyMetricValue} ${plansSummary.waitingApprovalsCount > 0 ? 'text-warning' : ''}`}
                >
                  {plansSummary.waitingApprovalsCount}
                </span>
                <span className={styles.dailyMetricSub}>{plansSummary.autoActionsCount} auto done</span>
              </div>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.summaryOvernightSpend', { defaultValue: 'AI Spend' })}
                </span>
                <span className={styles.dailyMetricValue}>${plansSummary.overnightSpendUsd.toFixed(2)}</span>
                <span className={styles.dailyMetricSub}>/ ${plansSummary.nightlyBudgetUsd.toFixed(2)} cap</span>
              </div>
            </div>

            {plansSummary.topGoals.length > 0 ? (
              <div className={styles.dailyCompactList}>
                {plansSummary.topGoals.map((goal) => (
                  <div
                    key={goal.id}
                    className={styles.dailyCompactRow}
                    role='button'
                    tabIndex={0}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onOpenDrilldown({ kind: 'goal', id: goal.id, title: goal.name })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenDrilldown({ kind: 'goal', id: goal.id, title: goal.name });
                      }
                    }}
                  >
                    <div className='flex items-center gap-6px min-w-0 flex-1'>
                      <Calendar size={12} className='text-t-tertiary shrink-0' />
                      <span className='text-xs font-medium text-t-primary truncate'>{goal.name}</span>
                      {goal.status === 'at_risk' && (
                        <Tag size='small' color='orangered' bordered={false}>
                          At Risk
                        </Tag>
                      )}
                    </div>
                    <div className='flex items-center gap-8px shrink-0 w-96px'>
                      <Progress percent={goal.pct} size='small' showText={false} />
                      <span className='text-[11px] font-semibold text-t-secondary tabular-nums w-30px text-right'>
                        {goal.pct}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className='text-xs text-t-tertiary'>
                {t('ecosystem.lifeCard.kpiNoGoals', { defaultValue: 'Add your 2027 goals' })}
              </div>
            )}
          </div>
        </article>

        {/* 4. Daily Inbox & Notifications Summary */}
        <article className={styles.dailySummaryCard} data-testid='daily-summary-inbox'>
          <div className={styles.dailySummaryCardHeader}>
            <div className='flex items-center gap-8px min-w-0'>
              <Mail size={15} className='text-primary shrink-0' />
              <h3 className='m-0 text-13px font-semibold text-t-primary truncate'>
                {t('ecosystem.lifeCard.summaryInboxTitle', { defaultValue: 'Inbox, Messages & Triage' })}
              </h3>
            </div>
            <div className='flex items-center gap-4px'>
              <Button size='mini' type='text' onClick={onOpenSocialBrowser}>
                <span className='text-11px'>
                  {t('ecosystem.lifeCard.openSocialBrowser', { defaultValue: 'Social Browser' })}
                </span>
              </Button>
              <Button size='mini' type='text' onClick={() => onJumpToWidget('daily_inbox_digest')}>
                <span className='inline-flex items-center gap-2px text-11px'>
                  {t('ecosystem.lifeCard.openWidget', { defaultValue: 'Details' })}
                  <Right size={11} />
                </span>
              </Button>
            </div>
          </div>

          <div className={styles.dailySummaryCardBody}>
            {digestLoading ? (
              <Skeleton text={{ rows: 2 }} animation />
            ) : digest ? (
              <>
                <div className={styles.dailyMetricRow}>
                  <div className={styles.dailyMetricTile}>
                    <span className={styles.dailyMetricLabel}>
                      {t('ecosystem.lifeCard.digestTotal', { defaultValue: 'Total' })}
                    </span>
                    <span className={styles.dailyMetricValue}>{digest.total}</span>
                  </div>
                  <div className={styles.dailyMetricTile}>
                    <span className={styles.dailyMetricLabel}>
                      {t('ecosystem.lifeCard.digestUseful', { defaultValue: 'Useful' })}
                    </span>
                    <span className={`${styles.dailyMetricValue} text-success`}>{digest.useful}</span>
                  </div>
                  <div className={styles.dailyMetricTile}>
                    <span className={styles.dailyMetricLabel}>
                      {t('ecosystem.lifeCard.digestNoise', { defaultValue: 'Noise' })}
                    </span>
                    <span className={styles.dailyMetricValue}>{digest.noise}</span>
                  </div>
                  <div className={styles.dailyMetricTile}>
                    <span className={styles.dailyMetricLabel}>
                      {t('ecosystem.lifeCard.summaryPendingReplies', { defaultValue: 'Pending Replies' })}
                    </span>
                    <span className={`${styles.dailyMetricValue} ${digest.pendingReplies > 0 ? 'text-warning' : ''}`}>
                      {digest.pendingReplies}
                    </span>
                  </div>
                </div>
                {digest.summaryText && <p className='m-0 text-xs text-t-secondary'>{digest.summaryText}</p>}
                {digest.byAccount.length > 0 && (
                  <div className='flex flex-wrap gap-6px'>
                    {digest.byAccount.slice(0, 6).map((acct) => (
                      <Tag key={`${acct.provider}:${acct.accountLabel}`} size='small' bordered={false}>
                        {acct.provider}: {acct.useful}/{acct.total}
                      </Tag>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className='flex flex-col gap-8px'>
                <div className='flex flex-wrap gap-6px'>
                  <Tag size='small' bordered={false}>
                    {t('ecosystem.lifeCard.channelMail', { defaultValue: 'Mail' })}
                  </Tag>
                  <Tag size='small' bordered={false}>
                    {t('ecosystem.lifeCard.channelWhatsapp', { defaultValue: 'WhatsApp Web' })}
                  </Tag>
                  <Tag size='small' bordered={false}>
                    {t('ecosystem.lifeCard.channelInstagram', { defaultValue: 'Instagram' })}
                  </Tag>
                  <Tag size='small' bordered={false}>
                    {t('ecosystem.lifeCard.channelFacebook', { defaultValue: 'Facebook' })}
                  </Tag>
                </div>
                <p className='m-0 text-xs text-t-tertiary'>
                  {t('ecosystem.lifeCard.summaryInboxEmpty', {
                    defaultValue:
                      'Connect Mail, WhatsApp, Instagram or Facebook to see useful vs. noise triage and pending replies here.',
                  })}
                </p>
              </div>
            )}
          </div>
        </article>

        {/* 5. Departments, Projects, Apps & Freelance Summary */}
        <article className={styles.dailySummaryCard} data-testid='daily-summary-org'>
          <div className={styles.dailySummaryCardHeader}>
            <div className='flex items-center gap-8px min-w-0'>
              <NetworkTree size={15} className='text-primary shrink-0' />
              <h3 className='m-0 text-13px font-semibold text-t-primary truncate'>
                {t('ecosystem.lifeCard.summaryOrgTitle', { defaultValue: 'Org, Apps & Freelance' })}
              </h3>
              {orgSummary.workingCount > 0 && (
                <Tag size='small' color='arcoblue' bordered={false}>
                  {orgSummary.workingCount} active
                </Tag>
              )}
            </div>
            <Button size='mini' type='text' onClick={() => onSelectTab('org')}>
              <span className='inline-flex items-center gap-2px text-11px'>
                {t('ecosystem.lifeCard.openTab', { defaultValue: 'Full tab' })}
                <Right size={11} />
              </span>
            </Button>
          </div>

          <div className={styles.dailySummaryCardBody}>
            <div className={styles.dailyMetricRow}>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.kpiDeptsProjects', { defaultValue: 'Depts · Projects' })}
                </span>
                <span className={styles.dailyMetricValue}>
                  {orgSummary.departmentsCount} / {orgSummary.projectsCount}
                </span>
                <span className={styles.dailyMetricSub}>{orgSummary.workingCount} working</span>
              </div>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.summaryApps', { defaultValue: 'Apps & Web' })}
                </span>
                <span className={styles.dailyMetricValue}>
                  {orgSummary.featuredAppReadiness != null
                    ? `${orgSummary.featuredAppReadiness}%`
                    : orgSummary.appsCount}
                </span>
                <span className={styles.dailyMetricSub}>
                  {orgSummary.featuredAppName
                    ? `${orgSummary.featuredAppName} ready`
                    : `${orgSummary.appsCount} tracked`}
                </span>
              </div>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.summaryFreelanceLeads', { defaultValue: 'Freelance' })}
                </span>
                <span className={styles.dailyMetricValue}>{orgSummary.freelanceLeads}</span>
                <span className={styles.dailyMetricSub}>{orgSummary.freelanceFollowups} follow-ups</span>
              </div>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.summaryClientUnread', { defaultValue: 'Client Unread' })}
                </span>
                <span className={`${styles.dailyMetricValue} ${orgSummary.unreadClientMsgs > 0 ? 'text-warning' : ''}`}>
                  {orgSummary.unreadClientMsgs}
                </span>
                <span className={styles.dailyMetricSub}>{orgSummary.freelanceDrafts} drafts</span>
              </div>
            </div>

            {orgSummary.topProjects.length > 0 && (
              <div className='flex flex-wrap items-center gap-6px'>
                <ApplicationOne size={12} className='text-t-tertiary shrink-0' />
                {orgSummary.topProjects.map((proj) => (
                  <Tag
                    key={proj.id}
                    size='small'
                    bordered={false}
                    style={{ cursor: 'pointer' }}
                    onClick={() =>
                      onOpenDrilldown({
                        kind: 'project',
                        departmentId: proj.departmentId,
                        id: proj.id,
                        title: proj.name,
                      })
                    }
                  >
                    {proj.name}
                  </Tag>
                ))}
              </div>
            )}
          </div>
        </article>

        {/* 6. Scheduled Tasks, Ops & Connectors Summary */}
        <article className={styles.dailySummaryCard} data-testid='daily-summary-ops'>
          <div className={styles.dailySummaryCardHeader}>
            <div className='flex items-center gap-8px min-w-0'>
              <Shield size={15} className='text-primary shrink-0' />
              <h3 className='m-0 text-13px font-semibold text-t-primary truncate'>
                {t('ecosystem.lifeCard.summaryOpsTitle', { defaultValue: 'Schedules, Ops & Connectors' })}
              </h3>
            </div>
            <div className='flex items-center gap-4px'>
              <Button size='mini' type='text' onClick={onOpenAutomation}>
                <span className='text-11px'>{t('team.organization.automation', { defaultValue: 'Automation' })}</span>
              </Button>
              <Button size='mini' type='text' onClick={() => onJumpToWidget('scheduled_tasks')}>
                <span className='inline-flex items-center gap-2px text-11px'>
                  {t('ecosystem.lifeCard.openWidget', { defaultValue: 'Details' })}
                  <Right size={11} />
                </span>
              </Button>
            </div>
          </div>

          <div className={styles.dailySummaryCardBody}>
            <div className={styles.dailyMetricRow}>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.kpiScheduledTasks', { defaultValue: 'Scheduled' })}
                </span>
                <span className={styles.dailyMetricValue}>{opsSummary.scheduledActiveCount}</span>
                <span className={styles.dailyMetricSub}>active jobs</span>
              </div>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.scheduledErrors', { defaultValue: 'Errors' })}
                </span>
                <span
                  className={`${styles.dailyMetricValue} ${opsSummary.scheduledErrorCount > 0 ? 'text-danger' : 'text-success'}`}
                >
                  {opsSummary.scheduledErrorCount}
                </span>
                <span className={styles.dailyMetricSub}>
                  {opsSummary.scheduledErrorCount > 0 ? 'needs attention' : 'all healthy'}
                </span>
              </div>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.summaryConnectors', { defaultValue: 'Connectors' })}
                </span>
                <span className={styles.dailyMetricValue}>
                  {opsSummary.liveConnectors}/{opsSummary.connectorsTotal}
                </span>
                <span className={styles.dailyMetricSub}>
                  {opsSummary.attentionConnectors > 0 ? `${opsSummary.attentionConnectors} stale/alert` : 'live synced'}
                </span>
              </div>
              <div className={styles.dailyMetricTile}>
                <span className={styles.dailyMetricLabel}>
                  {t('ecosystem.lifeCard.summaryQueueStatus', { defaultValue: 'Overnight' })}
                </span>
                <span className={`${styles.dailyMetricValue} ${pauseAll ? 'text-warning' : 'text-success'}`}>
                  {pauseAll ? 'Paused' : 'Active'}
                </span>
                <span className={styles.dailyMetricSub}>queue status</span>
              </div>
            </div>

            <div className='flex flex-wrap items-center justify-between gap-8px text-xs text-t-secondary'>
              <div className='flex items-center gap-6px min-w-0'>
                <Time size={12} className='text-t-tertiary shrink-0' />
                <span className='truncate'>
                  {opsSummary.nextJobName
                    ? `${t('ecosystem.lifeCard.summaryNextJob', { defaultValue: 'Next:' })} ${opsSummary.nextJobName}`
                    : t('ecosystem.lifeCard.summaryNoUpcomingJob', {
                        defaultValue: 'No upcoming scheduled job queued.',
                      })}
                </span>
              </div>
              <Button
                size='mini'
                type='outline'
                icon={<LinkCloud size={11} />}
                onClick={() =>
                  onOpenDrilldown({
                    kind: 'widget',
                    id: 'connectors_sync',
                    title: 'Connected Apps & Devices',
                  })
                }
              >
                {t('ecosystem.lifeCard.widgetConnectors', { defaultValue: 'Connectors' })}
              </Button>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
};
