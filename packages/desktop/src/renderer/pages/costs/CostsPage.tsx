/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState, useMemo } from 'react';
import {
  Card,
  Table,
  Tabs,
  Button,
  Tag,
  Drawer,
  Modal,
  Input,
  Typography,
  Space,
  Progress,
  Message,
} from '@arco-design/web-react';
import { Wallet, Robot, SettingConfig, Left } from '@icon-park/react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ecosystem as ecosystemIpc } from '@/common/adapter/ipcBridge';
import {
  aggregateCostSummary,
  useCostLedger,
  formatCost,
  formatTokens,
  loadPriceTable,
  savePriceTable,
  resetPriceTableToDefault,
  setBudget,
  type BudgetRecord,
  type BudgetScopeType,
  type CostDateRange,
  type CostModeClassificationContext,
  type CostPeriodPreset,
  type RunRecord,
  type RunStatus,
  type RunTrigger,
  type PriceTable,
  type UsageLedgerEntry,
} from '@/common/costs';
import styles from './CostDashboard.module.css';
import { CostDashboard } from './CostDashboard';
import { costItems, breakdown } from './costReport';
import { useTeamList } from '../team/hooks/useTeamList';
import { flattenTeams } from '../organization/utils/orgCoherence';
import { SkeletonRows } from '@/renderer/components/org-states';
import { createDefaultCustomRange, TokenOptimizationPanel, useCostSummary } from '@/renderer/components/costs';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import { OrgCardShell } from '@/renderer/pages/organization/rightSidebar/DockedOrgChat';

const { Title, Text, Paragraph } = Typography;
const TabPane = Tabs.TabPane;

const toFiniteNumberOrNull = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

/** Maps a canonical SQLite `usage_ledger` IPC row into a `UsageLedgerEntry`. */
export function mapSqliteCostLedgerRow(row: Record<string, unknown>): UsageLedgerEntry {
  return {
    id: String(row.id ?? ''),
    run_id: String(row.runId ?? row.run_id ?? ''),
    turn_id: row.turnId ? String(row.turnId) : undefined,
    chat_id: row.chatId ? String(row.chatId) : undefined,
    chat_title: row.chatTitle ? String(row.chatTitle) : undefined,
    department_id: row.departmentId ? String(row.departmentId) : undefined,
    project_id: row.projectId ? String(row.projectId) : undefined,
    team_id: row.teamId ? String(row.teamId) : undefined,
    agent_role: String(row.agentRole ?? row.agent_role ?? 'agent'),
    provider: String(row.provider ?? 'unknown'),
    model: String(row.model ?? 'unknown'),
    input_tokens: toFiniteNumberOrNull(row.inputTokens ?? row.input_tokens),
    output_tokens: toFiniteNumberOrNull(row.outputTokens ?? row.output_tokens),
    cached_read_tokens: toFiniteNumberOrNull(row.cachedReadTokens ?? row.cached_read_tokens),
    cached_write_tokens: toFiniteNumberOrNull(row.cachedWriteTokens ?? row.cached_write_tokens),
    thought_tokens: toFiniteNumberOrNull(row.thoughtTokens ?? row.thought_tokens),
    estimated_cost: toFiniteNumberOrNull(row.estimatedCostUsd ?? row.estimatedCost ?? row.estimated_cost),
    created_at: Number(row.createdAt ?? row.created_at ?? Date.now()),
  };
}

