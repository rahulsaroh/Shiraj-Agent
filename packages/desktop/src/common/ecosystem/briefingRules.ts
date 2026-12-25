/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { MorningBriefingSnapshot, OvernightClockSegment, OvernightClockSegmentStatus } from './types';

// ─── Overnight Window Calculation ───────────────────────────────────────────

export type OvernightWindow = {
  startMs: number;
  endMs: number;
  durationHours: number;
  usedFallback: boolean;
};

const HOUR_MS = 3600 * 1000;

/**
 * Computes the canonical overnight briefing window `[lastGoodNightAt ?? (now - 14h), now]`.
 * Guards against invalid, future, or stale (> 36h) `lastGoodNightAt` timestamps.
 */
export function computeOvernightWindow(
  nowMs: number,
  lastGoodNightAt?: number | null,
  fallbackHours = 14
): OvernightWindow {
  const maxWindowMs = 36 * HOUR_MS;
  const fallbackStart = nowMs - Math.max(1, fallbackHours) * HOUR_MS;

  const isValidGoodNight =
    typeof lastGoodNightAt === 'number' &&
    Number.isFinite(lastGoodNightAt) &&
    lastGoodNightAt < nowMs &&
    nowMs - lastGoodNightAt <= maxWindowMs;

  const startMs = isValidGoodNight ? lastGoodNightAt : fallbackStart;
  return {
    startMs,
    endMs: nowMs,
    durationHours: Number(((nowMs - startMs) / HOUR_MS).toFixed(2)),
    usedFallback: !isValidGoodNight,
  };
}

// ─── Kestrel Concentric Overnight Radial Clock Geometry ─────────────────────

export type RadialClockArc = {
  id: string;
  ringIndex: number;
  departmentName: string;
  agentName: string;
  category: OvernightClockSegment['category'];
  title: string;
  status: OvernightClockSegmentStatus;
  startAngleDeg: number;
  endAngleDeg: number;
  sweepDeg: number;
  durationMinutes: number;
  costUsd: number;
  runId: string | null;
  artifactPath: string | null;
};

export type RadialClockRing = {
  ringIndex: number;
  departmentName: string;
  category: OvernightClockSegment['category'];
  arcCount: number;
  totalCostUsd: number;
};

export type OvernightClockGeometry = {
  windowStartMs: number;
  windowEndMs: number;
  rings: RadialClockRing[];
  arcs: RadialClockArc[];
  counts: {
    autoCompleted: number;
    waitingApproval: number;
    alerts: number;
    failed: number;
    scheduled: number;
  };
};

/**
 * Maps overnight agent segments onto concentric radial rings (1 ring per department/agent)
 * spanning 0° (`windowStartMs`) clockwise to 360° (`windowEndMs`).
 */
