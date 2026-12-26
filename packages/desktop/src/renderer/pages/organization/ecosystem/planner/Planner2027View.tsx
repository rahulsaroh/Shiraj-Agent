/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Button, Card, Message, Radio, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import {
  buildYearCountdownSparkline,
  type EcoHorizon,
  type PlannerTaskInput,
  type RollingWeeksHeatmap,
} from '@/common/ecosystem';
import { ECOSYSTEM_PALETTE_VARS } from '../charts/echartsSetup';
import {
  useEcosystemOverview,
  useEntityNameMaps,
  useLifeHealthDashboard,
  useMorningBriefing,
  useOrgTasksByHorizon,
} from '../store';
import { MountainHabitsPanel, type AbstinenceViewItem } from './MountainHabitsPanel';
import { SundayResetDrawer } from './SundayResetDrawer';
import { TodayHorizonBoard } from './TodayHorizonBoard';
import { WeekMonthHorizonView } from './WeekMonthHorizonView';
import { Year2027HorizonView, type WeeklyMentorLetterView } from './Year2027HorizonView';

export type PlannerDepartmentFilter = 'all' | 'social' | 'apps' | 'freelance' | 'life';

export type Planner2027ViewProps = {
  referenceDateKey?: string;
  initialHorizon?: EcoHorizon;
  tasks?: PlannerTaskInput[];
  onAskJarvis?: (prompt: string) => void;
};

const DEPT_FILTERS: Array<{ id: PlannerDepartmentFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'social', label: 'YouTube / IG' },
  { id: 'apps', label: 'Apps / Web' },
  { id: 'freelance', label: 'Freelance' },
  { id: 'life', label: 'Life' },
];

