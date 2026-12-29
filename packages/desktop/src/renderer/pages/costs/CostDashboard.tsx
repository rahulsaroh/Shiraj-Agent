import React, { useMemo, useState } from 'react';
import { Button, Drawer, Empty, Input, Progress, Table, Tooltip } from '@arco-design/web-react';
import { FolderOpen, MessageOne, Peoples, BuildingOne, Right, Search } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  aggregateCostSummary,
  createEmptyCostTotals,
  formatCost,
  formatTokens,
  resolveCostPeriodRange,
  validateCostRange,
  type CostDateRange,
  type CostPeriodPreset,
  type CostSummaryResult,
  type CostUsageScope,
} from '@/common/costs';
import type { AutomationRoiWaterfall, ProfitCostMonthPoint } from '@/common/ecosystem';
import { CostUsageCard, createDefaultCustomRange } from '@/renderer/components/costs';
import { MetricCardShell } from '@renderer/pages/organization/ecosystem/charts/MetricCardShell';
import { ProfitCostWaterfall } from '@renderer/pages/organization/ecosystem/charts/ProfitCostWaterfall';
import { useRoiAnalytics } from '@renderer/pages/organization/ecosystem/store';
import { breakdown, dimensions, summarize, type CostItem, type Dimension } from './costReport';
import styles from './CostDashboard.module.css';

const icons = { project: FolderOpen, chat: MessageOne, team: Peoples, department: BuildingOne };
const cards = ['project', 'chat', 'team', 'department'] as const;

export type CostDashboardProps = {
  items: CostItem[];
  onRun: (id: string) => void;
  scope?: CostUsageScope;
  preset?: CostPeriodPreset;
  onPresetChange?: (preset: CostPeriodPreset) => void;
  customRange?: CostDateRange;
  onCustomRangeChange?: (range: CostDateRange) => void;
  summary?: CostSummaryResult;
  range?: CostDateRange;
  rangeError?: string | null;
  loading?: boolean;
  error?: string | null;
  onRefresh?: () => void;
};

