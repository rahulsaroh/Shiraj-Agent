/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Card, Tag } from '@arco-design/web-react';
import { Calendar, Flag, Refresh } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { getHorizonDateBounds, humanizeEntityId, isTaskCompleted, type PlannerTaskInput } from '@/common/ecosystem';
import { ECOSYSTEM_PALETTE_VARS } from '../charts/echartsSetup';
import { MetricCardShell } from '../charts/MetricCardShell';

export type WeekMonthHorizonViewProps = {
  mode: 'week' | 'month';
  referenceDateKey: string;
  tasks: PlannerTaskInput[];
  departmentNames?: Readonly<Record<string, string>>;
  onOpenSundayReset: () => void;
};

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_PILLS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const WeekMonthHorizonView: React.FC<WeekMonthHorizonViewProps> = ({
  mode,
  referenceDateKey,
  tasks,
  departmentNames,
  onOpenSundayReset,
}) => {
  const { t } = useTranslation();
  const bounds = getHorizonDateBounds(mode, referenceDateKey);
  const activeYear = bounds.startDateKey.slice(0, 4);

  const humanCount = tasks.filter((item) => (item.executionOwner ?? 'human') === 'human').length;
  const aiCount = tasks.filter((item) => item.executionOwner === 'ai').length;
  const sharedCount = tasks.filter((item) => item.executionOwner === 'shared').length;
  const totalCount = Math.max(1, humanCount + aiCount + sharedCount);

  if (mode === 'month') {
    const activeMonthIdx = Math.max(0, Math.min(11, Number(referenceDateKey.slice(5, 7)) - 1));
    return (
      <div className='flex flex-col gap-4'>
        <MetricCardShell
          title={t('ecosystem.planner.monthHorizonTitle', {
            defaultValue: `Month Horizon (${bounds.label})`,
          })}
          icon={<Calendar size={15} />}
          headerExtra={
            <Button size='mini' type='primary' icon={<Refresh size={13} />} onClick={onOpenSundayReset}>
              {t('ecosystem.planner.sundayResetBtn', { defaultValue: 'Sunday Reset' })}
            </Button>
          }
          provenance={{ sourceLabel: `${bounds.startDateKey} → ${bounds.endDateKey}`, status: 'live' }}
        >
          <div className='flex flex-wrap gap-1.5 mb-3'>
            {MONTH_PILLS.map((month, idx) => (
              <Tag
                key={month}
                color={idx === activeMonthIdx ? 'arcoblue' : undefined}
                bordered={idx !== activeMonthIdx}
              >
                {month} {activeYear}
              </Tag>
            ))}
          </div>

          <div className='grid grid-cols-1 md:grid-cols-2 gap-3'>
            <div className='p-3 rounded-lg bg-2 border border-b-light'>
              <div className='text-xs font-semibold text-t-primary mb-2 inline-flex items-center gap-1.5'>
                <Flag size={14} />
                {t('ecosystem.planner.monthMilestones', { defaultValue: 'Active Target-Month Milestones' })}
              </div>
              {tasks.length === 0 ? (
                <div className='text-xs text-t-tertiary'>
                  {t('ecosystem.planner.noMonthMilestones', {
                    defaultValue: 'No milestones scheduled in this month yet.',
                  })}
                </div>
              ) : (
                <div className='flex flex-col gap-1.5'>
                  {tasks.slice(0, 8).map((task) => (
                    <div
                      key={task.id}
                      className='flex items-center justify-between gap-2 text-xs p-2 rounded bg-1 border border-b-light'
                    >
                      <span className='text-t-primary truncate'>{task.title}</span>
                      <div className='flex items-center gap-1 shrink-0'>
                        {task.departmentId && (
                          <Tag size='small' bordered>
                            {humanizeEntityId(task.departmentId, departmentNames)}
                          </Tag>
                        )}
                        <Tag size='small' color={isTaskCompleted(task.status) ? 'green' : 'arcoblue'}>
                          {task.status}
                        </Tag>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className='p-3 rounded-lg bg-2 border border-b-light flex flex-col justify-between gap-2'>
              <div className='text-xs font-semibold text-t-primary'>
                {t('ecosystem.planner.monthCapacityMix', { defaultValue: 'Month Execution Mix (Human vs AI)' })}
              </div>
              <div className='flex h-3 w-full rounded-full overflow-hidden bg-3'>
                <div
                  style={{
                    width: `${(humanCount / totalCount) * 100}%`,
                    backgroundColor: ECOSYSTEM_PALETTE_VARS.primary,
                  }}
                />
                <div
                  style={{ width: `${(aiCount / totalCount) * 100}%`, backgroundColor: ECOSYSTEM_PALETTE_VARS.success }}
                />
                <div
                  style={{
                    width: `${(sharedCount / totalCount) * 100}%`,
                    backgroundColor: ECOSYSTEM_PALETTE_VARS.warning,
                  }}
                />
              </div>
              <div className='flex flex-wrap gap-2 text-[11px] text-t-secondary'>
                <span>Human: {humanCount}</span>
                <span>AI Autonomous: {aiCount}</span>
                <span>Shared: {sharedCount}</span>
              </div>
            </div>
          </div>
        </MetricCardShell>
      </div>
    );
  }

  return (
    <div className='flex flex-col gap-4'>
      {/* Proportional "This week: Events by kind" bar + Sunday Reset trigger */}
      <MetricCardShell
        title={t('ecosystem.planner.weekOverviewTitle', {
          defaultValue: `This Week: Events by Kind (${bounds.startDateKey} – ${bounds.endDateKey})`,
        })}
        icon={<Calendar size={15} />}
        headerExtra={
          <Button size='mini' type='primary' icon={<Refresh size={13} />} onClick={onOpenSundayReset}>
            {t('ecosystem.planner.sundayResetBtn', { defaultValue: 'Sunday Reset' })}
          </Button>
        }
        provenance={{ sourceLabel: 'ISO Mon–Sun Horizon', status: 'live' }}
      >
        <div className='flex h-3 w-full rounded-full overflow-hidden bg-3 mb-2'>
          <div
            style={{ width: `${(humanCount / totalCount) * 100}%`, backgroundColor: ECOSYSTEM_PALETTE_VARS.primary }}
          />
          <div style={{ width: `${(aiCount / totalCount) * 100}%`, backgroundColor: ECOSYSTEM_PALETTE_VARS.success }} />
          <div
            style={{ width: `${(sharedCount / totalCount) * 100}%`, backgroundColor: ECOSYSTEM_PALETTE_VARS.warning }}
          />
        </div>
        <div className='flex flex-wrap gap-3 text-xs text-t-secondary'>
          <span>👤 Human Focus: {humanCount}</span>
          <span>🤖 AI Autonomous: {aiCount}</span>
          <span>🤝 Shared: {sharedCount}</span>
        </div>
      </MetricCardShell>

      {/* 7-Day Grid + Unscheduled Inbox Parking Column */}
      <div className='grid grid-cols-1 xl:grid-cols-8 gap-2.5'>
        <Card bordered className='rounded-xl bg-2 border-b-light xl:col-span-1' bodyStyle={{ padding: '10px 12px' }}>
          <div className='text-xs font-semibold text-t-primary mb-2'>
            {t('ecosystem.planner.weekInbox', { defaultValue: 'Inbox' })}
          </div>
          {tasks.filter((item) => !item.timeBlockStart).length === 0 ? (
            <div className='text-[11px] text-t-tertiary'>
              {t('ecosystem.planner.inboxEmpty', { defaultValue: 'Inbox clear' })}
            </div>
          ) : (
            <div className='flex flex-col gap-1.5'>
              {tasks
                .filter((item) => !item.timeBlockStart)
                .slice(0, 6)
                .map((item) => (
                  <div
                    key={item.id}
                    className='p-1.5 rounded bg-1 border border-b-light text-[11px] text-t-primary truncate'
                  >
                    {item.title}
                  </div>
                ))}
            </div>
          )}
        </Card>

        {WEEKDAY_LABELS.map((day, idx) => {
          const dayTasks = tasks.filter((_, tIdx) => tIdx % 7 === idx);
          return (
            <Card
              key={day}
              bordered
              className='rounded-xl bg-1 border-b-light xl:col-span-1'
              bodyStyle={{ padding: '10px 12px' }}
            >
              <div className='text-xs font-semibold text-t-primary mb-2'>{day}</div>
              {dayTasks.length === 0 ? (
                <div className='text-[11px] text-t-tertiary'>—</div>
              ) : (
                <div className='flex flex-col gap-1.5'>
                  {dayTasks.slice(0, 4).map((item) => (
                    <div
                      key={item.id}
                      className='p-1.5 rounded bg-2 border border-b-light text-[11px] text-t-primary truncate'
                    >
                      {item.title}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
};
