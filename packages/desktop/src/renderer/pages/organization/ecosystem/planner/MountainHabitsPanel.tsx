/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Empty, Progress, Tag } from '@arco-design/web-react';
import { CheckSmall, Mountain, Shield } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { humanizeEntityId, type MountainClimbHabitStatus, type ShameFreeRecoveryStats } from '@/common/ecosystem';
import { MetricCardShell } from '../charts/MetricCardShell';
import hubStyles from '../EcosystemHub.module.css';

export type AbstinenceViewItem = {
  id: string;
  label: string;
  stats: ShameFreeRecoveryStats;
};

export type MountainHabitsPanelProps = {
  habits: MountainClimbHabitStatus[];
  abstinence?: AbstinenceViewItem[];
  goalNames?: Readonly<Record<string, string>>;
  onToggleHabit: (habitId: string, nextCompleted: boolean) => Promise<void> | void;
};

export const MountainHabitsPanel: React.FC<MountainHabitsPanelProps> = ({
  habits,
  abstinence = [],
  goalNames,
  onToggleHabit,
}) => {
  const { t } = useTranslation();
  const [pendingId, setPendingId] = useState<string | null>(null);

  const handleToggle = async (habit: MountainClimbHabitStatus): Promise<void> => {
    setPendingId(habit.habitId);
    try {
      await onToggleHabit(habit.habitId, !habit.completedToday);
    } finally {
      setPendingId(null);
    }
  };

  return (
    <div className='flex flex-col gap-3 w-full min-w-0'>
      <MetricCardShell
        title={t('ecosystem.planner.mountainHabitsTitle', { defaultValue: 'Mountain Climb Habits' })}
        icon={<Mountain size={15} />}
        verdict={t('ecosystem.planner.mountainRule', {
          defaultValue: 'Miss a day, stay put — never slide back. Every completed step stays on your climb.',
        })}
        provenance={{ sourceLabel: 'Habit Tracker 2-Way Sheet Sync', status: 'live' }}
      >
        {habits.length === 0 ? (
          <Empty
            description={t('ecosystem.empty.habits.description', {
              defaultValue: 'Add your first daily habit or link your Habit Tracker Google Sheet to start climbing.',
            })}
          />
        ) : (
          <div className={hubStyles.fluidCardGrid}>
            {habits.map((habit) => (
              <div
                key={habit.habitId}
                className='p-3 rounded-lg bg-2 border border-b-light flex flex-col justify-between gap-2'
              >
                <div className='flex items-start justify-between gap-2'>
                  <div className='min-w-0'>
                    <div className='text-xs font-semibold text-t-primary truncate'>{habit.name}</div>
                    <div className='flex flex-wrap items-center gap-1 mt-1'>
                      <Tag size='small' bordered>
                        {habit.category}
                      </Tag>
                      {habit.goalId && (
                        <Tag size='small' color='arcoblue'>
                          → {humanizeEntityId(habit.goalId, goalNames)}
                        </Tag>
                      )}
                    </div>
                  </div>

                  <Button
                    size='mini'
                    type={habit.completedToday ? 'primary' : 'secondary'}
                    status={habit.completedToday ? 'success' : 'default'}
                    loading={pendingId === habit.habitId}
                    icon={<CheckSmall size={13} />}
                    aria-label={`Toggle ${habit.name}`}
                    onClick={() => void handleToggle(habit)}
                  >
                    {habit.completedToday
                      ? t('ecosystem.planner.climbed', { defaultValue: 'Climbed' })
                      : t('ecosystem.planner.checkOff', { defaultValue: 'Log Step' })}
                  </Button>
                </div>

                <div>
                  <div className='flex items-center justify-between text-[11px] text-t-secondary mb-1'>
                    <span>
                      {t('ecosystem.planner.altitudeStep', {
                        defaultValue: `Step ${habit.altitudeSteps} / ${habit.nextMilestone}`,
                      })}
                    </span>
                    <span>{habit.completionRate30dPct}% (30d)</span>
                  </div>
                  <Progress percent={habit.progressToNextMilestonePct} showText={false} size='small' />
                  <div className='text-[11px] text-t-tertiary mt-1'>{habit.encouragementNote}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </MetricCardShell>

      {abstinence.length > 0 && (
        <MetricCardShell
          title={t('ecosystem.planner.recoveryTitle', { defaultValue: 'Shame-Free Recovery Trackers' })}
          icon={<Shield size={15} />}
          provenance={{ sourceLabel: 'Lifetime clean-day focus', status: 'live' }}
        >
          <div className={hubStyles.fluidFitGrid}>
            {abstinence.map((item) => (
              <div key={item.id} className='p-2.5 rounded-lg bg-2 border border-b-light flex flex-col gap-1'>
                <div className='flex items-center justify-between'>
                  <span className='text-xs font-semibold text-t-primary'>{item.label}</span>
                  <Tag size='small' color='green'>
                    {item.stats.cleanRatePct}% clean
                  </Tag>
                </div>
                <div className='text-[11px] text-t-secondary'>{item.stats.supportiveLabel}</div>
              </div>
            ))}
          </div>
        </MetricCardShell>
      )}
    </div>
  );
};
