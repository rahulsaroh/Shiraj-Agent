/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type CardDensityTier = 'xs' | 'sm' | 'md' | 'lg';

export type CardSizeMetrics = {
  /** Measured content-area width in px (0 before first measurement). */
  width: number;
  /** Measured content-area height in px (0 before first measurement). */
  height: number;
  /** True when the card has an explicit/fixed height and must fit without inner scrolling. */
  isHeightConstrained: boolean;
  /** Responsive scale multiplier for typography, padding, icons, and chart chrome. */
  scale: number;
  /** Coarse size bucket for adaptive row/item budgets and layout density. */
  tier: CardDensityTier;
};

export type AdaptiveChartMetrics = {
  axisFontSize: number;
  legendFontSize: number;
  labelFontSize: number;
  barMaxWidth: number;
  lineWidth: number;
  symbolSize: number;
  splitNumber: number;
  showLegend: boolean;
  grid: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    containLabel: boolean;
  };
};

const DEFAULT_CARD_SIZE: CardSizeMetrics = {
  width: 0,
  height: 0,
  isHeightConstrained: false,
  scale: 1,
  tier: 'md',
};

const CardSizeContext = createContext<CardSizeMetrics>(DEFAULT_CARD_SIZE);

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Compute proportional typography/layout scale from a card's live box size.
 * - Narrow or short cards smoothly scale down so content fits without scrollbars.
 * - Wide/tall cards smoothly scale up typography, icons, and spacing to fill the canvas.
 */
export function computeCardSizeMetrics(
  width: number,
  height: number,
  isHeightConstrained: boolean,
  baseScale = 1,
  overflowFitRatio = 1
): CardSizeMetrics {
  const safeW = Number.isFinite(width) && width > 0 ? width : 0;
  const safeH = Number.isFinite(height) && height > 0 ? height : 0;

  const wScale = safeW > 0 ? Math.pow(safeW / 460, 0.36) : 1;
  const hScale = safeH > 0 ? Math.pow(Math.max(110, safeH) / 280, 0.42) : 1;

  let rawScale: number;
  if (isHeightConstrained && safeH > 0) {
    if (safeW > 0) {
      rawScale = wScale < 1 || hScale < 1 ? Math.min(wScale, hScale) : Math.sqrt(wScale * hScale);
    } else {
      rawScale = hScale;
    }
  } else {
    rawScale = wScale;
  }

  const fitRatio = clamp(Number.isFinite(overflowFitRatio) ? overflowFitRatio : 1, 0.62, 1);
  const scale = Number(clamp(rawScale * baseScale * fitRatio, 0.64, 1.38).toFixed(3));

  let tier: CardDensityTier = 'md';
  if ((safeW > 0 && safeW < 300) || (isHeightConstrained && safeH > 0 && safeH < 205)) {
    tier = 'xs';
  } else if ((safeW > 0 && safeW < 420) || (isHeightConstrained && safeH > 0 && safeH < 285)) {
    tier = 'sm';
  } else if (safeW >= 680 && (!isHeightConstrained || safeH === 0 || safeH >= 340)) {
    tier = 'lg';
  }

  return {
    width: Math.round(safeW),
    height: Math.round(safeH),
    isHeightConstrained,
    scale,
    tier,
  };
}

/**
 * CSS custom properties consumed by MetricCardShell, health cards, and charts
 * so text, KPIs, paddings, gaps, and icons resize continuously with the card.
 */
export function computeCardCssVars(metrics: CardSizeMetrics): React.CSSProperties {
  const s = metrics.scale;
  return {
    '--card-scale': String(s),
    '--card-pad-y': `${Math.max(5, Math.round(12 * s))}px`,
    '--card-pad-x': `${Math.max(7, Math.round(14 * s))}px`,
    '--card-gap': `${Math.max(4, Math.round(9 * s))}px`,
    '--card-title-size': `${clamp(13.5 * s, 10, 19).toFixed(1)}px`,
    '--card-body-size': `${clamp(12 * s, 9.5, 16.5).toFixed(1)}px`,
    '--card-sub-size': `${clamp(10.5 * s, 8.5, 14).toFixed(1)}px`,
    '--card-kpi-size': `${clamp(16.5 * s, 12, 24).toFixed(1)}px`,
    '--card-icon-size': `${Math.round(clamp(15 * s, 11, 22))}px`,
    '--card-gauge-size': `${Math.round(clamp(124 * s, 74, 184))}px`,
  } as React.CSSProperties;
}

/**
 * Compute responsive ECharts typography, stroke widths, bar widths, and grid margins
 * directly from the chart container's live pixel dimensions.
 */
