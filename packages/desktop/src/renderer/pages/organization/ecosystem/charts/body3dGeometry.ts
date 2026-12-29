/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type Vec3 = [number, number, number];

export type BodyZoneId =
  | 'neck'
  | 'shoulders'
  | 'chest'
  | 'bicep'
  | 'forearm'
  | 'waist'
  | 'naval'
  | 'hips'
  | 'thigh'
  | 'calf';

export type Body3DMeasurementsInput = {
  heightCm?: number | null;
  weightKg?: number | null;
  bodyFatPct?: number | null;
  bmi?: number | null;
  leanMassKg?: number | null;
  muscleMassKg?: number | null;
  neckCm?: number | null;
  shouldersCm?: number | null;
  chestCm?: number | null;
  waistCm?: number | null;
  waistNavalCm?: number | null;
  hipsCm?: number | null;
  armLeftCm?: number | null;
  armRightCm?: number | null;
  forearmLeftCm?: number | null;
  forearmRightCm?: number | null;
  thighLeftCm?: number | null;
  thighRightCm?: number | null;
  calfLeftCm?: number | null;
  calfRightCm?: number | null;
};

export type Body3DMesh = {
  vertices: Float32Array;
  normals: Float32Array;
  /** Flat index list (3 vertex indices per triangle). */
  triangles: Uint16Array;
  /** Per-triangle zone tag (-1 = neutral, >=0 index into ZONE_IDS). */
  triangleZones: Int8Array;
  /** 3D surface anchor points for HUD leader callouts. */
  anchors: Record<BodyZoneId, Vec3>;
  /** 3D tape ring polylines wrapped around each measurement zone for hover highlights. */
  zoneRings: Record<BodyZoneId, Vec3[]>;
};

export const BODY_ZONE_ORDER: readonly BodyZoneId[] = [
  'neck',
  'shoulders',
  'chest',
  'bicep',
  'forearm',
  'waist',
  'naval',
  'hips',
  'thigh',
  'calf',
] as const;

const ZONE_TO_INDEX: Record<BodyZoneId, number> = BODY_ZONE_ORDER.reduce(
  (acc, z, idx) => {
    acc[z] = idx;
    return acc;
  },
  {} as Record<BodyZoneId, number>
);

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function ratioFrom(value: number | null | undefined, baseline: number, min = 0.8, max = 1.28): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 1;
  return clamp(value / baseline, min, max);
}

export type BodyProportions = {
  neck: number;
  shoulders: number;
  chest: number;
  waist: number;
  hips: number;
  bicep: number;
  forearm: number;
  thigh: number;
  calf: number;
  /** 0 (higher body fat, softer) .. 1 (lean athletic definition). */
  definition: number;
  /** Slight belly fullness factor from higher body fat %. */
  adiposity: number;
};

export type BodyMeasurementDelta = {
  oldest: number | null;
  latest: number | null;
  delta: number | null;
  oldestDateKey: string | null;
  latestDateKey: string | null;
};

export type BodyComparisonSummary = {
  oldestDateKey: string | null;
  latestDateKey: string | null;
  oldestMeasurements: Body3DMeasurementsInput;
  latestMeasurements: Body3DMeasurementsInput;
  weightKg: BodyMeasurementDelta;
  bodyFatPct: BodyMeasurementDelta;
  bmi: BodyMeasurementDelta;
  leanMassKg: BodyMeasurementDelta;
  muscleMassKg: BodyMeasurementDelta;
  zones: Record<BodyZoneId, BodyMeasurementDelta>;
};

export type BodyComparisonPoint = Body3DMeasurementsInput & {
  dateKey: string;
};

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

/** Format a signed delta with explicit + or - sign (e.g. "+2.4 kg", "-1.8%", "0.0 cm"). */
export function formatSignedDelta(delta: number | null, unit = ''): string | null {
  if (delta == null || !Number.isFinite(delta)) return null;
  const rounded = round1(delta);
  const absStr = Math.abs(rounded).toFixed(1);
  if (rounded > 0) return `+${absStr}${unit}`;
  if (rounded < 0) return `-${absStr}${unit}`;
  return `±0.0${unit}`;
}

