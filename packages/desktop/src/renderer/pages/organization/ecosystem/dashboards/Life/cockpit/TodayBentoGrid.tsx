/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { CheckOne, Down, Right } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type {
  LifeBookItem,
  LifeCockpitState,
  LifePillarKey,
  LifePillarSummary,
  LifeRailSection,
  LifeTaskPriority,
  SmartCaptureParseResult,
} from '@/common/lifeos/lifeCockpitTypes';
import { RadialHeroRing } from './cards/RadialHeroRing';
import { SmartCaptureBar } from './cards/SmartCaptureBar';
import { SupplementsCard } from './cards/SupplementsCard';
import { TodayTimelineCard } from './cards/TodayTimelineCard';
import { WaterGlassCard } from './cards/WaterGlassCard';
import { DailyGym, DailySources, type DailySourceProps } from './DailySources';
import { BookSpreadModal } from './reading/BookSpreadModal';
import { ReadingNowCard } from './reading/ReadingNowCard';
import styles from './Cockpit.module.css';

export type TodayBentoGridProps = {
  sources: DailySourceProps;
  cockpit: LifeCockpitState;
  pillars: LifePillarSummary;
  canUndo: boolean;
  canUndoWater: boolean;
  previewSmartCapture: (input: string) => SmartCaptureParseResult;
  onApplySmartCapture: (input: string) => { appliedCount: number; labels: string[] };
  onUndoLast: () => unknown;
  onUndoWater: () => void;
  onAddWater: (amountOz: number) => void;
  onToggleTask: (taskId: string) => void;
  onAddTask: (input: { title: string; priority?: LifeTaskPriority }) => void;
  onDeleteTask: (taskId: string) => void;
  onAddSupplement: (name: string) => void;
  onToggleSupplement: (supplementId: string) => void;
  onAddBookPages: (bookId: string, pages: number) => void;
  onAddBookQuote: (bookId: string, text: string, page?: number) => void;
  onNavigateSection: (section: LifeRailSection) => void;
};

function getGreetingKey(hour: number): { key: string; defaultValue: string } {
  if (hour < 12) return { key: 'ecosystem.lifeCard.cockpit.greeting.morning', defaultValue: 'Good morning' };
  if (hour < 18) return { key: 'ecosystem.lifeCard.cockpit.greeting.afternoon', defaultValue: 'Good afternoon' };
  return { key: 'ecosystem.lifeCard.cockpit.greeting.evening', defaultValue: 'Good evening' };
}

/** Main futuristic Life OS `Today` Bento dashboard grid. */
export const TodayBentoGrid: React.FC<TodayBentoGridProps> = ({
  sources,
  cockpit,
  pillars,
  canUndo,
  canUndoWater,
  previewSmartCapture,
  onApplySmartCapture,
  onUndoLast,
  onUndoWater,
  onAddWater,
  onToggleTask,
  onAddTask,
  onDeleteTask,
  onAddSupplement,
  onToggleSupplement,
  onAddBookPages,
  onAddBookQuote,
  onNavigateSection,
}) => {
  const { t } = useTranslation();
  const [spreadBookId, setSpreadBookId] = useState<string | null>(null);
  const [achievementsOpen, setAchievementsOpen] = useState(true);
  const achievements = cockpit.yesterdayAchievements ?? [];
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    return () => window.clearInterval(timer);
  }, []);

  const greeting = getGreetingKey(now.getHours());
  const dateLabel = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

  const activeBook =
    cockpit.books.find((b) => b.status === 'reading') ?? cockpit.books.find((b) => b.pagesReadToday > 0) ?? null;
  const spreadBook: LifeBookItem | null = spreadBookId
    ? (cockpit.books.find((b) => b.id === spreadBookId) ?? activeBook)
    : null;

  const handleSelectPillar = (pillar: LifePillarKey) => {
    const map: Record<LifePillarKey, LifeRailSection> = {
      body: 'body',
      mind: 'reading',
      work: 'goals',
      people: 'people',
    };
    onNavigateSection(map[pillar]);
  };

  return (
    <div className={`${styles.todayContainer} ${styles.summaryBento}`} data-testid='cockpit-today-bento'>
      <div className={styles.skyBackdrop} aria-hidden='true'>
        <div className={styles.skyStars} />
      </div>
      <div className={styles.todayTopGrid}>
        <div className={styles.todayLeftCol}>
          <div className={styles.greetingBlock}>
            <span className={styles.dateLabel}>{dateLabel}</span>
            <h1 className={styles.greetingHeading}>{t(greeting.key, { defaultValue: greeting.defaultValue })}</h1>
          </div>

          <SmartCaptureBar
            previewSmartCapture={previewSmartCapture}
            onApply={onApplySmartCapture}
            canUndo={canUndo}
            onUndo={onUndoLast}
          />

          <TodayTimelineCard
            tasks={cockpit.tasks}
            onToggleTask={onToggleTask}
            onAddTask={onAddTask}
            onDeleteTask={onDeleteTask}
          />

          <section className={styles.glassCard} aria-labelledby='life-yesterday-achievements'>
            <div className={styles.cardHeader}>
              <h3 id='life-yesterday-achievements' className={styles.cardTitle}>
                {t('ecosystem.lifeCard.summaryYesterdayAchievements')}
              </h3>
              {achievements.length > 0 && (
                <Button
                  type='text'
                  size='small'
                  className={styles.disclosure}
                  data-testid='achievements-toggle'
                  aria-labelledby='life-yesterday-achievements'
                  aria-expanded={achievementsOpen}
                  aria-controls='life-achievements-list'
                  onClick={() => setAchievementsOpen((open) => !open)}
                >
                  {achievements.length} {achievementsOpen ? <Down /> : <Right />}
                </Button>
              )}
            </div>
            {achievements.length ? (
              <ul id='life-achievements-list' hidden={!achievementsOpen} className='m-0 p-0 text-sm'>
                {achievements.map(({ id, title }) => (
                  <li key={id} className={styles.achievementRow}>
                    <CheckOne aria-hidden='true' theme='filled' size={15} />
                    {title}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={`m-0 ${styles.cardMeta}`}>{t('ecosystem.lifeCard.summaryYesterdayEmpty')}</p>
            )}
          </section>
        </div>

        <RadialHeroRing pillars={pillars} onSelectPillar={handleSelectPillar} />

        <DailyGym data={sources.companions} onOpen={() => onNavigateSection('body')} />
      </div>

      <DailySources {...sources} />

      <div className={styles.todayBottomGrid}>
        <SupplementsCard
          supplements={cockpit.supplements}
          onAddSupplement={onAddSupplement}
          onToggleSupplement={onToggleSupplement}
        />

        <ReadingNowCard
          book={activeBook}
          pagesToday={cockpit.books.reduce((sum, book) => sum + book.pagesReadToday, 0)}
          goal={cockpit.dailyReadingGoalPages}
          openLibrary={() => onNavigateSection('reading')}
          onAddPages={onAddBookPages}
          onOpenSpread={(book) => setSpreadBookId(book.id)}
        />

        <WaterGlassCard
          water={cockpit.water}
          canUndo={canUndoWater}
          onAddWater={onAddWater}
          onUndoWater={onUndoWater}
        />
      </div>

      <BookSpreadModal
        book={spreadBook}
        visible={Boolean(spreadBookId && spreadBook)}
        dailyGoalPages={cockpit.dailyReadingGoalPages}
        onClose={() => setSpreadBookId(null)}
        onAddPages={onAddBookPages}
        onAddQuote={onAddBookQuote}
      />
    </div>
  );
};
