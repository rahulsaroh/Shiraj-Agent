/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Alert, Button, Radio, Tag } from '@arco-design/web-react';
import { ChartHistogram, Pushpin } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import styles from '../home/OrgHome.module.css';
import { compareSocialChannels } from './phaseAdapters';
import type { SocialChannelSnapshot, SocialRankingMetric } from './types';

type SocialAnalyticsViewProps = {
  snapshots: SocialChannelSnapshot[];
  onPinChannel: (channel: SocialChannelSnapshot) => void;
};

export const SocialAnalyticsView: React.FC<SocialAnalyticsViewProps> = ({ snapshots, onPinChannel }) => {
  const { t } = useTranslation();
  const [windowDays, setWindowDays] = useState<number>(30);
  const [rankingMetric, setRankingMetric] = useState<SocialRankingMetric>('views');

  const comparison = useMemo(
    () => compareSocialChannels(snapshots, windowDays, rankingMetric),
    [snapshots, windowDays, rankingMetric]
  );

  return (
    <div className='flex flex-col gap-14px' data-testid='org-social-analytics-view'>
      <div className={styles.sectionHeader}>
        <div className='flex items-center gap-6px'>
          <ChartHistogram size={15} />
          <h2 className={styles.sectionTitle}>
            {t('team.organization.home.socialTitle', { defaultValue: 'YouTube & social channel comparison' })}
          </h2>
          <Tag size='small' color='orange'>
            Sanitized fixture
          </Tag>
        </div>

        <div className='flex items-center gap-8px flex-wrap'>
          <Radio.Group type='button' size='mini' value={windowDays} onChange={(v) => setWindowDays(Number(v))}>
            <Radio value={7}>7d</Radio>
            <Radio value={30}>30d</Radio>
          </Radio.Group>
          <Radio.Group
            type='button'
            size='mini'
            value={rankingMetric}
            onChange={(v) => setRankingMetric(v as SocialRankingMetric)}
          >
            <Radio value='views'>Views</Radio>
            <Radio value='watchHours'>Watch hrs</Radio>
            <Radio value='subscriberDelta'>Subscribers</Radio>
          </Radio.Group>
        </div>
      </div>

      <Alert
        type='info'
        content={`Ranked across your connected channels by ${rankingMetric} over equal ${windowDays}-day windows (not a universal YouTube search ranking). Connect live YouTube Analytics OAuth to replace sample metrics.`}
      />

      <div className={styles.statRow}>
        <div className={styles.statBox}>
          <span className={styles.muted}>Combined views ({windowDays}d)</span>
          <span className={styles.statValue}>{comparison.totals.views.toLocaleString()}</span>
        </div>
        <div className={styles.statBox}>
          <span className={styles.muted}>Watch hours ({windowDays}d)</span>
          <span className={styles.statValue}>{comparison.totals.watchHours.toLocaleString()}</span>
        </div>
        <div className={styles.statBox}>
          <span className={styles.muted}>Subscriber change ({windowDays}d)</span>
          <span className={styles.statValue}>+{comparison.totals.subscriberDelta.toLocaleString()}</span>
        </div>
      </div>

      <div className={styles.cardGrid}>
        {comparison.ranked.map((ch) => (
          <div key={`${ch.accountId}:${ch.channelId}`} className={styles.card}>
            <div className={styles.sectionHeader}>
              <div className='flex items-center gap-6px min-w-0'>
                <Tag size='small' color='arcoblue'>
                  #{ch.rank}
                </Tag>
                <span className='text-13px font-semibold text-t-primary truncate'>{ch.channelName}</span>
              </div>
              <Button size='mini' type='text' icon={<Pushpin size={12} />} onClick={() => onPinChannel(ch)}>
                Pin
              </Button>
            </div>
            <div className='grid grid-cols-3 gap-8px text-12px'>
              <div>
                <div className={styles.muted}>Views</div>
                <div className='font-semibold tabular-nums'>{ch.views?.toLocaleString() ?? 'N/A'}</div>
              </div>
              <div>
                <div className={styles.muted}>Watch hrs</div>
                <div className='font-semibold tabular-nums'>{ch.watchHours?.toLocaleString() ?? 'N/A'}</div>
              </div>
              <div>
                <div className={styles.muted}>Subs</div>
                <div className='font-semibold tabular-nums'>
                  {ch.subscriberDelta !== null ? `+${ch.subscriberDelta}` : 'N/A'}
                </div>
              </div>
            </div>
            <span className='text-11px text-t-secondary'>{ch.recommendation}</span>
          </div>
        ))}
      </div>
    </div>
  );
};
