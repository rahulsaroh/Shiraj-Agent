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
  type PriceTable,
  type QuotaWindowKey,
  type RunRecord,
} from '@/common/costs';
import { formatTokenCount } from '@/renderer/components/agent/ContextUsageIndicator';
import { formatNumber } from '@/renderer/services/i18n/format';
import {
  Button,
  Card,
  Input,
  InputNumber,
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
import { TokenOptimizationPanel } from './TokenOptimizationPanel';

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
    runs,
    todaySpend,
    allTimeSpend,
    modelSpend,
    quotaLimits,
    quotaWindows,
    getSpendForRun,
    setQuotaLimits,
    clearUsageHistory,
  } = useCostLedger();

  const [activeTab, setActiveTab] = useState('models');
  const [priceModalOpen, setPriceModalOpen] = useState(false);
  const [priceTableJson, setPriceTableJson] = useState('');

  const totalTokens =
    allTimeSpend.totalInputTokens +
    allTimeSpend.totalOutputTokens +
    allTimeSpend.totalCachedTokens +
    allTimeSpend.totalThoughtTokens;

  const modelRows = useMemo<ModelRow[]>(() => {
    return Object.entries(modelSpend)
      .map(([model, stat]) => Object.assign({ model }, stat))
      .toSorted((a, b) => b.totalSpend - a.totalSpend || b.callCount - a.callCount);
  }, [modelSpend]);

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
        const spend = getSpendForRun(r.id);
        const total =
          spend.totalInputTokens + spend.totalOutputTokens + spend.totalCachedTokens + spend.totalThoughtTokens;
        return `${formatTokenCount(total, locale)} (${formatTokenCount(spend.totalInputTokens, locale)} / ${formatTokenCount(spend.totalOutputTokens, locale)})`;
      },
    },
    {
      title: t('costs.settings.colEstimatedCost', { defaultValue: 'Estimated Cost' }),
      render: (_: unknown, r: RunRecord) => {
        const spend = getSpendForRun(r.id);
        return (
          <Tag color='arcoblue' size='small'>
            ~{formatCost(spend.totalSpend, { locale })}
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
            disabled={allTimeSpend.entryCount === 0 && runs.length === 0}
            onClick={handleClearHistory}
          >
            {t('costs.settings.clearHistory', { defaultValue: 'Clear History' })}
          </Button>
        </Space>
      </div>

      {/* Summary KPI cards */}
      <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-12px'>
        <Card size='small'>
          <Text type='secondary' className='text-12px'>
            {t('costs.settings.totalSpend', { defaultValue: 'Total Estimated Cost' })}
          </Text>
          <div className='text-20px font-semibold text-t-primary mt-4px tabular-nums'>
            ~{formatCost(allTimeSpend.totalSpend, { locale })}
          </div>
          <Text type='secondary' className='text-11px'>
            {t('costs.settings.callsRecorded', {
              defaultValue: '{{count}} turns recorded',
              count: allTimeSpend.entryCount,
            })}
          </Text>
        </Card>

        <Card size='small'>
          <Text type='secondary' className='text-12px'>
            {t('costs.todaySpend', { defaultValue: "Today's Total Spend" })}
          </Text>
          <div className='text-20px font-semibold text-t-primary mt-4px tabular-nums'>
            ~{formatCost(todaySpend.totalSpend, { locale })}
          </div>
          <Text type='secondary' className='text-11px'>
            {t('costs.settings.sessionsCount', {
              defaultValue: '{{count}} sessions tracked',
              count: runs.length,
            })}
          </Text>
        </Card>

        <Card size='small'>
          <Text type='secondary' className='text-12px'>
            {t('costs.settings.totalTokens', { defaultValue: 'Total Tokens' })}
          </Text>
          <div className='text-20px font-semibold text-t-primary mt-4px tabular-nums'>
            {formatTokenCount(totalTokens, locale)}
          </div>
          <Text type='secondary' className='text-11px'>
            {t('conversation.contextUsage.input', { defaultValue: 'Input' })}{' '}
            {formatTokenCount(allTimeSpend.totalInputTokens, locale)} ·{' '}
            {t('conversation.contextUsage.output', { defaultValue: 'Output' })}{' '}
            {formatTokenCount(allTimeSpend.totalOutputTokens, locale)}
          </Text>
        </Card>

        <Card size='small'>
          <Text type='secondary' className='text-12px'>
            {t('costs.settings.cacheAndThinking', { defaultValue: 'Cache & Thinking' })}
          </Text>
          <div className='text-20px font-semibold text-t-primary mt-4px tabular-nums'>
            {formatTokenCount(allTimeSpend.totalCachedTokens + allTimeSpend.totalThoughtTokens, locale)}
          </div>
          <Text type='secondary' className='text-11px'>
            {t('conversation.contextUsage.cache', { defaultValue: 'Cache' })}{' '}
            {formatTokenCount(allTimeSpend.totalCachedTokens, locale)} ·{' '}
            {t('conversation.contextUsage.thought', { defaultValue: 'Thinking' })}{' '}
            {formatTokenCount(allTimeSpend.totalThoughtTokens, locale)}
          </Text>
        </Card>
      </div>

      {/* Quota Limits & Remaining (5h / Daily / Weekly / Monthly) */}
      <Card size='small' title={t('costs.quota.cardTitle', { defaultValue: 'Quota Limits & Remaining (USD)' })}>
        <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-12px'>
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
                <InputNumber
                  size='small'
                  min={0}
                  step={1}
                  precision={2}
                  prefix='$'
                  placeholder={t('costs.quota.noLimitPlaceholder', { defaultValue: 'No limit' })}
                  value={currentLimit}
                  onChange={(val) => {
                    const nextVal = typeof val === 'number' && val > 0 ? val : null;
                    setQuotaLimits({ [win.key]: nextVal });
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
              data={runs}
              rowKey='id'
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
