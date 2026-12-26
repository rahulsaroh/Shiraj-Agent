/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from 'react';
import { Alert, Button, DatePicker, Radio } from '@arco-design/web-react';
import { Refresh } from '@icon-park/react';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import type { CostDateRange, CostPeriodPreset } from '@/common/costs';

export const DEFAULT_CUSTOM_RANGE_MS = 24 * 60 * 60 * 1000;

/** Creates a sensible default custom range (last 24 hours). */
export function createDefaultCustomRange(nowMs = Date.now()): CostDateRange {
  return {
    startMs: nowMs - DEFAULT_CUSTOM_RANGE_MS,
    endMs: nowMs,
  };
}

export type CostPeriodSelectorProps = {
  preset: CostPeriodPreset;
  onPresetChange: (preset: CostPeriodPreset) => void;
  customRange: CostDateRange;
  onCustomRangeChange: (range: CostDateRange) => void;
  /** Validation error from `useCostSummary` / `validateCostRange` (e.g. start > end). */
  rangeError?: string | null;
  loading?: boolean;
  onRefresh?: () => void;
  size?: 'mini' | 'small' | 'default';
  /** Show error banner inline under the picker (set false if parent renders it in a dedicated slot). */
  showInlineError?: boolean;
  testIdPrefix?: string;
};

const PRESET_ORDER: readonly CostPeriodPreset[] = ['fiveHour', 'daily', 'weekly', 'monthly', 'all', 'custom'];

/**
 * Shared period preset selector (`5h`, `Daily`, `Weekly`, `Monthly`, `All time`, `Custom`)
 * with an Arco `DatePicker.RangePicker` (`showTime`) for custom date & time selection.
 */
export const CostPeriodSelector: React.FC<CostPeriodSelectorProps> = ({
  preset,
  onPresetChange,
  customRange,
  onCustomRangeChange,
  rangeError,
  loading = false,
  onRefresh,
  size = 'small',
  showInlineError = true,
  testIdPrefix = 'cost',
}) => {
  const { t } = useTranslation();

  const presetLabels: Record<CostPeriodPreset, string> = useMemo(
    () => ({
      fiveHour: t('costs.quota.fiveHour', { defaultValue: '5h Window' }),
      daily: t('costs.quota.daily', { defaultValue: 'Daily' }),
      weekly: t('costs.quota.weekly', { defaultValue: 'Weekly (7d)' }),
      monthly: t('costs.quota.monthly', { defaultValue: 'Monthly' }),
      all: t('costs.dashboard.all', { defaultValue: 'All time' }),
      custom: t('costs.dashboard.custom', { defaultValue: 'Custom' }),
    }),
    [t]
  );

  const pickerValue = useMemo(() => {
    if (customRange.startMs === null || customRange.endMs === null) {
      return undefined;
    }
    return [dayjs(customRange.startMs), dayjs(customRange.endMs)];
  }, [customRange.startMs, customRange.endMs]);

  const handlePresetChange = (nextValue: string) => {
    const nextPreset = nextValue as CostPeriodPreset;
    if (nextPreset === 'custom' && (customRange.startMs === null || customRange.endMs === null)) {
      onCustomRangeChange(createDefaultCustomRange());
    }
    onPresetChange(nextPreset);
  };

  return (
    <div className='flex flex-col gap-6px min-w-0'>
      <div className='flex items-center gap-8px flex-wrap'>
        <Radio.Group
          type='button'
          size={size}
          value={preset}
          data-testid={`${testIdPrefix}-period-selector`}
          onChange={(val) => handlePresetChange(String(val))}
        >
          {PRESET_ORDER.map((key) => (
            <Radio key={key} value={key}>
              {presetLabels[key]}
            </Radio>
          ))}
        </Radio.Group>

        {preset === 'custom' && (
          <div data-testid={`${testIdPrefix}-custom-range-picker`}>
            <DatePicker.RangePicker
              size={size}
              showTime={{ format: 'HH:mm' }}
              format='YYYY-MM-DD HH:mm'
              value={pickerValue}
              error={Boolean(rangeError)}
              placeholder={[
                t('costs.dashboard.customStartPlaceholder', { defaultValue: 'Start date & time' }),
                t('costs.dashboard.customEndPlaceholder', { defaultValue: 'End date & time' }),
              ]}
              onChange={(_dateStrings, dates) => {
                if (dates && dates[0] && dates[1]) {
                  onCustomRangeChange({
                    startMs: dates[0].startOf('minute').valueOf(),
                    endMs: dates[1].endOf('minute').valueOf(),
                  });
                } else {
                  onCustomRangeChange({ startMs: null, endMs: null });
                }
              }}
            />
          </div>
        )}

        {onRefresh && (
          <Button
            size={size}
            type='secondary'
            icon={<Refresh size={14} />}
            loading={loading}
            aria-label={t('costs.dashboard.refresh', { defaultValue: 'Refresh' })}
            onClick={onRefresh}
          />
        )}
      </div>

      {showInlineError && rangeError && (
        <Alert
          type='error'
          showIcon
          data-testid={`${testIdPrefix}-range-error`}
          content={t('costs.dashboard.invalidRange', {
            defaultValue: 'Start date & time must be earlier than or equal to end date & time.',
          })}
        />
      )}
    </div>
  );
};
