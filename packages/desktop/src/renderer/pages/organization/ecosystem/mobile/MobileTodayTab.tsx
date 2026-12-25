/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Card, Empty, Tag } from '@arco-design/web-react';
import { CheckSmall, Lightning, Mountain } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { MountainClimbHabitStatus, PlannerTaskInput } from '@/common/ecosystem';

export type MobileTodayTabProps = {
  top3Tasks: PlannerTaskInput[];
  habits: MountainClimbHabitStatus[];
  onCompleteTask: (taskId: string) => void;
  onToggleHabit: (habitId: string, nextCompleted: boolean) => void;
};

export const MobileTodayTab: React.FC<MobileTodayTabProps> = ({
  top3Tasks,
  habits,
  onCompleteTask,
  onToggleHabit,
}) => {
  const { t } = useTranslation();

  return (
    <div className='flex flex-col gap-3'>
      <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '14px' }}>
        <div className='flex items-center justify-between mb-2.5'>
          <span className='text-sm font-semibold text-t-primary inline-flex items-center gap-1.5'>
            <Lightning size={15} />
            {t('ecosystem.mobile.top3Title', { defaultValue: 'Your Top 3 Today' })}
          </span>
          <Tag size='small' color='arcoblue'>
            {top3Tasks.filter((task) => task.status === 'done').length}/{top3Tasks.length}
          </Tag>
        </div>

        {top3Tasks.length === 0 ? (
          <Empty description={t('ecosystem.mobile.noTop3', { defaultValue: 'No Top 3 tasks assigned yet.' })} />
        ) : (
          <div className='flex flex-col gap-2'>
            {top3Tasks.slice(0, 3).map((task) => (
              <div
                key={task.id}
                className='flex items-center justify-between gap-2 p-2.5 rounded-lg bg-2 border border-b-light min-h-[44px]'
              >
                <span className='text-xs font-medium text-t-primary truncate'>{task.title}</span>
                <Button
                  size='small'
                  type={task.status === 'done' ? 'primary' : 'secondary'}
                  status={task.status === 'done' ? 'success' : 'default'}
                  icon={<CheckSmall size={14} />}
                  onClick={() => onCompleteTask(task.id)}
                >
                  {task.status === 'done'
                    ? t('ecosystem.mobile.done', { defaultValue: 'Done' })
                    : t('ecosystem.mobile.check', { defaultValue: 'Done' })}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '14px' }}>
        <div className='flex items-center justify-between mb-2.5'>
          <span className='text-sm font-semibold text-t-primary inline-flex items-center gap-1.5'>
            <Mountain size={15} />
            {t('ecosystem.mobile.habitsStripTitle', { defaultValue: 'Mountain Climb Habits' })}
          </span>
          <span className='text-[11px] text-t-tertiary'>
            {t('ecosystem.mobile.neverSlide', { defaultValue: 'Never slide back' })}
          </span>
        </div>

        {habits.length === 0 ? (
          <Empty description={t('ecosystem.mobile.noHabits', { defaultValue: 'No active habits synced yet.' })} />
        ) : (
          <div className='flex flex-col gap-2'>
            {habits.map((habit) => (
              <div
                key={habit.habitId}
                className='flex items-center justify-between gap-2 p-2.5 rounded-lg bg-2 border border-b-light min-h-[44px]'
              >
                <div className='min-w-0'>
                  <div className='text-xs font-semibold text-t-primary truncate'>{habit.name}</div>
                  <div className='text-[11px] text-t-secondary'>Step {habit.altitudeSteps}</div>
                </div>
                <Button
                  size='small'
                  type={habit.completedToday ? 'primary' : 'secondary'}
                  status={habit.completedToday ? 'success' : 'default'}
                  onClick={() => onToggleHabit(habit.habitId, !habit.completedToday)}
                >
                  {habit.completedToday ? 'Climbed' : 'Log Step'}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
};
