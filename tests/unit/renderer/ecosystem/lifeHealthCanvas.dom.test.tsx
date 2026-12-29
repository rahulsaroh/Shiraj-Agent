/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LifeHealthDashboard } from '@renderer/pages/organization/ecosystem/dashboards/LifeHealthDashboard';
import { HEALTH_CANVAS_LAYOUT_STORAGE_KEY } from '@renderer/pages/organization/ecosystem/dashboards/lifeHealthCanvasLayout';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string; count?: number }) => {
      let text = opts?.defaultValue ?? _key;
      if (opts?.count !== undefined) text = text.replace('{{count}}', String(opts.count));
      return text;
    },
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      saveData: vi.fn().mockResolvedValue(true),
      loadData: vi.fn().mockResolvedValue(null),
    },
  },
}));

vi.mock('@renderer/pages/organization/ecosystem/charts/DualOverlayChart', () => ({
  DualOverlayChart: ({ ariaLabel }: { ariaLabel?: string }) => (
    <div data-testid='mock-dual-chart' role='img' aria-label={ariaLabel ?? 'chart'} />
  ),
}));

vi.mock('@renderer/pages/organization/ecosystem/charts/ActivityHeatmap', () => ({
  ActivityHeatmap: () => <div data-testid='mock-heatmap' />,
}));

vi.mock('@renderer/pages/organization/ecosystem/store', () => ({
  useLifeHealthDashboard: () => ({
    dashboard: {
      loading: false,
      error: null,
      data: {
        dateKey: '2026-12-27',
        todayHealth: {
          dateKey: '2026-12-27',
          moodScore: 4,
          energyScore: 4,
          sleepHours: 7.5,
          waterGlasses: 5,
          steps: 8200,
          exerciseMinutes: 45,
          activeCalories: 520,
          restingHr: 58,
          source: 'aionui',
          updatedAt: 1,
        },
        todaySteps: { dateKey: '2026-12-27', steps: 8200, goalSteps: 8000, source: 'watch', updatedAt: 1 },
        readiness: {
          score: 84,
          band: 'optimal',
          factors: { sleepPct: 85, movementPct: 90, moodEnergyPct: 80, habitsPct: 82 },
          summary: 'Ready for strength training.',
        },
        habits: [],
        heatmap38w: { weeks: 38, cells: [], maxValue: 5 },
        recentWorkoutsCount7d: 4,
        latestBiometrics: {
          steps7dTotal: 54000,
          steps30dTotal: 220000,
          avgSteps7d: 7714,
          activeMinutes7dTotal: 260,
          activeCalories7dTotal: 3400,
          totalCalories7dTotal: 15800,
          avgSleepHours: 7.4,
          lastSleepHours: 7.5,
          lastSleepDateKey: '2026-12-27',
          weightKg: 74.2,
          weightDateKey: '2026-12-27',
          bodyFatPct: 16.2,
          bmi: 23.4,
          leanMassKg: 62.1,
          muscleMassKg: 58.9,
          fatMassKg: 12.1,
          restingHr: 58,
          avgHr: 68,
          hrvMs: 62,
          totalSyncedDays: 30,
          lastSyncedAt: 1,
        },
      },
    },
    recordDailyCheckin: vi.fn().mockResolvedValue(undefined),
    syncHealthFiles: vi.fn().mockResolvedValue(undefined),
  }),
}));

describe('LifeHealthDashboard full-canvas resizable cards', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders health cards across the full 12-column canvas and supports quick width resizing & presets', () => {
    render(<LifeHealthDashboard />);

    expect(screen.getByTestId('life-health-canvas-grid')).toBeTruthy();

    const readinessCard = screen.getByTestId('health-canvas-card-readiness_hero');
    const body3dCard = screen.getByTestId('health-canvas-card-body_figure_3d');
    const sleepCard = screen.getByTestId('health-canvas-card-sleep_trend');
    expect(readinessCard.getAttribute('data-col-span')).toBe('4');
    expect(body3dCard.getAttribute('data-col-span')).toBe('4');
    expect(body3dCard.getAttribute('data-row-span')).toBe('2');
    expect(sleepCard.getAttribute('data-col-span')).toBe('4');

    // Quick-resize sleep card to full width (12 cols)
    fireEvent.click(screen.getByTestId('health-card-size-sleep_trend-12'));
    expect(screen.getByTestId('health-canvas-card-sleep_trend').getAttribute('data-col-span')).toBe('12');

    // Persisted in localStorage
    const saved = JSON.parse(localStorage.getItem(HEALTH_CANVAS_LAYOUT_STORAGE_KEY) ?? '{}');
    expect(saved.cards.find((c: { id: string }) => c.id === 'sleep_trend')?.colSpan).toBe(12);

    // Apply 3-Col Dense preset
    fireEvent.click(screen.getByText('3-Col Dense'));
    expect(screen.getByTestId('health-canvas-card-sleep_trend').getAttribute('data-col-span')).toBe('4');
    expect(screen.getByTestId('health-canvas-card-calorie_burn').getAttribute('data-col-span')).toBe('4');
  });

  it('supports drag-resizing height and hiding/restoring individual health cards', () => {
    render(<LifeHealthDashboard />);

    const heightHandle = screen.getByTestId('health-card-resize-height-sleep_trend');
    fireEvent.mouseDown(heightHandle, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 100, clientY: 240 });
    fireEvent.mouseUp(window);

    const sleepCard = screen.getByTestId('health-canvas-card-sleep_trend');
    expect(Number(sleepCard.getAttribute('data-height-px'))).toBeGreaterThanOrEqual(220);

    // Double-click bottom handle resets height back to auto
    fireEvent.doubleClick(heightHandle);
    expect(screen.getByTestId('health-canvas-card-sleep_trend').getAttribute('data-height-px')).toBe('auto');

    // Hide a card and restore via Hidden button
    fireEvent.click(screen.getByTestId('health-card-hide-calorie_burn'));
    expect(screen.queryByTestId('health-canvas-card-calorie_burn')).toBeNull();
    expect(screen.getByTestId('health-canvas-restore-hidden-btn')).toBeTruthy();

    // Reset restores all hidden cards
    fireEvent.click(screen.getByTestId('health-canvas-reset-btn'));
    expect(screen.getByTestId('health-canvas-card-calorie_burn')).toBeTruthy();
  });
});
