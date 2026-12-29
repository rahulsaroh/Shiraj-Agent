/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type HealthCardId =
  | 'readiness_hero'
  | 'body_figure_3d'
  | 'daily_checkin'
  | 'biometrics_kpi'
  | 'movement_steps'
  | 'sleep_trend'
  | 'calorie_burn'
  | 'heart_rate'
  | 'body_composition'
  | 'bmi_fat_mass'
  | 'gym_volume'
  | 'gym_recovery'
  | 'body_measurements'
  | 'workouts_telemetry'
  | 'consistency_heatmap'
  | 'ai_specialists';

export type HealthCanvasPresetId = 'balanced' | 'compact_grid' | 'charts_wide';

export type HealthCardPlacement = {
  id: HealthCardId;
  /** 12-column span (3–12). */
  colSpan: number;
  /** Optional explicit card height in px (220–960). Undefined = auto height. */
  heightPx?: number;
  collapsed?: boolean;
  visible: boolean;
};

export type HealthCanvasLayoutConfig = {
  schemaVersion: 1;
  cards: HealthCardPlacement[];
  updatedAt: number;
};

export type HealthCardMeta = {
  id: HealthCardId;
  title: string;
  defaultColSpan: number;
  minColSpan: number;
};

export const HEALTH_CANVAS_LAYOUT_STORAGE_KEY = 'aionui:life-health-canvas-layout-v1';

export const HEALTH_CARD_CATALOG: readonly HealthCardMeta[] = [
  { id: 'readiness_hero', title: 'Morning Readiness', defaultColSpan: 4, minColSpan: 3 },
  { id: 'body_figure_3d', title: '3D Body Scan & Measurements', defaultColSpan: 4, minColSpan: 3 },
  { id: 'daily_checkin', title: 'Daily Check-in & Reset', defaultColSpan: 4, minColSpan: 3 },
  { id: 'movement_steps', title: 'Exercise & Steps', defaultColSpan: 4, minColSpan: 4 },
  { id: 'sleep_trend', title: 'Sleep Duration', defaultColSpan: 4, minColSpan: 4 },
  { id: 'biometrics_kpi', title: 'Biometrics KPI Strip', defaultColSpan: 12, minColSpan: 4 },
  { id: 'calorie_burn', title: 'Calorie Burn', defaultColSpan: 6, minColSpan: 4 },
  { id: 'heart_rate', title: 'Heart Rate & Cardio', defaultColSpan: 6, minColSpan: 4 },
  { id: 'body_composition', title: 'Weight & Body Mass', defaultColSpan: 6, minColSpan: 4 },
  { id: 'bmi_fat_mass', title: 'BMI & Fat Mass', defaultColSpan: 6, minColSpan: 4 },
  { id: 'gym_volume', title: 'Gym Mentor Volume', defaultColSpan: 6, minColSpan: 4 },
  { id: 'gym_recovery', title: 'Muscle Recovery & PRs', defaultColSpan: 6, minColSpan: 4 },
  { id: 'body_measurements', title: 'Body Measurements', defaultColSpan: 6, minColSpan: 4 },
  { id: 'workouts_telemetry', title: 'Workouts & Daily Log', defaultColSpan: 6, minColSpan: 4 },
  { id: 'consistency_heatmap', title: 'Consistency Heatmap', defaultColSpan: 8, minColSpan: 4 },
  { id: 'ai_specialists', title: 'Life AI Specialists', defaultColSpan: 4, minColSpan: 3 },
] as const;

const VALID_HEALTH_CARD_IDS = new Set<HealthCardId>(HEALTH_CARD_CATALOG.map((c) => c.id));
const CATALOG_MAP = new Map<HealthCardId, HealthCardMeta>(HEALTH_CARD_CATALOG.map((c) => [c.id, c]));

export function clampHealthColSpan(value: number, minColSpan = 3): number {
  return Math.max(minColSpan, Math.min(12, Math.round(value)));
}

export function clampHealthHeightPx(value: number): number {
  return Math.max(220, Math.min(960, Math.round(value)));
}

export function getHealthCardMeta(id: HealthCardId): HealthCardMeta {
  return CATALOG_MAP.get(id) ?? { id, title: id, defaultColSpan: 6, minColSpan: 3 };
}

