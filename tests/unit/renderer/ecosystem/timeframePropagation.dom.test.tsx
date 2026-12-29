/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filterRecordsByTimeframe,
  timeframeToDays,
} from '@renderer/pages/organization/ecosystem/charts/timeframeUtils';
import { LifeHealthDashboard } from '@renderer/pages/organization/ecosystem/dashboards/LifeHealthDashboard';
import {
  dispatchLifeLayoutCommand,
  resetLifeLayoutStoreForTest,
} from '@renderer/pages/organization/ecosystem/store/useLifeLayoutStore';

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
      onOrgEvent: vi.fn(() => () => {}),
    },
  },
}));

vi.mock('@renderer/pages/organization/ecosystem/charts/DualOverlayChart', () => ({
  DualOverlayChart: ({ labels, ariaLabel }: { labels: string[]; ariaLabel?: string }) => (
    <div data-testid='mock-dual-chart' data-points={labels.length} aria-label={ariaLabel ?? 'chart'} />
  ),
}));

vi.mock('@renderer/pages/organization/ecosystem/charts/ActivityHeatmap', () => ({
  ActivityHeatmap: ({ heatmap }: { heatmap?: { cells: unknown[] } }) => (
    <div data-testid='mock-heatmap' data-days={heatmap?.cells.length ?? 0} />
  ),
}));

// Generate 120 chronological days ending 2026-12-27 so 7d, 30d, 90d, and 2027 produce distinct values
const REF_MS = Date.parse('2026-12-27T00:00:00Z');
const MOCK_DAYS = Array.from({ length: 120 }, (_, idx) => {
  const offset = 119 - idx;
  const dateKey = new Date(REF_MS - offset * 86400000).toISOString().slice(0, 10);
  return {
    dateKey,
    steps: 5000,
    exerciseMinutes: 30,
    activeCalories: 400,
    totalCalories: 2000,
    sleepHours: 7.5,
    weightKg: Number((80 - idx * 0.05).toFixed(1)),
    bodyFatPct: Number((20 - idx * 0.03).toFixed(1)),
    bmi: 23.8,
    restingHr: 58,
    avgHr: 68,
    maxHr: 148,
  };
});

const MOCK_WORKOUTS = Array.from({ length: 40 }, (_, idx) => {
  const dateKey = new Date(REF_MS - idx * 3 * 86400000).toISOString().slice(0, 10);
  return {
    id: `wk-${idx}`,
    dateKey,
    workoutName: `Workout ${idx + 1}`,
    kind: 'strength',
    durationMinutes: 45,
    calories: 350,
    distanceKm: null,
    avgHr: 130,
    source: 'gym_mentor',
  };
});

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
          waterGlasses: 6,
          steps: 5000,
          exerciseMinutes: 30,
          activeCalories: 400,
          restingHr: 58,
          source: 'aionui',
          updatedAt: 1,
        },
        todaySteps: { dateKey: '2026-12-27', steps: 5000, goalSteps: 8000, source: 'watch', updatedAt: 1 },
        readiness: {
          score: 82,
          band: 'optimal',
          factors: { sleepPct: 85, movementPct: 80, moodEnergyPct: 80, habitsPct: 82 },
          summary: 'Ready to train.',
        },
        habits: [],
        heatmap38w: { weeks: 38, cells: [], maxValue: 5 },
        recentWorkoutsCount7d: 3,
        recentDays: MOCK_DAYS,
        bodyCompositionHistory: MOCK_DAYS.filter((_, i) => i % 5 === 0).map((d) => ({
          dateKey: d.dateKey,
          weightKg: d.weightKg,
          bodyFatPct: d.bodyFatPct,
          bmi: d.bmi,
          leanMassKg: 62,
          muscleMassKg: 58,
          fatMassKg: 12,
        })),
        recentWorkouts: MOCK_WORKOUTS,
        latestBiometrics: {
          steps7dTotal: 35000,
          steps30dTotal: 150000,
          avgSteps7d: 5000,
          activeMinutes7dTotal: 210,
          activeCalories7dTotal: 2800,
          totalCalories7dTotal: 14000,
          avgSleepHours: 7.5,
          lastSleepHours: 7.5,
          lastSleepDateKey: '2026-12-27',
          weightKg: 74.1,
          weightDateKey: '2026-12-27',
          bodyFatPct: 16.4,
          bmi: 23.4,
          leanMassKg: 62,
          muscleMassKg: 58,
          fatMassKg: 12.1,
          restingHr: 58,
          avgHr: 68,
          maxHr: 148,
          hrvMs: 62,
          totalSyncedDays: 120,
          lastSyncedAt: 1,
        },
      },
    },
    recordDailyCheckin: vi.fn().mockResolvedValue(undefined),
    syncHealthFiles: vi.fn().mockResolvedValue(undefined),
  }),
}));

