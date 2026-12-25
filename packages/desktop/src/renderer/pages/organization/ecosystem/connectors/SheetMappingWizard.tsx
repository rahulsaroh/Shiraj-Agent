/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Alert, Button, Drawer, Input, Radio, Select, Steps, Table, Tag } from '@arco-design/web-react';
import { CheckOne, PreviewOpen, Refresh } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ecosystem as ecosystemIpc } from '@/common/adapter/ipcBridge';
import type {
  EcoSheetAdapterKind,
  EcoSheetConflictPolicy,
  EcoSheetSyncBinding,
  EcoSheetSyncDirection,
} from '@/common/ecosystem/types';

export type SheetMappingWizardProps = {
  visible: boolean;
  onClose: () => void;
  onSaved?: (binding: EcoSheetSyncBinding) => void;
};

type MappingTargetKind = 'workouts' | 'habits' | 'steps' | 'tasks';

export const SheetMappingWizard: React.FC<SheetMappingWizardProps> = ({ visible, onClose, onSaved }) => {
  const { t } = useTranslation();
  const [step, setStep] = useState<number>(1);
  const [spreadsheetId, setSpreadsheetId] = useState<string>('');
  const [driveFolderId, setDriveFolderId] = useState<string>('');
  const [label, setLabel] = useState<string>('');
  const [tabName, setTabName] = useState<string>('');

  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [previewHeaders, setPreviewHeaders] = useState<string[]>([]);
  const [previewRows, setPreviewRows] = useState<string[][]>([]);
  const [adapterKind, setAdapterKind] = useState<EcoSheetAdapterKind>('generic_table_v1');
  const [targetKind, setTargetKind] = useState<MappingTargetKind>('steps');
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});

  const [direction, setDirection] = useState<EcoSheetSyncDirection>('pull_only');
  const [conflictPolicy, setConflictPolicy] = useState<EcoSheetConflictPolicy>('ask');
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handlePreview = async (): Promise<void> => {
    if (!spreadsheetId.trim()) {
      setErrorMsg(
        t('ecosystem.connectors.wizard.missingSpreadsheetId', {
          defaultValue: 'Enter a Google Spreadsheet ID to preview rows.',
        })
      );
      return;
    }
    setPreviewLoading(true);
    setErrorMsg(null);
    try {
      const res = await ecosystemIpc.previewSheetRows(spreadsheetId.trim(), tabName.trim() || undefined);
      if (res.success) {
        const headers = Array.isArray(res.data.headers) ? (res.data.headers as string[]) : [];
        const sampleRows = Array.isArray(res.data.sampleRows) ? (res.data.sampleRows as string[][]) : [];
        setPreviewHeaders(headers);
        setPreviewRows(sampleRows);
        if (typeof res.data.tabName === 'string' && res.data.tabName) {
          setTabName(res.data.tabName);
        }
        if (typeof res.data.suggestedAdapterKind === 'string') {
          setAdapterKind(res.data.suggestedAdapterKind as EcoSheetAdapterKind);
        }
        if (res.data.suggestedColumnMapping && typeof res.data.suggestedColumnMapping === 'object') {
          setColumnMapping(res.data.suggestedColumnMapping as Record<string, string>);
        }
      } else {
        setErrorMsg('error' in res ? res.error : 'Failed to preview sheet rows.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setPreviewLoading(false);
    }
  };

  const previewTableColumns = useMemo(
    () =>
      previewHeaders.map((header, idx) => ({
        title: header || `Col ${idx + 1}`,
        dataIndex: `c_${idx}`,
        key: `c_${idx}`,
        ellipsis: true,
      })),
    [previewHeaders]
  );

  const previewTableData = useMemo(
    () =>
      previewRows.slice(0, 5).map((row, rIdx) => {
        const record: Record<string, string> = { key: `row_${rIdx}` };
        previewHeaders.forEach((_, cIdx) => {
          record[`c_${cIdx}`] = row[cIdx] ?? '';
        });
        return record;
      }),
    [previewHeaders, previewRows]
  );

  const handleSaveBinding = async (): Promise<void> => {
    if (!spreadsheetId.trim()) {
      setErrorMsg(
        t('ecosystem.connectors.wizard.missingSpreadsheetId', {
          defaultValue: 'Spreadsheet ID is required.',
        })
      );
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const appSlug =
        (label.trim() || targetKind)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '') || 'custom_sheet';
      const mappingWithTarget: Record<string, string> =
        adapterKind === 'generic_table_v1' ? { ...columnMapping, __targetKind: targetKind } : columnMapping;

      const res = await ecosystemIpc.upsertSheetBinding({
        appId: appSlug,
        label: label.trim() || `Custom Sheet (${tabName || 'Sheet1'})`,
        adapterKind,
        spreadsheetId: spreadsheetId.trim(),
        driveFolderId: driveFolderId.trim() || null,
        sheetTabName: tabName.trim() || null,
        departmentId: null,
        goalId: null,
        columnMapping: mappingWithTarget,
        direction,
        conflictPolicy,
        cadenceMinutes: 30,
        headRevisionId: null,
        lastSyncedAt: null,
        lastStatus: 'unconnected',
        lastError: null,
        enabled: true,
      });

      if (res.success) {
        onSaved?.(res.data);
        onClose();
      } else {
        setErrorMsg('error' in res ? res.error : 'Failed to save sheet binding.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const setFieldColumn = (field: string, colHeader: string): void => {
    setColumnMapping((prev) => ({ ...prev, [field]: colHeader }));
  };

  return (
    <Drawer
      width={680}
      visible={visible}
      onCancel={onClose}
      title={t('ecosystem.connectors.wizard.title', {
        defaultValue: 'Connect Custom App / Google Sheet Wizard',
      })}
      footer={
        <div className='flex items-center justify-between w-full'>
          <Button type='secondary' disabled={step <= 1} onClick={() => setStep((s) => Math.max(1, s - 1))}>
            {t('ecosystem.common.back', { defaultValue: 'Back' })}
          </Button>
          <div className='flex items-center gap-2'>
            <Button type='secondary' onClick={onClose}>
              {t('ecosystem.common.cancel', { defaultValue: 'Cancel' })}
            </Button>
            {step < 4 ? (
              <Button type='primary' onClick={() => setStep((s) => Math.min(4, s + 1))}>
                {t('ecosystem.common.next', { defaultValue: 'Next' })}
              </Button>
            ) : (
              <Button
                type='primary'
                icon={<CheckOne size={14} />}
                loading={saving}
                onClick={() => void handleSaveBinding()}
              >
                {t('ecosystem.connectors.wizard.saveBinding', { defaultValue: 'Save & Bind Sheet' })}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className='flex flex-col gap-5'>
        <Steps current={step} size='small'>
          <Steps.Step title={t('ecosystem.connectors.wizard.step1', { defaultValue: 'Spreadsheet' })} />
          <Steps.Step title={t('ecosystem.connectors.wizard.step2', { defaultValue: '5-Row Preview' })} />
          <Steps.Step title={t('ecosystem.connectors.wizard.step3', { defaultValue: 'Column Mapper' })} />
          <Steps.Step title={t('ecosystem.connectors.wizard.step4', { defaultValue: 'Sync Policy' })} />
        </Steps>

        {errorMsg && <Alert type='warning' content={errorMsg} closable onClose={() => setErrorMsg(null)} />}

        {step === 1 && (
          <div className='flex flex-col gap-3'>
            <div>
              <div className='text-xs font-medium text-t-primary mb-1'>
                {t('ecosystem.connectors.wizard.labelField', { defaultValue: 'Custom App / Tracker Name' })}
              </div>
              <Input
                value={label}
                onChange={setLabel}
                placeholder={t('ecosystem.connectors.wizard.labelPlaceholder', {
                  defaultValue: 'e.g., Step Count, Gym Mentor Data, HabitTracker.gsheet',
                })}
              />
            </div>

            <div>
              <div className='text-xs font-medium text-t-primary mb-1'>
                {t('ecosystem.connectors.wizard.sheetIdField', { defaultValue: 'Google Spreadsheet ID' })}
              </div>
              <Input
                value={spreadsheetId}
                onChange={setSpreadsheetId}
                placeholder={t('ecosystem.connectors.wizard.sheetIdPlaceholder', {
                  defaultValue: 'Paste ID from docs.google.com/spreadsheets/d/<ID>/edit',
                })}
              />
            </div>

            <div>
              <div className='text-xs font-medium text-t-primary mb-1'>
                {t('ecosystem.connectors.wizard.folderIdField', {
                  defaultValue: 'Google Drive Life Folder ID (optional)',
                })}
              </div>
              <Input
                value={driveFolderId}
                onChange={setDriveFolderId}
                placeholder={t('ecosystem.connectors.wizard.folderIdPlaceholder', {
                  defaultValue: 'Optional folder ID for Drive revision tracking',
                })}
              />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className='flex flex-col gap-3'>
            <div className='flex items-end gap-2'>
              <div className='flex-1'>
                <div className='text-xs font-medium text-t-primary mb-1'>
                  {t('ecosystem.connectors.wizard.tabField', { defaultValue: 'Worksheet Tab Name' })}
                </div>
                <Input
                  value={tabName}
                  onChange={setTabName}
                  placeholder={t('ecosystem.connectors.wizard.tabPlaceholder', {
                    defaultValue: 'Leave blank to auto-detect first tab (e.g., Daily Habits, Steps_Log)',
                  })}
                />
              </div>
              <Button
                type='primary'
                icon={<PreviewOpen size={14} />}
                loading={previewLoading}
                onClick={() => void handlePreview()}
              >
                {t('ecosystem.connectors.wizard.previewBtn', { defaultValue: 'Preview First 5 Rows' })}
              </Button>
            </div>

            {previewHeaders.length > 0 ? (
              <div className='flex flex-col gap-2'>
                <div className='flex items-center gap-2 text-xs text-t-secondary'>
                  <span>{t('ecosystem.connectors.wizard.detectedAdapter', { defaultValue: 'Detected schema:' })}</span>
                  <Tag color='arcoblue' size='small'>
                    {adapterKind}
                  </Tag>
                </div>
                <Table
                  size='small'
                  border
                  pagination={false}
                  columns={previewTableColumns}
                  data={previewTableData}
                  scroll={{ x: true }}
                />
              </div>
            ) : (
              <div className='p-4 rounded-lg bg-2 border border-b-light text-xs text-t-secondary flex items-center gap-2'>
                <Refresh size={14} />
                <span>
                  {t('ecosystem.connectors.wizard.previewHint', {
                    defaultValue: 'Click Preview First 5 Rows to inspect headers and auto-infer column mappings.',
                  })}
                </span>
              </div>
            )}
          </div>
        )}

        {step === 3 && (
          <div className='flex flex-col gap-3'>
            <div>
              <div className='text-xs font-medium text-t-primary mb-1'>
                {t('ecosystem.connectors.wizard.adapterLabel', { defaultValue: 'Schema Adapter' })}
              </div>
              <Select value={adapterKind} onChange={(val: EcoSheetAdapterKind) => setAdapterKind(val)}>
                <Select.Option value='gym_mentor_v2'>AI Gym Mentor (SyncSchemaV2 — 7 tabs)</Select.Option>
                <Select.Option value='habit_tracker_matrix'>
                  Habit Tracker (Dual V2 Row-16 / Legacy Matrix)
                </Select.Option>
                <Select.Option value='habit_flow'>Habit Flow (5 Frequency Tabs + Mood_Log)</Select.Option>
                <Select.Option value='generic_table_v1'>Generic Column-Mapped Table</Select.Option>
              </Select>
            </div>

            {adapterKind === 'generic_table_v1' && (
              <>
                <div>
                  <div className='text-xs font-medium text-t-primary mb-1'>
                    {t('ecosystem.connectors.wizard.targetKindLabel', { defaultValue: 'Target SQLite Table' })}
                  </div>
                  <Radio.Group
                    type='button'
                    value={targetKind}
                    onChange={(val: MappingTargetKind) => setTargetKind(val)}
                  >
                    <Radio value='workouts'>
                      {t('ecosystem.connectors.wizard.targetWorkouts', { defaultValue: 'Workouts' })}
                    </Radio>
                    <Radio value='habits'>
                      {t('ecosystem.connectors.wizard.targetHabits', { defaultValue: 'Habits' })}
                    </Radio>
                    <Radio value='steps'>
                      {t('ecosystem.connectors.wizard.targetSteps', { defaultValue: 'Steps' })}
                    </Radio>
                    <Radio value='tasks'>
                      {t('ecosystem.connectors.wizard.targetTasks', { defaultValue: 'Tasks' })}
                    </Radio>
                  </Radio.Group>
                </div>

                <div className='grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-2 border border-b-light'>
                  {[
                    'date',
                    targetKind === 'steps'
                      ? 'steps'
                      : targetKind === 'tasks'
                        ? 'taskTitle'
                        : targetKind === 'habits'
                          ? 'habitName'
                          : 'workoutName',
                    'syncId',
                    'notes',
                  ].map((field) => (
                    <div key={field}>
                      <div className='text-[11px] font-medium text-t-secondary mb-1'>{field}</div>
                      {previewHeaders.length > 0 ? (
                        <Select
                          size='small'
                          allowClear
                          value={columnMapping[field]}
                          onChange={(val: string) => setFieldColumn(field, val ?? '')}
                          placeholder='Select column header'
                        >
                          {previewHeaders.map((h) => (
                            <Select.Option key={h} value={h}>
                              {h}
                            </Select.Option>
                          ))}
                        </Select>
                      ) : (
                        <Input
                          size='small'
                          value={columnMapping[field] ?? ''}
                          onChange={(val) => setFieldColumn(field, val)}
                          placeholder={`Header for ${field}`}
                        />
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {step === 4 && (
          <div className='flex flex-col gap-4'>
            <div>
              <div className='text-xs font-medium text-t-primary mb-1.5'>
                {t('ecosystem.connectors.wizard.directionLabel', { defaultValue: 'Sync Direction' })}
              </div>
              <Radio.Group
                value={direction}
                onChange={(val: EcoSheetSyncDirection) => setDirection(val)}
                direction='vertical'
              >
                <Radio value='pull_only'>
                  {t('ecosystem.connectors.wizard.pullOnly', {
                    defaultValue: 'Pull Only (Sheet -> AionUi SQLite, quota-safe via headRevisionId)',
                  })}
                </Radio>
                <Radio value='two_way'>
                  {t('ecosystem.connectors.wizard.twoWay', {
                    defaultValue: '2-Way Write-Back (PC/Jarvis updates write back safely via values:append)',
                  })}
                </Radio>
              </Radio.Group>
            </div>

            <div>
              <div className='text-xs font-medium text-t-primary mb-1.5'>
                {t('ecosystem.connectors.wizard.conflictLabel', {
                  defaultValue: 'Non-Destructive Conflict Policy',
                })}
              </div>
              <Radio.Group
                value={conflictPolicy}
                onChange={(val: EcoSheetConflictPolicy) => setConflictPolicy(val)}
                direction='vertical'
              >
                <Radio value='ask'>
                  {t('ecosystem.connectors.wizard.conflictAsk', {
                    defaultValue: 'Surface Conflicts (Never silently overwrite — choose keep_local or keep_remote)',
                  })}
                </Radio>
                <Radio value='sheet_wins'>
                  {t('ecosystem.connectors.wizard.conflictSheet', {
                    defaultValue: 'Sheet Wins (Prefer mobile app edits in Google Sheets)',
                  })}
                </Radio>
                <Radio value='pc_wins'>
                  {t('ecosystem.connectors.wizard.conflictPc', {
                    defaultValue: 'PC Wins (Preserve desktop/Jarvis edits and queue write-back)',
                  })}
                </Radio>
              </Radio.Group>
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
};
