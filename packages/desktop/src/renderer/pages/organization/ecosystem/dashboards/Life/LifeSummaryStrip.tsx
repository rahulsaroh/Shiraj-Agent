/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Skeleton, Tag } from '@arco-design/web-react';
import { Calendar, Heart, Mail, NetworkTree, Shield, Target, Time, VideoTwo } from '@icon-park/react';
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
  stepsToday: number;
  habitsDone: number;
  habitsTotal: number;
  activeGoalsCount: number;
  avgGoalPct: number;
  socialChannelsCount: number;
  socialViews: number;
  departmentsCount: number;
  projectsCount: number;
  waitingApprovalsCount: number;
  overnightSpendUsd: number;
  nightlyCapUsd: number;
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
    subtext: string;
    icon: React.ReactNode;
    badge?: { text: string; color?: string };
  }> = [
    {
      widgetId: 'health_readiness',
      label: t('ecosystem.lifeCard.kpiHealth', { defaultValue: 'Health & Readiness' }),
      value: metrics.readinessScore != null ? `${metrics.readinessScore}/100` : '—',
      subtext: `${metrics.stepsToday.toLocaleString()} ${t('ecosystem.life.stepsUnit', { defaultValue: 'steps' })}${tfTag}`,
      icon: <Heart size={14} className='text-primary' />,
    },
    {
      widgetId: 'planner_today',
      label: t('ecosystem.lifeCard.kpiPlanner', { defaultValue: 'Planners & Habits' }),
      value: `${metrics.habitsDone}/${metrics.habitsTotal}`,
      subtext: t('ecosystem.lifeCard.kpiHabitsSub', { defaultValue: 'Habits today' }),
      icon: <Calendar size={14} className='text-primary' />,
    },
    {
      widgetId: 'goals_milestones',
      label: t('ecosystem.lifeCard.kpiGoals', { defaultValue: 'Goals' }),
      value: `${metrics.activeGoalsCount}`,
      subtext:
        metrics.activeGoalsCount > 0
          ? t('ecosystem.lifeCard.kpiGoalsAvg', { defaultValue: '{{pct}}% avg progress', pct: metrics.avgGoalPct })
          : t('ecosystem.lifeCard.kpiNoGoals', { defaultValue: 'Add your 2027 goals' }),
      icon: <Target size={14} className='text-primary' />,
    },
    {
      widgetId: 'youtube_social',
      label: t('ecosystem.lifeCard.kpiSocial', { defaultValue: 'YouTube & Social' }),
      value: metrics.socialViews.toLocaleString(),
      subtext: t('ecosystem.lifeCard.kpiChannelsCount', {
        defaultValue: '{{count}} channel(s)',
        count: metrics.socialChannelsCount,
      }),
      icon: <VideoTwo size={14} className='text-primary' />,
    },
    {
      widgetId: 'departments_projects',
      label: t('ecosystem.lifeCard.kpiOrg', { defaultValue: 'Org & Projects' }),
      value: `${metrics.departmentsCount} / ${metrics.projectsCount}`,
      subtext: t('ecosystem.lifeCard.kpiDeptsProjects', { defaultValue: 'Depts · Projects' }),
      icon: <NetworkTree size={14} className='text-primary' />,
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
      icon: <Time size={14} className='text-primary' />,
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
      value: `$${metrics.overnightSpendUsd.toFixed(2)}`,
      subtext: `/ $${metrics.nightlyCapUsd.toFixed(2)} ${t('ecosystem.briefing.capLabel', { defaultValue: 'cap' })}`,
      icon:
        metrics.inboxPendingCount != null ? (
          <Mail size={14} className='text-primary' />
        ) : (
          <Shield size={14} className='text-primary' />
        ),
    },
  ];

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
          key={item.widgetId}
          role='button'
          tabIndex={0}
          data-testid={`life-summary-pill-${item.widgetId}`}
          className={styles.summaryPill}
          onClick={() => onSelectWidget(item.widgetId)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelectWidget(item.widgetId);
            }
          }}
        >
          <div className='flex items-center justify-between gap-4px'>
            <span className='inline-flex items-center gap-4px text-[11px] font-medium text-t-secondary truncate'>
              {item.icon}
              <span className='truncate'>{item.label}</span>
            </span>
            {item.badge && (
              <Tag size='small' bordered={false} color={item.badge.color} className='!text-[10px] shrink-0'>
                {item.badge.text}
              </Tag>
            )}
          </div>
          {metrics.loading ? (
            <Skeleton text={{ rows: 1, width: '60%' }} animation />
          ) : (
            <div className='text-16px font-bold text-t-primary tabular-nums truncate'>{item.value}</div>
          )}
          <div className='text-[11px] text-t-tertiary truncate'>{item.subtext}</div>
        </div>
      ))}
    </div>
  );
};
