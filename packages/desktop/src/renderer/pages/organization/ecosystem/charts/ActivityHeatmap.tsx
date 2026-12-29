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
const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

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

function monthShortFromDateKey(dateKey: string): string {
  const m = Number(dateKey.slice(5, 7));
  return MONTH_NAMES[Math.max(0, Math.min(11, m - 1))] ?? '';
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

    const activeDaysCount = heatmap.cells.filter((c) => c.level > 0).length;

    // 7-day strip layout when viewing 7d timeframe (fills full width cleanly instead of a skinny 1-col strip)
    if (heatmap.cells.length <= 7) {
      return (
        <div
          className='w-full h-full flex-1 min-h-0 flex flex-col justify-between overflow-hidden'
          style={{ gap: 'var(--card-gap, 8px)' }}
          data-testid='activity-heatmap-7d-strip'
        >
          <div
            className='grid grid-cols-7 flex-1 min-h-0 items-center'
            style={{ gap: 'calc(6px * var(--card-scale, 1))' }}
          >
            {heatmap.cells.map((cell) => {
              const fill = cell.level === 0 ? ECOSYSTEM_PALETTE_VARS.bgTrack : activeColor;
              return (
                <Tooltip key={cell.dateKey} content={`${cell.dateKey} · ${cell.value} ${unitLabel}`}>
                  <div
                    role='img'
                    aria-label={`${cell.dateKey}: ${cell.value} ${unitLabel}`}
                    onClick={() => onSelectDate?.(cell.dateKey)}
                    className={`flex flex-col items-center justify-center rounded-lg border min-w-0 h-full ${onSelectDate ? 'cursor-pointer' : ''}`}
                    style={{
                      padding: 'calc(6px * var(--card-scale, 1)) calc(4px * var(--card-scale, 1))',
                      gap: 'calc(3px * var(--card-scale, 1))',
                      borderColor: ECOSYSTEM_PALETTE_VARS.border,
                      backgroundColor: 'var(--color-bg-2)',
                    }}
                  >
                    <span className='text-t-tertiary font-medium' style={{ fontSize: 'var(--card-sub-size, 10px)' }}>
                      {DAY_SHORT[cell.dayOfWeek] ?? ''}
                    </span>
                    <div
                      className='rounded-md w-full max-w-[38px] aspect-square border'
                      style={{
                        backgroundColor: fill,
                        opacity: cellOpacity(cell.level),
                        borderColor: cell.level === 0 ? ECOSYSTEM_PALETTE_VARS.border : 'transparent',
                      }}
                    />
                    <span className='text-t-secondary tabular-nums' style={{ fontSize: 'var(--card-sub-size, 10px)' }}>
                      {cell.dateKey.slice(8)}
                    </span>
                  </div>
                </Tooltip>
              );
            })}
          </div>

          <div
            className='flex items-center justify-between gap-2 text-t-tertiary shrink-0'
            style={{ fontSize: 'var(--card-sub-size, 10px)' }}
          >
            <span className='tabular-nums truncate'>
              {activeDaysCount}/{heatmap.cells.length} active days · {heatmap.startDateKey.slice(5)} →{' '}
              {heatmap.endDateKey.slice(5)}
            </span>
            <span className='inline-flex items-center gap-1 shrink-0'>
              <span>Less</span>
              {([0, 1, 2, 3, 4] as const).map((lvl) => (
                <span
                  key={lvl}
                  className='inline-block w-2.5 h-2.5 rounded-[2px] border'
                  style={{
                    backgroundColor: lvl === 0 ? ECOSYSTEM_PALETTE_VARS.bgTrack : activeColor,
                    opacity: cellOpacity(lvl),
                    borderColor: lvl === 0 ? ECOSYSTEM_PALETTE_VARS.border : 'transparent',
                  }}
                />
              ))}
              <span>More</span>
            </span>
          </div>
        </div>
      );
    }

    // Multi-week calendar matrix (30d / 90d / 38w) with weekday labels, month/date headers, and visible empty borders
    const colCount = Math.max(heatmap.weeks, ...heatmap.cells.map((c) => c.weekIndex + 1));
    const tile = colCount <= 6 ? 18 : colCount <= 16 ? 13 : 10;
    const gap = colCount <= 6 ? 4 : 3;
    const step = tile + gap;
    const leftMargin = 20;
    const topMargin = 15;
    const width = leftMargin + colCount * step + 4;
    const height = topMargin + 7 * step + 4;

    // Build non-overlapping column header labels (dates for 30d, months for 90d/38w)
    const headerLabels: Array<{ weekIndex: number; text: string }> = [];
    let lastMonth = '';
    const minWeekGap = colCount <= 6 ? 1 : colCount <= 16 ? 2 : 3;
    for (let wIdx = 0; wIdx < colCount; wIdx++) {
      const firstCellInCol = heatmap.cells.find((c) => c.weekIndex === wIdx);
      if (!firstCellInCol) continue;
      const lastLabelWeek = headerLabels.length > 0 ? headerLabels[headerLabels.length - 1].weekIndex : -99;
      if (colCount <= 6) {
        if (wIdx - lastLabelWeek >= minWeekGap) {
          headerLabels.push({ weekIndex: wIdx, text: firstCellInCol.dateKey.slice(5) });
        }
      } else {
        const m = monthShortFromDateKey(firstCellInCol.dateKey);
        if (m !== lastMonth && wIdx - lastLabelWeek >= minWeekGap) {
          lastMonth = m;
          headerLabels.push({ weekIndex: wIdx, text: m });
        }
      }
    }

    return (
      <div
        className='w-full h-full flex-1 min-h-0 flex flex-col justify-between overflow-hidden'
        style={{ gap: 'calc(4px * var(--card-scale, 1))' }}
        data-testid='activity-heatmap-grid'
        data-cell-count={heatmap.cells.length}
      >
        <div className='w-full flex-1 min-h-0 flex items-center justify-center overflow-hidden'>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio='xMidYMid meet'
            role='img'
            aria-label={`${heatmap.weeks}-week activity heatmap from ${heatmap.startDateKey} to ${heatmap.endDateKey}`}
            className='block w-full h-full max-w-full max-h-full'
          >
            {/* Top date/month labels */}
            {headerLabels.map((lbl) => (
              <text
                key={`${lbl.weekIndex}-${lbl.text}`}
                x={leftMargin + lbl.weekIndex * step}
                y={10}
                fill={ECOSYSTEM_PALETTE_VARS.textTertiary}
                fontSize={heatmap.weeks <= 6 ? 9 : 8.5}
              >
                {lbl.text}
              </text>
            ))}

            {/* Left weekday axis labels (Mon / Wed / Fri) */}
            {[
              { row: 0, label: 'M' },
              { row: 2, label: 'W' },
              { row: 4, label: 'F' },
            ].map((d) => (
              <text
                key={d.label}
                x={2}
                y={topMargin + d.row * step + tile * 0.78}
                fill={ECOSYSTEM_PALETTE_VARS.textTertiary}
                fontSize={8.5}
              >
                {d.label}
              </text>
            ))}

            {heatmap.cells.map((cell) => {
              const x = leftMargin + cell.weekIndex * step;
              const y = topMargin + cell.dayOfWeek * step;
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
                    stroke={cell.level === 0 ? ECOSYSTEM_PALETTE_VARS.border : 'none'}
                    strokeOpacity={cell.level === 0 ? 0.75 : 0}
                    strokeWidth={0.75}
                    className={onSelectDate ? 'cursor-pointer' : undefined}
                    onClick={() => onSelectDate?.(cell.dateKey)}
                  />
                </Tooltip>
              );
            })}
          </svg>
        </div>

        <div
          className='flex items-center justify-between gap-2 text-t-tertiary shrink-0'
          style={{ fontSize: 'var(--card-sub-size, 10px)' }}
        >
          <span className='tabular-nums truncate'>
            {activeDaysCount}/{heatmap.cells.length} active days · {heatmap.startDateKey.slice(5)} →{' '}
            {heatmap.endDateKey.slice(5)}
          </span>
          <span className='inline-flex items-center gap-1 shrink-0'>
            <span>Less</span>
            {([0, 1, 2, 3, 4] as const).map((lvl) => (
              <span
                key={lvl}
                className='inline-block w-2.5 h-2.5 rounded-[2px] border'
                style={{
                  backgroundColor: lvl === 0 ? ECOSYSTEM_PALETTE_VARS.bgTrack : activeColor,
                  opacity: cellOpacity(lvl),
                  borderColor: lvl === 0 ? ECOSYSTEM_PALETTE_VARS.border : 'transparent',
                }}
              />
            ))}
            <span>More</span>
          </span>
        </div>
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
    <div className='w-full h-full flex-1 min-h-0 flex items-center justify-center overflow-hidden'>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio='xMidYMid meet'
        role='img'
        aria-label={`${grid.year} Year in Pixels matrix`}
        className='block w-full h-full max-w-full max-h-full'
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
                    stroke={cell.level === 0 ? ECOSYSTEM_PALETTE_VARS.border : 'none'}
                    strokeOpacity={cell.level === 0 ? 0.65 : 0}
                    strokeWidth={0.65}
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
