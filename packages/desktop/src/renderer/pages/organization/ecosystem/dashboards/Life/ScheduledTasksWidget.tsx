/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Empty,
  Input,
  Message,
  Popconfirm,
  Radio,
  Skeleton,
  Tag,
  Tooltip,
} from '@arco-design/web-react';
import {
  ArrowRight,
  Attention,
  CheckOne,
  Delete,
  Down,
  MessageOne,
  PauseOne,
  PlayOne,
  Refresh,
  Search,
  Shield,
  Time,
  Up,
} from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { ICronJob } from '@/common/adapter/ipcBridge';
import type { OrgJobQueueItem } from '@/common/ecosystem/types';
import type { LifeDrilldownTarget } from '@/common/lifeos/cardCommandProtocol';
import type { OrgConversation, OrgDepartmentNode, OrgProject } from '@/types/organization';
import { useOrgStore } from '../../../store/useOrgStore';
import { useOrgTasksStore } from '../../../store/useOrgTasksStore';
import { useEcosystemConnectorsAndJobs } from '../../store';
import {
  buildUnifiedScheduledTasks,
  formatRelativeCountdown,
  formatShortDateTime,
  type ScheduledTaskSource,
  type UnifiedScheduledTaskItem,
} from './scheduledTasksUtils';

export type ScheduledTasksWidgetProps = {
  departments: OrgDepartmentNode[];
  projects: OrgProject[];
  conversations: OrgConversation[];
  onOpenDrilldown: (target: LifeDrilldownTarget) => void;
  onOpenConversation?: (conversationId: string) => void;
  onOpenAutomation?: () => void;
};

type StatusFilter = 'all' | 'active' | 'paused' | 'error' | 'duplicates';

const SOURCE_META: Record<ScheduledTaskSource, { label: string; color: string }> = {
  app_cron: { label: 'App Cron', color: 'arcoblue' },
  org_cron: { label: 'Org Schedule', color: 'purple' },
  recurring_task: { label: 'Recurring Task', color: 'cyan' },
  job_queue: { label: 'Job Queue', color: 'gold' },
};

function getStatusBadge(item: UnifiedScheduledTaskItem): { label: string; color: string } {
  switch (item.status) {
    case 'running':
      return { label: 'Running', color: 'arcoblue' };
    case 'error':
      return { label: 'Error', color: 'red' };
    case 'missed':
      return { label: 'Missed', color: 'orangered' };
    case 'queued':
      return { label: 'Queued', color: 'gold' };
    case 'paused':
      return { label: 'Paused', color: 'gray' };
    default:
      return { label: 'Active', color: 'green' };
  }
}

