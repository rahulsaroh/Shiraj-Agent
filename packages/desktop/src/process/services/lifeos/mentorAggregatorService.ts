/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { LifeOsMentorSnapshot, LifeOsRoiSummary } from '@/common/lifeos/types';
import type { LifeOsStore } from './lifeOsStore';

export function computeRoiSummary(store: LifeOsStore): LifeOsRoiSummary {
  const entries = store.getData().roiLedger;
  let totalRevenue = 0;
  let totalCost = 0;
  const projectMap = new Map<string, { key: string; label: string; revenue: number; cost: number }>();

  for (const entry of entries) {
    if (entry.kind === 'revenue') totalRevenue += entry.amount;
    else totalCost += entry.amount;

    const key = entry.projectId ?? entry.departmentId ?? 'general';
    const current = projectMap.get(key) ?? {
      key,
      label: entry.projectId ?? entry.departmentId ?? 'General',
      revenue: 0,
      cost: 0,
    };
    if (entry.kind === 'revenue') current.revenue += entry.amount;
    else current.cost += entry.amount;
    projectMap.set(key, current);
  }

  return {
    totalRevenue,
    totalCost,
    netProfit: totalRevenue - totalCost,
    byProject: Array.from(projectMap.values()).map((row) => ({
      ...row,
      net: row.revenue - row.cost,
    })),
  };
}

/**
 * Read-only Root Mentor aggregator that gives the Mentor subhead full visibility
 * across departments, apps, YouTube channels, social accounts, habits, OKRs, and ROI.
 */
export class MentorAggregatorService {
  private readonly store: LifeOsStore;

  constructor(store: LifeOsStore) {
    this.store = store;
  }

  getSnapshot(todayDate: string = new Date().toISOString().slice(0, 10)): LifeOsMentorSnapshot {
    const data = this.store.getData();
    const roi = computeRoiSummary(this.store);

    const youtubeDepts = data.departments.filter((d) => d.kind === 'youtube');
    const socialDepts = data.departments.filter((d) => d.kind === 'social');
    const channelNames = new Set(data.contentPipeline.map((c) => c.channelName));
    const totalYoutubeChannels = Math.max(
      channelNames.size,
      youtubeDepts.reduce((sum, d) => sum + d.projectCount, 0)
    );
    const totalSocialAccounts = socialDepts.reduce((sum, d) => sum + d.projectCount, 0);

    const activeHabits = data.habits.filter((h) => h.active);
    const completedToday = activeHabits.filter((h) =>
      data.habitLogs.some((l) => l.habitId === h.habitId && l.date === todayDate && l.completed)
    ).length;
    const habitCompletionTodayPct =
      activeHabits.length > 0 ? Math.round((completedToday / activeHabits.length) * 100) : 0;

    const avgOkrProgressPct =
      data.okrs.length > 0
        ? Math.round(
            data.okrs.reduce((sum, okr) => {
              if (okr.target <= 0) return sum;
              return sum + Math.min(100, Math.round((okr.current / okr.target) * 100));
            }, 0) / data.okrs.length
          )
        : 0;

    const pendingConflicts = data.conflicts.filter((c) => c.resolution === 'pending').length;

    const highlights: string[] = [
      `Active departments: ${data.departments.length} | Apps: ${data.apps.length} | YouTube channels: ${totalYoutubeChannels}`,
      `Today's habit completion: ${habitCompletionTodayPct}% (${completedToday}/${activeHabits.length})`,
      `2027 OKR average progress: ${avgOkrProgressPct}% across ${data.okrs.length} goal(s)`,
      `Side-hustle ROI: ${roi.netProfit >= 0 ? '+' : ''}${roi.netProfit} net (${roi.totalRevenue} revenue / ${roi.totalCost} cost)`,
    ];

    if (pendingConflicts > 0) {
      highlights.push(`Action needed: ${pendingConflicts} pending Drive sync conflict(s) to resolve.`);
    }

    return {
      generatedAt: new Date().toISOString(),
      totalDepartments: data.departments.length,
      totalApps: data.apps.length,
      totalYoutubeChannels,
      totalSocialAccounts,
      habitCompletionTodayPct,
      activeOkrs: data.okrs.length,
      avgOkrProgressPct,
      netRoi: roi.netProfit,
      totalRevenue: roi.totalRevenue,
      totalCost: roi.totalCost,
      pendingConflicts,
      departments: data.departments,
      highlights,
    };
  }
}
