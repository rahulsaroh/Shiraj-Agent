/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeAdaptiveChartMetrics,
  computeCardCssVars,
  computeCardSizeMetrics,
} from '@renderer/pages/organization/ecosystem/charts/cardSizeContext';
import { LifeHealthDashboard } from '@renderer/pages/organization/ecosystem/dashboards/LifeHealthDashboard';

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
        recentDays: Array.from({ length: 14 }, (_, i) => ({
          dateKey: `2026-12-${String(14 + i).padStart(2, '0')}`,
          steps: 7000 + i * 200,
          exerciseMinutes: 35,
          activeCalories: 480,
          totalCalories: 2150,
          sleepHours: 7.4,
          weightKg: 74.2,
          bmi: 23.4,
        })),
        recentWorkouts: Array.from({ length: 10 }, (_, i) => ({
          id: `w-${i}`,
          dateKey: `2026-12-${String(18 + i).padStart(2, '0')}`,
          workoutName: `Strength Session ${i + 1}`,
          kind: 'strength',
          durationMinutes: 48,
          calories: 380,
          distanceKm: null,
          avgHr: 128,
          source: 'gym_mentor',
        })),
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
        gymMentor: {
          source: 'gym_mentor',
          planName: 'Upper/Lower Split',
          summary: {
            workouts7d: 4,
            workouts30d: 16,
            totalSets30d: 240,
            totalVolume30dKg: 64200,
            avgRecoveryPct: 86,
            totalWorkoutsSynced: 16,
            totalMeasurements: 4,
          },
          muscleRecovery: [
            {
              muscle: 'chest',
              fatiguePct: 20,
              recoveryPct: 80,
              status: 'recovering',
              lastTrainedAt: '2026-12-26',
              hoursSinceTrained: 28,
              setsLast7d: 12,
            },
          ],
          bodyMeasurements: [],
          dailyTraining: [],
          recentWorkouts: Array.from({ length: 6 }, (_, i) => ({
            syncId: `gm-${i}`,
            dateKey: `2026-12-${String(20 + i).padStart(2, '0')}`,
            workoutName: `Push Day ${i + 1}`,
            kind: 'strength',
            durationMinutes: 55,
            totalExercises: 6,
            totalSets: 18,
            totalVolumeKg: 4200,
            exercises: [{ exerciseName: 'Bench Press', setsCount: 4, totalReps: 32, maxWeightKg: 80, volumeKg: 2560 }],
          })),
          topPrs: [
            { exerciseName: 'Bench Press', bestWeightKg: 85, bestReps: 6, bestSetVolumeKg: 510, dateKey: '2026-12-25' },
          ],
        },
      },
    },
    recordDailyCheckin: vi.fn().mockResolvedValue(undefined),
    syncHealthFiles: vi.fn().mockResolvedValue(undefined),
  }),
}));

describe('Card auto-fit & proportional scaling', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('scales typography, spacing, and tier monotonically with card width and height', () => {
    const tiny = computeCardSizeMetrics(240, 175, true);
    const medium = computeCardSizeMetrics(460, 280, true);
    const large = computeCardSizeMetrics(960, 520, true);

    expect(tiny.tier).toBe('xs');
    expect(medium.tier).toBe('sm');
    expect(large.tier).toBe('lg');
    expect(tiny.scale).toBeLessThan(medium.scale);
    expect(medium.scale).toBeLessThan(large.scale);

    // Wide-but-short card shrinks typography to fit the constrained height instead of overflowing
    const wideShort = computeCardSizeMetrics(960, 180, true);
    expect(wideShort.scale).toBeLessThan(1);
    expect(wideShort.tier).toBe('xs');

    const tinyVars = computeCardCssVars(tiny) as Record<string, string>;
    const largeVars = computeCardCssVars(large) as Record<string, string>;
    expect(parseFloat(tinyVars['--card-title-size'])).toBeLessThan(parseFloat(largeVars['--card-title-size']));
    expect(parseFloat(tinyVars['--card-kpi-size'])).toBeLessThan(parseFloat(largeVars['--card-kpi-size']));
  });

  it('adapts ECharts axis fonts, legend, bar width, and tick density to chart box size', () => {
    const smallChart = computeAdaptiveChartMetrics(220, 120, { hasRightAxis: true });
    const bigChart = computeAdaptiveChartMetrics(840, 380, { hasRightAxis: true });

    expect(smallChart.axisFontSize).toBeLessThan(bigChart.axisFontSize);
    expect(smallChart.legendFontSize).toBeLessThan(bigChart.legendFontSize);
    expect(smallChart.barMaxWidth).toBeLessThan(bigChart.barMaxWidth);
    expect(smallChart.splitNumber).toBeLessThan(bigChart.splitNumber);
    expect(smallChart.grid.containLabel).toBe(true);

    // Ultra-short chart hides legend to preserve plot area
    const ultraShort = computeAdaptiveChartMetrics(300, 95, { hasRightAxis: false });
    expect(ultraShort.showLegend).toBe(false);
  });

  it('removes inner scrollbars from health cards and dynamically rescales when height is resized', () => {
    const { container } = render(<LifeHealthDashboard />);

    // None of the cards or inner lists should use overflow-y-auto scroll containers
    expect(container.querySelectorAll('.overflow-y-auto').length).toBe(0);

    const sleepCard = screen.getByTestId('health-canvas-card-sleep_trend');
    const heightHandle = screen.getByTestId('health-card-resize-height-sleep_trend');

    // Drag to a compact 220px height -> scale shrinks below 1
    fireEvent.mouseDown(heightHandle, { clientX: 100, clientY: 300 });
    fireEvent.mouseMove(window, { clientX: 100, clientY: 160 });
    fireEvent.mouseUp(window);
    const shortScale = Number(sleepCard.getAttribute('data-card-scale'));
    expect(shortScale).toBeLessThan(1);

    // Drag to a tall 600px height -> scale grows larger than the compact scale
    fireEvent.mouseDown(heightHandle, { clientX: 100, clientY: 160 });
    fireEvent.mouseMove(window, { clientX: 100, clientY: 560 });
    fireEvent.mouseUp(window);
    const tallScale = Number(sleepCard.getAttribute('data-card-scale'));
    expect(tallScale).toBeGreaterThan(shortScale);
  });
});
