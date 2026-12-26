/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Alert, Button, Empty, Message, Radio, Tag } from '@arco-design/web-react';
import { ChartHistogram, Link, Pushpin } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import styles from '../home/OrgHome.module.css';
import { compareSocialChannels } from './phaseAdapters';
import type { SocialChannelSnapshot, SocialRankingMetric } from './types';

type SocialAnalyticsViewProps = {
  snapshots: SocialChannelSnapshot[];
  onPinChannel: (channel: SocialChannelSnapshot) => void;
  onConnectSource?: () => void;
};

export const SocialAnalyticsView: React.FC<SocialAnalyticsViewProps> = ({
  snapshots,
  onPinChannel,
  onConnectSource,
}) => {
  const { t } = useTranslation();
  const [windowDays, setWindowDays] = useState<number>(30);
  const [rankingMetric, setRankingMetric] = useState<SocialRankingMetric>('views');

  const comparison = useMemo(
    () => compareSocialChannels(snapshots, windowDays, rankingMetric),
    [snapshots, windowDays, rankingMetric]
  );

  const hasSnapshots = snapshots.length > 0;

  const handleConnect = () => {
    if (onConnectSource) {
      onConnectSource();
      return;
    }
    Message.info(t('ecosystem.empty.social.description'));
  };

  return (
    <div className='flex flex-col gap-14px w-full min-w-0' data-testid='org-social-analytics-view'>
      <div className={styles.sectionHeader}>
        <div className='flex items-center gap-6px'>
          <ChartHistogram size={15} />
          <h2 className={styles.sectionTitle}>{t('ecosystem.social.title')}</h2>
          <Tag size='small' color={hasSnapshots ? 'green' : 'gray'}>
            {hasSnapshots ? t('ecosystem.provenance.live') : t('ecosystem.provenance.unconnected')}
          </Tag>
        </div>

        {hasSnapshots && (
          <div className='flex items-center gap-8px flex-wrap'>
            <Radio.Group type='button' size='mini' value={windowDays} onChange={(v) => setWindowDays(Number(v))}>
              <Radio value={7}>{t('ecosystem.social.window7d')}</Radio>
              <Radio value={30}>{t('ecosystem.social.window30d')}</Radio>
            </Radio.Group>
            <Radio.Group
              type='button'
              size='mini'
              value={rankingMetric}
              onChange={(v) => setRankingMetric(v as SocialRankingMetric)}
            >
              <Radio value='views'>{t('ecosystem.social.views')}</Radio>
              <Radio value='watchHours'>{t('ecosystem.social.watchHours')}</Radio>
              <Radio value='subscriberDelta'>{t('ecosystem.social.subscribers')}</Radio>
            </Radio.Group>
          </div>
        )}
      </div>

      {!hasSnapshots ? (
        <div className={styles.card} data-testid='org-social-empty-state'>
          <Empty
            description={
              <div className='flex flex-col items-center gap-8px py-8px'>
                <span className='text-14px font-semibold text-t-primary'>{t('ecosystem.empty.social.title')}</span>
                <span className='text-12px text-t-secondary max-w-440px text-center'>
                  {t('ecosystem.empty.social.description')}
                </span>
                <Button type='primary' size='small' icon={<Link size={13} />} onClick={handleConnect}>
                  {t('ecosystem.empty.social.action')}
                </Button>
              </div>
            }
          />
        </div>
      ) : (
        <>
          <Alert
            type='info'
            content={t('ecosystem.social.comparisonHint', {
              metric:
                rankingMetric === 'views'
                  ? t('ecosystem.social.views')
                  : rankingMetric === 'watchHours'
                    ? t('ecosystem.social.watchHours')
                    : t('ecosystem.social.subscribers'),
              days: windowDays,
            })}
          />

          <div className={styles.statRow}>
            <div className={styles.statBox}>
              <span className={styles.muted}>{t('ecosystem.social.combinedViews', { days: windowDays })}</span>
              <span className={styles.statValue}>{comparison.totals.views.toLocaleString()}</span>
            </div>
            <div className={styles.statBox}>
              <span className={styles.muted}>{t('ecosystem.social.watchHoursWindow', { days: windowDays })}</span>
              <span className={styles.statValue}>{comparison.totals.watchHours.toLocaleString()}</span>
            </div>
            <div className={styles.statBox}>
              <span className={styles.muted}>{t('ecosystem.social.subscriberChange', { days: windowDays })}</span>
              <span className={styles.statValue}>+{comparison.totals.subscriberDelta.toLocaleString()}</span>
            </div>
          </div>

          <div className={styles.cardGrid} data-testid='org-social-cards-grid'>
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
                    {t('ecosystem.social.pin')}
                  </Button>
                </div>
                <div className='grid grid-cols-3 gap-8px text-12px'>
                  <div>
                    <div className={styles.muted}>{t('ecosystem.social.views')}</div>
                    <div className='font-semibold tabular-nums'>
                      {ch.views?.toLocaleString() ?? t('ecosystem.empty.social.noMetric')}
                    </div>
                  </div>
                  <div>
                    <div className={styles.muted}>{t('ecosystem.social.watchHours')}</div>
                    <div className='font-semibold tabular-nums'>
                      {ch.watchHours?.toLocaleString() ?? t('ecosystem.empty.social.noMetric')}
                    </div>
                  </div>
                  <div>
                    <div className={styles.muted}>{t('ecosystem.social.subscribers')}</div>
                    <div className='font-semibold tabular-nums'>
                      {ch.subscriberDelta !== null ? `+${ch.subscriberDelta}` : t('ecosystem.empty.social.noMetric')}
                    </div>
                  </div>
                </div>
                <span className='text-11px text-t-secondary'>{ch.recommendation}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
