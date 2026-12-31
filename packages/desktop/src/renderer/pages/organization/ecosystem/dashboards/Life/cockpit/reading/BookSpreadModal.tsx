/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Input, InputNumber, Modal, Tabs, Tag } from '@arco-design/web-react';
import { Star } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { LifeBookItem } from '@/common/lifeos/lifeCockpitTypes';
import styles from '../Cockpit.module.css';

export type BookSpreadModalProps = {
  book: LifeBookItem | null;
  visible: boolean;
  dailyGoalPages: number;
  onClose: () => void;
  onAddPages: (bookId: string, pages: number) => void;
  onAddQuote: (bookId: string, text: string, page?: number) => void;
};

/** Warm ivory 2-page skeuomorphic Book Spread modal with daily chart, pace forecast, and quote composer. */
export const BookSpreadModal: React.FC<BookSpreadModalProps> = ({
  book,
  visible,
  dailyGoalPages,
  onClose,
  onAddPages,
  onAddQuote,
}) => {
  const { t } = useTranslation();
  const [quoteText, setQuoteText] = useState('');
  const [quotePage, setQuotePage] = useState<number | undefined>(undefined);
  const [isFavorite, setIsFavorite] = useState(false);

  const bookId = book?.id ?? null;
  useEffect(() => {
    setQuoteText('');
    setQuotePage(undefined);
    setIsFavorite(false);
  }, [bookId]);

  if (!book) return null;

  const total = book.totalPages > 0 ? book.totalPages : 1;
  const pct = Math.min(100, Math.round((book.currentPage / total) * 100));
  const remaining = Math.max(0, book.totalPages - book.currentPage);
  const pace = Math.max(5, book.pagesReadToday || dailyGoalPages || 20);
  const daysLeft = remaining === 0 ? 0 : Math.ceil(remaining / pace);

  const syntheticBars = [12, 18, 10, 22, 16, 20, Math.max(4, book.pagesReadToday)];
  const maxBar = Math.max(20, ...syntheticBars);

  const handleSaveQuote = () => {
    const trimmed = quoteText.trim();
    if (!trimmed) return;
    const prefix = isFavorite ? '★ ' : '';
    onAddQuote(book.id, `${prefix}${trimmed}`, quotePage ?? book.currentPage);
    setQuoteText('');
    setQuotePage(undefined);
    setIsFavorite(false);
  };

  return (
    <Modal
      visible={visible}
      footer={null}
      style={{ width: 'min(820px, 94vw)' }}
      onCancel={onClose}
      className={styles.bookModal}
      title={null}
      aria-label={book.title}
      unmountOnExit
    >
      <div className={styles.bookSpread} data-testid='cockpit-book-modal'>
        <div className={styles.bookPageLeft}>
          <div className='text-11px uppercase font-semibold' style={{ color: 'var(--book-ink-muted)' }}>
            {t('ecosystem.lifeCard.cockpit.reading.readingNow', { defaultValue: 'Reading now' })}
          </div>
          <div>
            <h2
              className={`${styles.bookSerif} m-0 text-26px font-bold leading-tight`}
              style={{ color: 'var(--book-ink)' }}
            >
              {book.title}
            </h2>
            <p className='m-0 mt-4px text-13px' style={{ color: 'var(--book-ink-muted)' }}>
              {book.author}
            </p>
          </div>

          <div className='pt-12px' style={{ borderTop: '2px solid var(--book-accent)', flex: '1 1 auto' }}>
            {book.quotes.length > 0 ? (
              <div className='flex flex-col gap-10px'>
                {book.quotes.slice(0, 3).map((q) => (
                  <blockquote
                    key={q.id}
                    className={`${styles.bookSerif} m-0 text-14px italic leading-relaxed`}
                    style={{ color: 'var(--book-ink)' }}
                  >
                    “{q.text}”
                    {q.page != null && (
                      <footer
                        className='text-11px mt-2px'
                        style={{ color: 'var(--book-ink-muted)', fontStyle: 'normal' }}
                      >
                        {t('ecosystem.lifeCard.cockpit.reading.pageNum', {
                          page: q.page,
                          defaultValue: `page ${q.page}`,
                        })}
                      </footer>
                    )}
                  </blockquote>
                ))}
              </div>
            ) : (
              <p className={`${styles.bookSerif} text-13px italic`} style={{ color: 'var(--book-ink-muted)' }}>
                {t('ecosystem.lifeCard.cockpit.reading.noQuotes', {
                  defaultValue: 'Save a favorite line from this chapter on the right page.',
                })}
              </p>
            )}
          </div>
        </div>

        <div className={styles.bookPageRight}>
          <Tabs defaultActiveTab='progress' size='small'>
            <Tabs.TabPane
              key='progress'
              title={t('ecosystem.lifeCard.cockpit.reading.progressTab', { defaultValue: 'Progress' })}
            >
              <div className='flex flex-col gap-12px pt-8px'>
                <div>
                  <div className='text-11px uppercase font-semibold' style={{ color: 'var(--book-ink-muted)' }}>
                    {t('ecosystem.lifeCard.cockpit.reading.whereYouAre', { defaultValue: 'Where you are' })}
                  </div>
                  <div
                    className='text-42px font-extrabold leading-none mt-4px'
                    style={{ color: 'var(--book-accent)', fontVariantNumeric: 'tabular-nums' }}
                  >
                    {pct}%
                  </div>
                  <div className='text-12px mt-4px' style={{ color: 'var(--book-ink-muted)' }}>
                    {t('ecosystem.lifeCard.cockpit.reading.pageOf', {
                      current: book.currentPage,
                      total: book.totalPages,
                      defaultValue: `Page ${book.currentPage} of ${book.totalPages}`,
                    })}
                  </div>
                </div>

                <div className={styles.bookBarChart} aria-hidden='true'>
                  {syntheticBars.map((val, idx) => (
                    <div
                      key={idx}
                      className={styles.bookBar}
                      style={{ height: `${Math.max(10, Math.round((val / maxBar) * 100))}%` }}
                    />
                  ))}
                </div>

                <div className='text-12px' style={{ color: 'var(--book-ink-muted)' }}>
                  {daysLeft === 0
                    ? t('ecosystem.lifeCard.cockpit.reading.finishedMsg', { defaultValue: 'Book finished!' })
                    : t('ecosystem.lifeCard.cockpit.reading.paceForecast', {
                        days: daysLeft,
                        defaultValue: `About ${daysLeft} day(s) left at your pace`,
                      })}
                </div>

                <div className='flex flex-wrap gap-6px'>
                  {[5, 10, 20].map((pages) => (
                    <Button key={pages} size='small' type='outline' onClick={() => onAddPages(book.id, pages)}>
                      +{pages}
                    </Button>
                  ))}
                  <Button
                    size='small'
                    type='primary'
                    className={styles.emberPrimaryBtn}
                    disabled={remaining === 0}
                    onClick={() => onAddPages(book.id, remaining)}
                  >
                    {t('ecosystem.lifeCard.cockpit.reading.finishedBtn', { defaultValue: 'Finished' })}
                  </Button>
                </div>
              </div>
            </Tabs.TabPane>

            <Tabs.TabPane
              key='notes'
              title={t('ecosystem.lifeCard.cockpit.reading.notesTab', { defaultValue: 'Quotes & Notes' })}
            >
              <div className='flex flex-col gap-10px pt-8px'>
                <div className='text-12px font-semibold' style={{ color: 'var(--book-ink)' }}>
                  {t('ecosystem.lifeCard.cockpit.reading.whatStayed', { defaultValue: 'What stayed with you?' })}
                </div>
                <Input.TextArea
                  value={quoteText}
                  rows={4}
                  data-testid='cockpit-book-quote-input'
                  placeholder={t('ecosystem.lifeCard.cockpit.reading.quotePlaceholder', {
                    defaultValue: 'Write a quote or note…',
                  })}
                  onChange={setQuoteText}
                />
                <div className='flex items-center justify-between gap-8px flex-wrap'>
                  <div className='flex items-center gap-8px'>
                    <InputNumber
                      size='small'
                      min={1}
                      max={book.totalPages || 9999}
                      value={quotePage}
                      placeholder={t('ecosystem.lifeCard.cockpit.reading.pagePlaceholder', { defaultValue: 'Page' })}
                      style={{ width: 92 }}
                      onChange={(val) => setQuotePage(typeof val === 'number' ? val : undefined)}
                    />
                    <Button
                      size='small'
                      type={isFavorite ? 'primary' : 'outline'}
                      className={isFavorite ? styles.emberPrimaryBtn : undefined}
                      icon={<Star size={12} />}
                      onClick={() => setIsFavorite((prev) => !prev)}
                    >
                      {t('ecosystem.lifeCard.cockpit.reading.favoriteLine', { defaultValue: 'Favorite line' })}
                    </Button>
                  </div>
                  <Button
                    size='small'
                    type='primary'
                    className={styles.emberPrimaryBtn}
                    data-testid='cockpit-book-quote-save'
                    onClick={handleSaveQuote}
                  >
                    {t('ecosystem.lifeCard.cockpit.reading.saveBtn', { defaultValue: 'Save' })}
                  </Button>
                </div>
                {book.quotes.length > 0 && (
                  <Tag size='small' color='orangered'>
                    {t('ecosystem.lifeCard.cockpit.reading.savedCount', {
                      count: book.quotes.length,
                      defaultValue: `${book.quotes.length} saved`,
                    })}
                  </Tag>
                )}
              </div>
            </Tabs.TabPane>
          </Tabs>
        </div>
      </div>
    </Modal>
  );
};
