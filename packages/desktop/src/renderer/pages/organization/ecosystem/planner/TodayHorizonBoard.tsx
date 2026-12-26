/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Card, Empty, Tag } from '@arco-design/web-react';
import { AlarmClock, CheckOne, Lightning, RobotOne } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  calculateDailyExecutionScore,
  humanizeEntityId,
  isTaskCompleted,
  splitTasksByOwnerAndTop3,
  type PlannerTaskInput,
} from '@/common/ecosystem';
import { MetricCardShell } from '../charts/MetricCardShell';
import { PaceVelocityGauge } from '../charts/PaceVelocityGauge';
import hubStyles from '../EcosystemHub.module.css';

export type TodayHorizonBoardProps = {
  tasks: PlannerTaskInput[];
  energyPct?: number | null;
  habitsCompletedToday: number;
  habitsTotal: number;
  departmentNames?: Readonly<Record<string, string>>;
};

function currentBucketId(): 'morning' | 'afternoon' | 'evening' {
  const hr = new Date().getHours();
  if (hr < 12) return 'morning';
  if (hr < 17) return 'afternoon';
  return 'evening';
}

export const TodayHorizonBoard: React.FC<TodayHorizonBoardProps> = ({
  tasks,
  energyPct = null,
  habitsCompletedToday,
  habitsTotal,
  departmentNames,
}) => {
  const { t } = useTranslation();
  const split = splitTasksByOwnerAndTop3(tasks, { energyPct });
  const top3Done = split.humanTop3.filter((item) => isTaskCompleted(item.status)).length;
  // Strictly exclude any time-blocked task from the Unscheduled Quick Wins / Later parking list
  const unscheduledQuickWins = split.humanQuickWins.filter((item) => !item.timeBlockStart);
  const unscheduledLater = split.humanLater.filter((item) => !item.timeBlockStart);
  const score = calculateDailyExecutionScore({
    top3Completed: top3Done,
    top3Total: split.humanTop3.length,
    habitsCompleted: habitsCompletedToday,
    habitsTotal,
  });
  const nowBucket = currentBucketId();

  const buckets: Array<{ key: 'morning' | 'afternoon' | 'evening'; label: string; items: PlannerTaskInput[] }> = [
    {
      key: 'morning',
      label: t('ecosystem.planner.morningBucket', { defaultValue: 'Morning' }),
      items: split.buckets.morning,
    },
    {
      key: 'afternoon',
      label: t('ecosystem.planner.afternoonBucket', { defaultValue: 'Afternoon' }),
      items: split.buckets.afternoon,
    },
    {
      key: 'evening',
      label: t('ecosystem.planner.eveningBucket', { defaultValue: 'Evening' }),
      items: split.buckets.evening,
    },
  ];

  return (
    <div className='flex flex-col gap-4 w-full min-w-0'>
      {/* Top Row: Strict Your Top 3 + Daily Execution Score + AI Autonomous Queue */}
      <div className={hubStyles.fluidFitGrid}>
        <MetricCardShell
          title={t('ecosystem.planner.yourTop3Title', {
            defaultValue: `Your Top ${split.effectiveTop3Cap} Focus`,
          })}
          icon={<Lightning size={15} />}
          verdict={t('ecosystem.planner.top3CapRule', {
            defaultValue: 'Strict human cap keeps 80% of your daily score anchored on what moves the needle.',
          })}
          provenance={{ sourceLabel: '80% Score Weight', status: 'live' }}
        >
          {split.humanTop3.length === 0 ? (
            <Empty
              description={t('ecosystem.planner.noTop3', { defaultValue: 'Pick up to 3 priorities for today.' })}
            />
          ) : (
            <div className='flex flex-col gap-2'>
              {split.humanTop3.map((task, idx) => (
                <div
                  key={task.id}
                  className='flex items-center justify-between gap-2 p-2.5 rounded-lg bg-2 border border-b-light'
                >
                  <div className='flex items-center gap-2 min-w-0'>
                    <Tag size='small' color={isTaskCompleted(task.status) ? 'green' : 'arcoblue'}>
                      #{idx + 1}
                    </Tag>
                    <span className='text-xs font-medium text-t-primary truncate'>{task.title}</span>
                  </div>
                  {task.departmentId && (
                    <Tag size='small' bordered>
                      {humanizeEntityId(task.departmentId, departmentNames)}
                    </Tag>
                  )}
                </div>
              ))}
            </div>
          )}
        </MetricCardShell>

        <MetricCardShell
          title={t('ecosystem.planner.dailyScoreTitle', { defaultValue: 'Daily Execution Score' })}
          icon={<CheckOne size={15} />}
          provenance={{
            sourceLabel: `Top 3 (${top3Done}/${split.humanTop3.length}) · Habits (${habitsCompletedToday}/${habitsTotal})`,
            status: 'live',
          }}
        >
          <div className='flex flex-col items-center py-2'>
            <PaceVelocityGauge
              variant='ring'
              size={116}
              score={score.score}
              label={t('ecosystem.planner.dailyScoreBand', { defaultValue: score.band })}
              subtitle={`Top 3: +${score.top3Contribution} · Habits: +${score.habitsContribution}`}
              tone={score.score >= 75 ? 'success' : score.score >= 45 ? 'primary' : 'warning'}
            />
          </div>
        </MetricCardShell>

        <MetricCardShell
          title={t('ecosystem.planner.aiAutonomousTitle', { defaultValue: 'AI Autonomous Today' })}
          icon={<RobotOne size={15} />}
          provenance={{ sourceLabel: `${split.aiAutonomous.length} delegated`, status: 'live' }}
        >
          {split.aiAutonomous.length === 0 ? (
            <Empty description={t('ecosystem.planner.noAiToday', { defaultValue: 'No AI tasks queued today.' })} />
          ) : (
            <div className='flex flex-col gap-1.5'>
              {split.aiAutonomous.map((task) => (
                <div
                  key={task.id}
                  className='flex items-center justify-between gap-2 p-2 rounded bg-2 border border-b-light text-xs'
                >
                  <span className='text-t-primary truncate'>{task.title}</span>
                  <Tag size='small' color={isTaskCompleted(task.status) ? 'green' : 'purple'}>
                    {task.status}
                  </Tag>
                </div>
              ))}
            </div>
          )}
        </MetricCardShell>
      </div>

      {/* Morning / Afternoon [NOW] / Evening Time-Anchored Buckets */}
      <div className={hubStyles.fluidFitGrid}>
        {buckets.map((bucket) => (
          <Card
            key={bucket.key}
            bordered
            className={`rounded-xl bg-1 ${nowBucket === bucket.key ? 'border-primary' : 'border-b-light'}`}
            bodyStyle={{ padding: '12px 14px' }}
          >
            <div className='flex items-center justify-between mb-2'>
              <span className='text-xs font-semibold text-t-primary inline-flex items-center gap-1.5'>
                <AlarmClock size={14} />
                {bucket.label}
              </span>
              {nowBucket === bucket.key && (
                <Tag size='small' color='arcoblue'>
                  {t('ecosystem.planner.nowBadge', { defaultValue: 'NOW' })}
                </Tag>
              )}
            </div>
            {bucket.items.length === 0 ? (
              <div className='text-xs text-t-tertiary py-3'>
                {t('ecosystem.planner.bucketEmpty', { defaultValue: 'Open focus block.' })}
              </div>
            ) : (
              <div className='flex flex-col gap-1.5'>
                {bucket.items.map((item) => (
                  <div
                    key={item.id}
                    className='p-2 rounded bg-2 border border-b-light text-xs flex justify-between gap-2'
                  >
                    <span className='text-t-primary truncate'>{item.title}</span>
                    {item.timeBlockStart && <span className='text-t-tertiary shrink-0'>{item.timeBlockStart}</span>}
                  </div>
                ))}
              </div>
            )}
          </Card>
        ))}
      </div>

      {/* Unscheduled The List & Quick Wins */}
      <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '12px 14px' }}>
        <div className='flex items-center justify-between mb-2'>
          <span className='text-xs font-semibold text-t-primary'>
            {t('ecosystem.planner.unscheduledListTitle', { defaultValue: 'The List & Quick Wins (Unscheduled)' })}
          </span>
          <Tag size='small' bordered>
            {unscheduledQuickWins.length} {t('ecosystem.planner.quickWins', { defaultValue: 'quick wins' })} ·{' '}
            {unscheduledLater.length} {t('ecosystem.planner.later', { defaultValue: 'later' })}
          </Tag>
        </div>
        {unscheduledQuickWins.length === 0 && unscheduledLater.length === 0 ? (
          <div className='text-xs text-t-tertiary'>
            {t('ecosystem.planner.noUnscheduled', { defaultValue: 'Nothing parked in your unscheduled list.' })}
          </div>
        ) : (
          <div className='flex flex-wrap gap-1.5'>
            {unscheduledQuickWins.map((item) => (
              <Tag key={item.id} color='green' size='small'>
                ⚡ {item.title}
              </Tag>
            ))}
            {unscheduledLater.map((item) => (
              <Tag key={item.id} bordered size='small'>
                {item.title}
              </Tag>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
};
