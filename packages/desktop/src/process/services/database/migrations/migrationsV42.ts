/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 2: Durable team-scoped data model
 * Adds org_teams, org_contracts, org_routed_runs, org_run_dispatch tables
 * for stable team_id/task_id and membership/contracts
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../drivers/ISqliteDriver';
import type { IMigration } from '../migrations';

const logger = createLogger('migrationsV42');

export const migration_v42: IMigration = {
  version: 42,
  name: 'Phase 2: Durable team-scoped data model (org_teams, org_contracts, org_routed_runs, org_run_dispatch)',
  up: (db: ISqliteDriver) => {
    // org_teams table - stable team identity
    db.exec(`CREATE TABLE IF NOT EXISTS org_teams (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      department_id TEXT NOT NULL,
      folder TEXT NOT NULL DEFAULT '',
      head_agent_id TEXT,
      member_ids TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (department_id) REFERENCES org_departments(id) ON DELETE CASCADE
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_teams_dept ON org_teams(department_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_teams_head ON org_teams(head_agent_id)');

    // org_contracts table - team capabilities and terms
    db.exec(`CREATE TABLE IF NOT EXISTS org_contracts (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL,
      capabilities TEXT NOT NULL DEFAULT '[]',
      terms TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (team_id) REFERENCES org_teams(id) ON DELETE CASCADE
    )`);
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_org_contracts_team ON org_contracts(team_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_contracts_version ON org_contracts(team_id, version)');

    // org_routed_runs table - task routing and execution tracking
    db.exec(`CREATE TABLE IF NOT EXISTS org_routed_runs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      team_id TEXT NOT NULL,
      from_node_id TEXT,
      to_node_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'running', 'completed', 'failed', 'paused', 'waiting')),
      started_at INTEGER,
      ended_at INTEGER,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (task_id) REFERENCES org_tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (team_id) REFERENCES org_teams(id) ON DELETE CASCADE
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_routed_runs_task ON org_routed_runs(task_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_routed_runs_team ON org_routed_runs(team_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_routed_runs_status ON org_routed_runs(status)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_routed_runs_to_node ON org_routed_runs(to_node_id)');

    // org_run_dispatch table - individual dispatch records
    db.exec(`CREATE TABLE IF NOT EXISTS org_run_dispatch (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'started', 'completed', 'failed', 'cancelled')),
      dispatched_at INTEGER NOT NULL,
      started_at INTEGER,
      completed_at INTEGER,
      error TEXT,
      FOREIGN KEY (run_id) REFERENCES org_routed_runs(id) ON DELETE CASCADE
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_run_dispatch_run ON org_run_dispatch(run_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_run_dispatch_agent ON org_run_dispatch(agent_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_run_dispatch_status ON org_run_dispatch(status)');

    logger.info('[Migration v42] Added Phase 2 durable team-scoped data model tables');
  },
  down: (_db: ISqliteDriver) => {
    logger.warn('[Migration v42] Rollback skipped: additive tables are safe to leave in place');
  },
};

export const MIGRATIONS_V42: IMigration[] = [migration_v42];
