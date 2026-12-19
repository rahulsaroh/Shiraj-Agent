/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 4/9: Durable coaching rule history per org member.
 * Enables rollback, history audit, and selective import of rule changes.
 */

import type { ISqliteDriver } from '../drivers/ISqliteDriver';
import type { IMigration } from '../migrations';

export const migration_v46: IMigration = {
  version: 46,
  name: 'Phase 4/9: org_member_rule_history table for durable rule history and rollback',
  up: (db: ISqliteDriver) => {
    // Create org_member_rule_history table
    db.exec(`
      CREATE TABLE IF NOT EXISTS org_member_rule_history (
        id TEXT PRIMARY KEY,
        member_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        rule_text TEXT NOT NULL,
        source TEXT NOT NULL,
        promoted_from TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);

    // Index for efficient history queries per member
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_org_member_rule_history_member_version ON org_member_rule_history(member_id, version DESC)'
    );

    // Index for active rule lookups
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_org_member_rule_history_member_active ON org_member_rule_history(member_id, is_active, created_at DESC)'
    );

    // Foreign key would be ideal but SQLite FK enforcement is optional; rely on app-level integrity
  },
  down: async (_db: ISqliteDriver) => {
    // SQLite doesn't support DROP COLUMN easily - skip down migration
    // In production, would need table rebuild
  },
};

export const MIGRATIONS_V46: IMigration[] = [migration_v46];
