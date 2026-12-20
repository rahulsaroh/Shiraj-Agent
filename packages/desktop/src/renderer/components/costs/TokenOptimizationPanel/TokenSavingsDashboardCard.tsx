/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from 'react';
import { Alert, Button, Card, Table, Tag, Typography } from '@arco-design/web-react';
import { Delete } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { formatCost, useCostLedger } from '@/common/costs';
import {
  useTokenOptimization,
  type OptimizationStrategy,
  type StrategySavingsBreakdown,
  type TokenOptimizationEvent,
} from '@/common/costs/optimization';
import { formatTokenCount } from '@/renderer/components/agent/ContextUsageIndicator';
import { formatNumber } from '@/renderer/services/i18n/format';
import styles from './TokenOptimizationPanel.module.css';

const { Text } = Typography;

export const TokenSavingsDashboardCard: React.FC = () => {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language ?? 'en-US';
  const { allTimeSpend } = useCostLedger();
  const { summary, clearHistory } = useTokenOptimization();

  const totalInputAndCache = allTimeSpend.totalInputTokens + allTimeSpend.totalCachedTokens;
  const cacheHitPercent =
    totalInputAndCache > 0 ? Math.round((allTimeSpend.totalCachedTokens / totalInputAndCache) * 1000) / 10 : 0;

  const strategyLabels: Record<OptimizationStrategy, string> = useMemo(
    () => ({
      smart_limit: t('costs.optimization.features.smartLimits.title'),
      rtk_filter: t('costs.optimization.features.rtk.title'),
      duplicate_result: t('costs.optimization.features.duplicateDetection.title'),
      microcompact: t('costs.optimization.features.microcompact.title'),
      context_dedup: t('costs.optimization.features.contextDedup.title'),
      auto_compact: t('costs.optimization.features.autoCompact.title'),
    }),
    [t]
  );

  const strategyRows: StrategySavingsBreakdown[] = useMemo(
    () => Object.values(summary.byStrategy),
    [summary.byStrategy]
  );

  const handleClearSavings = () => {
    clearHistory();
    if (ipcBridge.tokenOptimization?.clearEvents?.invoke) {
      void ipcBridge.tokenOptimization.clearEvents.invoke().catch(() => {});
    }
  };

  return (
    <div className={styles.panel}>
      <Alert type='info' content={t('costs.optimization.measurementDisclaimer')} />

      {/* Section A: Actual Measured Usage (provider-reported counters only) */}
      <Card
        size='small'
        title={t('costs.optimization.actualUsageTitle')}
        extra={<Tag color='arcoblue'>{t('costs.optimization.actualBadge')}</Tag>}
        data-testid='token-opt-actual-usage-card'
      >
        <div className={styles.sectionGrid}>
          <div className={styles.metricCard}>
            <Text type='secondary' className='text-12px'>
              {t('costs.optimization.actualInputTokens')}
            </Text>
            <div className={styles.metricValue}>{formatTokenCount(allTimeSpend.totalInputTokens, locale)}</div>
            <Text type='secondary' className='text-11px'>
              {t('conversation.contextUsage.output')}: {formatTokenCount(allTimeSpend.totalOutputTokens, locale)}
            </Text>
          </div>

          <div className={styles.metricCard}>
            <Text type='secondary' className='text-12px'>
              {t('costs.optimization.actualCachedTokens')}
            </Text>
            <div className={styles.metricValue}>{formatTokenCount(allTimeSpend.totalCachedTokens, locale)}</div>
            <Text type='secondary' className='text-11px'>
              {t('costs.optimization.cacheHitRate', { percent: cacheHitPercent.toFixed(1) })}
            </Text>
          </div>

          <div className={styles.metricCard}>
            <Text type='secondary' className='text-12px'>
              {t('costs.optimization.actualTrackedCost')}
            </Text>
            <div className={styles.metricValue}>{formatCost(allTimeSpend.totalSpend, { locale })}</div>
            <Text type='secondary' className='text-11px'>
              {t('costs.settings.callsRecorded', { count: allTimeSpend.entryCount })}
            </Text>
          </div>
        </div>
      </Card>

      {/* Section B: Estimated Pre-Context Savings (strictly separate from actual billing) */}
      <Card
        size='small'
        title={t('costs.optimization.estimatedSavingsTitle')}
        extra={
          <div className='flex items-center gap-8px'>
            <Tag color='green'>{t('costs.optimization.estimatedBadge')}</Tag>
            <Button
              size='mini'
              type='text'
              status='danger'
              icon={<Delete size={12} />}
              disabled={summary.totalEvents === 0}
              onClick={handleClearSavings}
            >
              {t('costs.optimization.clearLog')}
            </Button>
          </div>
        }
        data-testid='token-opt-estimated-savings-card'
      >
        <div className={styles.sectionGrid}>
          <div className={styles.metricCard}>
            <Text type='secondary' className='text-12px'>
              {t('costs.optimization.totalEstimatedSaved')}
            </Text>
            <div className={styles.metricValueAccent} data-testid='token-opt-total-saved'>
              ≈ {formatTokenCount(summary.estimatedTokensSaved, locale)}
            </div>
            <Text type='secondary' className='text-11px'>
              {t('costs.optimization.eventsCount', { count: summary.totalEvents })}
            </Text>
          </div>

          <div className={styles.metricCard}>
            <Text type='secondary' className='text-12px'>
              {t('costs.optimization.workplaceSavings')}
            </Text>
            <div className={styles.metricValue}>
              ≈ {formatTokenCount(summary.workplaceEstimatedTokensSaved, locale)}
            </div>
            <Text type='secondary' className='text-11px'>
              {t('costs.optimization.eventsCount', { count: summary.workplaceEvents })}
            </Text>
          </div>

          <div className={styles.metricCard}>
            <Text type='secondary' className='text-12px'>
              {t('costs.optimization.organizationSavings')}
            </Text>
            <div className={styles.metricValue}>
              ≈ {formatTokenCount(summary.organizationEstimatedTokensSaved, locale)}
            </div>
            <Text type='secondary' className='text-11px'>
              {t('costs.optimization.eventsCount', { count: summary.organizationEvents })}
            </Text>
          </div>
        </div>

        <div className='mt-14px'>
          <Table
            rowKey='strategy'
            size='small'
            border={false}
            pagination={false}
            data={strategyRows}
            columns={[
              {
                title: t('costs.optimization.colStrategy'),
                dataIndex: 'strategy',
                render: (strategy: OptimizationStrategy) => <Text bold>{strategyLabels[strategy]}</Text>,
              },
              {
                title: t('costs.optimization.colEvents'),
                dataIndex: 'events',
                width: 90,
                render: (val: number) => formatNumber(val, locale),
              },
              {
                title: t('costs.optimization.colCharsReduced'),
                width: 140,
                render: (_: unknown, row: StrategySavingsBreakdown) => {
                  const reduced = Math.max(0, row.originalChars - row.optimizedChars);
                  return reduced > 0 ? formatNumber(reduced, locale) : '—';
                },
              },
              {
                title: t('costs.optimization.colEstimatedSaved'),
                dataIndex: 'estimatedTokensSaved',
                width: 150,
                align: 'right',
                render: (val: number) => (val > 0 ? `≈ ${formatTokenCount(val, locale)}` : '—'),
              },
            ]}
          />
        </div>

        {summary.recentEvents.length > 0 && (
          <div className='mt-14px'>
            <div className={styles.splitHeader}>
              <Text bold className='text-13px'>
                {t('costs.optimization.recentEventsTitle')}
              </Text>
            </div>
            <Table
              rowKey='id'
              size='small'
              border={false}
              pagination={{ pageSize: 5, hideOnSinglePage: true }}
              data={summary.recentEvents}
              columns={[
                {
                  title: t('costs.optimization.colScope'),
                  dataIndex: 'scope',
                  width: 110,
                  render: (scope: TokenOptimizationEvent['scope']) => (
                    <Tag size='small' color={scope === 'organization' ? 'purple' : 'arcoblue'}>
                      {scope === 'organization'
                        ? t('costs.optimization.scopeOrganization')
                        : t('costs.optimization.scopeWorkplace')}
                    </Tag>
                  ),
                },
                {
                  title: t('costs.optimization.colStrategy'),
                  dataIndex: 'strategy',
                  width: 160,
                  render: (strategy: OptimizationStrategy) => strategyLabels[strategy],
                },
                {
                  title: t('costs.optimization.colDetail'),
                  render: (_: unknown, evt: TokenOptimizationEvent) => (
                    <Text type='secondary' className='text-12px'>
                      {[evt.toolName, evt.detail].filter(Boolean).join(' · ') || '—'}
                    </Text>
                  ),
                },
                {
                  title: t('costs.optimization.colEstimatedSaved'),
                  dataIndex: 'estimatedTokensSaved',
                  width: 120,
                  align: 'right',
                  render: (val: number) => (val > 0 ? `≈ ${formatTokenCount(val, locale)}` : '—'),
                },
              ]}
            />
          </div>
        )}
      </Card>
    </div>
  );
};
