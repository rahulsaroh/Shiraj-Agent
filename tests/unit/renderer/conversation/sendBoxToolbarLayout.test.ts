/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  hasOverflowMenuMode,
  isIconOnlyPickerMode,
  isTwoRowToolbarMode,
  resolveToolbarLayoutMode,
  TOOLBAR_BREAKPOINTS,
  TOOLBAR_HYSTERESIS_PX,
  type SendBoxToolbarLayoutMode,
} from '@/renderer/components/chat/SendBox/toolbarLayout';

describe('resolveToolbarLayoutMode', () => {
  it('resolves initial layout mode across all container width tiers', () => {
    expect(resolveToolbarLayoutMode(TOOLBAR_BREAKPOINTS.wide)).toBe('wide');
    expect(resolveToolbarLayoutMode(TOOLBAR_BREAKPOINTS.wide - 1)).toBe('compact');
    expect(resolveToolbarLayoutMode(TOOLBAR_BREAKPOINTS.compact)).toBe('compact');
    expect(resolveToolbarLayoutMode(TOOLBAR_BREAKPOINTS.compact - 1)).toBe('stacked');
    expect(resolveToolbarLayoutMode(TOOLBAR_BREAKPOINTS.stacked)).toBe('stacked');
    expect(resolveToolbarLayoutMode(TOOLBAR_BREAKPOINTS.stacked - 1)).toBe('narrow');
  });

  it('holds the current mode inside the hysteresis deadband when shrinking', () => {
    expect(resolveToolbarLayoutMode(TOOLBAR_BREAKPOINTS.wide - TOOLBAR_HYSTERESIS_PX, 'wide')).toBe('wide');
    expect(resolveToolbarLayoutMode(TOOLBAR_BREAKPOINTS.wide - TOOLBAR_HYSTERESIS_PX - 1, 'wide')).toBe('compact');
  });

  it('holds the current mode inside the hysteresis deadband when growing', () => {
    expect(resolveToolbarLayoutMode(TOOLBAR_BREAKPOINTS.wide + TOOLBAR_HYSTERESIS_PX - 1, 'compact')).toBe('compact');
    expect(resolveToolbarLayoutMode(TOOLBAR_BREAKPOINTS.wide + TOOLBAR_HYSTERESIS_PX, 'compact')).toBe('wide');
  });

  it('prevents flicker when width oscillates around every breakpoint', () => {
    for (const [upper, lower, boundary] of [
      ['wide', 'compact', TOOLBAR_BREAKPOINTS.wide],
      ['compact', 'stacked', TOOLBAR_BREAKPOINTS.compact],
      ['stacked', 'narrow', TOOLBAR_BREAKPOINTS.stacked],
    ] as const) {
      let mode: SendBoxToolbarLayoutMode = upper;
      // Jitter inside ±hysteresis stays in upper
      mode = resolveToolbarLayoutMode(boundary - 5, mode);
      expect(mode).toBe(upper);
      mode = resolveToolbarLayoutMode(boundary + 5, mode);
      expect(mode).toBe(upper);

      // Crossing below (boundary - hysteresis) switches to lower
      mode = resolveToolbarLayoutMode(boundary - TOOLBAR_HYSTERESIS_PX - 1, mode);
      expect(mode).toBe(lower);

      // Jitter back above boundary but below (boundary + hysteresis) stays in lower
      mode = resolveToolbarLayoutMode(boundary + TOOLBAR_HYSTERESIS_PX - 1, mode);
      expect(mode).toBe(lower);
    }
  });

  it('jumps directly across multiple tiers on sudden container resizes', () => {
    expect(resolveToolbarLayoutMode(300, 'wide')).toBe('narrow');
    expect(resolveToolbarLayoutMode(1200, 'narrow')).toBe('wide');
  });

  it('preserves the existing mode (or defaults to wide) for zero, negative, or non-finite widths', () => {
    expect(resolveToolbarLayoutMode(0, 'stacked')).toBe('stacked');
    expect(resolveToolbarLayoutMode(-50, 'compact')).toBe('compact');
    expect(resolveToolbarLayoutMode(Number.NaN)).toBe('wide');
    expect(resolveToolbarLayoutMode(Number.POSITIVE_INFINITY, 'narrow')).toBe('narrow');
  });

  it('recovers cleanly when given an unrecognized currentMode or invalid hysteresis', () => {
    expect(resolveToolbarLayoutMode(500, 'unknown' as SendBoxToolbarLayoutMode)).toBe('stacked');
    expect(resolveToolbarLayoutMode(TOOLBAR_BREAKPOINTS.wide - 5, 'wide', -10)).toBe('wide');
  });
});

describe('toolbar layout mode predicates', () => {
  it('flags icon-only pickers for compact and narrow modes only', () => {
    expect(isIconOnlyPickerMode('wide')).toBe(false);
    expect(isIconOnlyPickerMode('compact')).toBe(true);
    expect(isIconOnlyPickerMode('stacked')).toBe(false);
    expect(isIconOnlyPickerMode('narrow')).toBe(true);
  });

  it('flags two-row wrapping for stacked and narrow modes only', () => {
    expect(isTwoRowToolbarMode('wide')).toBe(false);
    expect(isTwoRowToolbarMode('compact')).toBe(false);
    expect(isTwoRowToolbarMode('stacked')).toBe(true);
    expect(isTwoRowToolbarMode('narrow')).toBe(true);
  });

  it('flags the overflow menu for narrow mode only', () => {
    expect(hasOverflowMenuMode('wide')).toBe(false);
    expect(hasOverflowMenuMode('compact')).toBe(false);
    expect(hasOverflowMenuMode('stacked')).toBe(false);
    expect(hasOverflowMenuMode('narrow')).toBe(true);
  });
});
