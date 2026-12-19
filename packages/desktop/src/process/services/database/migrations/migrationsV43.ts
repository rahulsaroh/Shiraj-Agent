/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 3: Durable task/run tracking + cancellation + folder boundary
 * Adds state machine, concurrency limits, cancellation, folder boundary enforcement
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../drivers/ISqliteDriver';
import type { IMigration } from '../migrations';

const logger = createLogger('migrationsV43');

export const migration_v43: IMigration = {
  version: 43,
  name: 'Phase 3: Durable task/run tracking + cancellation + folder boundary',
  up: (db: ISqliteDriver) => {
    // Add state machine columns to org_tasks for durable execution tracking
    const cols = new Set<string>();
    db.prepare('PRAGMA table_info(org_tasks)')
      .all()
      .forEach((row: { name: string }) => cols.add(row.name));

    if (!cols.has('run_state')) {
      db.exec(
        `ALTER TABLE org_tasks ADD COLUMN run_state TEXT NOT NULL DEFAULT 'queued' CHECK(run_state IN ('queued', 'running', 'blocked', 'failed', 'cancelled', 'completed'))`
      );
    }
    if (!cols.has('run_started_at')) {
      db.exec('ALTER TABLE org_tasks ADD COLUMN run_started_at INTEGER');
    }
    if (!cols.has('run_ended_at')) {
      db.exec('ALTER TABLE org_tasks ADD COLUMN run_ended_at INTEGER');
    }
    if (!cols.has('run_error')) {
      db.exec('ALTER TABLE org_tasks ADD COLUMN run_error TEXT');
    }
    if (!cols.has('concurrency_slot')) {
      db.exec('ALTER TABLE org_tasks ADD COLUMN concurrency_slot INTEGER');
    }
    if (!cols.has('folder_path')) {
      db.exec('ALTER TABLE org_tasks ADD COLUMN folder_path TEXT');
    }
    if (!cols.has('team_id')) {
      db.exec('ALTER TABLE org_tasks ADD COLUMN team_id TEXT REFERENCES org_teams(id) ON DELETE SET NULL');
    }

    // Add indexes for run state and concurrency
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_tasks_run_state ON org_tasks(run_state)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_tasks_team_run ON org_tasks(team_id, run_state)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_tasks_concurrency ON org_tasks(team_id, concurrency_slot)');

    // org_task_concurrency table - tracks active runs per team
    db.exec(`CREATE TABLE IF NOT EXISTS org_task_concurrency (
      team_id TEXT PRIMARY KEY,
      max_concurrent INTEGER NOT NULL DEFAULT 3,
      active_slots INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (team_id) REFERENCES org_teams(id) ON DELETE CASCADE
    )`);

    // org_task_cancellations table - tracks cancellation requests
    db.exec(`CREATE TABLE IF NOT EXISTS org_task_cancellations (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      requested_by TEXT NOT NULL,
      requested_at INTEGER NOT NULL,
      reason TEXT,
      processed_at INTEGER,
      FOREIGN KEY (task_id) REFERENCES org_tasks(id) ON DELETE CASCADE
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_task_cancellations_task ON org_task_cancellations(task_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_task_cancellations_status ON org_task_cancellations(processed_at)');

    // org_folder_boundary table - enforces team folder boundaries
    db.exec(`CREATE TABLE IF NOT EXISTS org_folder_boundary (
      team_id TEXT PRIMARY KEY,
      root_path TEXT NOT NULL,
      allow_subfolders INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (team_id) REFERENCES org_teams(id) ON DELETE CASCADE
    )`);

    logger.info('[Migration v43] Added Phase 3 durable task/run tracking, concurrency, cancellation, folder boundary');
  },
  down: (_db: ISqliteDriver) => {
    logger.warn('[Migration v43] Rollback skipped: additive columns/tables are safe to leave in place');
  },
};

export const MIGRATIONS_V43: IMigration[] = [migration_v43];
