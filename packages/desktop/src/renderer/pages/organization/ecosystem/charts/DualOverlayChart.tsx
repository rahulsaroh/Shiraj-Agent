/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef } from 'react';
import { Empty } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { loadECharts, readSemanticChartTheme } from './echartsSetup';

export type DualOverlayAnnotation = {
  label: string;
  xAxis: string;
  value: number;
};

export type DualOverlayChartProps = {
  labels: string[];
  barSeries: {
    name: string;
    data: number[];
  };
  lineSeries?: {
    name: string;
    data: number[];
  };
  goalTarget?: {
    label: string;
    value: number;
  };
  annotations?: DualOverlayAnnotation[];
  height?: number;
  ariaLabel?: string;
};

export const DualOverlayChart: React.FC<DualOverlayChartProps> = ({
  labels,
  barSeries,
  lineSeries,
  goalTarget,
  annotations = [],
  height = 240,
  ariaLabel,
}) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || labels.length === 0) return;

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

        const series: Array<Record<string, unknown>> = [
          {
            name: barSeries.name,
            type: 'bar',
            data: barSeries.data,
            barMaxWidth: 28,
            itemStyle: {
              color: theme.primary,
              borderRadius: [4, 4, 0, 0],
            },
            markLine: goalTarget
              ? {
                  symbol: 'none',
                  lineStyle: { type: 'dashed', color: theme.warning, width: 1.5 },
                  label: {
                    position: 'insideEndTop',
                    formatter: goalTarget.label,
                    color: theme.textPrimary,
                    backgroundColor: theme.bgSurface,
                    borderColor: theme.warning,
                    borderWidth: 1,
                    borderRadius: 4,
                    padding: [2, 6],
                    distance: 4,
                    fontSize: 10,
                  },
                  data: [{ yAxis: goalTarget.value }],
                }
              : undefined,
            markPoint:
              annotations.length > 0
                ? {
                    symbolSize: 36,
                    itemStyle: { color: theme.accent },
                    data: annotations.map((a) => ({
                      name: a.label,
                      value: a.label,
                      coord: [a.xAxis, a.value],
                    })),
                  }
                : undefined,
          },
        ];

        if (lineSeries) {
          series.push({
            name: lineSeries.name,
            type: 'line',
            yAxisIndex: 1,
            smooth: true,
            data: lineSeries.data,
            lineStyle: { color: theme.success, width: 2.5 },
            itemStyle: { color: theme.success },
          });
        }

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
          grid: {
            left: 42,
            right: lineSeries ? 52 : 16,
            top: 34,
            bottom: 28,
          },
          xAxis: {
            type: 'category',
            data: labels,
            axisLine: { lineStyle: { color: theme.border } },
            axisLabel: { color: theme.textSecondary, fontSize: 11 },
          },
          yAxis: lineSeries
            ? [
                {
                  type: 'value',
                  axisLabel: { color: theme.textSecondary, fontSize: 11 },
                  splitLine: { lineStyle: { color: theme.border, opacity: 0.3 } },
                },
                {
                  type: 'value',
                  axisLabel: { color: theme.textSecondary, fontSize: 11 },
                  splitLine: { show: false },
                },
              ]
            : {
                type: 'value',
                axisLabel: { color: theme.textSecondary, fontSize: 11 },
                splitLine: { lineStyle: { color: theme.border, opacity: 0.3 } },
              },
          series,
        });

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
  }, [labels, barSeries, lineSeries, goalTarget, annotations]);

  if (labels.length === 0) {
    return (
      <Empty
        description={t('ecosystem.charts.noSeriesData', {
          defaultValue: 'Connect a data source or log entries to see trend correlations.',
        })}
      />
    );
  }

  return (
    <div
      ref={containerRef}
      role='img'
      aria-label={ariaLabel ?? `${barSeries.name} trend chart`}
      style={{ height }}
      className='w-full'
    />
  );
};