export function createHealthCanvasPreset(
  preset: HealthCanvasPresetId = 'balanced',
  now = Date.now()
): HealthCanvasLayoutConfig {
  const spansByPreset: Record<HealthCanvasPresetId, Partial<Record<HealthCardId, number>>> = {
    balanced: {},
    compact_grid: {
      readiness_hero: 4,
      body_figure_3d: 4,
      daily_checkin: 4,
      biometrics_kpi: 12,
      movement_steps: 4,
      sleep_trend: 4,
      calorie_burn: 4,
      heart_rate: 4,
      body_composition: 4,
      bmi_fat_mass: 4,
      gym_volume: 4,
      gym_recovery: 4,
      body_measurements: 4,
      workouts_telemetry: 6,
      consistency_heatmap: 6,
      ai_specialists: 12,
    },
    charts_wide: {
      readiness_hero: 4,
      body_figure_3d: 4,
      daily_checkin: 4,
      movement_steps: 4,
      sleep_trend: 4,
      biometrics_kpi: 12,
      calorie_burn: 6,
      heart_rate: 6,
      body_composition: 6,
      bmi_fat_mass: 6,
      gym_volume: 6,
      gym_recovery: 6,
      body_measurements: 6,
      workouts_telemetry: 12,
      consistency_heatmap: 8,
      ai_specialists: 4,
    },
  };

  const overrides = spansByPreset[preset];
  return {
    schemaVersion: 1,
    cards: HEALTH_CARD_CATALOG.map((meta) => ({
      id: meta.id,
      colSpan: clampHealthColSpan(overrides[meta.id] ?? meta.defaultColSpan, meta.minColSpan),
      collapsed: false,
      visible: true,
    })),
    updatedAt: now,
  };
}

export function reconcileHealthCanvasLayout(
  raw: Partial<HealthCanvasLayoutConfig> | null | undefined
): HealthCanvasLayoutConfig {
  const fallback = createHealthCanvasPreset('balanced');
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.cards)) return fallback;

  const seen = new Set<HealthCardId>();
  const cards: HealthCardPlacement[] = [];

  for (const item of raw.cards) {
    if (!item || typeof item !== 'object') continue;
    if (!VALID_HEALTH_CARD_IDS.has(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    const meta = getHealthCardMeta(item.id);
    const placement: HealthCardPlacement = {
      id: item.id,
      colSpan:
        typeof item.colSpan === 'number' && Number.isFinite(item.colSpan)
          ? clampHealthColSpan(item.colSpan, meta.minColSpan)
          : meta.defaultColSpan,
      collapsed: Boolean(item.collapsed),
      visible: typeof item.visible === 'boolean' ? item.visible : true,
    };
    if (typeof item.heightPx === 'number' && Number.isFinite(item.heightPx)) {
      placement.heightPx = clampHealthHeightPx(item.heightPx);
    }
    cards.push(placement);
  }

  const hadBodyFigure = seen.has('body_figure_3d');

  for (const meta of HEALTH_CARD_CATALOG) {
    if (!seen.has(meta.id)) {
      const nextCard: HealthCardPlacement = {
        id: meta.id,
        colSpan: meta.defaultColSpan,
        collapsed: false,
        visible: true,
      };
      if (meta.id === 'body_figure_3d' && !hadBodyFigure) {
        // Place the 3D body figure right in the middle of the top hero row when migrating older saved layouts
        const readinessIdx = cards.findIndex((c) => c.id === 'readiness_hero');
        const checkinIdx = cards.findIndex((c) => c.id === 'daily_checkin');
        if (readinessIdx >= 0 && checkinIdx >= 0) {
          if (cards[readinessIdx].colSpan === 7 && cards[checkinIdx].colSpan === 5) {
            cards[readinessIdx] = { ...cards[readinessIdx], colSpan: 4 };
            cards[checkinIdx] = { ...cards[checkinIdx], colSpan: 4 };
          }
          cards.splice(readinessIdx + 1, 0, nextCard);
        } else {
          cards.splice(Math.min(1, cards.length), 0, nextCard);
        }
      } else {
        cards.push(nextCard);
      }
    }
  }

  return {
    schemaVersion: 1,
    cards,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : fallback.updatedAt,
  };
}

export function reorderHealthCards(
  cards: HealthCardPlacement[],
  sourceId: HealthCardId,
  targetId: HealthCardId
): HealthCardPlacement[] {
  if (sourceId === targetId) return cards;
  const sourceIdx = cards.findIndex((c) => c.id === sourceId);
  const targetIdx = cards.findIndex((c) => c.id === targetId);
  if (sourceIdx < 0 || targetIdx < 0) return cards;
  const next = [...cards];
  const [moved] = next.splice(sourceIdx, 1);
  next.splice(targetIdx, 0, moved);
  return next;
}
