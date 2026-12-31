/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Skeleton, Tag } from '@arco-design/web-react';
import {
  Calendar,
  Heart,
  MessageOne,
  People,
  CheckOne,
  Mail,
  NetworkTree,
  Shield,
  Target,
  Time,
  VideoTwo,
} from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  matchesLifeFocusFilter,
  type LifeFocusFilter,
  type LifeTimeframe,
  type LifeWidgetId,
} from '@/common/lifeos/lifeLayoutRules';
import styles from './LifeEcosystem.module.css';

export type LifeSummaryMetrics = {
  loading: boolean;
  timeframe?: LifeTimeframe;
  readinessScore: number | null;
  stepsToday: number | null;
  stepsInRange: number;
  stepGoal?: number;
  habitsDone: number;
  habitsTotal: number;
  activeGoalsCount: number;
  avgGoalPct: number;
  socialChannelsCount: number;
  socialViews: number | null;
  socialSubscribers?: number;
  socialComments?: number;
  departmentsCount: number;
  projectsCount: number;
  waitingApprovalsCount: number;
  overnightSpendUsd: number | null;
  nightlyCapUsd: number | null;
  inboxPendingCount: number | null;
  scheduledActiveCount?: number;
  scheduledErrorCount?: number;
};

type LifeSummaryStripProps = {
  metrics: LifeSummaryMetrics;
  focusFilter?: LifeFocusFilter;
  visibleWidgetIds?: ReadonlySet<LifeWidgetId>;
  onSelectWidget: (widgetId: LifeWidgetId) => void;
};

