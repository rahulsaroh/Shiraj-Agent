/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { Empty, Radio } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { AutomationRoiWaterfall, ProfitCostMonthPoint } from '@/common/ecosystem';
import { computeAdaptiveChartMetrics, useCardSize } from './cardSizeContext';
import {
  createHatchedCanvasPattern,
  loadECharts,
  readSemanticChartTheme,
  type SemanticChartTheme,
} from './echartsSetup';

export type ProfitCostWaterfallProps = {
  mode: 'waterfall' | 'profit_cost';
  waterfall?: AutomationRoiWaterfall;
  monthlySeries?: ProfitCostMonthPoint[];
  monthsWindow?: 3 | 6 | 12;
  onMonthsWindowChange?: (months: 3 | 6 | 12) => void;
  /** Optional minimum fluid height (never fixes a rigid pixel height). */
  minHeight?: number | string;
};

type EChartLike = {
  setOption: (opt: unknown, opts?: { notMerge?: boolean }) => void;
  resize: (opts?: { animation?: { duration: number } }) => void;
  dispose: () => void;
};

function buildWaterfallOption(
  args: {
    mode: 'waterfall' | 'profit_cost';
    waterfall?: AutomationRoiWaterfall;
    monthlySeries: ProfitCostMonthPoint[];
    solidProfitLabel: string;
    hatchedCostLabel: string;
  },
  theme: SemanticChartTheme,
  width: number,
  height: number,
  animate: boolean
) {
  const { mode, waterfall, monthlySeries, solidProfitLabel, hatchedCostLabel } = args;
  const adaptive = computeAdaptiveChartMetrics(width, height, {
    hasRightAxis: false,
    hasLegend: mode !== 'waterfall',
  });

  if (mode === 'waterfall' && waterfall) {
    const labels = waterfall.steps.map((s) => s.label);
    const baseData = waterfall.steps.map((s) => (s.kind === 'net_total' ? 0 : Math.min(s.startValue, s.endValue)));
    const deltaData = waterfall.steps.map((s) => ({
      value: Number(Math.abs(s.deltaUsd).toFixed(2)),
      itemStyle: {
        color: s.kind === 'revenue' ? theme.success : s.kind === 'net_total' ? theme.primary : theme.danger,
        borderRadius: [4, 4, 0, 0],
      },
    }));

    return {
      animation: animate,
      animationDuration: animate ? 220 : 0,
      animationDurationUpdate: 0,
      tooltip: {
        trigger: 'axis',
        backgroundColor: theme.bgSurface,
        borderColor: theme.border,
        textStyle: { color: theme.textPrimary, fontSize: adaptive.axisFontSize + 1 },
      },
      grid: adaptive.grid,
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: {
          color: theme.textSecondary,
          fontSize: adaptive.axisFontSize,
          interval: 0,
          hideOverlap: true,
          width: Math.max(48, Math.round(width / Math.max(4, labels.length))),
          overflow: 'truncate',
          ellipsis: '…',
        },
        axisLine: { lineStyle: { color: theme.border } },
      },
      yAxis: {
        type: 'value',
        splitNumber: adaptive.splitNumber,
        axisLabel: { color: theme.textSecondary, fontSize: adaptive.axisFontSize, formatter: '${value}' },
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
          barMaxWidth: adaptive.barMaxWidth,
          data: deltaData,
        },
      ],
    };
  }

  const hatchedPattern = createHatchedCanvasPattern(theme.danger, theme.bgTrack);
  const hatchedStyle = hatchedPattern
    ? { color: { image: hatchedPattern, repeat: 'repeat' } }
    : { color: theme.danger, opacity: 0.55 };

  return {
    animation: animate,
    animationDuration: animate ? 220 : 0,
    animationDurationUpdate: 0,
    tooltip: {
      trigger: 'axis',
      backgroundColor: theme.bgSurface,
      borderColor: theme.border,
      textStyle: { color: theme.textPrimary, fontSize: adaptive.axisFontSize + 1 },
    },
    legend: {
      show: adaptive.showLegend,
      top: 0,
      textStyle: { color: theme.textSecondary, fontSize: adaptive.legendFontSize },
    },
    grid: adaptive.grid,
    xAxis: {
      type: 'category',
      data: monthlySeries.map((m) => m.label),
      axisLabel: {
        color: theme.textSecondary,
        fontSize: adaptive.axisFontSize,
        hideOverlap: true,
        overflow: 'truncate',
      },
      axisLine: { lineStyle: { color: theme.border } },
    },
    yAxis: {
      type: 'value',
      splitNumber: adaptive.splitNumber,
      axisLabel: { color: theme.textSecondary, fontSize: adaptive.axisFontSize, formatter: '${value}' },
      splitLine: { lineStyle: { color: theme.border, opacity: 0.3 } },
    },
    series: [
      {
        name: solidProfitLabel,
        type: 'bar',
        stack: 'roi',
        barMaxWidth: adaptive.barMaxWidth,
        itemStyle: { color: theme.success, borderRadius: [4, 4, 0, 0] },
        data: monthlySeries.map((m) => Math.max(0, m.solidProfitUsd)),
      },
      {
        name: hatchedCostLabel,
        type: 'bar',
        stack: 'roi',
        barMaxWidth: adaptive.barMaxWidth,
        itemStyle: hatchedStyle,
        data: monthlySeries.map((m) => Number((m.hatchedAiCostUsd + m.hatchedOtherCostUsd).toFixed(2))),
      },
    ],
  };
}

