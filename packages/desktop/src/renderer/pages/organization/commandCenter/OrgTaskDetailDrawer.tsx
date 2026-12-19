/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  DatePicker,
  Drawer,
  Input,
  Message,
  Select,
  Space,
  Tag,
  Typography,
} from '@arco-design/web-react';
import { CheckOne, CloseOne, FileText, FolderOpen, History, LinkOne, MessageOne, Refresh } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { isTaskOverdue } from '@/common/org/orgTaskRules';
import type { OrgTask, OrgTaskDeliverable, OrgTaskEvent, OrgTaskPriority, OrgTaskStatus } from '@/types/orgTasks';
import { useOrgStore } from '../store/useOrgStore';
import { useOrgTasksStore } from '../store/useOrgTasksStore';
import { RecurrencePicker } from './RecurrencePicker';

type OrgTaskDetailDrawerProps = {
  task: OrgTask | null;
  allTasks: OrgTask[];
  visible: boolean;
  onClose: () => void;
  onOpenChat: (task: OrgTask) => void;
  onSelectTask?: (taskId: string) => void;
};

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

export const OrgTaskDetailDrawer: React.FC<OrgTaskDetailDrawerProps> = ({
  task,
  allTasks,
  visible,
  onClose,
  onOpenChat,
  onSelectTask,
}) => {
  const { t } = useTranslation();
  const { hierarchy, projects, members } = useOrgStore();
  const {
    updateTask,
    getTaskEvents,
    validateDeliverables,
    getExecutionStatus,
    getConcurrencyStatus,
    getBoundaryStatus,
    cancelExecution,
    unblockExecution,
  } = useOrgTasksStore();

  const [events, setEvents] = useState<OrgTaskEvent[]>([]);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [validatedDeliverables, setValidatedDeliverables] = useState<OrgTaskDeliverable[]>([]);
  const [saving, setSaving] = useState(false);
  const [blockerText, setBlockerText] = useState('');
  const [showBlockInput, setShowBlockInput] = useState(false);
  const [newDeliverablePath, setNewDeliverablePath] = useState('');
  const [newDeliverableLabel, setNewDeliverableLabel] = useState('');
  const [execState, setExecState] = useState<{
    runState?: string;
    teamId?: string;
    concurrency?: { currentRunning: number; maxConcurrent: number };
    canEnforceBoundary?: boolean;
  } | null>(null);
  const [execBusy, setExecBusy] = useState(false);

  const allowedWorkspaces = useMemo(() => {
    const paths: string[] = [];
    if (hierarchy.rootCeo.workspacePath) paths.push(hierarchy.rootCeo.workspacePath);
    for (const d of hierarchy.departments) {
      if (d.workspacePath) paths.push(d.workspacePath);
    }
    for (const p of projects) {
      if (p.workspacePath) paths.push(p.workspacePath);
      if (p.workspacePaths) paths.push(...p.workspacePaths);
    }
    return paths;
  }, [hierarchy, projects]);

  useEffect(() => {
    if (!visible || !task) return;
    setBlockerText(task.blockerReason || '');
    setShowBlockInput(false);
    setEventsError(null);
    void getTaskEvents(task.id)
      .then(setEvents)
      .catch((err) => setEventsError(err instanceof Error ? err.message : String(err)));

    if (task.deliverables.length > 0) {
      void validateDeliverables(task.deliverables, allowedWorkspaces).then(setValidatedDeliverables);
    } else {
      setValidatedDeliverables([]);
    }

    let active = true;
    void (async () => {
      try {
        const status = (await getExecutionStatus(task.id)) as {
          runState?: string;
          teamId?: string;
        } | null;
        const resolvedTeamId = status?.teamId;
        const [concurrency, boundary] = resolvedTeamId
          ? await Promise.all([
              getConcurrencyStatus(resolvedTeamId).catch((): null => null),
              getBoundaryStatus({ teamId: resolvedTeamId, backendId: 'windows-appcontainer' }).catch((): null => null),
            ])
          : [null, null];
        if (!active) return;
        setExecState({
          runState: status?.runState,
          teamId: resolvedTeamId,
          concurrency: concurrency
            ? {
                currentRunning: concurrency.activeCount,
                maxConcurrent: concurrency.maxConcurrency ?? 3,
              }
            : undefined,
          canEnforceBoundary: Boolean(boundary?.canEnforce),
        });
      } catch {
        if (active) setExecState(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [
    visible,
    task,
    getTaskEvents,
    validateDeliverables,
    allowedWorkspaces,
    getExecutionStatus,
    getConcurrencyStatus,
    getBoundaryStatus,
  ]);

  if (!task) return null;

  const overdue = isTaskOverdue(task);
  const dependencies = allTasks.filter((item) => task.dependsOnTaskIds.includes(item.id));
  const incompleteDeps = dependencies.filter((d) => d.status !== 'completed');

  const handleStatusChange = async (nextStatus: OrgTaskStatus, extra?: Record<string, unknown>) => {
    setSaving(true);
    try {
      await updateTask({ id: task.id, status: nextStatus, ...extra });
      Message.success(t('team.organization.commandCenter.saved', { defaultValue: 'Task updated' }));
      const refreshedEvents = await getTaskEvents(task.id);
      setEvents(refreshedEvents);
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleFieldUpdate = async (patch: Record<string, unknown>) => {
    setSaving(true);
    try {
      await updateTask({ id: task.id, ...patch });
      Message.success(t('team.organization.commandCenter.saved', { defaultValue: 'Task updated' }));
      const refreshedEvents = await getTaskEvents(task.id);
      setEvents(refreshedEvents);
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleAddDeliverable = async () => {
    const trimmedPath = newDeliverablePath.trim();
    if (!trimmedPath) return;
    const item: OrgTaskDeliverable = {
      id: `del-${Date.now()}`,
      type: 'file',
      label: newDeliverableLabel.trim() || trimmedPath.split(/[/\\]/).pop() || trimmedPath,
      path: trimmedPath,
    };
    const nextDeliverables = [...task.deliverables, item];
    setNewDeliverablePath('');
    setNewDeliverableLabel('');
    await handleFieldUpdate({ deliverables: nextDeliverables });
    const checked = await validateDeliverables(nextDeliverables, allowedWorkspaces);
    setValidatedDeliverables(checked);
  };

  const handleOpenDeliverable = async (d: OrgTaskDeliverable) => {
    if (d.type === 'chat' || d.conversationId) {
      onOpenChat(task);
      return;
    }
    if (d.path) {
      try {
        await ipcBridge.shell.showItemInFolder.invoke(d.path);
      } catch (err) {
        Message.error(err instanceof Error ? err.message : String(err));
      }
    }
  };

  return (
    <Drawer
      width={540}
      visible={visible}
      onCancel={onClose}
      footer={null}
      title={
        <div className='flex items-center gap-8px'>
          <span className='font-semibold truncate'>{task.title}</span>
          <Tag color={STATUS_COLORS[task.status]}>
            {t(`team.organization.commandCenter.status.${task.status}`, { defaultValue: task.status })}
          </Tag>
          {overdue && (
            <Tag color='red'>{t('team.organization.commandCenter.overdue', { defaultValue: 'Overdue' })}</Tag>
          )}
        </div>
      }
    >
      <div className='flex flex-col gap-16px'>
        {task.status === 'blocked' && task.blockerReason && (
          <Alert
            type='error'
            title={t('team.organization.commandCenter.blockedReason', { defaultValue: 'Blocked' })}
            content={task.blockerReason}
          />
        )}

        {incompleteDeps.length > 0 && task.status !== 'completed' && (
          <Alert
            type='warning'
            title={t('team.organization.commandCenter.waitingOnDeps', {
              defaultValue: 'Waiting on prerequisites',
            })}
            content={incompleteDeps.map((d) => d.title).join(', ')}
          />
        )}

        <div className='flex flex-wrap gap-8px'>
          {task.status !== 'completed' && task.status !== 'ready_for_review' && (
            <Button
              type='primary'
              size='small'
              loading={saving}
              icon={<CheckOne size={14} />}
              onClick={() => void handleStatusChange('completed')}
            >
              {t('team.organization.commandCenter.actions.complete', { defaultValue: 'Complete' })}
            </Button>
          )}
          {task.status === 'ready_for_review' && (
            <>
              <Button
                type='primary'
                status='success'
                size='small'
                loading={saving}
                icon={<CheckOne size={14} />}
                onClick={() => void handleStatusChange('completed')}
              >
                {t('team.organization.commandCenter.actions.acceptReview', { defaultValue: 'Accept Deliverable' })}
              </Button>
              <Button size='small' loading={saving} onClick={() => void handleStatusChange('in_progress')}>
                {t('team.organization.commandCenter.actions.requestChanges', { defaultValue: 'Request Changes' })}
              </Button>
            </>
          )}
          {task.status === 'completed' || task.status === 'cancelled' ? (
            <Button
              size='small'
              loading={saving}
              icon={<Refresh size={14} />}
              onClick={() => void handleStatusChange('in_progress')}
            >
              {t('team.organization.commandCenter.actions.reopen', { defaultValue: 'Reopen' })}
            </Button>
          ) : (
            <Button
              size='small'
              status='warning'
              loading={saving}
              icon={<CloseOne size={14} />}
              onClick={() => setShowBlockInput((v) => !v)}
            >
              {t('team.organization.commandCenter.actions.block', { defaultValue: 'Mark Blocked' })}
            </Button>
          )}
          <Button size='small' icon={<MessageOne size={14} />} onClick={() => onOpenChat(task)}>
            {t('team.organization.commandCenter.actions.openChat', { defaultValue: 'Open Chat' })}
          </Button>
          {execState?.teamId && task.status !== 'completed' && task.status !== 'cancelled' && (
            <Button
              size='small'
              status='danger'
              loading={execBusy}
              onClick={() => {
                if (!execState.teamId) return;
                setExecBusy(true);
                void cancelExecution({
                  taskId: task.id,
                  teamId: execState.teamId,
                  reason: 'Cancelled from Task Detail controls',
                })
                  .then(() => {
                    Message.success(
                      t('team.organization.commandCenter.executionCancelled', { defaultValue: 'Execution cancelled.' })
                    );
                    return updateTask({ id: task.id, status: 'cancelled' });
                  })
                  .catch((err) => Message.error(err instanceof Error ? err.message : String(err)))
                  .finally(() => setExecBusy(false));
              }}
            >
              {t('team.organization.commandCenter.actions.cancelExecution', { defaultValue: 'Cancel Run Tree' })}
            </Button>
          )}
          {execState?.teamId && task.status === 'blocked' && (
            <Button
              size='small'
              loading={execBusy}
              onClick={() => {
                if (!execState.teamId) return;
                setExecBusy(true);
                void unblockExecution({ taskId: task.id, teamId: execState.teamId })
                  .then(() => {
                    Message.success(
                      t('team.organization.commandCenter.executionUnblocked', { defaultValue: 'Execution unblocked.' })
                    );
                    return updateTask({ id: task.id, status: 'in_progress' });
                  })
                  .catch((err) => Message.error(err instanceof Error ? err.message : String(err)))
                  .finally(() => setExecBusy(false));
              }}
            >
              {t('team.organization.commandCenter.actions.unblockExecution', { defaultValue: 'Unblock Run' })}
            </Button>
          )}
        </div>

        {execState && (execState.runState || execState.concurrency) && (
          <div className='p-10px rounded-8px border border-[var(--color-border-2)] bg-fill-1 flex items-center gap-8px flex-wrap text-xs'>
            <span className='font-medium text-t-primary'>
              {t('team.organization.commandCenter.runtimeLabel', { defaultValue: 'Runtime:' })}
            </span>
            {execState.runState && <Tag size='small'>{execState.runState}</Tag>}
            {execState.concurrency && (
              <Tag size='small' color='arcoblue'>
                {execState.concurrency.currentRunning}/{execState.concurrency.maxConcurrent}{' '}
                {t('team.organization.commandCenter.slotsLabel', { defaultValue: 'slots' })}
              </Tag>
            )}
            {execState.teamId && (
              <Tag size='small' color={execState.canEnforceBoundary ? 'green' : 'orange'}>
                {execState.canEnforceBoundary
                  ? t('team.organization.commandCenter.boundaryEnforced', { defaultValue: 'Boundary Enforced' })
                  : t('team.organization.commandCenter.boundaryUnverified', { defaultValue: 'Boundary Unverified' })}
              </Tag>
            )}
          </div>
        )}

        {showBlockInput && (
          <div className='flex gap-8px'>
            <Input
              value={blockerText}
              onChange={setBlockerText}
              placeholder={t('team.organization.commandCenter.blockerPlaceholder', {
                defaultValue: 'Describe what is blocking this task...',
              })}
            />
            <Button
              type='primary'
              status='danger'
              loading={saving}
              onClick={() => void handleStatusChange('blocked', { blockerReason: blockerText || 'Blocked' })}
            >
              {t('common.confirm', { defaultValue: 'Confirm' })}
            </Button>
          </div>
        )}

        <div>
          <Typography.Text type='secondary' className='text-xs'>
            {t('team.organization.commandCenter.fields.description', { defaultValue: 'Description' })}
          </Typography.Text>
          <div className='mt-4px text-sm whitespace-pre-wrap'>
            {task.description ||
              t('team.organization.commandCenter.noDescription', { defaultValue: 'No description provided.' })}
          </div>
        </div>

        <div className='grid grid-cols-2 gap-12px'>
          <div>
            <Typography.Text type='secondary' className='text-xs'>
              {t('team.organization.commandCenter.fields.owner', { defaultValue: 'Owner' })}
            </Typography.Text>
            <Select
              className='w-full mt-4px'
              size='small'
              allowClear
              value={task.ownerMemberId || undefined}
              placeholder={t('team.organization.commandCenter.unassigned', { defaultValue: 'Unassigned' })}
              onChange={(val) => {
                const m = members.find((item) => item.id === val);
                void handleFieldUpdate({ ownerMemberId: val || null, ownerName: m?.name || null });
              }}
            >
              {members.map((m) => (
                <Select.Option key={m.id} value={m.id}>
                  {m.name}
                </Select.Option>
              ))}
            </Select>
          </div>

          <div>
            <Typography.Text type='secondary' className='text-xs'>
              {t('team.organization.commandCenter.fields.priority', { defaultValue: 'Priority' })}
            </Typography.Text>
            <Select
              className='w-full mt-4px'
              size='small'
              value={task.priority}
              onChange={(val) => void handleFieldUpdate({ priority: val })}
            >
              {(['low', 'normal', 'high', 'urgent'] as OrgTaskPriority[]).map((p) => (
                <Select.Option key={p} value={p}>
                  <Tag color={PRIORITY_COLORS[p]} size='small'>
                    {t(`team.organization.commandCenter.priority.${p}`, { defaultValue: p })}
                  </Tag>
                </Select.Option>
              ))}
            </Select>
          </div>

          <div>
            <Typography.Text type='secondary' className='text-xs'>
              {t('team.organization.commandCenter.fields.dueDate', { defaultValue: 'Due Date' })}
            </Typography.Text>
            <DatePicker
              className='w-full mt-4px'
              size='small'
              allowClear
              value={task.dueDate || undefined}
              onChange={(dateStr) => void handleFieldUpdate({ dueDate: dateStr || null })}
            />
          </div>

          <div>
            <Typography.Text type='secondary' className='text-xs'>
              {t('team.organization.commandCenter.fields.project', { defaultValue: 'Project' })}
            </Typography.Text>
            <Select
              className='w-full mt-4px'
              size='small'
              allowClear
              value={task.projectId || undefined}
              onChange={(val) => {
                const p = projects.find((item) => item.id === val);
                void handleFieldUpdate({
                  projectId: val || null,
                  departmentId: p?.departmentId ?? task.departmentId ?? null,
                });
              }}
            >
              {projects.map((p) => (
                <Select.Option key={p.id} value={p.id}>
                  {p.name}
                </Select.Option>
              ))}
            </Select>
          </div>
        </div>

        <div>
          <Typography.Text type='secondary' className='text-xs'>
            {t('team.organization.commandCenter.fields.recurrence', { defaultValue: 'Recurrence' })}
          </Typography.Text>
          <div className='mt-4px'>
            <RecurrencePicker
              value={task.recurrence}
              onChange={(next) => void handleFieldUpdate({ recurrence: next })}
            />
          </div>
        </div>

        <div>
          <Typography.Text type='secondary' className='text-xs'>
            {t('team.organization.commandCenter.fields.dependencies', { defaultValue: 'Dependencies' })}
          </Typography.Text>
          <Select
            className='w-full mt-4px'
            size='small'
            mode='multiple'
            allowClear
            value={task.dependsOnTaskIds}
            onChange={(vals) => void handleFieldUpdate({ dependsOnTaskIds: vals })}
          >
            {allTasks
              .filter((item) => item.id !== task.id)
              .map((item) => (
                <Select.Option key={item.id} value={item.id}>
                  {item.title}
                </Select.Option>
              ))}
          </Select>
          {dependencies.length > 0 && (
            <div className='flex flex-wrap gap-6px mt-6px'>
              {dependencies.map((dep) => (
                <Tag
                  key={dep.id}
                  color={dep.status === 'completed' ? 'green' : 'orange'}
                  className='cursor-pointer'
                  onClick={() => onSelectTask?.(dep.id)}
                >
                  {dep.title} ({dep.status})
                </Tag>
              ))}
            </div>
          )}
        </div>

        <div>
          <div className='flex items-center justify-between mb-6px'>
            <Typography.Text type='secondary' className='text-xs flex items-center gap-6px'>
              <LinkOne size={13} />
              {t('team.organization.commandCenter.fields.deliverables', { defaultValue: 'Deliverables' })}
            </Typography.Text>
          </div>
          {validatedDeliverables.length === 0 ? (
            <div className='text-xs text-t-tertiary mb-8px'>
              {task.status === 'completed'
                ? t('team.organization.commandCenter.noDeliverableCompleted', {
                    defaultValue: 'Completed without an attached deliverable.',
                  })
                : t('team.organization.commandCenter.noDeliverables', {
                    defaultValue: 'No deliverables attached yet.',
                  })}
            </div>
          ) : (
            <div className='flex flex-col gap-6px mb-8px'>
              {validatedDeliverables.map((d) => (
                <div
                  key={d.id}
                  className='flex items-center justify-between gap-8px px-10px py-6px rounded border border-[var(--color-border-2)]'
                >
                  <div className='flex items-center gap-8px min-w-0'>
                    {d.type === 'folder' ? <FolderOpen size={14} /> : <FileText size={14} />}
                    <div className='min-w-0'>
                      <div className='text-xs font-medium truncate'>{d.label}</div>
                      {d.path && <div className='text-xs text-t-tertiary truncate'>{d.path}</div>}
                      {d.validated && d.exists === false && (
                        <div className='text-xs text-danger'>
                          {d.validationError ||
                            t('team.organization.commandCenter.deliverableMissing', {
                              defaultValue: 'File not found',
                            })}
                        </div>
                      )}
                    </div>
                  </div>
                  <Button
                    size='mini'
                    disabled={d.validated && d.exists === false}
                    onClick={() => void handleOpenDeliverable(d)}
                  >
                    {t('common.open', { defaultValue: 'Open' })}
                  </Button>
                </div>
              ))}
            </div>
          )}
          <Space className='w-full'>
            <Input
              size='small'
              value={newDeliverablePath}
              onChange={setNewDeliverablePath}
              placeholder={t('team.organization.commandCenter.deliverablePathPlaceholder', {
                defaultValue: 'Workspace file path...',
              })}
            />
            <Input
              size='small'
              value={newDeliverableLabel}
              onChange={setNewDeliverableLabel}
              placeholder={t('team.organization.commandCenter.deliverableLabelPlaceholder', {
                defaultValue: 'Label (optional)',
              })}
            />
            <Button size='small' onClick={() => void handleAddDeliverable()}>
              {t('common.add', { defaultValue: 'Add' })}
            </Button>
          </Space>
        </div>

        <div>
          <Typography.Text type='secondary' className='text-xs flex items-center gap-6px mb-6px'>
            <History size={13} />
            {t('team.organization.commandCenter.history', { defaultValue: 'Task History' })}
          </Typography.Text>
          {eventsError && <Alert type='error' content={eventsError} />}
          <div className='flex flex-col gap-6px'>
            {events.map((ev) => (
              <div
                key={ev.id}
                className='flex items-center justify-between text-xs py-4px border-b border-[var(--color-border-1)]'
              >
                <div>
                  <span className='font-medium'>{ev.type.replace(/_/g, ' ')}</span>
                  {ev.toStatus && <span className='text-t-tertiary'> → {ev.toStatus}</span>}
                  {ev.actorName && <span className='text-t-tertiary'> · {ev.actorName}</span>}
                </div>
                <span className='text-xs text-t-tertiary'>{new Date(ev.timestamp).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Drawer>
  );
};
