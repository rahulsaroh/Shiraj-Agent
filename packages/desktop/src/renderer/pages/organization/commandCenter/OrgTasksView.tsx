/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  DatePicker,
  Input,
  Message,
  Modal,
  Pagination,
  Select,
  Tabs,
  Tag,
} from '@arco-design/web-react';
import { CheckOne, MessageOne, Plus, Refresh, Search } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { formatRecurrenceLabel, isTaskOverdue } from '@/common/org/orgTaskRules';
import type {
  OrgTask,
  OrgTaskPriority,
  OrgTaskRecurrence,
  OrgTaskSortBy,
  OrgTaskStatus,
  OrgTaskViewPreset,
} from '@/types/orgTasks';
import { useOrgStore } from '../store/useOrgStore';

import { useOrgTasksStore } from '../store/useOrgTasksStore';
import { OrgTaskDetailDrawer } from './OrgTaskDetailDrawer';
import { OrgEmptyState, OrgLoadingState } from '@/renderer/components/org-states';
import { RecurrencePicker } from './RecurrencePicker';
import styles from './CommandCenter.module.css';

type OrgTasksViewProps = {
  initialPreset?: OrgTaskViewPreset;
  initialTaskId?: string | null;
  initialProjectId?: string;
  initialGoalId?: string;
  onOpenChat: (task: OrgTask) => void;
};

const PAGE_SIZE = 25;

const STATUS_COLORS: Record<OrgTaskStatus, string> = {
  planned: 'gray',
  in_progress: 'arcoblue',
  ready_for_review: 'orange',
  completed: 'green',
  blocked: 'red',
  cancelled: 'gray',
};

const PRIORITY_COLORS: Record<OrgTaskPriority, string> = {
  low: 'gray',
  normal: 'blue',
  high: 'orange',
  urgent: 'red',
};

