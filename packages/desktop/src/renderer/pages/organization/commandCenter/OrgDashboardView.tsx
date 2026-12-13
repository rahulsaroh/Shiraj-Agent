/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Button, DatePicker, Empty, Radio, Select, Tag } from '@arco-design/web-react';
import { SkeletonRows } from '@/renderer/components/org-states';
import { Attention, Calendar, CheckOne, Time, MessageOne, Refresh } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { PRIORITY_WEIGHT, isDueTodayLocal, isDueUpcomingLocal, isTaskOverdue } from '@/common/org/orgTaskRules';
import type { OrgReportPeriod, OrgTask, OrgTaskViewPreset } from '@/types/orgTasks';
import { useOrgStore } from '../store/useOrgStore';
import { useOrgTasksStore } from '../store/useOrgTasksStore';
import { useOrgTelemetryStore } from '../store/useOrgTelemetryStore';
import styles from './CommandCenter.module.css';

type OrgDashboardViewProps = {
  onNavigateTasks: (preset: OrgTaskViewPreset, taskId?: string) => void;
  onOpenChat: (task: OrgTask) => void;
};

const STALE_ACTIVITY_MS = 15 * 60 * 1000;

export const OrgDashboardView: React.FC<OrgDashboardViewProps> = ({ onNavigateTasks, onOpenChat }) => {
  const { t } = useTranslation();
  const { hierarchy, projects, members } = useOrgStore();
  const {
    tasks,
    report,
    loadingTasks,
    loadingReport,
    tasksError,
    reportError,
    syncError,
    refreshTasks,
    refreshReport,
    syncBackend,
  } = useOrgTasksStore();
  const telemetry = useOrgTelemetryStore();

  const [period, setPeriod] = useState<OrgReportPeriod>('today');
  const [customRange, setCustomRange] = useState<[number, number] | null>(null);
  const [departmentFilter, setDepartmentFilter] = useState<string | undefined>(undefined);
  const [projectFilter, setProjectFilter] = useState<string | undefined>(undefined);
  const [teamFilter, setTeamFilter] = useState<string | undefined>(undefined);
  const [drilldownTitle, setDrilldownTitle] = useState<string | null>(null);
  const [drilldownTaskIds, setDrilldownTaskIds] = useState<string[] | null>(null);

  useEffect(() => {
    void refreshTasks({
      departmentId: departmentFilter,
      projectId: projectFilter,
      teamId: teamFilter,
      limit: -1,
    });
    void refreshReport({
      period,
      customStart: customRange?.[0],
      customEnd: customRange?.[1],
      departmentId: departmentFilter,
      projectId: projectFilter,
      teamId: teamFilter,
    });
  }, [period, customRange, departmentFilter, projectFilter, teamFilter, refreshTasks, refreshReport]);

  const memberById = useMemo(() => {
    const map = new Map(members.map((m) => [m.id, m]));
    return map;
  }, [members]);

  const allTeams = useMemo(() => hierarchy.departments.flatMap((d) => d.teams), [hierarchy.departments]);

  const now = Date.now();

  const todaysPriorities = useMemo(() => {
    return tasks
      .filter((t) => {
        if (t.status === 'completed' || t.status === 'cancelled') return false;
        return isTaskOverdue(t, now) || isDueTodayLocal(t, now) || t.priority === 'urgent' || t.priority === 'high';
      })
      .toSorted((a, b) => {
        const aOver = isTaskOverdue(a, now) ? 1 : 0;
        const bOver = isTaskOverdue(b, now) ? 1 : 0;
        if (aOver !== bOver) return bOver - aOver;
        const pDiff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
        if (pDiff !== 0) return pDiff;
        if (a.dueAt != null && b.dueAt != null) return a.dueAt - b.dueAt;
        if (a.dueAt != null) return -1;
        if (b.dueAt != null) return 1;
        return b.updatedAt - a.updatedAt;
      })
      .slice(0, 8);
  }, [tasks, now]);

  const needsAttention = useMemo(() => {
    return tasks.filter((t) => t.status === 'blocked' || t.status === 'ready_for_review').slice(0, 8);
  }, [tasks]);

  const workInProgress = useMemo(() => {
    return tasks.filter((t) => t.status === 'in_progress').slice(0, 8);
  }, [tasks]);

  const recentCompletions = useMemo(() => {
    return tasks
      .filter((t) => t.status === 'completed')
      .toSorted((a, b) => (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt))
      .slice(0, 5);
  }, [tasks]);

  const upcomingDeadlines = useMemo(() => {
    return tasks
      .filter((t) => isDueUpcomingLocal(t, now))
      .toSorted((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0))
      .slice(0, 5);
  }, [tasks, now]);

  const maxTrendCount = useMemo(() => {
    if (!report?.trend.length) return 1;
    return Math.max(1, ...report.trend.map((pt) => pt.completedCount));
  }, [report]);

  const drilldownTasks = useMemo(() => {
    if (!drilldownTaskIds) return [];
    const idSet = new Set(drilldownTaskIds);
    return tasks.filter((t) => idSet.has(t.id));
  }, [tasks, drilldownTaskIds]);

  const getExecutionBadge = (task: OrgTask) => {
    const member = task.ownerMemberId ? memberById.get(task.ownerMemberId) : undefined;
    const nodeStatus = (task.ownerMemberId && telemetry.nodeStatuses[task.ownerMemberId]) || member?.status;
    const ticker = task.teamId ? telemetry.activityTicker[task.teamId] : undefined;
    const lastSeen = ticker?.timestamp ?? member?.lastActiveAt ?? null;
    const isStale = lastSeen == null || now - lastSeen > STALE_ACTIVITY_MS;

    if (!nodeStatus || isStale) {
      return {
        label: lastSeen
          ? t('team.organization.commandCenter.lastSeenAt', {
              defaultValue: 'Status unknown · last seen {{time}}',
              time: new Date(lastSeen).toLocaleTimeString(),
            })
          : t('team.organization.commandCenter.statusUnknown', { defaultValue: 'Status unknown' }),
        color: 'gray',
        activity: ticker?.message,
      };
    }

    return {
      label: `${nodeStatus} · ${new Date(lastSeen).toLocaleTimeString()}`,
      color: nodeStatus === 'error' ? 'red' : nodeStatus === 'working' ? 'arcoblue' : 'green',
      activity: ticker?.message,
    };
  };

  return (
    <div className='flex flex-col gap-16px'>
      {/* Filter & Period Toolbar */}
      <div className='flex items-center justify-between gap-12px flex-wrap'>
        <div className='flex items-center gap-8px flex-wrap'>
          <Select
            style={{ width: 160 }}
            size='small'
            allowClear
            value={departmentFilter}
            onChange={setDepartmentFilter}
            placeholder={t('team.organization.commandCenter.fields.department', { defaultValue: 'All Departments' })}
          >
            {hierarchy.departments.map((d) => (
              <Select.Option key={d.id} value={d.id}>
                {d.name}
              </Select.Option>
            ))}
          </Select>
          <Select
            style={{ width: 160 }}
            size='small'
            allowClear
            value={projectFilter}
            onChange={setProjectFilter}
            placeholder={t('team.organization.commandCenter.fields.project', { defaultValue: 'All Projects' })}
          >
            {projects.map((p) => (
              <Select.Option key={p.id} value={p.id}>
                {p.name}
              </Select.Option>
            ))}
          </Select>
          <Select
            style={{ width: 150 }}
            size='small'
            allowClear
            value={teamFilter}
            onChange={setTeamFilter}
            placeholder={t('team.organization.commandCenter.fields.team', { defaultValue: 'All Teams' })}
          >
            {allTeams.map((tm) => (
              <Select.Option key={tm.id} value={tm.id}>
                {tm.name}
              </Select.Option>
            ))}
          </Select>
        </div>

        <div className='flex items-center gap-8px flex-wrap'>
          <Radio.Group type='button' size='small' value={period} onChange={(val) => setPeriod(val as OrgReportPeriod)}>
            <Radio value='today'>{t('team.organization.commandCenter.period.today', { defaultValue: 'Today' })}</Radio>
            <Radio value='week'>
              {t('team.organization.commandCenter.period.week', { defaultValue: 'This Week' })}
            </Radio>
            <Radio value='month'>
              {t('team.organization.commandCenter.period.month', { defaultValue: 'This Month' })}
            </Radio>
            <Radio value='custom'>
              {t('team.organization.commandCenter.period.custom', { defaultValue: 'Custom' })}
            </Radio>
          </Radio.Group>
          {period === 'custom' && (
            <DatePicker.RangePicker
              size='small'
              onChange={(_dateStr, dates) => {
                if (dates && dates[0] && dates[1]) {
                  setCustomRange([dates[0].valueOf(), dates[1].valueOf()]);
                }
              }}
            />
          )}
          <Button size='small' icon={<Refresh size={14} />} onClick={() => void syncBackend()}>
            {t('common.refresh', { defaultValue: 'Sync' })}
          </Button>
        </div>
      </div>

      {syncError && <Alert type='warning' content={syncError} />}
      {tasksError && <Alert type='error' content={tasksError} />}
      {reportError && <Alert type='error' content={reportError} />}

      {/* Summary Metric Cards */}
      {loadingReport && !report ? (
        <div className='py-20px' data-testid='org-dashboard-skeleton'>
          <SkeletonRows rows={4} />
        </div>
      ) : report ? (
        <>
          <div className={styles.grid4}>
            <div
              className={styles.metricCard}
              role='button'
              tabIndex={0}
              onClick={() => {
                setDrilldownTitle(
                  t('team.organization.commandCenter.metrics.completedInPeriod', {
                    defaultValue: 'Completed in period',
                  })
                );
                setDrilldownTaskIds(report.completedTaskIds);
              }}
              onKeyDown={(e) => e.key === 'Enter' && setDrilldownTaskIds(report.completedTaskIds)}
            >
              <div className={styles.metricValue}>{report.completedInPeriod}</div>
              <div className={styles.metricLabel}>
                {t('team.organization.commandCenter.metrics.completedInPeriod', {
                  defaultValue: 'Completed in period (events)',
                })}
              </div>
            </div>

            <div
              className={styles.metricCard}
              role='button'
              tabIndex={0}
              onClick={() => onNavigateTasks('all')}
              onKeyDown={(e) => e.key === 'Enter' && onNavigateTasks('all')}
            >
              <div className={styles.metricValue}>{report.currentlyInProgress}</div>
              <div className={styles.metricLabel}>
                {t('team.organization.commandCenter.metrics.inProgressSnapshot', {
                  defaultValue: 'In progress (current snapshot)',
                })}
              </div>
            </div>

            <div
              className={styles.metricCard}
              role='button'
              tabIndex={0}
              onClick={() => onNavigateTasks('blocked')}
              onKeyDown={(e) => e.key === 'Enter' && onNavigateTasks('blocked')}
            >
              <div className={styles.metricValue}>{report.currentlyBlocked}</div>
              <div className={styles.metricLabel}>
                {t('team.organization.commandCenter.metrics.blockedSnapshot', {
                  defaultValue: 'Blocked (current snapshot)',
                })}
              </div>
            </div>

            <div
              className={styles.metricCard}
              role='button'
              tabIndex={0}
              onClick={() => onNavigateTasks('overdue')}
              onKeyDown={(e) => e.key === 'Enter' && onNavigateTasks('overdue')}
            >
              <div className={styles.metricValue}>{report.currentlyOverdue}</div>
              <div className={styles.metricLabel}>
                {t('team.organization.commandCenter.metrics.overdueSnapshot', {
                  defaultValue: 'Overdue (current snapshot)',
                })}
              </div>
            </div>
          </div>

          {report.unknownCompletionHistoryCount > 0 && (
            <Alert
              type='info'
              content={t('team.organization.commandCenter.unknownHistoryNotice', {
                defaultValue:
                  '{{count}} older completed task(s) lack verified completion timestamps and are excluded from historical trend charts.',
                count: report.unknownCompletionHistoryCount,
              })}
            />
          )}
        </>
      ) : null}

      {/* Four Principal Dashboard Areas */}
      {loadingTasks && tasks.length === 0 ? (
        <div className='py-24px' data-testid='org-dashboard-tasks-skeleton'>
          <SkeletonRows rows={4} />
        </div>
      ) : (
        <div className={styles.grid2}>
          {/* 1. Today's Priorities */}
          <div className={styles.card}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitle}>
                <Calendar size={16} />
                {t('team.organization.commandCenter.sections.todaysPriorities', {
                  defaultValue: "Today's Priorities",
                })}
              </div>
              <Button type='text' size='mini' onClick={() => onNavigateTasks('today')}>
                {t('common.viewAll', { defaultValue: 'View all' })}
              </Button>
            </div>
            {todaysPriorities.length === 0 ? (
              <Empty
                description={t('team.organization.commandCenter.emptyPriorities', {
                  defaultValue: 'No urgent or due items today.',
                })}
              />
            ) : (
              todaysPriorities.map((task) => (
                <div key={task.id} className={styles.listRow} onClick={() => onNavigateTasks('today', task.id)}>
                  <div className='min-w-0 flex-1 cursor-pointer'>
                    <div className='text-sm font-medium truncate'>{task.title}</div>
                    <div className='text-xs text-t-tertiary'>
                      {task.ownerName ||
                        t('team.organization.commandCenter.unassigned', { defaultValue: 'Unassigned' })}
                      {task.dueDate ? ` · Due ${task.dueDate}` : ''}
                    </div>
                  </div>
                  <div className='flex items-center gap-6px shrink-0'>
                    {isTaskOverdue(task, now) && (
                      <Tag size='small' color='red'>
                        Overdue
                      </Tag>
                    )}
                    <Tag size='small' color={task.priority === 'urgent' ? 'red' : 'orange'}>
                      {task.priority}
                    </Tag>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* 2. Needs Attention */}
          <div className={styles.card}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitle}>
                <Attention size={16} />
                {t('team.organization.commandCenter.sections.needsAttention', {
                  defaultValue: 'Needs Attention',
                })}
              </div>
              <Button type='text' size='mini' onClick={() => onNavigateTasks('needs_review')}>
                {t('common.viewAll', { defaultValue: 'View all' })}
              </Button>
            </div>
            {needsAttention.length === 0 ? (
              <Empty
                description={t('team.organization.commandCenter.emptyAttention', {
                  defaultValue: 'Nothing blocked or awaiting review.',
                })}
              />
            ) : (
              needsAttention.map((task) => (
                <div key={task.id} className={styles.listRow}>
                  <div
                    className='min-w-0 flex-1 cursor-pointer'
                    onClick={() => onNavigateTasks(task.status === 'blocked' ? 'blocked' : 'needs_review', task.id)}
                  >
                    <div className='text-sm font-medium truncate'>{task.title}</div>
                    <div className='text-xs text-t-tertiary truncate'>
                      {task.status === 'blocked'
                        ? task.blockerReason ||
                          t('team.organization.commandCenter.status.blocked', { defaultValue: 'Blocked' })
                        : t('team.organization.commandCenter.readyForReviewHint', {
                            defaultValue: 'Submitted for your review',
                          })}
                    </div>
                  </div>
                  <div className='flex items-center gap-6px shrink-0'>
                    <Button
                      size='mini'
                      type='primary'
                      onClick={() => onNavigateTasks(task.status === 'blocked' ? 'blocked' : 'needs_review', task.id)}
                    >
                      {task.status === 'ready_for_review'
                        ? t('team.organization.commandCenter.actions.review', { defaultValue: 'Review' })
                        : t('team.organization.commandCenter.actions.inspect', { defaultValue: 'Inspect' })}
                    </Button>
                    <Button size='mini' icon={<MessageOne size={13} />} onClick={() => onOpenChat(task)} />
                  </div>
                </div>
              ))
            )}
          </div>

          {/* 3. Work in Progress */}
          <div className={styles.card}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitle}>
                <Time size={16} />
                {t('team.organization.commandCenter.sections.workInProgress', {
                  defaultValue: 'Work in Progress',
                })}
              </div>
            </div>
            {workInProgress.length === 0 ? (
              <Empty
                description={t('team.organization.commandCenter.emptyWip', {
                  defaultValue: 'No active tasks in progress.',
                })}
              />
            ) : (
              workInProgress.map((task) => {
                const exec = getExecutionBadge(task);
                return (
                  <div key={task.id} className={styles.listRow}>
                    <div className='min-w-0 flex-1 cursor-pointer' onClick={() => onNavigateTasks('all', task.id)}>
                      <div className='text-sm font-medium truncate'>{task.title}</div>
                      <div className='text-xs text-t-tertiary truncate'>
                        {task.ownerName ||
                          t('team.organization.commandCenter.unassigned', { defaultValue: 'Unassigned' })}
                        {exec.activity ? ` · ${exec.activity}` : ''}
                      </div>
                    </div>
                    <div className='flex items-center gap-6px shrink-0'>
                      <Tag size='small' color={exec.color}>
                        {exec.label}
                      </Tag>
                      <Button size='mini' icon={<MessageOne size={13} />} onClick={() => onOpenChat(task)} />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* 4. Completed and Upcoming */}
          <div className={styles.card}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitle}>
                <CheckOne size={16} />
                {t('team.organization.commandCenter.sections.completedAndUpcoming', {
                  defaultValue: 'Completed & Upcoming',
                })}
              </div>
            </div>
            <div className='text-xs font-medium text-t-secondary'>
              {t('team.organization.commandCenter.recentCompletions', { defaultValue: 'Recent Completions' })}
            </div>
            {recentCompletions.length === 0 ? (
              <div className='text-xs text-t-tertiary'>
                {t('team.organization.commandCenter.noRecentCompletions', { defaultValue: 'No completed tasks yet.' })}
              </div>
            ) : (
              recentCompletions.map((task) => (
                <div key={task.id} className={styles.listRow} onClick={() => onNavigateTasks('all', task.id)}>
                  <span className='text-xs truncate cursor-pointer'>{task.title}</span>
                  <span className='text-xs text-t-tertiary shrink-0'>
                    {task.completedAt
                      ? new Date(task.completedAt).toLocaleString()
                      : t('team.organization.commandCenter.timeUnknown', { defaultValue: 'Time unknown' })}
                  </span>
                </div>
              ))
            )}
            <div className='text-xs font-medium text-t-secondary mt-6px'>
              {t('team.organization.commandCenter.upcomingDeadlines', { defaultValue: 'Upcoming Deadlines' })}
            </div>
            {upcomingDeadlines.length === 0 ? (
              <div className='text-xs text-t-tertiary'>
                {t('team.organization.commandCenter.noUpcoming', { defaultValue: 'No upcoming deadlines.' })}
              </div>
            ) : (
              upcomingDeadlines.map((task) => (
                <div key={task.id} className={styles.listRow} onClick={() => onNavigateTasks('upcoming', task.id)}>
                  <span className='text-xs truncate cursor-pointer'>{task.title}</span>
                  <Tag size='small'>{task.dueDate}</Tag>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Reporting Charts (Phase 4) */}
      {report && (
        <div className={styles.grid2}>
          <div className={styles.card}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitle}>
                {t('team.organization.commandCenter.charts.completionTrend', {
                  defaultValue: 'Completion Trend',
                })}
              </div>
              <span className='text-xs text-t-tertiary'>
                {report.completedInPeriod} completed · {report.createdInPeriod} created
              </span>
            </div>
            <div
              className={styles.chartBars}
              role='img'
              aria-label={`Completion trend: ${report.trend.map((pt) => `${pt.label}: ${pt.completedCount}`).join(', ')}`}
            >
              {report.trend.map((pt) => {
                const heightPct = Math.max(4, Math.round((pt.completedCount / maxTrendCount) * 100));
                return (
                  <div key={pt.key} className={styles.chartBarCol}>
                    <div
                      className={styles.chartBar}
                      style={{
                        height: `${pt.completedCount === 0 ? 4 : heightPct}%`,
                        opacity: pt.completedCount === 0 ? 0.25 : 1,
                      }}
                      title={`${pt.label}: ${pt.completedCount} completed`}
                      onClick={() => {
                        if (pt.taskIds.length > 0) {
                          setDrilldownTitle(`${pt.label} (${pt.completedCount})`);
                          setDrilldownTaskIds(pt.taskIds);
                        }
                      }}
                    />
                    <span className={styles.chartBarLabel}>{pt.label}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className={styles.card}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitle}>
                {t('team.organization.commandCenter.charts.statusDistribution', {
                  defaultValue: 'Status Distribution',
                })}
              </div>
            </div>
            <div className='flex flex-wrap gap-8px'>
              {report.statusDistribution.map((slice) => (
                <Tag
                  key={slice.status}
                  className='cursor-pointer'
                  onClick={() => {
                    setDrilldownTitle(
                      `${t(`team.organization.commandCenter.status.${slice.status}`, { defaultValue: slice.status })} (${slice.count})`
                    );
                    setDrilldownTaskIds(slice.taskIds);
                  }}
                >
                  {t(`team.organization.commandCenter.status.${slice.status}`, { defaultValue: slice.status })}:{' '}
                  {slice.count}
                </Tag>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Chart Drilldown Panel */}
      {drilldownTaskIds && (
        <div className={styles.card}>
          <div className={styles.sectionHeader}>
            <div className={styles.sectionTitle}>{drilldownTitle}</div>
            <Button
              size='mini'
              onClick={() => {
                setDrilldownTaskIds(null);
                setDrilldownTitle(null);
              }}
            >
              {t('common.close', { defaultValue: 'Close' })}
            </Button>
          </div>
          {drilldownTasks.length === 0 ? (
            <Empty description={t('team.organization.commandCenter.emptyTasks', { defaultValue: 'No tasks.' })} />
          ) : (
            drilldownTasks.map((task) => (
              <div key={task.id} className={styles.listRow} onClick={() => onNavigateTasks('all', task.id)}>
                <span className='text-sm font-medium cursor-pointer'>{task.title}</span>
                <Tag size='small'>{task.status}</Tag>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
