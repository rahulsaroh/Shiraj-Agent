/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Dropdown, Empty, InputNumber, Menu, Radio, Tag, Tooltip } from '@arco-design/web-react';
import { Cpu, Cup, Fire, Heart, Moon, Play, Pause, Refresh, Sport } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import {
  buildRollingWeeksHeatmap,
  buildYearInPixelsGrid,
  type MountainClimbHabitStatus,
  type ReadinessScoreResult,
  type RollingWeeksHeatmap,
} from '@/common/ecosystem';
import type { EcoHealthDailyLog, EcoStepsDaily } from '@/common/ecosystem/types';
import { ActivityHeatmap } from '../charts/ActivityHeatmap';
import { buildBodyComparisonSummary, formatSignedDelta } from '../charts/body3dGeometry';
import { BodyFigure3DCard } from '../charts/BodyFigure3DCard';
import { CardSizeReader } from '../charts/cardSizeContext';
import { DualOverlayChart } from '../charts/DualOverlayChart';
import { ECOSYSTEM_PALETTE_VARS } from '../charts/echartsSetup';
import { MetricCardShell, type MetricTimeframe } from '../charts/MetricCardShell';
import { PaceVelocityGauge } from '../charts/PaceVelocityGauge';
import {
  filterRecordsByTimeframe,
  getTimeframeCutoffDateKey,
  timeframeDisplayLabel,
  timeframeLongLabel,
} from '../charts/timeframeUtils';
import { useLifeHealthDashboard } from '../store';
import { useLifeLayoutStore } from '../store/useLifeLayoutStore';
import hubStyles from '../EcosystemHub.module.css';
import {
  createHealthCanvasPreset,
  getHealthCardMeta,
  HEALTH_CANVAS_LAYOUT_STORAGE_KEY,
  reconcileHealthCanvasLayout,
  reorderHealthCards,
  type HealthCanvasLayoutConfig,
  type HealthCanvasPresetId,
  type HealthCardId,
} from './lifeHealthCanvasLayout';
import { ResizableHealthCard } from './ResizableHealthCard';
import canvasStyles from './LifeHealthCanvas.module.css';

type BodyCompositionPoint = {
  dateKey: string;
  weightKg: number | null;
  bodyFatPct: number | null;
  bmi: number | null;
  leanMassKg: number | null;
  muscleMassKg: number | null;
  fatMassKg: number | null;
  subcutaneousFatPct?: number | null;
  visceralFat?: number | null;
  bodyWaterPct?: number | null;
  boneMassKg?: number | null;
  source?: string;
};

type GymMentorMuscleRecovery = {
  muscle: string;
  fatiguePct: number;
  recoveryPct: number;
  status: 'recovered' | 'recovering' | 'fatigued';
  lastTrainedAt: string;
  hoursSinceTrained: number;
  setsLast7d: number;
};

type GymMentorBodyMeasurement = {
  dateKey: string;
  weightKg?: number | null;
  bodyFatPct?: number | null;
  bmi?: number | null;
  leanMassKg?: number | null;
  muscleMassKg?: number | null;
  visceralFat?: number | null;
  neckCm?: number | null;
  chestCm?: number | null;
  shouldersCm?: number | null;
  armLeftCm?: number | null;
  armRightCm?: number | null;
  forearmLeftCm?: number | null;
  forearmRightCm?: number | null;
  waistCm?: number | null;
  waistNavalCm?: number | null;
  hipsCm?: number | null;
  thighLeftCm?: number | null;
  thighRightCm?: number | null;
  calfLeftCm?: number | null;
  calfRightCm?: number | null;
};

type GymMentorWorkoutRecord = {
  syncId: string;
  dateKey: string;
  workoutName: string;
  kind: string;
  durationMinutes: number;
  totalExercises: number;
  totalSets: number;
  totalVolumeKg: number;
  caloriesBurned?: number | null;
  avgHr?: number | null;
  peakHr?: number | null;
  exercises?: Array<{
    exerciseName: string;
    primaryMuscle?: string;
    setsCount: number;
    totalReps: number;
    maxWeightKg: number;
    volumeKg: number;
    hasPr?: boolean;
  }>;
};

type GymMentorSnapshotShape = {
  source: string;
  planName?: string | null;
  updatedAt?: string | null;
  summary: {
    workouts7d: number;
    workouts30d: number;
    totalSets30d: number;
    totalVolume30dKg: number;
    avgRecoveryPct: number;
    totalWorkoutsSynced: number;
    totalMeasurements: number;
    latestWeightKg?: number | null;
    latestBodyFatPct?: number | null;
    latestBmi?: number | null;
    latestLeanMassKg?: number | null;
  };
  muscleRecovery: GymMentorMuscleRecovery[];
  bodyMeasurements: GymMentorBodyMeasurement[];
  dailyTraining: Array<{
    dateKey: string;
    workoutsCount: number;
    exercisesCount: number;
    setsCount: number;
    volumeKg: number;
    durationMinutes: number;
    caloriesBurned?: number;
    avgHr?: number | null;
  }>;
  recentWorkouts: GymMentorWorkoutRecord[];
  topPrs: Array<{
    exerciseName: string;
    primaryMuscle?: string;
    bestWeightKg: number;
    bestReps: number;
    bestSetVolumeKg: number;
    dateKey: string;
  }>;
};

type LifeHealthPayloadShape = {
  dateKey: string;
  todayHealth: EcoHealthDailyLog | null;
  todaySteps: EcoStepsDaily | null;
  readiness: ReadinessScoreResult;
  habits: MountainClimbHabitStatus[];
  heatmap38w: RollingWeeksHeatmap;
  recentWorkoutsCount7d: number;
  recentDays?: Array<{
    dateKey: string;
    steps: number;
    exerciseMinutes: number;
    activeCalories: number;
    totalCalories?: number;
    heartPoints?: number;
    sleepHours: number | null;
    weightKg?: number | null;
    bodyFatPct?: number | null;
    bmi?: number | null;
    leanMassKg?: number | null;
    muscleMassKg?: number | null;
    fatMassKg?: number | null;
    restingHr?: number | null;
    avgHr?: number | null;
    maxHr?: number | null;
    hrvMs?: number | null;
  }>;
  bodyCompositionHistory?: BodyCompositionPoint[];
  recentWorkouts?: Array<{
    id: string;
    dateKey: string;
    workoutName: string;
    kind: string;
    durationMinutes: number;
    calories: number | null;
    distanceKm: number | null;
    avgHr: number | null;
    source: string;
  }>;
  latestBiometrics?: {
    steps7dTotal: number;
    steps30dTotal: number;
    avgSteps7d: number;
    activeMinutes7dTotal: number;
    activeCalories7dTotal: number;
    totalCalories7dTotal?: number;
    avgSleepHours?: number | null;
    lastSleepHours: number | null;
    lastSleepDateKey: string | null;
    heightCm?: number | null;
    weightKg: number | null;
    weightDateKey: string | null;
    bodyFatPct: number | null;
    bmi?: number | null;
    leanMassKg?: number | null;
    muscleMassKg?: number | null;
    fatMassKg?: number | null;
    visceralFat?: number | null;
    bodyWaterPct?: number | null;
    restingHr: number | null;
    avgHr?: number | null;
    maxHr?: number | null;
    hrvMs: number | null;
    totalSyncedDays: number;
    lastSyncedAt: number | null;
  };
  gymMentor?: GymMentorSnapshotShape | null;
};

const MOOD_LEVELS = [
  { score: 1, label: 'Low' },
  { score: 2, label: 'Tired' },
  { score: 3, label: 'Steady' },
  { score: 4, label: 'Good' },
  { score: 5, label: 'Peak' },
];

const AI_SPECIALISTS = [
  {
    id: 'coach',
    role: 'Coach',
    focus: 'Progressive overload, Gym Mentor volume & step pacing',
    status: 'Ready',
  },
  {
    id: 'recovery',
    role: 'Recovery',
    focus: 'Sleep debt, DOMS recovery, HRV/readiness guardrails & mobility reset',
    status: 'Monitoring',
  },
  {
    id: 'mindset',
    role: 'Mindset',
    focus: 'Mood journal patterns, 4-7-8 reset & shame-free consistency',
    status: 'Active',
  },
];

type BreathPhase = { label: string; seconds: number };
const BREATH_CYCLE: BreathPhase[] = [
  { label: 'Inhale gently', seconds: 4 },
  { label: 'Hold softly', seconds: 7 },
  { label: 'Exhale slowly', seconds: 8 },
];

