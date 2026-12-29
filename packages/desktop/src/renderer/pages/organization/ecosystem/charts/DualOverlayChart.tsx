/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { Empty } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { computeAdaptiveChartMetrics, useCardSize } from './cardSizeContext';
import { loadECharts, readSemanticChartTheme, type SemanticChartTheme } from './echartsSetup';

export type ChartThemeColorKey = 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'accent';

export type DualOverlayAnnotation = {
  label: string;
  xAxis: string;
  value: number;
};

export type OverlayLineSeries = {
  name: string;
  data: Array<number | null>;
  colorKey?: ChartThemeColorKey;
  yAxisIndex?: 0 | 1;
  dashed?: boolean;
  area?: boolean;
};

export type DualOverlayChartProps = {
  labels: string[];
  barSeries?: {
    name: string;
    data: Array<number | null>;
    colorKey?: ChartThemeColorKey;
  };
  lineSeries?: OverlayLineSeries;
  extraLines?: OverlayLineSeries[];
  goalTarget?: {
    label: string;
    value: number;
    yAxisIndex?: 0 | 1;
  };
  annotations?: DualOverlayAnnotation[];
  /** Scale left/right y-axis to data bounds instead of forcing 0 (helpful for weight, BMI, HR). */
  leftAxisScale?: boolean;
  rightAxisScale?: boolean;
  leftAxisUnit?: string;
  rightAxisUnit?: string;
  /** Fluid CSS aspect-ratio (kept for API compatibility). */
  aspectRatio?: string;
  ariaLabel?: string;
};

type EChartLike = {
  setOption: (opt: unknown, opts?: { notMerge?: boolean }) => void;
  resize: (opts?: { animation?: { duration: number } }) => void;
  dispose: () => void;
};

function resolveColor(theme: SemanticChartTheme, key: ChartThemeColorKey | undefined, fallback: string): string {
  if (!key) return fallback;
  return theme[key] ?? fallback;
}

