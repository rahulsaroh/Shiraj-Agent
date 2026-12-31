/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Progress, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { LifeCockpitState, LifePillarSummary } from '@/common/lifeos/lifeCockpitTypes';
import styles from '../Cockpit.module.css';

export type WeekOverviewViewProps = {
  cockpit: LifeCockpitState;
  pillars: LifePillarSummary;
};

const WEEK_DAYS = [
  { key: 'mon', defaultLabel: 'Mon' },
  { key: 'tue', defaultLabel: 'Tue' },
  { key: 'wed', defaultLabel: 'Wed' },
  { key: 'thu', defaultLabel: 'Thu' },
  { key: 'fri', defaultLabel: 'Fri' },
  { key: 'sat', defaultLabel: 'Sat' },
  { key: 'sun', defaultLabel: 'Sun' },
] as const;

/** 7-day summary across pillars, workouts, reading, and hydration. */
export const WeekOverviewView: React.FC<WeekOverviewViewProps> = ({ cockpit, pillars }) => {
  const { t } = useTranslation();

  const totalPagesToday = cockpit.books.reduce((sum, b) => sum + b.pagesReadToday, 0);
  const completedWorkouts = cockpit.workoutPlan.filter((d) => d.completed).length;
  const takenSupplements = cockpit.supplements.filter((s) => s.takenToday).length;

  return (
    <div className={styles.viewStack} data-testid='cockpit-week-view'>
      <div className={styles.cardHeader}>
        <div>
          <h1 className={styles.greetingHeading}>
            {t('ecosystem.lifeCard.cockpit.week.title', { defaultValue: 'This Week' })}
          </h1>
          <span className={styles.cardMeta}>
            {t('ecosystem.lifeCard.cockpit.week.subtitle', {
              streak: cockpit.streakDays,
              defaultValue: `${cockpit.streakDays}-day completion streak`,
            })}
          </span>
        </div>
        <Tag color='orangered'>{pillars.overallPct}%</Tag>
      </div>

      <div className={styles.threeColGrid}>
        {pillars.ordered.map((score) => (
          <div key={score.pillar} className={styles.glassCard}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>
                {t(`ecosystem.lifeCard.cockpit.pillars.${score.pillar}`, { defaultValue: score.label })}
              </h3>
              <span className={styles.cardMeta}>
                {score.doneCount}/{score.totalCount}
              </span>
            </div>
            <div className='text-28px font-extrabold' style={{ fontVariantNumeric: 'tabular-nums' }}>
              {score.pct}%
            </div>
            <Progress
              percent={score.pct}
              showText={false}
              strokeWidth={6}
              color='#ff7a2b'
              trailColor='var(--cockpit-track)'
            />
          </div>
        ))}
      </div>

      <div className={styles.glassCard}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>
            {t('ecosystem.lifeCard.cockpit.week.momentumTitle', { defaultValue: '7-day rhythm' })}
          </h3>
          <span className={styles.cardMeta}>
            {t('ecosystem.lifeCard.cockpit.week.completedDays', {
              count: cockpit.completedDateKeys.length,
              defaultValue: `${cockpit.completedDateKeys.length} full days logged`,
            })}
          </span>
        </div>
        <div className='grid gap-10px' style={{ gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }}>
          {WEEK_DAYS.map((day, idx) => {
            const isToday = idx === (new Date().getDay() + 6) % 7;
            const pct = isToday ? pillars.overallPct : cockpit.completedDateKeys.length > idx ? 100 : 0;
            return (
              <div
                key={day.key}
                className='flex flex-col items-center gap-6px p-10px rounded-12px'
                style={{
                  background: isToday ? 'var(--cockpit-ember-soft)' : 'var(--cockpit-card-subtle)',
                  border: isToday ? '1px solid rgba(255,107,26,0.5)' : '1px solid var(--cockpit-card-border)',
                }}
              >
                <span className={styles.cardMeta}>
                  {t(`ecosystem.lifeCard.cockpit.week.days.${day.key}`, { defaultValue: day.defaultLabel })}
                </span>
                <div
                  className='w-full rounded-999px overflow-hidden'
                  style={{
                    height: 56,
                    background: 'var(--cockpit-avatar-bg)',
                    display: 'flex',
                    alignItems: 'flex-end',
                  }}
                >
                  <div
                    style={{
                      width: '100%',
                      height: `${pct}%`,
                      background: 'linear-gradient(180deg, #ff944d, #ff6b1a)',
                    }}
                  />
                </div>
                <span className='text-11px font-bold' style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {pct}%
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className={styles.threeColGrid}>
        <div className={styles.glassCard}>
          <h3 className={styles.cardTitle}>
            {t('ecosystem.lifeCard.cockpit.week.workouts', { defaultValue: 'Workouts' })}
          </h3>
          <div className='text-24px font-extrabold'>
            {completedWorkouts}/{cockpit.workoutPlan.length}
          </div>
        </div>
        <div className={styles.glassCard}>
          <h3 className={styles.cardTitle}>
            {t('ecosystem.lifeCard.cockpit.week.readingToday', { defaultValue: 'Reading today' })}
          </h3>
          <div className='text-24px font-extrabold'>
            {totalPagesToday} / {cockpit.dailyReadingGoalPages}p
          </div>
        </div>
        <div className={styles.glassCard}>
          <h3 className={styles.cardTitle}>
            {t('ecosystem.lifeCard.cockpit.week.hydrationSupps', { defaultValue: 'Water & Supplements' })}
          </h3>
          <div className='text-24px font-extrabold'>
            {cockpit.water.consumedOz}oz · {takenSupplements}/{cockpit.supplements.length}
          </div>
        </div>
      </div>
    </div>
  );
};
