/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Button, Card, Empty, Radio, Switch, Tag } from '@arco-design/web-react';
import { Calendar, Refresh, Shield, TrendingUp, VideoTwo } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { calculatePaceVelocityGauge, type PaceVelocityGaugeMetrics } from '@/common/ecosystem';
import type {
  AutonomyPolicy,
  EcoContentItem,
  EcoSocialChannel,
  EcoSocialMetricSnapshot,
} from '@/common/ecosystem/types';
import { DualOverlayChart } from '../charts/DualOverlayChart';
import { MetricCardShell, type MetricTimeframe } from '../charts/MetricCardShell';
import { PaceVelocityGauge } from '../charts/PaceVelocityGauge';
import { timeframeToDays } from '../charts/timeframeUtils';
import { useSocialGrowth } from '../store';
import { useLifeLayoutStore } from '../store/useLifeLayoutStore';
import hubStyles from '../EcosystemHub.module.css';

type ChannelSummaryShape = {
  channel: EcoSocialChannel;
  latestSnapshot: EcoSocialMetricSnapshot | null;
  scheduledCount: number;
  publishedCount: number;
  paceGauge: PaceVelocityGaugeMetrics;
};

type SocialSummaryShape = {
  channels: ChannelSummaryShape[];
  combinedPaceGauge: PaceVelocityGaugeMetrics;
  totalViews: number;
  totalSubscribers: number;
  totalVideosPosted: number;
  contentItems: EcoContentItem[];
};

type PlatformFilter = 'all' | 'youtube' | 'instagram';