function computeSeriesDelta(
  points: BodyComparisonPoint[],
  getter: (p: BodyComparisonPoint) => number | null | undefined,
  fallbackLatest?: number | null,
  fallbackLatestDateKey?: string | null,
  cutoffDateKey?: string | null
): BodyMeasurementDelta {
  const valid: Array<{ dateKey: string; val: number }> = [];
  for (const pt of points) {
    const val = getter(pt);
    if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) continue;
    valid.push({ dateKey: pt.dateKey, val });
  }

  if (valid.length === 0) {
    const hasFb = typeof fallbackLatest === 'number' && Number.isFinite(fallbackLatest) && fallbackLatest > 0;
    return {
      oldest: null,
      latest: hasFb ? round1(fallbackLatest) : null,
      delta: null,
      oldestDateKey: null,
      latestDateKey: hasFb ? (fallbackLatestDateKey ?? null) : null,
    };
  }

  const latestPt = valid[valid.length - 1];

  // Full history mode (e.g. '2027'): compare absolute oldest ever vs latest
  if (!cutoffDateKey) {
    const oldestPt = valid[0];
    const hasComparison = valid.length >= 2 || oldestPt.dateKey !== latestPt.dateKey;
    return {
      oldest: hasComparison ? round1(oldestPt.val) : null,
      latest: round1(latestPt.val),
      delta: hasComparison ? round1(latestPt.val - oldestPt.val) : null,
      oldestDateKey: hasComparison ? oldestPt.dateKey : null,
      latestDateKey: latestPt.dateKey,
    };
  }

  // Timeframe-scoped mode ('7d' | '30d' | '90d'):
  // - >= 2 entries inside window: compare earliest in window -> latest in window
  // - 1 entry inside window: compare last entry before window (start-of-window state) -> that entry
  // - 0 entries inside window: carry forward latest known value with 0.0 change during this window
  const inWindow = valid.filter((p) => p.dateKey.slice(0, 10) >= cutoffDateKey);
  const beforeWindow = valid.filter((p) => p.dateKey.slice(0, 10) < cutoffDateKey);

  if (inWindow.length >= 2) {
    const startPt = inWindow[0];
    const endPt = inWindow[inWindow.length - 1];
    return {
      oldest: round1(startPt.val),
      latest: round1(endPt.val),
      delta: round1(endPt.val - startPt.val),
      oldestDateKey: startPt.dateKey,
      latestDateKey: endPt.dateKey,
    };
  }

  if (inWindow.length === 1) {
    const endPt = inWindow[0];
    if (beforeWindow.length > 0) {
      const startPt = beforeWindow[beforeWindow.length - 1];
      return {
        oldest: round1(startPt.val),
        latest: round1(endPt.val),
        delta: round1(endPt.val - startPt.val),
        oldestDateKey: startPt.dateKey,
        latestDateKey: endPt.dateKey,
      };
    }
    return {
      oldest: null,
      latest: round1(endPt.val),
      delta: null,
      oldestDateKey: null,
      latestDateKey: endPt.dateKey,
    };
  }

  // 0 entries inside the selected window: no new measurement recorded in this timeframe -> 0.0 delta
  return {
    oldest: round1(latestPt.val),
    latest: round1(latestPt.val),
    delta: 0,
    oldestDateKey: latestPt.dateKey,
    latestDateKey: latestPt.dateKey,
  };
}

function sortComparisonPointsAsc(arr: BodyComparisonPoint[] | undefined): BodyComparisonPoint[] {
  return [...(arr ?? [])]
    .filter((p) => p && typeof p.dateKey === 'string')
    .toSorted((a, b) => a.dateKey.localeCompare(b.dateKey));
}

/**
 * Extracts chronological oldest vs latest body composition & tape measurements
 * across Fitdays/Health composition history and Gym Mentor measurement logs.
 * When `cutoffDateKey` is provided (for 7d / 30d / 90d), compares the start of
 * that window against the latest record in that window.
 */
