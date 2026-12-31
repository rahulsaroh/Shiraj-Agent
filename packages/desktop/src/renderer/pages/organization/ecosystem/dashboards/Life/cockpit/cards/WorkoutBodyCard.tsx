/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId } from 'react';
import { Button } from '@arco-design/web-react';
import { Right } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { LifeWorkoutDay } from '@/common/lifeos/lifeCockpitTypes';
import styles from '../Cockpit.module.css';

export type WorkoutBodyCardProps = {
  workoutPlan: LifeWorkoutDay[];
  onToggleExercise: (dayId: string, exerciseId: string) => void;
  onOpenBodyView: () => void;
};

/** Compact Push/active workout preview with glowing SVG muscle wireframe and quick set toggles. */
export const WorkoutBodyCard: React.FC<WorkoutBodyCardProps> = ({ workoutPlan, onToggleExercise, onOpenBodyView }) => {
  const { t } = useTranslation();
  const uid = useId();
  const muscleGlowId = `${uid}-muscle-glow`;
  const activeDay = workoutPlan.find((d) => !d.completed) ?? workoutPlan[0];

  if (!activeDay) return null;

  const doneSets = activeDay.exercises.reduce((sum, ex) => sum + (ex.completed ? ex.sets : 0), 0);
  const totalSets = activeDay.exercises.reduce((sum, ex) => sum + ex.sets, 0);
  const isUpper = /upper|push|pull/i.test(activeDay.focusTitle);

  return (
    <section className={styles.glassCard} data-testid='cockpit-workout-card'>
      <div className={styles.cardHeader}>
        <div>
          <h3 className={styles.cardTitle}>{activeDay.focusTitle}</h3>
          <span className={styles.cardMeta}>
            {t('ecosystem.lifeCard.cockpit.workout.setsProgress', {
              done: doneSets,
              total: totalSets,
              defaultValue: `${doneSets} of ${totalSets} sets`,
            })}
          </span>
        </div>
        <span className={styles.cardMeta}>
          {t('ecosystem.lifeCard.cockpit.body.durationShort', {
            min: activeDay.durationMin,
            defaultValue: `${activeDay.durationMin}m`,
          })}
        </span>
      </div>

      <div className='flex items-center gap-12px flex-1 min-w-0'>
        {/* Glowing anatomical muscle wireframe SVG */}
        <svg width='86' height='162' viewBox='0 0 86 162' className='shrink-0' aria-hidden='true'>
          <defs>
            <filter id={muscleGlowId} x='-30%' y='-30%' width='160%' height='160%'>
              <feGaussianBlur stdDeviation='3' result='b' />
              <feMerge>
                <feMergeNode in='b' />
                <feMergeNode in='SourceGraphic' />
              </feMerge>
            </filter>
          </defs>
          <circle cx='43' cy='16' r='9' fill='var(--cockpit-wireframe-fill)' stroke='var(--cockpit-wireframe-stroke)' />
          <path
            d='M28 32 Q43 27 58 32 L54 76 L32 76 Z'
            fill={isUpper ? 'rgba(255,107,26,0.48)' : 'var(--cockpit-wireframe-fill)'}
            stroke={isUpper ? '#ff8c3a' : 'var(--cockpit-wireframe-stroke)'}
            filter={isUpper ? `url(#${muscleGlowId})` : undefined}
          />
          <ellipse
            cx='23'
            cy='38'
            rx='6'
            ry='8'
            fill={isUpper ? '#ff7a2b' : 'var(--cockpit-wireframe-fill)'}
            filter={isUpper ? `url(#${muscleGlowId})` : undefined}
          />
          <ellipse
            cx='63'
            cy='38'
            rx='6'
            ry='8'
            fill={isUpper ? '#ff7a2b' : 'var(--cockpit-wireframe-fill)'}
            filter={isUpper ? `url(#${muscleGlowId})` : undefined}
          />
          <rect x='15' y='46' width='7' height='36' rx='3.5' fill='var(--cockpit-wireframe-fill)' />
          <rect x='64' y='46' width='7' height='36' rx='3.5' fill='var(--cockpit-wireframe-fill)' />
          <rect
            x='31'
            y='79'
            width='10'
            height='66'
            rx='5'
            fill={!isUpper ? 'rgba(255,107,26,0.52)' : 'var(--cockpit-wireframe-fill)'}
            stroke={!isUpper ? '#ff8c3a' : 'var(--cockpit-wireframe-stroke)'}
            filter={!isUpper ? `url(#${muscleGlowId})` : undefined}
          />
          <rect
            x='45'
            y='79'
            width='10'
            height='66'
            rx='5'
            fill={!isUpper ? 'rgba(255,107,26,0.52)' : 'var(--cockpit-wireframe-fill)'}
            stroke={!isUpper ? '#ff8c3a' : 'var(--cockpit-wireframe-stroke)'}
            filter={!isUpper ? `url(#${muscleGlowId})` : undefined}
          />
        </svg>

        <div className='flex flex-col gap-8px flex-1 min-w-0'>
          {activeDay.exercises.slice(0, 4).map((ex) => (
            <Button
              key={ex.id}
              type='text'
              size='small'
              aria-pressed={ex.completed}
              data-testid={`cockpit-workout-ex-${ex.id}`}
              className={`${styles.workoutExBtn} flex items-center justify-between w-full text-left px-6px py-4px h-auto`}
              onClick={() => onToggleExercise(activeDay.id, ex.id)}
            >
              <span className='min-w-0 flex-1 block'>
                <span className={`text-12px font-semibold truncate block ${ex.completed ? styles.taskDoneText : ''}`}>
                  {ex.name}
                </span>
                <span className={`${styles.cardMeta} block`}>
                  {ex.sets} × {ex.reps}
                </span>
              </span>
              <span className='flex items-center gap-3px shrink-0'>
                {Array.from({ length: Math.min(ex.sets, 4) }).map((_, idx) => (
                  <span
                    key={idx}
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      display: 'inline-block',
                      background: ex.completed ? '#ff7a2b' : 'var(--cockpit-track)',
                      boxShadow: ex.completed ? '0 0 6px rgba(255,107,26,0.8)' : undefined,
                    }}
                  />
                ))}
              </span>
            </Button>
          ))}
        </div>
      </div>

      <Button
        type='primary'
        shape='round'
        size='small'
        long
        className={styles.emberPrimaryBtn}
        icon={<Right size={13} />}
        data-testid='cockpit-workout-continue-btn'
        onClick={onOpenBodyView}
      >
        {activeDay.completed
          ? t('ecosystem.lifeCard.cockpit.workout.seeIt', { defaultValue: 'See workout' })
          : t('ecosystem.lifeCard.cockpit.workout.continue', { defaultValue: 'Continue' })}
      </Button>
    </section>
  );
};
