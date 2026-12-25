/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef } from 'react';
import { Empty, Radio } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { AutomationRoiWaterfall, ProfitCostMonthPoint } from '@/common/ecosystem';
import { createHatchedCanvasPattern, loadECharts, readSemanticChartTheme } from './echartsSetup';

export type ProfitCostWaterfallProps = {
  mode: 'waterfall' | 'profit_cost';
  waterfall?: AutomationRoiWaterfall;
  monthlySeries?: ProfitCostMonthPoint[];
  monthsWindow?: 3 | 6 | 12;
  onMonthsWindowChange?: (months: 3 | 6 | 12) => void;
  height?: number;
};

export const ProfitCostWaterfall: React.FC<ProfitCostWaterfallProps> = ({
  mode,
  waterfall,
  monthlySeries = [],
  monthsWindow = 6,
  onMonthsWindowChange,
  height = 240,
}) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const hasData = mode === 'waterfall' ? Boolean(waterfall && waterfall.steps.length > 0) : monthlySeries.length > 0;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !hasData) return;

    let disposed = false;
    let chartInstance: { setOption: (opt: unknown) => void; resize: () => void; dispose: () => void } | null = null;
    let resizeObserver: ResizeObserver | null = null;

    void loadECharts()
      .then((echarts) => {
        if (disposed || !containerRef.current) return;
        const theme = readSemanticChartTheme(containerRef.current);
        try {
          chartInstance = echarts.init(containerRef.current, undefined, { renderer: 'canvas' });
        } catch {
          return;
        }

        if (mode === 'waterfall' && waterfall) {
          const labels = waterfall.steps.map((s) => s.label);
          const baseData = waterfall.steps.map((s) =>
            s.kind === 'net_total' ? 0 : Math.min(s.startValue, s.endValue)
          );
          const deltaData = waterfall.steps.map((s) => ({
            value: Number(Math.abs(s.deltaUsd).toFixed(2)),
            itemStyle: {
              color: s.kind === 'revenue' ? theme.success : s.kind === 'net_total' ? theme.primary : theme.danger,
              borderRadius: [4, 4, 0, 0],
            },
          }));

          chartInstance.setOption({
            animationDuration: 350,
            tooltip: {
              trigger: 'axis',
              backgroundColor: theme.bgSurface,
              borderColor: theme.border,
              textStyle: { color: theme.textPrimary },
            },
            grid: { left: 52, right: 16, top: 20, bottom: 42 },
            xAxis: {
              type: 'category',
              data: labels,
              axisLabel: {
                color: theme.textSecondary,
                fontSize: 11,
                interval: 0,
                width: 78,
                overflow: 'truncate',
                ellipsis: '…',
              },
              axisLine: { lineStyle: { color: theme.border } },
            },
            yAxis: {
              type: 'value',
              axisLabel: { color: theme.textSecondary, fontSize: 11, formatter: '${value}' },
              splitLine: { lineStyle: { color: theme.border, opacity: 0.3 } },
            },
            series: [
              {
                name: 'Base',
                type: 'bar',
                stack: 'waterfall',
                silent: true,
                itemStyle: { color: 'transparent' },
                data: baseData,
              },
              {
                name: 'Impact (USD)',
                type: 'bar',
                stack: 'waterfall',
                barMaxWidth: 36,
                data: deltaData,
              },
            ],
          });
        } else {
          const hatchedPattern = createHatchedCanvasPattern(theme.danger, theme.bgTrack);
          const hatchedStyle = hatchedPattern
            ? { color: { image: hatchedPattern, repeat: 'repeat' } }
            : { color: theme.danger, opacity: 0.55 };

          chartInstance.setOption({
            animationDuration: 350,
            tooltip: {
              trigger: 'axis',
              backgroundColor: theme.bgSurface,
              borderColor: theme.border,
              textStyle: { color: theme.textPrimary },
            },
            legend: {
              top: 0,
              textStyle: { color: theme.textSecondary, fontSize: 11 },
            },
            grid: { left: 52, right: 16, top: 34, bottom: 32 },
            xAxis: {
              type: 'category',
              data: monthlySeries.map((m) => m.label),
              axisLabel: {
                color: theme.textSecondary,
                fontSize: 11,
                interval: 0,
                overflow: 'truncate',
              },
              axisLine: { lineStyle: { color: theme.border } },
            },
            yAxis: {
              type: 'value',
              axisLabel: { color: theme.textSecondary, fontSize: 11, formatter: '${value}' },
              splitLine: { lineStyle: { color: theme.border, opacity: 0.3 } },
            },
            series: [
              {
                name: t('ecosystem.charts.solidProfit', { defaultValue: 'Solid Profit' }),
                type: 'bar',
                stack: 'roi',
                barMaxWidth: 32,
                itemStyle: { color: theme.success, borderRadius: [4, 4, 0, 0] },
                data: monthlySeries.map((m) => Math.max(0, m.solidProfitUsd)),
              },
              {
                name: t('ecosystem.charts.hatchedCost', { defaultValue: 'AI & Operating Cost' }),
                type: 'bar',
                stack: 'roi',
                barMaxWidth: 32,
                itemStyle: hatchedStyle,
                data: monthlySeries.map((m) => Number((m.hatchedAiCostUsd + m.hatchedOtherCostUsd).toFixed(2))),
              },
            ],
          });
        }

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => {
            try {
              chartInstance?.resize();
            } catch {
              // Ignore resize errors when headless canvas context is unavailable.
            }
          });
          resizeObserver.observe(containerRef.current);
        }
      })
      .catch((): void => undefined);

    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      try {
        chartInstance?.dispose();
      } catch {
        // Ignore disposal errors when headless canvas 2D context is unavailable (e.g. jsdom).
      }
    };
  }, [mode, waterfall, monthlySeries, hasData, t]);

  if (!hasData) {
    return (
      <Empty
        description={t('ecosystem.charts.noRoiData', {
          defaultValue: 'No revenue or AI cost entries logged in this window yet.',
        })}
      />
    );
  }

  return (
    <div className='flex flex-col gap-2 w-full'>
      {mode === 'profit_cost' && onMonthsWindowChange && (
        <div className='flex justify-end'>
          <Radio.Group
            type='button'
            size='mini'
            value={monthsWindow}
            onChange={(val) => onMonthsWindowChange(val as 3 | 6 | 12)}
          >
            <Radio value={3}>3m</Radio>
            <Radio value={6}>6m</Radio>
            <Radio value={12}>12m</Radio>
          </Radio.Group>
        </div>
      )}
      <div
        ref={containerRef}
        role='img'
        aria-label={
          mode === 'waterfall'
            ? t('ecosystem.charts.roiWaterfallAria', { defaultValue: '30-day Automation Impact ROI Waterfall' })
            : t('ecosystem.charts.profitCostAria', { defaultValue: 'Solid Profit vs Hatched Cost chart' })
        }
        style={{ height }}
        className='w-full'
      />
    </div>
  );
};
