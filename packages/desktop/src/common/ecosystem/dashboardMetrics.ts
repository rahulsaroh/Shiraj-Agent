/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { EcoAppLaunchCheck, EcoLaunchCheckCategory, EcoRoiEntry } from './types';

// ─── 1. 220° Pace Velocity Gauge ────────────────────────────────────────────

export type PaceVelocityStatus = 'ahead' | 'on_track' | 'behind';

export type PaceVelocityGaugeMetrics = {
  current: number;
  target: number;
  percentOfTarget: number;
  expectedAtElapsed: number;
  aheadBehindDelta: number;
  aheadBehindPct: number;
  paceStatus: PaceVelocityStatus;
  neededPerDay: number;
  projectedAtThisPace: number;
  gaugeSweepDeg: 220;
  gaugeFillDeg: number;
  paceMarkerDeg: number;
};

/**
 * Computes 220-degree Pace Velocity Gauge geometry and trajectory stats
 * (`% of target`, `ahead/behind pace`, `needed per day`, and `projected at this pace`).
 */
export function calculatePaceVelocityGauge(input: {
  current: number;
  target: number;
  elapsedDays: number;
  totalDays: number;
}): PaceVelocityGaugeMetrics {
  const gaugeSweepDeg = 220 as const;
  const current = Math.max(0, input.current);
  const target = Math.max(0, input.target);
  const totalDays = Math.max(1, input.totalDays);
  const elapsedDays = Math.max(0, Math.min(totalDays, input.elapsedDays));
  const remainingDays = Math.max(0, totalDays - elapsedDays);

  const percentOfTarget = target > 0 ? Number(((current / target) * 100).toFixed(1)) : 0;
  const elapsedRatio = elapsedDays / totalDays;
  const expectedAtElapsed = Number((target * elapsedRatio).toFixed(1));
  const aheadBehindDelta = Number((current - expectedAtElapsed).toFixed(1));
  const aheadBehindPct =
    expectedAtElapsed > 0
      ? Number((((current - expectedAtElapsed) / expectedAtElapsed) * 100).toFixed(1))
      : current > 0
        ? 100
        : 0;

  let paceStatus: PaceVelocityStatus = 'on_track';
  if (aheadBehindPct >= 5) paceStatus = 'ahead';
  else if (aheadBehindPct <= -5) paceStatus = 'behind';

  const remainingToTarget = Math.max(0, target - current);
  const neededPerDay = remainingDays > 0 ? Number((remainingToTarget / remainingDays).toFixed(2)) : remainingToTarget;
  const dailyRate = elapsedDays > 0 ? current / elapsedDays : 0;
  const projectedAtThisPace = Number((dailyRate * totalDays).toFixed(1));

  const gaugeFillDeg = Number(((Math.min(100, percentOfTarget) / 100) * gaugeSweepDeg).toFixed(1));
  const paceMarkerDeg = Number((elapsedRatio * gaugeSweepDeg).toFixed(1));

  return {
    current,
    target,
    percentOfTarget,
    expectedAtElapsed,
    aheadBehindDelta,
    aheadBehindPct,
    paceStatus,
    neededPerDay,
    projectedAtThisPace,
    gaugeSweepDeg,
    gaugeFillDeg,
    paceMarkerDeg,
  };
}

// ─── 2. 0-100 App Launch-Readiness Rubric ───────────────────────────────────

export type LaunchReadinessCategoryBreakdown = {
  category: EcoLaunchCheckCategory;
  label: string;
  weightPct: number;
  completedChecks: number;
  totalChecks: number;
  categoryScore: number;
  weightedContribution: number;
  missingImpactPoints: number;
};

export type LaunchReadinessBottleneck = {
  category: EcoLaunchCheckCategory;
  label: string;
  missingImpactPoints: number;
  nextActionLabel: string;
};

export type LaunchReadinessReport = {
  score: number;
  readyForLaunch: boolean;
  completedChecks: number;
  totalChecks: number;
  breakdown: LaunchReadinessCategoryBreakdown[];
  singleBottleneck: LaunchReadinessBottleneck | null;
  coachingCallout: string;
  methodologySummary: string;
};

