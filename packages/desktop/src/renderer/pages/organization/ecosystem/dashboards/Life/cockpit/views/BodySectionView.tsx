/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId, useState } from 'react';
import { Button, Checkbox, Radio, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { LifeCockpitState } from '@/common/lifeos/lifeCockpitTypes';
import { LifeHealthDashboard } from '@renderer/pages/organization/ecosystem/dashboards/LifeHealthDashboard';
import styles from '../Cockpit.module.css';

export type BodySectionViewProps = {
  cockpit: LifeCockpitState;
  onToggleExercise: (dayId: string, exerciseId: string) => void;
  onToggleWorkoutDay: (dayId: string) => void;
};

/** Full Workout Logger + muscle heatmap + upcoming strip + embedded LifeHealthDashboard. */
export const BodySectionView: React.FC<BodySectionViewProps> = ({ cockpit, onToggleExercise, onToggleWorkoutDay }) => {
  const { t } = useTranslation();
  const uid = useId();
  const glowId = `${uid}-body-muscle-glow`;
  const [selectedDayId, setSelectedDayId] = useState<string>(
    () => cockpit.workoutPlan.find((d) => !d.completed)?.id ?? cockpit.workoutPlan[0]?.id ?? ''
  );
  const [heatmapScope, setHeatmapScope] = useState<'today' | 'week'>('today');

  const activeDay = cockpit.workoutPlan.find((d) => d.id === selectedDayId) ?? cockpit.workoutPlan[0];
  const isUpper = activeDay ? /upper|push|pull/i.test(activeDay.focusTitle) : true;

  return (
    <div className={styles.viewStack} data-testid='cockpit-body-view'>
      <div className={styles.cardHeader}>
        <div>
          <h1 className={styles.greetingHeading}>
            {t('ecosystem.lifeCard.cockpit.body.title', { defaultValue: 'Body & Training' })}
          </h1>
          <span className={styles.cardMeta}>
            {t('ecosystem.lifeCard.cockpit.body.subtitle', {
              defaultValue: 'Workout logger, active muscle map & readiness telemetry',
            })}
          </span>
        </div>
        <Radio.Group
          type='button'
          size='small'
          value={heatmapScope}
          onChange={(val) => setHeatmapScope(val as 'today' | 'week')}
        >
          <Radio value='today'>{t('ecosystem.lifeCard.cockpit.body.todayScope', { defaultValue: 'Today' })}</Radio>
          <Radio value='week'>{t('ecosystem.lifeCard.cockpit.body.weekScope', { defaultValue: 'Last 7 days' })}</Radio>
        </Radio.Group>
      </div>

      {activeDay && (
        <div className={styles.twoColGrid}>
          <div className={styles.glassCard}>
            <div className={styles.cardHeader}>
              <div>
                <h3 className={styles.cardTitle}>
                  {activeDay.dayLabel} · {activeDay.focusTitle}
                </h3>
                <span className={styles.cardMeta}>
                  {t('ecosystem.lifeCard.cockpit.body.durationMin', {
                    min: activeDay.durationMin,
                    defaultValue: `${activeDay.durationMin} min`,
                  })}
                </span>
              </div>
              <Button
                size='small'
                type={activeDay.completed ? 'outline' : 'primary'}
                onClick={() => onToggleWorkoutDay(activeDay.id)}
              >
                {activeDay.completed
                  ? t('ecosystem.lifeCard.cockpit.body.completedBtn', { defaultValue: 'Completed' })
                  : t('ecosystem.lifeCard.cockpit.body.logAllBtn', { defaultValue: 'Log session' })}
              </Button>
            </div>

            <div className='flex flex-col gap-8px'>
              {activeDay.exercises.map((ex) => (
                <div key={ex.id} className={styles.taskRow}>
                  <Checkbox checked={ex.completed} onChange={() => onToggleExercise(activeDay.id, ex.id)}>
                    <span className={ex.completed ? styles.taskDoneText : undefined}>{ex.name}</span>
                  </Checkbox>
                  <Tag size='small' color={ex.completed ? 'orangered' : 'gray'}>
                    {ex.sets} × {ex.reps}
                  </Tag>
                </div>
              ))}
            </div>

            <div className='flex flex-wrap gap-8px pt-8px'>
              {cockpit.workoutPlan.map((day) => (
                <Button
                  key={day.id}
                  size='small'
                  type={day.id === activeDay.id ? 'primary' : 'outline'}
                  onClick={() => setSelectedDayId(day.id)}
                >
                  {day.dayLabel}: {day.focusTitle}
                </Button>
              ))}
            </div>
          </div>

          <div className={styles.glassCard}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>
                {t('ecosystem.lifeCard.cockpit.body.muscleMapTitle', { defaultValue: 'Active muscles' })}
              </h3>
              <Tag size='small' color='orangered'>
                {heatmapScope === 'today'
                  ? activeDay.focusTitle
                  : t('ecosystem.lifeCard.cockpit.body.sevenDayTag', { defaultValue: '7d' })}
              </Tag>
            </div>
            <div className='flex items-center justify-center gap-24px py-8px'>
              <svg width='112' height='210' viewBox='0 0 86 162' aria-hidden='true'>
                <defs>
                  <filter id={glowId} x='-30%' y='-30%' width='160%' height='160%'>
                    <feGaussianBlur stdDeviation='3' result='b' />
                    <feMerge>
                      <feMergeNode in='b' />
                      <feMergeNode in='SourceGraphic' />
                    </feMerge>
                  </filter>
                </defs>
                <circle
                  cx='43'
                  cy='16'
                  r='9'
                  fill='var(--cockpit-wireframe-fill)'
                  stroke='var(--cockpit-wireframe-stroke)'
                />
                <path
                  d='M28 32 Q43 27 58 32 L54 76 L32 76 Z'
                  fill={isUpper || heatmapScope === 'week' ? 'rgba(255,107,26,0.52)' : 'var(--cockpit-wireframe-fill)'}
                  stroke={isUpper || heatmapScope === 'week' ? '#ff8c3a' : 'var(--cockpit-wireframe-stroke)'}
                  filter={isUpper || heatmapScope === 'week' ? `url(#${glowId})` : undefined}
                />
                <ellipse
                  cx='23'
                  cy='38'
                  rx='6'
                  ry='8'
                  fill={isUpper || heatmapScope === 'week' ? '#ff7a2b' : 'var(--cockpit-wireframe-fill)'}
                  filter={isUpper || heatmapScope === 'week' ? `url(#${glowId})` : undefined}
                />
                <ellipse
                  cx='63'
                  cy='38'
                  rx='6'
                  ry='8'
                  fill={isUpper || heatmapScope === 'week' ? '#ff7a2b' : 'var(--cockpit-wireframe-fill)'}
                  filter={isUpper || heatmapScope === 'week' ? `url(#${glowId})` : undefined}
                />
                <rect x='15' y='46' width='7' height='36' rx='3.5' fill='var(--cockpit-wireframe-fill)' />
                <rect x='64' y='46' width='7' height='36' rx='3.5' fill='var(--cockpit-wireframe-fill)' />
                <rect
                  x='31'
                  y='79'
                  width='10'
                  height='66'
                  rx='5'
                  fill={!isUpper || heatmapScope === 'week' ? 'rgba(255,107,26,0.56)' : 'var(--cockpit-wireframe-fill)'}
                  filter={!isUpper || heatmapScope === 'week' ? `url(#${glowId})` : undefined}
                />
                <rect
                  x='45'
                  y='79'
                  width='10'
                  height='66'
                  rx='5'
                  fill={!isUpper || heatmapScope === 'week' ? 'rgba(255,107,26,0.56)' : 'var(--cockpit-wireframe-fill)'}
                  filter={!isUpper || heatmapScope === 'week' ? `url(#${glowId})` : undefined}
                />
              </svg>
            </div>
          </div>
        </div>
      )}

      <div className={styles.glassCard}>
        <LifeHealthDashboard />
      </div>
    </div>
  );
};