export function buildBodyComparisonSummary(options: {
  compositionHistory?: BodyComparisonPoint[];
  tapeHistory?: BodyComparisonPoint[];
  latestFallback?: Body3DMeasurementsInput;
  latestDateKey?: string | null;
  cutoffDateKey?: string | null;
}): BodyComparisonSummary {
  const compSorted = sortComparisonPointsAsc(options.compositionHistory);
  const tapeSorted = sortComparisonPointsAsc(options.tapeHistory);

  // Merge by dateKey chronologically so composition metrics can draw from both sources
  const mergedMap = new Map<string, BodyComparisonPoint>();
  for (const pt of [...compSorted, ...tapeSorted]) {
    const existing = mergedMap.get(pt.dateKey);
    if (!existing) {
      mergedMap.set(pt.dateKey, { ...pt });
    } else {
      mergedMap.set(pt.dateKey, {
        ...existing,
        ...Object.fromEntries(Object.entries(pt).filter(([, v]) => v != null)),
        dateKey: pt.dateKey,
      });
    }
  }
  const mergedSorted = sortComparisonPointsAsc(Array.from(mergedMap.values()));

  const fb = options.latestFallback ?? {};
  const fbDate = options.latestDateKey ?? null;
  const cutoff = options.cutoffDateKey ?? null;

  const weightKg = computeSeriesDelta(mergedSorted, (p) => p.weightKg, fb.weightKg, fbDate, cutoff);
  const bodyFatPct = computeSeriesDelta(mergedSorted, (p) => p.bodyFatPct, fb.bodyFatPct, fbDate, cutoff);
  const bmi = computeSeriesDelta(mergedSorted, (p) => p.bmi, fb.bmi, fbDate, cutoff);
  const leanMassKg = computeSeriesDelta(mergedSorted, (p) => p.leanMassKg, fb.leanMassKg, fbDate, cutoff);
  const muscleMassKg = computeSeriesDelta(mergedSorted, (p) => p.muscleMassKg, fb.muscleMassKg, fbDate, cutoff);

  const zones: Record<BodyZoneId, BodyMeasurementDelta> = {
    neck: computeSeriesDelta(tapeSorted, (p) => p.neckCm, fb.neckCm, fbDate, cutoff),
    shoulders: computeSeriesDelta(tapeSorted, (p) => p.shouldersCm, fb.shouldersCm, fbDate, cutoff),
    chest: computeSeriesDelta(tapeSorted, (p) => p.chestCm, fb.chestCm, fbDate, cutoff),
    bicep: computeSeriesDelta(
      tapeSorted,
      (p) => p.armRightCm ?? p.armLeftCm,
      fb.armRightCm ?? fb.armLeftCm,
      fbDate,
      cutoff
    ),
    forearm: computeSeriesDelta(
      tapeSorted,
      (p) => p.forearmRightCm ?? p.forearmLeftCm,
      fb.forearmRightCm ?? fb.forearmLeftCm,
      fbDate,
      cutoff
    ),
    waist: computeSeriesDelta(tapeSorted, (p) => p.waistCm, fb.waistCm, fbDate, cutoff),
    naval: computeSeriesDelta(tapeSorted, (p) => p.waistNavalCm, fb.waistNavalCm, fbDate, cutoff),
    hips: computeSeriesDelta(tapeSorted, (p) => p.hipsCm, fb.hipsCm, fbDate, cutoff),
    thigh: computeSeriesDelta(
      tapeSorted,
      (p) => p.thighRightCm ?? p.thighLeftCm,
      fb.thighRightCm ?? fb.thighLeftCm,
      fbDate,
      cutoff
    ),
    calf: computeSeriesDelta(
      tapeSorted,
      (p) => p.calfRightCm ?? p.calfLeftCm,
      fb.calfRightCm ?? fb.calfLeftCm,
      fbDate,
      cutoff
    ),
  };

  const allOldestDates = [
    weightKg.oldestDateKey,
    bodyFatPct.oldestDateKey,
    bmi.oldestDateKey,
    leanMassKg.oldestDateKey,
    muscleMassKg.oldestDateKey,
    ...BODY_ZONE_ORDER.map((z) => zones[z].oldestDateKey),
  ].filter((d): d is string => Boolean(d));

  const allLatestDates = [
    weightKg.latestDateKey,
    bodyFatPct.latestDateKey,
    bmi.latestDateKey,
    leanMassKg.latestDateKey,
    muscleMassKg.latestDateKey,
    ...BODY_ZONE_ORDER.map((z) => zones[z].latestDateKey),
  ].filter((d): d is string => Boolean(d));

  allOldestDates.sort();
  allLatestDates.sort();

  const oldestMeasurements: Body3DMeasurementsInput = {
    heightCm: fb.heightCm ?? null,
    weightKg: weightKg.oldest ?? weightKg.latest,
    bodyFatPct: bodyFatPct.oldest ?? bodyFatPct.latest,
    bmi: bmi.oldest ?? bmi.latest,
    leanMassKg: leanMassKg.oldest ?? leanMassKg.latest,
    muscleMassKg: muscleMassKg.oldest ?? muscleMassKg.latest,
    neckCm: zones.neck.oldest ?? zones.neck.latest,
    shouldersCm: zones.shoulders.oldest ?? zones.shoulders.latest,
    chestCm: zones.chest.oldest ?? zones.chest.latest,
    waistCm: zones.waist.oldest ?? zones.waist.latest,
    waistNavalCm: zones.naval.oldest ?? zones.naval.latest,
    hipsCm: zones.hips.oldest ?? zones.hips.latest,
    armRightCm: zones.bicep.oldest ?? zones.bicep.latest,
    forearmRightCm: zones.forearm.oldest ?? zones.forearm.latest,
    thighRightCm: zones.thigh.oldest ?? zones.thigh.latest,
    calfRightCm: zones.calf.oldest ?? zones.calf.latest,
  };

  const latestMeasurements: Body3DMeasurementsInput = {
    heightCm: fb.heightCm ?? null,
    weightKg: weightKg.latest,
    bodyFatPct: bodyFatPct.latest,
    bmi: bmi.latest,
    leanMassKg: leanMassKg.latest,
    muscleMassKg: muscleMassKg.latest,
    neckCm: zones.neck.latest,
    shouldersCm: zones.shoulders.latest,
    chestCm: zones.chest.latest,
    waistCm: zones.waist.latest,
    waistNavalCm: zones.naval.latest,
    hipsCm: zones.hips.latest,
    armRightCm: zones.bicep.latest,
    forearmRightCm: zones.forearm.latest,
    thighRightCm: zones.thigh.latest,
    calfRightCm: zones.calf.latest,
  };

  return {
    oldestDateKey: allOldestDates[0] ?? null,
    latestDateKey: allLatestDates[allLatestDates.length - 1] ?? fbDate,
    oldestMeasurements,
    latestMeasurements,
    weightKg,
    bodyFatPct,
    bmi,
    leanMassKg,
    muscleMassKg,
    zones,
  };
}

