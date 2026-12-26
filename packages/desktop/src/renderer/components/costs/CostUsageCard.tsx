/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from 'react';
import { Alert, Button, Empty, Progress, Tag, Tooltip } from '@arco-design/web-react';
import { BuildingOne, Home, Layers, Wallet } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  formatCost,
  type CostAggregationTotals,
  type CostDateRange,
  type CostPeriodPreset,
  type CostSummaryResult,
  type CostUsageScope,
} from '@/common/costs';
import { formatTokenCount } from '@/renderer/components/agent/ContextUsageIndicator';
import { formatNumber } from '@/renderer/services/i18n/format';
import { CostPeriodSelector } from './CostPeriodSelector';
import styles from './CostUsageCard.module.css';

export type CostUsageCardProps = {
  /** 'organization' in Organization mode; 'all' in Settings (renders Org + Workplace + Combined breakdown). */
  scope: CostUsageScope;
  preset: CostPeriodPreset;
  onPresetChange: (preset: CostPeriodPreset) => void;
  customRange: CostDateRange;
  onCustomRangeChange: (range: CostDateRange) => void;
  summary: CostSummaryResult;
  range?: CostDateRange;
  rangeError?: string | null;
  error?: string | null;
  loading?: boolean;
  onRefresh?: () => void;
  /** Render the built-in spend trend + top models panels inside this card (used in Settings). */
  showBreakdownCharts?: boolean;
  /** Optional selected-day indicator + reset callback (used when embedded inside CostDashboard). */
  activeDayLabel?: string | null;
  onResetActiveDay?: () => void;
  testId?: string;
};

type TrendBucket = {
  key: number;
  label: string;
  tooltipLabel: string;
  amount: number;
  tokens: number;
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function formatSpendValue(totals: CostAggregationTotals, locale: string): string {
  if (totals.entryCount > 0 && totals.unknownCount === totals.entryCount) {
    return '—';
  }
  const formatted = formatCost(totals.totalSpend, { currency: 'USD', locale });
  return totals.unknownCount > 0 ? `~${formatted}*` : `~${formatted}`;
}

function formatRangeBadge(range: CostDateRange | undefined, locale: string): string | null {
  if (!range || (range.startMs === null && range.endMs === null)) return null;
  const opts: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  };
  const startLabel = range.startMs !== null ? new Date(range.startMs).toLocaleString(locale, opts) : '…';
  const endLabel = range.endMs !== null ? new Date(range.endMs).toLocaleString(locale, opts) : '…';
  return `${startLabel} – ${endLabel}`;
}

function buildTrendBuckets(
  summary: CostSummaryResult,
  range: CostDateRange | undefined,
  locale: string
): TrendBucket[] {
  const now = Date.now();
  const effectiveEnd = range?.endMs ?? now;
  const effectiveStart = range?.startMs ?? effectiveEnd - 6 * DAY_MS;
  const spanMs = Math.max(0, effectiveEnd - effectiveStart);

  if (spanMs > 0 && spanMs <= 48 * HOUR_MS) {
    const startHour = Math.floor(effectiveStart / HOUR_MS) * HOUR_MS;
    const endHour = Math.floor(effectiveEnd / HOUR_MS) * HOUR_MS;
    const count = Math.max(1, Math.min(48, Math.floor((endHour - startHour) / HOUR_MS) + 1));
    const stepMs = Math.max(HOUR_MS, Math.ceil((endHour - startHour + HOUR_MS) / count));
    const buckets: TrendBucket[] = Array.from({ length: count }, (_, idx) => {
      const ts = startHour + idx * stepMs;
      const d = new Date(ts);
      return {
        key: ts,
        label: count <= 12 || idx % 4 === 0 || idx === count - 1 ? `${d.getHours()}:00` : '',
        tooltipLabel: d.toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
        amount: 0,
        tokens: 0,
      };
    });
    for (const entry of summary.entries) {
      if (entry.created_at < startHour) continue;
      const idx = Math.min(buckets.length - 1, Math.floor((entry.created_at - startHour) / stepMs));
      if (idx >= 0) {
        buckets[idx].amount += entry.estimated_cost ?? 0;
        buckets[idx].tokens +=
          (entry.input_tokens ?? 0) +
          (entry.output_tokens ?? 0) +
          (entry.cached_read_tokens ?? 0) +
          (entry.cached_write_tokens ?? 0) +
          (entry.thought_tokens ?? 0);
      }
    }
    return buckets;
  }

  const endDate = new Date(effectiveEnd);
  endDate.setHours(0, 0, 0, 0);
  const startDate = new Date(effectiveStart);
  startDate.setHours(0, 0, 0, 0);
  const rawDays = Math.floor((endDate.getTime() - startDate.getTime()) / DAY_MS) + 1;
  const days = Math.max(7, Math.min(30, rawDays));
  const firstDayMs = endDate.getTime() - (days - 1) * DAY_MS;

  const buckets: TrendBucket[] = Array.from({ length: days }, (_, idx) => {
    const ts = firstDayMs + idx * DAY_MS;
    const d = new Date(ts);
    return {
      key: ts,
      label: days <= 7 || idx % 5 === 0 || idx === days - 1 ? String(d.getDate()) : '',
      tooltipLabel: d.toLocaleDateString(locale, { month: 'short', day: 'numeric' }),
      amount: 0,
      tokens: 0,
    };
  });
  const byDay = new Map(buckets.map((b) => [b.key, b]));
  for (const entry of summary.entries) {
    const dayKey = new Date(entry.created_at).setHours(0, 0, 0, 0);
    const bucket = byDay.get(dayKey);
    if (bucket) {
      bucket.amount += entry.estimated_cost ?? 0;
      bucket.tokens +=
        (entry.input_tokens ?? 0) +
        (entry.output_tokens ?? 0) +
        (entry.cached_read_tokens ?? 0) +
        (entry.cached_write_tokens ?? 0) +
        (entry.thought_tokens ?? 0);
    }
  }
  return buckets;
}

