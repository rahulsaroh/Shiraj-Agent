/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Alert, Button, Empty, Input, Message, Progress, Tag } from '@arco-design/web-react';
import { Calendar, CheckOne, Link, Plus, Upload } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { GymMentorWorkoutRow } from '../home/types';
import styles from '../home/OrgHome.module.css';
import { buildHabitsDashboardSummary, parseGymMentorSheetValues } from './phaseAdapters';
import type { GymSheetLinkConfig, HabitRecord } from './types';

type HabitsPanelProps = {
  habits: HabitRecord[];
  todayDate?: string;
  onToggleCheckIn: (habitId: string, date: string) => void;
  onAddHabit?: (name: string) => void;
};

export const HabitsDashboardPanel: React.FC<HabitsPanelProps> = ({
  habits,
  todayDate = new Date().toISOString().slice(0, 10),
  onToggleCheckIn,
  onAddHabit,
}) => {
  const { t } = useTranslation();
  const [newHabitName, setNewHabitName] = useState('');
  const summary = useMemo(() => buildHabitsDashboardSummary(habits, todayDate), [habits, todayDate]);
  const hasHabits = habits.length > 0;

  const handleAddHabit = () => {
    const trimmed = newHabitName.trim();
    if (!trimmed) return;
    if (onAddHabit) {
      onAddHabit(trimmed);
      setNewHabitName('');
      Message.success(t('ecosystem.habits.addedToast', { name: trimmed }));
    }
  };

  return (
    <section className={styles.card} data-testid='org-habits-panel'>
      <div className={styles.sectionHeader}>
        <div className='flex items-center gap-6px'>
          <Calendar size={14} />
          <h3 className={styles.sectionTitle}>{t('ecosystem.habits.title')}</h3>
          <Tag size='small' color={hasHabits ? 'green' : 'gray'}>
            {hasHabits ? t('ecosystem.provenance.live') : t('ecosystem.provenance.unconnected')}
          </Tag>
        </div>
        {hasHabits && (
          <span className={styles.muted}>
            {summary.todayCompleted}/{summary.todayTotal} {t('ecosystem.habits.todayUnit')}
          </span>
        )}
      </div>

      {!hasHabits ? (
        <div data-testid='org-habits-empty-state'>
          <Empty
            description={
              <div className='flex flex-col items-center gap-8px py-8px'>
                <span className='text-14px font-semibold text-t-primary'>{t('ecosystem.empty.habits.title')}</span>
                <span className='text-12px text-t-secondary max-w-440px text-center'>
                  {t('ecosystem.empty.habits.description')}
                </span>
                {onAddHabit ? (
                  <div className='flex items-center gap-8px w-full max-w-360px justify-center'>
                    <Input
                      size='small'
                      placeholder={t('ecosystem.habits.quickAddPlaceholder')}
                      value={newHabitName}
                      onChange={setNewHabitName}
                      onPressEnter={handleAddHabit}
                    />
                    <Button
                      size='small'
                      type='primary'
                      icon={<Plus size={12} />}
                      disabled={!newHabitName.trim()}
                      onClick={handleAddHabit}
                    >
                      {t('ecosystem.habits.addHabit')}
                    </Button>
                  </div>
                ) : (
                  <Button
                    size='small'
                    type='primary'
                    icon={<Plus size={12} />}
                    onClick={() => Message.info(t('ecosystem.empty.habits.description'))}
                  >
                    {t('ecosystem.empty.habits.action')}
                  </Button>
                )}
              </div>
            }
          />
        </div>
      ) : (
        <>
          <div className='flex items-center gap-16px flex-wrap'>
            <Progress type='circle' percent={summary.todayPercent} width={68} />
            <div className='flex-1 min-w-180px'>
              <div className={styles.trendChart} style={{ height: 64 }}>
                {summary.weeklyTotals.map((day) => (
                  <div key={day.date} className={styles.trendBarWrap}>
                    <div
                      className={styles.trendBar}
                      style={{ height: `${Math.max(8, day.percent)}%` }}
                      title={`${day.date}: ${day.completed}/${day.total}`}
                    />
                    <span className='text-10px text-t-tertiary'>{day.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className='flex flex-col gap-6px overflow-x-auto'>
            <div className='grid grid-cols-[minmax(140px,1fr)_repeat(7,34px)_52px] gap-6px items-center text-11px text-t-tertiary px-6px'>
              <span>{t('ecosystem.habits.habitCol')}</span>
              {summary.weeklyTotals.map((day) => (
                <span key={day.date} className='text-center'>
                  {day.label}
                </span>
              ))}
              <span className='text-right'>{t('ecosystem.habits.streakCol')}</span>
            </div>

            {summary.rows.map((row) => (
              <div
                key={row.habitId}
                className='grid grid-cols-[minmax(140px,1fr)_repeat(7,34px)_52px] gap-6px items-center px-6px py-4px rounded-6px bg-[var(--color-fill-1)]'
              >
                <div className='min-w-0 flex flex-col'>
                  <span className='text-12px font-medium text-t-primary truncate'>{row.name}</span>
                  <span className='text-10px text-t-tertiary'>
                    {row.completedCount}/{row.targetPerWeek} · {row.category}
                  </span>
                </div>
                {row.days.map((day) => (
                  <Button
                    key={day.date}
                    size='mini'
                    type={day.completed ? 'primary' : 'outline'}
                    className='!px-0 !w-28px !h-24px mx-auto'
                    aria-label={`${row.name} ${day.date}`}
                    aria-pressed={day.completed}
                    onClick={() => onToggleCheckIn(row.habitId, day.date)}
                  >
                    {day.completed ? <CheckOne size={12} /> : '·'}
                  </Button>
                ))}
                <span className='text-11px text-t-secondary text-right tabular-nums'>{row.streakDays}d</span>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
};

type GymSheetConnectorProps = {
  config: GymSheetLinkConfig;
  onSaveConfig: (config: Partial<GymSheetLinkConfig>) => void;
  onImportRows: (rows: GymMentorWorkoutRow[]) => void;
};

export const GymSheetConnectorPanel: React.FC<GymSheetConnectorProps> = ({ config, onSaveConfig, onImportRows }) => {
  const { t } = useTranslation();
  const [sheetIdInput, setSheetIdInput] = useState(config.spreadsheetId);
  const [accountInput, setAccountInput] = useState(config.accountLabel ?? '');
  const [tsvInput, setTsvInput] = useState('');

  const handleLink = () => {
    const trimmed = sheetIdInput.trim();
    if (!trimmed) {
      Message.warning(
        t('team.organization.home.enterSheetId', { defaultValue: 'Enter a Google Spreadsheet ID to link.' })
      );
      return;
    }
    onSaveConfig({
      spreadsheetId: trimmed,
      accountLabel: accountInput.trim() || undefined,
      lastError: undefined,
    });
    Message.success(
      t('team.organization.home.sheetLinked', {
        defaultValue: 'Saved Gym Mentor master sheet link. Paste Workouts_Log TSV below to test live parsing.',
      })
    );
  };

  const handleParseTsv = () => {
    const lines = tsvInput
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const matrix = lines.map((line) =>
      line.split(/\t|,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((cell) => cell.replace(/^"|"$/g, ''))
    );
    const parsed = parseGymMentorSheetValues(matrix);
    if (parsed.error) {
      onSaveConfig({ lastError: parsed.error });
      Message.error(parsed.error);
      return;
    }
    onImportRows(parsed.rows);
    setTsvInput('');
    Message.success(
      t('team.organization.home.importedRows', {
        defaultValue: 'Imported {{count}} SyncSchemaV2 workout rows.',
        count: parsed.rows.length,
      })
    );
  };

  return (
    <div className='flex flex-col gap-10px pt-8px border-t border-[var(--color-border-1)]'>
      <div className='flex items-center gap-8px flex-wrap'>
        <Input
          size='small'
          style={{ maxWidth: 260 }}
          placeholder={t('team.organization.home.sheetIdPlaceholder', {
            defaultValue: 'Spreadsheet ID (Gym Mentor Data)',
          })}
          value={sheetIdInput}
          onChange={setSheetIdInput}
        />
        <Input
          size='small'
          style={{ maxWidth: 180 }}
          placeholder={t('team.organization.home.accountPlaceholder', { defaultValue: 'Google account label' })}
          value={accountInput}
          onChange={setAccountInput}
        />
        <Button size='small' type='outline' icon={<Link size={12} />} onClick={handleLink}>
          {t('team.organization.home.saveLink', { defaultValue: 'Link Sheet' })}
        </Button>
      </div>

      {config.lastError && <Alert type='error' content={config.lastError} />}

      <div className='flex flex-col gap-6px'>
        <Input.TextArea
          autoSize={{ minRows: 2, maxRows: 4 }}
          placeholder={t('team.organization.home.pasteTsvHint', {
            defaultValue:
              'Optional live test: paste tab/comma-separated Workouts_Log rows with SyncSchemaV2 headers to parse directly into the dashboard.',
          })}
          value={tsvInput}
          onChange={setTsvInput}
        />
        <div>
          <Button
            size='mini'
            type='primary'
            icon={<Upload size={12} />}
            disabled={!tsvInput.trim()}
            onClick={handleParseTsv}
          >
            {t('team.organization.home.importRows', { defaultValue: 'Parse & apply rows' })}
          </Button>
        </div>
      </div>
    </div>
  );
};