export const ScheduledTasksWidget: React.FC<ScheduledTasksWidgetProps> = ({
  departments,
  projects,
  conversations,
  onOpenDrilldown,
  onOpenConversation,
  onOpenAutomation,
}) => {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = Message.useMessage();
  const { cronJobs: orgCronJobs = [], toggleCronJob, removeOrgCronJob, runOrgCronJob } = useOrgStore();
  const { allTasks = [] } = useOrgTasksStore();
  const ops = useEcosystemConnectorsAndJobs();

  const [appCronJobs, setAppCronJobs] = useState<ICronJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [scopeFilter, setScopeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [nowTick, setNowTick] = useState(() => Date.now());

  const fetchAppCronJobs = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      const listFn = ipcBridge?.cron?.listJobs?.invoke;
      if (typeof listFn === 'function') {
        const res = await listFn();
        setAppCronJobs(Array.isArray(res) ? res : []);
      } else {
        setAppCronJobs([]);
      }
    } catch {
      setAppCronJobs([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchAppCronJobs(false);
  }, [fetchAppCronJobs]);

  // Subscribe to real-time cron lifecycle events
  useEffect(() => {
    const cronBridge = ipcBridge?.cron;
    if (!cronBridge?.onJobCreated?.on) return;

    const unsubCreated = cronBridge.onJobCreated.on((job: ICronJob) => {
      setAppCronJobs((prev) => (prev.some((j) => j.id === job.id) ? prev : [...prev, job]));
    });
    const unsubUpdated = cronBridge.onJobUpdated?.on?.((job: ICronJob) => {
      setAppCronJobs((prev) => prev.map((j) => (j.id === job.id ? job : j)));
    });
    const unsubRemoved = cronBridge.onJobRemoved?.on?.(({ job_id }: { job_id: string }) => {
      setAppCronJobs((prev) => prev.filter((j) => j.id !== job_id));
    });
    const unsubExecuted = cronBridge.onJobExecuted?.on?.(() => {
      void fetchAppCronJobs(false);
    });

    return () => {
      unsubCreated?.();
      unsubUpdated?.();
      unsubRemoved?.();
      unsubExecuted?.();
    };
  }, [fetchAppCronJobs]);

  // Refresh live countdown labels every 30s
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const queueJobs = useMemo<OrgJobQueueItem[]>(() => ops?.jobs ?? [], [ops?.jobs]);

  const aggregated = useMemo(
    () =>
      buildUnifiedScheduledTasks({
        appCronJobs,
        orgCronJobs,
        orgTasks: allTasks,
        queueJobs,
        departments,
        projects,
        conversations,
        now: nowTick,
      }),
    [appCronJobs, orgCronJobs, allTasks, queueJobs, departments, projects, conversations, nowTick]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return aggregated.items.filter((item) => {
      if (scopeFilter !== 'all') {
        const itemDeptKey = item.departmentId ? `dept:${item.departmentId}` : 'global';
        if (itemDeptKey !== scopeFilter) return false;
      }
      if (statusFilter === 'active' && !item.enabled) return false;
      if (statusFilter === 'paused' && item.enabled) return false;
      if (statusFilter === 'error' && item.status !== 'error' && item.status !== 'missed') return false;
      if (statusFilter === 'duplicates' && !item.duplicateGroupKey) return false;
      if (q) {
        const hay =
          `${item.name} ${item.scopeLabel} ${item.scheduleLabel} ${item.cronExpr ?? ''} ${item.instructions ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [aggregated.items, scopeFilter, statusFilter, searchQuery]);

  // Group filtered items by Department / Global scope for clear organizational scanning
  const groupedSections = useMemo(() => {
    const map = new Map<
      string,
      { key: string; label: string; departmentId?: string; items: UnifiedScheduledTaskItem[] }
    >();
    for (const item of filteredItems) {
      const key = item.departmentId ? `dept:${item.departmentId}` : 'global';
      const label =
        item.departmentName || t('ecosystem.lifeCard.scheduledGlobalScope', { defaultValue: 'Global / CEO' });
      const group = map.get(key) ?? { key, label, departmentId: item.departmentId, items: [] };
      group.items.push(item);
      map.set(key, group);
    }
    return Array.from(map.values());
  }, [filteredItems, t]);

  const handleToggleEnabled = useCallback(
    async (item: UnifiedScheduledTaskItem) => {
      setBusyId(item.id);
      try {
        if (item.backendJobId && ipcBridge?.cron?.updateJob?.invoke) {
          const updated = await ipcBridge.cron.updateJob.invoke({
            job_id: item.backendJobId,
            updates: { enabled: !item.enabled },
          });
          setAppCronJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
          messageApi.success?.(
            item.enabled
              ? t('ecosystem.lifeCard.scheduledPausedToast', { defaultValue: 'Paused "{{name}}"', name: item.name })
              : t('ecosystem.lifeCard.scheduledResumedToast', { defaultValue: 'Resumed "{{name}}"', name: item.name })
          );
        } else if (item.source === 'org_cron' && typeof toggleCronJob === 'function') {
          toggleCronJob(item.rawId);
          messageApi.success?.(
            item.enabled
              ? t('ecosystem.lifeCard.scheduledPausedToast', { defaultValue: 'Paused "{{name}}"', name: item.name })
              : t('ecosystem.lifeCard.scheduledResumedToast', { defaultValue: 'Resumed "{{name}}"', name: item.name })
          );
        }
      } catch {
        messageApi.error?.(
          t('ecosystem.lifeCard.scheduledActionError', { defaultValue: 'Failed to update scheduled task.' })
        );
      } finally {
        setBusyId(null);
      }
    },
    [toggleCronJob, messageApi, t]
  );

  const handleRunNow = useCallback(
    async (item: UnifiedScheduledTaskItem) => {
      setBusyId(item.id);
      try {
        if (item.backendJobId && ipcBridge?.cron?.runNow?.invoke) {
          await ipcBridge.cron.runNow.invoke({ job_id: item.backendJobId });
          messageApi.success?.(
            t('ecosystem.lifeCard.scheduledRunNowToast', { defaultValue: 'Triggered "{{name}}" now.', name: item.name })
          );
          void fetchAppCronJobs(false);
        } else if (item.source === 'org_cron' && typeof runOrgCronJob === 'function') {
          await runOrgCronJob(item.rawId);
          messageApi.success?.(
            t('ecosystem.lifeCard.scheduledRunNowToast', { defaultValue: 'Triggered "{{name}}" now.', name: item.name })
          );
        }
      } catch {
        messageApi.error?.(
          t('ecosystem.lifeCard.scheduledRunNowError', { defaultValue: 'Failed to run scheduled task.' })
        );
      } finally {
        setBusyId(null);
      }
    },
    [runOrgCronJob, fetchAppCronJobs, messageApi, t]
  );

  const handleDelete = useCallback(
    async (item: UnifiedScheduledTaskItem) => {
      setBusyId(item.id);
      try {
        if (item.backendJobId && ipcBridge?.cron?.removeJob?.invoke) {
          await ipcBridge.cron.removeJob.invoke({ job_id: item.backendJobId });
          setAppCronJobs((prev) => prev.filter((j) => j.id !== item.backendJobId));
        }
        if (item.source === 'org_cron' && typeof removeOrgCronJob === 'function') {
          const matchingOrg = orgCronJobs.find((o) => o.id === item.rawId || o.backendJobId === item.backendJobId);
          if (matchingOrg) removeOrgCronJob(matchingOrg.id);
        }
        messageApi.success?.(
          t('ecosystem.lifeCard.scheduledDeletedToast', { defaultValue: 'Removed "{{name}}".', name: item.name })
        );
      } catch {
        messageApi.error?.(
          t('ecosystem.lifeCard.scheduledDeleteError', { defaultValue: 'Failed to delete scheduled task.' })
        );
      } finally {
        setBusyId(null);
      }
    },
    [removeOrgCronJob, orgCronJobs, messageApi, t]
  );

  const toggleExpand = useCallback((id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  if (loading && aggregated.items.length === 0) {
    return <Skeleton text={{ rows: 4 }} animation />;
  }

  return (
    <div className='flex flex-col gap-12px' data-testid='life-scheduled-tasks-widget'>
      {messageContextHolder}

      {ops.pauseAll && (
        <Alert
          type='warning'
          banner
          content={t('ecosystem.lifeCard.scheduledGlobalPausedBanner', {
            defaultValue: 'Overnight automation is globally paused. Resume in Automation to allow queued org runs.',
          })}
        />
      )}

      {/* Row 1: 4 Smart Overview Sub-Cards */}
      <div className='grid grid-cols-2 lg:grid-cols-4 gap-8px' data-testid='scheduled-tasks-kpi-cards'>
        {/* Card 1: Active Schedules */}
        <button
          type='button'
          data-testid='scheduled-kpi-active'
          onClick={() => setStatusFilter((cur) => (cur === 'active' ? 'all' : 'active'))}
          className={`text-left p-10px rounded-10px bg-2 border transition-colors cursor-pointer ${
            statusFilter === 'active' ? 'border-primary' : 'border-b-light hover:border-primary/60'
          }`}
        >
          <div className='flex items-center justify-between gap-4px'>
            <span className='text-[11px] text-t-tertiary font-medium'>
              {t('ecosystem.lifeCard.scheduledKpiActive', { defaultValue: 'Active Schedules' })}
            </span>
            <Time size={13} className='text-primary shrink-0' />
          </div>
          <div className='mt-4px flex items-baseline gap-6px'>
            <span className='text-18px font-bold text-t-primary tabular-nums'>{aggregated.activeCount}</span>
            <span className='text-[11px] text-t-tertiary'>
              / {aggregated.items.length} {t('ecosystem.lifeCard.scheduledTotalUnit', { defaultValue: 'total' })}
            </span>
          </div>
          <div className='mt-2px text-[11px] text-t-secondary truncate'>
            {aggregated.pausedCount > 0
              ? t('ecosystem.lifeCard.scheduledPausedCount', {
                  defaultValue: '{{count}} paused',
                  count: aggregated.pausedCount,
                })
              : t('ecosystem.lifeCard.scheduledAllRunning', { defaultValue: 'All enabled schedules active' })}
          </div>
        </button>

        {/* Card 2: Next Upcoming Run */}
        <div
          data-testid='scheduled-kpi-next'
          className='p-10px rounded-10px bg-2 border border-b-light flex flex-col justify-between min-w-0'
        >
          <div className='flex items-center justify-between gap-4px'>
            <span className='text-[11px] text-t-tertiary font-medium'>
              {t('ecosystem.lifeCard.scheduledKpiNextUp', { defaultValue: 'Next Scheduled Run' })}
            </span>
            {aggregated.nextUpcoming?.nextRunAt && (
              <Tag size='small' bordered={false} color='arcoblue' className='!text-[10px] shrink-0'>
                {formatRelativeCountdown(aggregated.nextUpcoming.nextRunAt, nowTick)}
              </Tag>
            )}
          </div>
          {aggregated.nextUpcoming ? (
            <>
              <div
                className='mt-4px text-13px font-semibold text-t-primary truncate'
                title={aggregated.nextUpcoming.name}
              >
                {aggregated.nextUpcoming.name}
              </div>
              <div className='mt-2px text-[11px] text-t-secondary truncate'>
                {formatShortDateTime(aggregated.nextUpcoming.nextRunAt, nowTick)} · {aggregated.nextUpcoming.scopeLabel}
              </div>
            </>
          ) : (
            <div className='mt-6px text-xs text-t-tertiary'>
              {t('ecosystem.lifeCard.scheduledNoUpcoming', { defaultValue: 'No upcoming runs' })}
            </div>
          )}
        </div>

        {/* Card 3: Run Health / Errors */}
        <button
          type='button'
          data-testid='scheduled-kpi-errors'
          onClick={() => setStatusFilter((cur) => (cur === 'error' ? 'all' : 'error'))}
          className={`text-left p-10px rounded-10px bg-2 border transition-colors cursor-pointer ${
            statusFilter === 'error' ? 'border-primary' : 'border-b-light hover:border-primary/60'
          }`}
        >
          <div className='flex items-center justify-between gap-4px'>
            <span className='text-[11px] text-t-tertiary font-medium'>
              {t('ecosystem.lifeCard.scheduledKpiHealth', { defaultValue: 'Needs Attention' })}
            </span>
            {aggregated.errorCount > 0 ? (
              <Attention size={13} className='text-danger shrink-0' />
            ) : (
              <CheckOne size={13} className='text-success shrink-0' />
            )}
          </div>
          <div
            className={`mt-4px text-18px font-bold tabular-nums ${
              aggregated.errorCount > 0 ? 'text-danger' : 'text-success'
            }`}
          >
            {aggregated.errorCount}
          </div>
          <div className='mt-2px text-[11px] text-t-secondary truncate'>
            {aggregated.errorCount > 0
              ? t('ecosystem.lifeCard.scheduledClickInspectErrors', { defaultValue: 'Click to inspect failed runs' })
              : t('ecosystem.lifeCard.scheduledNoErrors', { defaultValue: 'No errors or missed runs' })}
          </div>
        </button>

        {/* Card 4: App-Wide Duplicate Guard */}
        <button
          type='button'
          data-testid='scheduled-kpi-duplicates'
          onClick={() =>
            aggregated.duplicateCount > 0 && setStatusFilter((cur) => (cur === 'duplicates' ? 'all' : 'duplicates'))
          }
          className={`text-left p-10px rounded-10px bg-2 border transition-colors ${
            aggregated.duplicateCount > 0 ? 'cursor-pointer' : 'cursor-default'
          } ${statusFilter === 'duplicates' ? 'border-primary' : 'border-b-light'}`}
        >
          <div className='flex items-center justify-between gap-4px'>
            <span className='text-[11px] text-t-tertiary font-medium'>
              {t('ecosystem.lifeCard.scheduledKpiDedup', { defaultValue: 'Duplicate Guard' })}
            </span>
            <Shield
              size={13}
              className={aggregated.duplicateCount > 0 ? 'text-warning shrink-0' : 'text-success shrink-0'}
            />
          </div>
          <div
            className={`mt-4px text-15px font-bold ${aggregated.duplicateCount > 0 ? 'text-warning' : 'text-success'}`}
          >
            {aggregated.duplicateCount > 0
              ? t('ecosystem.lifeCard.scheduledDupFound', {
                  defaultValue: '{{count}} Overlapping',
                  count: aggregated.duplicateCount,
                })
              : t('ecosystem.lifeCard.scheduledAllUnique', { defaultValue: 'All Unique' })}
          </div>
          <div className='mt-2px text-[11px] text-t-secondary truncate'>
            {aggregated.duplicateCount > 0
              ? t('ecosystem.lifeCard.scheduledDupHint', { defaultValue: 'Click to review & deduplicate' })
              : t('ecosystem.lifeCard.scheduledSingleInstanceOk', {
                  defaultValue: 'Single-instance rule verified',
                })}
          </div>
        </button>
      </div>

      {/* Row 2: Upcoming Next Runs Strip (when at least 1 upcoming run exists) */}
      {aggregated.upcomingTimeline.length > 0 && (
        <div
          className='p-10px rounded-10px bg-2 border border-b-light flex flex-col gap-6px'
          data-testid='scheduled-tasks-upcoming-timeline'
        >
          <div className='flex items-center justify-between gap-8px'>
            <span className='text-[11px] font-semibold text-t-secondary uppercase tracking-wide'>
              {t('ecosystem.lifeCard.scheduledUpcomingHeading', { defaultValue: 'Upcoming Runs Across App' })}
            </span>
            <span className='text-[11px] text-t-tertiary'>
              {t('ecosystem.lifeCard.scheduledNextCount', {
                defaultValue: 'Next {{count}}',
                count: Math.min(4, aggregated.upcomingTimeline.length),
              })}
            </span>
          </div>
          <div className='grid grid-cols-1 md:grid-cols-2 gap-6px'>
            {aggregated.upcomingTimeline.slice(0, 4).map((item) => (
              <div
                key={`upcoming-${item.id}`}
                className='flex items-center justify-between gap-8px px-10px py-6px rounded-8px bg-1 border border-b-light min-w-0'
              >
                <div className='flex items-center gap-6px min-w-0'>
                  <span className='text-[11px] font-semibold text-primary shrink-0 tabular-nums'>
                    {formatShortDateTime(item.nextRunAt, nowTick)}
                  </span>
                  <span className='text-xs font-medium text-t-primary truncate' title={item.name}>
                    {item.name}
                  </span>
                </div>
                <div className='flex items-center gap-4px shrink-0'>
                  <Tag size='small' bordered={false} className='!text-[10px]'>
                    {item.departmentName || 'Global'}
                  </Tag>
                  <span className='text-[11px] text-t-tertiary tabular-nums'>
                    {formatRelativeCountdown(item.nextRunAt, nowTick)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Row 3: Department / Scope Filter Pills & Toolbar */}
      <div className='flex flex-wrap items-center justify-between gap-8px'>
        <div className='flex flex-wrap items-center gap-6px' data-testid='scheduled-scope-pills'>
          <Button
            size='mini'
            type={scopeFilter === 'all' ? 'primary' : 'secondary'}
            onClick={() => setScopeFilter('all')}
          >
            {t('ecosystem.lifeCard.scheduledScopeAll', { defaultValue: 'All Scopes' })} ({aggregated.items.length})
          </Button>
          {aggregated.byDepartment.map((dept) => (
            <Button
              key={dept.key}
              size='mini'
              type={scopeFilter === dept.key ? 'primary' : 'secondary'}
              onClick={() => setScopeFilter(dept.key)}
            >
              <span>{dept.label}</span>
              <span className='ml-4px opacity-75'>({dept.count})</span>
              {dept.errorCount > 0 && <span className='ml-4px text-danger font-bold'>!</span>}
            </Button>
          ))}
        </div>

        <div className='flex flex-wrap items-center gap-6px'>
          <Radio.Group
            type='button'
            size='mini'
            value={statusFilter}
            onChange={(val) => setStatusFilter(val as StatusFilter)}
          >
            <Radio value='all'>{t('common.all', { defaultValue: 'All' })}</Radio>
            <Radio value='active'>{t('ecosystem.lifeCard.scheduledActive', { defaultValue: 'Active' })}</Radio>
            <Radio value='paused'>{t('ecosystem.lifeCard.scheduledPaused', { defaultValue: 'Paused' })}</Radio>
            <Radio value='error'>{t('ecosystem.lifeCard.scheduledErrors', { defaultValue: 'Errors' })}</Radio>
          </Radio.Group>

          <Input
            size='mini'
            allowClear
            prefix={<Search size={12} />}
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder={t('ecosystem.lifeCard.scheduledSearchPlaceholder', {
              defaultValue: 'Filter tasks, projects...',
            })}
            style={{ width: 170 }}
          />

          <Tooltip content={t('common.refresh', { defaultValue: 'Refresh' })}>
            <Button
              size='mini'
              type='outline'
              icon={<Refresh size={12} />}
              loading={refreshing}
              onClick={() => {
                void fetchAppCronJobs(true);
                void ops.refresh?.();
              }}
            />
          </Tooltip>

          {onOpenAutomation && (
            <Button size='mini' type='outline' onClick={onOpenAutomation}>
              {t('ecosystem.lifeCard.openFullAutomation', { defaultValue: 'Automation' })}
              <ArrowRight size={11} className='ml-4px inline' />
            </Button>
          )}
        </div>
      </div>

      {/* Row 4: Scoped Task Cards Grouped by Department / Project */}
      {groupedSections.length === 0 ? (
        <div className='p-16px rounded-10px bg-2 border border-b-light'>
          <Empty
            description={
              aggregated.items.length === 0
                ? t('ecosystem.lifeCard.scheduledEmpty', {
                    defaultValue: 'No scheduled tasks found across your projects, departments, or conversations yet.',
                  })
                : t('ecosystem.lifeCard.scheduledFilterEmpty', {
                    defaultValue: 'No scheduled tasks match your current filters.',
                  })
            }
          />
        </div>
      ) : (
        <div className='flex flex-col gap-12px' data-testid='scheduled-tasks-groups'>
          {groupedSections.map((section) => (
            <div key={section.key} className='flex flex-col gap-6px'>
              <div className='flex items-center justify-between gap-8px px-2px'>
                <div className='flex items-center gap-6px'>
                  <span className='text-xs font-semibold text-t-primary'>{section.label}</span>
                  <Tag size='small' bordered={false} className='!text-[10px]'>
                    {section.items.length}
                  </Tag>
                </div>
                {section.departmentId && (
                  <Button
                    type='text'
                    size='mini'
                    onClick={() =>
                      onOpenDrilldown({
                        kind: 'department',
                        id: section.departmentId!,
                        title: section.label,
                      })
                    }
                  >
                    {t('ecosystem.lifeCard.openDepartment', { defaultValue: 'Open Dept' })}
                  </Button>
                )}
              </div>

              <div className='flex flex-col gap-8px'>
                {section.items.map((item) => {
                  const statusBadge = getStatusBadge(item);
                  const srcMeta = SOURCE_META[item.source];
                  const isExpanded = Boolean(expandedIds[item.id]);
                  const isBusy = busyId === item.id;
                  const canControl = Boolean(item.backendJobId || item.source === 'org_cron');

                  return (
                    <div
                      key={item.id}
                      data-testid={`scheduled-task-card-${item.rawId}`}
                      className={`p-10px rounded-10px bg-2 border flex flex-col gap-6px ${
                        item.status === 'error' || item.status === 'missed'
                          ? 'border-danger/50'
                          : item.duplicateGroupKey
                            ? 'border-warning/60'
                            : 'border-b-light'
                      }`}
                    >
                      {/* Top line: Title, Status, Source, Actions */}
                      <div className='flex flex-wrap items-start justify-between gap-8px'>
                        <div className='flex flex-col gap-4px min-w-0 flex-1'>
                          <div className='flex flex-wrap items-center gap-6px'>
                            <Tag size='small' color={statusBadge.color}>
                              {statusBadge.label}
                            </Tag>
                            <span className='text-13px font-semibold text-t-primary break-words'>{item.name}</span>
                            <Tag size='small' bordered={false} color={srcMeta.color} className='!text-[10px]'>
                              {srcMeta.label}
                            </Tag>
                            {item.duplicateGroupKey && (
                              <Tag size='small' color='orange' className='!text-[10px]'>
                                {t('ecosystem.lifeCard.scheduledDuplicateBadge', {
                                  defaultValue: 'Possible Duplicate',
                                })}
                              </Tag>
                            )}
                          </div>

                          {/* Scope + Schedule Metadata Line */}
                          <div className='flex flex-wrap items-center gap-8px text-[11px] text-t-secondary'>
                            {item.projectId && item.departmentId ? (
                              <button
                                type='button'
                                className='inline-flex items-center gap-4px px-6px py-1px rounded-6px bg-1 border border-b-light text-primary hover:border-primary cursor-pointer'
                                onClick={() =>
                                  onOpenDrilldown({
                                    kind: 'project',
                                    departmentId: item.departmentId!,
                                    id: item.projectId!,
                                    title: item.projectName,
                                  })
                                }
                              >
                                {item.scopeLabel}
                              </button>
                            ) : (
                              <span className='px-6px py-1px rounded-6px bg-1 border border-b-light text-t-secondary'>
                                {item.scopeLabel}
                              </span>
                            )}

                            <span className='font-medium text-t-primary'>{item.scheduleLabel}</span>
                            {item.cronExpr && (
                              <code className='px-4px py-1px rounded-4px bg-1 text-[10px] text-t-tertiary'>
                                {item.cronExpr}
                                {item.timezone ? ` · ${item.timezone}` : ''}
                              </code>
                            )}
                          </div>
                        </div>

                        {/* Inline Controls */}
                        <div className='flex items-center gap-4px shrink-0'>
                          {canControl && (
                            <>
                              <Tooltip content={t('ecosystem.lifeCard.scheduledRunNow', { defaultValue: 'Run now' })}>
                                <Button
                                  size='mini'
                                  type='outline'
                                  loading={isBusy}
                                  disabled={ops.pauseAll}
                                  icon={<PlayOne size={12} />}
                                  onClick={() => void handleRunNow(item)}
                                />
                              </Tooltip>
                              <Tooltip
                                content={
                                  item.enabled
                                    ? t('ecosystem.lifeCard.scheduledPause', { defaultValue: 'Pause schedule' })
                                    : t('ecosystem.lifeCard.scheduledResume', { defaultValue: 'Resume schedule' })
                                }
                              >
                                <Button
                                  size='mini'
                                  type='outline'
                                  loading={isBusy}
                                  icon={item.enabled ? <PauseOne size={12} /> : <PlayOne size={12} />}
                                  onClick={() => void handleToggleEnabled(item)}
                                >
                                  {item.enabled
                                    ? t('common.pause', { defaultValue: 'Pause' })
                                    : t('common.resume', { defaultValue: 'Resume' })}
                                </Button>
                              </Tooltip>
                            </>
                          )}

                          {item.conversationId && onOpenConversation && (
                            <Tooltip
                              content={t('ecosystem.lifeCard.scheduledOpenChat', { defaultValue: 'Open conversation' })}
                            >
                              <Button
                                size='mini'
                                type='text'
                                icon={<MessageOne size={12} />}
                                onClick={() => onOpenConversation(item.conversationId!)}
                              />
                            </Tooltip>
                          )}

                          {canControl && (
                            <Popconfirm
                              title={t('ecosystem.lifeCard.scheduledDeleteConfirm', {
                                defaultValue: 'Delete "{{name}}"?',
                                name: item.name,
                              })}
                              onOk={() => void handleDelete(item)}
                            >
                              <Button
                                size='mini'
                                type='text'
                                status='danger'
                                loading={isBusy}
                                icon={<Delete size={12} />}
                              />
                            </Popconfirm>
                          )}
                        </div>
                      </div>

                      {/* Timing & Telemetry Row */}
                      <div className='flex flex-wrap items-center justify-between gap-8px text-[11px] text-t-tertiary'>
                        <div className='flex flex-wrap items-center gap-10px'>
                          <span>
                            {t('ecosystem.lifeCard.scheduledNextLabel', { defaultValue: 'Next:' })}{' '}
                            <strong className='text-t-primary font-medium'>
                              {item.enabled && item.nextRunAt
                                ? `${formatShortDateTime(item.nextRunAt, nowTick)} (${formatRelativeCountdown(item.nextRunAt, nowTick)})`
                                : item.enabled
                                  ? '—'
                                  : t('ecosystem.lifeCard.scheduledPaused', { defaultValue: 'Paused' })}
                            </strong>
                          </span>
                          {item.lastRunAt && (
                            <span>
                              {t('ecosystem.lifeCard.scheduledLastLabel', { defaultValue: 'Last:' })}{' '}
                              {formatShortDateTime(item.lastRunAt, nowTick)}
                            </span>
                          )}
                          {typeof item.runCount === 'number' && (
                            <span>
                              {t('ecosystem.lifeCard.scheduledRunsLabel', { defaultValue: 'Runs:' })} {item.runCount}
                            </span>
                          )}
                          {item.agentLabel && (
                            <span>
                              {item.agentLabel}
                              {item.modelLabel ? ` (${item.modelLabel})` : ''}
                            </span>
                          )}
                        </div>

                        {item.instructions && (
                          <Button
                            size='mini'
                            type='text'
                            icon={isExpanded ? <Up size={11} /> : <Down size={11} />}
                            onClick={() => toggleExpand(item.id)}
                          >
                            {isExpanded
                              ? t('ecosystem.lifeCard.scheduledHideInstructions', { defaultValue: 'Hide details' })
                              : t('ecosystem.lifeCard.scheduledShowInstructions', { defaultValue: 'Details' })}
                          </Button>
                        )}
                      </div>

                      {/* Inline Error Details */}
                      {item.lastError && (
                        <div
                          className='px-8px py-6px rounded-6px bg-danger/10 border border-danger/30 text-[11px] text-danger break-words'
                          data-testid={`scheduled-task-error-${item.rawId}`}
                        >
                          <strong>
                            {t('ecosystem.lifeCard.scheduledLastErrorLabel', { defaultValue: 'Last error:' })}
                          </strong>{' '}
                          {item.lastError}
                        </div>
                      )}

                      {/* Expandable Instructions Preview */}
                      {isExpanded && item.instructions && (
                        <pre className='m-0 p-8px rounded-6px bg-1 border border-b-light text-[11px] text-t-secondary whitespace-pre-wrap break-words max-h-180px overflow-y-auto font-mono'>
                          {item.instructions}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