function buildDualOverlayOption(
  props: {
    labels: string[];
    barSeries?: DualOverlayChartProps['barSeries'];
    lineSeries?: OverlayLineSeries;
    extraLines: OverlayLineSeries[];
    goalTarget?: DualOverlayChartProps['goalTarget'];
    annotations: DualOverlayAnnotation[];
    leftAxisScale: boolean;
    rightAxisScale: boolean;
    leftAxisUnit?: string;
    rightAxisUnit?: string;
  },
  theme: SemanticChartTheme,
  width: number,
  height: number,
  animate: boolean
) {
  const {
    labels,
    barSeries,
    lineSeries,
    extraLines,
    goalTarget,
    annotations,
    leftAxisScale,
    rightAxisScale,
    leftAxisUnit,
    rightAxisUnit,
  } = props;

  const hasRightAxis = Boolean(
    (lineSeries && (lineSeries.yAxisIndex ?? (barSeries ? 1 : 0)) === 1) || extraLines.some((l) => l.yAxisIndex === 1)
  );

  const adaptive = computeAdaptiveChartMetrics(width, height, {
    hasRightAxis,
    hasLegend: true,
  });

  const series: Array<Record<string, unknown>> = [];

  const markLineConfig = goalTarget
    ? {
        symbol: 'none',
        lineStyle: { type: 'dashed', color: theme.warning, width: Math.max(1.2, adaptive.lineWidth * 0.7) },
        label: {
          position: 'insideEndTop',
          formatter: goalTarget.label,
          color: theme.textPrimary,
          backgroundColor: theme.bgSurface,
          borderColor: theme.warning,
          borderWidth: 1,
          borderRadius: 4,
          padding: [1, 5],
          distance: 3,
          fontSize: adaptive.labelFontSize,
        },
        data: [{ yAxis: goalTarget.value }],
      }
    : undefined;

  if (barSeries) {
    const barColor = resolveColor(theme, barSeries.colorKey, theme.primary);
    series.push({
      name: barSeries.name,
      type: 'bar',
      yAxisIndex: 0,
      data: barSeries.data,
      barMaxWidth: adaptive.barMaxWidth,
      itemStyle: {
        color: barColor,
        borderRadius: [4, 4, 0, 0],
      },
      markLine: goalTarget && (goalTarget.yAxisIndex ?? 0) === 0 ? markLineConfig : undefined,
      markPoint:
        annotations.length > 0
          ? {
              symbolSize: Math.round(adaptive.axisFontSize * 3),
              itemStyle: { color: theme.accent },
              data: annotations.map((a) => ({
                name: a.label,
                value: a.label,
                coord: [a.xAxis, a.value],
              })),
            }
          : undefined,
    });
  }

  const allLines: OverlayLineSeries[] = [];
  if (lineSeries) {
    allLines.push({
      ...lineSeries,
      yAxisIndex: lineSeries.yAxisIndex ?? (barSeries ? 1 : 0),
    });
  }
  for (const extra of extraLines) {
    allLines.push(extra);
  }

  const defaultLineColors: ChartThemeColorKey[] = ['success', 'info', 'warning', 'accent', 'danger', 'primary'];
  allLines.forEach((line, idx) => {
    const color = resolveColor(
      theme,
      line.colorKey ?? defaultLineColors[idx % defaultLineColors.length],
      theme.success
    );
    const axisIdx = line.yAxisIndex ?? 0;
    const attachGoal = !barSeries && idx === 0 && goalTarget && (goalTarget.yAxisIndex ?? 0) === axisIdx;
    series.push({
      name: line.name,
      type: 'line',
      yAxisIndex: axisIdx,
      smooth: true,
      connectNulls: true,
      symbolSize: adaptive.symbolSize,
      data: line.data,
      lineStyle: {
        color,
        width: adaptive.lineWidth,
        type: line.dashed ? 'dashed' : 'solid',
      },
      itemStyle: { color },
      areaStyle: line.area ? { color, opacity: 0.12 } : undefined,
      markLine: attachGoal ? markLineConfig : undefined,
    });
  });

  const leftAxis = {
    type: 'value',
    scale: leftAxisScale,
    splitNumber: adaptive.splitNumber,
    axisLabel: {
      color: theme.textSecondary,
      fontSize: adaptive.axisFontSize,
      formatter: leftAxisUnit ? `{value}${leftAxisUnit}` : undefined,
    },
    splitLine: { lineStyle: { color: theme.border, opacity: 0.3 } },
  };

  const rightAxis = {
    type: 'value',
    scale: rightAxisScale,
    splitNumber: adaptive.splitNumber,
    axisLabel: {
      color: theme.textSecondary,
      fontSize: adaptive.axisFontSize,
      formatter: rightAxisUnit ? `{value}${rightAxisUnit}` : undefined,
    },
    splitLine: { show: false },
  };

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
      type: 'scroll',
      itemWidth: Math.round(adaptive.legendFontSize * 1.45),
      itemHeight: Math.round(adaptive.legendFontSize * 0.85),
      itemGap: Math.max(6, Math.round(adaptive.legendFontSize * 0.9)),
      textStyle: { color: theme.textSecondary, fontSize: adaptive.legendFontSize },
    },
    grid: adaptive.grid,
    xAxis: {
      type: 'category',
      data: labels,
      axisLine: { lineStyle: { color: theme.border } },
      axisLabel: {
        color: theme.textSecondary,
        fontSize: adaptive.axisFontSize,
        hideOverlap: true,
      },
    },
    yAxis: hasRightAxis ? [leftAxis, rightAxis] : leftAxis,
    series,
  };
}

