/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Input, InputNumber, Modal, Progress, Tag } from '@arco-design/web-react';
import { BookOpen, Plus } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { LifeBookItem } from '@/common/lifeos/lifeCockpitTypes';
import { BookSpreadModal } from '../reading/BookSpreadModal';
import styles from '../Cockpit.module.css';

export type ReadingSectionViewProps = {
  books: LifeBookItem[];
  dailyGoalPages: number;
  onAddPages: (bookId: string, pages: number) => void;
  onAddQuote: (bookId: string, text: string, page?: number) => void;
  onAddBook: (input: Omit<LifeBookItem, 'id' | 'quotes' | 'pagesReadToday' | 'updatedAt'>) => void;
};

/** Book shelf, active book tracker, 2-page spread modal, and add-book flow. */
export const ReadingSectionView: React.FC<ReadingSectionViewProps> = ({
  books,
  dailyGoalPages,
  onAddPages,
  onAddQuote,
  onAddBook,
}) => {
  const { t } = useTranslation();
  const [spreadBookId, setSpreadBookId] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [totalPages, setTotalPages] = useState<number>(300);

  const spreadBook = spreadBookId ? (books.find((b) => b.id === spreadBookId) ?? null) : null;

  const handleCreateBook = () => {
    if (!title.trim()) return;
    onAddBook({
      title: title.trim(),
      author: author.trim() || t('ecosystem.lifeCard.cockpit.reading.unknownAuthor', { defaultValue: 'Unknown' }),
      currentPage: 0,
      totalPages: Math.max(1, totalPages || 250),
      status: 'reading',
    });
    setTitle('');
    setAuthor('');
    setTotalPages(300);
    setAddModalOpen(false);
  };

  return (
    <div className={styles.viewStack} data-testid='cockpit-reading-view'>
      <div className={styles.cardHeader}>
        <div>
          <h1 className={styles.greetingHeading}>
            {t('ecosystem.lifeCard.cockpit.reading.shelfTitle', { defaultValue: 'Reading Shelf' })}
          </h1>
          <span className={styles.cardMeta}>
            {t('ecosystem.lifeCard.cockpit.reading.goalMeta', {
              goal: dailyGoalPages,
              defaultValue: `Daily target: ${dailyGoalPages} pages`,
            })}
          </span>
        </div>
        <Button type='primary' size='small' icon={<Plus size={13} />} onClick={() => setAddModalOpen(true)}>
          {t('ecosystem.lifeCard.cockpit.reading.addBookBtn', { defaultValue: 'Add book' })}
        </Button>
      </div>

      <div className={styles.threeColGrid}>
        {books.map((book) => {
          const pct = Math.min(100, Math.round((book.currentPage / Math.max(1, book.totalPages)) * 100));
          return (
            <div key={book.id} className={styles.glassCard}>
              <div className={styles.cardHeader}>
                <Tag size='small' color={book.status === 'finished' ? 'green' : 'orangered'}>
                  {book.status}
                </Tag>
                <span className={styles.cardMeta}>{pct}%</span>
              </div>
              <div className='text-15px font-bold'>{book.title}</div>
              <div className={styles.cardMeta}>{book.author}</div>
              <Progress
                percent={pct}
                showText={false}
                strokeWidth={5}
                color='#ff7a2b'
                trailColor='var(--cockpit-track)'
              />
              <div className={styles.cardMeta}>
                {t('ecosystem.lifeCard.cockpit.reading.pageOf', {
                  current: book.currentPage,
                  total: book.totalPages,
                  defaultValue: `Page ${book.currentPage} of ${book.totalPages}`,
                })}
              </div>
              <div className='flex flex-wrap gap-6px mt-auto'>
                {[5, 10, 20].map((pages) => (
                  <Button key={pages} size='mini' type='outline' onClick={() => onAddPages(book.id, pages)}>
                    +{pages}
                  </Button>
                ))}
                <Button
                  size='mini'
                  type='primary'
                  icon={<BookOpen size={12} />}
                  onClick={() => setSpreadBookId(book.id)}
                >
                  {t('ecosystem.lifeCard.cockpit.reading.openSpread', { defaultValue: 'Open' })}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      <BookSpreadModal
        book={spreadBook}
        visible={Boolean(spreadBook)}
        dailyGoalPages={dailyGoalPages}
        onClose={() => setSpreadBookId(null)}
        onAddPages={onAddPages}
        onAddQuote={onAddQuote}
      />

      <Modal
        visible={addModalOpen}
        title={t('ecosystem.lifeCard.cockpit.reading.addBookTitle', { defaultValue: 'Add a book' })}
        onCancel={() => setAddModalOpen(false)}
        onOk={handleCreateBook}
      >
        <div className='flex flex-col gap-10px'>
          <Input
            value={title}
            placeholder={t('ecosystem.lifeCard.cockpit.reading.bookTitlePlaceholder', { defaultValue: 'Book title' })}
            onChange={setTitle}
          />
          <Input
            value={author}
            placeholder={t('ecosystem.lifeCard.cockpit.reading.bookAuthorPlaceholder', { defaultValue: 'Author' })}
            onChange={setAuthor}
          />
          <InputNumber
            min={1}
            value={totalPages}
            placeholder={t('ecosystem.lifeCard.cockpit.reading.totalPagesPlaceholder', { defaultValue: 'Total pages' })}
            onChange={(val) => setTotalPages(typeof val === 'number' ? val : 300)}
          />
        </div>
      </Modal>
    </div>
  );
};