export function computeAdaptiveChartMetrics(
  width: number,
  height: number,
  options?: { hasRightAxis?: boolean; hasLegend?: boolean }
): AdaptiveChartMetrics {
  const w = Math.max(120, Number.isFinite(width) && width > 0 ? width : 420);
  const h = Math.max(80, Number.isFinite(height) && height > 0 ? height : 220);
  const minDim = Math.min(w, h * 1.45);

  const axisFontSize = Math.round(clamp(minDim * 0.036 + 2.8, 8, 14));
  const legendFontSize = Math.round(clamp(minDim * 0.034 + 2.6, 8, 13));
  const labelFontSize = Math.round(clamp(minDim * 0.032 + 2.4, 8, 12));

  const compactH = h < 145;
  const showLegend = options?.hasLegend !== false && h >= 105;

  const barMaxWidth = Math.round(clamp(w / 18, 10, 42));
  const lineWidth = Number(clamp(minDim / 125, 1.4, 3.2).toFixed(2));
  const symbolSize = Math.round(clamp(minDim / 55, 3, 7));
  const splitNumber = h < 130 ? 2 : h < 200 ? 3 : h < 310 ? 4 : 5;

  const topPad = showLegend ? Math.round(clamp(legendFontSize + (compactH ? 12 : 18), 20, 38)) : 10;
  const bottomPad = Math.round(clamp(axisFontSize * 0.8 + 4, 6, 18));
  const sidePad = Math.round(clamp(w * 0.02, 6, 16));

  return {
    axisFontSize,
    legendFontSize,
    labelFontSize,
    barMaxWidth,
    lineWidth,
    symbolSize,
    splitNumber,
    showLegend,
    grid: {
      left: sidePad,
      right: options?.hasRightAxis ? sidePad : Math.max(6, Math.round(sidePad * 0.8)),
      top: topPad,
      bottom: bottomPad,
      containLabel: true,
    },
  };
}

export const CardSizeProvider: React.FC<{ value: CardSizeMetrics; children: React.ReactNode }> = ({
  value,
  children,
}) => <CardSizeContext.Provider value={value}>{children}</CardSizeContext.Provider>;

export const CardSizeReader: React.FC<{ children: (metrics: CardSizeMetrics) => React.ReactNode }> = ({ children }) => (
  <>{children(useContext(CardSizeContext))}</>
);

export function useCardSize(): CardSizeMetrics {
  return useContext(CardSizeContext);
}

export type UseMeasuredCardSizeOptions = {
  isHeightConstrained: boolean;
  baseScale?: number;
  /** Optional explicit width/height hints (e.g. while dragging a resize handle or in jsdom tests). */
  hintHeightPx?: number;
  /** Optional inner content element used to auto-tighten scale when content exceeds fixed viewport height. */
  innerRef?: React.RefObject<HTMLElement | null>;
};

export function useMeasuredCardSize(
  viewportRef: React.RefObject<HTMLElement | null>,
  options: UseMeasuredCardSizeOptions
): CardSizeMetrics {
  const { isHeightConstrained, baseScale = 1, hintHeightPx, innerRef } = options;
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: hintHeightPx ?? 0,
  });
  const [overflowFitRatio, setOverflowFitRatio] = useState<number>(1);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const commitSize = (nextW: number, nextH: number) => {
      setSize((prev) => {
        const wChanged = prev.width === 0 ? nextW > 0 : Math.abs(prev.width - nextW) >= 8;
        // When height is auto (unconstrained), scale depends solely on width — ignore height
        // fluctuations so sibling grid-row height adjustments never cause cascading re-renders.
        const hChanged = isHeightConstrained && (prev.height === 0 ? nextH > 0 : Math.abs(prev.height - nextH) >= 8);
        if (!wChanged && !hChanged) return prev;
        return {
          width: wChanged ? nextW : prev.width,
          height: hChanged ? nextH : prev.height,
        };
      });
    };

    const measure = () => {
      const rect = el.getBoundingClientRect();
      commitSize(Math.round(rect.width), Math.round(rect.height || (hintHeightPx ?? 0)));
    };

    measure();

    if (typeof ResizeObserver === 'undefined') return;
    let rafId = 0;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        commitSize(Math.round(entry.contentRect.width), Math.round(entry.contentRect.height || (hintHeightPx ?? 0)));
      });
    });
    ro.observe(el);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [viewportRef, hintHeightPx, isHeightConstrained]);

  // Single-pass overflow fit check per (width, height) change when height is explicitly constrained.
  // Never oscillates: measures once on resize and never bounces back and forth.
  useEffect(() => {
    if (!isHeightConstrained) {
      setOverflowFitRatio((prev) => (prev === 1 ? prev : 1));
      return;
    }
    const viewportEl = viewportRef.current;
    const innerEl = innerRef?.current;
    if (!viewportEl || !innerEl) return;

    const rafId = requestAnimationFrame(() => {
      const availH = viewportEl.clientHeight;
      const contentH = innerEl.scrollHeight;
      if (availH <= 40 || contentH <= 40) return;

      if (contentH > availH + 6) {
        setOverflowFitRatio((prev) => {
          const needed = Number(clamp((availH / contentH) * prev, 0.65, 1).toFixed(3));
          return needed < prev - 0.03 ? needed : prev;
        });
      }
    });

    return () => cancelAnimationFrame(rafId);
  }, [isHeightConstrained, size.width, size.height, viewportRef, innerRef]);

  return useMemo(() => {
    const effectiveHeight = size.height > 0 ? size.height : (hintHeightPx ?? 0);
    return computeCardSizeMetrics(size.width, effectiveHeight, isHeightConstrained, baseScale, overflowFitRatio);
  }, [size.width, size.height, hintHeightPx, isHeightConstrained, baseScale, overflowFitRatio]);
}
