/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Empty, Message, Radio, Tag } from '@arco-design/web-react';
import { CheckOne, CloseSmall, Link, Mail, Refresh } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import styles from '../home/OrgHome.module.css';
import type { FreelanceMessageItem, InboxFilter } from './types';

type FreelanceInboxViewProps = {
  messages: FreelanceMessageItem[];
  onMarkRead: (id: string, read: boolean) => void;
  onDismiss: (id: string) => void;
  onReprocess: () => number;
  onConnectSource?: () => void;
};

export const FreelanceInboxView: React.FC<FreelanceInboxViewProps> = ({
  messages,
  onMarkRead,
  onDismiss,
  onReprocess,
  onConnectSource,
}) => {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<InboxFilter>('all');

  const hasAnyMessages = messages.some((msg) => !msg.dismissed);

  const threads = useMemo(() => {
    const visible = messages.filter((msg) => {
      if (msg.dismissed) return false;
      if (filter === 'unread') return !msg.read;
      if (filter === 'inquiry') return msg.kind === 'inquiry';
      if (filter === 'reply') return msg.kind === 'reply';
      return true;
    });

    const grouped = new Map<string, FreelanceMessageItem[]>();
    for (const msg of visible) {
      const list = grouped.get(msg.threadId) ?? [];
      list.push(msg);
      grouped.set(msg.threadId, list);
    }

    return Array.from(grouped.entries()).map(([threadId, items]) => ({
      threadId,
      items: items.toSorted((a, b) => b.timestamp - a.timestamp),
      latest: items[0],
    }));
  }, [messages, filter]);

  const handleRefresh = () => {
    const added = onReprocess();
    Message.info(
      added > 0 ? t('ecosystem.companion.inboxRefreshed', { count: added }) : t('ecosystem.companion.inboxNoChanges')
    );
  };

  const handleConnect = () => {
    if (onConnectSource) {
      onConnectSource();
      return;
    }
    Message.info(t('ecosystem.empty.freelance.description'));
  };

  return (
    <div className='flex flex-col gap-14px w-full min-w-0' data-testid='org-freelance-inbox-view'>
      <div className={styles.sectionHeader}>
        <div className='flex items-center gap-6px'>
          <Mail size={15} />
          <h2 className={styles.sectionTitle}>{t('ecosystem.freelance.title')}</h2>
          <Tag size='small' color={hasAnyMessages ? 'green' : 'gray'}>
            {hasAnyMessages ? t('ecosystem.provenance.live') : t('ecosystem.provenance.unconnected')}
          </Tag>
        </div>

        <div className='flex items-center gap-8px flex-wrap'>
          {hasAnyMessages && (
            <Radio.Group type='button' size='mini' value={filter} onChange={(v) => setFilter(v as InboxFilter)}>
              <Radio value='all'>{t('ecosystem.freelance.all')}</Radio>
              <Radio value='unread'>{t('ecosystem.freelance.unread')}</Radio>
              <Radio value='inquiry'>{t('ecosystem.freelance.inquiries')}</Radio>
              <Radio value='reply'>{t('ecosystem.freelance.replies')}</Radio>
            </Radio.Group>
          )}
          <Button size='mini' type='outline' icon={<Refresh size={12} />} onClick={handleRefresh}>
            {t('ecosystem.freelance.syncInbox')}
          </Button>
        </div>
      </div>

      {!hasAnyMessages ? (
        <div className={styles.card} data-testid='org-freelance-empty-state'>
          <Empty
            description={
              <div className='flex flex-col items-center gap-8px py-8px'>
                <span className='text-14px font-semibold text-t-primary'>{t('ecosystem.empty.freelance.title')}</span>
                <span className='text-12px text-t-secondary max-w-440px text-center'>
                  {t('ecosystem.empty.freelance.description')}
                </span>
                <Button type='primary' size='small' icon={<Link size={13} />} onClick={handleConnect}>
                  {t('ecosystem.empty.freelance.action')}
                </Button>
              </div>
            }
          />
        </div>
      ) : threads.length === 0 ? (
        <div className={styles.card}>
          <Empty description={t('ecosystem.empty.freelance.filteredEmpty')} />
        </div>
      ) : (
        <div className={styles.threadGrid} data-testid='org-freelance-threads-grid'>
          {threads.map(({ threadId, items }) => {
            const latest = items[0];
            return (
              <div key={threadId} className={styles.card}>
                <div className={styles.sectionHeader}>
                  <div className='flex items-center gap-6px min-w-0 flex-wrap'>
                    <Tag size='small' color={latest.platform === 'upwork' ? 'green' : 'arcoblue'}>
                      {latest.platform}
                    </Tag>
                    <Tag size='small' color={latest.kind === 'inquiry' ? 'purple' : 'gray'}>
                      {latest.kind}
                    </Tag>
                    <span className='text-13px font-semibold text-t-primary truncate'>{latest.subject}</span>
                    {!latest.read && (
                      <Tag size='small' color='red'>
                        {t('ecosystem.freelance.unreadTag')}
                      </Tag>
                    )}
                  </div>
                  <div className='flex items-center gap-4px shrink-0'>
                    <Button
                      size='mini'
                      type='text'
                      icon={<CheckOne size={12} />}
                      onClick={() => onMarkRead(latest.id, !latest.read)}
                    >
                      {latest.read ? t('ecosystem.freelance.markUnread') : t('ecosystem.freelance.markRead')}
                    </Button>
                    <Button
                      size='mini'
                      type='text'
                      icon={<CloseSmall size={12} />}
                      onClick={() => onDismiss(latest.id)}
                    >
                      {t('ecosystem.freelance.dismiss')}
                    </Button>
                  </div>
                </div>
                <span className='text-12px text-t-secondary'>
                  {latest.senderName} ({latest.accountLabel}) ·{' '}
                  {t('ecosystem.freelance.threadCount', { count: items.length })}
                </span>
                <span className='text-12px text-t-primary'>{latest.snippet}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
