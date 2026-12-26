/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Empty,
  Input,
  Message,
  Popconfirm,
  Select,
  Table,
  Tag,
  Tabs,
  Tooltip,
} from '@arco-design/web-react';
import { Attention, Calendar, PauseOne, PlayOne, Refresh, ArrowRight, Lock } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import classNames from 'classnames';
import { ipcBridge } from '@/common';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import { useOrgTasksStore } from '@/renderer/pages/organization/store/useOrgTasksStore';
import { OrgCronJobManager } from '@/renderer/pages/organization/components/OrgCronJobManager';
import { OrgCardShell } from '@/renderer/pages/organization/rightSidebar/DockedOrgChat';
import { OrgEmptyState } from '@/renderer/components/org-states';
import { computeNextCronRunAt, isCronJobDue } from '@/common/org/orgCronRules';
import { findDueRecurringTasks } from '@/common/org/orgTaskRules';
import type { OrgJobQueueItem } from '@/common/ecosystem/types';
import type { OrgCronJob, OrgTeamNode } from '@/types/organization';
import type { OrgTask } from '@/types/orgTasks';
import styles from './AutomationDashboard.module.css';

const { Option } = Select;

const STATUS_COLORS: Record<string, string> = {
  completed: 'var(--color-success-6)',
  running: 'var(--color-primary-6)',
  upcoming: 'var(--color-info-6)',
  queued: 'var(--color-warning-6)',
  failed: 'var(--color-error-6)',
  blocked: 'var(--color-error-6)',
  interrupted: 'var(--color-error-6)',
  missed: 'var(--color-error-6)',
  overdue: 'var(--color-error-6)',
  'needs-review': 'var(--color-warning-6)',
  cancelled: 'var(--color-text-3)',
  skipped: 'var(--color-text-3)',
};

const STATUS_LABELS: Record<string, string> = {
  completed: 'Completed',
  running: 'Running',
  upcoming: 'Upcoming',
  queued: 'Queued',
  failed: 'Failed',
  blocked: 'Blocked',
  interrupted: 'Interrupted',
  missed: 'Missed',
  overdue: 'Overdue',
  'needs-review': 'Needs Review',
  cancelled: 'Cancelled',
  skipped: 'Skipped',
};

type OccurrenceStatus =
  | 'completed'
  | 'running'
  | 'upcoming'
  | 'queued'
  | 'failed'
  | 'blocked'
  | 'interrupted'
  | 'missed'
  | 'overdue'
  | 'needs-review'
  | 'cancelled'
  | 'skipped';

interface TimelineOccurrence {
  id: string;
  name: string;
  targetPath: string; // department/team/project path
  status: OccurrenceStatus;
  scheduledAt: number;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  blocker?: string;
  linkType?: 'run' | 'task' | 'chat' | 'deliverable';
  linkId?: string;
  sourceType: 'cron' | 'recurring-task';
  sourceId: string;
  queueJobId?: string;
}

interface ScheduleSummary {
  total: number;
  completed: number;
  running: number;
  upcoming: number;
  queued: number;
  needsAttention: number;
  needsAttentionBreakdown: {
    failed: number;
    blocked: number;
    interrupted: number;
    missed: number;
    overdue: number;
    'needs-review': number;
    cancelled: number;
    skipped: number;
  };
  cancelled: number;
  skipped: number;
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '-';
  }
}

function formatDateTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return '-';
  }
}

function getStatusColor(status: string): string {
  return STATUS_COLORS[status] || 'var(--color-text-2)';
}

function getStatusLabel(status: string): string {
  return STATUS_LABELS[status] || status;
}

const PAUSE_ALL_STORAGE_KEY = 'aionui:org-automation-paused-v1';

type AutomationEcosystemBridge = {
  ecosystem?: {
    getPauseAll?: () => Promise<boolean | { paused?: boolean; success?: boolean; data?: boolean } | null>;
    setPauseAll?: (paused: boolean) => Promise<unknown>;
    listJobQueue?: (params?: {
      status?: string;
      limit?: number;
    }) => Promise<OrgJobQueueItem[] | { success: boolean; data?: OrgJobQueueItem[] } | null>;
    runJobNow?: (
      params:
        | string
        | {
            jobId?: string;
            sourceId?: string;
            name: string;
            directive: string;
            departmentId?: string | null;
            projectId?: string | null;
            teamId?: string | null;
          }
    ) => Promise<unknown>;
  };
};

function parsePausedFlag(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value === 'true';
  if (value && typeof value === 'object') {
    if ('data' in value && typeof (value as { data?: unknown }).data === 'boolean') {
      return Boolean((value as { data?: boolean }).data);
    }
    if ('paused' in value) {
      return Boolean((value as { paused?: boolean }).paused);
    }
  }
  return false;
}

function mapQueueStatusToOccurrenceStatus(status: OrgJobQueueItem['status']): OccurrenceStatus {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'running':
      return 'running';
    case 'queued':
    case 'retry_wait':
      return 'queued';
    case 'dead_letter':
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'upcoming';
  }
}

