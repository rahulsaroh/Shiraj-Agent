/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Card, Input, InputNumber, Radio, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { MobileQueuedEvent } from './offlineQueue';

export type MobileLogKind = 'exercise' | 'habit' | 'mood' | 'steps' | 'task';

export type MobileLogTabProps = {
  onQueueEvent: (
    event: Omit<MobileQueuedEvent, 'eventId' | 'updatedAt' | 'sourceDevice'>
  ) => Promise<void> | void;
};

export const MobileLogTab: React.FC<MobileLogTabProps> = ({ onQueueEvent }) => {
  const { t } = useTranslation();
  const [kind, setKind] = useState<MobileLogKind>('exercise');
  const [workoutTitle, setWorkoutTitle] = useState('Push Session');
  const [minutes, setMinutes] = useState<number>(45);
  const [habitName, setHabitName] = useState('Meditation');
  const [moodScore, setMoodScore] = useState<number>(4);
  const [moodNote, setMoodNote] = useState('');
  const [stepsCount, setStepsCount] = useState<number>(8500);
  const [taskTitle, setTaskTitle] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const todayKey = new Date().toISOString().slice(0, 10);

  const handleSave = async (): Promise<void> => {
    if (kind === 'exercise') {
      await onQueueEvent({
        appId: 'ai_gym_mentor',
        entityType: 'workout_set',
        entityId: `workout:${todayKey}:${Date.now()}`,
        op: 'upsert',
        payload: { date: todayKey, workoutName: workoutTitle, durationMinutes: minutes },
      });
      setSavedNotice(`Saved ${minutes}m ${workoutTitle} to sync queue.`);
    } else if (kind === 'habit') {
      await onQueueEvent({
        appId: 'habit_tracker',
        entityType: 'habit_log',
        entityId: `habit:${habitName.toLowerCase().replace(/\s+/g, '_')}:${todayKey}`,
        op: 'upsert',
        payload: { date: todayKey, habitName, completed: true },
      });
      setSavedNotice(`Logged habit "${habitName}".`);
    } else if (kind === 'mood') {
      await onQueueEvent({
        appId: 'habit_flow',
        entityType: 'mood_log',
        entityId: `mood:${todayKey}`,
        op: 'upsert',
        payload: { date: todayKey, moodScore, note: moodNote },
      });
      setSavedNotice(`Logged mood ${moodScore}/5.`);
      setMoodNote('');
    } else if (kind === 'steps') {
      await onQueueEvent({
        appId: 'step_count',
        entityType: 'health_metric',
        entityId: `steps:${todayKey}`,
        op: 'upsert',
        payload: { date: todayKey, steps: stepsCount },
      });
      setSavedNotice(`Logged ${stepsCount.toLocaleString('en-US')} steps.`);
    } else {
      const title = taskTitle.trim();
      if (!title) return;
      await onQueueEvent({
        appId: 'aionui_mobile_pwa',
        entityType: 'task_create',
        entityId: `task:${Date.now()}`,
        op: 'upsert',
        payload: { date: todayKey, title, executionOwner: 'human' },
      });
      setSavedNotice(`Added quick task "${title}".`);
      setTaskTitle('');
    }
  };

  return (
    <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '14px' }}>
      <div className='flex flex-col gap-3'>
        <Radio.Group type='button' size='small' value={kind} onChange={(v) => setKind(v as MobileLogKind)}>
          <Radio value='exercise'>{t('ecosystem.mobile.logExercise', { defaultValue: 'Gym' })}</Radio>
          <Radio value='habit'>{t('ecosystem.mobile.logHabit', { defaultValue: 'Habit' })}</Radio>
          <Radio value='mood'>{t('ecosystem.mobile.logMood', { defaultValue: 'Mood' })}</Radio>
          <Radio value='steps'>{t('ecosystem.mobile.logSteps', { defaultValue: 'Steps' })}</Radio>
          <Radio value='task'>{t('ecosystem.mobile.logTask', { defaultValue: 'Task' })}</Radio>
        </Radio.Group>

        {kind === 'exercise' && (
          <div className='flex flex-col gap-2'>
            <Input value={workoutTitle} onChange={setWorkoutTitle} placeholder='Workout title' />
            <InputNumber value={minutes} min={5} max={240} suffix='min' onChange={(v) => setMinutes(Number(v) || 30)} />
          </div>
        )}

        {kind === 'habit' && (
          <Input value={habitName} onChange={setHabitName} placeholder='Habit name (e.g. Meditation)' />
        )}

        {kind === 'mood' && (
          <div className='flex flex-col gap-2'>
            <div className='flex justify-between gap-1'>
              {[1, 2, 3, 4, 5].map((score) => (
                <Button
                  key={score}
                  size='small'
                  type={moodScore === score ? 'primary' : 'secondary'}
                  onClick={() => setMoodScore(score)}
                >
                  {score}/5
                </Button>
              ))}
            </div>
            <Input value={moodNote} onChange={setMoodNote} placeholder='Optional note' />
          </div>
        )}

        {kind === 'steps' && (
          <InputNumber
            value={stepsCount}
            min={0}
            max={100000}
            step={500}
            suffix='steps'
            onChange={(v) => setStepsCount(Number(v) || 0)}
          />
        )}

        {kind === 'task' && (
          <Input value={taskTitle} onChange={setTaskTitle} placeholder='Quick task title' />
        )}

        <Button type='primary' long onClick={() => void handleSave()}>
          {t('ecosystem.mobile.saveLogBtn', { defaultValue: 'Save & Sync' })}
        </Button>

        {savedNotice && (
          <Tag color='green' size='small'>
            {savedNotice}
          </Tag>
        )}
      </div>
    </Card>
  );
};
