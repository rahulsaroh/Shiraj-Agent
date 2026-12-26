/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Alert, Button, Card, Input, Tag } from '@arco-design/web-react';
import { AddText, CheckOne, FileDisplay } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ecosystem as ecosystemIpc } from '@/common/adapter/ipcBridge';
import hubStyles from '../EcosystemHub.module.css';

export type TemplateKind = 'workouts_v2' | 'habits_v1' | 'daily_activity_v1' | 'mobile_tasks_v1';

export type TemplateExportPanelProps = {
  defaultFolderId?: string;
  onTemplateCreated?: (created: Record<string, unknown>) => void;
};

type TemplateOption = {
  kind: TemplateKind;
  titleKey: string;
  titleFallback: string;
  subtitleFallback: string;
  badgeFallback: string;
};

const TEMPLATE_OPTIONS: TemplateOption[] = [
  {
    kind: 'workouts_v2',
    titleKey: 'ecosystem.connectors.templates.workouts',
    titleFallback: 'Workouts V2 (Gym Mentor)',
    subtitleFallback: 'Workouts_Log, Cardio_Log, and Body_Measurements tabs',
    badgeFallback: '3 tabs',
  },
  {
    kind: 'habits_v1',
    titleKey: 'ecosystem.connectors.templates.habits',
    titleFallback: 'Habits & Mood Matrix',
    subtitleFallback: 'Daily Habits 2-way matrix plus Mood_Log tab',
    badgeFallback: '2-Way',
  },
  {
    kind: 'daily_activity_v1',
    titleKey: 'ecosystem.connectors.templates.activity',
    titleFallback: 'Daily Activity & Steps',
    subtitleFallback: 'Steps_Log with goal, distance, active minutes & calories',
    badgeFallback: 'Health',
  },
  {
    kind: 'mobile_tasks_v1',
    titleKey: 'ecosystem.connectors.templates.tasks',
    titleFallback: 'Mobile Tasks Inbox',
    subtitleFallback: 'Lightweight sheet inbox synced with Organization Tasks',
    badgeFallback: 'Tasks',
  },
];

export const TemplateExportPanel: React.FC<TemplateExportPanelProps> = ({
  defaultFolderId = '',
  onTemplateCreated,
}) => {
  const { t } = useTranslation();
  const [folderId, setFolderId] = useState(defaultFolderId);
  const [busyKind, setBusyKind] = useState<TemplateKind | null>(null);
  const [lastCreated, setLastCreated] = useState<{ kind: TemplateKind; url?: string; spreadsheetId?: string } | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleCreate = async (kind: TemplateKind): Promise<void> => {
    setBusyKind(kind);
    setErrorMsg(null);
    try {
      const res = await ecosystemIpc.createSheetTemplate(kind, folderId.trim() || null);
      if (res.success) {
        setLastCreated({
          kind,
          url: typeof res.data.url === 'string' ? res.data.url : undefined,
          spreadsheetId: typeof res.data.spreadsheetId === 'string' ? res.data.spreadsheetId : undefined,
        });
        onTemplateCreated?.(res.data);
      } else {
        setErrorMsg('error' in res ? res.error : 'Failed to create Google Sheet template.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKind(null);
    }
  };

  return (
    <Card
      bordered
      className='rounded-xl bg-1 border-b-light'
      bodyStyle={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex items-center gap-2'>
          <FileDisplay size={16} className='text-primary' />
          <span className='text-sm font-semibold text-t-primary'>
            {t('ecosystem.connectors.templates.heading', {
              defaultValue: '1-Click Standard Google Sheet Templates',
            })}
          </span>
        </div>
        <div className='w-64 max-w-full'>
          <Input
            size='small'
            value={folderId}
            onChange={setFolderId}
            placeholder={t('ecosystem.connectors.templates.folderPlaceholder', {
              defaultValue: 'Optional Life Drive Folder ID',
            })}
            allowClear
          />
        </div>
      </div>

      {errorMsg && <Alert type='warning' content={errorMsg} closable onClose={() => setErrorMsg(null)} />}

      {lastCreated && (
        <Alert
          type='success'
          icon={<CheckOne size={14} />}
          content={
            <div className='flex flex-wrap items-center justify-between gap-2 text-xs'>
              <span>
                {t('ecosystem.connectors.templates.createdSuccess', {
                  defaultValue: 'Created template and bound to SQLite sync:',
                })}{' '}
                <strong>{lastCreated.spreadsheetId ?? lastCreated.kind}</strong>
              </span>
              {lastCreated.url && (
                <a
                  href={lastCreated.url}
                  target='_blank'
                  rel='noreferrer'
                  className='text-primary underline font-medium'
                >
                  {t('ecosystem.connectors.templates.openSheet', { defaultValue: 'Open Sheet' })}
                </a>
              )}
            </div>
          }
        />
      )}

      <div className={hubStyles.fluidFitGrid}>
        {TEMPLATE_OPTIONS.map((tpl) => (
          <div key={tpl.kind} className='flex flex-col justify-between gap-2 p-3 rounded-lg bg-2 border border-b-light'>
            <div className='flex flex-col gap-1'>
              <div className='flex items-center justify-between gap-1'>
                <span className='text-xs font-semibold text-t-primary'>
                  {t(tpl.titleKey, { defaultValue: tpl.titleFallback })}
                </span>
                <Tag size='small' color='arcoblue'>
                  {tpl.badgeFallback}
                </Tag>
              </div>
              <span className='text-[11px] text-t-secondary'>{tpl.subtitleFallback}</span>
            </div>
            <Button
              type='outline'
              size='small'
              icon={<AddText size={13} />}
              loading={busyKind === tpl.kind}
              onClick={() => void handleCreate(tpl.kind)}
            >
              {t('ecosystem.connectors.templates.createBtn', { defaultValue: 'Create Sheet' })}
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
};
