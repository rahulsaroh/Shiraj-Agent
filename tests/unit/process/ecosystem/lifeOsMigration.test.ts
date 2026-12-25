/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LifeOsStoreData } from '@/common/lifeos/types';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { runMigrations } from '@process/services/database/migrations';
import { CURRENT_DB_VERSION } from '@process/services/database/schema';
import { EcosystemRepository } from '@process/services/ecosystem/ecosystemRepository';
import {
  LIFEOS_MIGRATION_MARKER_KEY,
  migrateLifeOsJsonToSqlite,
} from '@process/services/ecosystem/lifeOsMigrationService';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';

describe('migrateLifeOsJsonToSqlite', () => {
  let db: ISqliteDriver;
  let repo: EcosystemRepository;
  let tmpDir: string;
  let jsonPath: string;

  beforeEach(() => {
    db = createInMemoryTestDb();
    runMigrations(db, 49, CURRENT_DB_VERSION);
    repo = new EcosystemRepository(db);
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-lifeos-mig-'));
    jsonPath = path.join(tmpDir, 'lifeos-store.json');
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('imports legacy lifeos-store.json into SQLite once, preserves backup JSON, and skips subsequent runs', async () => {
    const legacy: LifeOsStoreData = {
      version: 1,
      apps: [
        {
          appId: 'ai_gym_mentor',
          name: 'AI Gym Mentor',
          platforms: ['android', 'windows'],
          uriScheme: 'gymmentor://',
          allowedActions: ['open', 'start_workout'],
          updatedAt: '2026-12-20T10:00:00Z',
        },
      ],
      habits: [
        {
          habitId: 'h-walk',
          name: 'Morning Walk',
          cadence: 'daily',
          targetLabel: '30 min',
          active: true,
        },
      ],
      habitLogs: [
        {
          syncId: 'habit-h-walk-2026-12-24',
          habitId: 'h-walk',
          date: '2026-12-24',
          completed: true,
          value: 35,
          unit: 'min',
          source: 'aionui',
          updatedAt: '2026-12-24T08:00:00Z',
        },
      ],
      metrics: [
        {
          appId: 'step_count',
          date: '2026-12-24',
          label: 'Daily Steps',
          value: 8750,
          unit: 'steps',
          source: 'mobile_app',
          updatedAt: '2026-12-24T21:00:00Z',
        },
        {
          appId: 'ai_gym_mentor',
          date: '2026-12-24',
          label: 'Exercise Minutes',
          value: 50,
          unit: 'min',
          source: 'mobile_app',
          updatedAt: '2026-12-24T19:00:00Z',
        },
      ],
      syncRecords: [],
      conflicts: [],
      offlineQueue: [],
      departments: [],
      okrs: [
        {
          id: 'okr-yt-2027',
          quarter: '2027-Q1',
          departmentId: 'dept-yt',
          title: 'Publish 30 YouTube Videos',
          metric: 'videos',
          current: 8,
          target: 30,
          unit: 'videos',
          updatedAt: '2026-12-24T12:00:00Z',
        },
      ],
      contentPipeline: [
        {
          id: 'vid-1',
          channelName: 'Shiraj Builds',
          title: '2027 AI Operating System',
          stage: 'script',
          scheduledDate: '2027-01-05',
          views: 0,
          updatedAt: '2026-12-24T12:00:00Z',
        },
      ],
      roiLedger: [
        {
          id: 'roi-1',
          departmentId: 'dept-freelance',
          label: 'Upwork Milestone 1',
          kind: 'revenue',
          amount: 1500,
          currency: 'USD',
          date: '2026-12-20',
        },
      ],
    };

    fs.writeFileSync(jsonPath, JSON.stringify(legacy, null, 2), 'utf-8');

    const first = await migrateLifeOsJsonToSqlite({ repository: repo, jsonFilePath: jsonPath });
    expect(first.migrated).toBe(true);
    expect(first.skipped).toBe(false);
    expect(first.counts).toEqual({
      apps: 1,
      habits: 1,
      habitLogs: 1,
      metrics: 2,
      okrs: 1,
      contentItems: 1,
      roiEntries: 1,
    });

    // Original JSON must remain intact on disk as backup
    expect(fs.existsSync(jsonPath)).toBe(true);

    // Verify records landed in SQLite
    expect(await repo.listAppProducts()).toHaveLength(1);
    expect(await repo.listHabits(true)).toHaveLength(1);
    expect(await repo.listHabitLogs()).toHaveLength(1);
    expect((await repo.getStepsDaily('2026-12-24'))?.steps).toBe(8750);
    expect((await repo.getHealthDailyLog('2026-12-24'))?.exerciseMinutes).toBe(50);
    expect(await repo.listContentItems()).toHaveLength(1);
    expect(await repo.listRoiEntries()).toHaveLength(1);

    const okrGoal = db
      .prepare('SELECT name, quarter, metric_current, metric_target FROM org_goals WHERE id = ?')
      .get('okr-yt-2027') as {
      name: string;
      quarter: string;
      metric_current: number;
      metric_target: number;
    };
    expect(okrGoal).toEqual({
      name: 'Publish 30 YouTube Videos',
      quarter: '2027-Q1',
      metric_current: 8,
      metric_target: 30,
    });

    const marker = db.prepare('SELECT value FROM org_state WHERE key = ?').get(LIFEOS_MIGRATION_MARKER_KEY);
    expect(marker).toBeTruthy();

    // Second invocation skips cleanly
    const second = await migrateLifeOsJsonToSqlite({ repository: repo, jsonFilePath: jsonPath });
    expect(second.migrated).toBe(false);
    expect(second.skipped).toBe(true);
    expect(second.reason).toBe('already_migrated');
  });

  it('skips gracefully when legacy JSON file does not exist', async () => {
    const res = await migrateLifeOsJsonToSqlite({
      repository: repo,
      jsonFilePath: path.join(tmpDir, 'nonexistent.json'),
    });
    expect(res.migrated).toBe(false);
    expect(res.skipped).toBe(true);
    expect(res.reason).toBe('source_file_missing');
  });
});