export const OrgTasksView: React.FC<OrgTasksViewProps> = ({
  initialPreset = 'all',
  initialTaskId = null,
  initialProjectId,
  initialGoalId,
  onOpenChat,
}) => {
  const { t } = useTranslation();
  const { hierarchy, projects, members, conversations } = useOrgStore();
  const {
    tasks,
    total,
    goals,
    loadingTasks,
    tasksError,
    syncError,
    refreshTasks,
    refreshGoals,
    syncBackend,
    createTask,
    updateTask,
  } = useOrgTasksStore();

  const [preset, setPreset] = useState<OrgTaskViewPreset>(initialPreset);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<OrgTaskStatus | undefined>(undefined);
  const [priorityFilter, setPriorityFilter] = useState<OrgTaskPriority | undefined>(undefined);
  const [departmentFilter, setDepartmentFilter] = useState<string | undefined>(undefined);
  const [projectFilter, setProjectFilter] = useState<string | undefined>(initialProjectId);
  const [goalFilter, setGoalFilter] = useState<string | undefined>(initialGoalId);
  const [ownerFilter, setOwnerFilter] = useState<string | undefined>(undefined);
  const [sortBy, setSortBy] = useState<OrgTaskSortBy>('recent_activity');
  const [page, setPage] = useState(1);

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(initialTaskId);
  const [fetchedSelectedTask, setFetchedSelectedTask] = useState<OrgTask | null>(null);
  const [allTasksForDeps, setAllTasksForDeps] = useState<OrgTask[]>([]);
  const [createVisible, setCreateVisible] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPriority, setNewPriority] = useState<OrgTaskPriority>('normal');
  const [newDueDate, setNewDueDate] = useState<string | undefined>(undefined);
  const [newRecurrence, setNewRecurrence] = useState<OrgTaskRecurrence | null>(null);
  const [newProjectId, setNewProjectId] = useState<string | undefined>(undefined);
  const [newOwnerId, setNewOwnerId] = useState<string | undefined>(undefined);
  const [newDependsOnIds, setNewDependsOnIds] = useState<string[]>([]);
  const [dispatchOnCreate, setDispatchOnCreate] = useState(true);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    setPreset(initialPreset);
    setPage(1);
  }, [initialPreset]);

  useEffect(() => {
    setProjectFilter(initialProjectId);
    setPage(1);
  }, [initialProjectId]);

  useEffect(() => {
    setGoalFilter(initialGoalId);
    setPage(1);
  }, [initialGoalId]);

  useEffect(() => {
    if (initialTaskId) setSelectedTaskId(initialTaskId);
  }, [initialTaskId]);

  useEffect(() => {
    void refreshGoals();
  }, [refreshGoals]);

  useEffect(() => {
    void refreshTasks({
      preset,
      search: search || undefined,
      statuses: statusFilter ? [statusFilter] : undefined,
      priorities: priorityFilter ? [priorityFilter] : undefined,
      departmentId: departmentFilter,
      projectId: projectFilter,
      goalId: goalFilter,
      ownerMemberId: ownerFilter,
      sortBy,
      sortDir: sortBy === 'due_date' ? 'asc' : 'desc',
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
    });
  }, [
    preset,
    search,
    statusFilter,
    priorityFilter,
    departmentFilter,
    projectFilter,
    goalFilter,
    ownerFilter,
    sortBy,
    page,
    refreshTasks,
  ]);

  // Fetch selected task directly if not on the current page, plus full dependency pool
  useEffect(() => {
    if (!selectedTaskId) {
      setFetchedSelectedTask(null);
      return;
    }
    const inPage = tasks.find((item) => item.id === selectedTaskId);
    if (inPage) {
      setFetchedSelectedTask(inPage);
    } else {
      void ipcBridge.orgTasks
        .get(selectedTaskId)
        .then((row) => setFetchedSelectedTask(row))
        .catch(() => setFetchedSelectedTask(null));
    }
    void ipcBridge.orgTasks
      .list({ limit: -1 })
      .then((res) => setAllTasksForDeps(res.tasks))
      .catch(() => {});
  }, [selectedTaskId, tasks]);

  const selectedTask = useMemo(
    () => tasks.find((item) => item.id === selectedTaskId) || fetchedSelectedTask,
    [tasks, selectedTaskId, fetchedSelectedTask]
  );

  const projectNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of projects) map[p.id] = p.name;
    return map;
  }, [projects]);

  const memberNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const m of members) map[m.id] = m.name;
    return map;
  }, [members]);

  const handleCreate = async () => {
    if (!newTitle.trim()) {
      Message.warning(t('team.organization.commandCenter.titleRequired', { defaultValue: 'Title is required' }));
      return;
    }
    setCreating(true);
    try {
      const proj = projects.find((p) => p.id === newProjectId);
      const owner = members.find((m) => m.id === newOwnerId);
      const created = await createTask({
        title: newTitle.trim(),
        description: newDesc.trim() || undefined,
        priority: newPriority,
        dueDate: newDueDate || null,
        recurrence: newRecurrence,
        projectId: proj?.id || null,
        departmentId: proj?.departmentId || null,
        ownerMemberId: owner?.id || null,
        ownerName: owner?.name || null,
        dependsOnTaskIds: newDependsOnIds,
      });

      let dispatchOk = true;
      if (dispatchOnCreate && proj && newDependsOnIds.length === 0) {
        try {
          const dispatchRes = (await ipcBridge.org.executeStateTool('assign_task', {
            project_id: proj.id,
            member_id: owner?.id,
            text: newDesc.trim()
              ? `${newTitle.trim()}\n\n${newDesc.trim()}\n\n[org-task:${created.id}]`
              : `${newTitle.trim()}\n\n[org-task:${created.id}]`,
            skip_org_task: true,
          })) as { dispatched?: boolean; error?: string } | null;
          if (!dispatchRes?.dispatched) {
            dispatchOk = false;
            Message.warning(
              t('team.organization.commandCenter.dispatchFailed', {
                defaultValue: 'Task saved, but dispatch to teammate failed: {{error}}',
                error: dispatchRes?.error || 'Teammate did not receive the task.',
              })
            );
          } else {
            const conv = conversations.find(
              (c) => c.projectId === proj.id || (proj.backendTeamId && c.backendTeamId === proj.backendTeamId)
            );
            if (conv?.id || proj.backendTeamId) {
              await updateTask({
                id: created.id,
                conversationId: conv?.id ?? null,
                backendTeamId: proj.backendTeamId ?? null,
              });
            }
          }
        } catch (dispatchErr) {
          dispatchOk = false;
          Message.warning(
            t('team.organization.commandCenter.dispatchFailed', {
              defaultValue: 'Task saved, but dispatch to teammate failed: {{error}}',
              error: dispatchErr instanceof Error ? dispatchErr.message : String(dispatchErr),
            })
          );
        }
      }

      setCreateVisible(false);
      setNewTitle('');
      setNewDesc('');
      setNewPriority('normal');
      setNewDueDate(undefined);
      setNewRecurrence(null);
      setNewProjectId(undefined);
      setNewOwnerId(undefined);
      setNewDependsOnIds([]);
      if (dispatchOk) {
        Message.success(t('team.organization.commandCenter.taskCreated', { defaultValue: 'Task created' }));
      }
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className='flex flex-col gap-12px'>
      <div className='flex items-center justify-between gap-12px flex-wrap'>
        <Tabs
          activeTab={preset}
          onChange={(k) => {
            setPreset(k as OrgTaskViewPreset);
            setPage(1);
          }}
          type='rounded'
          size='small'
        >
          <Tabs.TabPane
            key='today'
            title={t('team.organization.commandCenter.presets.today', { defaultValue: 'Today' })}
          />
          <Tabs.TabPane
            key='upcoming'
            title={t('team.organization.commandCenter.presets.upcoming', { defaultValue: 'Upcoming' })}
          />
          <Tabs.TabPane
            key='overdue'
            title={t('team.organization.commandCenter.presets.overdue', { defaultValue: 'Overdue' })}
          />
          <Tabs.TabPane
            key='blocked'
            title={t('team.organization.commandCenter.presets.blocked', { defaultValue: 'Blocked' })}
          />
          <Tabs.TabPane
            key='needs_review'
            title={t('team.organization.commandCenter.presets.needsReview', { defaultValue: 'Needs Review' })}
          />
          <Tabs.TabPane
            key='all'
            title={t('team.organization.commandCenter.presets.all', { defaultValue: 'All Tasks' })}
          />
        </Tabs>

        <div className='flex items-center gap-8px'>
          <Button size='small' icon={<Refresh size={14} />} onClick={() => void syncBackend()}>
            {t('common.refresh', { defaultValue: 'Sync' })}
          </Button>
          <Button type='primary' size='small' icon={<Plus size={14} />} onClick={() => setCreateVisible(true)}>
            {t('team.organization.commandCenter.newTask', { defaultValue: 'New Task' })}
          </Button>
        </div>
      </div>

      <div className={styles.filterBar}>
        <Input
          style={{ width: 220 }}
          size='small'
          allowClear
          prefix={<Search size={14} />}
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder={t('team.organization.commandCenter.searchTasks', { defaultValue: 'Search tasks...' })}
        />
        <Select
          style={{ width: 140 }}
          size='small'
          allowClear
          value={statusFilter}
          onChange={(v) => {
            setStatusFilter(v);
            setPage(1);
          }}
          placeholder={t('team.organization.commandCenter.fields.status', { defaultValue: 'Status' })}
        >
          {(['planned', 'in_progress', 'ready_for_review', 'completed', 'blocked', 'cancelled'] as OrgTaskStatus[]).map(
            (s) => (
              <Select.Option key={s} value={s}>
                {t(`team.organization.commandCenter.status.${s}`, { defaultValue: s })}
              </Select.Option>
            )
          )}
        </Select>
        <Select
          style={{ width: 120 }}
          size='small'
          allowClear
          value={priorityFilter}
          onChange={(v) => {
            setPriorityFilter(v);
            setPage(1);
          }}
          placeholder={t('team.organization.commandCenter.fields.priority', { defaultValue: 'Priority' })}
        >
          {(['urgent', 'high', 'normal', 'low'] as OrgTaskPriority[]).map((p) => (
            <Select.Option key={p} value={p}>
              {t(`team.organization.commandCenter.priority.${p}`, { defaultValue: p })}
            </Select.Option>
          ))}
        </Select>
        <Select
          style={{ width: 150 }}
          size='small'
          allowClear
          value={departmentFilter}
          onChange={(v) => {
            setDepartmentFilter(v);
            setPage(1);
          }}
          placeholder={t('team.organization.commandCenter.fields.department', { defaultValue: 'Department' })}
        >
          {hierarchy.departments.map((d) => (
            <Select.Option key={d.id} value={d.id}>
              {d.name}
            </Select.Option>
          ))}
        </Select>
        <Select
          style={{ width: 150 }}
          size='small'
          allowClear
          value={projectFilter}
          onChange={(v) => {
            setProjectFilter(v);
            setPage(1);
          }}
          placeholder={t('team.organization.commandCenter.fields.project', { defaultValue: 'Project' })}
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
          value={goalFilter}
          onChange={(v) => {
            setGoalFilter(v);
            setPage(1);
          }}
          placeholder={t('team.organization.commandCenter.fields.goal', { defaultValue: 'Goal' })}
        >
          {goals.map((g) => (
            <Select.Option key={g.id} value={g.id}>
              {g.name}
            </Select.Option>
          ))}
        </Select>
        <Select
          style={{ width: 150 }}
          size='small'
          allowClear
          value={ownerFilter}
          onChange={(v) => {
            setOwnerFilter(v);
            setPage(1);
          }}
          placeholder={t('team.organization.commandCenter.fields.owner', { defaultValue: 'Employee' })}
        >
          {members.map((m) => (
            <Select.Option key={m.id} value={m.id}>
              {m.name}
            </Select.Option>
          ))}
        </Select>
        <Select style={{ width: 150 }} size='small' value={sortBy} onChange={(v) => setSortBy(v)}>
          <Select.Option value='recent_activity'>
            {t('team.organization.commandCenter.sort.recent', { defaultValue: 'Sort: Recent' })}
          </Select.Option>
          <Select.Option value='priority'>
            {t('team.organization.commandCenter.sort.priority', { defaultValue: 'Sort: Priority' })}
          </Select.Option>
          <Select.Option value='due_date'>
            {t('team.organization.commandCenter.sort.dueDate', { defaultValue: 'Sort: Due Date' })}
          </Select.Option>
        </Select>
      </div>

      {syncError && <Alert type='warning' content={syncError} />}
      {tasksError && <Alert type='error' content={tasksError} />}

      {loadingTasks ? (
        <OrgLoadingState />
      ) : tasks.length === 0 ? (
        <OrgEmptyState
          title={t('common.orgStates.commandCenterEmptyTitle')}
          description={t('team.organization.commandCenter.emptyTasks', {
            defaultValue: 'No tasks match the current filters.',
          })}
          primaryAction={{
            label: t('common.orgStates.commandCenterCreate'),
            onClick: () => setCreateVisible(true),
          }}
        />
      ) : (
        <div className='flex flex-col gap-8px'>
          {tasks.map((task) => {
            const overdue = isTaskOverdue(task);
            const ownerLabel =
              (task.ownerMemberId && memberNames[task.ownerMemberId]) ||
              task.ownerName ||
              t('team.organization.commandCenter.unassigned', { defaultValue: 'Unassigned' });
            const projectLabel = task.projectId ? projectNames[task.projectId] : undefined;

            return (
              <div key={task.id} className={styles.listRow} onClick={() => setSelectedTaskId(task.id)}>
                <div className='flex flex-col gap-4px min-w-0 flex-1 cursor-pointer'>
                  <div className='flex items-center gap-8px flex-wrap'>
                    <span className='font-medium text-13px truncate'>{task.title}</span>
                    <Tag size='small' color={STATUS_COLORS[task.status]}>
                      {t(`team.organization.commandCenter.status.${task.status}`, { defaultValue: task.status })}
                    </Tag>
                    <Tag size='small' color={PRIORITY_COLORS[task.priority]}>
                      {task.priority}
                    </Tag>
                    {overdue && (
                      <Tag size='small' color='red'>
                        {t('team.organization.commandCenter.overdue', { defaultValue: 'Overdue' })}
                      </Tag>
                    )}
                    {task.recurrence && task.recurrence.type !== 'none' && (
                      <Tag size='small' color='purple'>
                        {formatRecurrenceLabel(task.recurrence)}
                      </Tag>
                    )}
                  </div>
                  <div className='text-12px text-t-tertiary flex items-center gap-10px flex-wrap'>
                    <span>{ownerLabel}</span>
                    {projectLabel && <span>· {projectLabel}</span>}
                    {task.dueDate && <span>· Due {task.dueDate}</span>}
                    {task.deliverables.length > 0 && <span>· {task.deliverables.length} deliverable(s)</span>}
                  </div>
                </div>

                <div className='flex items-center gap-6px shrink-0' onClick={(e) => e.stopPropagation()}>
                  {task.status !== 'completed' && (
                    <Button
                      size='mini'
                      type='secondary'
                      icon={<CheckOne size={13} />}
                      onClick={() => void updateTask({ id: task.id, status: 'completed' })}
                    >
                      {t('team.organization.commandCenter.actions.complete', { defaultValue: 'Complete' })}
                    </Button>
                  )}
                  <Button size='mini' icon={<MessageOne size={13} />} onClick={() => onOpenChat(task)}>
                    {t('team.organization.commandCenter.actions.chat', { defaultValue: 'Chat' })}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {total > PAGE_SIZE && (
        <div className='flex justify-end mt-8px'>
          <Pagination total={total} current={page} pageSize={PAGE_SIZE} onChange={(p) => setPage(p)} />
        </div>
      )}

      <OrgTaskDetailDrawer
        task={selectedTask}
        allTasks={allTasksForDeps.length > 0 ? allTasksForDeps : tasks}
        visible={Boolean(selectedTask)}
        onClose={() => setSelectedTaskId(null)}
        onOpenChat={onOpenChat}
        onSelectTask={(id) => setSelectedTaskId(id)}
      />

      <Modal
        visible={createVisible}
        title={t('team.organization.commandCenter.newTask', { defaultValue: 'New Task' })}
        onCancel={() => setCreateVisible(false)}
        onOk={() => void handleCreate()}
        confirmLoading={creating}
      >
        <div className='flex flex-col gap-12px'>
          <Input
            value={newTitle}
            onChange={setNewTitle}
            placeholder={t('team.organization.commandCenter.taskTitlePlaceholder', {
              defaultValue: 'Task title',
            })}
          />
          <Input.TextArea
            value={newDesc}
            onChange={setNewDesc}
            rows={3}
            placeholder={t('team.organization.commandCenter.fields.description', { defaultValue: 'Description' })}
          />
          <div className='grid grid-cols-2 gap-10px'>
            <Select value={newPriority} onChange={setNewPriority}>
              {(['low', 'normal', 'high', 'urgent'] as OrgTaskPriority[]).map((p) => (
                <Select.Option key={p} value={p}>
                  {p}
                </Select.Option>
              ))}
            </Select>
            <DatePicker
              allowClear
              value={newDueDate}
              onChange={(d) => setNewDueDate(d || undefined)}
              placeholder={t('team.organization.commandCenter.fields.dueDate', { defaultValue: 'Due Date' })}
            />
            <Select
              allowClear
              value={newProjectId}
              onChange={setNewProjectId}
              placeholder={t('team.organization.commandCenter.fields.project', { defaultValue: 'Project' })}
            >
              {projects.map((p) => (
                <Select.Option key={p.id} value={p.id}>
                  {p.name}
                </Select.Option>
              ))}
            </Select>
            <Select
              allowClear
              value={newOwnerId}
              onChange={setNewOwnerId}
              placeholder={t('team.organization.commandCenter.fields.owner', { defaultValue: 'Owner' })}
            >
              {members.map((m) => (
                <Select.Option key={m.id} value={m.id}>
                  {m.name}
                </Select.Option>
              ))}
            </Select>
          </div>
          <RecurrencePicker value={newRecurrence} onChange={setNewRecurrence} />
          <Select
            mode='multiple'
            allowClear
            value={newDependsOnIds}
            onChange={(vals) => setNewDependsOnIds(Array.isArray(vals) ? vals : [])}
            placeholder={t('team.organization.commandCenter.dependsOnPlaceholder', {
              defaultValue: 'Depends on (auto-starts fresh when prerequisites finish)',
            })}
          >
            {tasks
              .filter((item) => item.status !== 'completed' && item.status !== 'cancelled')
              .map((item) => (
                <Select.Option key={item.id} value={item.id}>
                  {item.title}
                </Select.Option>
              ))}
          </Select>
          {newProjectId && newDependsOnIds.length === 0 && (
            <Checkbox checked={dispatchOnCreate} onChange={setDispatchOnCreate}>
              {t('team.organization.commandCenter.dispatchOnCreate', {
                defaultValue: 'Dispatch to teammate chat immediately',
              })}
            </Checkbox>
          )}
        </div>
      </Modal>
    </div>
  );
};
