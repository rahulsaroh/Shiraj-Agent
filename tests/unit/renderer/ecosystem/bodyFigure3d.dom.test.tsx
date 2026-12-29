/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  BODY_ZONE_ORDER,
  buildBodyComparisonSummary,
  buildParametricBodyMesh,
  deriveBodyProportions,
  formatSignedDelta,
} from '@renderer/pages/organization/ecosystem/charts/body3dGeometry';
import { BodyFigure3DCard } from '@renderer/pages/organization/ecosystem/charts/BodyFigure3DCard';
import { reconcileHealthCanvasLayout } from '@renderer/pages/organization/ecosystem/dashboards/lifeHealthCanvasLayout';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

describe('BodyFigure3DCard & parametric 3D human body mesh', () => {
  it('morphs 3D body mesh proportions and definition based on real measurements and body fat %', () => {
    const leanBroad = deriveBodyProportions({
      shouldersCm: 128,
      chestCm: 110,
      waistCm: 76,
      bodyFatPct: 11,
      armRightCm: 40,
    });
    const heavierSofter = deriveBodyProportions({
      shouldersCm: 112,
      chestCm: 98,
      waistCm: 96,
      bodyFatPct: 26,
      armRightCm: 33,
    });

    expect(leanBroad.shoulders).toBeGreaterThan(heavierSofter.shoulders);
    expect(leanBroad.waist).toBeLessThan(heavierSofter.waist);
    expect(leanBroad.definition).toBeGreaterThan(heavierSofter.definition);
    expect(leanBroad.adiposity).toBeLessThan(heavierSofter.adiposity);

    const mesh = buildParametricBodyMesh({
      shouldersCm: 122,
      chestCm: 104,
      waistCm: 81,
      hipsCm: 96,
      armRightCm: 37,
      thighRightCm: 58,
      calfRightCm: 38,
      bodyFatPct: 15.5,
      weightKg: 75,
    });

    expect(mesh.vertices.length).toBeGreaterThan(3000);
    expect(mesh.normals.length).toBe(mesh.vertices.length);
    expect(mesh.triangles.length).toBeGreaterThan(3000);

    // Every measurement zone has a finite 3D anchor and closed 3D highlight ring
    for (const zone of BODY_ZONE_ORDER) {
      expect(mesh.anchors[zone]).toHaveLength(3);
      expect(mesh.zoneRings[zone].length).toBeGreaterThanOrEqual(20);
    }
  });

  it('renders portrait 3D body card with oldest-vs-latest +/- comparison deltas and mode toggle', () => {
    const comparison = buildBodyComparisonSummary({
      compositionHistory: [
        { dateKey: '2026-06-01', weightKg: 79.0, bodyFatPct: 19.6, muscleMassKg: 56.8, bmi: 24.9 },
        { dateKey: '2026-12-27', weightKg: 74.2, bodyFatPct: 16.2, muscleMassKg: 58.9, bmi: 23.4 },
      ],
      tapeHistory: [
        {
          dateKey: '2026-06-01',
          shouldersCm: 118,
          chestCm: 100,
          waistCm: 86,
          hipsCm: 99,
          armRightCm: 35,
          thighRightCm: 55.5,
          calfRightCm: 37,
        },
        {
          dateKey: '2026-12-27',
          shouldersCm: 121,
          chestCm: 103,
          waistCm: 81,
          hipsCm: 96,
          armRightCm: 36.5,
          thighRightCm: 57,
          calfRightCm: 37.5,
        },
      ],
      latestFallback: { heightCm: 178 },
      latestDateKey: '2026-12-27',
    });

    expect(formatSignedDelta(comparison.weightKg.delta, ' kg')).toBe('-4.8 kg');
    expect(formatSignedDelta(comparison.bodyFatPct.delta, '%')).toBe('-3.4%');
    expect(formatSignedDelta(comparison.muscleMassKg.delta, ' kg')).toBe('+2.1 kg');
    expect(formatSignedDelta(comparison.zones.chest.delta, ' cm')).toBe('+3.0 cm');
    expect(formatSignedDelta(comparison.zones.waist.delta, ' cm')).toBe('-5.0 cm');

    render(
      <BodyFigure3DCard
        updatedDateKey='2026-12-27'
        comparison={comparison}
        measurements={comparison.latestMeasurements}
      />
    );

    const card = screen.getByTestId('body-figure-3d-card');
    expect(card.getAttribute('data-orientation')).toBe('portrait');

    // Date comparison header + signed +/- deltas on weight, body fat %, muscle mass, and BMI
    expect(screen.getByTestId('body-3d-comparison-bar').textContent).toContain('2026-06-01 → 2026-12-27');
    expect(screen.getByTestId('body-3d-comp-delta-weight').textContent).toBe('-4.8 kg');
    expect(screen.getByTestId('body-3d-comp-delta-bodyFat').textContent).toBe('-3.4%');
    expect(screen.getByTestId('body-3d-comp-delta-lean').textContent).toBe('+2.1 kg');
    expect(screen.getByTestId('body-3d-comp-delta-bmi').textContent).toBe('-1.5');

    // Tape measurement callouts show both latest value and +/- increase/decrease
    expect(screen.getByTestId('body-3d-callout-shoulders').textContent).toContain('121 cm');
    expect(screen.getByTestId('body-3d-delta-shoulders').textContent).toBe('+3.0 cm');
    expect(screen.getByTestId('body-3d-callout-chest').textContent).toContain('103 cm');
    expect(screen.getByTestId('body-3d-delta-chest').textContent).toBe('+3.0 cm');
    expect(screen.getByTestId('body-3d-callout-waist').textContent).toContain('81 cm');
    expect(screen.getByTestId('body-3d-delta-waist').textContent).toBe('-5.0 cm');
    expect(screen.getByTestId('body-3d-delta-bicep').textContent).toBe('+1.5 cm');

    // Clicking a zone displays oldest → latest breakdown
    fireEvent.click(screen.getByTestId('body-3d-callout-waist'));
    expect(screen.getByText(/Waist: 86 → 81 cm \(-5\.0 cm\)/i)).toBeTruthy();

    // Switching to Oldest flips the displayed 3D figure values to baseline measurements
    fireEvent.click(screen.getByTestId('body-3d-mode-oldest'));
    expect(screen.getByTestId('body-3d-comp-weight').textContent).toContain('79 kg');
    expect(screen.getByTestId('body-3d-callout-waist').textContent).toContain('86 cm');

    // Interactive view switches work cleanly
    fireEvent.click(screen.getByTestId('body-3d-view-back'));
    fireEvent.click(screen.getByTestId('body-3d-view-spin'));
  });

  it('migrates older saved Health Canvas layouts by inserting 3D body figure right in the middle of row 1', () => {
    const migrated = reconcileHealthCanvasLayout({
      schemaVersion: 1,
      cards: [
        { id: 'readiness_hero', colSpan: 7, visible: true, collapsed: false },
        { id: 'daily_checkin', colSpan: 5, visible: true, collapsed: false },
        { id: 'biometrics_kpi', colSpan: 12, visible: true, collapsed: false },
      ],
      updatedAt: 1,
    });

    expect(migrated.cards[0].id).toBe('readiness_hero');
    expect(migrated.cards[0].colSpan).toBe(4);
    expect(migrated.cards[1].id).toBe('body_figure_3d');
    expect(migrated.cards[1].colSpan).toBe(4);
    expect(migrated.cards[2].id).toBe('daily_checkin');
    expect(migrated.cards[2].colSpan).toBe(4);
  });

  it('computes distinct timeframe-scoped deltas across 7d, 30d, 90d, and full history (even with sparse tape logs)', () => {
    const tapeHistory = [
      { dateKey: '2026-06-01', chestCm: 98, waistCm: 88 },
      { dateKey: '2026-10-10', chestCm: 100, waistCm: 85 },
      { dateKey: '2026-11-20', chestCm: 101.5, waistCm: 83 },
      { dateKey: '2026-12-10', chestCm: 103, waistCm: 81 },
    ];

    // 7d (cutoff 2026-12-21): no tape logged in last 7 days -> 0.0 delta (carries latest forward honestly)
    const d7 = buildBodyComparisonSummary({ tapeHistory, cutoffDateKey: '2026-12-21' });
    expect(d7.zones.chest.latest).toBe(103);
    expect(d7.zones.chest.delta).toBe(0);
    expect(d7.zones.waist.delta).toBe(0);

    // 30d (cutoff 2026-11-28): 1 entry inside window (Dec 10) vs start-of-window baseline (Nov 20)
    const d30 = buildBodyComparisonSummary({ tapeHistory, cutoffDateKey: '2026-11-28' });
    expect(d30.zones.chest.oldest).toBe(101.5);
    expect(d30.zones.chest.delta).toBe(1.5);
    expect(d30.zones.waist.delta).toBe(-2);

    // 90d (cutoff 2026-09-29): 3 entries inside window (Oct 10 -> Dec 10)
    const d90 = buildBodyComparisonSummary({ tapeHistory, cutoffDateKey: '2026-09-29' });
    expect(d90.zones.chest.oldest).toBe(100);
    expect(d90.zones.chest.delta).toBe(3);
    expect(d90.zones.waist.delta).toBe(-4);

    // 2027 / full history (cutoff null): oldest ever (Jun 1 -> Dec 10)
    const dAll = buildBodyComparisonSummary({ tapeHistory, cutoffDateKey: null });
    expect(dAll.zones.chest.oldest).toBe(98);
    expect(dAll.zones.chest.delta).toBe(5);
    expect(dAll.zones.waist.delta).toBe(-7);
  });
});