/**
 * Reusable Cost & Token Usage Card shared by Organization mode (`scope='organization'`)
 * and Settings > Usage & Costs (`scope='all'`, with Organization + Workplace + Combined breakdown).
 */
export const CostUsageCard: React.FC<CostUsageCardProps> = ({
  scope,
  preset,
  onPresetChange,
  customRange,
  onCustomRangeChange,
  summary,
  range,
  rangeError,
  error,
  loading = false,
  onRefresh,
  showBreakdownCharts = false,
  activeDayLabel,
  onResetActiveDay,
  testId = 'cost-usage-card',
}) => {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language ?? 'en-US';
  const { totals, byMode, byModel, runs } = summary;

  const rangeBadge = useMemo(() => formatRangeBadge(range, locale), [range, locale]);

  const topModels = useMemo(() => {
    return Object.entries(byModel)
      .map(([model, stat]) => ({
        model,
        spend: stat.totalSpend,
        tokens: stat.inputTokens + stat.outputTokens + stat.cachedTokens + stat.thoughtTokens,
        calls: stat.callCount,
        unknown: stat.unknownCount,
      }))
      .toSorted((a, b) => b.spend - a.spend || b.tokens - a.tokens)
      .slice(0, 5);
  }, [byModel]);

  const trendBuckets = useMemo(
    () => (showBreakdownCharts ? buildTrendBuckets(summary, range, locale) : []),
    [showBreakdownCharts, summary, range, locale]
  );

  const peakBar = useMemo(() => Math.max(...trendBuckets.map((b) => b.amount), 0.000001), [trendBuckets]);

  const computeSharePercent = (part: CostAggregationTotals): number => {
    if (totals.totalSpend > 0) {
      return Math.round((part.totalSpend / totals.totalSpend) * 1000) / 10;
    }
    if (totals.totalTokens > 0) {
      return Math.round((part.totalTokens / totals.totalTokens) * 1000) / 10;
    }
    return 0;
  };

  const orgSharePct = computeSharePercent(byMode.organization);
  const workplaceSharePct = computeSharePercent(byMode.workplace);

  return (
    <div className={styles.card} data-testid={testId}>
      <div className={styles.headerPanel}>
        <div className={styles.headerTop}>
          <div className={styles.heroBlock}>
            <div className={styles.scopeRow}>
              <span className={styles.muted}>
                {activeDayLabel ?? t('costs.settings.totalSpend', { defaultValue: 'Total Estimated Cost' })}
              </span>
              <Tag size='small' color={scope === 'organization' ? 'purple' : 'arcoblue'}>
                {scope === 'organization'
                  ? t('costs.dashboard.scopeOrganization', { defaultValue: 'Organization' })
                  : t('costs.dashboard.scopeAll', { defaultValue: 'Organization + Workplace' })}
              </Tag>
              {rangeBadge && (
                <Tag size='small' bordered={false} data-testid={`${testId}-range-badge`}>
                  {rangeBadge}
                </Tag>
              )}
              {activeDayLabel && onResetActiveDay && (
                <Button size='mini' type='secondary' onClick={onResetActiveDay}>
                  {t('team.configModal.reset', { defaultValue: 'Reset' })}
                </Button>
              )}
            </div>
            <strong className={styles.heroValue} data-testid={`${testId}-total-spend`}>
              {formatSpendValue(totals, locale)}
            </strong>
          </div>

          <CostPeriodSelector
            preset={preset}
            onPresetChange={onPresetChange}
            customRange={customRange}
            onCustomRangeChange={onCustomRangeChange}
            rangeError={rangeError}
            loading={loading}
            onRefresh={onRefresh}
            showInlineError={false}
            testIdPrefix={testId}
          />
        </div>

        {rangeError && (
          <Alert
            type='error'
            showIcon
            data-testid='cost-range-error'
            content={t('costs.dashboard.invalidRange', {
              defaultValue: 'Start date & time must be earlier than or equal to end date & time.',
            })}
          />
        )}

        {error && <Alert type='warning' showIcon data-testid='cost-query-error' content={error} />}

        {/* Core Cost & Token KPI Grid */}
        <div className={styles.kpiGrid}>
          <div className={styles.kpiTile} data-testid={`${testId}-kpi-spend`}>
            <span className={styles.muted}>
              {t('costs.settings.totalSpend', { defaultValue: 'Total Estimated Cost' })}
            </span>
            <span className={styles.kpiValue}>{formatSpendValue(totals, locale)}</span>
            <span className={styles.muted}>
              {t('costs.settings.callsRecorded', {
                defaultValue: '{{count}} turns recorded',
                count: totals.entryCount,
              })}
            </span>
          </div>

          <div className={styles.kpiTile} data-testid={`${testId}-kpi-tokens`}>
            <span className={styles.muted}>{t('costs.settings.totalTokens', { defaultValue: 'Total Tokens' })}</span>
            <span className={styles.kpiValue}>{formatTokenCount(totals.totalTokens, locale)}</span>
            <span className={styles.muted}>
              {t('conversation.contextUsage.input', { defaultValue: 'Input' })}{' '}
              {formatTokenCount(totals.inputTokens, locale)} ·{' '}
              {t('conversation.contextUsage.output', { defaultValue: 'Output' })}{' '}
              {formatTokenCount(totals.outputTokens, locale)}
            </span>
          </div>

          <div className={styles.kpiTile} data-testid={`${testId}-kpi-cache`}>
            <span className={styles.muted}>
              {t('costs.settings.cacheAndThinking', { defaultValue: 'Cache & Thinking' })}
            </span>
            <span className={styles.kpiValue}>
              {formatTokenCount(totals.cachedTokens + totals.thoughtTokens, locale)}
            </span>
            <span className={styles.muted}>
              {t('conversation.contextUsage.cache', { defaultValue: 'Cache' })}{' '}
              {formatTokenCount(totals.cachedTokens, locale)} ·{' '}
              {t('conversation.contextUsage.thought', { defaultValue: 'Thinking' })}{' '}
              {formatTokenCount(totals.thoughtTokens, locale)}
            </span>
          </div>

          <div className={styles.kpiTile} data-testid={`${testId}-kpi-sessions`}>
            <span className={styles.muted}>{t('costs.totalRunsRecorded', { defaultValue: 'Total Runs Tracked' })}</span>
            <span className={styles.kpiValue}>{formatNumber(runs.length, locale)}</span>
            <span className={styles.muted}>
              {t('costs.settings.sessionsCount', {
                defaultValue: '{{count}} sessions tracked',
                count: runs.length,
              })}
            </span>
          </div>
        </div>
      </div>

      {/* Mode Breakdown (Organization + Workplace + Combined Total) in Settings ('all' scope) */}
      {scope === 'all' && (
        <div className={styles.modeGrid} data-testid='cost-mode-breakdown'>
          <div className={`${styles.modeTile} ${styles.modeTileTotal}`} data-testid='cost-breakdown-total'>
            <div className={styles.modeHeader}>
              <span className={styles.modeTitle}>
                <Layers size={15} />
                {t('costs.dashboard.combinedTotal', { defaultValue: 'Combined Total' })}
              </span>
              <Tag size='small' color='arcoblue'>
                100%
              </Tag>
            </div>
            <span className={styles.modeValue}>{formatSpendValue(totals, locale)}</span>
            <span className={styles.muted}>
              {formatTokenCount(totals.totalTokens, locale)} {t('costs.settings.colTokens', { defaultValue: 'Tokens' })}{' '}
              ·{' '}
              {t('costs.settings.callsRecorded', {
                defaultValue: '{{count}} turns recorded',
                count: totals.entryCount,
              })}
            </span>
            <Progress percent={totals.entryCount > 0 ? 100 : 0} showText={false} size='small' />
          </div>

          <div className={`${styles.modeTile} ${styles.modeTileOrg}`} data-testid='cost-breakdown-organization'>
            <div className={styles.modeHeader}>
              <span className={styles.modeTitle}>
                <BuildingOne size={15} />
                {t('costs.dashboard.organizationTotal', { defaultValue: 'Organization' })}
              </span>
              <Tag size='small' color='purple'>
                {t('costs.dashboard.ofTotal', { defaultValue: '{{percent}}% of total', percent: orgSharePct })}
              </Tag>
            </div>
            <span className={styles.modeValue}>{formatSpendValue(byMode.organization, locale)}</span>
            <span className={styles.muted}>
              {formatTokenCount(byMode.organization.totalTokens, locale)}{' '}
              {t('costs.settings.colTokens', { defaultValue: 'Tokens' })} ·{' '}
              {t('costs.settings.callsRecorded', {
                defaultValue: '{{count}} turns recorded',
                count: byMode.organization.entryCount,
              })}
            </span>
            <Progress percent={Math.round(orgSharePct)} showText={false} size='small' color='rgb(var(--purple-6))' />
          </div>

          <div className={`${styles.modeTile} ${styles.modeTileWorkplace}`} data-testid='cost-breakdown-workplace'>
            <div className={styles.modeHeader}>
              <span className={styles.modeTitle}>
                <Home size={15} />
                {t('costs.dashboard.workplaceTotal', { defaultValue: 'Workplace' })}
              </span>
              <Tag size='small' color='cyan'>
                {t('costs.dashboard.ofTotal', { defaultValue: '{{percent}}% of total', percent: workplaceSharePct })}
              </Tag>
            </div>
            <span className={styles.modeValue}>{formatSpendValue(byMode.workplace, locale)}</span>
            <span className={styles.muted}>
              {formatTokenCount(byMode.workplace.totalTokens, locale)}{' '}
              {t('costs.settings.colTokens', { defaultValue: 'Tokens' })} ·{' '}
              {t('costs.settings.callsRecorded', {
                defaultValue: '{{count}} turns recorded',
                count: byMode.workplace.entryCount,
              })}
            </span>
            <Progress
              percent={Math.round(workplaceSharePct)}
              showText={false}
              size='small'
              color='rgb(var(--cyan-6))'
            />
          </div>
        </div>
      )}

      {/* Trend + Top Models Charts (used in Settings view to match Org CostDashboard visual richness) */}
      {showBreakdownCharts && (
        <div className={styles.chartsGrid}>
          <div className={styles.chartPanel}>
            <div className={styles.chartHeading}>
              <span className='inline-flex items-center gap-6px'>
                <Wallet size={14} />
                {t('costs.dashboard.spendTrend', { defaultValue: 'Spend trend' })}
              </span>
              {trendBuckets.length > 0 && (
                <span className={styles.muted}>
                  {trendBuckets[0].tooltipLabel} – {trendBuckets[trendBuckets.length - 1].tooltipLabel}
                </span>
              )}
            </div>
            {totals.entryCount === 0 ? (
              <Empty
                description={t('costs.dashboard.noUsageInRange', {
                  defaultValue: 'No usage recorded for the selected period.',
                })}
              />
            ) : (
              <div className={styles.plot}>
                {trendBuckets.map((bucket) => {
                  const title = `${bucket.tooltipLabel} · ${formatCost(bucket.amount, { currency: 'USD', locale })} · ${formatTokenCount(bucket.tokens, locale)}`;
                  return (
                    <Tooltip key={bucket.key} content={title}>
                      <div className={styles.column} aria-label={title}>
                        <span className={styles.barSpace}>
                          <span
                            className={styles.bar}
                            style={{
                              height: bucket.amount > 0 ? `${Math.max(3, (bucket.amount / peakBar) * 100)}%` : 0,
                            }}
                          />
                        </span>
                        <span>{bucket.label}</span>
                      </div>
                    </Tooltip>
                  );
                })}
              </div>
            )}
          </div>

          <div className={styles.chartPanel}>
            <div className={styles.chartHeading}>
              <span>{t('costs.dashboard.topModels', { defaultValue: 'Top Models' })}</span>
              <span className={styles.muted}>{t('costs.dashboard.share', { defaultValue: 'Share' })}</span>
            </div>
            {topModels.length === 0 ? (
              <Empty
                description={t('costs.dashboard.noUsageInRange', {
                  defaultValue: 'No usage recorded for the selected period.',
                })}
              />
            ) : (
              <div className={styles.rankList}>
                {topModels.map((row) => {
                  const pct = totals.totalSpend > 0 ? (row.spend / totals.totalSpend) * 100 : 0;
                  return (
                    <div key={row.model} className={styles.rankRow}>
                      <span className={styles.rankName} title={row.model}>
                        {row.model}
                      </span>
                      <b>
                        {formatCost(row.spend, { currency: 'USD', locale })} · {formatTokenCount(row.tokens, locale)}
                      </b>
                      <span>{pct.toFixed(1)}%</span>
                      <span className={styles.rankTrack}>
                        <span style={{ width: `${Math.min(100, pct)}%` }} />
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {totals.unknownCount > 0 && (
        <div className={styles.muted}>
          *{' '}
          {t('costs.dashboard.missing', {
            defaultValue: '{{count}} entries have no price and are excluded from totals.',
            count: totals.unknownCount,
          })}
        </div>
      )}
    </div>
  );
};
