/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Tag } from '@arco-design/web-react';
import { Refresh, Sport } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  BODY_ZONE_ORDER,
  buildParametricBodyMesh,
  formatSignedDelta,
  type Body3DMeasurementsInput,
  type BodyComparisonSummary,
  type BodyMeasurementDelta,
  type BodyZoneId,
  type Vec3,
} from './body3dGeometry';
import { useCardSize } from './cardSizeContext';
import { ECOSYSTEM_PALETTE_VARS } from './echartsSetup';
import { MetricCardShell, type MetricTimeframe } from './MetricCardShell';

export type BodyFigure3DCardProps = {
  measurements: Body3DMeasurementsInput;
  comparison?: BodyComparisonSummary | null;
  updatedDateKey?: string | null;
  sourceLabel?: string;
  timeframe?: MetricTimeframe;
  onCycleTimeframe?: (next: MetricTimeframe) => void;
};

type CalloutSpec = {
  zone: BodyZoneId;
  label: string;
  side: 'left' | 'right';
  value: number | null;
  oldest: number | null;
  delta: number | null;
  preferredAngle: number;
};

const LOWER_IS_BETTER_ZONES = new Set<BodyZoneId>(['waist', 'naval']);
const HIGHER_IS_BETTER_ZONES = new Set<BodyZoneId>(['shoulders', 'chest', 'bicep', 'forearm', 'thigh', 'calf']);

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function deltaToneColor(delta: number | null, preference: 'higher' | 'lower' | 'neutral'): string {
  if (delta == null || Math.abs(delta) < 0.05) return ECOSYSTEM_PALETTE_VARS.textTertiary;
  if (preference === 'lower') {
    return delta < 0 ? ECOSYSTEM_PALETTE_VARS.success : ECOSYSTEM_PALETTE_VARS.warning;
  }
  if (preference === 'higher') {
    return delta > 0 ? ECOSYSTEM_PALETTE_VARS.success : ECOSYSTEM_PALETTE_VARS.warning;
  }
  return delta > 0 ? ECOSYSTEM_PALETTE_VARS.info : ECOSYSTEM_PALETTE_VARS.primary;
}

function zonePreference(zone: BodyZoneId): 'higher' | 'lower' | 'neutral' {
  if (LOWER_IS_BETTER_ZONES.has(zone)) return 'lower';
  if (HIGHER_IS_BETTER_ZONES.has(zone)) return 'higher';
  return 'neutral';
}

function rotateYAndPitch(v: Vec3, yaw: number, pitch: number): Vec3 {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const x1 = v[0] * cy + v[2] * sy;
  const z1 = -v[0] * sy + v[2] * cy;

  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const y2 = v[1] * cp - z1 * sp;
  const z2 = v[1] * sp + z1 * cp;
  return [x1, y2, z2];
}

function projectPoint(v: Vec3, cx: number, cy: number, focal: number): { x: number; y: number; z: number } {
  const camDist = 3.1;
  const denom = Math.max(0.6, camDist - v[2]);
  const scale = focal / denom;
  return {
    x: cx + v[0] * scale,
    y: cy - v[1] * scale,
    z: v[2],
  };
}

