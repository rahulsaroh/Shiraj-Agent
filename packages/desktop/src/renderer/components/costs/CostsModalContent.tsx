/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  formatCost,
  loadPriceTable,
  resetPriceTableToDefault,
  savePriceTable,
  useCostLedger,
  type CostDateRange,
  type CostModeClassificationContext,
  type CostPeriodPreset,
  type PriceTable,
  type QuotaWindowKey,
  type RunRecord,
} from '@/common/costs';
import { formatTokenCount } from '@/renderer/components/agent/ContextUsageIndicator';
import { EditableNumberInput } from '@/renderer/components/settings/EditableNumberInput';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import { flattenTeams } from '@/renderer/pages/organization/utils/orgCoherence';
import { formatNumber } from '@/renderer/services/i18n/format';
import {
  Button,
  Card,
  Input,
  Message,
  Modal,
  Progress,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from '@arco-design/web-react';
import { Delete, SettingConfig } from '@icon-park/react';
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createDefaultCustomRange } from './CostPeriodSelector';
import { CostUsageCard } from './CostUsageCard';
import { TokenOptimizationPanel } from './TokenOptimizationPanel';
import { useCostSummary } from './useCostSummary';

const { Title, Text } = Typography;
const TabPane = Tabs.TabPane;

type ModelRow = {
  model: string;
  callCount: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  thoughtTokens: number;
  totalSpend: number;
  unknownCount: number;
};