export function deriveBodyProportions(input: Body3DMeasurementsInput): BodyProportions {
  const armAvg =
    input.armRightCm != null && input.armLeftCm != null
      ? (input.armRightCm + input.armLeftCm) / 2
      : (input.armRightCm ?? input.armLeftCm);
  const forearmAvg =
    input.forearmRightCm != null && input.forearmLeftCm != null
      ? (input.forearmRightCm + input.forearmLeftCm) / 2
      : (input.forearmRightCm ?? input.forearmLeftCm);
  const thighAvg =
    input.thighRightCm != null && input.thighLeftCm != null
      ? (input.thighRightCm + input.thighLeftCm) / 2
      : (input.thighRightCm ?? input.thighLeftCm);
  const calfAvg =
    input.calfRightCm != null && input.calfLeftCm != null
      ? (input.calfRightCm + input.calfLeftCm) / 2
      : (input.calfRightCm ?? input.calfLeftCm);

  const bf = typeof input.bodyFatPct === 'number' && Number.isFinite(input.bodyFatPct) ? input.bodyFatPct : 16;
  const definition = clamp(1 - (bf - 10) / 18, 0.15, 1);
  const adiposity = clamp((bf - 15) / 20, -0.15, 0.45);

  // Subtle global volume scaling from weight if tape measurements are missing
  const weightScale =
    input.weightKg != null && input.weightKg > 35 ? clamp(Math.pow(input.weightKg / 74, 0.25), 0.88, 1.18) : 1;

  return {
    neck: ratioFrom(input.neckCm, 38, 0.85, 1.2) * (input.neckCm ? 1 : weightScale),
    shoulders: ratioFrom(input.shouldersCm, 118, 0.85, 1.24) * (input.shouldersCm ? 1 : weightScale),
    chest: ratioFrom(input.chestCm, 102, 0.84, 1.24) * (input.chestCm ? 1 : weightScale),
    waist:
      ratioFrom(input.waistCm ?? input.waistNavalCm, 82, 0.8, 1.32) *
      (input.waistCm || input.waistNavalCm ? 1 : weightScale),
    hips: ratioFrom(input.hipsCm, 96, 0.84, 1.26) * (input.hipsCm ? 1 : weightScale),
    bicep: ratioFrom(armAvg, 35, 0.82, 1.28) * (armAvg ? 1 : weightScale),
    forearm: ratioFrom(forearmAvg, 29, 0.82, 1.24) * (forearmAvg ? 1 : weightScale),
    thigh: ratioFrom(thighAvg, 56, 0.82, 1.28) * (thighAvg ? 1 : weightScale),
    calf: ratioFrom(calfAvg, 37, 0.82, 1.25) * (calfAvg ? 1 : weightScale),
    definition,
    adiposity,
  };
}

type TorsoSlice = {
  y: number;
  rx: number;
  rzFront: number;
  rzBack: number;
  zShift: number;
  zone: BodyZoneId | null;
  pecBump?: number;
  abBump?: number;
  gluteBump?: number;
  spineGroove?: number;
};

function interpolateSlice(slices: TorsoSlice[], y: number): TorsoSlice {
  if (y <= slices[0].y) return slices[0];
  if (y >= slices[slices.length - 1].y) return slices[slices.length - 1];
  for (let i = 0; i < slices.length - 1; i++) {
    const a = slices[i];
    const b = slices[i + 1];
    if (y >= a.y && y <= b.y) {
      const t = smoothstep(a.y, b.y, y);
      return {
        y,
        rx: lerp(a.rx, b.rx, t),
        rzFront: lerp(a.rzFront, b.rzFront, t),
        rzBack: lerp(a.rzBack, b.rzBack, t),
        zShift: lerp(a.zShift, b.zShift, t),
        zone: t < 0.5 ? a.zone : b.zone,
        pecBump: lerp(a.pecBump ?? 0, b.pecBump ?? 0, t),
        abBump: lerp(a.abBump ?? 0, b.abBump ?? 0, t),
        gluteBump: lerp(a.gluteBump ?? 0, b.gluteBump ?? 0, t),
        spineGroove: lerp(a.spineGroove ?? 0, b.spineGroove ?? 0, t),
      };
    }
  }
  return slices[slices.length - 1];
}

/**
 * Generates a sculpted parametric 3D human body mesh centered around y in [-0.95, +0.95]
 * (feet at y = -0.95, crown of head at y = +0.95), with smooth vertex normals,
 * 3D callout anchors, and measurement highlight rings.
 */