describe('Global timeframe buttons (7d, 30d, 90d, 2027) propagation', () => {
  beforeEach(() => {
    localStorage.clear();
    resetLifeLayoutStoreForTest();
  });

  it('filters records accurately across 7d, 30d, 90d, and 2027', () => {
    expect(timeframeToDays('7d')).toBe(7);
    expect(timeframeToDays('30d')).toBe(30);
    expect(timeframeToDays('90d')).toBe(90);
    expect(timeframeToDays('2027')).toBe(365);

    expect(filterRecordsByTimeframe(MOCK_DAYS, '7d', '2026-12-27')).toHaveLength(7);
    expect(filterRecordsByTimeframe(MOCK_DAYS, '30d', '2026-12-27')).toHaveLength(30);
    expect(filterRecordsByTimeframe(MOCK_DAYS, '90d', '2026-12-27')).toHaveLength(90);
    expect(filterRecordsByTimeframe(MOCK_DAYS, '2027', '2026-12-27')).toHaveLength(120);
  });

  it('updates KPI strip totals, chart series point counts, and card pills across all health cards when timeframe changes', () => {
    render(<LifeHealthDashboard />);

    const strip = screen.getByTestId('life-health-biometrics-strip');
    // Default is 30d -> 30 * 5000 = 150,000 steps
    expect(strip.getAttribute('data-timeframe')).toBe('30d');
    expect(strip.textContent).toContain('30-Day Steps');
    expect(strip.textContent).toContain((150000).toLocaleString());

    const getMovementChartPoints = () =>
      Number(screen.getByLabelText('Exercise minutes and daily steps overlay chart').getAttribute('data-points'));
    expect(getMovementChartPoints()).toBe(30);

    // Switch global timeframe to 7d -> 7 * 5000 = 35,000 steps, 7 chart points
    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_timeframe', timeframe: '7d' }, 'user');
    });
    expect(strip.getAttribute('data-timeframe')).toBe('7d');
    expect(strip.textContent).toContain('7-Day Steps');
    expect(strip.textContent).toContain((35000).toLocaleString());
    expect(getMovementChartPoints()).toBe(7);

    // Switch global timeframe to 90d -> 90 * 5000 = 450,000 steps, 90 chart points
    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_timeframe', timeframe: '90d' }, 'user');
    });
    expect(strip.getAttribute('data-timeframe')).toBe('90d');
    expect(strip.textContent).toContain('90-Day Steps');
    expect(strip.textContent).toContain((450000).toLocaleString());
    expect(getMovementChartPoints()).toBe(90);

    // Switch global timeframe to 2027 -> all 120 * 5000 = 600,000 steps, 120 chart points
    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_timeframe', timeframe: '2027' }, 'user');
    });
    expect(strip.getAttribute('data-timeframe')).toBe('2027');
    expect(strip.textContent).toContain('Full Year Steps');
    expect(strip.textContent).toContain((600000).toLocaleString());
    expect(getMovementChartPoints()).toBe(120);

    // Clicking any card's timeframe button cycles back to 7d globally for all cards
    const cardTfButtons = screen.getAllByRole('button', { name: 'Timeframe 2027' });
    fireEvent.click(cardTfButtons[0]);
    expect(strip.getAttribute('data-timeframe')).toBe('7d');
    expect(getMovementChartPoints()).toBe(7);

    // 3D body figure comparison deltas update distinctly across 7d -> 30d -> 90d -> 2027
    const body3dCard = screen.getByTestId('body-figure-3d-card');
    expect(body3dCard.getAttribute('data-timeframe')).toBe('7d');
    const weightDelta7d = screen.getByTestId('body-3d-comp-delta-weight').textContent;

    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_timeframe', timeframe: '30d' }, 'user');
    });
    expect(body3dCard.getAttribute('data-timeframe')).toBe('30d');
    const weightDelta30d = screen.getByTestId('body-3d-comp-delta-weight').textContent;

    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_timeframe', timeframe: '90d' }, 'user');
    });
    expect(body3dCard.getAttribute('data-timeframe')).toBe('90d');
    const weightDelta90d = screen.getByTestId('body-3d-comp-delta-weight').textContent;

    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_timeframe', timeframe: '2027' }, 'user');
    });
    expect(body3dCard.getAttribute('data-timeframe')).toBe('2027');
    const weightDeltaAll = screen.getByTestId('body-3d-comp-delta-weight').textContent;

    // Each wider timeframe shows a larger cumulative weight change across the 120-day drop
    expect(weightDelta7d).not.toBe(weightDelta30d);
    expect(weightDelta30d).not.toBe(weightDelta90d);
    expect(weightDelta90d).not.toBe(weightDeltaAll);

    // Consistency Heatmap dynamically scales its displayed days to the active timeframe
    const heatmapEl = screen.getByTestId('mock-heatmap');
    expect(heatmapEl.getAttribute('data-days')).toBe('266'); // 2027 -> 38w (266 days)

    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_timeframe', timeframe: '90d' }, 'user');
    });
    expect(heatmapEl.getAttribute('data-days')).toBe('90');

    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_timeframe', timeframe: '30d' }, 'user');
    });
    expect(heatmapEl.getAttribute('data-days')).toBe('30');

    act(() => {
      dispatchLifeLayoutCommand({ op: 'set_timeframe', timeframe: '7d' }, 'user');
    });
    expect(heatmapEl.getAttribute('data-days')).toBe('7');
  });
});