export const LifeHealthDashboard: React.FC = () => {
  const { t } = useTranslation();
  const { dashboard, recordDailyCheckin, syncHealthFiles } = useLifeHealthDashboard();
  const { layout: lifeLayout, applyCommand: applyLifeCommand } = useLifeLayoutStore();
  const payload = dashboard.data as LifeHealthPayloadShape | null;

  const timeframe: MetricTimeframe = lifeLayout.timeframe;
  const setTimeframe = useCallback(
    (next: MetricTimeframe) => {
      applyLifeCommand({ op: 'set_timeframe', timeframe: next }, 'user');
    },
    [applyLifeCommand]
  );
  const tfLabel = timeframeDisplayLabel(timeframe);
  const tfLongLabel = timeframeLongLabel(timeframe);
  const [heatmapView, setHeatmapView] = useState<'weeks' | 'pixels'>('weeks');
  const [moodScore, setMoodScore] = useState<number>(payload?.todayHealth?.moodScore ?? 4);
  const [energyScore, setEnergyScore] = useState<number>(payload?.todayHealth?.energyScore ?? 4);
  const [sleepHours, setSleepHours] = useState<number>(payload?.todayHealth?.sleepHours ?? 7.5);
  const [waterGlasses, setWaterGlasses] = useState<number>(payload?.todayHealth?.waterGlasses ?? 4);
  const [prescriptionApplied, setPrescriptionApplied] = useState<boolean>(false);
  const [savingCheckin, setSavingCheckin] = useState<boolean>(false);
  const [syncingHealth, setSyncingHealth] = useState<boolean>(false);

  // 4-7-8 Breathing Reset Pacer
  const [breathingActive, setBreathingActive] = useState<boolean>(false);
  const [breathStepIdx, setBreathStepIdx] = useState<number>(0);
  const [breathCountdown, setBreathCountdown] = useState<number>(BREATH_CYCLE[0].seconds);

  // Full-canvas resizable/reorderable Health Cards layout state
  const [canvasLayout, setCanvasLayout] = useState<HealthCanvasLayoutConfig>(() => {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(HEALTH_CANVAS_LAYOUT_STORAGE_KEY);
        if (raw) {
          return reconcileHealthCanvasLayout(JSON.parse(raw) as Partial<HealthCanvasLayoutConfig>);
        }
      }
    } catch {
      // Ignore malformed storage
    }
    return createHealthCanvasPreset('balanced');
  });
  const [activePreset, setActivePreset] = useState<HealthCanvasPresetId>('balanced');
  const [draggedCardId, setDraggedCardId] = useState<HealthCardId | null>(null);
  const [dropTargetCardId, setDropTargetCardId] = useState<HealthCardId | null>(null);

  const persistCanvasLayout = useCallback((next: HealthCanvasLayoutConfig) => {
    const serialized = JSON.stringify(next);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(HEALTH_CANVAS_LAYOUT_STORAGE_KEY, serialized);
      }
    } catch {
      // Ignore storage quota errors
    }
    try {
      void ipcBridge?.org?.saveData?.(HEALTH_CANVAS_LAYOUT_STORAGE_KEY, serialized)?.catch(() => {});
    } catch {
      // Non-fatal in headless tests
    }
  }, []);

  useEffect(() => {
    let active = true;
    try {
      const loader = ipcBridge?.org?.loadData;
      if (typeof loader !== 'function') return;
      void loader(HEALTH_CANVAS_LAYOUT_STORAGE_KEY)
        .then((raw) => {
          if (!active || !raw) return;
          const parsed = JSON.parse(raw) as Partial<HealthCanvasLayoutConfig>;
          setCanvasLayout(reconcileHealthCanvasLayout(parsed));
        })
        .catch(() => {});
    } catch {
      // Ignore when IPC bridge is mocked without org.loadData
    }
    return () => {
      active = false;
    };
  }, []);

  const updateCanvasLayout = useCallback(
    (updater: (prev: HealthCanvasLayoutConfig) => HealthCanvasLayoutConfig) => {
      setCanvasLayout((prev) => {
        const next = updater(prev);
        persistCanvasLayout(next);
        return next;
      });
    },
    [persistCanvasLayout]
  );

  const handleResizeCard = useCallback(
    (id: HealthCardId, next: { colSpan?: number; heightPx?: number | null }) => {
      updateCanvasLayout((prev) => ({
        ...prev,
        updatedAt: Date.now(),
        cards: prev.cards.map((card) => {
          if (card.id !== id) return card;
          const updated = { ...card };
          if (typeof next.colSpan === 'number') updated.colSpan = next.colSpan;
          if (next.heightPx === null) delete updated.heightPx;
          else if (typeof next.heightPx === 'number') updated.heightPx = next.heightPx;
          return updated;
        }),
      }));
    },
    [updateCanvasLayout]
  );

  const handleToggleCollapseCard = useCallback(
    (id: HealthCardId) => {
      updateCanvasLayout((prev) => ({
        ...prev,
        updatedAt: Date.now(),
        cards: prev.cards.map((card) => (card.id === id ? { ...card, collapsed: !card.collapsed } : card)),
      }));
    },
    [updateCanvasLayout]
  );

  const handleHideCard = useCallback(
    (id: HealthCardId) => {
      updateCanvasLayout((prev) => ({
        ...prev,
        updatedAt: Date.now(),
        cards: prev.cards.map((card) => (card.id === id ? { ...card, visible: false } : card)),
      }));
    },
    [updateCanvasLayout]
  );

  const handleShowCard = useCallback(
    (id: HealthCardId) => {
      updateCanvasLayout((prev) => ({
        ...prev,
        updatedAt: Date.now(),
        cards: prev.cards.map((card) => (card.id === id ? { ...card, visible: true, collapsed: false } : card)),
      }));
    },
    [updateCanvasLayout]
  );

  const handleDropCard = useCallback(
    (targetId: HealthCardId) => {
      if (draggedCardId && draggedCardId !== targetId) {
        updateCanvasLayout((prev) => ({
          ...prev,
          updatedAt: Date.now(),
          cards: reorderHealthCards(prev.cards, draggedCardId, targetId),
        }));
      }
      setDraggedCardId(null);
      setDropTargetCardId(null);
    },
    [draggedCardId, updateCanvasLayout]
  );

  const handleApplyPreset = useCallback(
    (preset: HealthCanvasPresetId) => {
      setActivePreset(preset);
      const next = createHealthCanvasPreset(preset);
      setCanvasLayout(next);
      persistCanvasLayout(next);
    },
    [persistCanvasLayout]
  );

  useEffect(() => {
    if (payload?.todayHealth) {
      if (payload.todayHealth.moodScore != null) setMoodScore(payload.todayHealth.moodScore);
      if (payload.todayHealth.energyScore != null) setEnergyScore(payload.todayHealth.energyScore);
      if (payload.todayHealth.sleepHours != null) setSleepHours(payload.todayHealth.sleepHours);
      setWaterGlasses(payload.todayHealth.waterGlasses);
    }
  }, [payload?.todayHealth]);

  useEffect(() => {
    if (!breathingActive) return;
    const timer = setInterval(() => {
      setBreathCountdown((prev) => {
        if (prev > 1) return prev - 1;
        setBreathStepIdx((idx) => {
          const nextIdx = (idx + 1) % BREATH_CYCLE.length;
          setBreathCountdown(BREATH_CYCLE[nextIdx].seconds);
          return nextIdx;
        });
        return 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [breathingActive]);

  const readiness: ReadinessScoreResult = payload?.readiness ?? {
    score: 72,
    band: 'ready',
    factors: { sleepPct: 78, movementPct: 74, moodEnergyPct: 70, habitsPct: 72 },
    summary: 'Aim for a focused 45m strength session and 8,000+ steps today.',
  };

  const todaySteps = payload?.todaySteps?.steps ?? payload?.todayHealth?.steps ?? 0;
  const stepsGoal = Math.max(1, payload?.todaySteps?.goalSteps ?? 8000);
  const exerciseMinutes = payload?.todayHealth?.exerciseMinutes ?? 0;

  const referenceDateKey = payload?.dateKey ?? null;

  // Build graded daily activity map (habits + exercise intensity + step goal progress)
  const activityValuesByDate = useMemo(() => {
    const map: Record<string, number> = {};
    for (const cell of payload?.heatmap38w?.cells ?? []) {
      if (cell.value > 0) map[cell.dateKey] = cell.value;
    }
    for (const d of payload?.recentDays ?? []) {
      let score = 0;
      if (d.exerciseMinutes >= 45) score += 3;
      else if (d.exerciseMinutes >= 25) score += 2;
      else if (d.exerciseMinutes > 0) score += 1;
      if (d.steps >= 10000) score += 3;
      else if (d.steps >= 7000) score += 2;
      else if (d.steps >= 3500) score += 1;
      if (score > 0) {
        map[d.dateKey] = Math.max(map[d.dateKey] ?? 0, score);
      }
    }
    return map;
  }, [payload?.heatmap38w?.cells, payload?.recentDays]);

  // Consistency heatmap dynamically scoped to the active timeframe (7d / 30d / 90d / 2027)
  const timeframeHeatmap = useMemo<RollingWeeksHeatmap | null>(() => {
    const anchor = referenceDateKey ?? payload?.heatmap38w?.endDateKey ?? null;
    if (!anchor) return payload?.heatmap38w ?? null;
    if (timeframe === '7d') return buildRollingWeeksHeatmap(activityValuesByDate, 1, anchor, 7);
    if (timeframe === '30d') return buildRollingWeeksHeatmap(activityValuesByDate, 5, anchor, 30);
    if (timeframe === '90d') return buildRollingWeeksHeatmap(activityValuesByDate, 13, anchor, 90);
    return buildRollingWeeksHeatmap(activityValuesByDate, 38, anchor);
  }, [activityValuesByDate, timeframe, referenceDateKey, payload?.heatmap38w]);

  const yearPixelsGrid = useMemo(() => {
    const year = Number((payload?.dateKey ?? '2027-01-01').slice(0, 4)) || 2027;
    const dailyValues: Record<string, number> = { ...activityValuesByDate };
    if (payload?.dateKey && moodScore) {
      dailyValues[payload.dateKey] = Math.max(dailyValues[payload.dateKey] ?? 0, moodScore);
    }
    return buildYearInPixelsGrid(dailyValues, year);
  }, [payload?.dateKey, activityValuesByDate, moodScore]);

  // All daily telemetry filtered to the active global timeframe (7d / 30d / 90d / 2027)
  const windowDays = useMemo(
    () => filterRecordsByTimeframe(payload?.recentDays ?? [], timeframe, referenceDateKey),
    [payload?.recentDays, timeframe, referenceDateKey]
  );

  // Real synced daily telemetry series (no synthetic flat fallback)
  const dailySeries = useMemo(() => {
    if (windowDays.length > 0) {
      return {
        labels: windowDays.map((d) => (windowDays.length > 45 ? d.dateKey.slice(2, 7) : d.dateKey.slice(5))),
        minutes: windowDays.map((d) => Math.round(d.exerciseMinutes)),
        steps: windowDays.map((d) => d.steps),
        activeCalories: windowDays.map((d) => Math.round(d.activeCalories)),
        totalCalories: windowDays.map((d) => Math.round(d.totalCalories ?? d.activeCalories)),
        heartPoints: windowDays.map((d) => Number(d.heartPoints ?? 0)),
        restingHr: windowDays.map((d) => (d.restingHr && d.restingHr > 0 ? Math.round(d.restingHr) : null)),
        avgHr: windowDays.map((d) => (d.avgHr && d.avgHr > 0 ? Math.round(d.avgHr) : null)),
        maxHr: windowDays.map((d) => (d.maxHr && d.maxHr > 0 ? Math.round(d.maxHr) : null)),
      };
    }
    if (payload?.todayHealth || payload?.todaySteps) {
      return {
        labels: [(payload?.dateKey ?? 'Today').slice(5)],
        minutes: [Math.round(exerciseMinutes)],
        steps: [todaySteps],
        activeCalories: [Math.round(payload?.todayHealth?.activeCalories ?? 0)],
        totalCalories: [Math.round(payload?.todayHealth?.activeCalories ?? 0)],
        heartPoints: [0],
        restingHr: [payload?.todayHealth?.restingHr ?? null],
        avgHr: [payload?.todayHealth?.restingHr ?? null],
        maxHr: [null],
      };
    }
    return {
      labels: [],
      minutes: [],
      steps: [],
      activeCalories: [],
      totalCalories: [],
      heartPoints: [],
      restingHr: [],
      avgHr: [],
      maxHr: [],
    };
  }, [windowDays, payload?.dateKey, payload?.todayHealth, payload?.todaySteps, exerciseMinutes, todaySteps]);

  // Dedicated sleep series filtered to active timeframe
  const sleepSeries = useMemo(() => {
    const logged = windowDays.filter((d) => d.sleepHours != null && d.sleepHours > 0);
    if (logged.length > 0) {
      return {
        labels: logged.map((d) => d.dateKey.slice(5)),
        hours: logged.map((d) => Number(d.sleepHours ?? 0)),
      };
    }
    if (payload?.todayHealth?.sleepHours) {
      return {
        labels: [(payload?.dateKey ?? 'Today').slice(5)],
        hours: [Number(payload.todayHealth.sleepHours)],
      };
    }
    return { labels: [], hours: [] };
  }, [windowDays, payload?.todayHealth, payload?.dateKey]);

  const hasBpmData = useMemo(
    () => dailySeries.avgHr.some((v) => v != null) || dailySeries.restingHr.some((v) => v != null),
    [dailySeries.avgHr, dailySeries.restingHr]
  );

  // Body Composition Series strictly scoped to active timeframe
  // (includes 1 prior baseline point ONLY when exactly 1 weigh-in fell inside the window so a trend line can connect)
  const windowBodyCompHistory = useMemo(() => {
    const all = payload?.bodyCompositionHistory ?? [];
    if (all.length === 0) return [];
    if (timeframe === '2027') return all;
    const cutoff = getTimeframeCutoffDateKey(timeframe, referenceDateKey);
    if (!cutoff) return all;
    const inWin = all.filter((p) => p.dateKey.slice(0, 10) >= cutoff);
    if (inWin.length >= 2) return inWin;
    if (inWin.length === 1) {
      const prior = all.filter((p) => p.dateKey.slice(0, 10) < cutoff);
      return prior.length > 0 ? [prior[prior.length - 1], inWin[0]] : inWin;
    }
    return [all[all.length - 1]];
  }, [payload?.bodyCompositionHistory, timeframe, referenceDateKey]);

  const bodyCompSeries = useMemo(() => {
    if (windowBodyCompHistory.length === 0) {
      return {
        labels: [],
        weightKg: [] as Array<number | null>,
        leanMassKg: [] as Array<number | null>,
        muscleMassKg: [] as Array<number | null>,
        bodyFatPct: [] as Array<number | null>,
        bmi: [] as Array<number | null>,
        fatMassKg: [] as Array<number | null>,
        visceralFat: [] as Array<number | null>,
      };
    }
    return {
      labels: windowBodyCompHistory.map((p) =>
        windowBodyCompHistory.length > 24 ? p.dateKey.slice(2, 7) : p.dateKey.slice(5)
      ),
      weightKg: windowBodyCompHistory.map((p) => p.weightKg ?? null),
      leanMassKg: windowBodyCompHistory.map((p) => p.leanMassKg ?? null),
      muscleMassKg: windowBodyCompHistory.map((p) => p.muscleMassKg ?? null),
      bodyFatPct: windowBodyCompHistory.map((p) => p.bodyFatPct ?? null),
      bmi: windowBodyCompHistory.map((p) => p.bmi ?? null),
      fatMassKg: windowBodyCompHistory.map((p) => p.fatMassKg ?? null),
      visceralFat: windowBodyCompHistory.map((p) => p.visceralFat ?? null),
    };
  }, [windowBodyCompHistory]);

  const gymMentor = payload?.gymMentor ?? null;

  // Gym Mentor daily volume & exercises done series filtered to active timeframe
  const windowGymDaily = useMemo(
    () => filterRecordsByTimeframe(gymMentor?.dailyTraining ?? [], timeframe, referenceDateKey),
    [gymMentor?.dailyTraining, timeframe, referenceDateKey]
  );

  const gymTrainingSeries = useMemo(() => {
    if (windowGymDaily.length === 0) return { labels: [], volumeKg: [], sets: [], exercises: [] };
    return {
      labels: windowGymDaily.map((r) => r.dateKey.slice(5)),
      volumeKg: windowGymDaily.map((r) => Math.round(r.volumeKg)),
      sets: windowGymDaily.map((r) => r.setsCount),
      exercises: windowGymDaily.map((r) => r.exercisesCount),
    };
  }, [windowGymDaily]);

  const windowGymWorkouts = useMemo(
    () => filterRecordsByTimeframe(gymMentor?.recentWorkouts ?? [], timeframe, referenceDateKey),
    [gymMentor?.recentWorkouts, timeframe, referenceDateKey]
  );

  const windowGymTotals = useMemo(() => {
    if (windowGymDaily.length > 0) {
      return {
        sessions: windowGymDaily.reduce((sum, r) => sum + Math.max(1, r.workoutsCount), 0),
        volumeKg: Math.round(windowGymDaily.reduce((sum, r) => sum + r.volumeKg, 0)),
      };
    }
    if (windowGymWorkouts.length > 0) {
      return {
        sessions: windowGymWorkouts.length,
        volumeKg: Math.round(windowGymWorkouts.reduce((sum, w) => sum + w.totalVolumeKg, 0)),
      };
    }
    return {
      sessions: timeframe === '7d' ? (gymMentor?.summary.workouts7d ?? 0) : (gymMentor?.summary.workouts30d ?? 0),
      volumeKg: Math.round(gymMentor?.summary.totalVolume30dKg ?? 0),
    };
  }, [windowGymDaily, windowGymWorkouts, gymMentor?.summary, timeframe]);

  // Gym Mentor tape body measurements trend series strictly scoped to active timeframe
  const windowTapeRows = useMemo(() => {
    const withTape = (gymMentor?.bodyMeasurements ?? []).filter(
      (m) => m.chestCm != null || m.waistCm != null || m.shouldersCm != null || m.armRightCm != null
    );
    if (withTape.length === 0) return [];
    if (timeframe === '2027') return withTape;
    const cutoff = getTimeframeCutoffDateKey(timeframe, referenceDateKey);
    if (!cutoff) return withTape;
    const inWin = withTape.filter((m) => m.dateKey.slice(0, 10) >= cutoff);
    if (inWin.length >= 2) return inWin;
    if (inWin.length === 1) {
      const prior = withTape.filter((m) => m.dateKey.slice(0, 10) < cutoff);
      return prior.length > 0 ? [prior[prior.length - 1], inWin[0]] : inWin;
    }
    return [withTape[withTape.length - 1]];
  }, [gymMentor?.bodyMeasurements, timeframe, referenceDateKey]);

  const windowTopPrs = useMemo(
    () => filterRecordsByTimeframe(gymMentor?.topPrs ?? [], timeframe, referenceDateKey),
    [gymMentor?.topPrs, timeframe, referenceDateKey]
  );

  const tapeSeries = useMemo(() => {
    if (windowTapeRows.length === 0) {
      return {
        labels: [],
        shoulders: [] as Array<number | null>,
        chest: [] as Array<number | null>,
        waist: [] as Array<number | null>,
        bicep: [] as Array<number | null>,
        thigh: [] as Array<number | null>,
      };
    }
    return {
      labels: windowTapeRows.map((r) => r.dateKey.slice(5)),
      shoulders: windowTapeRows.map((r) => r.shouldersCm ?? null),
      chest: windowTapeRows.map((r) => r.chestCm ?? null),
      waist: windowTapeRows.map((r) => r.waistCm ?? null),
      bicep: windowTapeRows.map((r) => r.armRightCm ?? r.armLeftCm ?? null),
      thigh: windowTapeRows.map((r) => r.thighRightCm ?? r.thighLeftCm ?? null),
    };
  }, [windowTapeRows]);

  const latestTape = useMemo(() => {
    const rows = gymMentor?.bodyMeasurements ?? [];
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const m = rows[i];
      if (m.chestCm != null || m.waistCm != null || m.shouldersCm != null || m.armRightCm != null) {
        return m;
      }
    }
    return null;
  }, [gymMentor?.bodyMeasurements]);

  const biometrics = payload?.latestBiometrics;
  const recentWorkouts = useMemo(
    () => filterRecordsByTimeframe(payload?.recentWorkouts ?? [], timeframe, referenceDateKey),
    [payload?.recentWorkouts, timeframe, referenceDateKey]
  );
  const recentTableDays = useMemo(() => windowDays.toReversed(), [windowDays]);

  const body3dMeasurements = useMemo(
    () => ({
      heightCm: biometrics?.heightCm ?? null,
      weightKg: biometrics?.weightKg ?? latestTape?.weightKg ?? gymMentor?.summary?.latestWeightKg ?? null,
      bodyFatPct: biometrics?.bodyFatPct ?? latestTape?.bodyFatPct ?? gymMentor?.summary?.latestBodyFatPct ?? null,
      bmi: biometrics?.bmi ?? latestTape?.bmi ?? gymMentor?.summary?.latestBmi ?? null,
      leanMassKg: biometrics?.leanMassKg ?? latestTape?.leanMassKg ?? gymMentor?.summary?.latestLeanMassKg ?? null,
      muscleMassKg: biometrics?.muscleMassKg ?? latestTape?.muscleMassKg ?? null,
      neckCm: latestTape?.neckCm ?? null,
      shouldersCm: latestTape?.shouldersCm ?? null,
      chestCm: latestTape?.chestCm ?? null,
      waistCm: latestTape?.waistCm ?? null,
      waistNavalCm: latestTape?.waistNavalCm ?? null,
      hipsCm: latestTape?.hipsCm ?? null,
      armLeftCm: latestTape?.armLeftCm ?? null,
      armRightCm: latestTape?.armRightCm ?? null,
      forearmLeftCm: latestTape?.forearmLeftCm ?? null,
      forearmRightCm: latestTape?.forearmRightCm ?? null,
      thighLeftCm: latestTape?.thighLeftCm ?? null,
      thighRightCm: latestTape?.thighRightCm ?? null,
      calfLeftCm: latestTape?.calfLeftCm ?? null,
      calfRightCm: latestTape?.calfRightCm ?? null,
    }),
    [biometrics, latestTape, gymMentor?.summary]
  );

  // Oldest vs latest comparison strictly scoped to the active timeframe window (7d / 30d / 90d / 2027)
  const bodyComparison = useMemo(() => {
    const allCompPoints =
      payload?.bodyCompositionHistory && payload.bodyCompositionHistory.length > 0
        ? payload.bodyCompositionHistory
        : (payload?.recentDays ?? []).filter(
            (d) => d.weightKg != null || d.bodyFatPct != null || d.bmi != null || d.leanMassKg != null
          );

    const allTapePoints = (gymMentor?.bodyMeasurements ?? []).filter(
      (m) => m.chestCm != null || m.waistCm != null || m.shouldersCm != null || m.armRightCm != null
    );

    const cutoffDateKey = getTimeframeCutoffDateKey(timeframe, referenceDateKey);

    return buildBodyComparisonSummary({
      compositionHistory: allCompPoints,
      tapeHistory: allTapePoints,
      latestFallback: body3dMeasurements,
      latestDateKey: latestTape?.dateKey ?? biometrics?.weightDateKey ?? payload?.dateKey ?? null,
      cutoffDateKey,
    });
  }, [
    payload?.bodyCompositionHistory,
    payload?.recentDays,
    payload?.dateKey,
    gymMentor?.bodyMeasurements,
    timeframe,
    referenceDateKey,
    body3dMeasurements,
    latestTape?.dateKey,
    biometrics?.weightDateKey,
  ]);

  // Dynamic timeframe-aware biometrics KPI aggregates (updates all KPI cards when clicking 7d / 30d / 90d / 2027)
  const windowBiometrics = useMemo(() => {
    const hasDays = windowDays.length > 0;
    const stepsTotal = hasDays
      ? windowDays.reduce((sum, d) => sum + d.steps, 0)
      : timeframe === '7d'
        ? (biometrics?.steps7dTotal ?? todaySteps)
        : (biometrics?.steps30dTotal ?? biometrics?.steps7dTotal ?? todaySteps);
    const avgSteps = hasDays ? Math.round(stepsTotal / windowDays.length) : (biometrics?.avgSteps7d ?? todaySteps);
    const activeMinutesTotal = hasDays
      ? Math.round(windowDays.reduce((sum, d) => sum + d.exerciseMinutes, 0))
      : (biometrics?.activeMinutes7dTotal ?? Math.round(exerciseMinutes));
    const activeCaloriesTotal = hasDays
      ? Math.round(windowDays.reduce((sum, d) => sum + d.activeCalories, 0))
      : (biometrics?.activeCalories7dTotal ?? 0);
    const totalCaloriesTotal = hasDays
      ? Math.round(windowDays.reduce((sum, d) => sum + (d.totalCalories ?? d.activeCalories), 0))
      : (biometrics?.totalCalories7dTotal ?? activeCaloriesTotal);

    const avgSleepHours =
      sleepSeries.hours.length > 0
        ? Math.round((sleepSeries.hours.reduce((s, v) => s + v, 0) / sleepSeries.hours.length) * 10) / 10
        : (biometrics?.avgSleepHours ?? null);

    const validAvgHrs = windowDays.map((d) => d.avgHr).filter((v): v is number => v != null && v > 0);
    const validRestHrs = windowDays.map((d) => d.restingHr).filter((v): v is number => v != null && v > 0);
    const validMaxHrs = windowDays.map((d) => d.maxHr).filter((v): v is number => v != null && v > 0);
    const avgHr =
      validAvgHrs.length > 0
        ? Math.round(validAvgHrs.reduce((s, v) => s + v, 0) / validAvgHrs.length)
        : (biometrics?.avgHr ?? null);
    const restingHr =
      validRestHrs.length > 0
        ? Math.round(validRestHrs.reduce((s, v) => s + v, 0) / validRestHrs.length)
        : (biometrics?.restingHr ?? null);
    const maxHr = validMaxHrs.length > 0 ? Math.round(Math.max(...validMaxHrs)) : (biometrics?.maxHr ?? null);

    const workoutsCount =
      recentWorkouts.length > 0
        ? recentWorkouts.length
        : windowGymWorkouts.length > 0
          ? windowGymWorkouts.length
          : timeframe === '7d'
            ? (payload?.recentWorkoutsCount7d ?? 0)
            : windowGymTotals.sessions;

    return {
      daysCount: windowDays.length || (biometrics?.totalSyncedDays ?? 0),
      stepsTotal,
      avgSteps,
      activeMinutesTotal,
      activeCaloriesTotal,
      totalCaloriesTotal,
      avgSleepHours,
      avgHr,
      restingHr,
      maxHr,
      workoutsCount,
    };
  }, [
    windowDays,
    timeframe,
    biometrics,
    todaySteps,
    exerciseMinutes,
    sleepSeries.hours,
    recentWorkouts.length,
    windowGymWorkouts.length,
    payload?.recentWorkoutsCount7d,
    windowGymTotals.sessions,
  ]);

  const handleSaveCheckin = async (overrides?: {
    water?: number;
    sleep?: number;
    mood?: number;
    energy?: number;
  }): Promise<void> => {
    setSavingCheckin(true);
    try {
      await recordDailyCheckin({
        dateKey: payload?.dateKey,
        moodScore: overrides?.mood ?? moodScore,
        energyScore: overrides?.energy ?? energyScore,
        sleepHours: overrides?.sleep ?? sleepHours,
        waterGlasses: overrides?.water ?? waterGlasses,
        source: 'aionui',
      });
    } finally {
      setSavingCheckin(false);
    }
  };

  const handlePourGlass = (): void => {
    const next = waterGlasses + 1;
    setWaterGlasses(next);
    void handleSaveCheckin({ water: next });
  };

  const handleApplyPrescription = async (): Promise<void> => {
    await handleSaveCheckin();
    setPrescriptionApplied(true);
  };

  const handleSyncHealth = async (): Promise<void> => {
    setSyncingHealth(true);
    try {
      await syncHealthFiles();
    } finally {
      setSyncingHealth(false);
    }
  };

  const currentBreath = BREATH_CYCLE[breathStepIdx];

  const hiddenCards = useMemo(() => canvasLayout.cards.filter((c) => !c.visible), [canvasLayout.cards]);
  const visibleCards = useMemo(
    () =>
      canvasLayout.cards.filter((c) => {
        if (!c.visible) return false;
        if (c.id === 'biometrics_kpi' && !biometrics) return false;
        return true;
      }),
    [canvasLayout.cards, biometrics]
  );

  const renderHealthCardBody = (cardId: HealthCardId): React.ReactNode => {
    switch (cardId) {
      case 'readiness_hero':
        return (
          <MetricCardShell
            title={t('ecosystem.life.readinessHero', { defaultValue: 'Morning Readiness & AI Prescription' })}
            icon={<Heart size={15} />}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            headerExtra={
              <Tag
                size='small'
                color={readiness.band === 'optimal' ? 'green' : readiness.band === 'ready' ? 'arcoblue' : 'orangered'}
              >
                {readiness.band.toUpperCase()}
              </Tag>
            }
            provenance={{
              sourceLabel: 'Samsung Health · Google Fit · AI Gym Mentor · Daily Check-in',
              status: payload?.todayHealth || payload?.todaySteps ? 'live' : 'unconnected',
            }}
          >
            <CardSizeReader>
              {(cardSize) => (
                <div
                  className='w-full flex-1 min-h-0 grid items-center'
                  style={{
                    gridTemplateColumns:
                      cardSize.width > 0 && cardSize.width < 390
                        ? 'minmax(0, 1fr)'
                        : `${Math.round(Math.max(104, Math.min(180, 148 * cardSize.scale)))}px minmax(0, 1fr)`,
                    gap: 'var(--card-gap, 12px)',
                  }}
                >
                  <PaceVelocityGauge
                    variant='ring'
                    score={readiness.score}
                    label={t('ecosystem.life.readinessScore', { defaultValue: 'Readiness' })}
                    subtitle={`${windowBiometrics.workoutsCount} workouts (${tfLabel})`}
                    tone={readiness.band === 'optimal' ? 'success' : readiness.band === 'ready' ? 'primary' : 'warning'}
                  />

                  <div className='flex flex-col min-w-0' style={{ gap: 'var(--card-gap, 8px)' }}>
                    <div
                      className='font-medium text-t-primary leading-snug'
                      style={{ fontSize: 'var(--card-title-size, 13.5px)' }}
                    >
                      {readiness.summary}
                    </div>
                    <div className='flex flex-wrap items-center gap-1.5'>
                      <Button
                        type='primary'
                        size='small'
                        loading={savingCheckin}
                        onClick={() => void handleApplyPrescription()}
                      >
                        {prescriptionApplied
                          ? t('ecosystem.life.prescriptionApplied', { defaultValue: 'AI Prescription Applied Today' })
                          : t('ecosystem.life.applyPrescription', { defaultValue: 'Apply 1-Click AI Prescription' })}
                      </Button>
                      <Tag size='small'>
                        Sleep {windowBiometrics.avgSleepHours ?? biometrics?.lastSleepHours ?? sleepHours}h ({tfLabel})
                      </Tag>
                      <Tag size='small'>
                        Exercise {windowBiometrics.activeMinutesTotal}m ({tfLabel})
                      </Tag>
                      <Tag size='small'>Avg {windowBiometrics.avgSteps.toLocaleString()} steps/d</Tag>
                      {biometrics?.weightKg != null && <Tag size='small'>{biometrics.weightKg} kg</Tag>}
                      {biometrics?.bmi != null && <Tag size='small'>BMI {biometrics.bmi}</Tag>}
                      {gymMentor && (
                        <Tag size='small' color='green'>
                          Recovery {gymMentor.summary.avgRecoveryPct}%
                        </Tag>
                      )}
                    </div>
                    {prescriptionApplied && (
                      <Alert
                        type='success'
                        content={t('ecosystem.life.prescriptionSaved', {
                          defaultValue: 'Synced readiness check-in into Today Plan & Life Department log.',
                        })}
                      />
                    )}
                  </div>
                </div>
              )}
            </CardSizeReader>
          </MetricCardShell>
        );

      case 'body_figure_3d':
        return (
          <BodyFigure3DCard
            measurements={body3dMeasurements}
            comparison={bodyComparison}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            updatedDateKey={latestTape?.dateKey ?? biometrics?.weightDateKey ?? payload?.dateKey}
          />
        );

      case 'biometrics_kpi':
        return biometrics ? (
          <div
            className={canvasStyles.biometricsGrid}
            data-testid='life-health-biometrics-strip'
            data-timeframe={timeframe}
          >
            {[
              {
                label: `${tfLongLabel} Steps`,
                value: windowBiometrics.stepsTotal.toLocaleString(),
                sub: `Avg ${windowBiometrics.avgSteps.toLocaleString()}/day · ${windowBiometrics.daysCount}d`,
              },
              {
                label: `Calories Burned (${tfLabel})`,
                value: `${windowBiometrics.totalCaloriesTotal.toLocaleString()} kcal`,
                sub: `Active ${windowBiometrics.activeCaloriesTotal.toLocaleString()} kcal · ${windowBiometrics.activeMinutesTotal}m`,
              },
              {
                label: `Sleep Duration (${tfLabel})`,
                value:
                  windowBiometrics.avgSleepHours != null
                    ? `${windowBiometrics.avgSleepHours}h avg`
                    : biometrics.lastSleepHours != null
                      ? `${biometrics.lastSleepHours}h`
                      : '—',
                sub:
                  sleepSeries.hours.length > 0
                    ? `${sleepSeries.hours.length} nights · Latest ${biometrics.lastSleepHours ?? sleepSeries.hours[sleepSeries.hours.length - 1]}h`
                    : 'Enable Sleep in Health Sync',
              },
              {
                label: `Weight & BMI (${tfLabel})`,
                value: `${biometrics.weightKg != null ? `${biometrics.weightKg} kg` : '—'}${biometrics.bmi != null ? ` · BMI ${biometrics.bmi}` : ''}`,
                sub: `${formatSignedDelta(bodyComparison.weightKg.delta, ' kg') ? `Δ ${formatSignedDelta(bodyComparison.weightKg.delta, ' kg')} · ` : ''}${biometrics.bodyFatPct != null ? `Body Fat ${biometrics.bodyFatPct}%` : 'Weigh-in synced'}`,
              },
              {
                label: `Body Mass (${tfLabel})`,
                value: biometrics.leanMassKg != null ? `${biometrics.leanMassKg} kg lean` : '—',
                sub: `${biometrics.muscleMassKg != null ? `Muscle ${biometrics.muscleMassKg} kg` : ''}${biometrics.fatMassKg != null ? ` · Fat ${biometrics.fatMassKg} kg` : ''}${formatSignedDelta(bodyComparison.bodyFatPct.delta, '%') ? ` · BF ${formatSignedDelta(bodyComparison.bodyFatPct.delta, '%')}` : ''}`,
              },
              {
                label: `Heart Rate & Workouts (${tfLabel})`,
                value:
                  windowBiometrics.avgHr != null || windowBiometrics.restingHr != null
                    ? `${windowBiometrics.avgHr ?? windowBiometrics.restingHr} bpm`
                    : `${windowBiometrics.workoutsCount} workouts (${tfLabel})`,
                sub:
                  windowBiometrics.restingHr != null
                    ? `Resting ${windowBiometrics.restingHr} bpm · ${windowBiometrics.workoutsCount} workouts`
                    : `${windowBiometrics.daysCount}d window · ${windowBiometrics.workoutsCount} sessions`,
              },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className='rounded-xl bg-2 border border-b-light flex flex-col justify-center min-w-0'
                style={{
                  padding: 'calc(9px * var(--card-scale, 1)) calc(11px * var(--card-scale, 1))',
                  gap: 'calc(2px * var(--card-scale, 1))',
                }}
              >
                <span className='text-t-tertiary truncate' style={{ fontSize: 'var(--card-sub-size, 10.5px)' }}>
                  {kpi.label}
                </span>
                <span
                  className='font-bold text-t-primary tabular-nums truncate leading-tight'
                  style={{ fontSize: 'var(--card-kpi-size, 16px)' }}
                >
                  {kpi.value}
                </span>
                <span className='text-t-secondary truncate' style={{ fontSize: 'var(--card-sub-size, 10.5px)' }}>
                  {kpi.sub}
                </span>
              </div>
            ))}
          </div>
        ) : null;

      case 'movement_steps':
        return (
          <MetricCardShell
            title={t('ecosystem.life.movementChart', { defaultValue: 'Exercise Minutes & Steps Correlation' })}
            icon={<Sport size={15} />}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            provenance={{
              sourceLabel: 'Samsung Health · Google Fit · Watch Steps',
              status:
                todaySteps > 0 || exerciseMinutes > 0 || (biometrics?.steps7dTotal ?? 0) > 0 ? 'live' : 'unconnected',
            }}
          >
            <div className='flex flex-col flex-1 min-h-0 overflow-hidden' style={{ gap: 'var(--card-gap, 8px)' }}>
              <DualOverlayChart
                labels={dailySeries.labels}
                barSeries={{
                  name: t('ecosystem.life.exerciseMinSeries', { defaultValue: 'Exercise (min)' }),
                  data: dailySeries.minutes,
                  colorKey: 'primary',
                }}
                lineSeries={{
                  name: t('ecosystem.life.stepsSeries', { defaultValue: 'Steps' }),
                  data: dailySeries.steps,
                  colorKey: 'success',
                  yAxisIndex: 1,
                }}
                goalTarget={{ label: '45m', value: 45 }}
                ariaLabel='Exercise minutes and daily steps overlay chart'
              />

              {/* 10-Dot Steps Progress Row (tracks selected timeframe avg steps vs daily goal) */}
              <CardSizeReader>
                {(cardSize) => {
                  const dotPx = Math.round(Math.max(7, Math.min(15, 11 * cardSize.scale)));
                  const displaySteps = windowDays.length > 1 ? windowBiometrics.avgSteps : todaySteps;
                  const activeFilledDots = Math.min(10, Math.round((displaySteps / stepsGoal) * 10));
                  return (
                    <div
                      className='flex flex-wrap items-center justify-between gap-2 rounded-lg bg-2 border border-b-light shrink-0'
                      style={{
                        padding: 'calc(6px * var(--card-scale, 1)) calc(10px * var(--card-scale, 1))',
                      }}
                    >
                      <div
                        className='flex items-center'
                        style={{ gap: Math.max(3, Math.round(5 * cardSize.scale)) }}
                        aria-label={`Steps progress: ${displaySteps} of ${stepsGoal}`}
                      >
                        {Array.from({ length: 10 }, (_, idx) => (
                          <span
                            key={idx}
                            className='inline-block rounded-full'
                            style={{
                              width: dotPx,
                              height: dotPx,
                              backgroundColor:
                                idx < activeFilledDots
                                  ? ECOSYSTEM_PALETTE_VARS.success
                                  : ECOSYSTEM_PALETTE_VARS.bgTrack,
                            }}
                          />
                        ))}
                      </div>
                      <span
                        className='font-medium text-t-primary tabular-nums'
                        style={{ fontSize: 'var(--card-body-size, 12px)' }}
                      >
                        {windowDays.length > 1 ? `Avg ${displaySteps.toLocaleString()}` : displaySteps.toLocaleString()}{' '}
                        / {stepsGoal.toLocaleString()} {t('ecosystem.life.stepsUnit', { defaultValue: 'steps' })}
                        {windowDays.length > 1 ? `/d (${tfLabel})` : ''}
                      </span>
                    </div>
                  );
                }}
              </CardSizeReader>
            </div>
          </MetricCardShell>
        );

      case 'daily_checkin':
        return (
          <MetricCardShell
            title={t('ecosystem.life.checkinTitle', { defaultValue: 'Mood, Energy, Sleep & Hydration' })}
            provenance={{
              sourceLabel: 'Habit Flow Mood_Log · Tactile Check-in',
              status: 'live',
            }}
          >
            <div
              className='flex flex-col flex-1 min-h-0 justify-between overflow-hidden'
              style={{ gap: 'var(--card-gap, 8px)' }}
            >
              <div>
                <div className='font-medium text-t-secondary mb-1' style={{ fontSize: 'var(--card-sub-size, 10.5px)' }}>
                  {t('ecosystem.life.moodLabel', { defaultValue: 'Mental State / Mood (1–5)' })}
                </div>
                <div className='flex flex-wrap gap-1'>
                  {MOOD_LEVELS.map((m) => (
                    <Button
                      key={m.score}
                      size='mini'
                      type={moodScore === m.score ? 'primary' : 'secondary'}
                      onClick={() => {
                        setMoodScore(m.score);
                        void handleSaveCheckin({ mood: m.score });
                      }}
                    >
                      {m.score} · {m.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div>
                <div className='font-medium text-t-secondary mb-1' style={{ fontSize: 'var(--card-sub-size, 10.5px)' }}>
                  {t('ecosystem.life.energyLabel', { defaultValue: 'Energy Level (1–5)' })}
                </div>
                <div className='flex flex-wrap gap-1'>
                  {[1, 2, 3, 4, 5].map((lvl) => (
                    <Button
                      key={lvl}
                      size='mini'
                      type={energyScore === lvl ? 'primary' : 'secondary'}
                      onClick={() => {
                        setEnergyScore(lvl);
                        void handleSaveCheckin({ energy: lvl });
                      }}
                    >
                      {lvl}/5
                    </Button>
                  ))}
                </div>
              </div>

              <div className='grid grid-cols-2' style={{ gap: 'var(--card-gap, 8px)' }}>
                <div
                  className='rounded-lg bg-2 border border-b-light flex flex-col justify-between min-w-0'
                  style={{
                    padding: 'calc(7px * var(--card-scale, 1)) calc(9px * var(--card-scale, 1))',
                    gap: 'calc(5px * var(--card-scale, 1))',
                  }}
                >
                  <div
                    className='flex items-center gap-1.5 font-medium text-t-primary'
                    style={{ fontSize: 'var(--card-body-size, 12px)' }}
                  >
                    <Moon size={13} className='text-primary shrink-0' />
                    <span className='truncate'>{t('ecosystem.life.sleepWidget', { defaultValue: 'Sleep (hrs)' })}</span>
                  </div>
                  <InputNumber
                    size='small'
                    min={0}
                    max={16}
                    step={0.5}
                    value={sleepHours}
                    onChange={(val) => {
                      const next = typeof val === 'number' ? val : 7.5;
                      setSleepHours(next);
                      void handleSaveCheckin({ sleep: next });
                    }}
                  />
                </div>

                <div
                  className='rounded-lg bg-2 border border-b-light flex flex-col justify-between min-w-0'
                  style={{
                    padding: 'calc(7px * var(--card-scale, 1)) calc(9px * var(--card-scale, 1))',
                    gap: 'calc(5px * var(--card-scale, 1))',
                  }}
                >
                  <div
                    className='flex items-center justify-between gap-1 font-medium text-t-primary'
                    style={{ fontSize: 'var(--card-body-size, 12px)' }}
                  >
                    <span className='inline-flex items-center gap-1 truncate'>
                      <Cup size={13} className='text-primary shrink-0' />
                      {t('ecosystem.life.hydrationWidget', { defaultValue: 'Hydration' })}
                    </span>
                    <Tag size='small' color='arcoblue'>
                      {waterGlasses} / 8
                    </Tag>
                  </div>
                  <Button size='mini' type='outline' onClick={handlePourGlass}>
                    {t('ecosystem.life.pourGlass', { defaultValue: '+ Pour a glass' })}
                  </Button>
                </div>
              </div>

              {/* 4-7-8 Breathing Reset Pacer */}
              <div
                className='rounded-lg bg-2 border border-b-light flex items-center justify-between gap-2'
                style={{
                  padding: 'calc(7px * var(--card-scale, 1)) calc(9px * var(--card-scale, 1))',
                }}
              >
                <div className='flex flex-col min-w-0'>
                  <span
                    className='font-semibold text-t-primary truncate'
                    style={{ fontSize: 'var(--card-body-size, 12px)' }}
                  >
                    {t('ecosystem.life.breathingTitle', { defaultValue: '4-7-8 Breathing Reset Pacer' })}
                  </span>
                  <span className='text-t-secondary truncate' style={{ fontSize: 'var(--card-sub-size, 10.5px)' }}>
                    {breathingActive
                      ? `${currentBreath.label} · ${breathCountdown}s`
                      : t('ecosystem.life.breathingIdle', { defaultValue: 'Inhale 4s · Hold 7s · Exhale 8s' })}
                  </span>
                </div>
                <Button
                  size='small'
                  type={breathingActive ? 'secondary' : 'primary'}
                  icon={breathingActive ? <Pause size={12} /> : <Play size={12} />}
                  onClick={() => {
                    if (breathingActive) {
                      setBreathingActive(false);
                    } else {
                      setBreathStepIdx(0);
                      setBreathCountdown(BREATH_CYCLE[0].seconds);
                      setBreathingActive(true);
                    }
                  }}
                >
                  {breathingActive
                    ? t('ecosystem.life.pausePacer', { defaultValue: 'Pause' })
                    : t('ecosystem.life.startPacer', { defaultValue: 'Start Reset' })}
                </Button>
              </div>
            </div>
          </MetricCardShell>
        );

      case 'sleep_trend':
        return (
          <MetricCardShell
            title={t('ecosystem.life.sleepChartTitle', { defaultValue: 'Sleep Duration Trend' })}
            icon={<Moon size={15} />}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            headerExtra={
              windowBiometrics.avgSleepHours != null ? (
                <Tag size='small' color='arcoblue'>
                  Avg {windowBiometrics.avgSleepHours}h
                </Tag>
              ) : undefined
            }
            provenance={{
              sourceLabel: 'Samsung Health · Google Fit Sleep',
              status: sleepSeries.labels.length > 0 ? 'live' : 'unconnected',
              freshnessLabel:
                sleepSeries.labels.length > 0 ? `${sleepSeries.labels.length} nights (${tfLabel})` : undefined,
            }}
          >
            <DualOverlayChart
              labels={sleepSeries.labels}
              barSeries={{
                name: t('ecosystem.life.sleepHrsSeries', { defaultValue: 'Sleep (hrs)' }),
                data: sleepSeries.hours,
                colorKey: 'info',
              }}
              goalTarget={{ label: '7.5h target', value: 7.5 }}
              leftAxisUnit='h'
              ariaLabel='Sleep duration hours trend chart'
            />
          </MetricCardShell>
        );

      case 'calorie_burn':
        return (
          <MetricCardShell
            title={t('ecosystem.life.calorieBurnChartTitle', { defaultValue: 'Calorie Burn (Total vs Active kcal)' })}
            icon={<Fire size={15} />}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            provenance={{
              sourceLabel: 'Samsung Health · Google Fit Energy',
              status: dailySeries.totalCalories.some((c) => c > 0) ? 'live' : 'unconnected',
            }}
          >
            <DualOverlayChart
              labels={dailySeries.labels}
              barSeries={{
                name: 'Total Burned (kcal)',
                data: dailySeries.totalCalories,
                colorKey: 'warning',
              }}
              lineSeries={{
                name: 'Active (kcal)',
                data: dailySeries.activeCalories,
                colorKey: 'danger',
                yAxisIndex: 1,
              }}
              ariaLabel='Total and active calories burned chart'
            />
          </MetricCardShell>
        );

      case 'heart_rate':
        return (
          <MetricCardShell
            title={t('ecosystem.life.heartRateChartTitle', { defaultValue: 'Heart Rate & Cardio Intensity' })}
            icon={<Heart size={15} />}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            verdict={
              hasBpmData
                ? `${tfLongLabel} Avg HR ${windowBiometrics.avgHr ?? windowBiometrics.restingHr ?? '—'} bpm${windowBiometrics.maxHr ? ` · Peak ${windowBiometrics.maxHr} bpm` : ''}.`
                : 'Showing Google Fit Heart Points — grant fitness.heart_rate.read scope or sync Health Sync HR CSV for live watch BPM.'
            }
            provenance={{
              sourceLabel: hasBpmData ? 'Watch HR · Gym Mentor · Google Fit' : 'Google Fit Heart Points',
              status: hasBpmData || dailySeries.heartPoints.some((v) => v > 0) ? 'live' : 'cached_stale',
            }}
          >
            {hasBpmData ? (
              <DualOverlayChart
                labels={dailySeries.labels}
                lineSeries={{
                  name: 'Avg HR (bpm)',
                  data: dailySeries.avgHr,
                  colorKey: 'danger',
                  yAxisIndex: 0,
                  area: true,
                }}
                extraLines={[
                  {
                    name: 'Resting HR (bpm)',
                    data: dailySeries.restingHr,
                    colorKey: 'success',
                    yAxisIndex: 0,
                    dashed: true,
                  },
                  {
                    name: 'Peak HR (bpm)',
                    data: dailySeries.maxHr,
                    colorKey: 'warning',
                    yAxisIndex: 0,
                  },
                ]}
                leftAxisScale
                leftAxisUnit=' bpm'
                ariaLabel='Daily heart rate resting, average and peak BPM chart'
              />
            ) : (
              <DualOverlayChart
                labels={dailySeries.labels}
                barSeries={{
                  name: 'Heart Points (cardio)',
                  data: dailySeries.heartPoints,
                  colorKey: 'danger',
                }}
                lineSeries={{
                  name: 'Active Minutes',
                  data: dailySeries.minutes,
                  colorKey: 'primary',
                  yAxisIndex: 1,
                }}
                goalTarget={{ label: '22 pts', value: 22 }}
                ariaLabel='Cardio heart points and active minutes chart'
              />
            )}
          </MetricCardShell>
        );

      case 'body_composition':
        return (
          <MetricCardShell
            title={t('ecosystem.life.weightBodyMassChartTitle', {
              defaultValue: 'Weight, Body Mass & Body Fat %',
            })}
            icon={<Sport size={15} />}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            headerExtra={
              biometrics?.weightKg != null ? (
                <Tag size='small' color='green'>
                  {biometrics.weightKg} kg
                </Tag>
              ) : undefined
            }
            provenance={{
              sourceLabel: 'Fitdays Scale · Samsung Health · Google Fit · Gym Mentor',
              status: bodyCompSeries.labels.length > 0 ? 'live' : 'unconnected',
              freshnessLabel:
                bodyCompSeries.labels.length > 0 ? `${bodyCompSeries.labels.length} weigh-ins (${tfLabel})` : undefined,
            }}
          >
            <DualOverlayChart
              labels={bodyCompSeries.labels}
              lineSeries={{
                name: 'Weight (kg)',
                data: bodyCompSeries.weightKg,
                colorKey: 'primary',
                yAxisIndex: 0,
              }}
              extraLines={[
                {
                  name: 'Lean Mass (kg)',
                  data: bodyCompSeries.leanMassKg,
                  colorKey: 'success',
                  yAxisIndex: 0,
                },
                {
                  name: 'Muscle Mass (kg)',
                  data: bodyCompSeries.muscleMassKg,
                  colorKey: 'info',
                  yAxisIndex: 0,
                  dashed: true,
                },
                {
                  name: 'Body Fat (%)',
                  data: bodyCompSeries.bodyFatPct,
                  colorKey: 'warning',
                  yAxisIndex: 1,
                },
              ]}
              leftAxisScale
              rightAxisScale
              leftAxisUnit='kg'
              rightAxisUnit='%'
              ariaLabel='Weight, lean body mass, muscle mass and body fat percentage trend chart'
            />
          </MetricCardShell>
        );

      case 'bmi_fat_mass':
        return (
          <MetricCardShell
            title={t('ecosystem.life.bmiChartTitle', { defaultValue: 'BMI & Fat Mass Composition' })}
            icon={<Heart size={15} />}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            headerExtra={
              biometrics?.bmi != null ? (
                <Tag size='small' color={biometrics.bmi < 25 ? 'green' : 'orangered'}>
                  BMI {biometrics.bmi}
                </Tag>
              ) : undefined
            }
            provenance={{
              sourceLabel: 'Fitdays · Google Fit Height (178cm) & Weight',
              status: bodyCompSeries.bmi.some((v) => v != null) ? 'live' : 'unconnected',
            }}
          >
            <DualOverlayChart
              labels={bodyCompSeries.labels}
              barSeries={{
                name: 'Fat Mass (kg)',
                data: bodyCompSeries.fatMassKg,
                colorKey: 'warning',
              }}
              lineSeries={{
                name: 'BMI',
                data: bodyCompSeries.bmi,
                colorKey: 'primary',
                yAxisIndex: 1,
              }}
              extraLines={
                bodyCompSeries.visceralFat.some((v) => v != null)
                  ? [
                      {
                        name: 'Visceral Fat',
                        data: bodyCompSeries.visceralFat,
                        colorKey: 'danger',
                        yAxisIndex: 0,
                        dashed: true,
                      },
                    ]
                  : []
              }
              rightAxisScale
              goalTarget={{ label: 'BMI 24.9', value: 24.9, yAxisIndex: 1 }}
              ariaLabel='BMI and fat mass body composition trend chart'
            />
          </MetricCardShell>
        );

      case 'gym_volume':
        return (
          <MetricCardShell
            title={t('ecosystem.life.gymMentorVolumeTitle', {
              defaultValue: 'AI Gym Mentor — Volume & Exercises Done',
            })}
            icon={<Sport size={15} />}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            headerExtra={
              gymMentor ? (
                <Tag size='small' color='arcoblue'>
                  {windowGymTotals.sessions} sessions · {windowGymTotals.volumeKg.toLocaleString()} kg ({tfLabel})
                </Tag>
              ) : undefined
            }
            provenance={{
              sourceLabel: gymMentor?.planName
                ? `AI Gym Mentor · ${gymMentor.planName}`
                : 'AI Gym Mentor (Windows Bridge & Sync File)',
              status: gymMentor ? 'live' : 'unconnected',
            }}
          >
            <DualOverlayChart
              labels={gymTrainingSeries.labels}
              barSeries={{
                name: 'Volume Lifted (kg)',
                data: gymTrainingSeries.volumeKg,
                colorKey: 'primary',
              }}
              lineSeries={{
                name: 'Sets Completed',
                data: gymTrainingSeries.sets,
                colorKey: 'success',
                yAxisIndex: 1,
              }}
              extraLines={[
                {
                  name: 'Exercises Done',
                  data: gymTrainingSeries.exercises,
                  colorKey: 'accent',
                  yAxisIndex: 1,
                  dashed: true,
                },
              ]}
              ariaLabel='AI Gym Mentor workout volume, sets and exercises completed chart'
            />
          </MetricCardShell>
        );

      case 'gym_recovery':
        return (
          <MetricCardShell
            title={t('ecosystem.life.gymMentorRecoveryTitle', {
              defaultValue: 'AI Gym Mentor — Muscle Recovery & Exercises',
            })}
            icon={<Heart size={15} />}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            headerExtra={
              gymMentor ? (
                <Tag size='small' color={gymMentor.summary.avgRecoveryPct >= 80 ? 'green' : 'orangered'}>
                  Avg {gymMentor.summary.avgRecoveryPct}% Recovered
                </Tag>
              ) : undefined
            }
            provenance={{
              sourceLabel: 'AI Gym Mentor DOMS Recovery Engine (72h curve)',
              status: gymMentor && gymMentor.muscleRecovery.length > 0 ? 'live' : 'unconnected',
            }}
          >
            {gymMentor ? (
              <CardSizeReader>
                {(cardSize) => {
                  const maxSessions = !cardSize.isHeightConstrained
                    ? 6
                    : cardSize.height < 260
                      ? 1
                      : cardSize.height < 360
                        ? 2
                        : cardSize.height < 480
                          ? 4
                          : 6;
                  const maxPrs = cardSize.tier === 'xs' ? 4 : cardSize.tier === 'sm' ? 6 : 8;
                  const visibleSessions = windowGymWorkouts.slice(0, maxSessions);
                  const hiddenSessionsCount = Math.max(0, windowGymWorkouts.length - visibleSessions.length);
                  const prsToShow = windowTopPrs.length > 0 ? windowTopPrs : gymMentor.topPrs;
                  const prsScopeLabel = windowTopPrs.length > 0 ? tfLabel : 'All-time';
                  return (
                    <div
                      className='flex flex-col flex-1 min-h-0 overflow-hidden'
                      style={{ gap: 'var(--card-gap, 8px)' }}
                    >
                      {/* Muscle Recovery Bars */}
                      {gymMentor.muscleRecovery.length > 0 && (
                        <div className='flex flex-col gap-1 min-w-0'>
                          <span
                            className='font-semibold uppercase tracking-wide text-t-tertiary'
                            style={{ fontSize: 'var(--card-sub-size, 10.5px)' }}
                          >
                            Muscle Group Recovery Status
                          </span>
                          <div className={canvasStyles.muscleGrid}>
                            {gymMentor.muscleRecovery.map((m) => {
                              const barColor =
                                m.recoveryPct >= 85
                                  ? ECOSYSTEM_PALETTE_VARS.success
                                  : m.recoveryPct >= 50
                                    ? ECOSYSTEM_PALETTE_VARS.warning
                                    : ECOSYSTEM_PALETTE_VARS.danger;
                              return (
                                <div
                                  key={m.muscle}
                                  className='rounded-lg bg-2 border border-b-light flex flex-col gap-1 min-w-0'
                                  style={{
                                    padding: 'calc(6px * var(--card-scale, 1)) calc(8px * var(--card-scale, 1))',
                                  }}
                                >
                                  <div
                                    className='flex items-center justify-between gap-1'
                                    style={{ fontSize: 'var(--card-body-size, 12px)' }}
                                  >
                                    <span className='font-medium text-t-primary capitalize truncate'>{m.muscle}</span>
                                    <span className='text-t-secondary tabular-nums shrink-0'>
                                      {m.recoveryPct}% · {m.setsLast7d} sets
                                    </span>
                                  </div>
                                  <div className='w-full h-1.5 rounded-full overflow-hidden bg-3'>
                                    <div
                                      className='h-full rounded-full'
                                      style={{
                                        width: `${Math.min(100, Math.max(4, m.recoveryPct))}%`,
                                        backgroundColor: barColor,
                                      }}
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Recent Gym Mentor Sessions & Exercises Done */}
                      <div className='flex flex-col gap-1 flex-1 min-h-0 overflow-hidden'>
                        <div className='flex items-center justify-between gap-2'>
                          <span
                            className='font-semibold uppercase tracking-wide text-t-tertiary'
                            style={{ fontSize: 'var(--card-sub-size, 10.5px)' }}
                          >
                            Recent Exercises Done ({windowGymWorkouts.length} sessions · {tfLabel})
                          </span>
                          {hiddenSessionsCount > 0 && (
                            <span className='text-t-tertiary' style={{ fontSize: 'var(--card-sub-size, 10px)' }}>
                              +{hiddenSessionsCount} more (resize taller)
                            </span>
                          )}
                        </div>
                        {visibleSessions.length > 0 ? (
                          <div className='flex flex-col gap-1 overflow-hidden'>
                            {visibleSessions.map((w) => (
                              <div
                                key={w.syncId}
                                className='rounded-lg bg-2 border border-b-light flex flex-col gap-1'
                                style={{
                                  padding: 'calc(5px * var(--card-scale, 1)) calc(8px * var(--card-scale, 1))',
                                  fontSize: 'var(--card-body-size, 12px)',
                                }}
                              >
                                <div className='flex items-center justify-between gap-2'>
                                  <span className='font-semibold text-t-primary truncate'>{w.workoutName}</span>
                                  <span className='text-t-secondary tabular-nums shrink-0'>
                                    {w.dateKey} · {w.totalSets} sets · {Math.round(w.totalVolumeKg).toLocaleString()} kg
                                  </span>
                                </div>
                                {w.exercises && w.exercises.length > 0 && cardSize.tier !== 'xs' && (
                                  <div className='flex flex-wrap gap-1'>
                                    {w.exercises.slice(0, 5).map((ex) => (
                                      <Tag key={`${w.syncId}-${ex.exerciseName}`} size='small' bordered={false}>
                                        {ex.exerciseName} ({ex.setsCount}×
                                        {ex.maxWeightKg > 0 ? `${ex.maxWeightKg}kg` : 'BW'})
                                      </Tag>
                                    ))}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div
                            className='text-t-tertiary rounded-lg bg-2 border border-b-light px-2.5 py-2'
                            style={{ fontSize: 'var(--card-sub-size, 11px)' }}
                          >
                            No Gym Mentor sessions logged in {tfLabel}.
                          </div>
                        )}
                      </div>

                      {/* Top PRs */}
                      {prsToShow.length > 0 && (
                        <div className='flex flex-col gap-1 shrink-0'>
                          <span
                            className='font-semibold uppercase tracking-wide text-t-tertiary'
                            style={{ fontSize: 'var(--card-sub-size, 10.5px)' }}
                          >
                            Top Exercise Personal Records ({prsScopeLabel})
                          </span>
                          <div className='flex flex-wrap gap-1'>
                            {prsToShow.slice(0, maxPrs).map((pr) => (
                              <Tag key={pr.exerciseName} size='small' color='arcoblue'>
                                {pr.exerciseName}:{' '}
                                {pr.bestWeightKg > 0 ? `${pr.bestWeightKg}kg × ${pr.bestReps}` : `${pr.bestReps} reps`}
                              </Tag>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                }}
              </CardSizeReader>
            ) : (
              <Empty description='Open AI Gym Mentor on Windows (or tap Settings → Sync to Windows Life Card) to sync workouts, muscle recovery, and body measurements.' />
            )}
          </MetricCardShell>
        );

      case 'body_measurements':
        return (
          <MetricCardShell
            title={t('ecosystem.life.bodyMeasurementsTitle', {
              defaultValue: 'AI Gym Mentor — Body Measurements (cm)',
            })}
            icon={<Sport size={15} />}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            headerExtra={
              latestTape ? (
                <Tag size='small' color='green'>
                  Updated {latestTape.dateKey}
                </Tag>
              ) : undefined
            }
            provenance={{
              sourceLabel: 'AI Gym Mentor Body Measurements & Fitdays Tracker',
              status: tapeSeries.labels.length > 0 ? 'live' : 'unconnected',
            }}
          >
            <div className='flex flex-col flex-1 min-h-0 overflow-hidden' style={{ gap: 'var(--card-gap, 8px)' }}>
              <DualOverlayChart
                labels={tapeSeries.labels}
                lineSeries={{
                  name: 'Shoulders (cm)',
                  data: tapeSeries.shoulders,
                  colorKey: 'primary',
                  yAxisIndex: 0,
                }}
                extraLines={[
                  { name: 'Chest (cm)', data: tapeSeries.chest, colorKey: 'success', yAxisIndex: 0 },
                  { name: 'Waist (cm)', data: tapeSeries.waist, colorKey: 'warning', yAxisIndex: 0 },
                  { name: 'Bicep (cm)', data: tapeSeries.bicep, colorKey: 'info', yAxisIndex: 1 },
                  { name: 'Thigh (cm)', data: tapeSeries.thigh, colorKey: 'accent', yAxisIndex: 1, dashed: true },
                ]}
                leftAxisScale
                rightAxisScale
                leftAxisUnit='cm'
                rightAxisUnit='cm'
                ariaLabel='Body tape measurements trend chart in centimeters'
              />

              {latestTape && (
                <div className={canvasStyles.tapeGrid}>
                  {[
                    { label: 'Shoulders', val: latestTape.shouldersCm },
                    { label: 'Chest', val: latestTape.chestCm },
                    { label: 'Waist', val: latestTape.waistCm },
                    { label: 'Naval', val: latestTape.waistNavalCm },
                    { label: 'Hips', val: latestTape.hipsCm },
                    { label: 'Neck', val: latestTape.neckCm },
                    { label: 'Bicep', val: latestTape.armRightCm ?? latestTape.armLeftCm },
                    { label: 'Forearm', val: latestTape.forearmRightCm ?? latestTape.forearmLeftCm },
                    { label: 'Thigh', val: latestTape.thighRightCm ?? latestTape.thighLeftCm },
                    { label: 'Calf', val: latestTape.calfRightCm ?? latestTape.calfLeftCm },
                  ]
                    .filter((item) => item.val != null)
                    .map((item) => (
                      <div
                        key={item.label}
                        className='rounded-lg bg-2 border border-b-light flex flex-col min-w-0'
                        style={{
                          padding: 'calc(4px * var(--card-scale, 1)) calc(7px * var(--card-scale, 1))',
                        }}
                      >
                        <span className='text-t-tertiary truncate' style={{ fontSize: 'var(--card-sub-size, 10px)' }}>
                          {item.label}
                        </span>
                        <span
                          className='font-semibold text-t-primary tabular-nums truncate'
                          style={{ fontSize: 'var(--card-body-size, 12px)' }}
                        >
                          {item.val} cm
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </MetricCardShell>
        );

      case 'workouts_telemetry':
        return (
          <MetricCardShell
            title={t('ecosystem.life.syncedWorkoutsTitle', { defaultValue: 'Synced Workouts & Daily Activity Log' })}
            icon={<Sport size={15} />}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            provenance={{
              sourceLabel: 'Samsung Health · Google Fit · AI Gym Mentor',
              status: recentWorkouts.length > 0 || recentTableDays.length > 0 ? 'live' : 'unconnected',
              freshnessLabel: `${recentTableDays.length} days (${tfLabel})`,
            }}
          >
            <CardSizeReader>
              {(cardSize) => {
                const stackedSplit =
                  recentWorkouts.length > 0 && recentTableDays.length > 0 && cardSize.width > 0 && cardSize.width < 560;
                const availForSection =
                  cardSize.isHeightConstrained && cardSize.height > 0
                    ? Math.max(80, (cardSize.height - 96) / (stackedSplit ? 2 : 1))
                    : 260;
                const rowPx = Math.max(22, Math.round(28 * cardSize.scale));
                const maxWorkoutRows = Math.max(2, Math.min(12, Math.floor((availForSection - 22) / rowPx)));
                const maxTableRows = Math.max(2, Math.min(14, Math.floor((availForSection - 36) / rowPx)));
                const visibleWorkouts = recentWorkouts.slice(0, maxWorkoutRows);
                const visibleDays = recentTableDays.slice(0, maxTableRows);

                return (
                  <div className={canvasStyles.workoutsSplit}>
                    {visibleWorkouts.length > 0 && (
                      <div className='flex flex-col gap-1 min-w-0 min-h-0 overflow-hidden'>
                        <div className='flex items-center justify-between gap-2 shrink-0'>
                          <span
                            className='font-semibold uppercase tracking-wide text-t-tertiary'
                            style={{ fontSize: 'var(--card-sub-size, 10.5px)' }}
                          >
                            Recent Synced Workouts ({recentWorkouts.length})
                          </span>
                          {recentWorkouts.length > visibleWorkouts.length && (
                            <span className='text-t-tertiary' style={{ fontSize: 'var(--card-sub-size, 10px)' }}>
                              +{recentWorkouts.length - visibleWorkouts.length} more
                            </span>
                          )}
                        </div>
                        <div className='flex flex-col gap-1 overflow-hidden'>
                          {visibleWorkouts.map((w) => (
                            <div
                              key={w.id}
                              className='flex items-center justify-between gap-2 rounded-lg bg-2 border border-b-light'
                              style={{
                                padding: 'calc(4px * var(--card-scale, 1)) calc(8px * var(--card-scale, 1))',
                                fontSize: 'var(--card-body-size, 12px)',
                              }}
                            >
                              <div className='flex items-center gap-1.5 min-w-0'>
                                <Tag size='small' color={w.kind === 'strength' ? 'arcoblue' : 'green'}>
                                  {w.kind}
                                </Tag>
                                <span className='font-medium text-t-primary truncate'>{w.workoutName}</span>
                              </div>
                              <span className='text-t-secondary tabular-nums shrink-0'>
                                {w.durationMinutes}m · {w.dateKey}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {visibleDays.length > 0 && (
                      <div className='flex flex-col gap-1 min-w-0 min-h-0 overflow-hidden'>
                        <div className='flex items-center justify-between gap-2 shrink-0'>
                          <span
                            className='font-semibold uppercase tracking-wide text-t-tertiary'
                            style={{ fontSize: 'var(--card-sub-size, 10.5px)' }}
                          >
                            Daily Telemetry (Last {visibleDays.length} Days)
                          </span>
                          {recentTableDays.length > visibleDays.length && (
                            <span className='text-t-tertiary' style={{ fontSize: 'var(--card-sub-size, 10px)' }}>
                              +{recentTableDays.length - visibleDays.length} more
                            </span>
                          )}
                        </div>
                        <div className='overflow-hidden rounded-lg border border-b-light'>
                          <table className='w-full border-collapse' style={{ fontSize: 'var(--card-sub-size, 11px)' }}>
                            <thead>
                              <tr className='bg-2 text-t-tertiary text-left'>
                                <th className='px-1.5 py-1 font-medium'>Date</th>
                                <th className='px-1.5 py-1 font-medium text-right'>Steps</th>
                                <th className='px-1.5 py-1 font-medium text-right'>Active</th>
                                <th className='px-1.5 py-1 font-medium text-right'>kcal</th>
                                <th className='px-1.5 py-1 font-medium text-right'>Sleep</th>
                                <th className='px-1.5 py-1 font-medium text-right'>Weight</th>
                                <th className='px-1.5 py-1 font-medium text-right'>BMI</th>
                              </tr>
                            </thead>
                            <tbody>
                              {visibleDays.map((d) => (
                                <tr key={d.dateKey} className='border-t border-b-light'>
                                  <td className='px-1.5 py-1 text-t-primary tabular-nums'>{d.dateKey}</td>
                                  <td className='px-1.5 py-1 text-right text-t-primary tabular-nums'>
                                    {d.steps.toLocaleString()}
                                  </td>
                                  <td className='px-1.5 py-1 text-right text-t-secondary tabular-nums'>
                                    {Math.round(d.exerciseMinutes)}m
                                  </td>
                                  <td className='px-1.5 py-1 text-right text-t-secondary tabular-nums'>
                                    {Math.round(d.totalCalories ?? d.activeCalories)}
                                  </td>
                                  <td className='px-1.5 py-1 text-right text-t-secondary tabular-nums'>
                                    {d.sleepHours != null ? `${d.sleepHours}h` : '—'}
                                  </td>
                                  <td className='px-1.5 py-1 text-right text-t-secondary tabular-nums'>
                                    {d.weightKg != null ? `${d.weightKg}kg` : '—'}
                                  </td>
                                  <td className='px-1.5 py-1 text-right text-t-secondary tabular-nums'>
                                    {d.bmi != null ? d.bmi : '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                );
              }}
            </CardSizeReader>
          </MetricCardShell>
        );

      case 'consistency_heatmap':
        return (
          <MetricCardShell
            title={t('ecosystem.life.consistencyTitle', { defaultValue: 'Consistency Heatmap & Mood Year in Pixels' })}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            headerExtra={
              <Radio.Group
                type='button'
                size='mini'
                value={heatmapView}
                onChange={(val: 'weeks' | 'pixels') => setHeatmapView(val)}
              >
                <Radio value='weeks'>
                  {timeframe === '2027'
                    ? t('ecosystem.life.weeks38', { defaultValue: '38-Week Grid' })
                    : `${tfLabel} Activity Grid`}
                </Radio>
                <Radio value='pixels'>{t('ecosystem.life.yearPixels', { defaultValue: 'Year in Pixels' })}</Radio>
              </Radio.Group>
            }
            provenance={{
              sourceLabel: 'HabitTracker.gsheet · Habit Flow Mood_Log · Health Sync',
              status: 'live',
              freshnessLabel:
                heatmapView === 'weeks' && timeframeHeatmap
                  ? `${timeframeHeatmap.cells.length} days (${tfLabel})`
                  : `${yearPixelsGrid.year}`,
            }}
          >
            {heatmapView === 'weeks' && timeframeHeatmap ? (
              <ActivityHeatmap
                mode='weeks'
                heatmap={timeframeHeatmap}
                unitLabel={t('ecosystem.life.habitsUnit', { defaultValue: 'activity pts' })}
                accent='success'
              />
            ) : (
              <ActivityHeatmap
                mode='year_in_pixels'
                grid={yearPixelsGrid}
                unitLabel={t('ecosystem.life.moodUnit', { defaultValue: 'mood score' })}
                accent='primary'
              />
            )}
          </MetricCardShell>
        );

      case 'ai_specialists':
        return (
          <Card
            bordered
            className='rounded-xl bg-1 border-b-light h-full overflow-hidden'
            bodyStyle={{
              padding: 'var(--card-pad-y, 12px) var(--card-pad-x, 14px)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--card-gap, 8px)',
              height: '100%',
              minHeight: 0,
              overflow: 'hidden',
              boxSizing: 'border-box',
            }}
          >
            <div className='flex items-center gap-2 shrink-0'>
              <Cpu size={15} className='text-primary shrink-0' />
              <span
                className='font-semibold uppercase tracking-wide text-t-tertiary truncate'
                style={{ fontSize: 'var(--card-sub-size, 11px)' }}
              >
                {t('ecosystem.life.aiTeamStrip', { defaultValue: 'Embedded Life AI Team Specialists' })}
              </span>
            </div>
            <div
              className={hubStyles.fluidFitGrid}
              style={{ flex: '1 1 0%', minHeight: 0, gap: 'var(--card-gap, 8px)' }}
            >
              {AI_SPECIALISTS.map((spec) => (
                <div
                  key={spec.id}
                  className='rounded-lg bg-2 border border-b-light flex flex-col justify-center min-w-0'
                  style={{
                    padding: 'calc(8px * var(--card-scale, 1)) calc(10px * var(--card-scale, 1))',
                    gap: 'calc(4px * var(--card-scale, 1))',
                  }}
                >
                  <div className='flex items-center justify-between gap-2'>
                    <span className='font-semibold text-t-primary' style={{ fontSize: 'var(--card-body-size, 12px)' }}>
                      {spec.role}
                    </span>
                    <Tag size='small' color='green'>
                      {spec.status}
                    </Tag>
                  </div>
                  <span className='text-t-secondary leading-snug' style={{ fontSize: 'var(--card-sub-size, 11px)' }}>
                    {spec.focus}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        );
    }
  };

  return (
    <div className={`flex flex-col gap-4 ${hubStyles.viewRoot} ${canvasStyles.canvasRoot}`}>
      {/* Header + Full-Canvas Layout Toolbar */}
      <div className={canvasStyles.toolbar}>
        <div className='flex items-center gap-2 min-w-0'>
          <Heart size={18} className='text-primary shrink-0' />
          <div className='min-w-0'>
            <h2 className='text-base font-bold text-t-primary m-0'>
              {t('ecosystem.life.title', { defaultValue: 'Life & Health Department OS' })}
            </h2>
            <p className='text-xs text-t-secondary m-0'>
              {t('ecosystem.life.subtitle', {
                defaultValue:
                  'Morning readiness, AI Gym Mentor workouts & recovery, sleep, calories, heart rate & body composition.',
              })}
            </p>
          </div>
        </div>

        <div className={canvasStyles.toolbarActions}>
          <Radio.Group
            type='button'
            size='mini'
            value={activePreset}
            data-testid='health-canvas-preset-group'
            onChange={(val) => handleApplyPreset(val as HealthCanvasPresetId)}
          >
            <Radio value='balanced'>{t('ecosystem.life.presetBalanced', { defaultValue: 'Full Grid' })}</Radio>
            <Radio value='compact_grid'>{t('ecosystem.life.presetCompact', { defaultValue: '3-Col Dense' })}</Radio>
            <Radio value='charts_wide'>{t('ecosystem.life.presetWide', { defaultValue: 'Wide Charts' })}</Radio>
          </Radio.Group>

          {hiddenCards.length > 0 && (
            <Dropdown
              trigger='click'
              droplist={
                <Menu onClickMenuItem={(key) => handleShowCard(key as HealthCardId)}>
                  {hiddenCards.map((c) => (
                    <Menu.Item key={c.id}>{getHealthCardMeta(c.id).title}</Menu.Item>
                  ))}
                </Menu>
              }
            >
              <Button size='mini' type='outline' data-testid='health-canvas-restore-hidden-btn'>
                {t('ecosystem.life.showHiddenCards', {
                  defaultValue: 'Hidden ({{count}})',
                  count: hiddenCards.length,
                })}
              </Button>
            </Dropdown>
          )}

          <Tooltip content={t('ecosystem.life.resetHealthCanvas', { defaultValue: 'Reset card sizes & order' })}>
            <Button
              size='mini'
              type='secondary'
              data-testid='health-canvas-reset-btn'
              onClick={() => handleApplyPreset('balanced')}
            >
              {t('ecosystem.life.resetLayout', { defaultValue: 'Reset' })}
            </Button>
          </Tooltip>

          <Button
            size='small'
            type='outline'
            icon={<Refresh size={13} />}
            loading={syncingHealth}
            onClick={() => void handleSyncHealth()}
          >
            {t('ecosystem.life.syncHealth', { defaultValue: 'Sync Health & Gym Mentor' })}
          </Button>
        </div>
      </div>

      {/* Full-Canvas 12-Column Resizable & Reorderable Health Grid */}
      {visibleCards.length === 0 ? (
        <div className='p-6 rounded-xl bg-2 border border-b-light flex flex-col items-center gap-3'>
          <Empty description={t('ecosystem.life.allCardsHidden', { defaultValue: 'All health cards are hidden.' })} />
          <Button size='small' type='primary' onClick={() => handleApplyPreset('balanced')}>
            {t('ecosystem.life.restoreHealthCards', { defaultValue: 'Restore Health Canvas' })}
          </Button>
        </div>
      ) : (
        <div className={canvasStyles.canvasGrid} data-testid='life-health-canvas-grid'>
          {visibleCards.map((card) => {
            const meta = getHealthCardMeta(card.id);
            const content = renderHealthCardBody(card.id);
            if (!content) return null;
            return (
              <ResizableHealthCard
                key={card.id}
                id={card.id}
                label={meta.title}
                colSpan={card.colSpan}
                rowSpan={card.id === 'body_figure_3d' ? 2 : 1}
                minColSpan={meta.minColSpan}
                heightPx={card.heightPx}
                collapsed={card.collapsed}
                dragging={draggedCardId === card.id}
                dropTarget={dropTargetCardId === card.id && draggedCardId !== card.id}
                onResize={handleResizeCard}
                onToggleCollapse={handleToggleCollapseCard}
                onHide={handleHideCard}
                onDragStart={(id) => setDraggedCardId(id)}
                onDragOver={(id) => {
                  if (draggedCardId && draggedCardId !== id) setDropTargetCardId(id);
                }}
                onDrop={handleDropCard}
                onDragEnd={() => {
                  setDraggedCardId(null);
                  setDropTargetCardId(null);
                }}
              >
                {content}
              </ResizableHealthCard>
            );
          })}
        </div>
      )}
    </div>
  );
};
