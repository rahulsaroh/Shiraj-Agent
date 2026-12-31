/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Progress } from '@arco-design/web-react';
import { BookOpen } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { LifeBookItem } from '@/common/lifeos/lifeCockpitTypes';
import styles from '../Cockpit.module.css';

export type ReadingNowCardProps = {
  book: LifeBookItem | null;
  pagesToday: number;
  goal: number;
  openLibrary: () => void;
  onAddPages: (bookId: string, pages: number) => void;
  onOpenSpread: (book: LifeBookItem) => void;
};

const QUICK_PAGES = [5, 10, 20] as const;

/** Angled 3D book cover card with completion %, Page X of Y, and quick +5/+10/+20 pills. */
export const ReadingNowCard: React.FC<ReadingNowCardProps> = ({
  book,
  pagesToday,
  goal,
  openLibrary,
  onAddPages,
  onOpenSpread,
}) => {
  const { t } = useTranslation();

  if (!book) {
    return (
      <section className={styles.glassCard} data-testid='cockpit-reading-card'>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>
            {t('ecosystem.lifeCard.cockpit.reading.title', { defaultValue: 'Reading now' })}
          </h3>
        </div>
        <div className={styles.cardMeta}>
          {t('ecosystem.lifeCard.cockpit.reading.empty', { defaultValue: 'Add a book to start tracking.' })}
        </div>
        <Button size='small' type='outline' onClick={openLibrary}>
          {t('ecosystem.lifeCard.cockpit.rail.reading')}
        </Button>
      </section>
    );
  }

  const total = book.totalPages > 0 ? book.totalPages : 1;
  const pct = Math.min(100, Math.round((book.currentPage / total) * 100));

  return (
    <section className={styles.glassCard} data-testid='cockpit-reading-card'>
      <div className={styles.cardHeader}>
        <h3 className={styles.cardTitle}>
          {t('ecosystem.lifeCard.cockpit.reading.title', { defaultValue: 'Reading now' })}
        </h3>
        <Button
          type='text'
          size='mini'
          data-testid='cockpit-reading-open-spread'
          icon={<BookOpen size={13} />}
          onClick={() => onOpenSpread(book)}
        >
          {t('ecosystem.lifeCard.cockpit.reading.openSpread', { defaultValue: 'Open' })}
        </Button>
      </div>

      <div className='flex items-center gap-14px flex-1 min-w-0'>
        <Button
          type='text'
          className='p-0 h-auto shrink-0'
          aria-label={t('ecosystem.lifeCard.cockpit.reading.openSpread', { defaultValue: 'Open book spread' })}
          onClick={() => onOpenSpread(book)}
        >
          <span className={styles.bookCover3d}>
            <span className='text-10px font-bold leading-tight text-left block' style={{ color: '#ffdfb8' }}>
              {book.title}
            </span>
            <span className='text-9px truncate text-left block' style={{ color: 'rgba(255,223,184,0.72)' }}>
              {book.author}
            </span>
          </span>
        </Button>

        <div className='flex flex-col gap-6px flex-1 min-w-0'>
          <Button type='text' className={styles.readingMetaBtn} onClick={() => onOpenSpread(book)}>
            <span className='min-w-0 block'>
              <span className='text-13px font-bold truncate block'>{book.title}</span>
              <span className={`${styles.cardMeta} block`}>{book.author}</span>
            </span>
          </Button>

          <div className='flex items-baseline gap-8px'>
            <span className='text-22px font-extrabold' style={{ fontVariantNumeric: 'tabular-nums' }}>
              {pct}%
            </span>
            <span className={styles.cardMeta}>
              {t('ecosystem.lifeCard.cockpit.reading.pageOf', {
                current: book.currentPage,
                total: book.totalPages,
                defaultValue: `Page ${book.currentPage} of ${book.totalPages}`,
              })}
            </span>
          </div>

          <Progress percent={pct} showText={false} strokeWidth={5} color='#ff7a2b' trailColor='var(--cockpit-track)' />

          <div className='flex flex-wrap gap-6px pt-2px'>
            {QUICK_PAGES.map((pages) => (
              <Button
                key={pages}
                size='mini'
                type='outline'
                shape='round'
                data-testid={`cockpit-reading-add-${pages}`}
                onClick={() => onAddPages(book.id, pages)}
              >
                +{pages}
              </Button>
            ))}
          </div>
        </div>
      </div>
      <span className={styles.cardMeta} data-testid='daily-reading-progress'>
        {t('ecosystem.lifeCard.pagesToday', { pages: pagesToday, goal })}
      </span>
    </section>
  );
};