/** Interactive summary and event drill-down for the durable ledger. */
export function CostDashboard({
  items,
  onRun,
  scope = 'organization',
  preset: controlledPreset,
  onPresetChange,
  customRange: controlledCustomRange,
  onCustomRangeChange,
  summary: controlledSummary,
  range: controlledRange,
  rangeError: controlledRangeError,
  loading = false,
  error = null,
  onRefresh,
}: CostDashboardProps) {
  const { t, i18n } = useTranslation();
  const [dimension, setDimension] = useState<Dimension>('project');
  const [internalPreset, setInternalPreset] = useState<CostPeriodPreset>('all');
  const [internalCustomRange, setInternalCustomRange] = useState<CostDateRange>(() => createDefaultCustomRange());
  const [day, setDay] = useState<number>();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string>();
  const [roiMonths, setRoiMonths] = useState<3 | 6 | 12>(6);
  const roiState = useRoiAnalytics({ windowDays: 30, months: roiMonths });
  const roiPayload = (roiState.data ?? {}) as {
    waterfall?: AutomationRoiWaterfall;
    monthlySeries?: ProfitCostMonthPoint[];
    dailySpendUsd?: number;
    nightlyBudgetUsd?: number;
  };
  const monthlyBudgetCapUsd = Math.max(1, (roiPayload.nightlyBudgetUsd ?? 5) * 30);
  const monthlyWearPct = Math.min(
    100,
    Math.round(((roiPayload.waterfall?.totalAiCostUsd ?? 0) / monthlyBudgetCapUsd) * 100)
  );
  const locale = i18n.language;

  const preset = controlledPreset ?? internalPreset;
  const customRange = controlledCustomRange ?? internalCustomRange;

  const handlePresetChange = (next: CostPeriodPreset) => {
    setDay(undefined);
    if (onPresetChange) onPresetChange(next);
    else setInternalPreset(next);
  };

  const handleCustomRangeChange = (next: CostDateRange) => {
    setDay(undefined);
    if (onCustomRangeChange) onCustomRangeChange(next);
    else setInternalCustomRange(next);
  };

  const resolvedRange = useMemo<CostDateRange>(
    () => controlledRange ?? resolveCostPeriodRange(preset, customRange),
    [controlledRange, preset, customRange]
  );

  const localValidation = useMemo(
    () => validateCostRange(resolvedRange.startMs, resolvedRange.endMs),
    [resolvedRange.startMs, resolvedRange.endMs]
  );
  const rangeError =
    controlledRangeError !== undefined ? controlledRangeError : localValidation.valid ? null : localValidation.error;

  const labels = {
    project: t('common.orgStates.networkFilters.project'),
    chat: t('costs.dashboard.chats'),
    team: t('common.orgStates.networkFilters.team'),
    department: t('common.orgStates.networkFilters.department'),
    model: t('costs.byModel'),
  };
  const money = (value: number) => formatCost(value, { currency: 'USD', locale });
  const cost = (row: ReturnType<typeof summarize>) =>
    row.unknown && row.unknown === row.count ? '—' : money(row.amount) + (row.unknown ? '*' : '');
  const today = new Date();
  const midnight = (offset: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset).getTime();
  const date = (time: number) => new Date(time).toLocaleDateString(locale, { month: 'short', day: 'numeric' });

  const rangeFilteredItems = useMemo(() => {
    if (rangeError) return [];
    if (controlledSummary) {
      // Upstream `useCostSummary` has already filtered `items` to the chosen range & scope.
      return items;
    }
    return items.filter(({ entry }) => {
      if (resolvedRange.startMs !== null && entry.created_at < resolvedRange.startMs) return false;
      if (resolvedRange.endMs !== null && entry.created_at > resolvedRange.endMs) return false;
      return true;
    });
  }, [controlledSummary, items, rangeError, resolvedRange.startMs, resolvedRange.endMs]);

  const scopeItems = useMemo(() => {
    if (day === undefined) return rangeFilteredItems;
    const dayEnd = new Date(day).setDate(new Date(day).getDate() + 1);
    return rangeFilteredItems.filter(({ entry }) => entry.created_at >= day && entry.created_at < dayEnd);
  }, [day, rangeFilteredItems]);

  const effectiveSummary = useMemo<CostSummaryResult>(() => {
    if (rangeError) {
      return {
        scope,
        startMs: resolvedRange.startMs,
        endMs: resolvedRange.endMs,
        totals: createEmptyCostTotals(),
        byMode: { organization: createEmptyCostTotals(), workplace: createEmptyCostTotals() },
        byModel: {},
        entries: [],
        runs: [],
      };
    }
    if (controlledSummary && day === undefined) {
      return controlledSummary;
    }
    const entries = scopeItems.map((item) => item.entry);
    return aggregateCostSummary(entries, controlledSummary?.runs ?? [], { scope: 'all' });
  }, [controlledSummary, day, rangeError, resolvedRange.endMs, resolvedRange.startMs, scope, scopeItems]);

  const total = summarize(scopeItems);
  const groups = {
    project: breakdown(scopeItems, 'project'),
    chat: breakdown(scopeItems, 'chat'),
    team: breakdown(scopeItems, 'team'),
    department: breakdown(scopeItems, 'department'),
    model: breakdown(scopeItems, 'model'),
  };
  const name = (row: { name: string }) => row.name || t('costs.dashboard.unassigned');
  const rows = groups[dimension];
  const detail = rows.find((row) => row.id === selected);
  const choose = (key: Dimension) => {
    setDimension(key);
    setQuery('');
    setSelected(undefined);
  };
  const dayMs = 24 * 60 * 60 * 1000;
  const { days, buckets } = useMemo(() => {
    if (preset === 'custom' && !rangeError && resolvedRange.startMs !== null && resolvedRange.endMs !== null) {
      const startDay = new Date(resolvedRange.startMs);
      startDay.setHours(0, 0, 0, 0);
      const endDay = new Date(resolvedRange.endMs);
      endDay.setHours(0, 0, 0, 0);
      const spanDays = Math.max(1, Math.floor((endDay.getTime() - startDay.getTime()) / dayMs) + 1);
      const count = Math.max(7, Math.min(30, spanDays));
      const firstDayMs = endDay.getTime() - (count - 1) * dayMs;
      return {
        days: count,
        buckets: Array.from({ length: count }, (_, index) => ({
          time: firstDayMs + index * dayMs,
          items: [] as CostItem[],
        })),
      };
    }
    const count = preset === 'monthly' ? 30 : 7;
    return {
      days: count,
      buckets: Array.from({ length: count }, (_, index) => ({
        time: midnight(index - count + 1),
        items: [] as CostItem[],
      })),
    };
  }, [preset, rangeError, resolvedRange.startMs, resolvedRange.endMs]);
  const indexByDate = new Map(buckets.map((bucket) => [bucket.time, bucket]));
  for (const item of rangeFilteredItems) {
    indexByDate.get(new Date(item.entry.created_at).setHours(0, 0, 0, 0))?.items.push(item);
  }
  const bars = buckets.map((bucket) => ({ ...summarize(bucket.items), time: bucket.time }));
  const lastBar = bars[bars.length - 1];
  const lastBarIsToday = lastBar?.time === midnight(0);
  const peak = Math.max(...bars.map((bar) => bar.amount), 0.000001);
  const top = rows.slice(0, 5);
  const percent = (amount: number) => (total.amount ? (amount / total.amount) * 100 : 0);
  const visibleRows = rows.filter((row) => name(row).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const open = (id: string) => setSelected(id);
  return (
    <section className={styles.dashboard}>
      <CostUsageCard
        scope={scope}
        preset={preset}
        onPresetChange={handlePresetChange}
        customRange={customRange}
        onCustomRangeChange={handleCustomRangeChange}
        summary={effectiveSummary}
        range={resolvedRange}
        rangeError={rangeError}
        error={error}
        loading={loading}
        onRefresh={onRefresh}
        showBreakdownCharts={false}
        activeDayLabel={day !== undefined ? date(day) : null}
        onResetActiveDay={() => setDay(undefined)}
        testId='org-cost-usage-card'
      />
      <div className={styles.cards}>
        {cards.map((key) => {
          const Icon = icons[key];
          const assigned = groups[key].filter((row) => row.id);
          const leader = assigned[0];
          return (
            <Button
              key={key}
              type='text'
              aria-pressed={dimension === key}
              className={styles.tile}
              onClick={() => choose(key)}
            >
              <span className={styles.tileTitle}>
                <Icon size={18} />
                {labels[key]}
                <span>{assigned.length}</span>
              </span>
              <strong>{leader ? cost(leader) : '—'}</strong>
              <span className={styles.leader}>
                <span className={styles.rankName} title={leader?.name}>
                  {leader ? name(leader) : t('costs.dashboard.unassigned')}
                </span>
                {leader && <b>{percent(leader.amount).toFixed(1)}%</b>}
              </span>
            </Button>
          );
        })}
      </div>
      <div className={styles.charts}>
        <div className={styles.panel}>
          <div className={styles.heading}>
            {t('costs.dashboard.trend')}
            <span>
              {date(bars[0].time)} – {date(lastBar.time)}
            </span>
          </div>
          <div className={styles.plot}>
            {bars.map((bar, index) => {
              const title = date(bar.time) + ' · ' + cost(bar);
              return (
                <Tooltip key={bar.time} content={title}>
                  <Button
                    type='text'
                    aria-label={title}
                    aria-pressed={day === bar.time}
                    className={styles.column}
                    onClick={() => setDay(day === bar.time ? undefined : bar.time)}
                  >
                    <span className={styles.barSpace}>
                      <span
                        className={styles.bar}
                        style={{ height: bar.amount ? Math.max(2, (bar.amount / peak) * 100) + '%' : 0 }}
                      />
                    </span>
                    <span>
                      {days === 7 || index % 5 === 0 || index === days - 1 ? new Date(bar.time).getDate() : ''}
                    </span>
                  </Button>
                </Tooltip>
              );
            })}
          </div>
          <div className={styles.footer}>
            {lastBarIsToday ? t('costs.todaySpend') : date(lastBar.time)}
            <b>{cost(lastBar)}</b>
          </div>
        </div>
        <div className={styles.panel}>
          <div className={styles.heading}>
            {labels[dimension]}
            <span>{t('costs.dashboard.share')}</span>
          </div>
          {top.length === 0 && <Empty />}
          {top.map((row) => (
            <Button key={row.id} type='text' className={styles.rank} onClick={() => open(row.id)}>
              <span className={styles.rankName}>{name(row)}</span>
              <b>{cost(row)}</b>
              <span>{percent(row.amount).toFixed(1)}%</span>
              <span className={styles.track}>
                <span style={{ width: percent(row.amount) + '%' }} />
              </span>
            </Button>
          ))}
        </div>
      </div>
      <div className={styles.panel}>
        <div className={styles.toolbar}>
          <div className={styles.filters}>
            {dimensions.map((key) => (
              <Button key={key} type={key === dimension ? 'primary' : 'text'} onClick={() => choose(key)}>
                {labels[key]}
              </Button>
            ))}
          </div>
          <Input
            allowClear
            prefix={<Search />}
            style={{ width: 200 }}
            placeholder={t('automation.filter.search')}
            value={query}
            onChange={setQuery}
          />
        </div>
        <Table
          key={`${dimension}-${preset}-${resolvedRange.startMs ?? ''}-${resolvedRange.endMs ?? ''}-${day ?? ''}-${query}`}
          rowKey='id'
          border={false}
          scroll={{ x: dimension === 'model' ? 950 : 580 }}
          pagination={{ pageSize: 8, hideOnSinglePage: true }}
          data={visibleRows}
          columns={[
            {
              title: labels[dimension],
              render: (_, row) => (
                <Button type='text' className={styles.link} onClick={() => open(row.id)}>
                  {name(row)} <Right size={12} />
                </Button>
              ),
            },
            { title: t('costs.settings.colCalls'), dataIndex: 'count', width: 90 },
            ...(dimension === 'model'
              ? (['input', 'output', 'cache', 'thought'] as const).map((key) => ({
                  title: t(`conversation.contextUsage.${key}`),
                  width: 95,
                  dataIndex: key,
                  render: (value: number) => formatTokens(value),
                }))
              : []),
            {
              title: t('costs.settings.colTokens'),
              width: dimension === 'model' ? 110 : '15%',
              render: (_, row) => formatTokens(row.tokens),
            },
            {
              title: t('costs.dashboard.share'),
              width: dimension === 'model' ? 105 : '12%',
              render: (_, row) => percent(row.amount).toFixed(1) + '%',
            },
            {
              title: t('costs.settings.colEstimatedCost'),
              width: dimension === 'model' ? 148 : '18%',
              align: 'right',
              render: (_, row) => <b>{cost(row)}</b>,
            },
          ]}
        />
        {total.unknown > 0 && (
          <div className={styles.muted}>* {t('costs.dashboard.missing', { count: total.unknown })}</div>
        )}
      </div>

      {/* 2027 Ecosystem Automation ROI Waterfall & Solid Profit vs. Hatched Cost */}
      <div className={styles.roiGrid}>
        <MetricCardShell
          title={t('ecosystem.costs.roiWaterfallTitle', { defaultValue: '30-Day Automation Impact ROI Waterfall' })}
          verdict={
            roiPayload.waterfall
              ? `Net 30d impact: $${roiPayload.waterfall.netImpactUsd.toFixed(2)} (AI spend $${roiPayload.waterfall.totalAiCostUsd.toFixed(2)})`
              : undefined
          }
          provenance={{ sourceLabel: 'SQLite ROI & Usage Ledger', status: roiState.error ? 'degraded' : 'live' }}
        >
          <ProfitCostWaterfall mode='waterfall' waterfall={roiPayload.waterfall} minHeight={220} />
        </MetricCardShell>

        <MetricCardShell
          title={t('ecosystem.costs.profitVsCostTitle', { defaultValue: 'Solid Profit vs. Hatched AI Cost' })}
          verdict={t('ecosystem.costs.monthlyCapVerdict', {
            defaultValue: `Monthly AI cap wear: ${monthlyWearPct}% of $${monthlyBudgetCapUsd.toFixed(0)}`,
          })}
          provenance={{ sourceLabel: `${roiMonths}m stacked ledger`, status: roiState.error ? 'degraded' : 'live' }}
        >
          <div className='mb-2'>
            <Progress percent={monthlyWearPct} status={monthlyWearPct >= 85 ? 'error' : 'normal'} size='small' />
          </div>
          <ProfitCostWaterfall
            mode='profit_cost'
            monthlySeries={roiPayload.monthlySeries ?? []}
            monthsWindow={roiMonths}
            onMonthsWindowChange={setRoiMonths}
            minHeight={200}
          />
        </MetricCardShell>
      </div>
      <Drawer
        width='min(540px, 95vw)'
        visible={!!detail}
        title={detail && name(detail)}
        footer={null}
        onCancel={() => setSelected(undefined)}
      >
        {detail && (
          <>
            <strong className={styles.total}>{cost(detail)}</strong>
            {detail.rows
              .slice()
              .toSorted((a, b) => b.entry.created_at - a.entry.created_at)
              .map(({ entry, chat, model }) => (
                <div key={entry.id} className={styles.event}>
                  <div className={styles.heading}>
                    {chat.name || entry.run_id}
                    <b>{entry.estimated_cost === null ? '—' : money(entry.estimated_cost)}</b>
                  </div>
                  <div>
                    {model.name} · {entry.agent_role}
                  </div>
                  <div className={styles.footer}>
                    {new Date(entry.created_at).toLocaleString(locale)}
                    <Button
                      type='text'
                      onClick={() => {
                        setSelected(undefined);
                        onRun(entry.run_id);
                      }}
                    >
                      {t('costs.byRun')} <Right />
                    </Button>
                  </div>
                </div>
              ))}
          </>
        )}
      </Drawer>
    </section>
  );
}
