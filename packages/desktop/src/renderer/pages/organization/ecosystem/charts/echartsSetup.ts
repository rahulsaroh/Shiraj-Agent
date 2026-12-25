/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type * as EChartsCore from 'echarts/core';

type EChartsModule = typeof EChartsCore;

let echartsPromise: Promise<EChartsModule> | null = null;

/**
 * Lazily loads and registers the tree-shaken ECharts core bundle once.
 * Keeps the main renderer bundle within performance budgets while supporting
 * responsive bar, line, pie, waterfall, and dual-overlay visual dashboards.
 */
export function loadECharts(): Promise<EChartsModule> {
  if (!echartsPromise) {
    echartsPromise = Promise.all([
      import('echarts/core'),
      import('echarts/charts'),
      import('echarts/components'),
      import('echarts/renderers'),
    ]).then(([echarts, charts, components, renderers]) => {
      echarts.use([
        charts.BarChart,
        charts.LineChart,
        charts.PieChart,
        charts.CustomChart,
        components.GridComponent,
        components.TooltipComponent,
        components.LegendComponent,
        components.MarkLineComponent,
        components.MarkPointComponent,
        renderers.CanvasRenderer,
      ]);
      return echarts;
    });
  }
  return echartsPromise;
}

/**
 * Semantic CSS variable tokens for SVG charts and UI accents (zero hardcoded hex values).
 */
export const ECOSYSTEM_PALETTE_VARS = {
  primary: 'var(--primary, var(--color-primary-6))',
  success: 'var(--success, var(--color-success-6))',
  warning: 'var(--warning, var(--color-warning-6))',
  danger: 'var(--danger, var(--color-danger-6))',
  info: 'var(--info, var(--color-arcoblue-6))',
  accent: 'var(--accent, var(--aou-6))',
  department: 'var(--org-department, var(--color-purple-6))',
  project: 'var(--org-project, var(--color-cyan-6))',
  team: 'var(--org-team, var(--color-green-6))',
  textPrimary: 'var(--text-primary, var(--color-text-1))',
  textSecondary: 'var(--text-secondary, var(--color-text-2))',
  textTertiary: 'var(--text-tertiary, var(--color-text-3))',
  bgBase: 'var(--bg-base, var(--color-bg-1))',
  bgSurface: 'var(--bg-1, var(--color-bg-2))',
  bgTrack: 'var(--bg-3, var(--color-fill-2))',
  border: 'var(--border-base, var(--color-border-2))',
} as const;

export const PILLAR_SERIES_VARS = [
  ECOSYSTEM_PALETTE_VARS.primary,
  ECOSYSTEM_PALETTE_VARS.success,
  ECOSYSTEM_PALETTE_VARS.info,
  ECOSYSTEM_PALETTE_VARS.warning,
  ECOSYSTEM_PALETTE_VARS.accent,
  ECOSYSTEM_PALETTE_VARS.department,
  ECOSYSTEM_PALETTE_VARS.project,
  ECOSYSTEM_PALETTE_VARS.team,
] as const;

export type SemanticChartTheme = {
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  bgSurface: string;
  bgTrack: string;
  border: string;
  primary: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  accent: string;
};

function readVar(styles: CSSStyleDeclaration | null, names: string[], fallbackToken: string): string {
  if (styles) {
    for (const name of names) {
      const value = styles.getPropertyValue(name).trim();
      if (value) return value;
    }
  }
  return fallbackToken;
}

/**
 * Resolves live AionUi CSS semantic variables for ECharts canvas rendering
 * across Light, Dark, and Glass Sky themes.
 */
export function readSemanticChartTheme(element?: Element | null): SemanticChartTheme {
  const styles =
    typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
      ? window.getComputedStyle(element ?? document.documentElement)
      : null;

  return {
    textPrimary: readVar(styles, ['--text-primary', '--color-text-1'], 'currentColor'),
    textSecondary: readVar(styles, ['--text-secondary', '--color-text-2'], 'currentColor'),
    textTertiary: readVar(styles, ['--text-tertiary', '--color-text-3'], 'currentColor'),
    bgSurface: readVar(styles, ['--bg-1', '--color-bg-2', '--bg-base'], 'transparent'),
    bgTrack: readVar(styles, ['--bg-3', '--color-fill-2'], 'transparent'),
    border: readVar(styles, ['--border-base', '--color-border-2'], 'currentColor'),
    primary: readVar(styles, ['--primary', '--color-primary-6'], 'currentColor'),
    success: readVar(styles, ['--success', '--color-success-6'], 'currentColor'),
    warning: readVar(styles, ['--warning', '--color-warning-6'], 'currentColor'),
    danger: readVar(styles, ['--danger', '--color-danger-6'], 'currentColor'),
    info: readVar(styles, ['--info', '--color-arcoblue-6'], 'currentColor'),
    accent: readVar(styles, ['--accent', '--aou-6', '--primary'], 'currentColor'),
  };
}

/**
 * Generates a subtle diagonal hatched Canvas pattern for AI/Operating Cost stacked bars
 * so Profit (solid) and Cost (hatched) stay visually distinct in both color and monochrome.
 */
export function createHatchedCanvasPattern(strokeColor: string, backgroundColor: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 10;
  canvas.height = 10;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = backgroundColor;
  ctx.fillRect(0, 0, 10, 10);
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-2, 10);
  ctx.lineTo(10, -2);
  ctx.moveTo(0, 12);
  ctx.lineTo(12, 0);
  ctx.stroke();
  return canvas;
}