export const SocialGrowthDashboard: React.FC = () => {
  const { t } = useTranslation();
  const { layout: lifeLayout, applyCommand: applyLifeCommand } = useLifeLayoutStore();
  const timeframe: MetricTimeframe = lifeLayout.timeframe;
  const setTimeframe = useCallback(
    (next: MetricTimeframe) => {
      applyLifeCommand({ op: 'set_timeframe', timeframe: next }, 'user');
    },
    [applyLifeCommand]
  );
  const [filter, setFilter] = useState<PlatformFilter>('all');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [syncingFiles, setSyncingFiles] = useState(false);
  const [policyFeedback, setPolicyFeedback] = useState<string | null>(null);

  const { data, setChannelAutonomyPolicy, syncLifeMetricsFiles } = useSocialGrowth({
    windowDays: timeframeToDays(timeframe),
  });

  const summary = data as SocialSummaryShape | null;
  const allChannels = useMemo(() => summary?.channels ?? [], [summary]);
  const filteredChannels = useMemo(
    () => (filter === 'all' ? allChannels : allChannels.filter((c) => c.channel.platform === filter)),
    [allChannels, filter]
  );

  const filteredContent = useMemo(() => {
    const items = summary?.contentItems ?? [];
    return filter === 'all' ? items : items.filter((item) => item.platform === filter);
  }, [summary, filter]);

  const activeGauge: PaceVelocityGaugeMetrics = useMemo(() => {
    if (filter === 'all' && summary?.combinedPaceGauge) return summary.combinedPaceGauge;
    const totalPosted = filteredChannels.reduce((acc, c) => acc + c.paceGauge.current, 0);
    const totalTarget = Math.max(
      12,
      filteredChannels.reduce((acc, c) => acc + c.paceGauge.target, 0)
    );
    return calculatePaceVelocityGauge({
      current: totalPosted,
      target: totalTarget,
      elapsedDays: Math.min(timeframeToDays(timeframe), 15),
      totalDays: timeframeToDays(timeframe),
    });
  }, [filter, summary, filteredChannels, timeframe]);

  const chartData = useMemo(() => {
    const labels = filteredChannels.map((c) => c.channel.displayName);
    const views = filteredChannels.map((c) => c.latestSnapshot?.views ?? 0);
    const posted = filteredChannels.map((c) => c.latestSnapshot?.videosPosted ?? c.publishedCount);
    return { labels, views, posted };
  }, [filteredChannels]);

  const handleAutonomyToggle = async (channel: EcoSocialChannel, enableAuto: boolean): Promise<void> => {
    setTogglingId(channel.id);
    setPolicyFeedback(null);
    const nextPolicy: AutonomyPolicy = enableAuto ? 'auto_after_verified' : 'approval_required';
    try {
      const verifiedAccount = channel.status === 'live';
      const res = await setChannelAutonomyPolicy(channel.id, nextPolicy, verifiedAccount);
      if (!res.success) {
        setPolicyFeedback('error' in res ? res.error : 'Failed to update autonomy policy.');
      }
    } finally {
      setTogglingId(null);
    }
  };

  const handleSyncChannels = async (): Promise<void> => {
    setSyncingFiles(true);
    setPolicyFeedback(null);
    try {
      const res = await syncLifeMetricsFiles();
      if (!res.success) {
        setPolicyFeedback('error' in res ? res.error : 'Failed to sync channel metrics.');
      } else if (res.data.channelsSynced === 0) {
        setPolicyFeedback('No life_metrics.json files found in project folders yet.');
      }
    } finally {
      setSyncingFiles(false);
    }
  };

  const hasLiveChannel = filteredChannels.some((c) => c.channel.status === 'live');
  const latestLagDate = filteredChannels.find((c) => c.latestSnapshot?.analyticsAsOf)?.latestSnapshot?.analyticsAsOf;

  return (
    <div className={`flex flex-col gap-4 ${hubStyles.viewRoot}`}>
      {/* Header + Entity Filter Chips */}
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex items-center gap-2'>
          <VideoTwo size={18} className='text-primary' />
          <div>
            <h2 className='text-base font-bold text-t-primary m-0'>
              {t('ecosystem.social.title', { defaultValue: 'YouTube & Instagram Growth' })}
            </h2>
            <p className='text-xs text-t-secondary m-0'>
              {t('ecosystem.social.subtitle', {
                defaultValue: 'Multi-channel publishing pace, views velocity, and graduated publishing autonomy.',
              })}
            </p>
          </div>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <Button
            size='small'
            type='outline'
            icon={<Refresh size={13} />}
            loading={syncingFiles}
            onClick={() => void handleSyncChannels()}
          >
            {t('ecosystem.social.syncChannels', { defaultValue: 'Sync Channels' })}
          </Button>
          <Radio.Group type='button' size='small' value={filter} onChange={(val: PlatformFilter) => setFilter(val)}>
            <Radio value='all'>{t('ecosystem.social.filterAll', { defaultValue: 'All' })}</Radio>
            <Radio value='youtube'>{t('ecosystem.social.filterYoutube', { defaultValue: 'YouTube Channels' })}</Radio>
            <Radio value='instagram'>{t('ecosystem.social.filterInstagram', { defaultValue: 'Instagram' })}</Radio>
          </Radio.Group>
        </div>
      </div>

      {/* Graduated Autonomy Safety Notice */}
      <Alert
        type='info'
        icon={<Shield size={14} />}
        content={t('ecosystem.social.graduatedAutonomyNotice', {
          defaultValue:
            'Graduated Autonomy Guardrail: New channels default to Approval Required (private draft). Auto-Publish after Verification unlocks only for live verified channels and always enforces preview-binding hashes and the $5/night cap.',
        })}
      />

      {policyFeedback && (
        <Alert type='warning' content={policyFeedback} closable onClose={() => setPolicyFeedback(null)} />
      )}

      {/* Pace Velocity Gauge + Dual Overlay Trend */}
      <div className={hubStyles.fluidSplit48}>
        <MetricCardShell
          title={t('ecosystem.social.paceTitle', { defaultValue: 'Publishing Pace Velocity' })}
          icon={<TrendingUp size={15} />}
          timeframe={timeframe}
          onCycleTimeframe={setTimeframe}
          verdict={t('ecosystem.social.paceVerdict', {
            defaultValue: `${summary?.totalVideosPosted ?? 0} videos/posts shipped · ${(summary?.totalViews ?? 0).toLocaleString()} views across ${filteredChannels.length} channels.`,
          })}
          provenance={{
            sourceLabel: 'YouTube Data v3 & Meta Graph v22',
            status: hasLiveChannel ? 'live' : 'unconnected',
            freshnessLabel: latestLagDate ? `Analytics as of ${latestLagDate}` : undefined,
          }}
        >
          <PaceVelocityGauge
            variant='pace'
            metrics={activeGauge}
            label={t('ecosystem.social.monthlyPace', { defaultValue: 'Output Pace' })}
            unit={t('ecosystem.social.postsUnit', { defaultValue: 'posts' })}
          />
        </MetricCardShell>

        <MetricCardShell
          title={t('ecosystem.social.viewsTrendTitle', { defaultValue: 'Channel Output vs. Views Overlay' })}
          icon={<VideoTwo size={15} />}
          timeframe={timeframe}
          onCycleTimeframe={setTimeframe}
          provenance={{
            sourceLabel: 'Multi-Channel Analytics Snapshot',
            status: hasLiveChannel ? 'live' : 'unconnected',
          }}
        >
          <DualOverlayChart
            labels={chartData.labels}
            barSeries={{
              name: t('ecosystem.social.postedSeries', { defaultValue: 'Videos / Posts' }),
              data: chartData.posted,
            }}
            lineSeries={{
              name: t('ecosystem.social.viewsSeries', { defaultValue: 'Views' }),
              data: chartData.views,
            }}
            goalTarget={{
              label: t('ecosystem.social.targetLabel', { defaultValue: 'Target' }),
              value: 12,
            }}
            ariaLabel='Channel videos posted and views dual overlay chart'
          />
        </MetricCardShell>
      </div>

      {/* Per-Channel Cards with Graduated Autonomy Toggle */}
      <div className={hubStyles.fluidWideCardGrid}>
        {filteredChannels.length === 0 ? (
          <Card bordered className='rounded-xl bg-1 border-b-light col-span-full'>
            <Empty
              description={t('ecosystem.social.noChannels', {
                defaultValue: 'Connect YouTube or Instagram in the Connectors Hub to track channels here.',
              })}
            />
          </Card>
        ) : (
          filteredChannels.map((item) => {
            const { channel, latestSnapshot, scheduledCount, publishedCount } = item;
            const isAuto = channel.autonomyPolicy === 'auto_after_verified';
            const totalPosted = Math.max(latestSnapshot?.videosPosted ?? 0, publishedCount);
            return (
              <MetricCardShell
                key={channel.id}
                title={`${channel.displayName}${channel.handle ? ` (${channel.handle})` : ''}`}
                headerExtra={
                  <Tag size='small' color={channel.platform === 'youtube' ? 'red' : 'magenta'}>
                    {channel.platform}
                  </Tag>
                }
                provenance={{
                  sourceLabel: channel.platform === 'youtube' ? 'YouTube API v3' : 'Instagram Graph v22',
                  status: channel.status,
                  freshnessLabel: latestSnapshot?.analyticsAsOf
                    ? `Data as of ${latestSnapshot.analyticsAsOf}`
                    : undefined,
                }}
              >
                <div className='flex flex-col gap-3'>
                  <div
                    className={`${hubStyles.fluidMiniStatsGrid} text-center bg-2 p-2 rounded-lg border border-b-light`}
                  >
                    <div>
                      <div className='text-[11px] text-t-tertiary'>Views</div>
                      <div className='text-xs font-semibold text-t-primary'>
                        {(latestSnapshot?.views ?? 0).toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className='text-[11px] text-t-tertiary'>Comments</div>
                      <div className='text-xs font-semibold text-t-primary'>
                        {(latestSnapshot?.comments ?? 0).toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className='text-[11px] text-t-tertiary'>
                        {t('ecosystem.social.postedTotal', { defaultValue: 'Posted' })}
                      </div>
                      <div className='text-xs font-semibold text-t-primary'>{totalPosted}</div>
                      {publishedCount > 0 && publishedCount !== totalPosted && (
                        <div className='text-[10px] text-t-tertiary'>
                          {t('ecosystem.social.trackedShort', {
                            defaultValue: `${publishedCount} tracked`,
                            count: publishedCount,
                          })}
                        </div>
                      )}
                    </div>
                    <div>
                      <div className='text-[11px] text-t-tertiary'>Scheduled</div>
                      <div className='text-xs font-semibold text-t-primary'>{scheduledCount}</div>
                    </div>
                  </div>

                  <div className='flex items-center justify-between gap-2 pt-1'>
                    <div className='flex flex-col'>
                      <span className='text-xs font-medium text-t-primary'>
                        {isAuto
                          ? t('ecosystem.social.autoAfterVerified', {
                              defaultValue: 'Auto-Publish after Verification',
                            })
                          : t('ecosystem.social.approvalRequired', { defaultValue: 'Approval Required (Draft First)' })}
                      </span>
                      <span className='text-[11px] text-t-tertiary'>
                        {t('ecosystem.social.autonomySubtext', {
                          defaultValue: 'Requires live verified channel + preview hash + nightly cap',
                        })}
                      </span>
                    </div>
                    <Switch
                      size='small'
                      checked={isAuto}
                      loading={togglingId === channel.id}
                      aria-label={`Autonomy policy for ${channel.displayName}`}
                      onChange={(checked) => void handleAutonomyToggle(channel, checked)}
                    />
                  </div>
                </div>
              </MetricCardShell>
            );
          })
        )}
      </div>

      {/* Scheduled & In-Pipeline Content Queue */}
      <MetricCardShell
        title={t('ecosystem.social.scheduleHeading', { defaultValue: 'Content Production & Schedule Queue' })}
        icon={<Calendar size={15} />}
        provenance={{
          sourceLabel: 'SQLite Content Pipeline',
          status: filteredContent.length > 0 ? 'live' : 'unconnected',
        }}
      >
        {filteredContent.length === 0 ? (
          <Empty
            description={t('ecosystem.social.noScheduledContent', {
              defaultValue: 'No scheduled videos or reels queued yet.',
            })}
          />
        ) : (
          <div className='flex flex-col gap-2'>
            {filteredContent.slice(0, 8).map((item) => (
              <div
                key={item.id}
                className='flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-2 border border-b-light'
              >
                <div className='flex flex-col min-w-0'>
                  <span className='text-xs font-semibold text-t-primary truncate'>{item.title}</span>
                  <span className='text-[11px] text-t-tertiary'>
                    {item.channelName} · {item.format.replace('_', ' ')}
                    {item.autoGenerated ? ' · Overnight AI Draft' : ''}
                  </span>
                </div>
                <div className='flex items-center gap-1.5'>
                  <Tag size='small' color={item.stage === 'published' ? 'green' : 'arcoblue'}>
                    {item.stage}
                  </Tag>
                  <Tag size='small' color={item.autonomyPolicy === 'auto_after_verified' ? 'green' : 'orangered'}>
                    {item.autonomyPolicy === 'auto_after_verified' ? 'Auto Verified' : 'Approval Gate'}
                  </Tag>
                </div>
              </div>
            ))}
          </div>
        )}
      </MetricCardShell>
    </div>
  );
};