export const BodyFigure3DCard: React.FC<BodyFigure3DCardProps> = ({
  measurements,
  comparison,
  updatedDateKey,
  sourceLabel = 'Fitdays · Samsung Health · AI Gym Mentor',
  timeframe,
  onCycleTimeframe,
}) => {
  const { t } = useTranslation();
  const cardSize = useCardSize();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [yaw, setYaw] = useState<number>(0.22);
  const [autoSpin, setAutoSpin] = useState<boolean>(false);
  const [snapshotMode, setSnapshotMode] = useState<'latest' | 'oldest'>('latest');
  const [activeZone, setActiveZone] = useState<BodyZoneId | null>(null);
  const [dragging, setDragging] = useState<boolean>(false);
  const [stageDims, setStageDims] = useState<{ w: number; h: number }>({ w: 320, h: 420 });

  const dragRef = useRef<{ active: boolean; startX: number; startYaw: number }>({
    active: false,
    startX: 0,
    startYaw: 0,
  });

  const hasComparisonHistory = Boolean(comparison?.oldestDateKey);
  const activeMeasurements = useMemo<Body3DMeasurementsInput>(() => {
    if (snapshotMode === 'oldest' && comparison?.oldestMeasurements) {
      return comparison.oldestMeasurements;
    }
    return comparison?.latestMeasurements ?? measurements;
  }, [snapshotMode, comparison, measurements]);

  const mesh = useMemo(() => buildParametricBodyMesh(activeMeasurements), [activeMeasurements]);

  const callouts = useMemo<CalloutSpec[]>(() => {
    const getZone = (zone: BodyZoneId, fallbackVal: number | null | undefined): BodyMeasurementDelta => {
      const z = comparison?.zones[zone];
      if (z) return z;
      return {
        oldest: null,
        latest: fallbackVal ?? null,
        delta: null,
        oldestDateKey: null,
        latestDateKey: null,
      };
    };

    const bicepFb = activeMeasurements.armRightCm ?? activeMeasurements.armLeftCm ?? null;
    const forearmFb = activeMeasurements.forearmRightCm ?? activeMeasurements.forearmLeftCm ?? null;
    const thighFb = activeMeasurements.thighRightCm ?? activeMeasurements.thighLeftCm ?? null;
    const calfFb = activeMeasurements.calfRightCm ?? activeMeasurements.calfLeftCm ?? null;

    const specs: Array<{ zone: BodyZoneId; label: string; side: 'left' | 'right'; fb: number | null; angle: number }> =
      [
        { zone: 'neck', label: 'Neck', side: 'left', fb: activeMeasurements.neckCm ?? null, angle: 0.14 },
        { zone: 'chest', label: 'Chest', side: 'left', fb: activeMeasurements.chestCm ?? null, angle: 0.22 },
        { zone: 'waist', label: 'Waist', side: 'left', fb: activeMeasurements.waistCm ?? null, angle: 0.18 },
        { zone: 'hips', label: 'Hips', side: 'left', fb: activeMeasurements.hipsCm ?? null, angle: -0.24 },
        { zone: 'thigh', label: 'Thigh', side: 'left', fb: thighFb, angle: 0.28 },
        {
          zone: 'shoulders',
          label: 'Shoulders',
          side: 'right',
          fb: activeMeasurements.shouldersCm ?? null,
          angle: -0.18,
        },
        { zone: 'bicep', label: 'Bicep', side: 'right', fb: bicepFb, angle: -0.28 },
        { zone: 'forearm', label: 'Forearm', side: 'right', fb: forearmFb, angle: -0.22 },
        { zone: 'naval', label: 'Naval', side: 'right', fb: activeMeasurements.waistNavalCm ?? null, angle: 0.12 },
        { zone: 'calf', label: 'Calf', side: 'right', fb: calfFb, angle: Math.PI - 0.35 },
      ];

    const all: CalloutSpec[] = specs.map((s) => {
      const d = getZone(s.zone, s.fb);
      const shownVal = snapshotMode === 'oldest' ? (d.oldest ?? d.latest) : d.latest;
      return {
        zone: s.zone,
        label: s.label,
        side: s.side,
        value: shownVal,
        oldest: d.oldest,
        delta: d.delta,
        preferredAngle: s.angle,
      };
    });

    const hasAnyTape = all.some((c) => c.value != null);
    if (!hasAnyTape) {
      return all.filter((c) => ['shoulders', 'chest', 'bicep', 'waist', 'hips', 'thigh'].includes(c.zone));
    }
    return all.filter((c) => c.value != null);
  }, [activeMeasurements, comparison, snapshotMode]);

  const leftCallouts = useMemo(() => callouts.filter((c) => c.side === 'left'), [callouts]);
  const rightCallouts = useMemo(() => callouts.filter((c) => c.side === 'right'), [callouts]);
  const activeCallout = useMemo(
    () => (activeZone ? (callouts.find((c) => c.zone === activeZone) ?? null) : null),
    [activeZone, callouts]
  );

  // Measure live portrait canvas stage box (rAF-debounced with >=6px deadband to prevent jitter)
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    let rafId = 0;
    const commit = (w: number, h: number) => {
      if (w <= 0 || h <= 0) return;
      setStageDims((prev) =>
        Math.abs(prev.w - w) >= 6 || Math.abs(prev.h - h) >= 6 ? { w: Math.round(w), h: Math.round(h) } : prev
      );
    };
    const rect = el.getBoundingClientRect();
    commit(rect.width, rect.height);

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        commit(entry.contentRect.width, entry.contentRect.height);
      });
    });
    ro.observe(el);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  // Optional gentle 360° turntable auto-spin
  useEffect(() => {
    if (!autoSpin || dragging) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      setYaw((prev) => (prev + dt * 0.62) % (Math.PI * 2));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [autoSpin, dragging]);

  // Draw the portrait 3D sculpted figure + turntable pedestal + 3D highlight tape ring + HUD leader lines
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      return;
    }
    if (!ctx) return;

    const w = Math.max(160, stageDims.w);
    const h = Math.max(200, stageDims.h);
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;

    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.485;
    const pitch = -0.065;

    // Portrait framing: fill ~88% of stage height so the standing figure commands the vertical frame
    const figureViewportH = h * 0.9;
    const figureViewportW = w * (w >= 320 ? 0.54 : 0.66);
    const focal = Math.min(figureViewportH * 1.5, figureViewportW * 3.15);

    const accentRgba = snapshotMode === 'oldest' ? 'rgba(245, 158, 11,' : 'rgba(20, 184, 166,';
    const accentHex = snapshotMode === 'oldest' ? '#f59e0b' : '#2dd4bf';

    const haloRadius = Math.max(w * 0.52, h * 0.44);
    const bgGlow = ctx.createRadialGradient(cx, cy * 0.94, 8, cx, cy, haloRadius);
    bgGlow.addColorStop(0, `${accentRgba} 0.24)`);
    bgGlow.addColorStop(0.55, `${accentRgba} 0.08)`);
    bgGlow.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = bgGlow;
    ctx.fillRect(0, 0, w, h);

    // Holographic turntable scanner pedestal at y = -0.96
    const drawPedestalRing = (radius: number, alpha: number, dash: number[] = []) => {
      ctx!.save();
      ctx!.beginPath();
      const steps = 48;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const rot = rotateYAndPitch([Math.cos(a) * radius, -0.96, Math.sin(a) * radius], yaw, pitch);
        const p = projectPoint(rot, cx, cy, focal);
        if (i === 0) ctx!.moveTo(p.x, p.y);
        else ctx!.lineTo(p.x, p.y);
      }
      ctx!.strokeStyle = `${accentRgba} ${alpha})`;
      ctx!.lineWidth = 1.25;
      ctx!.setLineDash(dash);
      ctx!.stroke();
      ctx!.restore();
    };

    const shadowCenter = projectPoint(rotateYAndPitch([0, -0.96, 0], yaw, pitch), cx, cy, focal);
    const shadowRx = Math.max(26, focal * 0.145);
    const shadowRy = shadowRx * 0.23;
    const shadowGrad = ctx.createRadialGradient(
      shadowCenter.x,
      shadowCenter.y,
      2,
      shadowCenter.x,
      shadowCenter.y,
      shadowRx
    );
    shadowGrad.addColorStop(0, 'rgba(2, 6, 23, 0.36)');
    shadowGrad.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.ellipse(shadowCenter.x, shadowCenter.y, shadowRx, shadowRy, 0, 0, Math.PI * 2);
    ctx.fill();

    drawPedestalRing(0.46, 0.44);
    drawPedestalRing(0.32, 0.26, [4, 4]);

    // Transform vertices & normals
    const vertCount = mesh.vertices.length / 3;
    const projX = new Float32Array(vertCount);
    const projY = new Float32Array(vertCount);
    const rotZ = new Float32Array(vertCount);
    const normX = new Float32Array(vertCount);
    const normY = new Float32Array(vertCount);
    const normZ = new Float32Array(vertCount);

    const cyaw = Math.cos(yaw);
    const syaw = Math.sin(yaw);
    const cpitch = Math.cos(pitch);
    const spitch = Math.sin(pitch);

    for (let i = 0; i < vertCount; i++) {
      const idx = i * 3;
      const vx = mesh.vertices[idx];
      const vy = mesh.vertices[idx + 1];
      const vz = mesh.vertices[idx + 2];

      const rx = vx * cyaw + vz * syaw;
      const rz1 = -vx * syaw + vz * cyaw;
      const ry = vy * cpitch - rz1 * spitch;
      const rz = vy * spitch + rz1 * cpitch;

      const denom = Math.max(0.6, 3.1 - rz);
      const scale = focal / denom;
      projX[i] = cx + rx * scale;
      projY[i] = cy - ry * scale;
      rotZ[i] = rz;

      const nx0 = mesh.normals[idx];
      const ny0 = mesh.normals[idx + 1];
      const nz0 = mesh.normals[idx + 2];
      const rnx = nx0 * cyaw + nz0 * syaw;
      const rnz1 = -nx0 * syaw + nz0 * cyaw;
      normX[i] = rnx;
      normY[i] = ny0 * cpitch - rnz1 * spitch;
      normZ[i] = ny0 * spitch + rnz1 * cpitch;
    }

    const triCount = mesh.triangles.length / 3;
    const visibleTris: Array<{ triIdx: number; depth: number }> = [];

    for (let tIdx = 0; tIdx < triCount; tIdx++) {
      const base = tIdx * 3;
      const a = mesh.triangles[base];
      const b = mesh.triangles[base + 1];
      const c = mesh.triangles[base + 2];

      const ax = projX[b] - projX[a];
      const ay = projY[b] - projY[a];
      const bx = projX[c] - projX[a];
      const by = projY[c] - projY[a];
      if (ax * by - ay * bx > 0.5) continue;

      const depth = (rotZ[a] + rotZ[b] + rotZ[c]) / 3;
      visibleTris.push({ triIdx: tIdx, depth });
    }

    visibleTris.sort((u, v) => u.depth - v.depth);

    const keyL: Vec3 = [0.48, 0.54, 0.69];
    const fillL: Vec3 = [-0.66, 0.16, 0.73];
    const rimL: Vec3 = [-0.28, 0.22, -0.93];
    const activeZoneIndex = activeZone ? BODY_ZONE_ORDER.indexOf(activeZone) : -1;

    ctx.lineJoin = 'round';

    for (let i = 0; i < visibleTris.length; i++) {
      const tIdx = visibleTris[i].triIdx;
      const base = tIdx * 3;
      const a = mesh.triangles[base];
      const b = mesh.triangles[base + 1];
      const c = mesh.triangles[base + 2];

      let nx = normX[a] + normX[b] + normX[c];
      let ny = normY[a] + normY[b] + normY[c];
      let nz = normZ[a] + normZ[b] + normZ[c];
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;

      const keyDiff = Math.max(0, nx * keyL[0] + ny * keyL[1] + nz * keyL[2]);
      const fillDiff = Math.max(0, nx * fillL[0] + ny * fillL[1] + nz * fillL[2]);
      const rimDot = Math.max(0, 1 - Math.abs(nz));
      const fresnel = Math.pow(rimDot, 2.35);
      const backRim = Math.max(0, nx * rimL[0] + ny * rimL[1] + nz * rimL[2]);

      const hx = keyL[0];
      const hy = keyL[1];
      const hz = keyL[2] + 1;
      const hLen = Math.hypot(hx, hy, hz) || 1;
      const spec = Math.pow(Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen), 24) * 0.28;

      const isHighlighted = activeZoneIndex >= 0 && mesh.triangleZones[tIdx] === activeZoneIndex;
      const ambient = 0.26;
      const lum = ambient + keyDiff * 0.64 + fillDiff * 0.16;

      let r = clamp(Math.round(lum * 222 + spec * 255 + fresnel * (snapshotMode === 'oldest' ? 118 : 18)), 24, 248);
      let g = clamp(
        Math.round(lum * 230 + spec * 255 + fresnel * (snapshotMode === 'oldest' ? 88 : 128) + backRim * 22),
        34,
        252
      );
      let bl = clamp(
        Math.round(lum * 240 + spec * 255 + fresnel * (snapshotMode === 'oldest' ? 22 : 142) + backRim * 28),
        44,
        255
      );

      if (isHighlighted) {
        r = clamp(Math.round(r * 0.55 + (snapshotMode === 'oldest' ? 112 : 24)), 0, 255);
        g = clamp(Math.round(g * 0.65 + (snapshotMode === 'oldest' ? 78 : 108)), 0, 255);
        bl = clamp(Math.round(bl * 0.68 + (snapshotMode === 'oldest' ? 18 : 114)), 0, 255);
      }

      const color = `rgb(${r},${g},${bl})`;
      ctx.beginPath();
      ctx.moveTo(projX[a], projY[a]);
      ctx.lineTo(projX[b], projY[b]);
      ctx.lineTo(projX[c], projY[c]);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.65;
      ctx.stroke();
    }

    // Glowing 3D Measurement Tape Ring when hovering/clicking a measurement
    if (activeZone && mesh.zoneRings[activeZone]) {
      const ring = mesh.zoneRings[activeZone];
      ctx.save();
      ctx.lineWidth = 2.2;
      ctx.shadowColor = `${accentRgba} 0.9)`;
      ctx.shadowBlur = 8;
      for (let i = 0; i < ring.length - 1; i++) {
        const p1 = projectPoint(rotateYAndPitch(ring[i], yaw, pitch), cx, cy, focal);
        const p2 = projectPoint(rotateYAndPitch(ring[i + 1], yaw, pitch), cx, cy, focal);
        const isFront = (p1.z + p2.z) * 0.5 >= -0.02;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.strokeStyle = isFront ? `${accentRgba} 0.96)` : `${accentRgba} 0.25)`;
        ctx.stroke();
      }
      ctx.restore();
    }

    // Project 3D anchor dots & draw cyan HUD leader lines to left/right callout rails
    const showLeaderLines = w >= 230;
    const drawCalloutSet = (items: CalloutSpec[], side: 'left' | 'right') => {
      if (items.length === 0) return;
      const railPadding = clamp(Math.round(w * 0.022), 4, 10);
      const pillW = clamp(Math.round(w * 0.26), 70, 106);
      const topY = Math.max(24, h * 0.09);
      const bottomY = Math.min(h - 28, h * 0.86);
      const stepY = items.length > 1 ? (bottomY - topY) / (items.length - 1) : 0;

      items.forEach((item, idx) => {
        const anchor3d = mesh.anchors[item.zone];
        const rot = rotateYAndPitch(anchor3d, yaw, pitch);
        const proj = projectPoint(rot, cx, cy, focal);
        const isSelected = activeZone === item.zone;
        const targetY = items.length === 1 ? proj.y : topY + idx * stepY;
        const edgeX = side === 'left' ? railPadding + pillW : w - railPadding - pillW;
        const elbowX = side === 'left' ? edgeX + Math.min(16, w * 0.038) : edgeX - Math.min(16, w * 0.038);

        if (showLeaderLines) {
          ctx!.save();
          ctx!.beginPath();
          ctx!.moveTo(proj.x, proj.y);
          ctx!.lineTo(elbowX, targetY);
          ctx!.lineTo(edgeX, targetY);
          ctx!.strokeStyle = isSelected ? `${accentRgba} 0.98)` : `${accentRgba} 0.52)`;
          ctx!.lineWidth = isSelected ? 1.8 : 1.05;
          ctx!.stroke();
          ctx!.restore();
        }

        ctx!.save();
        ctx!.beginPath();
        ctx!.arc(proj.x, proj.y, isSelected ? 5.5 : 3.4, 0, Math.PI * 2);
        ctx!.fillStyle = `${accentRgba} ${isSelected ? 0.36 : 0.22})`;
        ctx!.fill();
        ctx!.beginPath();
        ctx!.arc(proj.x, proj.y, isSelected ? 2.8 : 2, 0, Math.PI * 2);
        ctx!.fillStyle = accentHex;
        ctx!.fill();
        ctx!.restore();
      });
    };

    drawCalloutSet(leftCallouts, 'left');
    drawCalloutSet(rightCallouts, 'right');
  }, [mesh, yaw, activeZone, stageDims, leftCallouts, rightCallouts, snapshotMode]);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      dragRef.current = { active: true, startX: e.clientX, startYaw: yaw };
      setDragging(true);
      setAutoSpin(false);
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    [yaw]
  );

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    setYaw(dragRef.current.startYaw + dx * 0.012);
  }, []);

  const handlePointerUp = useCallback(() => {
    dragRef.current.active = false;
    setDragging(false);
  }, []);

  const handleSelectCallout = useCallback((item: CalloutSpec) => {
    setActiveZone((prev) => (prev === item.zone ? null : item.zone));
    setAutoSpin(false);
    setYaw(item.preferredAngle);
  }, []);

  const hasComposition =
    activeMeasurements.weightKg != null ||
    activeMeasurements.bodyFatPct != null ||
    activeMeasurements.leanMassKg != null ||
    activeMeasurements.bmi != null;

  const compositionItems = useMemo(() => {
    const useMuscle = (comparison?.muscleMassKg.latest ?? activeMeasurements.muscleMassKg) != null;
    const leanMetric = useMuscle ? comparison?.muscleMassKg : comparison?.leanMassKg;
    const leanShown =
      snapshotMode === 'oldest'
        ? (leanMetric?.oldest ?? leanMetric?.latest ?? activeMeasurements.muscleMassKg ?? activeMeasurements.leanMassKg)
        : (leanMetric?.latest ?? activeMeasurements.muscleMassKg ?? activeMeasurements.leanMassKg);

    const weightShown =
      snapshotMode === 'oldest'
        ? (comparison?.weightKg.oldest ?? comparison?.weightKg.latest ?? activeMeasurements.weightKg)
        : (comparison?.weightKg.latest ?? activeMeasurements.weightKg);

    const bfShown =
      snapshotMode === 'oldest'
        ? (comparison?.bodyFatPct.oldest ?? comparison?.bodyFatPct.latest ?? activeMeasurements.bodyFatPct)
        : (comparison?.bodyFatPct.latest ?? activeMeasurements.bodyFatPct);

    const bmiShown =
      snapshotMode === 'oldest'
        ? (comparison?.bmi.oldest ?? comparison?.bmi.latest ?? activeMeasurements.bmi)
        : (comparison?.bmi.latest ?? activeMeasurements.bmi);

    return [
      {
        key: 'weight',
        label: t('ecosystem.life.body3dWeight', { defaultValue: 'Weight' }),
        value: weightShown != null ? `${weightShown} kg` : '—',
        oldestLabel: comparison?.weightKg.oldest != null ? `${comparison.weightKg.oldest}` : null,
        deltaStr: formatSignedDelta(comparison?.weightKg.delta ?? null, ' kg'),
        deltaColor: deltaToneColor(comparison?.weightKg.delta ?? null, 'neutral'),
        accent: 'var(--color-text-1)',
      },
      {
        key: 'bodyFat',
        label: t('ecosystem.life.body3dFatPct', { defaultValue: 'Body Fat %' }),
        value: bfShown != null ? `${bfShown}%` : '—',
        oldestLabel: comparison?.bodyFatPct.oldest != null ? `${comparison.bodyFatPct.oldest}%` : null,
        deltaStr: formatSignedDelta(comparison?.bodyFatPct.delta ?? null, '%'),
        deltaColor: deltaToneColor(comparison?.bodyFatPct.delta ?? null, 'lower'),
        accent: '#2dd4bf',
      },
      {
        key: 'lean',
        label: useMuscle
          ? t('ecosystem.life.body3dMuscleMass', { defaultValue: 'Muscle Mass' })
          : t('ecosystem.life.body3dLeanMass', { defaultValue: 'Lean Mass' }),
        value: leanShown != null ? `${leanShown} kg` : '—',
        oldestLabel: leanMetric?.oldest != null ? `${leanMetric.oldest}` : null,
        deltaStr: formatSignedDelta(leanMetric?.delta ?? null, ' kg'),
        deltaColor: deltaToneColor(leanMetric?.delta ?? null, 'higher'),
      },
      {
        key: 'bmi',
        label: activeMeasurements.heightCm ? `BMI · ${activeMeasurements.heightCm}cm` : 'BMI',
        value: bmiShown != null ? `${bmiShown}` : '—',
        oldestLabel: comparison?.bmi.oldest != null ? `${comparison.bmi.oldest}` : null,
        deltaStr: formatSignedDelta(comparison?.bmi.delta ?? null, ''),
        deltaColor: deltaToneColor(comparison?.bmi.delta ?? null, 'lower'),
      },
    ];
  }, [activeMeasurements, comparison, snapshotMode, t]);

  const renderCalloutColumn = (items: CalloutSpec[], side: 'left' | 'right') => {
    if (items.length === 0) return null;
    const isLeft = side === 'left';
    return (
      <div
        className='pointer-events-auto absolute top-[6%] bottom-[11%] flex flex-col justify-between z-2'
        style={{
          [isLeft ? 'left' : 'right']: 'clamp(4px, 2%, 10px)',
          width: 'clamp(70px, 26%, 106px)',
        }}
      >
        {items.map((item) => {
          const isSelected = activeZone === item.zone;
          const deltaStr = formatSignedDelta(item.delta, '');
          const dColor = deltaToneColor(item.delta, zonePreference(item.zone));
          return (
            <button
              key={item.zone}
              type='button'
              data-testid={`body-3d-callout-${item.zone}`}
              onMouseEnter={() => setActiveZone(item.zone)}
              onMouseLeave={() => setActiveZone((prev) => (prev === item.zone ? null : prev))}
              onClick={(e) => {
                e.stopPropagation();
                handleSelectCallout(item);
              }}
              className='flex flex-col rounded-md border transition-colors cursor-pointer bg-2/90 backdrop-blur-xs'
              style={{
                padding: 'calc(3px * var(--card-scale, 1)) calc(6px * var(--card-scale, 1))',
                borderColor: isSelected ? '#2dd4bf' : 'var(--color-border-2)',
                boxShadow: isSelected ? '0 0 0 1px rgba(45, 212, 191, 0.35)' : undefined,
                textAlign: isLeft ? 'left' : 'right',
              }}
            >
              <span
                className='uppercase tracking-wide text-t-tertiary truncate leading-tight'
                style={{ fontSize: 'calc(var(--card-sub-size, 10px) * 0.85)' }}
              >
                {item.label}
              </span>
              <span
                className='font-bold text-t-primary tabular-nums truncate leading-tight'
                style={{ fontSize: 'var(--card-body-size, 11.5px)' }}
              >
                {item.value != null ? `${item.value} cm` : '—'}
              </span>
              {deltaStr && (
                <span
                  data-testid={`body-3d-delta-${item.zone}`}
                  className='font-semibold tabular-nums truncate leading-tight'
                  style={{
                    fontSize: 'calc(var(--card-sub-size, 10px) * 0.88)',
                    color: dColor,
                  }}
                >
                  {deltaStr} cm
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <MetricCardShell
      title={t('ecosystem.life.body3dTitle', { defaultValue: '3D Body Scan' })}
      icon={<Sport size={15} />}
      timeframe={timeframe}
      onCycleTimeframe={onCycleTimeframe}
      headerExtra={
        <div className='flex items-center gap-1'>
          <Button
            size='mini'
            type={Math.abs(yaw) < 0.45 && !autoSpin ? 'primary' : 'secondary'}
            data-testid='body-3d-view-front'
            onClick={() => {
              setAutoSpin(false);
              setYaw(0.2);
            }}
          >
            {t('ecosystem.life.body3dFront', { defaultValue: 'Front' })}
          </Button>
          <Button
            size='mini'
            type={Math.abs(Math.abs(yaw) - Math.PI) < 0.55 && !autoSpin ? 'primary' : 'secondary'}
            data-testid='body-3d-view-back'
            onClick={() => {
              setAutoSpin(false);
              setYaw(Math.PI - 0.18);
            }}
          >
            {t('ecosystem.life.body3dBack', { defaultValue: 'Back' })}
          </Button>
          <Button
            size='mini'
            type={autoSpin ? 'primary' : 'secondary'}
            data-testid='body-3d-view-spin'
            icon={<Refresh size={11} />}
            aria-label={t('ecosystem.life.body3dToggleSpin', { defaultValue: 'Toggle 360 rotation' })}
            onClick={() => setAutoSpin((v) => !v)}
          >
            360°
          </Button>
        </div>
      }
      provenance={{
        sourceLabel,
        status: hasComposition || callouts.some((c) => c.value != null) ? 'live' : 'unconnected',
        freshnessLabel:
          comparison?.oldestDateKey && comparison?.latestDateKey
            ? `${comparison.oldestDateKey} → ${comparison.latestDateKey}`
            : updatedDateKey
              ? `Scan ${updatedDateKey}`
              : 'Drag figure to rotate 360°',
      }}
    >
      <div
        className='flex flex-col flex-1 min-h-0 overflow-hidden'
        style={{ gap: 'var(--card-gap, 7px)' }}
        data-testid='body-figure-3d-card'
        data-orientation='portrait'
        data-timeframe={timeframe ?? 'all'}
        data-oldest-date={comparison?.oldestDateKey ?? ''}
      >
        {/* Oldest vs Latest Comparison Header Bar */}
        {(hasComparisonHistory || timeframe) && (
          <div
            className='flex items-center justify-between gap-2 rounded-lg bg-2 border border-b-light shrink-0'
            style={{
              padding: 'calc(4px * var(--card-scale, 1)) calc(8px * var(--card-scale, 1))',
            }}
            data-testid='body-3d-comparison-bar'
          >
            <span className='text-t-secondary tabular-nums truncate' style={{ fontSize: 'var(--card-sub-size, 10px)' }}>
              {comparison?.oldestDateKey && comparison?.latestDateKey
                ? comparison.oldestDateKey === comparison.latestDateKey
                  ? `${timeframe ? `${timeframe} · ` : ''}No change since ${comparison.latestDateKey}`
                  : `${timeframe ? `${timeframe}: ` : ''}${comparison.oldestDateKey} → ${comparison.latestDateKey}`
                : `${timeframe ? `${timeframe} · ` : ''}Latest scan`}
            </span>
            {hasComparisonHistory && (
              <div className='flex items-center gap-1 shrink-0'>
                <Button
                  size='mini'
                  type={snapshotMode === 'oldest' ? 'primary' : 'secondary'}
                  data-testid='body-3d-mode-oldest'
                  onClick={() => setSnapshotMode('oldest')}
                >
                  {t('ecosystem.life.body3dOldest', { defaultValue: 'Oldest' })}
                </Button>
                <Button
                  size='mini'
                  type={snapshotMode === 'latest' ? 'primary' : 'secondary'}
                  data-testid='body-3d-mode-latest'
                  onClick={() => setSnapshotMode('latest')}
                >
                  {t('ecosystem.life.body3dLatest', { defaultValue: 'Latest' })}
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Portrait Interactive 3D Sculpted Mannequin Stage + Anchored HUD Callouts */}
        <div
          ref={stageRef}
          role='img'
          aria-label={`Interactive portrait 3D body figure: weight ${activeMeasurements.weightKg ?? 'unknown'} kg, body fat ${activeMeasurements.bodyFatPct ?? 'unknown'} percent`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className='relative w-full flex-1 min-h-0 rounded-xl border border-b-light overflow-hidden select-none mx-auto'
          style={{
            minHeight: cardSize.isHeightConstrained ? 150 : 370,
            aspectRatio: cardSize.isHeightConstrained ? undefined : '3 / 4',
            maxHeight: cardSize.isHeightConstrained ? '100%' : 560,
            background:
              snapshotMode === 'oldest'
                ? 'radial-gradient(ellipse at 50% 42%, rgba(245, 158, 11, 0.13) 0%, var(--color-bg-2) 72%)'
                : 'radial-gradient(ellipse at 50% 42%, rgba(20, 184, 166, 0.13) 0%, var(--color-bg-2) 72%)',
            cursor: dragging ? 'grabbing' : 'grab',
            touchAction: 'none',
          }}
        >
          <canvas ref={canvasRef} className='block w-full h-full pointer-events-none' />

          {renderCalloutColumn(leftCallouts, 'left')}
          {renderCalloutColumn(rightCallouts, 'right')}

          {/* Active zone oldest → latest breakdown pill or subtle spin hint */}
          {cardSize.tier !== 'xs' && (
            <div className='pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 max-w-[92%]'>
              <Tag size='small' bordered={false} className='!opacity-90 truncate'>
                {activeCallout
                  ? activeCallout.oldest != null && activeCallout.delta != null
                    ? `${activeCallout.label}: ${activeCallout.oldest} → ${activeCallout.value} cm (${formatSignedDelta(activeCallout.delta, ' cm')})`
                    : `${activeCallout.label.toUpperCase()} · ${activeCallout.value ?? '—'} cm`
                  : snapshotMode === 'oldest'
                    ? t('ecosystem.life.body3dViewingOldest', {
                        defaultValue: 'Viewing Oldest Baseline · Drag to spin',
                      })
                    : t('ecosystem.life.body3dDragHint', { defaultValue: 'Drag to spin 3D' })}
              </Tag>
            </div>
          )}
        </div>

        {/* Portrait 2x2 Hero Composition Comparison Grid: Weight, Body Fat %, Muscle/Lean Mass & BMI */}
        <div
          className='grid grid-cols-2 shrink-0'
          style={{ gap: 'calc(6px * var(--card-scale, 1))' }}
          data-testid='body-3d-composition-bar'
        >
          {compositionItems.map((item) => (
            <div
              key={item.key}
              data-testid={`body-3d-comp-${item.key}`}
              className='rounded-lg bg-2 border border-b-light flex flex-col justify-center min-w-0'
              style={{
                padding: 'calc(5px * var(--card-scale, 1)) calc(8px * var(--card-scale, 1))',
              }}
            >
              <div className='flex items-center justify-between gap-1'>
                <span className='text-t-tertiary truncate' style={{ fontSize: 'var(--card-sub-size, 10px)' }}>
                  {item.label}
                </span>
                {item.deltaStr && (
                  <span
                    data-testid={`body-3d-comp-delta-${item.key}`}
                    className='font-semibold tabular-nums shrink-0'
                    style={{
                      fontSize: 'calc(var(--card-sub-size, 10px) * 0.94)',
                      color: item.deltaColor,
                    }}
                  >
                    {item.deltaStr}
                  </span>
                )}
              </div>
              <div className='flex items-baseline justify-between gap-1'>
                <span
                  className='font-bold tabular-nums truncate leading-tight'
                  style={{
                    fontSize: 'var(--card-title-size, 13.5px)',
                    color: item.accent ?? 'var(--color-text-1)',
                  }}
                >
                  {item.value}
                </span>
                {item.oldestLabel && (
                  <span
                    className='text-t-tertiary tabular-nums shrink-0'
                    style={{ fontSize: 'calc(var(--card-sub-size, 10px) * 0.85)' }}
                  >
                    was {item.oldestLabel}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </MetricCardShell>
  );
};
