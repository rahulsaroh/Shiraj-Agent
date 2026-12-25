/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Empty, Tooltip } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { RollingWeeksHeatmap, YearInPixelsGrid } from '@/common/ecosystem';
import { ECOSYSTEM_PALETTE_VARS } from './echartsSetup';

export type ActivityHeatmapProps =
  | {
      mode: 'weeks';
      heatmap: RollingWeeksHeatmap;
      unitLabel?: string;
      accent?: 'primary' | 'success';
      onSelectDate?: (dateKey: string) => void;
    }
  | {
      mode: 'year_in_pixels';
      grid: YearInPixelsGrid;
      unitLabel?: string;
      accent?: 'primary' | 'success';
      onSelectDate?: (dateKey: string) => void;
    };

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function cellOpacity(level: 0 | 1 | 2 | 3 | 4): number {
  switch (level) {
    case 0:
      return 1;
    case 1:
      return 0.28;
    case 2:
      return 0.52;
    case 3:
      return 0.76;
    case 4:
      return 1;
  }
}

export const ActivityHeatmap: React.FC<ActivityHeatmapProps> = (props) => {
  const { t } = useTranslation();
  const unitLabel = props.unitLabel ?? t('ecosystem.charts.activities', { defaultValue: 'activities' });
  const activeColor = props.accent === 'success' ? ECOSYSTEM_PALETTE_VARS.success : ECOSYSTEM_PALETTE_VARS.primary;

  if (props.mode === 'weeks') {
    const { heatmap, onSelectDate } = props;
    if (heatmap.cells.length === 0) {
      return (
        <Empty
          description={t('ecosystem.charts.noHeatmapData', {
            defaultValue: 'No activity logged in this window yet.',
          })}
        />
      );
    }

    const tile = 10;
    const gap = 3;
    const step = tile + gap;
    const width = heatmap.weeks * step + 8;
    const height = 7 * step + 8;

    return (
      <div className='w-full overflow-x-auto'>
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role='img'
          aria-label={`${heatmap.weeks}-week activity heatmap from ${heatmap.startDateKey} to ${heatmap.endDateKey}`}
          className='block'
        >
          {heatmap.cells.map((cell) => {
            const x = 4 + cell.weekIndex * step;
            const y = 4 + cell.dayOfWeek * step;
            const fill = cell.level === 0 ? ECOSYSTEM_PALETTE_VARS.bgTrack : activeColor;
            return (
              <Tooltip key={cell.dateKey} content={`${cell.dateKey} · ${cell.value} ${unitLabel}`}>
                <rect
                  x={x}
                  y={y}
                  width={tile}
                  height={tile}
                  rx={2.5}
                  fill={fill}
                  fillOpacity={cellOpacity(cell.level)}
                  className={onSelectDate ? 'cursor-pointer' : undefined}
                  onClick={() => onSelectDate?.(cell.dateKey)}
                />
              </Tooltip>
            );
          })}
        </svg>
      </div>
    );
  }

  const { grid, onSelectDate } = props;
  const tile = 11;
  const gap = 3;
  const step = tile + gap;
  const leftMargin = 32;
  const topMargin = 16;
  const width = leftMargin + 31 * step + 6;
  const height = topMargin + 12 * step + 6;

  return (
    <div className='w-full overflow-x-auto'>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role='img'
        aria-label={`${grid.year} Year in Pixels matrix`}
        className='block'
      >
        {[1, 5, 10, 15, 20, 25, 30].map((day) => (
          <text
            key={day}
            x={leftMargin + (day - 1) * step + tile / 2}
            y={10}
            textAnchor='middle'
            fill={ECOSYSTEM_PALETTE_VARS.textTertiary}
            fontSize={9}
          >
            {day}
          </text>
        ))}

        {grid.rows.map((monthRow, monthIdx) => (
          <g key={MONTH_NAMES[monthIdx]}>
            <text
              x={2}
              y={topMargin + monthIdx * step + tile - 2}
              fill={ECOSYSTEM_PALETTE_VARS.textSecondary}
              fontSize={10}
            >
              {MONTH_NAMES[monthIdx]}
            </text>
            {monthRow.map((cell, dayIdx) => {
              if (!cell.valid || !cell.dateKey) return null;
              const x = leftMargin + dayIdx * step;
              const y = topMargin + monthIdx * step;
              const fill = cell.level === 0 ? ECOSYSTEM_PALETTE_VARS.bgTrack : activeColor;
              return (
                <Tooltip key={cell.dateKey} content={`${cell.dateKey} · ${cell.value} ${unitLabel}`}>
                  <rect
                    x={x}
                    y={y}
                    width={tile}
                    height={tile}
                    rx={2.5}
                    fill={fill}
                    fillOpacity={cellOpacity(cell.level)}
                    className={onSelectDate ? 'cursor-pointer' : undefined}
                    onClick={() => onSelectDate?.(cell.dateKey!)}
                  />
                </Tooltip>
              );
            })}
          </g>
        ))}
      </svg>
    </div>
  );
};