export function buildOvernightClockGeometry(
  segments: OvernightClockSegment[],
  windowStartMs: number,
  windowEndMs: number
): OvernightClockGeometry {
  const spanMs = Math.max(60 * 1000, windowEndMs - windowStartMs);
  const ringMap = new Map<string, RadialClockRing>();
  const arcs: RadialClockArc[] = [];
  const counts = {
    autoCompleted: 0,
    waitingApproval: 0,
    alerts: 0,
    failed: 0,
    scheduled: 0,
  };

  const sorted = segments.toSorted((a, b) => a.startedAt - b.startedAt);
  for (const seg of sorted) {
    const ringKey = `${seg.departmentName.trim().toLowerCase() || 'organization'}::${seg.category}`;
    let ring = ringMap.get(ringKey);
    if (!ring) {
      ring = {
        ringIndex: ringMap.size,
        departmentName: seg.departmentName || 'Organization',
        category: seg.category,
        arcCount: 0,
        totalCostUsd: 0,
      };
      ringMap.set(ringKey, ring);
    }

    const clampedStart = Math.max(windowStartMs, Math.min(windowEndMs, seg.startedAt));
    const rawEnd = seg.endedAt ?? Math.min(windowEndMs, clampedStart + 15 * 60 * 1000);
    const clampedEnd = Math.max(clampedStart, Math.min(windowEndMs, rawEnd));

    const startAngleDeg = Number((((clampedStart - windowStartMs) / spanMs) * 360).toFixed(2));
    const rawEndAngleDeg = ((clampedEnd - windowStartMs) / spanMs) * 360;
    // Guarantee minimum 4° visibility so fast overnight completions still render cleanly on the dial.
    const endAngleDeg = Number(Math.min(360, Math.max(startAngleDeg + 4, rawEndAngleDeg)).toFixed(2));
    const sweepDeg = Number((endAngleDeg - startAngleDeg).toFixed(2));
    const durationMinutes = Math.max(1, Math.round((clampedEnd - clampedStart) / 60000));

    ring.arcCount += 1;
    ring.totalCostUsd = Number((ring.totalCostUsd + seg.costUsd).toFixed(4));

    if (seg.status === 'auto_completed') counts.autoCompleted += 1;
    else if (seg.status === 'waiting_approval') counts.waitingApproval += 1;
    else if (seg.status === 'alert') counts.alerts += 1;
    else if (seg.status === 'failed') counts.failed += 1;
    else counts.scheduled += 1;

    arcs.push({
      id: seg.id,
      ringIndex: ring.ringIndex,
      departmentName: ring.departmentName,
      agentName: seg.agentName,
      category: seg.category,
      title: seg.title,
      status: seg.status,
      startAngleDeg,
      endAngleDeg,
      sweepDeg,
      durationMinutes,
      costUsd: seg.costUsd,
      runId: seg.runId,
      artifactPath: seg.artifactPath,
    });
  }

  return {
    windowStartMs,
    windowEndMs,
    rings: Array.from(ringMap.values()),
    arcs,
    counts,
  };
}

// ─── AI 1-Line Narrative Verdict & Bracket-Free Jarvis TTS Formatter ────────

export type BriefingVerdictInput = {
  autoActionsCount: number;
  waitingApprovalsCount: number;
  alertsCount: number;
  overnightSpendUsd: number;
  nightlyBudgetUsd: number;
  yesterdayGymMinutes: number;
  yesterdaySteps: number;
  yesterdayHabitsCompleted: number;
  yesterdayHabitsTotal: number;
  yesterdayMoodScore: number | null;
  top3Count?: number;
};

export type BriefingVerdictOutput = {
  headline: string;
  subtext: string;
  tone: 'calm' | 'action_needed' | 'alert';
};

function plural(n: number, singular: string, pluralWord: string): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

/**
 * Generates a crisp 1-line executive verdict fusing overnight PC agent work,
 * budget pacing, pending approvals, and yesterday's mobile Life & Health pulse.
 */
export function generateNarrativeVerdict(input: BriefingVerdictInput): BriefingVerdictOutput {
  const {
    autoActionsCount,
    waitingApprovalsCount,
    alertsCount,
    overnightSpendUsd,
    nightlyBudgetUsd,
    yesterdayGymMinutes,
    yesterdaySteps,
    yesterdayHabitsCompleted,
    yesterdayHabitsTotal,
  } = input;

  let tone: BriefingVerdictOutput['tone'] = 'calm';
  let headline: string;

  if (alertsCount > 0) {
    tone = 'alert';
    headline = `${plural(alertsCount, 'overnight alert needs', 'overnight alerts need')} attention; ${plural(autoActionsCount, 'job', 'jobs')} finished automatically.`;
  } else if (waitingApprovalsCount > 0) {
    tone = 'action_needed';
    headline = `Overnight agents completed ${plural(autoActionsCount, 'job', 'jobs')}, with ${plural(waitingApprovalsCount, 'item', 'items')} waiting for your review.`;
  } else if (autoActionsCount > 0) {
    headline = `Overnight agents completed ${plural(autoActionsCount, 'job', 'jobs')} smoothly with zero blockers.`;
  } else {
    headline = 'All clear this morning. Ready to focus on your Top 3 priorities.';
  }

  const parts: string[] = [`Spend $${overnightSpendUsd.toFixed(2)} of $${nightlyBudgetUsd.toFixed(2)} cap`];
  if (yesterdayHabitsTotal > 0) {
    parts.push(`Yesterday ${yesterdayHabitsCompleted} of ${yesterdayHabitsTotal} habits`);
  }
  if (yesterdayGymMinutes > 0) {
    parts.push(`${yesterdayGymMinutes} min workout`);
  }
  if (yesterdaySteps > 0) {
    parts.push(`${yesterdaySteps.toLocaleString('en-US')} steps`);
  }

  return {
    headline,
    subtext: parts.join(' · '),
    tone,
  };
}

