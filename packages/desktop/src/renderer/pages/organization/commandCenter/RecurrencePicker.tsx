/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { DatePicker, InputNumber, Select, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { OrgTaskRecurrence, OrgTaskRecurrenceType } from '@/types/orgTasks';

const WEEKDAYS = [
  { value: 0, label: 'Sun' },
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
];

type RecurrencePickerProps = {
  value: OrgTaskRecurrence | null | undefined;
  onChange: (next: OrgTaskRecurrence | null) => void;
  size?: 'mini' | 'small' | 'default' | 'large';
};

export const RecurrencePicker: React.FC<RecurrencePickerProps> = ({ value, onChange, size = 'small' }) => {
  const { t } = useTranslation();
  const type: OrgTaskRecurrenceType = value?.type ?? 'none';
  const interval = value?.interval ?? 1;
  const daysOfWeek = value?.daysOfWeek ?? [];

  const update = (patch: Partial<OrgTaskRecurrence>) => {
    const nextType = patch.type ?? type;
    if (nextType === 'none') {
      onChange(null);
      return;
    }
    onChange({
      type: nextType,
      interval: patch.interval ?? interval,
      daysOfWeek: patch.daysOfWeek ?? daysOfWeek,
      dayOfMonth: patch.dayOfMonth ?? value?.dayOfMonth,
      endDate: patch.endDate !== undefined ? patch.endDate : value?.endDate,
    });
  };

  const toggleWeekday = (day: number) => {
    const exists = daysOfWeek.includes(day);
    const next = exists ? daysOfWeek.filter((d) => d !== day) : [...daysOfWeek, day].toSorted((a, b) => a - b);
    update({ daysOfWeek: next });
  };

  return (
    <div className='flex flex-col gap-8px'>
      <div className='flex items-center gap-8px flex-wrap'>
        <Select
          size={size}
          style={{ width: 140 }}
          value={type}
          onChange={(val) => update({ type: val as OrgTaskRecurrenceType })}
        >
          <Select.Option value='none'>
            {t('team.organization.commandCenter.recurrence.none', { defaultValue: 'Does not repeat' })}
          </Select.Option>
          <Select.Option value='daily'>
            {t('team.organization.commandCenter.recurrence.daily', { defaultValue: 'Daily' })}
          </Select.Option>
          <Select.Option value='weekly'>
            {t('team.organization.commandCenter.recurrence.weekly', { defaultValue: 'Weekly' })}
          </Select.Option>
          <Select.Option value='monthly'>
            {t('team.organization.commandCenter.recurrence.monthly', { defaultValue: 'Monthly' })}
          </Select.Option>
          <Select.Option value='fixed_days'>
            {t('team.organization.commandCenter.recurrence.fixedDays', { defaultValue: 'Fixed Days' })}
          </Select.Option>
        </Select>

        {type !== 'none' && (
          <>
            <div className='flex items-center gap-4px text-12px'>
              <span>{t('team.organization.commandCenter.recurrence.every', { defaultValue: 'Every' })}</span>
              <InputNumber
                size={size}
                min={1}
                max={365}
                style={{ width: 68 }}
                value={interval}
                onChange={(v) => update({ interval: typeof v === 'number' && v >= 1 ? v : 1 })}
              />
              <span>
                {type === 'daily' || type === 'fixed_days'
                  ? t('team.organization.commandCenter.recurrence.days', { defaultValue: 'day(s)' })
                  : type === 'weekly'
                    ? t('team.organization.commandCenter.recurrence.weeks', { defaultValue: 'week(s)' })
                    : t('team.organization.commandCenter.recurrence.months', { defaultValue: 'month(s)' })}
              </span>
            </div>

            <DatePicker
              size={size}
              allowClear
              value={value?.endDate || undefined}
              onChange={(d) => update({ endDate: d || null })}
              placeholder={t('team.organization.commandCenter.recurrence.endDate', {
                defaultValue: 'End date (optional)',
              })}
            />
          </>
        )}
      </div>

      {(type === 'weekly' || type === 'fixed_days') && (
        <div className='flex items-center gap-4px flex-wrap'>
          {WEEKDAYS.map((wd) => {
            const active = daysOfWeek.includes(wd.value);
            return (
              <Tag
                key={wd.value}
                size='small'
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
    </div>
  );
};