export const LifeSummaryStrip: React.FC<LifeSummaryStripProps> = ({
  metrics,
  focusFilter = 'all',
  visibleWidgetIds,
  onSelectWidget,
}) => {
  const { t } = useTranslation();

  const tfTag = metrics.timeframe ? ` (${metrics.timeframe})` : '';

  const items: Array<{
    widgetId: LifeWidgetId;
    label: string;
    value: string;
    subtext?: string;
    detail?: string;
    progress?: number | null;
    icon: React.ReactNode;
    badge?: { text: string; color?: string };
  }> = [
    {
      widgetId: 'health_readiness',
      label: t('ecosystem.lifeCard.kpiHealth', { defaultValue: 'Health & Readiness' }),
      value: metrics.readinessScore != null ? `${metrics.readinessScore}/100` : '—',
      subtext: `${metrics.stepsInRange.toLocaleString()} ${t('ecosystem.life.stepsUnit', { defaultValue: 'steps' })}${tfTag}`,
      progress: metrics.readinessScore,
      icon: <Heart size={14} />,
    },
    {
      widgetId: 'planner_today',
      label: t('ecosystem.lifeCard.kpiPlanner', { defaultValue: 'Planners & Habits' }),
      value: `${metrics.habitsDone}/${metrics.habitsTotal}`,
      subtext: t('ecosystem.lifeCard.kpiHabitsSub', { defaultValue: 'Habits today' }),
      progress: metrics.habitsTotal ? (100 * metrics.habitsDone) / metrics.habitsTotal : null,
      icon: <Calendar size={14} />,
    },
    {
      widgetId: 'goals_milestones',
      label: t('ecosystem.lifeCard.kpiGoals', { defaultValue: 'Goals' }),
      value: `${metrics.activeGoalsCount}`,
      subtext:
        metrics.activeGoalsCount > 0
          ? t('ecosystem.lifeCard.kpiGoalsAvg', { defaultValue: '{{pct}}% avg progress', pct: metrics.avgGoalPct })
          : t('ecosystem.lifeCard.kpiNoGoals', { defaultValue: 'Add your 2027 goals' }),
      progress: metrics.activeGoalsCount ? metrics.avgGoalPct : null,
      icon: <Target size={14} />,
    },
    {
      widgetId: 'youtube_social',
      label:
        focusFilter === 'social'
          ? t('ecosystem.lifeCard.summaryTotalViews', { defaultValue: 'Total Views' })
          : t('ecosystem.lifeCard.kpiSocial', { defaultValue: 'YouTube & Social' }),
      value: metrics.socialViews?.toLocaleString() ?? '—',
      subtext: t('ecosystem.lifeCard.kpiChannelsCount', {
        defaultValue: '{{count}} channel(s)',
        count: metrics.socialChannelsCount,
      }),
      icon: <VideoTwo size={14} />,
    },
    {
      widgetId: 'departments_projects',
      label: t('ecosystem.lifeCard.kpiOrg', { defaultValue: 'Org & Projects' }),
      value: `${metrics.departmentsCount} / ${metrics.projectsCount}`,
      subtext: t('ecosystem.lifeCard.kpiDeptsProjects', { defaultValue: 'Depts · Projects' }),
      icon: <NetworkTree size={14} />,
      badge:
        metrics.waitingApprovalsCount > 0
          ? {
              text: `${metrics.waitingApprovalsCount} ${t('ecosystem.briefing.forYou', { defaultValue: 'for you' })}`,
              color: 'orangered',
            }
          : undefined,
    },
    {
      widgetId: 'scheduled_tasks',
      label: t('ecosystem.lifeCard.kpiScheduledTasks', { defaultValue: 'Scheduled Tasks' }),
      value: `${metrics.scheduledActiveCount ?? 0}`,
      subtext:
        (metrics.scheduledErrorCount ?? 0) > 0
          ? t('ecosystem.lifeCard.kpiScheduledErrors', {
              defaultValue: '{{count}} need attention',
              count: metrics.scheduledErrorCount ?? 0,
            })
          : t('ecosystem.lifeCard.kpiScheduledActiveSub', { defaultValue: 'Active across app' }),
      icon: <Time size={14} />,
      badge:
        (metrics.scheduledErrorCount ?? 0) > 0
          ? {
              text: `${metrics.scheduledErrorCount} ${t('ecosystem.lifeCard.scheduledErrors', { defaultValue: 'Errors' })}`,
              color: 'red',
            }
          : undefined,
    },
    {
      widgetId: 'org_ops_health',
      label: t('ecosystem.lifeCard.kpiOps', { defaultValue: 'Ops & Budget' }),
      value: metrics.overnightSpendUsd == null ? '—' : `$${metrics.overnightSpendUsd.toFixed(2)}`,
      progress:
        metrics.overnightSpendUsd != null && metrics.nightlyCapUsd != null && metrics.nightlyCapUsd > 0
          ? (100 * metrics.overnightSpendUsd) / metrics.nightlyCapUsd
          : null,
      subtext:
        metrics.nightlyCapUsd == null
          ? undefined
          : `/ $${metrics.nightlyCapUsd.toFixed(2)} ${t('ecosystem.briefing.capLabel', { defaultValue: 'cap' })}`,
      icon: metrics.inboxPendingCount != null ? <Mail size={14} /> : <Shield size={14} />,
    },
  ];

  if (focusFilter === 'health') {
    items.push(
      {
        widgetId: 'health_readiness',
        detail: 'steps',
        label: t('ecosystem.lifeCard.summaryStepsToday', { defaultValue: 'Steps Today' }),
        value: metrics.stepsToday?.toLocaleString() ?? '—',
        subtext: metrics.stepGoal
          ? '/ ' + metrics.stepGoal.toLocaleString() + ' ' + t('ecosystem.life.stepsUnit', { defaultValue: 'steps' })
          : undefined,
        progress: metrics.stepGoal && metrics.stepsToday != null ? (100 * metrics.stepsToday) / metrics.stepGoal : null,
        icon: <Target size={14} />,
      },
      {
        widgetId: 'health_readiness',
        detail: 'habits',
        label: t('ecosystem.lifeCard.summaryHabitsProgress', { defaultValue: "Today's Habits" }),
        value: metrics.habitsDone + '/' + metrics.habitsTotal,
        progress: metrics.habitsTotal ? (100 * metrics.habitsDone) / metrics.habitsTotal : null,
        icon: <Calendar size={14} />,
      }
    );
  } else if (focusFilter === 'social') {
    items.push(
      {
        widgetId: 'youtube_social',
        detail: 'subscribers',
        label: t('ecosystem.lifeCard.summarySubscribers', { defaultValue: 'Subscribers' }),
        value: metrics.socialSubscribers?.toLocaleString() ?? '—',
        icon: <People size={14} />,
      },
      {
        widgetId: 'youtube_social',
        detail: 'comments',
        label: t('ecosystem.lifeCard.summaryComments', { defaultValue: 'Comments' }),
        value: metrics.socialComments?.toLocaleString() ?? '—',
        icon: <MessageOne size={14} />,
      }
    );
  } else if (focusFilter === 'plans') {
    items.push({
      widgetId: 'briefing_approvals',
      label: t('ecosystem.lifeCard.summaryApprovals', { defaultValue: 'Waiting Approvals' }),
      value: metrics.waitingApprovalsCount.toLocaleString(),
      icon: <CheckOne size={14} />,
    });
  }
  const visibleItems = items.filter((item) => {
    if (!matchesLifeFocusFilter(item.widgetId, focusFilter)) return false;
    if (visibleWidgetIds && !visibleWidgetIds.has(item.widgetId)) return false;
    return true;
  });

  if (visibleItems.length === 0) {
    return null;
  }

  return (
    <div className={styles.summaryStrip} data-testid='life-summary-strip'>
      {visibleItems.map((item) => (
        <div
          key={item.detail ?? item.widgetId}
          role='button'
          tabIndex={0}
          data-testid={`life-summary-pill-${item.detail ?? item.widgetId}`}
          className={styles.summaryPill}
          onClick={() => onSelectWidget(item.widgetId)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelectWidget(item.widgetId);
            }
          }}
        >
          <div className={styles.metricCopy}>
            <span className={styles.metricLabel}>{item.label}</span>
            {metrics.loading ? (
              <Skeleton text={{ rows: 1, width: '60%' }} animation />
            ) : (
              <>
                <strong className={styles.metricValue}>{item.value}</strong>
                {item.subtext && <span className={styles.metricSubtext}>{item.subtext}</span>}
                {item.badge && (
                  <Tag size='small' bordered={false} color={item.badge.color}>
                    {item.badge.text}
                  </Tag>
                )}
              </>
            )}
          </div>
          <span className={styles.metricIcon} aria-hidden='true'>
            {!metrics.loading && item.progress != null && (
              <svg viewBox='0 0 48 48' fill='none' strokeWidth='3.5'>
                <circle cx='24' cy='24' r='20' stroke='var(--cockpit-track)' />
                <circle
                  cx='24'
                  cy='24'
                  r='20'
                  pathLength='100'
                  stroke='var(--cockpit-ember)'
                  strokeLinecap={item.progress > 0 ? 'round' : 'butt'}
                  strokeDasharray={Math.min(100, Math.max(0, item.progress)) + ' 100'}
                />
              </svg>
            )}
            {item.icon}
          </span>
        </div>
      ))}
    </div>
  );
};