export const DualOverlayChart: React.FC<DualOverlayChartProps> = ({
  labels,
  barSeries,
  lineSeries,
  extraLines = [],
  goalTarget,
  annotations = [],
  leftAxisScale = false,
  rightAxisScale = false,
  leftAxisUnit,
  rightAxisUnit,
  ariaLabel,
}) => {
  const { t } = useTranslation();
  const cardSize = useCardSize();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<EChartLike | null>(null);
  const lastSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const hasRenderedOnceRef = useRef<boolean>(false);

  const hasData = labels.length > 0;

  // Value-based fingerprint so parent re-renders with fresh inline object/array literals
  // NEVER tear down or re-animate an unchanged chart.
  const dataFingerprint = useMemo(
    () =>
      JSON.stringify({
        labels,
        barSeries,
        lineSeries,
        extraLines,
        goalTarget,
        annotations,
        leftAxisScale,
        rightAxisScale,
        leftAxisUnit,
        rightAxisUnit,
      }),
    [
      labels,
      barSeries,
      lineSeries,
      extraLines,
      goalTarget,
      annotations,
      leftAxisScale,
      rightAxisScale,
      leftAxisUnit,
      rightAxisUnit,
    ]
  );

  const latestPropsRef = useRef({
    labels,
    barSeries,
    lineSeries,
    extraLines,
    goalTarget,
    annotations,
    leftAxisScale,
    rightAxisScale,
    leftAxisUnit,
    rightAxisUnit,
  });
  latestPropsRef.current = {
    labels,
    barSeries,
    lineSeries,
    extraLines,
    goalTarget,
    annotations,
    leftAxisScale,
    rightAxisScale,
    leftAxisUnit,
    rightAxisUnit,
  };

  // 1. Mount / unmount ECharts instance ONCE while data exists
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
        instance.setOption(buildDualOverlayOption(latestPropsRef.current, theme, w, h, true), { notMerge: true });
        hasRenderedOnceRef.current = true;

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver((entries) => {
            if (disposed) return;
            const entry = entries[0];
            const nextW = Math.round(entry?.contentRect.width ?? containerRef.current?.clientWidth ?? 0);
            const nextH = Math.round(entry?.contentRect.height ?? containerRef.current?.clientHeight ?? 0);
            if (nextW <= 0 || nextH <= 0) return;

            const prev = lastSizeRef.current;
            const dw = Math.abs(nextW - prev.w);
            const dh = Math.abs(nextH - prev.h);
            if (dw < 4 && dh < 4) return;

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
                    buildDualOverlayOption(latestPropsRef.current, liveTheme, nextW, nextH, false)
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

  // 2. Update options in-place ONLY when actual series data/config values change (no dispose, no jitter)
  useEffect(() => {
    const inst = chartRef.current;
    const el = containerRef.current;
    if (!inst || !el || !hasData || !hasRenderedOnceRef.current) return;
    try {
      const rect = el.getBoundingClientRect();
      const w = Math.round(rect.width || lastSizeRef.current.w);
      const h = Math.round(rect.height || lastSizeRef.current.h);
      const theme = readSemanticChartTheme(el);
      inst.setOption(buildDualOverlayOption(latestPropsRef.current, theme, w, h, false), { notMerge: true });
    } catch {
      // Ignore update errors in headless environments.
    }
  }, [dataFingerprint, hasData]);

  if (!hasData) {
    return (
      <Empty
        description={t('ecosystem.charts.noSeriesData', {
          defaultValue: 'Connect a data source or log entries to see trend correlations.',
        })}
      />
    );
  }

  const chartStyle: React.CSSProperties = cardSize.isHeightConstrained
    ? { height: '100%', minHeight: 72 }
    : { height: '100%', minHeight: 'clamp(160px, 24cqi, 280px)' };

  return (
    <div
      ref={containerRef}
      role='img'
      aria-label={ariaLabel ?? `${barSeries?.name ?? lineSeries?.name ?? 'Health'} trend chart`}
      style={chartStyle}
      className='relative w-full flex-1 min-h-0 overflow-hidden'
    />
  );
};
