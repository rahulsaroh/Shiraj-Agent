/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Empty, Message, Radio, Tag } from '@arco-design/web-react';
import { CheckOne, CloseSmall, Mail, Refresh } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import styles from '../home/OrgHome.module.css';
import type { FreelanceMessageItem, InboxFilter } from './types';

type FreelanceInboxViewProps = {
  messages: FreelanceMessageItem[];
  onMarkRead: (id: string, read: boolean) => void;
  onDismiss: (id: string) => void;
  onReprocess: () => number;
};

export const FreelanceInboxView: React.FC<FreelanceInboxViewProps> = ({
  messages,
  onMarkRead,
  onDismiss,
  onReprocess,
}) => {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<InboxFilter>('all');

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

  const handleReprocess = () => {
    const added = onReprocess();
    Message.info(
      added > 0 ? `Ingested ${added} new inbox item(s).` : 'Reprocessed inbox — 0 duplicate notifications created.'
    );
  };

  return (
    <div className='flex flex-col gap-14px' data-testid='org-freelance-inbox-view'>
      <div className={styles.sectionHeader}>
        <div className='flex items-center gap-6px'>
          <Mail size={15} />
          <h2 className={styles.sectionTitle}>
            {t('team.organization.home.inboxTitle', { defaultValue: 'Freelancing inbox' })}
          </h2>
          <Tag size='small' color='orange'>
            Sanitized fixture
          </Tag>
        </div>

        <div className='flex items-center gap-8px flex-wrap'>
          <Radio.Group type='button' size='mini' value={filter} onChange={(v) => setFilter(v as InboxFilter)}>
            <Radio value='all'>All</Radio>
            <Radio value='unread'>Unread</Radio>
            <Radio value='inquiry'>Inquiries</Radio>
            <Radio value='reply'>Replies</Radio>
          </Radio.Group>
          <Button size='mini' type='outline' icon={<Refresh size={12} />} onClick={handleReprocess}>
            Test reprocess
          </Button>
        </div>
      </div>

      {threads.length === 0 ? (
        <div className={styles.card}>
          <Empty description='No marketplace messages match this filter.' />
        </div>
      ) : (
        <div className='flex flex-col gap-10px'>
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
                        Unread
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
                      {latest.read ? 'Mark unread' : 'Mark read'}
                    </Button>
                    <Button
                      size='mini'
                      type='text'
                      icon={<CloseSmall size={12} />}
                      onClick={() => onDismiss(latest.id)}
                    >
                      Dismiss
                    </Button>
                  </div>
                </div>
                <span className='text-12px text-t-secondary'>
                  {latest.senderName} ({latest.accountLabel}) · {items.length} message(s) in thread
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
