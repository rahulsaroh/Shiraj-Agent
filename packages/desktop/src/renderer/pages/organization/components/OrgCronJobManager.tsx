/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  Modal,
  Table,
  Tag,
  Button,
  Input,
  Select,
  InputNumber,
  Switch,
  Space,
  Message,
  Popconfirm,
  Empty,
  TimePicker,
} from '@arco-design/web-react';
import type { ColumnProps } from '@arco-design/web-react/es/Table';
import { Delete, Edit, PlayOne } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  buildOrgCronExpression,
  computeNextCronRunAt,
  getPendingMissedCronRun,
  ORG_CRON_WEEKDAYS,
  parseOrgCronPreset,
  type OrgCronPreset,
} from '@/common/org/orgCronRules';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import type { OrgCronJob, OrgMissedRunPolicy } from '@/types/organization';

const { Option } = Select;

function formatTimestamp(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return '-';
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return '-';
  }
}

export type OrgCronJobManagerProps = {
  open: boolean;
  onClose: () => void;
};

export const OrgCronJobManager: React.FC<OrgCronJobManagerProps> = ({ open, onClose }) => {
  const { t } = useTranslation();
  const {
    hierarchy,
    projects,
    cronJobs,
    addOrgCronJob,
    updateOrgCronJob,
    removeOrgCronJob,
    toggleCronJob,
    runOrgCronJob,
  } = useOrgStore();

  const [editing, setEditing] = useState<OrgCronJob | null>(null);
  const [formName, setFormName] = useState('');
  const [formDeptId, setFormDeptId] = useState('');
  const [formProjectId, setFormProjectId] = useState<string | undefined>(undefined);
  const [formTeamId, setFormTeamId] = useState<string | undefined>(undefined);
  const [formPreset, setFormPreset] = useState<OrgCronPreset>('weekly');
  const [formTime, setFormTime] = useState('09:00');
  const [formWeekdays, setFormWeekdays] = useState<string[]>(['MON']);
  const [formMonthDay, setFormMonthDay] = useState<number>(1);
  const [formCron, setFormCron] = useState('0 9 * * MON');
  const [formDirective, setFormDirective] = useState('');
  const [formFreshSession, setFormFreshSession] = useState(true);
  const [formMissedRunPolicy, setFormMissedRunPolicy] = useState<OrgMissedRunPolicy>('run-once-on-resume');

  const departments = hierarchy.departments;
  const effectiveDeptId = formDeptId || departments[0]?.id || '';

  const deptProjects = useMemo(
    () => (effectiveDeptId ? projects.filter((p) => p.departmentId === effectiveDeptId) : []),
    [effectiveDeptId, projects]
  );

  const deptTeams = useMemo(
    () => departments.find((d) => d.id === effectiveDeptId)?.teams ?? [],
    [departments, effectiveDeptId]
  );

  const effectiveCronExpr = useMemo(() => {
    if (formPreset === 'custom') return formCron.trim() || '0 9 * * *';
    return buildOrgCronExpression({
      preset: formPreset,
      time: formTime,
      weekdays: formWeekdays,
      dayOfMonth: formMonthDay,
      customExpr: formCron,
    });
  }, [formPreset, formTime, formWeekdays, formMonthDay, formCron]);

  const resetForm = useCallback(() => {
    setEditing(null);
    setFormName('');
    setFormDeptId(departments[0]?.id ?? '');
    setFormProjectId(undefined);
    setFormTeamId(undefined);
    setFormPreset('weekly');
    setFormTime('09:00');
    setFormWeekdays(['MON']);
    setFormMonthDay(1);
    setFormCron('0 9 * * MON');
    setFormDirective('');
    setFormFreshSession(true);
    setFormMissedRunPolicy('run-once-on-resume');
  }, [departments]);

  const openEdit = useCallback((job: OrgCronJob) => {
    const parsed = parseOrgCronPreset(job.cronExpression);
    setEditing(job);
    setFormName(job.name);
    setFormDeptId(job.departmentId);
    setFormProjectId(job.projectId);
    setFormTeamId(job.teamId);
    setFormPreset(parsed.preset);
    setFormTime(parsed.time);
    setFormWeekdays(parsed.weekdays);
    setFormMonthDay(parsed.dayOfMonth);
    setFormCron(job.cronExpression);
    setFormDirective(job.taskDirective);
    setFormFreshSession(job.freshSession !== false);
    setFormMissedRunPolicy(job.missedRunPolicy ?? 'run-once-on-resume');
  }, []);

  const toggleWeekday = useCallback((day: string) => {
    setFormWeekdays((prev) => {
      if (prev.includes(day)) {
        return prev.length > 1 ? prev.filter((d) => d !== day) : prev;
      }
      return [...prev, day];
    });
  }, []);

  const saveJob = useCallback(() => {
    const targetDeptId = formDeptId.trim() || departments[0]?.id || '';
    if (!formName.trim() || !targetDeptId || !formDirective.trim()) {
      Message.error(
        t('team.organization.cronFieldsRequired', {
          defaultValue: 'Name, department, and task directive are required',
        })
      );
      return;
    }

    const nextRunAt = computeNextCronRunAt(effectiveCronExpr);
    if (nextRunAt === undefined) {
      Message.error(
        t('team.organization.cronInvalidExpr', {
          defaultValue: 'Invalid cron expression. Expected format: minute hour day month weekday',
        })
      );
      return;
    }

    const job: OrgCronJob = {
      id: editing?.id || `org-cron-${Date.now()}`,
      departmentId: targetDeptId,
      projectId: formProjectId,
      teamId: formTeamId,
      backendJobId: editing?.backendJobId,
      freshSession: formFreshSession,
      missedRunPolicy: formMissedRunPolicy,
      name: formName.trim(),
      cronExpression: effectiveCronExpr,
      taskDirective: formDirective.trim(),
      enabled: editing ? editing.enabled : true,
      lastRunAt: editing?.lastRunAt,
      nextRunAt: editing && !editing.enabled ? undefined : nextRunAt,
    };

    if (editing) {
      updateOrgCronJob(editing.id, job);
      Message.success(t('team.organization.cronUpdated', { defaultValue: 'Automation updated' }));
    } else {
      addOrgCronJob(job);
      Message.success(t('team.organization.cronCreated', { defaultValue: 'Automation scheduled' }));
    }
    resetForm();
  }, [
    editing,
    formName,
    formDeptId,
    formProjectId,
    formTeamId,
    formDirective,
    formFreshSession,
    formMissedRunPolicy,
    effectiveCronExpr,
    departments,
    addOrgCronJob,
    updateOrgCronJob,
    resetForm,
    t,
  ]);

  const deleteJob = useCallback(
    (id: string) => {
      removeOrgCronJob(id);
      if (editing?.id === id) {
        resetForm();
      }
      Message.success(t('team.organization.cronDeleted', { defaultValue: 'Automation deleted' }));
    },
    [editing?.id, removeOrgCronJob, resetForm, t]
  );

  const runJob = useCallback(
    (id: string) => {
      void runOrgCronJob(id);
      Message.info(t('team.organization.cronRunning', { defaultValue: 'Running cron job...' }));
    },
    [runOrgCronJob, t]
  );

  const deptNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const d of departments) map[d.id] = d.name;
    return map;
  }, [departments]);

  const projectNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of projects) map[p.id] = p.name;
    return map;
  }, [projects]);

  const teamNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const d of departments) {
      for (const tm of d.teams) map[tm.id] = tm.name;
    }
    return map;
  }, [departments]);

  const columns = useMemo<ColumnProps<OrgCronJob>[]>(
    () => [
      {
        title: t('team.organization.colName', { defaultValue: 'Name' }),
        dataIndex: 'name',
        width: 150,
        render: (val: string, record: OrgCronJob) => (
          <div className='flex flex-col gap-2px'>
            <span className='font-medium text-t-primary truncate'>{val}</span>
            {record.freshSession !== false && (
              <Tag size='small' color='green'>
                {t('team.organization.cronFreshBadge', { defaultValue: 'Fresh session' })}
              </Tag>
            )}
          </div>
        ),
      },
      {
        title: t('team.organization.colDepartment', { defaultValue: 'Target' }),
        dataIndex: 'departmentId',
        width: 170,
        render: (_: string, record: OrgCronJob) => {
          const deptLabel = deptNameMap[record.departmentId] || record.departmentId;
          const subLabel =
            (record.projectId && projectNameMap[record.projectId]) || (record.teamId && teamNameMap[record.teamId]);
          return (
            <div className='flex flex-col text-xs'>
              <span className='text-t-primary truncate'>{deptLabel}</span>
              {subLabel && <span className='text-xs text-t-secondary truncate'>{subLabel}</span>}
            </div>
          );
        },
      },
      {
        title: t('team.organization.colCron', { defaultValue: 'Schedule' }),
        dataIndex: 'cronExpression',
        width: 130,
        render: (expr: string) => <Tag size='small'>{expr}</Tag>,
      },
      {
        title: t('team.organization.colDirective', { defaultValue: 'Directive' }),
        dataIndex: 'taskDirective',
        render: (text: string) => <span className='text-xs text-t-secondary line-clamp-2'>{text}</span>,
      },
      {
        title: t('team.organization.colStatus', { defaultValue: 'Active' }),
        dataIndex: 'enabled',
        width: 80,
        render: (enabled: boolean, record: OrgCronJob) => (
          <Switch size='small' checked={enabled} onChange={() => toggleCronJob(record.id)} />
        ),
      },
      {
        title: t('team.organization.colLastRun', { defaultValue: 'Last Run' }),
        dataIndex: 'lastRunAt',
        width: 135,
        render: (ts?: number) => <span className='text-xs text-t-secondary'>{formatTimestamp(ts)}</span>,
      },
      {
        title: t('team.organization.colNextRun', { defaultValue: 'Next Run' }),
        dataIndex: 'nextRunAt',
        width: 170,
        render: (ts?: number, record?: OrgCronJob) => {
          const pendingMissed = record ? getPendingMissedCronRun(record) : undefined;
          return (
            <span className='flex flex-col gap-1 text-xs text-t-secondary'>
              <span>
                {record?.enabled ? formatTimestamp(ts) : t('team.organization.cronPaused', { defaultValue: 'Paused' })}
              </span>
              {pendingMissed ? (
                <Tag color='orangered' size='small'>
                  {t('team.organization.cronPendingMissedLabel', {
                    defaultValue: 'Missed run {{date}}',
                    date: formatTimestamp(pendingMissed.missedAt),
                  })}
                </Tag>
              ) : null}
            </span>
          );
        },
      },
      {
        title: t('team.organization.colActions', { defaultValue: 'Actions' }),
        dataIndex: 'actions',
        width: 130,
        render: (_: unknown, record: OrgCronJob) => (
          <Space size={4}>
            <Button
              size='mini'
              type='text'
              icon={<PlayOne size={13} />}
              aria-label={t('team.organization.cronRunNow', { defaultValue: 'Run now' })}
              onClick={() => runJob(record.id)}
            />
            <Button
              size='mini'
              type='text'
              icon={<Edit size={13} />}
              aria-label={t('common.edit', { defaultValue: 'Edit' })}
              onClick={() => openEdit(record)}
            />
            <Popconfirm
              title={t('team.organization.cronDeleteConfirm', { defaultValue: 'Delete this cron job?' })}
              content={
                getPendingMissedCronRun(record)
                  ? t('team.organization.cronDeleteMissedRunWarn', {
                      defaultValue: 'A missed run is pending — deleting will discard it.',
                    })
                  : undefined
              }
              onOk={() => deleteJob(record.id)}
            >
              <Button
                size='mini'
                type='text'
                status='danger'
                icon={<Delete size={13} />}
                aria-label={t('common.delete', { defaultValue: 'Delete' })}
              />
            </Popconfirm>
          </Space>
        ),
      },
    ],
    [t, deptNameMap, projectNameMap, teamNameMap, toggleCronJob, runJob, openEdit, deleteJob]
  );

  return (
    <Modal
      title={t('team.organization.cronManagerTitle', { defaultValue: 'Org Automations & Schedules' })}
      visible={open}
      onCancel={onClose}
      onOk={onClose}
      style={{ width: 'min(900px, calc(100vw - 32px))' }}
      okText={t('common.close', { defaultValue: 'Close' })}
      cancelText={t('common.cancel', { defaultValue: 'Cancel' })}
    >
      <div className='space-y-20px'>
        <div className='flex items-center justify-between'>
          <h3 className='text-base font-medium text-t-primary m-0'>
            {editing
              ? t('team.organization.editCronJob', { defaultValue: 'Edit Scheduled Task' })
              : t('team.organization.addCronJob', { defaultValue: 'Schedule Organization Task' })}
          </h3>
          {editing && (
            <Button size='mini' onClick={resetForm}>
              {t('common.cancel', { defaultValue: 'Cancel Edit' })}
            </Button>
          )}
        </div>

        <Space size={12} direction='vertical' className='w-full'>
          <div className='grid grid-cols-2 gap-12px w-full'>
            <div>
              <label className='block text-xs text-t-secondary mb-6px'>
                {t('team.organization.cronName', { defaultValue: 'Automation Name' })}
              </label>
              <Input
                value={formName}
                onChange={setFormName}
                placeholder={t('team.organization.cronNamePlaceholder', {
                  defaultValue: 'e.g. Weekly YouTube Video Creation & Upload',
                })}
                className='w-full'
              />
            </div>
            <div>
              <label className='block text-xs text-t-secondary mb-6px'>
                {t('team.organization.cronDepartment', { defaultValue: 'Department' })}
              </label>
              <Select
                value={formDeptId || departments[0]?.id}
                onChange={(val) => {
                  setFormDeptId(val);
                  setFormProjectId(undefined);
                  setFormTeamId(undefined);
                }}
                placeholder={t('team.organization.cronDepartmentPlaceholder', {
                  defaultValue: 'Select a department',
                })}
                className='w-full'
              >
                {departments.map((d) => (
                  <Option key={d.id} value={d.id}>
                    {d.name}
                  </Option>
                ))}
              </Select>
            </div>
          </div>

          {(deptProjects.length > 0 || deptTeams.length > 0) && (
            <div className='grid grid-cols-2 gap-12px w-full'>
              <div>
                <label className='block text-xs text-t-secondary mb-6px'>
                  {t('team.organization.cronProjectOptional', { defaultValue: 'Project (optional)' })}
                </label>
                <Select
                  allowClear
                  value={formProjectId}
                  onChange={setFormProjectId}
                  placeholder={t('team.organization.cronAnyProject', { defaultValue: 'Department-level' })}
                  className='w-full'
                >
                  {deptProjects.map((p) => (
                    <Option key={p.id} value={p.id}>
                      {p.name}
                    </Option>
                  ))}
                </Select>
              </div>
              <div>
                <label className='block text-xs text-t-secondary mb-6px'>
                  {t('team.organization.cronTeamOptional', { defaultValue: 'Team (optional)' })}
                </label>
                <Select
                  allowClear
                  value={formTeamId}
                  onChange={setFormTeamId}
                  placeholder={t('team.organization.cronAnyTeam', { defaultValue: 'Default team' })}
                  className='w-full'
                >
                  {deptTeams.map((tm) => (
                    <Option key={tm.id} value={tm.id}>
                      {tm.name}
                    </Option>
                  ))}
                </Select>
              </div>
            </div>
          )}

          <div className='grid grid-cols-2 gap-12px w-full items-end'>
            <div>
              <label className='block text-xs text-t-secondary mb-6px'>
                {t('team.organization.cronFrequency', { defaultValue: 'Repeat Frequency' })}
              </label>
              <Select value={formPreset} onChange={(val) => setFormPreset(val as OrgCronPreset)} className='w-full'>
                <Option value='daily'>{t('team.organization.cronPresetDaily', { defaultValue: 'Daily' })}</Option>
                <Option value='weekly'>{t('team.organization.cronPresetWeekly', { defaultValue: 'Weekly' })}</Option>
                <Option value='monthly'>{t('team.organization.cronPresetMonthly', { defaultValue: 'Monthly' })}</Option>
                <Option value='custom'>
                  {t('team.organization.cronPresetCustom', { defaultValue: 'Custom Cron' })}
                </Option>
              </Select>
            </div>

            {formPreset === 'custom' ? (
              <div>
                <label className='block text-xs text-t-secondary mb-6px'>
                  {t('team.organization.cronExpression', { defaultValue: 'Cron Expression' })}
                </label>
                <Input value={formCron} onChange={setFormCron} placeholder='0 9 * * MON' className='w-full' />
              </div>
            ) : (
              <div className='flex items-center gap-10px'>
                <div className='flex-1'>
                  <label className='block text-xs text-t-secondary mb-6px'>
                    {t('team.organization.cronTime', { defaultValue: 'Run Time' })}
                  </label>
                  <TimePicker
                    format='HH:mm'
                    value={formTime}
                    onChange={(timeStr) => setFormTime(timeStr || '09:00')}
                    className='w-full'
                  />
                </div>
                {formPreset === 'monthly' && (
                  <div>
                    <label className='block text-xs text-t-secondary mb-6px'>
                      {t('team.organization.cronMonthDay', { defaultValue: 'Day' })}
                    </label>
                    <InputNumber
                      min={1}
                      max={31}
                      value={formMonthDay}
                      onChange={(val) => setFormMonthDay(typeof val === 'number' ? val : 1)}
                      style={{ width: 76 }}
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {formPreset === 'weekly' && (
            <div className='flex items-center gap-6px flex-wrap'>
              <span className='text-xs text-t-secondary mr-4px'>
                {t('team.organization.cronWeekdays', { defaultValue: 'Days:' })}
              </span>
              {ORG_CRON_WEEKDAYS.map((wd) => {
                const active = formWeekdays.includes(wd.value);
                return (
                  <Tag
                    key={wd.value}
                    color={active ? 'arcoblue' : 'gray'}
                    className='cursor-pointer select-none'
                    onClick={() => toggleWeekday(wd.value)}
                  >
                    {wd.label}
                  </Tag>
                );
              })}
            </div>
          )}

          <div>
            <label className='block text-xs text-t-secondary mb-6px'>
              {t('team.organization.cronDirective', { defaultValue: 'Task Directive' })}
            </label>
            <Input.TextArea
              value={formDirective}
              onChange={setFormDirective}
              rows={3}
              className='w-full'
              placeholder={t('team.organization.cronDirectivePlaceholder', {
                defaultValue: 'e.g. Research trending topics, script, generate, and post this week’s YouTube video',
              })}
            />
          </div>

          <div className='flex items-center justify-between gap-12px'>
            <div className='flex items-center gap-8px'>
              <Switch size='small' checked={formFreshSession} onChange={setFormFreshSession} />
              <span className='text-xs text-t-secondary'>
                {t('team.organization.cronFreshSessionLabel', {
                  defaultValue: 'Start fresh session on every run (zero cached context/tokens)',
                })}
              </span>
            </div>
            <Tag size='small'>{effectiveCronExpr}</Tag>
          </div>

          <div>
            <label className='block text-xs text-t-secondary mb-6px'>
              {t('team.organization.cronMissedRunLabel', {
                defaultValue: 'If a run is missed while the app is closed',
              })}
            </label>
            <Select
              value={formMissedRunPolicy}
              onChange={(value) => setFormMissedRunPolicy(value as OrgMissedRunPolicy)}
              className='w-full'
            >
              <Option value='run-once-on-resume'>
                {t('team.organization.cronMissedRunOnce', {
                  defaultValue: 'Run once when the app reopens',
                })}
              </Option>
              <Option value='skip'>
                {t('team.organization.cronMissedRunSkip', { defaultValue: 'Skip missed runs' })}
              </Option>
            </Select>
          </div>

          <Button type='primary' onClick={saveJob} className='w-full mt-4px' disabled={departments.length === 0}>
            {editing
              ? t('team.organization.saveChanges', { defaultValue: 'Save Changes' })
              : t('team.organization.createJob', { defaultValue: 'Create Scheduled Automation' })}
          </Button>
        </Space>

        <div className='mt-16px'>
          <h4 className='text-base font-medium text-t-primary mb-10px'>
            {t('team.organization.existingJobs', { defaultValue: 'Scheduled Automations' })}
          </h4>
          {cronJobs.length === 0 ? (
            <Empty
              description={t('team.organization.cronEmpty', {
                defaultValue: 'No organization automations scheduled yet.',
              })}
            />
          ) : (
            <Table size='small' rowKey='id' columns={columns} data={cronJobs} pagination={false} />
          )}
        </div>
      </div>
    </Modal>
  );
};

export default OrgCronJobManager;
