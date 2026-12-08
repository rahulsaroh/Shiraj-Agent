/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  DatePicker,
  Empty,
  Input,
  Message,
  Modal,
  Progress,
  Select,
  Spin,
  Tag,
} from '@arco-design/web-react';
import { Delete, Plus, Target } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { computeGoalProgress } from '@/common/org/orgTaskRules';
import type { OrgGoal, OrgGoalStatus } from '@/types/orgTasks';
import { useOrgStore } from '../store/useOrgStore';
import { useOrgTasksStore } from '../store/useOrgTasksStore';
import styles from './CommandCenter.module.css';

export const OrgGoalsView: React.FC<{ onNavigateTasks: (goalId: string) => void }> = ({ onNavigateTasks }) => {
  const { t } = useTranslation();
  const { hierarchy, projects, members } = useOrgStore();
  const {
    goals,
    allTasks,
    loadingGoals,
    goalsError,
    refreshGoals,
    refreshAllTasks,
    createGoal,
    updateGoal,
    deleteGoal,
    createMilestone,
    updateMilestone,
  } = useOrgTasksStore();

  const [createVisible, setCreateVisible] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [outcome, setOutcome] = useState('');
  const [targetDate, setTargetDate] = useState<string | undefined>(undefined);
  const [departmentId, setDepartmentId] = useState<string | undefined>(undefined);
  const [ownerMemberId, setOwnerMemberId] = useState<string | undefined>(undefined);
  const [linkedProjectIds, setLinkedProjectIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [milestoneInputs, setMilestoneInputs] = useState<Record<string, string>>({});

  useEffect(() => {
    void refreshGoals();
    void refreshAllTasks();
  }, [refreshGoals, refreshAllTasks]);

  const handleCreateGoal = async () => {
    if (!name.trim()) {
      Message.warning(t('team.organization.commandCenter.goalNameRequired', { defaultValue: 'Goal name is required' }));
      return;
    }
    setSaving(true);
    try {
      await createGoal({
        name: name.trim(),
        description: description.trim() || undefined,
        outcome: outcome.trim() || undefined,
        targetDate: targetDate || null,
        departmentId: departmentId || null,
        ownerMemberId: ownerMemberId || null,
        linkedProjectIds,
      });
      setCreateVisible(false);
      setName('');
      setDescription('');
      setOutcome('');
      setTargetDate(undefined);
      setDepartmentId(undefined);
      setOwnerMemberId(undefined);
      setLinkedProjectIds([]);
      Message.success(t('team.organization.commandCenter.goalCreated', { defaultValue: 'Goal created' }));
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleAddMilestone = async (goal: OrgGoal) => {
    const title = (milestoneInputs[goal.id] || '').trim();
    if (!title) return;
    try {
      await createMilestone({
        goalId: goal.id,
        title,
        orderIndex: goal.milestones?.length || 0,
      });
      setMilestoneInputs((prev) => ({ ...prev, [goal.id]: '' }));
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className='flex flex-col gap-16px'>
      <div className='flex items-center justify-between'>
        <div className={styles.sectionTitle}>
          <Target size={16} />
          {t('team.organization.commandCenter.goalsTitle', { defaultValue: 'Goals & Milestones' })}
        </div>
        <Button type='primary' size='small' icon={<Plus size={14} />} onClick={() => setCreateVisible(true)}>
          {t('team.organization.commandCenter.newGoal', { defaultValue: 'New Goal' })}
        </Button>
      </div>

      {goalsError && <Alert type='error' content={goalsError} />}

      {loadingGoals ? (
        <div className='flex justify-center py-32px'>
          <Spin loading />
        </div>
      ) : goals.length === 0 ? (
        <Empty
          description={t('team.organization.commandCenter.emptyGoals', {
            defaultValue: 'No goals defined yet. Create a goal to connect milestones, projects, and tasks.',
          })}
        />
      ) : (
        <div className={styles.grid2}>
          {goals.map((goal) => {
            const milestones = goal.milestones || [];
            const prog = computeGoalProgress(goal, milestones, allTasks);
            const dept = hierarchy.departments.find((d) => d.id === goal.departmentId);
            const owner = members.find((m) => m.id === goal.ownerMemberId);

            return (
              <div key={goal.id} className={styles.card}>
                <div className='flex items-start justify-between gap-8px'>
                  <div className='min-w-0'>
                    <div className='text-15px font-semibold truncate'>{goal.name}</div>
                    {goal.outcome && <div className='text-12px text-t-secondary mt-2px'>{goal.outcome}</div>}
                    <div className='text-11px text-t-tertiary mt-4px'>
                      {dept ? dept.name : ''}
                      {owner ? ` · ${owner.name}` : ''}
                      {goal.targetDate ? ` · Target ${goal.targetDate}` : ''}
                    </div>
                  </div>
                  <div className='flex items-center gap-6px shrink-0'>
                    <Select
                      size='mini'
                      value={goal.status}
                      style={{ width: 110 }}
                      onChange={(val) => void updateGoal({ id: goal.id, status: val as OrgGoalStatus })}
                    >
                      <Select.Option value='active'>active</Select.Option>
                      <Select.Option value='at_risk'>at risk</Select.Option>
                      <Select.Option value='completed'>completed</Select.Option>
                      <Select.Option value='archived'>archived</Select.Option>
                    </Select>
                    <Button
                      size='mini'
                      type='text'
                      status='danger'
                      icon={<Delete size={13} />}
                      onClick={() => void deleteGoal(goal.id)}
                    />
                  </div>
                </div>

                {prog.hasMilestones ? (
                  <div>
                    <div className='flex justify-between text-12px mb-4px'>
                      <span>
                        {t('team.organization.commandCenter.milestoneProgress', {
                          defaultValue: 'Milestones: {{done}} / {{total}}',
                          done: prog.completedMilestones,
                          total: prog.totalMilestones,
                        })}
                      </span>
                      <span>{prog.milestonePercent}%</span>
                    </div>
                    <Progress percent={prog.milestonePercent ?? 0} size='small' />
                  </div>
                ) : (
                  <div className='text-12px text-t-tertiary'>
                    {t('team.organization.commandCenter.noMilestonesTaskCount', {
                      defaultValue: 'No milestones yet · Linked tasks completed: {{done}} / {{total}}',
                      done: prog.completedTasks,
                      total: prog.totalTasks,
                    })}
                  </div>
                )}

                {goal.linkedProjectIds.length > 0 && (
                  <div className='flex flex-wrap gap-4px'>
                    {goal.linkedProjectIds.map((pid) => {
                      const p = projects.find((item) => item.id === pid);
                      return (
                        <Tag key={pid} size='small'>
                          {p?.name || pid}
                        </Tag>
                      );
                    })}
                  </div>
                )}

                <div className='flex flex-col gap-4px'>
                  {milestones.map((ms) => (
                    <div key={ms.id} className='flex items-center justify-between text-12px py-2px'>
                      <Checkbox
                        checked={ms.completed}
                        onChange={(checked) => void updateMilestone({ id: ms.id, completed: checked })}
                      >
                        <span className={ms.completed ? 'line-through text-t-tertiary' : ''}>{ms.title}</span>
                      </Checkbox>
                    </div>
                  ))}
                  <div className='flex gap-6px mt-4px'>
                    <Input
                      size='mini'
                      value={milestoneInputs[goal.id] || ''}
                      onChange={(v) => setMilestoneInputs((prev) => ({ ...prev, [goal.id]: v }))}
                      onPressEnter={() => void handleAddMilestone(goal)}
                      placeholder={t('team.organization.commandCenter.addMilestonePlaceholder', {
                        defaultValue: 'Add milestone...',
                      })}
                    />
                    <Button size='mini' onClick={() => void handleAddMilestone(goal)}>
                      {t('common.add', { defaultValue: 'Add' })}
                    </Button>
                  </div>
                </div>

                <div className='flex justify-end'>
                  <Button type='text' size='mini' onClick={() => onNavigateTasks(goal.id)}>
                    {t('team.organization.commandCenter.viewGoalTasks', { defaultValue: 'View linked tasks' })} (
                    {prog.totalTasks})
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        visible={createVisible}
        title={t('team.organization.commandCenter.newGoal', { defaultValue: 'New Goal' })}
        onCancel={() => setCreateVisible(false)}
        onOk={() => void handleCreateGoal()}
        confirmLoading={saving}
      >
        <div className='flex flex-col gap-12px'>
          <Input
            value={name}
            onChange={setName}
            placeholder={t('team.organization.commandCenter.goalNamePlaceholder', { defaultValue: 'Goal name' })}
          />
          <Input
            value={outcome}
            onChange={setOutcome}
            placeholder={t('team.organization.commandCenter.goalOutcomePlaceholder', {
              defaultValue: 'Desired outcome',
            })}
          />
          <Input.TextArea
            value={description}
            onChange={setDescription}
            rows={2}
            placeholder={t('team.organization.commandCenter.fields.description', { defaultValue: 'Description' })}
          />
          <div className='grid grid-cols-2 gap-10px'>
            <DatePicker
              allowClear
              value={targetDate}
              onChange={(d) => setTargetDate(d || undefined)}
              placeholder={t('team.organization.commandCenter.targetDate', { defaultValue: 'Target Date' })}
            />
            <Select
              allowClear
              value={departmentId}
              onChange={setDepartmentId}
              placeholder={t('team.organization.commandCenter.fields.department', { defaultValue: 'Department' })}
            >
              {hierarchy.departments.map((d) => (
                <Select.Option key={d.id} value={d.id}>
                  {d.name}
                </Select.Option>
              ))}
            </Select>
            <Select
              allowClear
              value={ownerMemberId}
              onChange={setOwnerMemberId}
              placeholder={t('team.organization.commandCenter.fields.owner', { defaultValue: 'Owner' })}
            >
              {members.map((m) => (
                <Select.Option key={m.id} value={m.id}>
                  {m.name}
                </Select.Option>
              ))}
            </Select>
            <Select
              mode='multiple'
              allowClear
              value={linkedProjectIds}
              onChange={setLinkedProjectIds}
              placeholder={t('team.organization.commandCenter.linkedProjects', { defaultValue: 'Linked Projects' })}
            >
              {projects.map((p) => (
                <Select.Option key={p.id} value={p.id}>
                  {p.name}
                </Select.Option>
              ))}
            </Select>
          </div>
        </div>
      </Modal>
    </div>
  );
};