export const AutomationDashboard: React.FC = () => {
  const { t } = useTranslation();
  const { hierarchy, cronJobs, runOrgCronJob } = useOrgStore();
  const { allTasks } = useOrgTasksStore();

  const [activeTab, setActiveTab] = useState<'today' | 'upcoming' | 'history' | 'schedules'>('today');
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [automationsPaused, setAutomationsPaused] = useState<boolean>(() => {
    if (typeof localStorage === 'undefined') return false;
    try {
      return localStorage.getItem(PAUSE_ALL_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [togglingPause, setTogglingPause] = useState(false);
  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const [queueJobs, setQueueJobs] = useState<OrgJobQueueItem[]>([]);
  const [filters, setFilters] = useState({
    departmentId: '',
    teamId: '',
    projectId: '',
    status: '',
  });
  const [showScheduleManager, setShowScheduleManager] = useState(false);
  const [summary, setSummary] = useState<ScheduleSummary>({
    total: 0,
    completed: 0,
    running: 0,
    upcoming: 0,
    queued: 0,
    needsAttention: 0,
    needsAttentionBreakdown: {
      failed: 0,
      blocked: 0,
      interrupted: 0,
      missed: 0,
      overdue: 0,
      'needs-review': 0,
      cancelled: 0,
      skipped: 0,
    },
    cancelled: 0,
    skipped: 0,
  });

  // Build department/team/project paths for display
  const targetPaths = useMemo(() => {
    const paths = new Map<string, string>();

    // Departments
    hierarchy.departments.forEach((dept) => {
      paths.set(dept.id, dept.name);
    });

    // Teams (with nested path)
    const flattenTeamsWithPath = (teams: OrgTeamNode[], parentPath = '') => {
      teams.forEach((team) => {
        const path = parentPath ? `${parentPath} / ${team.name}` : team.name;
        paths.set(team.id, path);
        if (team.subTeams?.length) {
          flattenTeamsWithPath(team.subTeams, path);
        }
      });
    };

    hierarchy.departments.forEach((dept) => {
      if (dept.teams?.length) {
        flattenTeamsWithPath(dept.teams, dept.name);
      }
    });

    // Projects
    // Note: projects would need to be fetched from store

    return paths;
  }, [hierarchy.departments]);

  const refreshQueueJobs = useCallback(async () => {
    try {
      const eco = (ipcBridge as unknown as AutomationEcosystemBridge).ecosystem;
      const res = await eco?.listJobQueue?.({ limit: 200 });
      if (Array.isArray(res)) {
        setQueueJobs(res);
      } else if (res && typeof res === 'object' && 'success' in res && res.success && Array.isArray(res.data)) {
        setQueueJobs(res.data);
      }
    } catch {
      // Non-fatal fallback when ecosystem bridge is unavailable
    }
  }, []);

  useEffect(() => {
    void refreshQueueJobs();
  }, [refreshQueueJobs]);

  // Compute occurrences for selected date (merging live SQLite org_job_queue + cronJobs + recurring tasks)
  const occurrences = useMemo(() => {
    const date = new Date(selectedDate);
    const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const dayEnd = dayStart + 24 * 60 * 60 * 1000 - 1;
    const now = Date.now();
    const isTodaySelected = now >= dayStart && now <= dayEnd;

    const results: TimelineOccurrence[] = [];
    const seenIds = new Set<string>();

    // 1. Live SQLite org_job_queue entries (overnight completed, queued, running, retry_wait, dead_letter)
    queueJobs.forEach((job) => {
      const scheduledAt = job.scheduledAt || job.createdAt || now;
      const inSelectedDay = scheduledAt >= dayStart && scheduledAt <= dayEnd;
      const isRecentOvernightOrActive =
        isTodaySelected &&
        (scheduledAt >= dayStart - 6 * 60 * 60 * 1000 ||
          job.status === 'queued' ||
          job.status === 'running' ||
          job.status === 'retry_wait' ||
          job.status === 'dead_letter' ||
          job.status === 'failed');

      if (!inSelectedDay && !isRecentOvernightOrActive) return;

      const occId = `queue-${job.id}`;
      if (seenIds.has(occId)) return;
      seenIds.add(occId);

      const resolvedTarget =
        targetPaths.get(job.departmentId || job.teamId || job.projectId || '') ||
        job.departmentId ||
        job.teamId ||
        job.projectId ||
        'Organization';

      results.push({
        id: occId,
        name: job.name,
        targetPath: resolvedTarget,
        status: mapQueueStatusToOccurrenceStatus(job.status),
        scheduledAt,
        startedAt: job.startedAt ?? undefined,
        finishedAt: job.finishedAt ?? undefined,
        error: job.lastError ?? undefined,
        sourceType: job.sourceType === 'recurring_task' ? 'recurring-task' : 'cron',
        sourceId: job.sourceId || job.id,
        queueJobId: job.id,
        linkType: job.runId ? 'run' : undefined,
        linkId: job.runId ?? undefined,
      });
    });

    // 2. Process scheduled cron jobs
    cronJobs.forEach((job) => {
      if (!job.enabled) return;

      // Get all occurrences for this day
      let nextRun = computeNextCronRunAt(job.cronExpression, dayStart);
      while (nextRun && nextRun <= dayEnd) {
        const isDue = isCronJobDue(job, nextRun);
        let status: OccurrenceStatus = 'upcoming';

        if (nextRun < dayStart) {
          status = 'missed';
        } else if (nextRun <= now) {
          // Check if there's a run record for this occurrence
          // For now, infer from cron job state
          if (job.lastRunAt && job.lastRunAt >= nextRun - 60000 && job.lastRunAt <= nextRun + 60000) {
            if (job.lastRunAt && job.lastRunAt >= nextRun - 60000 && job.lastRunAt <= nextRun + 60000) {
              // Assume completed if last run was around this scheduled time
              status = 'completed';
            } else if (isDue) {
              status = 'queued';
            } else status = 'completed';
          } else if (isDue) {
            status = 'queued';
          }
        }

        results.push({
          id: `${job.id}-${nextRun}`,
          name: job.name,
          targetPath:
            targetPaths.get(job.departmentId || job.teamId || job.projectId || job.backendJobId || '') ||
            job.departmentId ||
            job.teamId ||
            job.projectId ||
            job.backendJobId ||
            'Unknown',
          status,
          scheduledAt: nextRun,
          sourceType: 'cron',
          sourceId: job.id,
        });

        nextRun = computeNextCronRunAt(job.cronExpression, nextRun + 1000);
      }
    });

    // Process recurring tasks
    allTasks.forEach((task) => {
      if (!task.recurrence || task.recurrence.type === 'none') return;

      const dueTasks = findDueRecurringTasks([task], dayEnd);
      dueTasks.forEach((dueTask) => {
        let status: OccurrenceStatus = 'upcoming';
        const scheduledAt = dueTask.dueAt || dayStart;
        const taskStatus = task.status;

        if (taskStatus === 'completed') status = 'completed';
        else if (taskStatus === 'in_progress') status = 'running';
        else if (taskStatus === 'blocked') status = 'blocked';
        else if (taskStatus === 'ready_for_review') status = 'needs-review';
        else if (taskStatus === 'cancelled') status = 'cancelled';
        else if (scheduledAt < now && taskStatus === 'planned') status = 'overdue';

        results.push({
          id: `${task.id}-${scheduledAt}`,
          name: task.title,
          targetPath: targetPaths.get(task.departmentId || task.teamId || task.projectId || '') || 'Unknown',
          status,
          scheduledAt,
          startedAt: task.startedAt,
          finishedAt: task.completedAt,
          sourceType: 'recurring-task',
          sourceId: task.id,
          linkType: 'task',
          linkId: task.id,
        });
      });
    });

    return results.toSorted((a, b) => a.scheduledAt - b.scheduledAt);
  }, [selectedDate, queueJobs, cronJobs, allTasks, targetPaths]);

  // Apply filters
  const filteredOccurrences = useMemo(() => {
    return occurrences.filter((occ) => {
      if (filters.departmentId && !occ.targetPath.includes(targetPaths.get(filters.departmentId) || '')) return false;
      if (filters.teamId && !occ.targetPath.includes(targetPaths.get(filters.teamId) || '')) return false;
      if (filters.projectId && !occ.targetPath.includes(targetPaths.get(filters.projectId) || '')) return false;
      if (filters.status && occ.status !== filters.status) return false;
      return true;
    });
  }, [occurrences, filters, targetPaths]);

  // Compute summary across all occurrences resolved for the selected date (including overnight SQLite jobs)
  useEffect(() => {
    const s: ScheduleSummary = {
      total: occurrences.length,
      completed: 0,
      running: 0,
      upcoming: 0,
      queued: 0,
      needsAttention: 0,
      needsAttentionBreakdown: {
        failed: 0,
        blocked: 0,
        interrupted: 0,
        missed: 0,
        overdue: 0,
        'needs-review': 0,
        cancelled: 0,
        skipped: 0,
      },
      cancelled: 0,
      skipped: 0,
    };

    occurrences.forEach((occ) => {
      switch (occ.status) {
        case 'completed':
          s.completed++;
          break;
        case 'running':
          s.running++;
          break;
        case 'upcoming':
          s.upcoming++;
          break;
        case 'queued':
          s.queued++;
          break;
        case 'failed':
          s.needsAttentionBreakdown.failed++;
          s.needsAttention++;
          break;
        case 'blocked':
          s.needsAttentionBreakdown.blocked++;
          s.needsAttention++;
          break;
        case 'interrupted':
          s.needsAttentionBreakdown.interrupted++;
          s.needsAttention++;
          break;
        case 'missed':
          s.needsAttentionBreakdown.missed++;
          s.needsAttention++;
          break;
        case 'overdue':
          s.needsAttentionBreakdown.overdue++;
          s.needsAttention++;
          break;
        case 'needs-review':
          s.needsAttentionBreakdown['needs-review']++;
          s.needsAttention++;
          break;
        case 'cancelled':
          s.needsAttentionBreakdown.cancelled++;
          s.cancelled++;
          break;
        case 'skipped':
          s.needsAttentionBreakdown.skipped++;
          s.skipped++;
          break;
      }
    });

    setSummary(s);
  }, [occurrences, selectedDate]);

  // Next upcoming occurrence
  const nextUpcoming = useMemo(() => {
    const now = Date.now();
    return filteredOccurrences
      .filter((o) => o.scheduledAt >= now && ['upcoming', 'queued'].includes(o.status))
      .toSorted((a, b) => a.scheduledAt - b.scheduledAt)[0];
  }, [filteredOccurrences]);

  const handleDateChange = (
    ...[, date]: Parameters<NonNullable<React.ComponentProps<typeof DatePicker>['onChange']>>
  ) => {
    if (date && date.isValid()) setSelectedDate(date.toDate());
  };

  const handleFilterChange = (key: string, value: string) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const handleClearFilters = () => {
    setFilters({ departmentId: '', teamId: '', projectId: '', status: '' });
  };

  useEffect(() => {
    let cancelled = false;
    const loadPausedState = async () => {
      try {
        const eco = (ipcBridge as unknown as AutomationEcosystemBridge).ecosystem;
        const fromBridge = await eco?.getPauseAll?.();
        if (!cancelled && fromBridge !== undefined && fromBridge !== null) {
          setAutomationsPaused(parsePausedFlag(fromBridge));
          return;
        }
        const saved = await ipcBridge.org?.loadData?.(PAUSE_ALL_STORAGE_KEY);
        if (!cancelled && saved !== undefined && saved !== null) {
          setAutomationsPaused(parsePausedFlag(saved));
        }
      } catch {
        // Non-fatal fallback to local state
      }
    };
    void loadPausedState();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleTogglePauseAll = useCallback(async () => {
    const nextPaused = !automationsPaused;
    setTogglingPause(true);
    try {
      const eco = (ipcBridge as unknown as AutomationEcosystemBridge).ecosystem;
      await eco?.setPauseAll?.(nextPaused);
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(PAUSE_ALL_STORAGE_KEY, String(nextPaused));
        } catch {
          // Non-fatal
        }
      }
      await ipcBridge.org?.saveData?.(PAUSE_ALL_STORAGE_KEY, String(nextPaused))?.catch(() => {});
      setAutomationsPaused(nextPaused);
      if (nextPaused) {
        Message.warning(t('ecosystem.automation.pausedToast'));
      } else {
        Message.success(t('ecosystem.automation.resumedToast'));
      }
    } finally {
      setTogglingPause(false);
    }
  }, [automationsPaused, t]);

  const handleRunNow = useCallback(
    async (jobId: string) => {
      if (automationsPaused) {
        Message.warning(t('ecosystem.automation.pausedCannotRun'));
        return;
      }
      const cronJob = cronJobs.find((c) => c.id === jobId);
      const queueJob = queueJobs.find((q) => q.id === jobId || q.sourceId === jobId);
      if (!cronJob && !queueJob) {
        Message.warning(t('ecosystem.automation.runNowMissingJob'));
        return;
      }
      const displayName = cronJob?.name ?? queueJob?.name ?? jobId;
      setRunningJobId(jobId);
      try {
        const eco = (ipcBridge as unknown as AutomationEcosystemBridge).ecosystem;
        if (eco?.runJobNow) {
          await eco.runJobNow({
            jobId: queueJob?.id,
            sourceId: cronJob?.id ?? queueJob?.sourceId ?? jobId,
            name: displayName,
            directive: cronJob?.taskDirective ?? queueJob?.directive ?? displayName,
            departmentId: cronJob?.departmentId ?? queueJob?.departmentId ?? null,
            projectId: cronJob?.projectId ?? queueJob?.projectId ?? null,
            teamId: cronJob?.teamId ?? queueJob?.teamId ?? null,
          });
          await refreshQueueJobs();
        } else if (cronJob) {
          await runOrgCronJob(cronJob.id);
        }
        Message.success(t('ecosystem.automation.runNowSuccess', { name: displayName }));
      } catch {
        Message.error(t('ecosystem.automation.runNowError', { name: displayName }));
      } finally {
        setRunningJobId(null);
      }
    },
    [automationsPaused, cronJobs, queueJobs, refreshQueueJobs, runOrgCronJob, t]
  );

  // Summary Cards
  const summaryCards = [
    {
      key: 'total',
      label: t('automation.totalScheduled', { defaultValue: 'Total Scheduled' }),
      value: summary.total,
      color: 'var(--color-primary-6)',
    },
    {
      key: 'completed',
      label: t('automation.completed', { defaultValue: 'Completed' }),
      value: summary.completed,
      color: 'var(--color-success-6)',
    },
    {
      key: 'running',
      label: t('automation.running', { defaultValue: 'Running' }),
      value: summary.running,
      color: 'var(--color-primary-6)',
    },
    {
      key: 'upcoming',
      label: t('automation.upcoming', { defaultValue: 'Upcoming' }),
      value: summary.upcoming,
      color: 'var(--color-info-6)',
    },
    {
      key: 'queued',
      label: t('automation.queued', { defaultValue: 'Queued' }),
      value: summary.queued,
      color: 'var(--color-warning-6)',
    },
    {
      key: 'needsAttention',
      label: t('automation.needsAttention', { defaultValue: 'Needs Attention' }),
      value: summary.needsAttention,
      color: 'var(--color-error-6)',
    },
  ];

  return (
    <OrgCardShell
      cardId='automation'
      cardTitle={t('automation.title', { defaultValue: 'Automation Dashboard' })}
      routePath='/automation'
    >
      <div className='h-full overflow-y-auto'>
        <div className={styles.container}>
          {/* Header */}
          <div className={styles.header}>
            <div className={styles.headerLeft}>
              <h1 className={classNames(styles.title, 'text-t-primary')}>
                {t('automation.title', { defaultValue: 'Automation Dashboard' })}
              </h1>
              <div className={styles.breadcrumb}>
                <span>{t('automation.organization', { defaultValue: 'Organization' })}</span>
                <ArrowRight size={14} fill='var(--color-text-3)' />
                <span>{t('automation.automation', { defaultValue: 'Automation' })}</span>
              </div>
            </div>
            <div className={styles.headerRight}>
              <Tag
                size='medium'
                color={automationsPaused ? 'red' : 'green'}
                data-testid='automation-global-status-badge'
              >
                {automationsPaused ? t('ecosystem.automation.pausedBadge') : t('ecosystem.automation.activeBadge')}
              </Tag>
              <Popconfirm
                title={
                  automationsPaused
                    ? t('ecosystem.automation.resumeConfirmTitle')
                    : t('ecosystem.automation.pauseConfirmTitle')
                }
                content={
                  automationsPaused
                    ? t('ecosystem.automation.resumeConfirmContent')
                    : t('ecosystem.automation.pauseConfirmContent')
                }
                onOk={handleTogglePauseAll}
              >
                <Button
                  type={automationsPaused ? 'primary' : 'outline'}
                  status={automationsPaused ? 'success' : 'danger'}
                  loading={togglingPause}
                  icon={automationsPaused ? <PlayOne size={14} /> : <PauseOne size={14} />}
                  data-testid='automation-pause-all-btn'
                >
                  {automationsPaused ? t('ecosystem.automation.resumeAll') : t('ecosystem.automation.pauseAll')}
                </Button>
              </Popconfirm>
              <DatePicker
                value={selectedDate}
                onChange={handleDateChange}
                format='YYYY-MM-DD'
                placeholder={t('automation.selectDate', { defaultValue: 'Select date' })}
                style={{ width: 180 }}
                className={styles.datePicker}
              />
              <Button type='primary' icon={<PlayOne size={14} />} onClick={() => setShowScheduleManager(true)}>
                {t('automation.manageSchedules', { defaultValue: 'Manage Schedules' })}
              </Button>
            </div>
          </div>

          {automationsPaused && (
            <Alert
              type='warning'
              banner
              data-testid='automation-paused-banner'
              content={t('ecosystem.automation.pausedBanner')}
            />
          )}

          {/* Summary Cards */}
          <div
            className={styles.summaryGrid}
            role='region'
            aria-label={t('automation.todayAtAGlance', { defaultValue: 'Today at a Glance' })}
          >
            {summaryCards.map((card) => (
              <Card key={card.key} className={styles.summaryCard} style={{ borderLeft: `4px solid ${card.color}` }}>
                <div className={styles.summaryCardContent}>
                  <div className={styles.summaryCardLabel}>{card.label}</div>
                  <div className={styles.summaryCardValue} style={{ color: card.color }}>
                    {card.value}
                  </div>
                  {card.key === 'completed' && summary.total > 0 && (
                    <div className={styles.progressContainer}>
                      <div
                        className={styles.progressBar}
                        role='progressbar'
                        aria-valuenow={summary.completed}
                        aria-valuemin={0}
                        aria-valuemax={summary.total}
                      >
                        <div
                          className={styles.progressFill}
                          style={{
                            width: `${(summary.completed / summary.total) * 100}%`,
                            backgroundColor: 'var(--color-success-6)',
                          }}
                        />
                      </div>
                      <div className={styles.progressText}>
                        {t('automation.progressText', {
                          defaultValue: '{{completed}} of {{total}} completed',
                          completed: summary.completed,
                          total: summary.total,
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </Card>
            ))}
          </div>

          {/* Needs Attention Breakdown */}
          {summary.needsAttention > 0 && (
            <Card className={styles.needsAttentionCard}>
              <div className={styles.needsAttentionHeader}>
                <Attention size={16} fill='var(--color-error-6)' />
                <span>{t('automation.needsAttentionBreakdown', { defaultValue: 'Needs Attention Breakdown' })}</span>
              </div>
              <div className={styles.needsAttentionGrid}>
                {Object.entries(summary.needsAttentionBreakdown).map(
                  ([status, count]) =>
                    count > 0 && (
                      <div
                        key={status}
                        className={styles.needsAttentionItem}
                        style={{ borderColor: getStatusColor(status) }}
                      >
                        <Tag color={getStatusColor(status)} size='small'>
                          {t(`automation.status.${status}`, { defaultValue: getStatusLabel(status) })}
                        </Tag>
                        <span className={styles.needsAttentionCount}>{count}</span>
                      </div>
                    )
                )}
                {summary.cancelled > 0 && (
                  <div
                    key='cancelled'
                    className={styles.needsAttentionItem}
                    style={{ borderColor: 'var(--color-text-3)' }}
                  >
                    <Tag color='default' size='small'>
                      {t('automation.status.cancelled', { defaultValue: 'Cancelled' })}
                    </Tag>
                    <span className={styles.needsAttentionCount}>{summary.cancelled}</span>
                  </div>
                )}
                {summary.skipped > 0 && (
                  <div
                    key='skipped'
                    className={styles.needsAttentionItem}
                    style={{ borderColor: 'var(--color-text-3)' }}
                  >
                    <Tag color='default' size='small'>
                      {t('automation.status.skipped', { defaultValue: 'Skipped' })}
                    </Tag>
                    <span className={styles.needsAttentionCount}>{summary.skipped}</span>
                  </div>
                )}
              </div>
            </Card>
          )}

          {/* Next Upcoming Highlight */}
          {nextUpcoming && (
            <Card className={styles.nextUpcomingCard}>
              <div className={styles.nextUpcomingHeader}>
                <Lock size={16} theme='outline' fill='var(--color-primary-6)' />
                <span>{t('automation.nextScheduled', { defaultValue: 'Next Scheduled Run' })}</span>
              </div>
              <div className={styles.nextUpcomingContent}>
                <div className={styles.nextUpcomingName}>{nextUpcoming.name}</div>
                <div className={styles.nextUpcomingMeta}>
                  <span>{nextUpcoming.targetPath}</span>
                  <span className={styles.nextUpcomingTime}>
                    {t('automation.at', { defaultValue: 'at' })} {formatTime(nextUpcoming.scheduledAt)}
                  </span>
                </div>
              </div>
            </Card>
          )}

          {/* Tabs */}
          <Tabs activeTab={activeTab} onChange={(key) => setActiveTab(key as typeof activeTab)} className={styles.tabs}>
            <Tabs.TabPane key='today' title={t('automation.today', { defaultValue: 'Today' })}>
              <TimelineView
                occurrences={filteredOccurrences}
                selectedDate={selectedDate}
                targetPaths={targetPaths}
                onRunNow={handleRunNow}
                runningJobId={runningJobId}
                isToday={activeTab === 'today'}
              />
            </Tabs.TabPane>
            <Tabs.TabPane key='upcoming' title={t('automation.upcoming', { defaultValue: 'Upcoming' })}>
              <UpcomingHistoryView
                occurrences={filteredOccurrences}
                targetPaths={targetPaths}
                filters={filters}
                onFilterChange={handleFilterChange}
                onClearFilters={handleClearFilters}
                onRunNow={handleRunNow}
                runningJobId={runningJobId}
                onCreateAutomation={() => setShowScheduleManager(true)}
                mode='upcoming'
              />
            </Tabs.TabPane>
            <Tabs.TabPane key='history' title={t('automation.history', { defaultValue: 'History' })}>
              <UpcomingHistoryView
                occurrences={filteredOccurrences}
                targetPaths={targetPaths}
                filters={filters}
                onFilterChange={handleFilterChange}
                onClearFilters={handleClearFilters}
                onRunNow={handleRunNow}
                runningJobId={runningJobId}
                onCreateAutomation={() => setShowScheduleManager(true)}
                mode='history'
              />
            </Tabs.TabPane>
            <Tabs.TabPane key='schedules' title={t('automation.schedules', { defaultValue: 'Schedules' })}>
              <SchedulesView
                cronJobs={cronJobs}
                tasks={allTasks}
                targetPaths={targetPaths}
                onRunNow={handleRunNow}
                runningJobId={runningJobId}
                onEdit={() => setShowScheduleManager(true)}
              />
            </Tabs.TabPane>
          </Tabs>

          {/* Schedule Manager Modal */}
          <OrgCronJobManager open={showScheduleManager} onClose={() => setShowScheduleManager(false)} />
        </div>
      </div>
    </OrgCardShell>
  );
};

// Timeline View Component
const TimelineView: React.FC<{
  occurrences: TimelineOccurrence[];
  selectedDate: Date;
  targetPaths: Map<string, string>;
  onRunNow: (jobId: string) => void;
  runningJobId: string | null;
  isToday: boolean;
}> = ({ occurrences, selectedDate, onRunNow, runningJobId, isToday }) => {
  const { t } = useTranslation();
  const now = Date.now();
  const dayStart = new Date(selectedDate).setHours(0, 0, 0, 0);
  const dayEnd = dayStart + 24 * 60 * 60 * 1000 - 1;

  const dayOccurrences = occurrences.filter(
    (o) => (o.scheduledAt >= dayStart && o.scheduledAt <= dayEnd) || Boolean(o.queueJobId)
  );

  if (dayOccurrences.length === 0) {
    return (
      <div className={styles.emptyState}>
        <Calendar size={48} fill='var(--color-text-3)' />
        <p>{t('automation.noOccurrences', { defaultValue: 'No scheduled occurrences for this day.' })}</p>
      </div>
    );
  }

  return (
    <div className={styles.timeline}>
      {dayOccurrences.map((occ, index) => {
        const isNext =
          isToday &&
          occ.scheduledAt >= now &&
          !dayOccurrences
            .slice(0, index)
            .some((o) => o.scheduledAt >= now && ['upcoming', 'queued'].includes(o.status));

        return (
          <div
            key={occ.id}
            className={classNames(styles.timelineRow, isNext && styles.timelineRowNext)}
            style={{ borderLeftColor: getStatusColor(occ.status) }}
          >
            <div className={styles.timelineTime}>
              <div className={styles.timelineDot} style={{ backgroundColor: getStatusColor(occ.status) }} />
              <span className={styles.timelineTimeText}>
                {occ.scheduledAt
                  ? formatTime(occ.scheduledAt)
                  : t('automation.timeNotSet', { defaultValue: 'Time not set' })}
              </span>
            </div>
            <div className={styles.timelineContent}>
              <div className={styles.timelineName}>{occ.name}</div>
              <div className={styles.timelinePath}>{occ.targetPath}</div>
              <div className={styles.timelineMeta}>
                <Tag color={getStatusColor(occ.status)} size='small'>
                  {t(`automation.status.${occ.status}`, { defaultValue: getStatusLabel(occ.status) })}
                </Tag>
                {occ.startedAt && (
                  <span className={styles.timelineDetail}>
                    {t('automation.started', { defaultValue: 'Started' })} {formatTime(occ.startedAt)}
                  </span>
                )}
                {occ.finishedAt && (
                  <span className={styles.timelineDetail}>
                    {t('automation.finished', { defaultValue: 'Finished' })} {formatTime(occ.finishedAt)}
                  </span>
                )}
                {occ.error && (
                  <Tooltip content={occ.error} position='right'>
                    <span className={styles.timelineError}>
                      <Attention size={12} fill='var(--color-error-6)' />
                      {t('automation.error', { defaultValue: 'Error' })}
                    </span>
                  </Tooltip>
                )}
                {occ.blocker && (
                  <Tooltip content={occ.blocker} position='right'>
                    <span className={styles.timelineBlocker}>
                      <Attention size={12} fill='var(--color-warning-6)' />
                      {t('automation.blocked', { defaultValue: 'Waiting for dependency' })}
                    </span>
                  </Tooltip>
                )}
              </div>
              {occ.linkId && occ.linkType && (
                <Button
                  type='text'
                  size='small'
                  className={styles.timelineLink}
                  onClick={() => {
                    // Navigate to linked resource
                  }}
                >
                  {t(`automation.link.${occ.linkType}`, { defaultValue: occ.linkType })}
                </Button>
              )}
              {occ.sourceType === 'cron' && (
                <Button
                  type='text'
                  size='small'
                  loading={runningJobId === occ.sourceId}
                  className={styles.timelineLink}
                  onClick={() => onRunNow(occ.sourceId)}
                >
                  {runningJobId === occ.sourceId
                    ? t('ecosystem.automation.runningNow')
                    : t('ecosystem.automation.runNow')}
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};

// Upcoming/History View Component
const UpcomingHistoryView: React.FC<{
  occurrences: TimelineOccurrence[];
  targetPaths: Map<string, string>;
  filters: Record<string, string>;
  onFilterChange: (key: string, value: string) => void;
  onClearFilters: () => void;
  onRunNow: (jobId: string) => void;
  runningJobId: string | null;
  onCreateAutomation?: () => void;
  mode: 'upcoming' | 'history';
}> = ({
  occurrences,
  targetPaths,
  filters,
  onFilterChange,
  onClearFilters,
  onRunNow,
  runningJobId,
  onCreateAutomation,
  mode,
}) => {
  const { t } = useTranslation();
  const now = Date.now();

  const filtered = occurrences.filter((o) => {
    if (mode === 'upcoming') return o.scheduledAt >= now;
    return o.scheduledAt < now;
  });

  const departments = Array.from(targetPaths.entries())
    .filter(([id]) => id.startsWith('dept-'))
    .map(([id, name]) => ({ value: id, label: name }));

  const teams = Array.from(targetPaths.entries())
    .filter(([id]) => id.startsWith('team-'))
    .map(([id, name]) => ({ value: id, label: name }));

  const statuses = [
    { value: 'completed', label: t('automation.status.completed', { defaultValue: 'Completed' }) },
    { value: 'running', label: t('automation.status.running', { defaultValue: 'Running' }) },
    { value: 'upcoming', label: t('automation.status.upcoming', { defaultValue: 'Upcoming' }) },
    { value: 'queued', label: t('automation.status.queued', { defaultValue: 'Queued' }) },
    { value: 'failed', label: t('automation.status.failed', { defaultValue: 'Failed' }) },
    { value: 'blocked', label: t('automation.status.blocked', { defaultValue: 'Blocked' }) },
    { value: 'interrupted', label: t('automation.status.interrupted', { defaultValue: 'Interrupted' }) },
    { value: 'missed', label: t('automation.status.missed', { defaultValue: 'Missed' }) },
    { value: 'overdue', label: t('automation.status.overdue', { defaultValue: 'Overdue' }) },
    { value: 'needs-review', label: t('automation.status.needsReview', { defaultValue: 'Needs Review' }) },
    { value: 'cancelled', label: t('automation.status.cancelled', { defaultValue: 'Cancelled' }) },
    { value: 'skipped', label: t('automation.status.skipped', { defaultValue: 'Skipped' }) },
  ];

  const columns = [
    {
      title: t('automation.column.name', { defaultValue: 'Name' }),
      dataIndex: 'name',
      width: 250,
      render: (_: unknown, record: TimelineOccurrence) => (
        <div>
          <div className={styles.tableName}>{record.name}</div>
          <div className={styles.tablePath}>{record.targetPath}</div>
        </div>
      ),
    },
    {
      title: t('automation.column.status', { defaultValue: 'Status' }),
      dataIndex: 'status',
      width: 120,
      render: (_: unknown, record: TimelineOccurrence) => (
        <Tag color={getStatusColor(record.status)} size='small'>
          {t(`automation.status.${record.status}`, { defaultValue: getStatusLabel(record.status) })}
        </Tag>
      ),
    },
    {
      title: t('automation.column.scheduled', { defaultValue: 'Scheduled' }),
      dataIndex: 'scheduledAt',
      width: 160,
      render: (_: unknown, record: TimelineOccurrence) =>
        record.scheduledAt
          ? formatDateTime(record.scheduledAt)
          : t('automation.timeNotSet', { defaultValue: 'Time not set' }),
    },
    {
      title: t('automation.column.started', { defaultValue: 'Started' }),
      dataIndex: 'startedAt',
      width: 160,
      render: (_: unknown, record: TimelineOccurrence) => (record.startedAt ? formatDateTime(record.startedAt) : '-'),
    },
    {
      title: t('automation.column.finished', { defaultValue: 'Finished' }),
      dataIndex: 'finishedAt',
      width: 160,
      render: (_: unknown, record: TimelineOccurrence) => (record.finishedAt ? formatDateTime(record.finishedAt) : '-'),
    },
    {
      title: t('automation.column.actions', { defaultValue: 'Actions' }),
      dataIndex: 'actions',
      width: 120,
      render: (_: unknown, record: TimelineOccurrence) => (
        <div className={styles.tableActions}>
          {record.linkId && record.linkType && (
            <Button type='text' size='small' onClick={() => {}}>
              {t(`automation.link.${record.linkType}`, { defaultValue: record.linkType })}
            </Button>
          )}
          {record.sourceType === 'cron' && (
            <Button
              type='text'
              size='small'
              loading={runningJobId === record.sourceId}
              onClick={() => onRunNow(record.sourceId)}
            >
              {runningJobId === record.sourceId
                ? t('ecosystem.automation.runningNow')
                : t('ecosystem.automation.runNow')}
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className={styles.upcomingHistory}>
      <div className={styles.filterBar}>
        <div className={styles.filterGroup}>
          <Input
            placeholder={t('automation.filter.search', { defaultValue: 'Search...' })}
            style={{ width: 200 }}
            onChange={(value: string) => onFilterChange('search', value)}
          />
          <Select
            style={{ width: 180 }}
            placeholder={t('automation.filter.department', { defaultValue: 'Department' })}
            value={filters.departmentId}
            onChange={(v) => onFilterChange('departmentId', v as string)}
            allowClear
          >
            {departments.map((d) => (
              <Option key={d.value} value={d.value}>
                {d.label}
              </Option>
            ))}
          </Select>
          <Select
            style={{ width: 180 }}
            placeholder={t('automation.filter.team', { defaultValue: 'Team' })}
            value={filters.teamId}
            onChange={(v) => onFilterChange('teamId', v as string)}
            allowClear
          >
            {teams.map((t) => (
              <Option key={t.value} value={t.value}>
                {t.label}
              </Option>
            ))}
          </Select>
          <Select
            style={{ width: 150 }}
            placeholder={t('automation.filter.status', { defaultValue: 'Status' })}
            value={filters.status}
            onChange={(v) => onFilterChange('status', v as string)}
            allowClear
          >
            {statuses.map((s) => (
              <Option key={s.value} value={s.value}>
                <Tag color={getStatusColor(s.value)} size='small'>
                  {s.label}
                </Tag>
              </Option>
            ))}
          </Select>
          {Object.values(filters).some((v) => v) && (
            <Button onClick={onClearFilters} icon={<Refresh size={14} />}>
              {t('automation.clearFilters', { defaultValue: 'Clear' })}
            </Button>
          )}
        </div>
      </div>
      <div className={styles.tableWrapper}>
        {filtered.length === 0 ? (
          <OrgEmptyState
            title={t('common.orgStates.automationEmptyTitle')}
            description={
              mode === 'upcoming'
                ? t('common.orgStates.automationEmptyDescription')
                : t('automation.noData', { defaultValue: 'No history records.' })
            }
            primaryAction={
              onCreateAutomation
                ? { label: t('common.orgStates.automationCreate'), onClick: onCreateAutomation }
                : undefined
            }
          />
        ) : (
          <Table
            columns={columns}
            data={filtered}
            rowKey='id'
            size='small'
            border
            showHeader
            pagination={{ pageSize: 20 }}
          />
        )}
      </div>
    </div>
  );
};

// Schedules View Component
const SchedulesView: React.FC<{
  cronJobs: OrgCronJob[];
  tasks: OrgTask[];
  targetPaths: Map<string, string>;
  onRunNow: (jobId: string) => void;
  runningJobId: string | null;
  onEdit: (job: OrgCronJob) => void;
}> = ({ cronJobs, tasks, targetPaths, onRunNow, runningJobId, onEdit }) => {
  const { t } = useTranslation();

  const recurringTasks = tasks.filter((t) => t.recurrence && t.recurrence.type !== 'none');

  const cronColumns = [
    {
      title: t('automation.column.name', { defaultValue: 'Name' }),
      dataIndex: 'name',
      width: 200,
    },
    {
      title: t('automation.column.target', { defaultValue: 'Target' }),
      dataIndex: 'departmentId',
      width: 200,
      render: (_: unknown, record: OrgCronJob) =>
        targetPaths.get(record.departmentId || record.teamId || record.projectId || record.backendJobId || '') ||
        record.departmentId ||
        record.teamId ||
        record.projectId ||
        record.backendJobId ||
        '',
    },
    {
      title: t('automation.column.recurrence', { defaultValue: 'Recurrence' }),
      dataIndex: 'recurrence',
      width: 180,
      render: (_: unknown, record: OrgCronJob) => record.cronExpression,
    },
    {
      title: t('automation.column.nextRun', { defaultValue: 'Next Run' }),
      dataIndex: 'nextRun',
      width: 180,
      render: (_: unknown, record: OrgCronJob) =>
        formatDateTime(computeNextCronRunAt(record.cronExpression, Date.now()) || 0),
    },
    {
      title: t('automation.column.lastOutcome', { defaultValue: 'Last Outcome' }),
      dataIndex: 'lastOutcome',
      width: 120,
      render: (_: unknown, record: OrgCronJob) =>
        record.lastRunAt ? (
          <Tag color='success' size='small'>
            {t('automation.status.completed', { defaultValue: 'Completed' })}
          </Tag>
        ) : (
          '-'
        ),
    },
    {
      title: t('automation.column.enabled', { defaultValue: 'Enabled' }),
      dataIndex: 'enabled',
      width: 100,
      render: (_: unknown, record: OrgCronJob) => (
        <Tag color={record.enabled ? 'success' : 'default'} size='small'>
          {t(record.enabled ? 'automation.enabled' : 'automation.disabled', {
            defaultValue: record.enabled ? 'Enabled' : 'Disabled',
          })}
        </Tag>
      ),
    },
    {
      title: t('automation.column.actions', { defaultValue: 'Actions' }),
      dataIndex: 'actions',
      width: 200,
      render: (_: unknown, record: OrgCronJob) => (
        <div className={styles.tableActions}>
          <Button type='text' size='small' loading={runningJobId === record.id} onClick={() => onRunNow(record.id)}>
            {runningJobId === record.id ? t('ecosystem.automation.runningNow') : t('ecosystem.automation.runNow')}
          </Button>
          <Button type='text' size='small' onClick={() => onEdit(record)}>
            {t('automation.edit', { defaultValue: 'Edit' })}
          </Button>
        </div>
      ),
    },
  ];

  const taskColumns = [
    {
      title: t('automation.column.name', { defaultValue: 'Name' }),
      dataIndex: 'name',
      width: 200,
      render: (_: unknown, record: OrgTask) => record.title,
    },
    {
      title: t('automation.column.target', { defaultValue: 'Target' }),
      dataIndex: 'target',
      width: 200,
      render: (_: unknown, record: OrgTask) =>
        targetPaths.get(record.departmentId || record.teamId || record.projectId || '') || 'Unknown',
    },
    {
      title: t('automation.column.recurrence', { defaultValue: 'Recurrence' }),
      dataIndex: 'recurrence',
      width: 180,
      render: (_: unknown, record: OrgTask) =>
        `${record.recurrence?.type}${record.recurrence?.interval ? ` every ${record.recurrence.interval}` : ''}`,
    },
    {
      title: t('automation.column.nextRun', { defaultValue: 'Next Due' }),
      dataIndex: 'nextRun',
      width: 180,
      render: (_: unknown, record: OrgTask) =>
        record.dueDate ? formatDateTime(parseDueAtLocal(record.dueDate) || 0) : '-',
    },
    {
      title: t('automation.column.lastOutcome', { defaultValue: 'Status' }),
      dataIndex: 'lastOutcome',
      width: 120,
      render: (_: unknown, record: OrgTask) => (
        <Tag color={STATUS_COLORS[record.status] || 'default'} size='small'>
          {t(`automation.status.${record.status}`, { defaultValue: record.status })}
        </Tag>
      ),
    },
    {
      title: t('automation.column.enabled', { defaultValue: 'Active' }),
      dataIndex: 'enabled',
      width: 100,
      render: (_: unknown, record: OrgTask) => (
        <Tag color={record.status !== 'cancelled' ? 'success' : 'default'} size='small'>
          {t(record.status !== 'cancelled' ? 'automation.active' : 'automation.inactive', {
            defaultValue: record.status !== 'cancelled' ? 'Active' : 'Inactive',
          })}
        </Tag>
      ),
    },
    {
      title: t('automation.column.actions', { defaultValue: 'Actions' }),
      dataIndex: 'actions',
      width: 200,
      render: (_: unknown, _record: OrgTask) => (
        <div className={styles.tableActions}>
          <Button type='text' size='small' onClick={() => {}}>
            {t('automation.viewTask', { defaultValue: 'View Task' })}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className={styles.schedulesView}>
      <div className={styles.sectionHeader}>
        <h3>{t('automation.cronJobs', { defaultValue: 'Cron Jobs' })}</h3>
        <span className={styles.badge}>{cronJobs.length}</span>
      </div>
      {cronJobs.length === 0 ? (
        <Empty
          description={t('automation.noCronJobs', {
            defaultValue: 'No cron jobs configured. Click "Manage Schedules" to create one.',
          })}
          style={{ padding: 48 }}
        />
      ) : (
        <Table
          columns={cronColumns}
          data={cronJobs}
          rowKey='id'
          size='small'
          border
          showHeader
          pagination={{ pageSize: 20 }}
        />
      )}

      <div className={styles.sectionHeader}>
        <h3>{t('automation.recurringTasks', { defaultValue: 'Recurring Tasks' })}</h3>
        <span className={styles.badge}>{recurringTasks.length}</span>
      </div>
      {recurringTasks.length === 0 ? (
        <Empty
          description={t('automation.noRecurringTasks', {
            defaultValue: 'No recurring tasks. Create one from the Tasks view.',
          })}
          style={{ padding: 48 }}
        />
      ) : (
        <Table
          columns={taskColumns}
          data={recurringTasks}
          rowKey='id'
          size='small'
          border
          showHeader
          pagination={{ pageSize: 20 }}
        />
      )}
    </div>
  );
};

import { parseDueAtLocal } from '@/common/org/orgTaskRules';

export default AutomationDashboard;