/**
 * Removes all bracketed content `(...)`, `[...]`, `{...}` and stray bracket characters
 * to strictly satisfy the Voice / TTS rule that never speaks words inside brackets.
 */
export function stripSpokenBrackets(text: string): string {
  let cleaned = text;
  // Iteratively strip nested bracketed groups
  let previous = '';
  while (cleaned !== previous) {
    previous = cleaned;
    cleaned = cleaned
      .replace(/\([^()]*\)/g, ' ')
      .replace(/\[[^[\]]*\]/g, ' ')
      .replace(/\{[^{}]*\}/g, ' ');
  }
  // Remove any leftover unmatched brackets and collapse whitespace
  return cleaned
    .replace(/[()[\]{}]/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Formats a concise, warm, strictly bracket-free Jarvis spoken morning or night briefing.
 */
export function formatJarvisSpokenBriefing(
  snapshot: Pick<
    MorningBriefingSnapshot,
    | 'kind'
    | 'verdictHeadline'
    | 'autoActionsCount'
    | 'waitingApprovalsCount'
    | 'alertsCount'
    | 'overnightSpendUsd'
    | 'nightlyBudgetUsd'
    | 'yesterdayGymMinutes'
    | 'yesterdaySteps'
    | 'yesterdayHabitsCompleted'
    | 'yesterdayHabitsTotal'
    | 'humanPlanTaskIds'
    | 'aiPlanTaskIds'
  >
): string {
  const greeting = snapshot.kind === 'night' ? 'Good evening.' : 'Good morning.';
  const sentences: string[] = [greeting, snapshot.verdictHeadline];

  if (snapshot.overnightSpendUsd > 0) {
    sentences.push(
      `Overnight spend was ${snapshot.overnightSpendUsd.toFixed(2)} dollars out of your ${snapshot.nightlyBudgetUsd.toFixed(2)} dollar cap.`
    );
  }

  const lifeFacts: string[] = [];
  if (snapshot.yesterdayHabitsTotal > 0) {
    lifeFacts.push(`${snapshot.yesterdayHabitsCompleted} of ${snapshot.yesterdayHabitsTotal} habits`);
  }
  if (snapshot.yesterdayGymMinutes > 0) {
    lifeFacts.push(`${snapshot.yesterdayGymMinutes} minutes of training`);
  }
  if (snapshot.yesterdaySteps > 0) {
    lifeFacts.push(`${snapshot.yesterdaySteps} steps`);
  }
  if (lifeFacts.length > 0) {
    sentences.push(`Yesterday you logged ${lifeFacts.join(', ')}.`);
  }

  const humanCount = snapshot.humanPlanTaskIds.length;
  const aiCount = snapshot.aiPlanTaskIds.length;
  if (humanCount > 0 || aiCount > 0) {
    sentences.push(
      `Today you have ${plural(humanCount, 'priority', 'priorities')} for yourself and ${plural(aiCount, 'task', 'tasks')} queued for your AI team.`
    );
  }

  return stripSpokenBrackets(sentences.join(' '));
}
