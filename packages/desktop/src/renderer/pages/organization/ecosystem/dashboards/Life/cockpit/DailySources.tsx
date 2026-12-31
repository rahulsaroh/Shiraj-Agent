/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button } from '@arco-design/web-react';
import { Down, Right, CheckOne } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { DailyCompanions, EcoSocialChannel, EcoSocialMetricSnapshot } from '@/common/ecosystem/types';
import type { LifeWidgetId } from '@/common/lifeos/lifeLayoutRules';
import type { dailyAutomation } from '../scheduledTasksUtils';
import styles from './Cockpit.module.css';

export type DailySourceProps = {
  companions: DailyCompanions | null;
  planner: string[] | null;
  automation: ReturnType<typeof dailyAutomation>;
  schedulerAvailable: boolean;
  channels: { channel: EcoSocialChannel; latestSnapshot: EcoSocialMetricSnapshot | null }[] | null;
  onOpen: (id: LifeWidgetId) => void;
};

function CountList({ title, items, initial = false }: { title: string; items: string[]; initial?: boolean }) {
  const [open, setOpen] = useState(initial);
  return (
    <div>
      <Button
        className={styles.disclosure}
        type='text'
        size='small'
        aria-expanded={open}
        disabled={!items.length}
        onClick={() => setOpen((value) => !value)}
        icon={open ? <Down size={12} /> : <Right size={12} />}
      >
        {title} · {items.length}
      </Button>
      {open && items.length > 0 && (
        <ul className={styles.sourceList}>
          {items.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DailyGym({ data, onOpen }: { data: DailyCompanions | null; onOpen: () => void }) {
  const { t } = useTranslation();
  const plan = data?.gymPlan;
  return (
    <section className={styles.glassCard} data-testid='cockpit-workout-card'>
      <div className={styles.cardHeader}>
        <h3 className={styles.cardTitle}>{t('ecosystem.lifeCard.todayTraining')}</h3>
        <Button size='mini' type='text' className={styles.disclosure} onClick={onOpen}>
          {t('ecosystem.lifeCard.openWidget')}
        </Button>
      </div>
      <span className={styles.sourceLabel}>AI Gym Mentor</span>
      {plan && (
        <>
          <span className={styles.cardMeta}>
            {plan.live ? t('ecosystem.lifeCard.cockpit.body.todayScope') : t('ecosystem.lifeCard.savedPlan')} ·{' '}
            {plan.savedAt}
          </span>
          <strong>{plan.name}</strong>
          <ul className={styles.sourceList}>
            {plan.exercises.map((name, index) => (
              <li key={index}>{name}</li>
            ))}
          </ul>
        </>
      )}
      {data?.gymLogs.length ? (
        <CountList title={t('ecosystem.lifeCard.loggedToday')} items={data.gymLogs} initial />
      ) : (
        <span className={styles.cardMeta}>
          {t('ecosystem.lifeCard.noLogsToday')}
          {data?.gymUpdatedAt && !plan?.live ? ' · ' + data.gymUpdatedAt : ''}
        </span>
      )}
    </section>
  );
}

export function DailySources({
  companions,
  planner,
  automation,
  schedulerAvailable,
  channels,
  onOpen,
}: DailySourceProps) {
  const { t } = useTranslation();
  const unknown = t('ecosystem.lifeCard.noDailySync');
  const habits = companions?.habits ?? [];
  const youtube = channels?.filter((item) => item.channel?.platform === 'youtube') ?? [];
  const header = (title: string, id: LifeWidgetId) => (
    <div className={styles.cardHeader}>
      <h3 className={styles.cardTitle}>{title}</h3>
      <Button size='mini' type='text' className={styles.disclosure} onClick={() => onOpen(id)}>
        {t('ecosystem.lifeCard.openWidget')}
      </Button>
    </div>
  );
  return (
    <div className={styles.sourceGrid}>
      <section className={styles.glassCard} data-testid='daily-flow'>
        {header(t('ecosystem.lifeCard.widgetPlanner'), 'planner_today')}
        {planner ? (
          <CountList title={t('ecosystem.lifeCard.openPlannerTasks')} items={planner} initial />
        ) : (
          <span className={styles.cardMeta}>{unknown}</span>
        )}
        <span className={styles.sourceLabel}>
          Habit Flow{' '}
          {habits.length > 0 && habits.every((h) => h.completedToday !== null)
            ? ' · ' + habits.filter((h) => h.completedToday).length + ' / ' + habits.length
            : ''}
        </span>
        {habits.length ? (
          <div className={styles.sourceScroll}>
            {habits.map((h) => (
              <div className={styles.achievementRow} key={h.habitId}>
                {h.completedToday === true ? (
                  <CheckOne theme='filled' size={14} aria-label={t('ecosystem.lifeCard.cockpit.body.completedBtn')} />
                ) : h.completedToday === false ? (
                  '○'
                ) : (
                  '—'
                )}{' '}
                {h.name}
              </div>
            ))}
          </div>
        ) : (
          <span className={styles.cardMeta}>{unknown}</span>
        )}
        {habits.some((h) => h.completedToday === null) && <span className={styles.cardMeta}>— {unknown}</span>}
      </section>
      <section className={styles.glassCard} data-testid='daily-automations'>
        {header(t('ecosystem.lifeCard.dailyAutomation'), 'scheduled_tasks')}
        {!schedulerAvailable && <span className={styles.cardMeta}>{unknown}</span>}
        {(schedulerAvailable || Object.values(automation).some((group) => group.length)) && (
          <>
            <CountList title={t('ecosystem.lifeCard.configured')} items={automation.configured} />
            <CountList title={t('ecosystem.lifeCard.doneToday')} items={automation.done} />
            <CountList title={t('ecosystem.lifeCard.pendingToday')} items={automation.pending} initial />
            {!!automation.failed.length && (
              <CountList title={t('ecosystem.lifeCard.failedToday')} items={automation.failed} />
            )}
          </>
        )}
      </section>
      <section className={styles.glassCard} data-testid='daily-youtube'>
        {header('YouTube', 'youtube_social')}
        <div className={styles.sourceScroll}>
          {youtube.length ? (
            youtube.map(({ channel, latestSnapshot: snap }) => (
              <div className={styles.channelRow} key={channel.id}>
                <strong>{channel.displayName}</strong>
                {snap ? (
                  <>
                    <span className={styles.cardMeta}>
                      {snap.analyticsAsOf || snap.dateKey} ·{' '}
                      {t('ecosystem.lifeCard.windowDays', { days: snap.windowDays })}
                    </span>
                    <span>
                      {t('ecosystem.lifeCard.channelStats', {
                        views: snap.views?.toLocaleString() ?? '—',
                        subs: snap.subscribersTotal?.toLocaleString() ?? '—',
                        comments: snap.comments?.toLocaleString() ?? '—',
                      })}
                    </span>
                  </>
                ) : (
                  <span className={styles.cardMeta}>{unknown}</span>
                )}
              </div>
            ))
          ) : (
            <span className={styles.cardMeta}>{unknown}</span>
          )}
        </div>
      </section>
    </div>
  );
}