export const CostsModalContent: React.FC = () => {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language ?? 'en-US';
  const {
    runs: localRuns,
    allTimeSpend,
    quotaLimits,
    quotaWindows,
    setQuotaLimits,
    clearUsageHistory,
  } = useCostLedger();
  const { hierarchy, projects, conversations } = useOrgStore();

  const [preset, setPreset] = useState<CostPeriodPreset>('all');
  const [customRange, setCustomRange] = useState<CostDateRange>(() => createDefaultCustomRange());
  const [activeTab, setActiveTab] = useState('models');
  const [priceModalOpen, setPriceModalOpen] = useState(false);
  const [priceTableJson, setPriceTableJson] = useState('');

  const modeContext = useMemo<CostModeClassificationContext>(() => {
    const orgConversationIds = new Set<string>();
    for (const chat of conversations) {
      orgConversationIds.add(chat.id);
      if (chat.backendConversationId) orgConversationIds.add(chat.backendConversationId);
    }
    const orgProjectIds = new Set(projects.map((p) => p.id));
    const orgTeamIds = new Set<string>();
    for (const dept of hierarchy.departments) {
      for (const team of flattenTeams(dept.teams)) {
        orgTeamIds.add(team.id);
        if (team.backendTeamId) orgTeamIds.add(team.backendTeamId);
      }
    }
    return { orgConversationIds, orgProjectIds, orgTeamIds };
  }, [conversations, projects, hierarchy.departments]);

  const summary = useCostSummary({
    scope: 'all',
    preset,
    customRange,
    modeContext,
  });

  const modelRows = useMemo<ModelRow[]>(() => {
    return Object.entries(summary.data.byModel)
      .map(([model, stat]) => Object.assign({ model }, stat))
      .toSorted((a, b) => b.totalSpend - a.totalSpend || b.callCount - a.callCount);
  }, [summary.data.byModel]);

  const spendByRunId = useMemo(() => {
    const map = new Map<
      string,
      {
        totalSpend: number;
        totalInputTokens: number;
        totalOutputTokens: number;
        totalCachedTokens: number;
        totalThoughtTokens: number;
      }
    >();
    for (const entry of summary.data.entries) {
      const current = map.get(entry.run_id) ?? {
        totalSpend: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCachedTokens: 0,
        totalThoughtTokens: 0,
      };
      current.totalSpend += entry.estimated_cost ?? 0;
      current.totalInputTokens += entry.input_tokens ?? 0;
      current.totalOutputTokens += entry.output_tokens ?? 0;
      current.totalCachedTokens += (entry.cached_read_tokens ?? 0) + (entry.cached_write_tokens ?? 0);
      current.totalThoughtTokens += entry.thought_tokens ?? 0;
      map.set(entry.run_id, current);
    }
    return map;
  }, [summary.data.entries]);

  const handleOpenPriceModal = () => {
    setPriceTableJson(JSON.stringify(loadPriceTable(), null, 2));
    setPriceModalOpen(true);
  };

  const handleSavePriceTable = () => {
    try {
      const parsed = JSON.parse(priceTableJson) as PriceTable;
      savePriceTable(parsed);
      Message.success(t('costs.priceTableSaved', { defaultValue: 'Price table saved successfully' }));
      setPriceModalOpen(false);
    } catch {
      Message.error(t('costs.invalidJson', { defaultValue: 'Invalid JSON format' }));
    }
  };

  const handleResetPriceTable = () => {
    const def = resetPriceTableToDefault();
    setPriceTableJson(JSON.stringify(def, null, 2));
    Message.info(t('costs.priceTableReset', { defaultValue: 'Reset to default price table' }));
  };

  const handleClearHistory = () => {
    Modal.confirm({
      title: t('costs.settings.clearConfirmTitle', { defaultValue: 'Clear usage & cost history?' }),
      content: t('costs.settings.clearConfirmContent', {
        defaultValue: 'This will remove all recorded session token and cost entries. Model pricing rates are kept.',
      }),
      okText: t('common.confirm', { defaultValue: 'Confirm' }),
      cancelText: t('common.cancel', { defaultValue: 'Cancel' }),
      okButtonProps: { status: 'danger' },
      onOk: () => {
        clearUsageHistory();
        Message.success(t('costs.settings.clearSuccess', { defaultValue: 'Usage history cleared' }));
      },
    });
  };

  const modelColumns = [
    {
      title: t('costs.settings.colModel', { defaultValue: 'Model' }),
      dataIndex: 'model',
      render: (val: string) => <Text bold>{val}</Text>,
    },
    {
      title: t('costs.settings.colCalls', { defaultValue: 'Turns' }),
      dataIndex: 'callCount',
      render: (val: number) => formatNumber(val, locale),
    },
    {
      title: t('conversation.contextUsage.input', { defaultValue: 'Input' }),
      dataIndex: 'inputTokens',
      render: (val: number) => formatTokenCount(val, locale),
    },
    {
      title: t('conversation.contextUsage.output', { defaultValue: 'Output' }),
      dataIndex: 'outputTokens',
      render: (val: number) => formatTokenCount(val, locale),
    },
    {
      title: t('conversation.contextUsage.cache', { defaultValue: 'Cache' }),
      dataIndex: 'cachedTokens',
      render: (val: number) => (val > 0 ? formatTokenCount(val, locale) : '—'),
    },
    {
      title: t('conversation.contextUsage.thought', { defaultValue: 'Thinking' }),
      dataIndex: 'thoughtTokens',
      render: (val: number) => (val > 0 ? formatTokenCount(val, locale) : '—'),
    },
    {
      title: t('costs.settings.colEstimatedCost', { defaultValue: 'Estimated Cost' }),
      dataIndex: 'totalSpend',
      render: (val: number, row: ModelRow) => {
        const formatted = formatCost(val, { locale });
        return row.unknownCount > 0 ? `~${formatted}*` : `~${formatted}`;
      },
    },
  ];

  const sessionColumns = [
    {
      title: t('costs.settings.colSession', { defaultValue: 'Session' }),
      dataIndex: 'id',
      render: (id: string) => (
        <Text code className='text-11px'>
          {id.length > 20 ? `${id.slice(0, 20)}…` : id}
        </Text>
      ),
    },
    {
      title: t('costs.settings.colStarted', { defaultValue: 'Started' }),
      dataIndex: 'started_at',
      render: (ts: number) => new Date(ts).toLocaleString(locale),
    },
    {
      title: t('costs.settings.colTokens', { defaultValue: 'Tokens' }),
      render: (_: unknown, r: RunRecord) => {
        const spend = spendByRunId.get(r.id) ?? {
          totalSpend: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          totalCachedTokens: 0,
          totalThoughtTokens: 0,
        };
        const total =
          spend.totalInputTokens + spend.totalOutputTokens + spend.totalCachedTokens + spend.totalThoughtTokens;
        return `${formatTokenCount(total, locale)} (${formatTokenCount(spend.totalInputTokens, locale)} / ${formatTokenCount(spend.totalOutputTokens, locale)})`;
      },
    },
    {
      title: t('costs.settings.colEstimatedCost', { defaultValue: 'Estimated Cost' }),
      render: (_: unknown, r: RunRecord) => {
        const spend = spendByRunId.get(r.id);
        return (
          <Tag color='arcoblue' size='small'>
            ~{formatCost(spend?.totalSpend ?? 0, { locale })}
          </Tag>
        );
      },
    },
  ];

  return (
    <div className='flex flex-col gap-16px w-full'>
      <div className='flex flex-wrap items-center justify-between gap-12px'>
        <div>
          <Title heading={5} style={{ margin: 0 }}>
            {t('costs.settings.title', { defaultValue: 'API Usage & Costs' })}
          </Title>
          <Text type='secondary' className='text-12px'>
            {t('costs.settings.subtitle', {
              defaultValue: 'Model-aware token usage and estimated API costs across all chat sessions.',
            })}
          </Text>
        </div>
        <Space>
          <Button size='small' icon={<SettingConfig size={14} />} onClick={handleOpenPriceModal}>
            {t('costs.settings.editPrices', { defaultValue: 'Edit Model Prices' })}
          </Button>
          <Button
            size='small'
            status='danger'
            type='outline'
            icon={<Delete size={14} />}
            disabled={allTimeSpend.entryCount === 0 && localRuns.length === 0}
            onClick={handleClearHistory}
          >
            {t('costs.settings.clearHistory', { defaultValue: 'Clear History' })}
          </Button>
        </Space>
      </div>

      {/* Unified Cost & Token Usage Card (Organization + Workplace + Combined Total) */}
      <CostUsageCard
        scope='all'
        preset={preset}
        onPresetChange={setPreset}
        customRange={customRange}
        onCustomRangeChange={setCustomRange}
        summary={summary.data}
        range={summary.range}
        rangeError={summary.rangeError}
        error={summary.error}
        loading={summary.loading}
        onRefresh={summary.refresh}
        showBreakdownCharts
        testId='settings-cost-usage-card'
      />

      {/* Quota Limits & Remaining (5h / Daily / Weekly / Monthly) */}
      <Card size='small' title={t('costs.quota.cardTitle', { defaultValue: 'Quota Limits & Remaining (USD)' })}>
        <div
          className='grid gap-12px'
          style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))' }}
        >
          {quotaWindows.map((win) => {
            const labelMap: Record<QuotaWindowKey, string> = {
              fiveHour: t('costs.quota.fiveHour', { defaultValue: '5h Window' }),
              daily: t('costs.quota.daily', { defaultValue: 'Daily' }),
              weekly: t('costs.quota.weekly', { defaultValue: 'Weekly (7d)' }),
              monthly: t('costs.quota.monthly', { defaultValue: 'Monthly' }),
            };
            const currentLimit = quotaLimits[win.key] ?? undefined;
            const pct = win.remainingPercent;
            const status = pct !== null && pct <= 10 ? 'error' : pct !== null && pct <= 25 ? 'warning' : 'normal';
            return (
              <div key={win.key} className='flex flex-col gap-6px p-8px rounded-8px bg-fill-1'>
                <div className='flex items-center justify-between gap-4px'>
                  <Text bold className='text-12px'>
                    {labelMap[win.key]}
                  </Text>
                  <Text type='secondary' className='text-11px tabular-nums'>
                    {pct !== null
                      ? `${Math.round(pct)}% ${t('costs.quota.left', { defaultValue: 'left' })}`
                      : `${formatCost(win.usedSpend, { locale })} ${t('costs.quota.used', { defaultValue: 'used' })}`}
                  </Text>
                </div>
                <EditableNumberInput
                  aria-label={labelMap[win.key]}
                  size='small'
                  min={0}
                  step={1}
                  precision={2}
                  prefix='$'
                  allowEmpty
                  allowZero={false}
                  placeholder={t('costs.quota.noLimitPlaceholder', { defaultValue: 'No limit' })}
                  value={currentLimit}
                  onChange={(val) => {
                    setQuotaLimits({ [win.key]: val ?? null });
                  }}
                />
                {pct !== null && (
                  <>
                    <Progress percent={Math.round(pct)} status={status} showText={false} size='small' />
                    <Text type='secondary' className='text-11px tabular-nums'>
                      {formatCost(win.remaining ?? 0, { locale })} / {formatCost(win.limit ?? 0, { locale })}
                    </Text>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {/* Per-Model & Per-Session Breakdown */}
      <Card size='small'>
        <Tabs activeTab={activeTab} onChange={setActiveTab} type='line'>
          <TabPane key='models' title={t('costs.settings.tabByModel', { defaultValue: 'By Model' })}>
            <Table
              columns={modelColumns}
              data={modelRows}
              rowKey='model'
              scroll={{ x: true }}
              pagination={{ pageSize: 10, hideOnSinglePage: true }}
              noDataElement={
                <div className='py-24px text-t-secondary text-12px'>
                  {t('costs.settings.noModelData', {
                    defaultValue: 'No model usage recorded yet. Start chatting to see token & cost estimates.',
                  })}
                </div>
              }
            />
          </TabPane>
          <TabPane key='sessions' title={t('costs.settings.tabBySession', { defaultValue: 'By Session' })}>
            <Table
              columns={sessionColumns}
              data={summary.data.runs}
              rowKey='id'
              scroll={{ x: true }}
              pagination={{ pageSize: 10, hideOnSinglePage: true }}
              noDataElement={
                <div className='py-24px text-t-secondary text-12px'>
                  {t('costs.settings.noSessionData', { defaultValue: 'No sessions recorded yet.' })}
                </div>
              }
            />
          </TabPane>
          <TabPane key='optimization' title={t('costs.optimization.tabLabel')}>
            <TokenOptimizationPanel />
          </TabPane>
        </Tabs>
      </Card>

      {/* Price Table Editor Modal */}
      <Modal
        title={t('costs.settings.priceModalTitle', { defaultValue: 'Model Price Table (USD per 1M tokens)' })}
        visible={priceModalOpen}
        onOk={handleSavePriceTable}
        onCancel={() => setPriceModalOpen(false)}
        style={{ width: 620 }}
        footer={
          <div className='flex justify-between items-center'>
            <Button onClick={handleResetPriceTable} status='warning' type='text'>
              {t('costs.settings.resetDefaults', { defaultValue: 'Reset Defaults' })}
            </Button>
            <Space>
              <Button onClick={() => setPriceModalOpen(false)}>{t('common.cancel', { defaultValue: 'Cancel' })}</Button>
              <Button type='primary' onClick={handleSavePriceTable}>
                {t('common.save', { defaultValue: 'Save' })}
              </Button>
            </Space>
          </div>
        }
      >
        <Text type='secondary' className='block mb-8px text-12px'>
          {t('costs.settings.priceModalDesc', {
            defaultValue:
              'Customize inputPricePerM, outputPricePerM, cacheReadPricePerM, cacheWritePricePerM, and thoughtPricePerM.',
          })}
        </Text>
        <Input.TextArea
          value={priceTableJson}
          onChange={setPriceTableJson}
          autoSize={{ minRows: 12, maxRows: 20 }}
          className='font-mono text-12px'
        />
      </Modal>
    </div>
  );
};
