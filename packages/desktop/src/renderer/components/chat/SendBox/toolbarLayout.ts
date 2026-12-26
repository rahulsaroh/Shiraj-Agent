/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type SendBoxToolbarLayoutMode = 'wide' | 'compact' | 'stacked' | 'narrow';

/**
 * Input-container width breakpoints (px) driving the adaptive SendBox toolbar.
 *
 * Each boundary uses a symmetric ±TOOLBAR_HYSTERESIS_PX deadband (24px total)
 * so dragging a split pane or side panel near a threshold never flickers.
 *
 * Progression as container width narrows:
 * - wide    (>= 840px): single row with full labels, flex spacer, and trailing token/cost + actions
 * - compact (620..839px): single row with icon-only Agent & Mode pills (full labels in tooltips)
 * - stacked (360..619px): two rows — Row 1 pickers (content-sized Model, short Mode), Row 2 tools + status + actions
 * - narrow  (< 360px): two rows — Row 1 icon-only Agent/Mode + content-sized Model, Row 2 [+] [overflow] + voice + Send/Stop
 */
export const TOOLBAR_BREAKPOINTS = {
  wide: 840,
  compact: 620,
  stacked: 360,
} as const;

export const TOOLBAR_HYSTERESIS_PX = 12;

const MODE_ORDER: readonly SendBoxToolbarLayoutMode[] = ['narrow', 'stacked', 'compact', 'wide'];

const BOUNDARIES: readonly number[] = [
  TOOLBAR_BREAKPOINTS.stacked,
  TOOLBAR_BREAKPOINTS.compact,
  TOOLBAR_BREAKPOINTS.wide,
];

/**
 * Resolve the toolbar layout mode for a given input-container width.
 * Applies symmetric hysteresis around each breakpoint when transitioning from an existing mode.
 */
export function resolveToolbarLayoutMode(
  width: number,
  currentMode?: SendBoxToolbarLayoutMode,
  hysteresisPx: number = TOOLBAR_HYSTERESIS_PX
): SendBoxToolbarLayoutMode {
  if (!Number.isFinite(width) || width <= 0) {
    return currentMode ?? 'wide';
  }

  const hysteresis = Number.isFinite(hysteresisPx) && hysteresisPx >= 0 ? hysteresisPx : TOOLBAR_HYSTERESIS_PX;

  if (!currentMode) {
    for (let i = BOUNDARIES.length - 1; i >= 0; i -= 1) {
      if (width >= BOUNDARIES[i]) {
        return MODE_ORDER[i + 1];
      }
    }
    return MODE_ORDER[0];
  }

  let idx = MODE_ORDER.indexOf(currentMode);
  if (idx === -1) {
    return resolveToolbarLayoutMode(width, undefined, hysteresis);
  }

  while (idx > 0 && width < BOUNDARIES[idx - 1] - hysteresis) {
    idx -= 1;
  }

  while (idx < MODE_ORDER.length - 1 && width >= BOUNDARIES[idx] + hysteresis) {
    idx += 1;
  }

  return MODE_ORDER[idx];
}

/** Whether Agent and Permission Mode pickers should collapse to icon-only pills with tooltips. */
export function isIconOnlyPickerMode(mode: SendBoxToolbarLayoutMode): boolean {
  return mode === 'compact' || mode === 'narrow';
}

/** Whether pickers wrap onto a dedicated top row above the action bar. */
export function isTwoRowToolbarMode(mode: SendBoxToolbarLayoutMode): boolean {
  return mode === 'stacked' || mode === 'narrow';
}

/** Whether secondary toolbar controls (token/cost chip, draft box action) collapse into an overflow menu. */
export function hasOverflowMenuMode(mode: SendBoxToolbarLayoutMode): boolean {
  return mode === 'narrow';
}
