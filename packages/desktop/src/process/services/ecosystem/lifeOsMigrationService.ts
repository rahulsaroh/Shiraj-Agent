/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import type { LifeOsStoreData } from '@/common/lifeos/types';
import { createLogger } from '@/common/utils/logger';
import { EcosystemRepository } from './ecosystemRepository';

const logger = createLogger('lifeOsMigration');

export const LIFEOS_MIGRATION_MARKER_KEY = 'eco_lifeos_json_migrated_v1';

export type LifeOsMigrationCounts = {
  apps: number;
  habits: number;
  habitLogs: number;
  metrics: number;
  okrs: number;
  contentItems: number;
  roiEntries: number;
};

export type LifeOsMigrationResult = {
  migrated: boolean;
  skipped: boolean;
  reason?: string;
  sourceFilePath: string;
  counts: LifeOsMigrationCounts;
};

function emptyCounts(): LifeOsMigrationCounts {
  return {
    apps: 0,
    habits: 0,
    habitLogs: 0,
    metrics: 0,
    okrs: 0,
    contentItems: 0,
    roiEntries: 0,
  };
}

/**
 * One-time idempotent migration from legacy `userData/lifeos-store.json` into
 * SQLite (`eco_*` + `org_goals`). Records a marker in `org_state` so it runs at
 * most once and preserves the original JSON file on disk as a backup.
 */