export const Planner2027View: React.FC<Planner2027ViewProps> = ({
  referenceDateKey = new Date().toISOString().slice(0, 10),
  initialHorizon = 'today',
  tasks: externalTasks,
  onAskJarvis,
}) => {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = Message.useMessage();
  const [horizon, setHorizon] = useState<EcoHorizon>(initialHorizon);
  const [deptFilter, setDeptFilter] = useState<PlannerDepartmentFilter>('all');
  const [sundayResetOpen, setSundayResetOpen] = useState(false);
  const [mentorLetter, setMentorLetter] = useState<WeeklyMentorLetterView | null>(null);

  const overview = useEcosystemOverview(referenceDateKey);
  const briefing = useMorningBriefing({ dateKey: referenceDateKey, kind: 'morning' });
  const life = useLifeHealthDashboard(referenceDateKey);
  const entityNames = useEntityNameMaps();
  const horizonTasksQuery = useOrgTasksByHorizon(horizon);

  useEffect(() => {
    let active = true;
    void life.loadWeeklyMentorLetter().then((res) => {
      if (active && res.success) {
        setMentorLetter(res.data as unknown as WeeklyMentorLetterView);
      }
    });
    return () => {
      active = false;
    };
  }, [life.loadWeeklyMentorLetter]);

  const rawBriefing = (briefing.data ?? {}) as {
    snapshot?: { morningEnergyPct?: number | null };
    todaySplit?: {
      humanTop3?: PlannerTaskInput[];
      humanLater?: PlannerTaskInput[];
      humanQuickWins?: PlannerTaskInput[];
      aiAutonomous?: PlannerTaskInput[];
    };
  };

  const allTasks = useMemo<PlannerTaskInput[]>(() => {
    if (externalTasks) return externalTasks;
    const queriedTasks: PlannerTaskInput[] = (horizonTasksQuery.data ?? []).map((row) => ({
      id: String(row.id ?? ''),
      title: String(row.title ?? 'Task'),
      status: String(row.status ?? 'todo'),
      priority:
        typeof row.priority === 'string' && ['low', 'medium', 'high', 'urgent'].includes(row.priority)
          ? (row.priority as PlannerTaskInput['priority'])
          : typeof row.priority === 'number'
            ? row.priority
            : 'medium',
      departmentId: row.departmentId ? String(row.departmentId) : null,
      executionOwner: (row.executionOwner as 'human' | 'ai' | 'shared' | undefined) ?? 'human',
      horizon: (row.horizon as EcoHorizon | undefined) ?? horizon,
      timeBlockStart: row.timeBlockStart ? String(row.timeBlockStart) : null,
      timeBlockEnd: row.timeBlockEnd ? String(row.timeBlockEnd) : null,
      estimatedMinutes: typeof row.estimatedMinutes === 'number' ? row.estimatedMinutes : null,
    }));

    if (horizon === 'week' || horizon === 'month') {
      return queriedTasks;
    }

    const split = rawBriefing.todaySplit;
    const fromBriefing: PlannerTaskInput[] = split
      ? [
          ...(split.humanTop3 ?? []),
          ...(split.humanQuickWins ?? []),
          ...(split.humanLater ?? []),
          ...(split.aiAutonomous ?? []),
        ]
      : [];
    const merged = new Map<string, PlannerTaskInput>();
    for (const task of queriedTasks) {
      if (task.id) merged.set(task.id, task);
    }
    for (const task of fromBriefing) {
      if (task.id) merged.set(task.id, task);
    }
    return Array.from(merged.values());
  }, [externalTasks, horizon, horizonTasksQuery.data, rawBriefing.todaySplit]);

  const filteredTasks = useMemo(() => {
    if (deptFilter === 'all') return allTasks;
    return allTasks.filter((task) => {
      const dept = (task.departmentId ?? '').toLowerCase();
      if (deptFilter === 'social') return dept.includes('youtube') || dept.includes('social') || dept.includes('ig');
      if (deptFilter === 'apps') return dept.includes('app') || dept.includes('web') || dept.includes('dev');
      if (deptFilter === 'freelance') return dept.includes('freelance') || dept.includes('upwork');
      return dept.includes('life') || dept.includes('health') || dept.includes('habit');
    });
  }, [allTasks, deptFilter]);

  const habits = life.mountainHabits.data ?? [];
  const habitsCompletedToday = habits.filter((h) => h.completedToday).length;

  const lifeDashboard = (life.dashboard.data ?? {}) as {
    heatmap38w?: RollingWeeksHeatmap;
    abstinence?: AbstinenceViewItem[];
  };

  const activityValuesByDate = useMemo<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const cell of lifeDashboard.heatmap38w?.cells ?? []) {
      if (cell.value > 0) out[cell.dateKey] = cell.value;
    }
    return out;
  }, [lifeDashboard.heatmap38w]);

  const countdown = useMemo(
    () => buildYearCountdownSparkline(referenceDateKey, 2027, activityValuesByDate),
    [referenceDateKey, activityValuesByDate]
  );

  return (
    <div className='flex flex-col gap-4 w-full min-w-0'>
      {messageContextHolder}
      {/* 4-Horizon Switcher + Department Filter Pills */}
      <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '12px 16px' }}>
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <Radio.Group type='button' size='small' value={horizon} onChange={(val) => setHorizon(val as EcoHorizon)}>
            <Radio value='today'>{t('ecosystem.planner.horizonToday', { defaultValue: 'Today' })}</Radio>
            <Radio value='week'>{t('ecosystem.planner.horizonWeek', { defaultValue: 'Week' })}</Radio>
            <Radio value='month'>{t('ecosystem.planner.horizonMonth', { defaultValue: 'Month' })}</Radio>
            <Radio value='year_2027'>{t('ecosystem.planner.horizon2027', { defaultValue: '2027' })}</Radio>
          </Radio.Group>

          <div className='flex flex-wrap items-center gap-1.5'>
            {DEPT_FILTERS.map((f) => (
              <Button
                key={f.id}
                size='mini'
                type={deptFilter === f.id ? 'primary' : 'secondary'}
                onClick={() => setDeptFilter(f.id)}
              >
                {t(`ecosystem.planner.filter.${f.id}`, { defaultValue: f.label })}
              </Button>
            ))}
          </div>
        </div>
      </Card>

      {/* Active Horizon View */}
      {horizon === 'today' && (
        <TodayHorizonBoard
          tasks={filteredTasks}
          energyPct={rawBriefing.snapshot?.morningEnergyPct ?? null}
          habitsCompletedToday={habitsCompletedToday}
          habitsTotal={habits.length}
          departmentNames={entityNames.data?.departments}
        />
      )}

      {(horizon === 'week' || horizon === 'month') && (
        <WeekMonthHorizonView
          mode={horizon}
          referenceDateKey={referenceDateKey}
          tasks={filteredTasks}
          departmentNames={entityNames.data?.departments}
          onOpenSundayReset={() => setSundayResetOpen(true)}
        />
      )}

      {horizon === 'year_2027' && (
        <Year2027HorizonView
          referenceDateKey={referenceDateKey}
          activityValuesByDate={activityValuesByDate}
          mentorLetter={mentorLetter}
          stats2027={{
            habitsActive: overview.data?.habitsCount ?? habits.length,
            workouts7d: overview.data?.workoutsCount7d ?? 0,
            appsTracked: overview.data?.appProductsCount ?? 0,
            channelsTracked: overview.data?.socialChannelsCount ?? 0,
            stepsToday: overview.data?.stepsToday ?? 0,
            freelanceActive: overview.data?.freelanceLeadsActiveCount ?? 0,
          }}
          onAskJarvisPlan={onAskJarvis}
        />
      )}

      {/* Non-Punitive Mountain Climb Habits + Goal-Lineage Badges */}
      <MountainHabitsPanel
        habits={habits}
        abstinence={lifeDashboard.abstinence ?? []}
        goalNames={entityNames.data?.goals}
        onToggleHabit={async (habitId, nextCompleted) => {
          const res = await life.logHabitCompletion({
            habitId,
            dateKey: referenceDateKey,
            completed: nextCompleted,
          });
          if (res.success) {
            messageApi.success?.(
              nextCompleted
                ? t('ecosystem.planner.habitClimbedToast', { defaultValue: 'Step logged on your Mountain Climb.' })
                : t('ecosystem.planner.habitUncheckedToast', { defaultValue: 'Habit updated.' })
            );
          }
        }}
      />

      {/* Persistent 2027 · N days left 52-Week Sparkline Footer */}
      <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '10px 14px' }}>
        <div className='flex flex-wrap items-center justify-between gap-2 mb-1.5'>
          <span className='text-xs font-semibold text-t-primary'>{countdown.footerLabel}</span>
          <Tag size='small' bordered>
            {countdown.percentElapsed}% elapsed
          </Tag>
        </div>
        <div className='flex items-end gap-0.5 h-4 w-full' role='img' aria-label={countdown.footerLabel}>
          {countdown.sparkline.map((pt) => (
            <div
              key={pt.weekIndex}
              className='flex-1 rounded-sm'
              style={{
                height: pt.score != null ? `${Math.max(25, pt.score)}%` : pt.isPast ? '45%' : '20%',
                backgroundColor: pt.isCurrent
                  ? ECOSYSTEM_PALETTE_VARS.warning
                  : pt.isPast
                    ? ECOSYSTEM_PALETTE_VARS.primary
                    : ECOSYSTEM_PALETTE_VARS.bgTrack,
              }}
            />
          ))}
        </div>
      </Card>

      <SundayResetDrawer
        visible={sundayResetOpen}
        mentorLetter={mentorLetter}
        onClose={() => setSundayResetOpen(false)}
        onConfirmNextWeekTop3={(priorities) => {
          if (priorities.length > 0) {
            onAskJarvis?.(`Lock next week Top 3 priorities: ${priorities.join('; ')}`);
            messageApi.success?.(
              t('ecosystem.planner.top3LockedToast', { defaultValue: 'Next week Top 3 priorities sent to planner.' })
            );
          }
        }}
      />
    </div>
  );
};