export function buildParametricBodyMesh(input: Body3DMeasurementsInput): Body3DMesh {
  const p = deriveBodyProportions(input);

  const posList: number[] = [];
  const triList: number[] = [];
  const triZoneList: number[] = [];

  const pushVertex = (x: number, y: number, z: number): number => {
    const idx = posList.length / 3;
    posList.push(x, y, z);
    return idx;
  };

  const pushTri = (a: number, b: number, c: number, zone: BodyZoneId | null) => {
    triList.push(a, b, c);
    triZoneList.push(zone ? ZONE_TO_INDEX[zone] : -1);
  };

  // Helper to loft rings of equal radial segment count with optional top/bottom caps
  const addLoftedTube = (rings: Array<{ pts: Vec3[]; zone: BodyZoneId | null }>, capBottom = true, capTop = true) => {
    if (rings.length < 2) return;
    const segs = rings[0].pts.length;
    const ringIndices: number[][] = [];
    for (const ring of rings) {
      const ids: number[] = [];
      for (const pt of ring.pts) {
        ids.push(pushVertex(pt[0], pt[1], pt[2]));
      }
      ringIndices.push(ids);
    }

    for (let r = 0; r < rings.length - 1; r++) {
      const curr = ringIndices[r];
      const next = ringIndices[r + 1];
      const zone = rings[r].zone ?? rings[r + 1].zone;
      for (let s = 0; s < segs; s++) {
        const sNext = (s + 1) % segs;
        pushTri(curr[s], curr[sNext], next[sNext], zone);
        pushTri(curr[s], next[sNext], next[s], zone);
      }
    }

    if (capBottom) {
      const first = rings[0];
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const pt of first.pts) {
        cx += pt[0];
        cy += pt[1];
        cz += pt[2];
      }
      const centerIdx = pushVertex(cx / segs, cy / segs, cz / segs);
      const ids = ringIndices[0];
      for (let s = 0; s < segs; s++) {
        const sNext = (s + 1) % segs;
        pushTri(centerIdx, ids[sNext], ids[s], first.zone);
      }
    }

    if (capTop) {
      const last = rings[rings.length - 1];
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const pt of last.pts) {
        cx += pt[0];
        cy += pt[1];
        cz += pt[2];
      }
      const centerIdx = pushVertex(cx / segs, cy / segs, cz / segs);
      const ids = ringIndices[rings.length - 1];
      for (let s = 0; s < segs; s++) {
        const sNext = (s + 1) % segs;
        pushTri(centerIdx, ids[s], ids[sNext], last.zone);
      }
    }
  };

  // 1) TORSO + NECK + SCULPTED HEAD (y from -0.06 pelvis base to +0.94 crown)
  const wScale = p.waist;
  const cScale = p.chest;
  const sScale = p.shoulders;
  const hScale = p.hips;
  const nScale = p.neck;
  const bellyDepth = 1 + p.adiposity * 0.42;

  const torsoControlSlices: TorsoSlice[] = [
    {
      y: -0.07,
      rx: 0.135 * hScale,
      rzFront: 0.088 * hScale,
      rzBack: 0.105 * hScale,
      zShift: -0.01,
      zone: 'hips',
      gluteBump: 0.55,
    },
    {
      y: -0.01,
      rx: 0.172 * hScale,
      rzFront: 0.108 * hScale,
      rzBack: 0.134 * hScale,
      zShift: -0.012,
      zone: 'hips',
      gluteBump: 1.0,
    },
    {
      y: 0.06,
      rx: 0.176 * hScale,
      rzFront: 0.114 * hScale,
      rzBack: 0.128 * hScale,
      zShift: -0.008,
      zone: 'hips',
      gluteBump: 0.65,
    },
    {
      y: 0.14,
      rx: 0.158 * wScale,
      rzFront: 0.112 * wScale * bellyDepth,
      rzBack: 0.105 * wScale,
      zShift: 0.0,
      zone: 'naval',
      abBump: 0.55,
      spineGroove: 0.45,
    },
    {
      y: 0.21,
      rx: 0.152 * wScale,
      rzFront: 0.112 * wScale * bellyDepth,
      rzBack: 0.102 * wScale,
      zShift: 0.003,
      zone: 'waist',
      abBump: 0.9,
      spineGroove: 0.55,
    },
    {
      y: 0.3,
      rx: 0.165 * lerp(wScale, cScale, 0.5),
      rzFront: 0.118 * lerp(wScale, cScale, 0.5) * bellyDepth,
      rzBack: 0.108 * cScale,
      zShift: 0.005,
      zone: 'waist',
      abBump: 0.8,
      spineGroove: 0.65,
    },
    {
      y: 0.4,
      rx: 0.198 * cScale,
      rzFront: 0.132 * cScale,
      rzBack: 0.122 * cScale,
      zShift: 0.006,
      zone: 'chest',
      pecBump: 0.95,
      spineGroove: 0.75,
    },
    {
      y: 0.48,
      rx: 0.228 * lerp(cScale, sScale, 0.6),
      rzFront: 0.134 * cScale,
      rzBack: 0.126 * cScale,
      zShift: 0.004,
      zone: 'chest',
      pecBump: 1.0,
      spineGroove: 0.7,
    },
    {
      y: 0.55,
      rx: 0.252 * sScale,
      rzFront: 0.112 * sScale,
      rzBack: 0.116 * sScale,
      zShift: 0.0,
      zone: 'shoulders',
      pecBump: 0.35,
      spineGroove: 0.45,
    },
    {
      y: 0.61,
      rx: 0.155 * lerp(nScale, sScale, 0.55),
      rzFront: 0.088 * nScale,
      rzBack: 0.095 * nScale,
      zShift: -0.004,
      zone: 'shoulders',
    },
    { y: 0.66, rx: 0.068 * nScale, rzFront: 0.068 * nScale, rzBack: 0.072 * nScale, zShift: -0.003, zone: 'neck' },
    { y: 0.72, rx: 0.064 * nScale, rzFront: 0.066 * nScale, rzBack: 0.068 * nScale, zShift: 0.0, zone: 'neck' },
    // Jaw / Head
    { y: 0.76, rx: 0.074, rzFront: 0.092, rzBack: 0.082, zShift: 0.008, zone: null },
    { y: 0.82, rx: 0.092, rzFront: 0.108, rzBack: 0.104, zShift: 0.006, zone: null },
    { y: 0.89, rx: 0.088, rzFront: 0.102, rzBack: 0.106, zShift: 0.0, zone: null },
    { y: 0.945, rx: 0.044, rzFront: 0.052, rzBack: 0.054, zShift: -0.004, zone: null },
  ];

  const torsoSegs = 32;
  const torsoSteps = 34;
  const torsoRings: Array<{ pts: Vec3[]; zone: BodyZoneId | null; y: number }> = [];

  for (let i = 0; i <= torsoSteps; i++) {
    const y = lerp(-0.07, 0.945, i / torsoSteps);
    const s = interpolateSlice(torsoControlSlices, y);
    const pts: Vec3[] = [];
    for (let k = 0; k < torsoSegs; k++) {
      const theta = (k / torsoSegs) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta); // +1 front (+Z), -1 back (-Z)
      const isFront = sinT >= 0;
      const baseRz = isFront ? s.rzFront : s.rzBack;

      // Squircle-like natural human cross-section (slightly flatter front/back than pure ellipse)
      const absCos = Math.abs(cosT);
      const absSin = Math.abs(sinT);
      const squircle = Math.pow(Math.pow(absCos, 2.3) + Math.pow(absSin, 2.3), -1 / 2.3);
      let x = cosT * s.rx * lerp(1, squircle, 0.45);
      let z = sinT * baseRz * lerp(1, squircle, 0.45) + s.zShift;

      // Sculpted pectoral fullness + subtle center sternum dip
      if (isFront && (s.pecBump ?? 0) > 0.01) {
        const pecLobes = Math.sin(Math.min(Math.PI, Math.abs(cosT) * Math.PI * 1.35));
        const sternumDip = Math.exp(-Math.pow(cosT / 0.18, 2));
        z +=
          (s.pecBump ?? 0) *
          sinT *
          (0.016 * pecLobes * (0.65 + 0.35 * p.definition) - 0.008 * sternumDip * p.definition);
      }

      // Sculpted abdominal contour when lean
      if (isFront && (s.abBump ?? 0) > 0.01) {
        const abLobes = Math.exp(-Math.pow((Math.abs(cosT) - 0.24) / 0.22, 2));
        const lineaAlba = Math.exp(-Math.pow(cosT / 0.11, 2));
        z += (s.abBump ?? 0) * sinT * (0.008 * abLobes * p.definition - 0.004 * lineaAlba * p.definition);
      }

      // Glute curvature on back of pelvis
      if (!isFront && (s.gluteBump ?? 0) > 0.01) {
        const gluteLobes = Math.exp(-Math.pow((Math.abs(cosT) - 0.36) / 0.32, 2));
        const cleft = Math.exp(-Math.pow(cosT / 0.13, 2));
        z -= (s.gluteBump ?? 0) * -sinT * (0.024 * gluteLobes - 0.012 * cleft);
      }

      // Subtle spinal groove on upper/mid back
      if (!isFront && (s.spineGroove ?? 0) > 0.01) {
        const groove = Math.exp(-Math.pow(cosT / 0.14, 2));
        z += (s.spineGroove ?? 0) * -sinT * 0.011 * groove * (0.55 + 0.45 * p.definition);
      }

      // Subtle face/chin profile on head
      if (y > 0.74 && y < 0.87 && isFront) {
        const noseRidge = Math.exp(-Math.pow(cosT / 0.16, 2)) * Math.exp(-Math.pow((y - 0.815) / 0.03, 2));
        z += 0.012 * noseRidge * sinT;
      }

      // Slight waist lateral curve enhancement
      if (y > 0.1 && y < 0.34) {
        x *= 1 - 0.02 * p.definition * Math.exp(-Math.pow((y - 0.22) / 0.08, 2));
      }

      pts.push([x, y, z]);
    }
    torsoRings.push({ pts, zone: s.zone, y });
  }
  addLoftedTube(torsoRings, true, true);

  // 2) ARMS (Left = -1, Right = +1) along athletic A-pose curve
  const buildLimbTube = (
    spine: Array<{ pos: Vec3; rx: number; rz: number; zone: BodyZoneId | null }>,
    segs: number
  ) => {
    const rings: Array<{ pts: Vec3[]; zone: BodyZoneId | null }> = [];
    for (let i = 0; i < spine.length; i++) {
      const curr = spine[i];
      const prev = spine[Math.max(0, i - 1)].pos;
      const next = spine[Math.min(spine.length - 1, i + 1)].pos;
      let tx = next[0] - prev[0];
      let ty = next[1] - prev[1];
      let tz = next[2] - prev[2];
      const tLen = Math.hypot(tx, ty, tz) || 1;
      tx /= tLen;
      ty /= tLen;
      tz /= tLen;

      // Cross tangent with world +Z (0, 0, 1) to get lateral axis, fallback to +X
      let ux = ty;
      let uy = -tx;
      let uz = 0;
      const uLen = Math.hypot(ux, uy, uz);
      if (uLen < 1e-4) {
        ux = 1;
        uy = 0;
        uz = 0;
      } else {
        ux /= uLen;
        uy /= uLen;
        uz /= uLen;
      }

      // Binormal v = t × u
      const vx = ty * uz - tz * uy;
      const vy = tz * ux - tx * uz;
      const vz = tx * uy - ty * ux;

      const pts: Vec3[] = [];
      for (let k = 0; k < segs; k++) {
        const theta = (k / segs) * Math.PI * 2;
        const c = Math.cos(theta) * curr.rx;
        const s = Math.sin(theta) * curr.rz;
        pts.push([curr.pos[0] + ux * c + vx * s, curr.pos[1] + uy * c + vy * s, curr.pos[2] + uz * c + vz * s]);
      }
      rings.push({ pts, zone: curr.zone });
    }
    addLoftedTube(rings, true, true);
  };

  for (const side of [-1, 1] as const) {
    const sx = side * 0.228 * sScale;
    const armSpine: Array<{ pos: Vec3; rx: number; rz: number; zone: BodyZoneId | null }> = [
      // Shoulder/deltoid blend inside upper torso
      { pos: [sx * 0.84, 0.525, -0.004], rx: 0.072 * sScale, rz: 0.072 * sScale, zone: 'shoulders' },
      {
        pos: [sx * 1.03, 0.515, -0.006],
        rx: 0.074 * lerp(sScale, p.bicep, 0.45),
        rz: 0.072 * p.bicep,
        zone: 'shoulders',
      },
      { pos: [sx * 1.18, 0.445, -0.01], rx: 0.061 * p.bicep, rz: 0.064 * p.bicep, zone: 'bicep' },
      { pos: [sx * 1.33, 0.365, -0.012], rx: 0.063 * p.bicep, rz: 0.067 * p.bicep, zone: 'bicep' },
      { pos: [sx * 1.48, 0.275, -0.014], rx: 0.052 * p.bicep, rz: 0.054 * p.bicep, zone: 'bicep' },
      // Elbow -> Forearm
      { pos: [sx * 1.6, 0.205, -0.005], rx: 0.047 * p.forearm, rz: 0.048 * p.forearm, zone: 'forearm' },
      { pos: [sx * 1.72, 0.125, 0.008], rx: 0.051 * p.forearm, rz: 0.049 * p.forearm, zone: 'forearm' },
      { pos: [sx * 1.85, 0.035, 0.022], rx: 0.039 * p.forearm, rz: 0.037 * p.forearm, zone: 'forearm' },
      { pos: [sx * 1.94, -0.035, 0.03], rx: 0.031 * p.forearm, rz: 0.026 * p.forearm, zone: 'forearm' },
      // Hand
      { pos: [sx * 2.02, -0.105, 0.034], rx: 0.036, rz: 0.02, zone: null },
      { pos: [sx * 2.07, -0.175, 0.036], rx: 0.026, rz: 0.014, zone: null },
    ];
    buildLimbTube(armSpine, 14);
  }

  // 3) LEGS (Left = -1, Right = +1)
  for (const side of [-1, 1] as const) {
    const hipX = side * 0.095 * hScale;
    const legSpine: Array<{ pos: Vec3; rx: number; rz: number; zone: BodyZoneId | null }> = [
      { pos: [hipX, -0.02, -0.005], rx: 0.092 * p.thigh, rz: 0.098 * p.thigh, zone: 'hips' },
      { pos: [hipX * 1.08, -0.12, 0.004], rx: 0.095 * p.thigh, rz: 0.102 * p.thigh, zone: 'thigh' },
      { pos: [hipX * 1.14, -0.25, 0.012], rx: 0.088 * p.thigh, rz: 0.094 * p.thigh, zone: 'thigh' },
      { pos: [hipX * 1.18, -0.38, 0.008], rx: 0.072 * p.thigh, rz: 0.075 * p.thigh, zone: 'thigh' },
      // Knee
      { pos: [hipX * 1.21, -0.49, 0.004], rx: 0.06 * lerp(p.thigh, p.calf, 0.5), rz: 0.063 * p.calf, zone: null },
      // Calf belly
      { pos: [hipX * 1.24, -0.6, -0.01], rx: 0.064 * p.calf, rz: 0.069 * p.calf, zone: 'calf' },
      { pos: [hipX * 1.27, -0.72, -0.014], rx: 0.055 * p.calf, rz: 0.059 * p.calf, zone: 'calf' },
      // Ankle
      { pos: [hipX * 1.29, -0.84, -0.01], rx: 0.039 * p.calf, rz: 0.044 * p.calf, zone: 'calf' },
      { pos: [hipX * 1.31, -0.905, 0.008], rx: 0.043, rz: 0.062, zone: null },
      // Foot resting flat on pedestal
      { pos: [hipX * 1.34, -0.945, 0.045], rx: 0.046, rz: 0.085, zone: null },
    ];
    buildLimbTube(legSpine, 16);
  }

  const vertices = new Float32Array(posList);
  const triangles = new Uint16Array(triList);
  const triangleZones = new Int8Array(triZoneList);

  // Compute smooth averaged vertex normals
  const normals = new Float32Array(vertices.length);
  for (let i = 0; i < triangles.length; i += 3) {
    const i0 = triangles[i] * 3;
    const i1 = triangles[i + 1] * 3;
    const i2 = triangles[i + 2] * 3;

    const ax = vertices[i1] - vertices[i0];
    const ay = vertices[i1 + 1] - vertices[i0 + 1];
    const az = vertices[i1 + 2] - vertices[i0 + 2];

    const bx = vertices[i2] - vertices[i0];
    const by = vertices[i2 + 1] - vertices[i0 + 1];
    const bz = vertices[i2 + 2] - vertices[i0 + 2];

    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;

    normals[i0] += nx;
    normals[i0 + 1] += ny;
    normals[i0 + 2] += nz;
    normals[i1] += nx;
    normals[i1 + 1] += ny;
    normals[i1 + 2] += nz;
    normals[i2] += nx;
    normals[i2 + 1] += ny;
    normals[i2 + 2] += nz;
  }

  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= len;
    normals[i + 1] /= len;
    normals[i + 2] /= len;
  }

  // Helper to sample a horizontal ellipse ring slightly outside the body surface for highlight tape
  const makeEllipseRing = (cx: number, y: number, cz: number, rx: number, rz: number, count = 28): Vec3[] => {
    const ring: Vec3[] = [];
    for (let i = 0; i <= count; i++) {
      const a = (i / count) * Math.PI * 2;
      ring.push([cx + Math.cos(a) * rx, y, cz + Math.sin(a) * rz]);
    }
    return ring;
  };

  const rSx = 0.228 * sScale;
  const rHipX = 0.095 * hScale;

  const anchors: Record<BodyZoneId, Vec3> = {
    neck: [-0.068 * nScale, 0.69, 0.04],
    shoulders: [0.258 * sScale, 0.54, 0.02],
    chest: [-0.195 * cScale, 0.44, 0.095],
    bicep: [rSx * 1.36, 0.36, 0.025],
    forearm: [rSx * 1.74, 0.12, 0.035],
    waist: [-0.156 * wScale, 0.22, 0.08],
    naval: [0.156 * wScale, 0.14, 0.09],
    hips: [-0.178 * hScale, 0.03, 0.06],
    thigh: [-rHipX * 1.15 - 0.08 * p.thigh, -0.24, 0.055],
    calf: [rHipX * 1.25 + 0.058 * p.calf, -0.61, 0.03],
  };

  const zoneRings: Record<BodyZoneId, Vec3[]> = {
    neck: makeEllipseRing(0, 0.69, 0, 0.074 * nScale, 0.078 * nScale),
    shoulders: makeEllipseRing(0, 0.54, 0, 0.275 * sScale, 0.132 * sScale),
    chest: makeEllipseRing(0, 0.44, 0.005, 0.225 * cScale, 0.148 * cScale),
    bicep: makeEllipseRing(rSx * 1.33, 0.36, -0.012, 0.074 * p.bicep, 0.076 * p.bicep, 20),
    forearm: makeEllipseRing(rSx * 1.72, 0.125, 0.008, 0.06 * p.forearm, 0.058 * p.forearm, 20),
    waist: makeEllipseRing(0, 0.22, 0.003, 0.162 * wScale, 0.124 * wScale * bellyDepth),
    naval: makeEllipseRing(0, 0.14, 0.0, 0.168 * wScale, 0.124 * wScale * bellyDepth),
    hips: makeEllipseRing(0, 0.03, -0.01, 0.188 * hScale, 0.142 * hScale),
    thigh: makeEllipseRing(-rHipX * 1.14, -0.24, 0.012, 0.098 * p.thigh, 0.104 * p.thigh, 20),
    calf: makeEllipseRing(rHipX * 1.24, -0.6, -0.01, 0.074 * p.calf, 0.078 * p.calf, 20),
  };

  return {
    vertices,
    normals,
    triangles,
    triangleZones,
    anchors,
    zoneRings,
  };
}
