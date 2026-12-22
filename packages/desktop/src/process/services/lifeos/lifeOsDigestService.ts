/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { LifeOsBriefing, LifeOsHabitLog, LifeOsMetricSnapshot, LifeOsRoutineCheckIn } from '@/common/lifeos/types';
import type { GoogleDriveSyncService } from './googleDriveSyncService';
import type { LifeOsStore } from './lifeOsStore';

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function yesterdayIsoDate(date: string): string {
  const base = new Date(`${date}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() - 1);
  return base.toISOString().slice(0, 10);
}

/**
 * Generates Morning & Good-Night briefings across synced apps, habits, channels,
 * and OKRs, and logs spoken check-ins back into the shared Google Drive sync queue.
 */
export class LifeOsDigestService {
  private readonly store: LifeOsStore;
  private readonly sync: GoogleDriveSyncService;

  constructor(store: LifeOsStore, sync: GoogleDriveSyncService) {
    this.store = store;
    this.sync = sync;
  }

  recordMetric(snapshot: LifeOsMetricSnapshot): LifeOsMetricSnapshot {
    const saved = this.store.upsertMetric(snapshot);
    this.sync.queueRecordWrite({
      syncId: `metric-${snapshot.appId}-${snapshot.date}-${snapshot.label.toLowerCase().replace(/\s+/g, '_')}`,
      appId: snapshot.appId,
      kind: 'metric',
      updatedAt: snapshot.updatedAt,
      source: snapshot.source,
      version: 1,
      payload: snapshot as unknown as Record<string, unknown>,
    });
    return saved;
  }

  logHabit(input: {
    habitId: string;
    date?: string;
    completed: boolean;
    value?: number;
    unit?: string;
    notes?: string;
  }): LifeOsHabitLog {
    const date = input.date ?? todayIsoDate();
    const updatedAt = new Date().toISOString();
    const data = this.store.getData();
    const habit = data.habits.find((h) => h.habitId === input.habitId);
    const appId = habit?.appId ?? 'aionui_habits';

    const log: LifeOsHabitLog = {
      syncId: `habit-${input.habitId}-${date}`,
      habitId: input.habitId,
      date,
      completed: input.completed,
      value: input.value,
      unit: input.unit,
      notes: input.notes,
      source: 'aionui',
      updatedAt,
    };

    this.store.upsertHabitLog(log);
    this.sync.queueRecordWrite({
      syncId: log.syncId,
      appId,
      kind: 'habit_log',
      updatedAt,
      source: 'aionui',
      version: 1,
      payload: log as unknown as Record<string, unknown>,
    });
    return log;
  }

  buildMorningBriefing(date: string = todayIsoDate()): LifeOsBriefing {
    const data = this.store.getData();
    const yesterday = yesterdayIsoDate(date);
    const activeHabits = data.habits.filter((h) => h.active);
    const yesterdayLogs = new Set(
      data.habitLogs.filter((l) => l.date === yesterday && l.completed).map((l) => l.habitId)
    );

    const completedHabits = activeHabits.filter((h) => yesterdayLogs.has(h.habitId));
    const missedHabits = activeHabits.filter((h) => !yesterdayLogs.has(h.habitId));
    const metrics = data.metrics.filter((m) => m.date === yesterday);
    const activeChannels = new Set(data.contentPipeline.map((c) => c.channelName)).size;

    const metricPhrase =
      metrics.length > 0
        ? metrics.map((m) => `${m.label}: ${m.value}${m.unit ? ` ${m.unit}` : ''}`).join(', ')
        : 'no app metrics synced yet for yesterday';

    const spokenSummary = [
      `Good morning. Here is your briefing for ${date}.`,
      `Yesterday's app metrics: ${metricPhrase}.`,
      activeHabits.length > 0
        ? `Habits completed yesterday: ${completedHabits.length} of ${activeHabits.length}.`
        : 'No active habits configured yet.',
      `Tracking ${data.apps.length} app(s), ${activeChannels} channel(s), and ${data.okrs.length} 2027 OKR(s).`,
    ].join(' ');

    return {
      kind: 'morning',
      date,
      generatedAt: new Date().toISOString(),
      headline: `Morning Briefing — ${date}`,
      metrics,
      completedHabits,
      missedHabits,
      activeAppCount: data.apps.length,
      activeChannelCount: activeChannels,
      activeOkrCount: data.okrs.length,
      spokenSummary,
    };
  }

  buildGoodNightCheckIns(date: string = todayIsoDate()): LifeOsRoutineCheckIn[] {
    const data = this.store.getData();
    const activeHabits = data.habits.filter((h) => h.active);
    const todayLogs = new Map(data.habitLogs.filter((l) => l.date === date).map((l) => [l.habitId, l]));

    return activeHabits.map((habit) => {
      const log = todayLogs.get(habit.habitId);
      const completed = Boolean(log?.completed);
      return {
        date,
        habitId: habit.habitId,
        habitName: habit.name,
        completed,
        value: log?.value,
        unit: log?.unit,
        prompt: completed
          ? `${habit.name} is already logged as complete today.`
          : `You haven't logged "${habit.name}" yet today. Did you complete it, or want to log it now?`,
      };
    });
  }

  buildGoodNightBriefing(date: string = todayIsoDate()): LifeOsBriefing {
    const data = this.store.getData();
    const activeHabits = data.habits.filter((h) => h.active);
    const todayLogs = new Set(data.habitLogs.filter((l) => l.date === date && l.completed).map((l) => l.habitId));
    const completedHabits = activeHabits.filter((h) => todayLogs.has(h.habitId));
    const missedHabits = activeHabits.filter((h) => !todayLogs.has(h.habitId));
    const metrics = data.metrics.filter((m) => m.date === date);
    const activeChannels = new Set(data.contentPipeline.map((c) => c.channelName)).size;

    const spokenSummary =
      missedHabits.length === 0
        ? `Good night routine: you completed all ${completedHabits.length} tracked habits today.`
        : `Good night routine: ${completedHabits.length} of ${activeHabits.length} habits logged. Remaining: ${missedHabits.map((h) => h.name).join(', ')}. Tell me which ones you finished and I will log and sync them.`;

    return {
      kind: 'night',
      date,
      generatedAt: new Date().toISOString(),
      headline: `Good Night Routine — ${date}`,
      metrics,
      completedHabits,
      missedHabits,
      activeAppCount: data.apps.length,
      activeChannelCount: activeChannels,
      activeOkrCount: data.okrs.length,
      spokenSummary,
    };
  }
}
