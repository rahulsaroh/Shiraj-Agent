/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 1A (v50): 2027 Ecosystem org table extensions, durable job queue,
 * SQLite artifacts registry, connector vault/state/snapshots, and SQLite cost budgets.
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../drivers/ISqliteDriver';
import type { IMigration } from '../migrations';

const logger = createLogger('migrationsV50');

function getTableColumns(db: ISqliteDriver, tableName: string): Set<string> {
  const cols = new Set<string>();
  const rows = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  for (const row of rows) {
    cols.add(row.name);
  }
  return cols;
}

export const migration_v50: IMigration = {
  version: 50,
  name: 'Phase 1A: 2027 Ecosystem org extensions, job queue, artifacts, connectors & cost budgets',
  up: (db: ISqliteDriver): void => {
    // 1. Extend org_tasks (idempotent column guards)
    const taskCols = getTableColumns(db, 'org_tasks');
    if (taskCols.size > 0) {
      if (!taskCols.has('execution_owner')) {
        db.exec(
          `ALTER TABLE org_tasks ADD COLUMN execution_owner TEXT NOT NULL DEFAULT 'ai' CHECK(execution_owner IN ('human', 'ai', 'shared'))`
        );
      }
      if (!taskCols.has('horizon')) {
        db.exec(
          `ALTER TABLE org_tasks ADD COLUMN horizon TEXT NOT NULL DEFAULT 'today' CHECK(horizon IN ('today', 'week', 'month', 'year_2027'))`
        );
      }
      if (!taskCols.has('time_block_start')) {
        db.exec('ALTER TABLE org_tasks ADD COLUMN time_block_start INTEGER');
      }
      if (!taskCols.has('time_block_end')) {
        db.exec('ALTER TABLE org_tasks ADD COLUMN time_block_end INTEGER');
      }
      if (!taskCols.has('estimated_minutes')) {
        db.exec('ALTER TABLE org_tasks ADD COLUMN estimated_minutes INTEGER');
      }
      if (!taskCols.has('run_id')) {
        db.exec('ALTER TABLE org_tasks ADD COLUMN run_id TEXT');
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_org_tasks_horizon_status ON org_tasks(horizon, status)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_org_tasks_exec_owner ON org_tasks(execution_owner, status)');
    }

    // 2. Extend org_goals (idempotent column guards)
    const goalCols = getTableColumns(db, 'org_goals');
    if (goalCols.size > 0) {
      if (!goalCols.has('horizon')) {
        db.exec(
          `ALTER TABLE org_goals ADD COLUMN horizon TEXT NOT NULL DEFAULT 'year_2027' CHECK(horizon IN ('today', 'week', 'month', 'year_2027'))`
        );
      }
      if (!goalCols.has('quarter')) {
        db.exec('ALTER TABLE org_goals ADD COLUMN quarter TEXT');
      }
      if (!goalCols.has('metric_label')) {
        db.exec('ALTER TABLE org_goals ADD COLUMN metric_label TEXT');
      }
      if (!goalCols.has('metric_current')) {
        db.exec('ALTER TABLE org_goals ADD COLUMN metric_current REAL');
      }
      if (!goalCols.has('metric_target')) {
        db.exec('ALTER TABLE org_goals ADD COLUMN metric_target REAL');
      }
      if (!goalCols.has('metric_unit')) {
        db.exec('ALTER TABLE org_goals ADD COLUMN metric_unit TEXT');
      }
    }

    // 3. Extend org_departments (idempotent column guard)
    const deptCols = getTableColumns(db, 'org_departments');
    if (deptCols.size > 0 && !deptCols.has('kind')) {
      db.exec(
        `ALTER TABLE org_departments ADD COLUMN kind TEXT NOT NULL DEFAULT 'general' CHECK(kind IN ('apps', 'youtube', 'social', 'freelance', 'life', 'mentor', 'general'))`
      );
    }

    // 4. Durable non-blocking overnight/scheduled job queue
    db.exec(`
      CREATE TABLE IF NOT EXISTS org_job_queue (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT UNIQUE NOT NULL,
        source_type TEXT NOT NULL CHECK(source_type IN ('cron', 'recurring_task', 'connector_sync', 'briefing', 'manual')),
        source_id TEXT NOT NULL,
        name TEXT NOT NULL,
        department_id TEXT,
        project_id TEXT,
        team_id TEXT,
        directive TEXT NOT NULL,
        timezone TEXT,
        category TEXT NOT NULL DEFAULT 'autonomous_safe' CHECK(category IN ('autonomous_safe', 'approval_required')),
        autonomy_policy TEXT NOT NULL DEFAULT 'approval_required' CHECK(autonomy_policy IN ('approval_required', 'auto_after_verified')),
        status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'running', 'retry_wait', 'completed', 'failed', 'dead_letter', 'cancelled')),
        attempt INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        side_effect_possible INTEGER NOT NULL DEFAULT 0,
        scheduled_at INTEGER NOT NULL,
        next_attempt_at INTEGER NOT NULL,
        started_at INTEGER,
        finished_at INTEGER,
        run_id TEXT,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_job_queue_status_next ON org_job_queue(status, next_attempt_at)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_job_queue_source ON org_job_queue(source_type, source_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_job_queue_scheduled ON org_job_queue(scheduled_at DESC)');

    // 5. Durable SQLite artifacts table (fast overnight briefing queries)
    db.exec(`
      CREATE TABLE IF NOT EXISTS org_artifacts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'file',
        path TEXT NOT NULL,
        label TEXT,
        mime_type TEXT,
        size_bytes INTEGER,
        content_hash TEXT,
        metadata TEXT,
        created_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_artifacts_run ON org_artifacts(run_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_artifacts_created ON org_artifacts(created_at DESC)');

    // 6. Encrypted connector credentials vault (electron.safeStorage blobs)
    db.exec(`
      CREATE TABLE IF NOT EXISTS connector_credentials (
        id TEXT PRIMARY KEY,
        connector_type TEXT NOT NULL,
        account_label TEXT NOT NULL,
        encrypted_blob TEXT NOT NULL,
        scopes TEXT NOT NULL DEFAULT '[]',
        expires_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(connector_type, account_label)
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_connector_credentials_type ON connector_credentials(connector_type)');

    // 7. Connector runtime circuit-breaker & quota state
    db.exec(`
      CREATE TABLE IF NOT EXISTS connector_state (
        connector_id TEXT PRIMARY KEY,
        connector_type TEXT NOT NULL,
        label TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'unconnected',
        circuit_state TEXT NOT NULL DEFAULT 'closed',
        last_synced_at INTEGER,
        last_error TEXT,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        cooldown_until INTEGER,
        quota_used INTEGER NOT NULL DEFAULT 0,
        quota_limit INTEGER,
        record_count INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_connector_state_type ON connector_state(connector_type)');

    // 8. Stale-while-revalidate connector snapshot cache
    db.exec(`
      CREATE TABLE IF NOT EXISTS connector_snapshots (
        id TEXT PRIMARY KEY,
        connector_id TEXT NOT NULL,
        entity_key TEXT NOT NULL,
        payload TEXT NOT NULL,
        fetched_at INTEGER NOT NULL,
        expires_at INTEGER,
        UNIQUE(connector_id, entity_key)
      )
    `);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_connector_snapshots_connector ON connector_snapshots(connector_id, fetched_at DESC)'
    );

    // 9. SQLite Organization cost budgets (main-process enforced; fixes localStorage bug)
    db.exec(`
      CREATE TABLE IF NOT EXISTS org_cost_budgets (
        id TEXT PRIMARY KEY,
        scope_type TEXT NOT NULL CHECK(scope_type IN ('run', 'nightly', 'team_daily', 'department_monthly', 'org_daily')),
        scope_id TEXT NOT NULL,
        amount_usd REAL NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(scope_type, scope_id)
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_cost_budgets_scope ON org_cost_budgets(scope_type, scope_id)');

    // Seed default $5/night cap idempotently
    const now = Date.now();
    db.prepare(
      `INSERT OR IGNORE INTO org_cost_budgets (id, scope_type, scope_id, amount_usd, enabled, created_at, updated_at)
       VALUES (?, 'nightly', 'global', 5.0, 1, ?, ?)`
    ).run('budget-nightly-default', now, now);

    logger.info('[Migration v50] Applied 2027 Ecosystem org extensions & infrastructure tables');
  },
  down: (db: ISqliteDriver): void => {
    db.exec('DROP TABLE IF EXISTS org_cost_budgets');
    db.exec('DROP TABLE IF EXISTS connector_snapshots');
    db.exec('DROP TABLE IF EXISTS connector_state');
    db.exec('DROP TABLE IF EXISTS connector_credentials');
    db.exec('DROP TABLE IF EXISTS org_artifacts');
    db.exec('DROP TABLE IF EXISTS org_job_queue');
    logger.warn('[Migration v50] Dropped infrastructure tables; additive columns left in place');
  },
};

export const MIGRATIONS_V50: IMigration[] = [migration_v50];