export async function migrateLifeOsJsonToSqlite(options: {
  repository?: EcosystemRepository;
  jsonFilePath: string;
}): Promise<LifeOsMigrationResult> {
  const repo = options.repository ?? EcosystemRepository.getInstance();
  const db = await repo.getDriver();
  const counts = emptyCounts();

  const existingMarker = db.prepare('SELECT value FROM org_state WHERE key = ?').get(LIFEOS_MIGRATION_MARKER_KEY) as
    | { value: string }
    | undefined;
  if (existingMarker) {
    return {
      migrated: false,
      skipped: true,
      reason: 'already_migrated',
      sourceFilePath: options.jsonFilePath,
      counts,
    };
  }

  if (!fs.existsSync(options.jsonFilePath)) {
    return {
      migrated: false,
      skipped: true,
      reason: 'source_file_missing',
      sourceFilePath: options.jsonFilePath,
      counts,
    };
  }

  let parsed: Partial<LifeOsStoreData>;
  try {
    parsed = JSON.parse(fs.readFileSync(options.jsonFilePath, 'utf-8')) as Partial<LifeOsStoreData>;
  } catch (error) {
    logger.warn('[LifeOsMigration] Failed to parse legacy JSON store:', error);
    return {
      migrated: false,
      skipped: true,
      reason: 'invalid_json',
      sourceFilePath: options.jsonFilePath,
      counts,
    };
  }

  const now = Date.now();

  for (const app of parsed.apps ?? []) {
    await repo.upsertAppProduct({
      id: `app-${app.appId}`,
      projectId: app.projectId ?? null,
      departmentId: app.departmentId ?? null,
      appId: app.appId,
      name: app.name,
      kind: app.platforms.includes('web') && !app.platforms.includes('android') ? 'website' : 'mobile_app',
      platforms: app.platforms,
      status: 'active',
      activeVersion: null,
      isFeaturedActive: false,
      exePath: app.windowsExePath ?? null,
      uriScheme: app.uriScheme ?? null,
      webUrl: app.webUrl ?? null,
      repoUrl: null,
      driveFolderId: app.driveFolderId ?? null,
      spreadsheetId: app.spreadsheetId ?? null,
      allowedActions: app.allowedActions ?? [],
      updatedAt: Date.parse(app.updatedAt) || now,
    });
    counts.apps += 1;
  }

  for (const habit of parsed.habits ?? []) {
    await repo.upsertHabit({
      id: habit.habitId,
      departmentId: null,
      projectId: null,
      goalId: null,
      appId: habit.appId ?? null,
      externalSheetId: null,
      name: habit.name,
      category: 'Life',
      cadence: habit.cadence,
      targetValue: null,
      targetUnit: habit.targetLabel ?? null,
      targetPerWeek:
        habit.cadence === 'weekdays' ? 5 : habit.cadence === 'weekends' ? 2 : habit.cadence === 'weekly' ? 1 : 7,
      active: habit.active,
      colorToken: null,
    });
    counts.habits += 1;
  }

  for (const log of parsed.habitLogs ?? []) {
    await repo.upsertHabitLog({
      habitId: log.habitId,
      dateKey: log.date,
      completed: log.completed,
      value: log.value ?? null,
      unit: log.unit ?? null,
      notes: log.notes ?? null,
      source: log.source,
      syncId: log.syncId,
      updatedAt: Date.parse(log.updatedAt) || now,
    });
    counts.habitLogs += 1;
  }

  for (const metric of parsed.metrics ?? []) {
    const labelLower = metric.label.toLowerCase();
    if (labelLower.includes('step')) {
      await repo.upsertStepsDaily({
        dateKey: metric.date,
        steps: Math.round(metric.value),
        goalSteps: 8000,
        distanceKm: 0,
        activeMinutes: 0,
        calories: 0,
        hourlySteps: [],
        sourceDevice: metric.source,
        syncId: `steps:${metric.date}`,
        updatedAt: Date.parse(metric.updatedAt) || now,
      });
    } else if (labelLower.includes('exercise') || labelLower.includes('workout')) {
      await repo.upsertHealthDailyLog({
        dateKey: metric.date,
        exerciseMinutes: metric.value,
        source: metric.source,
        updatedAt: Date.parse(metric.updatedAt) || now,
      });
    } else if (labelLower.includes('sleep')) {
      await repo.upsertHealthDailyLog({
        dateKey: metric.date,
        sleepHours: metric.value,
        source: metric.source,
        updatedAt: Date.parse(metric.updatedAt) || now,
      });
    } else {
      await repo.upsertConnectorSnapshot({
        connectorId: `legacy-lifeos:${metric.appId}`,
        entityKey: `${metric.date}:${metric.label}`,
        payload: metric as unknown as Record<string, unknown>,
        fetchedAt: Date.parse(metric.updatedAt) || now,
      });
    }
    counts.metrics += 1;
  }

  for (const okr of parsed.okrs ?? []) {
    const updatedAt = Date.parse(okr.updatedAt) || now;
    db.prepare(
      `INSERT INTO org_goals (
         id, name, description, outcome, target_date, department_id, owner_member_id,
         status, linked_project_ids, linked_task_ids, created_at, updated_at,
         horizon, quarter, metric_label, metric_current, metric_target, metric_unit
       ) VALUES (?, ?, NULL, ?, NULL, ?, NULL, 'active', '[]', '[]', ?, ?, 'year_2027', ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         quarter = excluded.quarter,
         metric_label = excluded.metric_label,
         metric_current = excluded.metric_current,
         metric_target = excluded.metric_target,
         metric_unit = excluded.metric_unit,
         updated_at = excluded.updated_at`
    ).run(
      okr.id,
      okr.title,
      `${okr.metric}: ${okr.current}/${okr.target}${okr.unit ? ` ${okr.unit}` : ''}`,
      okr.departmentId ?? null,
      updatedAt,
      updatedAt,
      okr.quarter,
      okr.metric,
      okr.current,
      okr.target,
      okr.unit ?? null
    );
    counts.okrs += 1;
  }

  for (const item of parsed.contentPipeline ?? []) {
    await repo.upsertContentItem({
      id: item.id,
      channelId: null,
      channelName: item.channelName,
      projectId: null,
      platform: 'youtube',
      format: 'long_video',
      title: item.title,
      stage: item.stage,
      scriptPath: null,
      artifactPath: null,
      scheduledAt: item.scheduledDate ? Date.parse(item.scheduledDate) || null : null,
      publishedAt: item.stage === 'published' ? Date.parse(item.updatedAt) || now : null,
      publishRecordId: null,
      postUrl: item.url ?? null,
      views: item.views ?? 0,
      comments: 0,
      autoGenerated: false,
      autonomyPolicy: 'approval_required',
      updatedAt: Date.parse(item.updatedAt) || now,
    });
    counts.contentItems += 1;
  }

  for (const entry of parsed.roiLedger ?? []) {
    await repo.addRoiEntry({
      id: entry.id,
      departmentId: entry.departmentId ?? null,
      projectId: entry.projectId ?? null,
      label: entry.label,
      kind: entry.kind,
      amount: entry.amount,
      currency: entry.currency || 'USD',
      dateKey: entry.date,
      notes: entry.notes ?? null,
    });
    counts.roiEntries += 1;
  }

  db.prepare(
    `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(
    LIFEOS_MIGRATION_MARKER_KEY,
    JSON.stringify({ migratedAt: now, sourceFilePath: options.jsonFilePath, counts }),
    now
  );

  logger.info('[LifeOsMigration] Migrated legacy lifeos-store.json into SQLite:', counts);
  return {
    migrated: true,
    skipped: false,
    sourceFilePath: options.jsonFilePath,
    counts,
  };
}
