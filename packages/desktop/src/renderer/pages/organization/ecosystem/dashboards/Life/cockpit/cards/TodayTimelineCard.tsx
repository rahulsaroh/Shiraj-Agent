/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Checkbox, Input } from '@arco-design/web-react';
import { Delete, Down, Flag, Plus, Right } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { LifeTodayTask } from '@/common/lifeos/lifeCockpitTypes';
import styles from '../Cockpit.module.css';

export type TodayTimelineCardProps = {
  tasks: LifeTodayTask[];
  onToggleTask: (taskId: string) => void;
  onAddTask: (input: { title: string; priority?: LifeTodayTask['priority'] }) => void;
  onDeleteTask: (taskId: string) => void;
};

function formatLiveTime(now: Date): string {
  return now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** Checkable today timeline card with ember check circles, timestamps, quick-add, and live Now divider. */
export const TodayTimelineCard: React.FC<TodayTimelineCardProps> = ({
  tasks,
  onToggleTask,
  onAddTask,
  onDeleteTask,
}) => {
  const { t } = useTranslation();
  const [completedOpen, setCompletedOpen] = useState(false);
  const [important, setImportant] = useState(false);
  const [quickTitle, setQuickTitle] = useState('');
  const [nowLabel, setNowLabel] = useState(() => formatLiveTime(new Date()));

  useEffect(() => {
    const timer = window.setInterval(() => setNowLabel(formatLiveTime(new Date())), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const completedTasks = tasks.filter((task) => task.completed);
  const rank = { high: 0, normal: 1, low: 2 };
  const pendingTasks = tasks.filter((task) => !task.completed).toSorted((a, b) => rank[a.priority] - rank[b.priority]);
  const topTask = pendingTasks[0];

  const handleAdd = () => {
    const trimmed = quickTitle.trim();
    if (!trimmed) return;
    onAddTask({ title: trimmed, priority: important ? 'high' : 'normal' });
    setImportant(false);
    setQuickTitle('');
  };

  const renderTask = (task: LifeTodayTask) => (
    <div
      key={task.id}
      className={`${styles.taskRow} ${task === topTask ? styles.topTask : ''}`}
      data-testid={`cockpit-task-${task.id}`}
    >
      <div className='flex items-center gap-8px min-w-0 flex-1'>
        {task.priority === 'high' && !task.completed && (
          <Flag theme='filled' size={13} aria-label={t('ecosystem.lifeCard.highPriority')} />
        )}
        <Checkbox checked={task.completed} onChange={() => onToggleTask(task.id)}>
          <span className={task.completed ? styles.taskDoneText : undefined}>{task.title}</span>
        </Checkbox>
      </div>
      <div className='flex items-center gap-6px shrink-0'>
        {task.dueTimeLabel && <span className={styles.cardMeta}>{task.dueTimeLabel}</span>}
        <Button
          type='text'
          size='mini'
          aria-label={t('ecosystem.lifeCard.cockpit.timeline.deleteTask', { defaultValue: 'Delete task' })}
          icon={<Delete size={12} />}
          onClick={() => onDeleteTask(task.id)}
        />
      </div>
    </div>
  );

  return (
    <section className={styles.glassCard} data-testid='cockpit-timeline'>
      <div className={styles.cardHeader}>
        <h3 className={styles.cardTitle}>{t('ecosystem.lifeCard.summaryTodayTasks')}</h3>
        {tasks.length > 0 && (
          <span className={styles.cardMeta}>
            {t('ecosystem.lifeCard.cockpit.timeline.doneCount', {
              done: completedTasks.length,
              total: tasks.length,
              defaultValue: `${completedTasks.length} of ${tasks.length} done`,
            })}
          </span>
        )}
      </div>

      <div className='flex flex-col gap-4px'>
        <div className={styles.nowDivider} data-testid='cockpit-timeline-now'>
          <span>{t('ecosystem.lifeCard.cockpit.timeline.now', { defaultValue: 'Now' })}</span>
          <span className={styles.nowLine} aria-hidden='true' />
          <span>{nowLabel}</span>
        </div>
        {pendingTasks.map(renderTask)}
        {completedTasks.length > 0 && (
          <>
            <Button
              className={styles.disclosure}
              size='small'
              type='text'
              data-testid='completed-toggle'
              aria-expanded={completedOpen}
              aria-controls='life-completed-list'
              icon={completedOpen ? <Down size={12} /> : <Right size={12} />}
              onClick={() => setCompletedOpen((open) => !open)}
            >
              {t('ecosystem.lifeCard.cockpit.body.completedBtn')} ({completedTasks.length})
            </Button>
            <div id='life-completed-list' hidden={!completedOpen}>
              {completedTasks.map(renderTask)}
            </div>
          </>
        )}
      </div>

      <div className='flex items-center gap-6px mt-auto pt-4px'>
        <Button
          size='small'
          type={important ? 'primary' : 'text'}
          data-testid='task-priority'
          aria-pressed={important}
          aria-label={t('ecosystem.lifeCard.highPriority')}
          title={t('ecosystem.lifeCard.highPriority')}
          icon={<Flag size={14} theme={important ? 'filled' : 'outline'} />}
          onClick={() => setImportant((value) => !value)}
        />
        <Input
          size='small'
          value={quickTitle}
          data-testid='cockpit-timeline-add-input'
          placeholder={t('ecosystem.lifeCard.cockpit.timeline.addPlaceholder', {
            defaultValue: 'Add a task for today…',
          })}
          onChange={setQuickTitle}
          onPressEnter={handleAdd}
        />
        <Button
          size='small'
          type='outline'
          icon={<Plus size={12} />}
          data-testid='cockpit-timeline-add-btn'
          onClick={handleAdd}
        >
          {t('ecosystem.lifeCard.cockpit.timeline.addBtn', { defaultValue: 'Add' })}
        </Button>
      </div>
    </section>
  );
};