const CATEGORY_RUBRIC: Record<EcoLaunchCheckCategory, { label: string; weightPct: number }> = {
  features: { label: 'Core Features', weightPct: 30 },
  qa: { label: 'QA & Stability', weightPct: 20 },
  store: { label: 'Store & Release Listing', weightPct: 20 },
  analytics: { label: 'Analytics & Telemetry', weightPct: 10 },
  marketing: { label: 'Launch Marketing', weightPct: 10 },
  infra: { label: 'Infra & Crash Safety', weightPct: 10 },
};

const CATEGORY_ORDER: EcoLaunchCheckCategory[] = ['features', 'qa', 'store', 'analytics', 'marketing', 'infra'];

/**
 * Normalizes legacy/alias check categories (e.g. `distribution` -> `marketing`)
 * so every check maps consistently into its rubric bucket.
 */
export function normalizeLaunchCheckCategory(category: string): EcoLaunchCheckCategory {
  const normalized = category.trim().toLowerCase();
  if (normalized === 'distribution' || normalized === 'growth' || normalized === 'launch') {
    return 'marketing';
  }
  if ((CATEGORY_ORDER as string[]).includes(normalized)) {
    return normalized as EcoLaunchCheckCategory;
  }
  return 'features';
}

/**
 * Computes a deterministic 0-100 App Launch-Readiness Score across 6 weighted categories,
 * exposes transparent "How it is measured" factor breakdowns, and identifies the single
 * highest-impact bottleneck Coaching Callout.
 */
export function calculateLaunchReadinessScore(checks: EcoAppLaunchCheck[]): LaunchReadinessReport {
  const byCategory = new Map<EcoLaunchCheckCategory, EcoAppLaunchCheck[]>();
  for (const cat of CATEGORY_ORDER) byCategory.set(cat, []);
  for (const check of checks) {
    const normalizedCat = normalizeLaunchCheckCategory(check.category);
    const list = byCategory.get(normalizedCat);
    if (list) list.push(check);
  }

  let totalScore = 0;
  let completedChecks = 0;
  const breakdown: LaunchReadinessCategoryBreakdown[] = [];
  let worstBottleneck: LaunchReadinessBottleneck | null = null;

  for (const category of CATEGORY_ORDER) {
    const meta = CATEGORY_RUBRIC[category];
    const catChecks = byCategory.get(category) ?? [];
    const totalWeight = catChecks.reduce((sum, c) => sum + Math.max(1, c.weight), 0);
    const doneWeight = catChecks.filter((c) => c.completed).reduce((sum, c) => sum + Math.max(1, c.weight), 0);
    const catCompleted = catChecks.filter((c) => c.completed).length;
    completedChecks += catCompleted;

    const ratio = totalWeight > 0 ? doneWeight / totalWeight : 0;
    const categoryScore = Math.round(ratio * 100);
    const weightedContribution = Number((ratio * meta.weightPct).toFixed(1));
    const missingImpactPoints = Number((meta.weightPct - weightedContribution).toFixed(1));
    totalScore += weightedContribution;

    breakdown.push({
      category,
      label: meta.label,
      weightPct: meta.weightPct,
      completedChecks: catCompleted,
      totalChecks: catChecks.length,
      categoryScore,
      weightedContribution,
      missingImpactPoints,
    });

    const firstIncomplete = catChecks.find((c) => !c.completed);
    const nextActionLabel =
      firstIncomplete?.label ?? (catChecks.length === 0 ? `Add ${meta.label} verification checklist` : '');

    if (missingImpactPoints > 0 && nextActionLabel) {
      if (!worstBottleneck || missingImpactPoints > worstBottleneck.missingImpactPoints) {
        worstBottleneck = {
          category,
          label: meta.label,
          missingImpactPoints,
          nextActionLabel,
        };
      }
    }
  }

  const score = Math.max(0, Math.min(100, Math.round(totalScore)));
  const readyForLaunch = score >= 85 && breakdown.every((b) => b.category !== 'qa' || b.categoryScore >= 70);

  const coachingCallout = worstBottleneck
    ? `Biggest launch unlock: ${worstBottleneck.label} (+${worstBottleneck.missingImpactPoints} pts). Next step: ${worstBottleneck.nextActionLabel}.`
    : 'All launch-readiness rubric gates are green. Ready to ship.';

  const methodologySummary =
    'Weighted 0-100 rubric: Core Features 30%, QA & Stability 20%, Store & Release 20%, Analytics 10%, Launch Marketing 10%, Infra 10%.';

  return {
    score,
    readyForLaunch,
    completedChecks,
    totalChecks: checks.length,
    breakdown,
    singleBottleneck: worstBottleneck,
    coachingCallout,
    methodologySummary,
  };
}