export const ProfitCostWaterfall: React.FC<ProfitCostWaterfallProps> = ({
  mode,
  waterfall,
  monthlySeries = [],
  monthsWindow = 6,
  onMonthsWindowChange,
  minHeight,
}) => {
  const { t } = useTranslation();
  const cardSize = useCardSize();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<EChartLike | null>(null);
  const lastSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const hasRenderedOnceRef = useRef<boolean>(false);

  const hasData = mode === 'waterfall' ? Boolean(waterfall && waterfall.steps.length > 0) : monthlySeries.length > 0;
  const solidProfitLabel = t('ecosystem.charts.solidProfit', { defaultValue: 'Solid Profit' });
  const hatchedCostLabel = t('ecosystem.charts.hatchedCost', { defaultValue: 'AI & Operating Cost' });

  const dataFingerprint = useMemo(
    () => JSON.stringify({ mode, waterfall, monthlySeries, solidProfitLabel, hatchedCostLabel }),
    [mode, waterfall, monthlySeries, solidProfitLabel, hatchedCostLabel]
  );

  const latestArgsRef = useRef({ mode, waterfall, monthlySeries, solidProfitLabel, hatchedCostLabel });
  latestArgsRef.current = { mode, waterfall, monthlySeries, solidProfitLabel, hatchedCostLabel };

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !hasData) return;

    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    let rafId = 0;

    void loadECharts()
      .then((echarts) => {
        if (disposed || !containerRef.current) return;
        let instance: EChartLike;
        try {
          instance = echarts.init(containerRef.current, undefined, { renderer: 'canvas' }) as unknown as EChartLike;
        } catch {
          return;
        }
        chartRef.current = instance;

        const rect = containerRef.current.getBoundingClientRect();
        const w = Math.round(rect.width);
        const h = Math.round(rect.height);
        lastSizeRef.current = { w, h };

        const theme = readSemanticChartTheme(containerRef.current);
        instance.setOption(buildWaterfallOption(latestArgsRef.current, theme, w, h, true), { notMerge: true });
        hasRenderedOnceRef.current = true;

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver((entries) => {
            if (disposed) return;
            const entry = entries[0];
            const nextW = Math.round(entry?.contentRect.width ?? containerRef.current?.clientWidth ?? 0);
            const nextH = Math.round(entry?.contentRect.height ?? containerRef.current?.clientHeight ?? 0);
            if (nextW <= 0 || nextH <= 0) return;

            const prev = lastSizeRef.current;
            if (Math.abs(nextW - prev.w) < 4 && Math.abs(nextH - prev.h) < 4) return;

            if (rafId) cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(() => {
              if (disposed || !chartRef.current || !containerRef.current) return;
              const prevNow = lastSizeRef.current;
              const chromeChanged = Math.abs(nextW - prevNow.w) >= 14 || Math.abs(nextH - prevNow.h) >= 14;
              lastSizeRef.current = { w: nextW, h: nextH };
              try {
                if (chromeChanged) {
                  const liveTheme = readSemanticChartTheme(containerRef.current);
                  chartRef.current.setOption(
                    buildWaterfallOption(latestArgsRef.current, liveTheme, nextW, nextH, false)
                  );
                }
                chartRef.current.resize({ animation: { duration: 0 } });
              } catch {
                // Ignore resize errors when headless canvas context is unavailable.
              }
            });
          });
          resizeObserver.observe(containerRef.current);
        }
      })
      .catch((): void => undefined);

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      hasRenderedOnceRef.current = false;
      const inst = chartRef.current;
      chartRef.current = null;
      try {
        inst?.dispose();
      } catch {
        // Ignore disposal errors when headless canvas 2D context is unavailable (e.g. jsdom).
      }
    };
  }, [hasData]);

  useEffect(() => {
    const inst = chartRef.current;
    const el = containerRef.current;
    if (!inst || !el || !hasData || !hasRenderedOnceRef.current) return;
    try {
      const rect = el.getBoundingClientRect();
      const w = Math.round(rect.width || lastSizeRef.current.w);
      const h = Math.round(rect.height || lastSizeRef.current.h);
      const theme = readSemanticChartTheme(el);
      inst.setOption(buildWaterfallOption(latestArgsRef.current, theme, w, h, false), { notMerge: true });
    } catch {
      // Ignore update errors in headless environments.
    }
  }, [dataFingerprint, hasData]);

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
    <div className='flex flex-col gap-2 w-full flex-1 min-h-0'>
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
        style={
          cardSize.isHeightConstrained
            ? { height: '100%', minHeight: 80 }
            : { minHeight: minHeight ?? 'clamp(160px, 24cqi, 280px)' }
        }
        className='relative w-full flex-1 min-h-0 overflow-hidden'
      />
    </div>
  );
};
