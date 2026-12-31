/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Checkbox, Input, Progress, Select, Tabs, Tag } from '@arco-design/web-react';
import { Plus } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { LifeCockpitState, LifePillarKey } from '@/common/lifeos/lifeCockpitTypes';
import { OrgGoalsView } from '@renderer/pages/organization/commandCenter/OrgGoalsView';
import { Planner2027View } from '@renderer/pages/organization/ecosystem/planner';
import styles from '../Cockpit.module.css';

export type GoalsSectionViewProps = {
  cockpit: LifeCockpitState;
  onToggleGoalStep: (goalId: string, stepId: string) => void;
  onAddGoal: (input: { title: string; pillar: LifePillarKey; targetDate?: string; steps?: string[] }) => void;
  onOpenOrgSection?: () => void;
};

/** Goals | Habits | Streaks | Org OKRs sub-tabs with expandable goals & embedded OrgGoalsView/Planner2027View. */
export const GoalsSectionView: React.FC<GoalsSectionViewProps> = ({
  cockpit,
  onToggleGoalStep,
  onAddGoal,
  onOpenOrgSection,
}) => {
  const { t } = useTranslation();
  const [newGoalTitle, setNewGoalTitle] = useState('');
  const [newGoalPillar, setNewGoalPillar] = useState<LifePillarKey>('work');

  const handleAddGoal = () => {
    const trimmed = newGoalTitle.trim();
    if (!trimmed) return;
    onAddGoal({
      title: trimmed,
      pillar: newGoalPillar,
      steps: [
        t('ecosystem.lifeCard.cockpit.goals.defaultStep1', { defaultValue: 'Define milestone 1' }),
        t('ecosystem.lifeCard.cockpit.goals.defaultStep2', { defaultValue: 'Track weekly progress' }),
      ],
    });
    setNewGoalTitle('');
  };

  return (
    <div className={styles.viewStack} data-testid='cockpit-goals-view'>
      <div className={styles.cardHeader}>
        <h1 className={styles.greetingHeading}>
          {t('ecosystem.lifeCard.cockpit.goals.title', { defaultValue: 'What you want from 2027' })}
        </h1>
        <Tag color='orangered'>
          {t('ecosystem.lifeCard.cockpit.goals.streakTag', {
            days: cockpit.streakDays,
            defaultValue: `${cockpit.streakDays}d streak`,
          })}
        </Tag>
      </div>

      <Tabs defaultActiveTab='goals' size='small'>
        <Tabs.TabPane key='goals' title={t('ecosystem.lifeCard.cockpit.goals.tabs.goals', { defaultValue: 'Goals' })}>
          <div className='flex flex-col gap-14px pt-10px'>
            <div className='flex items-center gap-8px flex-wrap'>
              <Input
                value={newGoalTitle}
                data-testid='cockpit-goal-input'
                placeholder={t('ecosystem.lifeCard.cockpit.goals.addPlaceholder', {
                  defaultValue: 'Add a goal, like: read 12 books',
                })}
                style={{ flex: '1 1 240px' }}
                onChange={setNewGoalTitle}
                onPressEnter={handleAddGoal}
              />
              <Select
                value={newGoalPillar}
                style={{ width: 120 }}
                onChange={(v) => setNewGoalPillar(v as LifePillarKey)}
              >
                <Select.Option value='body'>
                  {t('ecosystem.lifeCard.cockpit.pillars.body', { defaultValue: 'Body' })}
                </Select.Option>
                <Select.Option value='mind'>
                  {t('ecosystem.lifeCard.cockpit.pillars.mind', { defaultValue: 'Mind' })}
                </Select.Option>
                <Select.Option value='work'>
                  {t('ecosystem.lifeCard.cockpit.pillars.work', { defaultValue: 'Work' })}
                </Select.Option>
                <Select.Option value='people'>
                  {t('ecosystem.lifeCard.cockpit.pillars.people', { defaultValue: 'People' })}
                </Select.Option>
              </Select>
              <Button
                type='primary'
                icon={<Plus size={13} />}
                data-testid='cockpit-goal-add-btn'
                onClick={handleAddGoal}
              >
                {t('ecosystem.lifeCard.cockpit.goals.addBtn', { defaultValue: 'Add goal' })}
              </Button>
            </div>

            <div className={styles.twoColGrid}>
              {cockpit.goals.map((goal) => (
                <div key={goal.id} className={styles.glassCard}>
                  <div className={styles.cardHeader}>
                    <div>
                      <h3 className={styles.cardTitle}>{goal.title}</h3>
                      <span className={styles.cardMeta}>
                        {t(`ecosystem.lifeCard.cockpit.pillars.${goal.pillar}`, { defaultValue: goal.pillar })}{' '}
                        {goal.targetDate ? `· ${goal.targetDate}` : ''}
                      </span>
                    </div>
                    <span
                      className='text-18px font-extrabold'
                      style={{ color: 'var(--cockpit-ember-bright)', fontVariantNumeric: 'tabular-nums' }}
                    >
                      {goal.progressPct}%
                    </span>
                  </div>
                  <Progress
                    percent={goal.progressPct}
                    showText={false}
                    strokeWidth={5}
                    color='#ff7a2b'
                    trailColor='var(--cockpit-track)'
                  />
                  <div className='flex flex-col gap-6px'>
                    {goal.steps.map((step) => (
                      <Checkbox key={step.id} checked={step.done} onChange={() => onToggleGoalStep(goal.id, step.id)}>
                        <span className={step.done ? styles.taskDoneText : undefined}>{step.title}</span>
                      </Checkbox>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Tabs.TabPane>

        <Tabs.TabPane
          key='habits'
          title={t('ecosystem.lifeCard.cockpit.goals.tabs.habits', { defaultValue: 'Habits' })}
        >
          <div className={styles.glassCard} style={{ marginTop: 10 }}>
            <Planner2027View referenceDateKey={cockpit.dateKey} initialHorizon='today' />
          </div>
        </Tabs.TabPane>

        <Tabs.TabPane
          key='streaks'
          title={t('ecosystem.lifeCard.cockpit.goals.tabs.streaks', { defaultValue: 'Streaks' })}
        >
          <div className={styles.threeColGrid} style={{ marginTop: 10 }}>
            <div className={styles.glassCard}>
              <h3 className={styles.cardTitle}>
                {t('ecosystem.lifeCard.cockpit.goals.currentStreak', { defaultValue: 'Current streak' })}
              </h3>
              <div className='text-34px font-extrabold'>{cockpit.streakDays}d</div>
            </div>
            <div className={styles.glassCard}>
              <h3 className={styles.cardTitle}>
                {t('ecosystem.lifeCard.cockpit.goals.completedDays', { defaultValue: 'Completed days' })}
              </h3>
              <div className='text-34px font-extrabold'>{cockpit.completedDateKeys.length}</div>
            </div>
            <div className={styles.glassCard}>
              <h3 className={styles.cardTitle}>
                {t('ecosystem.lifeCard.cockpit.goals.activeGoals', { defaultValue: 'Active goals' })}
              </h3>
              <div className='text-34px font-extrabold'>{cockpit.goals.length}</div>
            </div>
          </div>
        </Tabs.TabPane>

        <Tabs.TabPane
          key='org'
          title={t('ecosystem.lifeCard.cockpit.goals.tabs.orgOkrs', { defaultValue: 'Org OKRs' })}
        >
          <div className={styles.glassCard} style={{ marginTop: 10 }}>
            <OrgGoalsView onNavigateTasks={() => onOpenOrgSection?.()} />
          </div>
        </Tabs.TabPane>
      </Tabs>
    </div>
  );
};