export const CostsPage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { budgets: localBudgets, getSpendForRun, loaded: ledgerLoaded } = useCostLedger();
  const { hierarchy, projects, conversations } = useOrgStore();
  const { teams } = useTeamList();
  const [preset, setPreset] = useState<CostPeriodPreset>('all');
  const [customRange, setCustomRange] = useState<CostDateRange>(() => createDefaultCustomRange());
  const [legacySqliteEntries, setLegacySqliteEntries] = useState<UsageLedgerEntry[]>([]);
  const [legacySqliteRuns, setLegacySqliteRuns] = useState<RunRecord[]>([]);
  const [sqliteBudgets, setSqliteBudgets] = useState<BudgetRecord[]>([]);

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
    scope: 'organization',
    preset,
    customRange,
    modeContext,
  });

  useEffect(() => {
    let active = true;
    const hasScopedSummaryIpc =
      typeof window !== 'undefined' && typeof window.electronAPI?.costQuerySummary === 'function';

    void Promise.all([
      hasScopedSummaryIpc ? Promise.resolve({ success: true, data: [] }) : ecosystemIpc.listCostLedgerEntries(500),
      hasScopedSummaryIpc ? Promise.resolve({ success: true, data: [] }) : ecosystemIpc.listCostRuns(200),
      ecosystemIpc.getBudgets(),
    ]).then(([entriesRes, runsRes, budgetsRes]) => {
      if (!active) return;
      if (entriesRes.success && Array.isArray(entriesRes.data) && entriesRes.data.length > 0) {
        const mapped: UsageLedgerEntry[] = entriesRes.data.map(mapSqliteCostLedgerRow);
        setLegacySqliteEntries(mapped.filter((e) => e.id));
      }
      if (runsRes.success && Array.isArray(runsRes.data) && runsRes.data.length > 0) {
        const mappedRuns: RunRecord[] = runsRes.data.map((row) => ({
          id: String(row.id ?? ''),
          chat_id: row.chatId ? String(row.chatId) : undefined,
          chat_title: row.chatTitle ? String(row.chatTitle) : undefined,
          department_id: row.departmentId ? String(row.departmentId) : undefined,
          project_id: row.projectId ? String(row.projectId) : undefined,
          team_id: row.teamId ? String(row.teamId) : undefined,
          trigger: (String(row.trigger ?? 'cron') as RunTrigger) || 'cron',
          started_at: Number(row.startedAt ?? row.started_at ?? Date.now()),
          ended_at: typeof row.endedAt === 'number' ? row.endedAt : undefined,
          status: (String(row.status ?? 'completed') as RunStatus) || 'completed',
        }));
        setLegacySqliteRuns(mappedRuns.filter((r) => r.id));
      }
      if (budgetsRes.success && Array.isArray(budgetsRes.data)) {
        const mappedBudgets: BudgetRecord[] = budgetsRes.data.map((b) => {
          const scopeMap: Record<string, BudgetScopeType> = {
            team_daily: 'team_daily',
            department_monthly: 'department_monthly',
            run: 'run',
            agent: 'agent',
            org: 'org',
          };
          return {
            id: b.id,
            scope_type: scopeMap[b.scopeType] ?? 'org',
            scope_id: b.scopeId,
            amount: b.amountUsd,
            created_at: b.createdAt,
            updated_at: b.updatedAt,
          };
        });
        setSqliteBudgets(mappedBudgets);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const effectiveSummary = useMemo(() => {
    if (summary.rangeError || (legacySqliteEntries.length === 0 && legacySqliteRuns.length === 0)) {
      return summary.data;
    }
    return aggregateCostSummary(
      [...summary.data.entries, ...legacySqliteEntries],
      [...summary.data.runs, ...legacySqliteRuns],
      {
        startMs: summary.range.startMs,
        endMs: summary.range.endMs,
        scope: 'organization',
      },
      modeContext
    );
  }, [
    summary.data,
    summary.range.startMs,
    summary.range.endMs,
    summary.rangeError,
    legacySqliteEntries,
    legacySqliteRuns,
    modeContext,
  ]);

  const entries = effectiveSummary.entries;
  const runs = effectiveSummary.runs;

  const budgets = useMemo(() => {
    const map = new Map<string, BudgetRecord>();
    for (const budget of localBudgets) map.set(`${budget.scope_type}:${budget.scope_id}`, budget);
    for (const budget of sqliteBudgets) map.set(`${budget.scope_type}:${budget.scope_id}`, budget);
    return Array.from(map.values());
  }, [localBudgets, sqliteBudgets]);

  const getMergedSpendForRun = (runId: string): { totalSpend: number; hasUnknown: boolean } => {
    const matching = entries.filter((entry) => entry.run_id === runId);
    if (matching.length === 0) return getSpendForRun(runId);
    let totalSpend = 0;
    let hasUnknown = false;
    for (const entry of matching) {
      if (entry.estimated_cost === null) hasUnknown = true;
      else totalSpend += entry.estimated_cost;
    }
    return { totalSpend, hasUnknown };
  };

  const items = costItems(entries, runs, { departments: hierarchy.departments, projects, conversations, teams });
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const month = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const daily = new Map(
    breakdown(
      items.filter((item) => item.entry.created_at >= today),
      'team'
    ).map((row) => [row.id, row])
  );
  const monthly = new Map(
    breakdown(
      items.filter((item) => item.entry.created_at >= month),
      'department'
    ).map((row) => [row.id, row])
  );

  const [activeTab, setActiveTab] = useState('runs');
  const [selectedRun, setSelectedRun] = useState<RunRecord | null>(null);
  const [timelineDrawerOpen, setTimelineDrawerOpen] = useState(false);
  const [priceTableModalOpen, setPriceTableModalOpen] = useState(false);
  const [priceTableJson, setPriceTableJson] = useState('');
  const [editingBudget, setEditingBudget] = useState<{
    scopeType: 'team_daily' | 'department_monthly';
    scopeId: string;
    currentAmount: number;
  } | null>(null);
  const [newBudgetAmount, setNewBudgetAmount] = useState<string>('');

  const runLedgerEntries = entries.filter((entry) => entry.run_id === selectedRun?.id);

  const handleOpenTimeline = (run: RunRecord) => {
    setSelectedRun(run);
    setTimelineDrawerOpen(true);
  };

  const handleOpenPriceTable = () => {
    const table = loadPriceTable();
    setPriceTableJson(JSON.stringify(table, null, 2));
    setPriceTableModalOpen(true);
  };

  const handleSavePriceTable = () => {
    try {
      const parsed = JSON.parse(priceTableJson) as PriceTable;
      savePriceTable(parsed);
      Message.success(t('costs.priceTableSaved', { defaultValue: 'Price table saved successfully' }));
      setPriceTableModalOpen(false);
    } catch {
      Message.error(t('costs.invalidJson', { defaultValue: 'Invalid JSON format' }));
    }
  };

  const handleResetPriceTable = () => {
    const def = resetPriceTableToDefault();
    setPriceTableJson(JSON.stringify(def, null, 2));
    Message.info(t('costs.priceTableReset', { defaultValue: 'Reset to default price table' }));
  };

  const handleSaveBudget = () => {
    if (!editingBudget) return;
    const amount = parseFloat(newBudgetAmount);
    if (isNaN(amount) || amount < 0) {
      Message.error(t('costs.invalidAmount', { defaultValue: 'Please enter a valid positive number' }));
      return;
    }
    setBudget(editingBudget.scopeType, editingBudget.scopeId, amount);
    Message.success(t('costs.budgetSaved', { defaultValue: 'Budget updated successfully' }));
    setEditingBudget(null);
  };

  // 1. By Run columns
  const runColumns = [
    {
      title: 'Run ID',
      dataIndex: 'id',
      width: 215,
      render: (id: string) => (
        <div className='truncate' title={id}>
          <Text code>{id}</Text>
        </div>
      ),
    },
    {
      title: 'Trigger',
      dataIndex: 'trigger',
      render: (trig: string) => {
        const color = trig === 'cron' ? 'purple' : trig === 'channel' ? 'blue' : 'green';
        return <Tag color={color}>{trig}</Tag>;
      },
    },
    {
      title: 'Status',
      dataIndex: 'status',
      render: (status: string) => {
        const color =
          status === 'completed' ? 'green' : status === 'failed' ? 'red' : status === 'paused' ? 'orange' : 'arcoblue';
        return <Tag color={color}>{status}</Tag>;
      },
    },
    {
      title: 'Started At',
      dataIndex: 'started_at',
      render: (ts: number) => new Date(ts).toLocaleString(),
    },
    {
      title: 'Duration',
      render: (_: unknown, r: RunRecord) => {
        if (!r.ended_at) return 'In Progress';
        const ms = r.ended_at - r.started_at;
        return `${Math.round(ms / 1000)}s`;
      },
    },
    {
      title: 'Total Spend',
      render: (_: unknown, r: RunRecord) => {
        const info = getMergedSpendForRun(r.id);
        if (info.hasUnknown) {
          return info.totalSpend > 0
            ? `~${formatCost(info.totalSpend, { locale: i18n.language, currency: 'USD' })}*`
            : 'unknown';
        }
        return formatCost(info.totalSpend, { locale: i18n.language, currency: 'USD' });
      },
    },
    {
      title: 'Actions',
      render: (_: unknown, r: RunRecord) => (
        <Button size='small' type='text' onClick={() => handleOpenTimeline(r)}>
          View Timeline
        </Button>
      ),
    },
  ];

  // 2. By Team rows
  const allTeams = useMemo(() => {
    return hierarchy.departments.flatMap((d) => flattenTeams(d.teams));
  }, [hierarchy]);

  const budgetColumns = (scopeType: 'team_daily' | 'department_monthly') => {
    const isTeam = scopeType === 'team_daily';
    const spend = isTeam ? daily : monthly;
    const limits = new Map(
      budgets.filter((budget) => budget.scope_type === scopeType).map((budget) => [budget.scope_id, budget.amount])
    );
    return [
      {
        title: isTeam ? t('common.orgStates.networkKinds.team') : t('common.orgStates.networkKinds.department'),
        dataIndex: 'name',
      },
      {
        title: isTeam ? t('costs.todaySpend') : t('costs.dashboard.month'),
        render: (_: unknown, row: { id: string }) => {
          const group = spend.get(row.id);
          return group?.unknown === group?.count && group
            ? '—'
            : formatCost(group?.amount ?? 0, { currency: 'USD' }) + (group?.unknown ? '*' : '');
        },
      },
      {
        title: t('costs.dashboard.budget'),
        render: (_: unknown, row: { id: string }) => {
          const limit = limits.get(row.id);
          const pct = limit ? Math.min(100, Math.round(((spend.get(row.id)?.amount ?? 0) / limit) * 100)) : 0;
          return limit === undefined ? (
            '—'
          ) : (
            <div>
              {formatCost(limit, { currency: 'USD' })}
              {limit > 0 && <Progress percent={pct} status={pct >= 100 ? 'error' : pct >= 80 ? 'warning' : 'normal'} />}
            </div>
          );
        },
      },
      {
        title: '',
        render: (_: unknown, row: { id: string }) => (
          <Button
            type='text'
            onClick={() => {
              const currentAmount = limits.get(row.id);
              setEditingBudget({ scopeType, scopeId: row.id, currentAmount: currentAmount ?? 0 });
              setNewBudgetAmount(String(currentAmount ?? (isTeam ? 10 : 100)));
            }}
          >
            {t('costs.dashboard.edit')}
          </Button>
        ),
      },
    ];
  };
  const teamColumns = budgetColumns('team_daily');
  const departmentColumns = budgetColumns('department_monthly');

  return (
    <OrgCardShell
      cardId='costs'
      cardTitle={t('costs.title', { defaultValue: 'Cost Tracking & Budgets' })}
      routePath='/costs'
    >
      <div className='h-full overflow-y-auto'>
        <div className={styles.page}>
          {/* Header */}
          <div className='flex flex-wrap gap-12px items-center justify-between'>
            <div className='flex items-center gap-12px'>
              <Button
                aria-label={t('common.back')}
                icon={<Left size={16} />}
                size='small'
                onClick={() => navigate(-1)}
              />
              <div className='flex items-center gap-8px'>
                <Wallet size={24} className='text-primary' />
                <Title heading={4} style={{ margin: 0 }}>
                  {t('costs.title', { defaultValue: 'Cost Tracking & Budgets' })}
                </Title>
              </div>
            </div>

            <Space>
              <Button icon={<SettingConfig size={14} />} onClick={handleOpenPriceTable}>
                {t('costs.priceTable', { defaultValue: 'Edit Price Table' })}
              </Button>
            </Space>
          </div>

          {!ledgerLoaded ? (
            <Card className='rounded-12px shadow-sm' data-testid='costs-skeleton'>
              <SkeletonRows rows={4} />
            </Card>
          ) : null}

          <CostDashboard
            items={items}
            scope='organization'
            preset={preset}
            onPresetChange={setPreset}
            customRange={customRange}
            onCustomRangeChange={setCustomRange}
            summary={effectiveSummary}
            range={summary.range}
            rangeError={summary.rangeError}
            loading={summary.loading}
            error={summary.error}
            onRefresh={summary.refresh}
            onRun={(id) => {
              const run = runs.find((item) => item.id === id);
              if (run) handleOpenTimeline(run);
            }}
          />
          <Card className='rounded-12px shadow-sm'>
            <Tabs
              extra={
                <Text type='secondary'>
                  {t('costs.activeBudgets')} · {budgets.length}
                </Text>
              }
              activeTab={activeTab}
              onChange={setActiveTab}
            >
              <TabPane key='runs' title={t('costs.byRun') + ' · ' + runs.length}>
                <Table
                  rowKey='id'
                  columns={runColumns}
                  data={runs}
                  scroll={{ x: 1080 }}
                  pagination={{ pageSize: 10 }}
                  noDataElement={<div>No execution runs recorded yet.</div>}
                />
              </TabPane>

              <TabPane key='teams' title={t('costs.byTeam') + ' · ' + t('costs.dashboard.budget')}>
                <Table
                  rowKey='id'
                  columns={teamColumns}
                  data={allTeams}
                  pagination={{ pageSize: 10 }}
                  noDataElement={<div>No teams configured.</div>}
                />
              </TabPane>

              <TabPane key='departments' title={t('costs.byDepartment') + ' · ' + t('costs.dashboard.budget')}>
                <Table
                  rowKey='id'
                  columns={departmentColumns}
                  data={hierarchy.departments}
                  pagination={{ pageSize: 10 }}
                  noDataElement={<div>No departments configured.</div>}
                />
              </TabPane>

              <TabPane key='optimization' title={t('costs.optimization.tabLabel')}>
                <TokenOptimizationPanel />
              </TabPane>
            </Tabs>
          </Card>

          {/* Run Detail Timeline Drawer */}
          <Drawer
            title={`Run Timeline: ${selectedRun?.id ?? ''}`}
            visible={timelineDrawerOpen}
            onOk={() => setTimelineDrawerOpen(false)}
            onCancel={() => setTimelineDrawerOpen(false)}
            width='min(540px, 95vw)'
            footer={null}
          >
            {selectedRun && (
              <div className='flex flex-col gap-12px'>
                <div className='p-12px rounded-8px bg-fill-2 flex flex-col gap-4px'>
                  <div className='flex justify-between'>
                    <Text bold>Trigger:</Text> <Tag>{selectedRun.trigger}</Tag>
                  </div>
                  <div className='flex justify-between'>
                    <Text bold>Status:</Text> <Tag>{selectedRun.status}</Tag>
                  </div>
                  <div className='flex justify-between'>
                    <Text bold>Started:</Text> <Text>{new Date(selectedRun.started_at).toLocaleString()}</Text>
                  </div>
                  {selectedRun.ended_at && (
                    <div className='flex justify-between'>
                      <Text bold>Duration:</Text>{' '}
                      <Text>{Math.round((selectedRun.ended_at - selectedRun.started_at) / 1000)}s</Text>
                    </div>
                  )}
                </div>

                <Title heading={6}>LLM Usage Events ({runLedgerEntries.length})</Title>
                {runLedgerEntries.length === 0 ? (
                  <Text type='secondary'>No LLM calls recorded for this run.</Text>
                ) : (
                  <div className='flex flex-col gap-8px'>
                    {runLedgerEntries.map((e) => (
                      <div
                        key={e.id}
                        className='p-10px border border-[var(--color-border-2)] rounded-8px flex flex-col gap-4px'
                      >
                        <div className='flex justify-between items-center'>
                          <Space>
                            <Robot size={14} />
                            <Text bold>{e.agent_role}</Text>
                          </Space>
                          <Text type='secondary' className='text-11px'>
                            {new Date(e.created_at).toLocaleTimeString()}
                          </Text>
                        </div>
                        <div className='flex justify-between text-12px'>
                          <Text code>{e.model}</Text>
                          <Text bold className='text-primary'>
                            {e.estimated_cost !== null
                              ? formatCost(e.estimated_cost, { locale: i18n.language, currency: 'USD' })
                              : 'unknown'}
                          </Text>
                        </div>
                        <div className='text-11px text-t-tertiary flex justify-between'>
                          <span>Input: {formatTokens(e.input_tokens)}</span>
                          <span>Output: {formatTokens(e.output_tokens)}</span>
                          <span>Provider: {e.provider}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Drawer>

          {/* Edit Price Table Modal */}
          <Modal
            title={t('costs.priceTableTitle', { defaultValue: 'Edit Model Price Table (JSON)' })}
            visible={priceTableModalOpen}
            onOk={handleSavePriceTable}
            onCancel={() => setPriceTableModalOpen(false)}
            style={{ width: 600 }}
          >
            <Paragraph type='secondary' className='text-12px mb-8px'>
              {t('costs.priceTableDesc', {
                defaultValue: 'Prices are in USD per 1M tokens. CLI agents without token metrics remain unknown.',
              })}
            </Paragraph>
            <Input.TextArea
              rows={12}
              value={priceTableJson}
              onChange={setPriceTableJson}
              className='font-mono text-12px'
            />
            <div className='mt-8px'>
              <Button size='small' onClick={handleResetPriceTable}>
                {t('costs.settings.resetDefaults')}
              </Button>
            </div>
          </Modal>

          {/* Set Budget Modal */}
          <Modal
            title={t('costs.dashboard.edit')}
            visible={Boolean(editingBudget)}
            onOk={handleSaveBudget}
            onCancel={() => setEditingBudget(null)}
          >
            <div className='flex flex-col gap-8px'>
              <Text>
                {editingBudget?.scopeType === 'team_daily' ? t('costs.quota.daily') : t('costs.quota.monthly')} · USD
              </Text>
              <Input
                prefix='$'
                type='number'
                value={newBudgetAmount}
                onChange={setNewBudgetAmount}
                placeholder='e.g. 25.00'
              />
            </div>
          </Modal>
        </div>
      </div>
    </OrgCardShell>
  );
};

export default CostsPage;