// ─── 3. 30-Day Automation Impact ROI Waterfall ──────────────────────────────

export type RoiWaterfallStep = {
  id: string;
  label: string;
  kind: 'revenue' | 'ai_cost' | 'other_cost' | 'net_total';
  deltaUsd: number;
  startValue: number;
  endValue: number;
};

export type AutomationRoiWaterfall = {
  windowDays: number;
  fromDateKey: string;
  toDateKey: string;
  totalRevenueUsd: number;
  totalAiCostUsd: number;
  totalOtherCostUsd: number;
  netImpactUsd: number;
  roiMultiple: number | null;
  steps: RoiWaterfallStep[];
};

function subtractDays(dateKey: string, days: number): string {
  const dt = new Date(`${dateKey}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() - days);
  return dt.toISOString().slice(0, 10);
}

/**
 * Builds the 30-day Automation Impact ROI Waterfall combining revenue entries,
 * AI model token spend, and operating costs into cumulative waterfall segments.
 */
export function buildAutomationRoiWaterfall(
  entries: EcoRoiEntry[],
  aiCostEntries: Array<{ dateKey: string; costUsd: number }>,
  options: { windowDays?: number; referenceDateKey?: string } = {}
): AutomationRoiWaterfall {
  const windowDays = Math.max(1, options.windowDays ?? 30);
  const toDateKey = options.referenceDateKey ?? new Date().toISOString().slice(0, 10);
  const fromDateKey = subtractDays(toDateKey, windowDays - 1);

  const inWindow = (dk: string): boolean => dk >= fromDateKey && dk <= toDateKey;
  const revenueByGroup = new Map<string, number>();
  let totalOtherCostUsd = 0;

  for (const entry of entries) {
    if (!inWindow(entry.dateKey)) continue;
    if (entry.kind === 'revenue') {
      const key = entry.departmentId || entry.label || 'Revenue';
      revenueByGroup.set(key, (revenueByGroup.get(key) ?? 0) + entry.amount);
    } else {
      totalOtherCostUsd += entry.amount;
    }
  }

  let totalAiCostUsd = 0;
  for (const item of aiCostEntries) {
    if (inWindow(item.dateKey)) totalAiCostUsd += Math.max(0, item.costUsd);
  }

  const steps: RoiWaterfallStep[] = [];
  let running = 0;
  let totalRevenueUsd = 0;

  const sortedRev = Array.from(revenueByGroup.entries()).toSorted((a, b) => b[1] - a[1]);
  for (const [group, amount] of sortedRev) {
    const rounded = Number(amount.toFixed(2));
    totalRevenueUsd += rounded;
    steps.push({
      id: `rev:${group}`,
      label: group,
      kind: 'revenue',
      deltaUsd: rounded,
      startValue: Number(running.toFixed(2)),
      endValue: Number((running + rounded).toFixed(2)),
    });
    running += rounded;
  }

  const roundedAi = Number(totalAiCostUsd.toFixed(2));
  if (roundedAi > 0) {
    steps.push({
      id: 'cost:ai_models',
      label: 'AI Agent Spend',
      kind: 'ai_cost',
      deltaUsd: -roundedAi,
      startValue: Number(running.toFixed(2)),
      endValue: Number((running - roundedAi).toFixed(2)),
    });
    running -= roundedAi;
  }

  const roundedOther = Number(totalOtherCostUsd.toFixed(2));
  if (roundedOther > 0) {
    steps.push({
      id: 'cost:operating',
      label: 'Tools & Operating',
      kind: 'other_cost',
      deltaUsd: -roundedOther,
      startValue: Number(running.toFixed(2)),
      endValue: Number((running - roundedOther).toFixed(2)),
    });
    running -= roundedOther;
  }

  const netImpactUsd = Number(running.toFixed(2));
  steps.push({
    id: 'net:total',
    label: 'Net Impact',
    kind: 'net_total',
    deltaUsd: netImpactUsd,
    startValue: 0,
    endValue: netImpactUsd,
  });

  const totalCost = roundedAi + roundedOther;
  const roiMultiple = totalCost > 0 ? Number((totalRevenueUsd / totalCost).toFixed(2)) : null;

  return {
    windowDays,
    fromDateKey,
    toDateKey,
    totalRevenueUsd: Number(totalRevenueUsd.toFixed(2)),
    totalAiCostUsd: roundedAi,
    totalOtherCostUsd: roundedOther,
    netImpactUsd,
    roiMultiple,
    steps,
  };
}

// ─── 4. Solid Profit vs. Hatched Cost Series Builder ────────────────────────

export type ProfitCostMonthPoint = {
  monthKey: string;
  label: string;
  grossRevenueUsd: number;
  hatchedAiCostUsd: number;
  hatchedOtherCostUsd: number;
  solidProfitUsd: number;
  netMarginPct: number;
};

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Builds a `3m | 6m | 12m` stacked bar series separating Solid Net Profit from
 * Hatched AI Spend and Operating Costs for visual ROI tracking.
 */
export function buildProfitVsHatchedCostSeries(
  entries: EcoRoiEntry[],
  aiCostByMonth: Record<string, number>,
  options: { months?: 3 | 6 | 12; referenceDateKey?: string } = {}
): ProfitCostMonthPoint[] {
  const monthsCount = options.months ?? 6;
  const ref = new Date(`${options.referenceDateKey ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  const monthKeys: string[] = [];

  for (let offset = monthsCount - 1; offset >= 0; offset--) {
    const dt = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - offset, 1));
    const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    monthKeys.push(key);
  }

  const revenueMap = new Map<string, number>();
  const otherCostMap = new Map<string, number>();
  for (const entry of entries) {
    const mk = entry.dateKey.slice(0, 7);
    if (entry.kind === 'revenue') {
      revenueMap.set(mk, (revenueMap.get(mk) ?? 0) + entry.amount);
    } else {
      otherCostMap.set(mk, (otherCostMap.get(mk) ?? 0) + entry.amount);
    }
  }

  return monthKeys.map((monthKey) => {
    const monthNum = Number(monthKey.slice(5, 7)) - 1;
    const label = `${MONTH_LABELS[monthNum] ?? monthKey} '${monthKey.slice(2, 4)}`;
    const grossRevenueUsd = Number((revenueMap.get(monthKey) ?? 0).toFixed(2));
    const hatchedAiCostUsd = Number((aiCostByMonth[monthKey] ?? 0).toFixed(2));
    const hatchedOtherCostUsd = Number((otherCostMap.get(monthKey) ?? 0).toFixed(2));
    const totalCost = hatchedAiCostUsd + hatchedOtherCostUsd;
    const solidProfitUsd = Number((grossRevenueUsd - totalCost).toFixed(2));
    const netMarginPct = grossRevenueUsd > 0 ? Number(((solidProfitUsd / grossRevenueUsd) * 100).toFixed(1)) : 0;

    return {
      monthKey,
      label,
      grossRevenueUsd,
      hatchedAiCostUsd,
      hatchedOtherCostUsd,
      solidProfitUsd,
      netMarginPct,
    };
  });
}
