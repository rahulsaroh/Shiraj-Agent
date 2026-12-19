/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 6/8: Team permanence + standalone Organization Projects migration
 * Teams become permanent home for folder/head/teammates/chats
 * Migrate existing org work to team scope; retire standalone Organization Projects
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../drivers/ISqliteDriver';
import type { IMigration } from '../migrations';

const logger = createLogger('migrationsV44');

export const migration_v44: IMigration = {
  version: 44,
  name: 'Phase 6/8: Team permanence + standalone Organization Projects migration',
  up: (db: ISqliteDriver) => {
    // Add team-scoped fields to existing tables. A catalog that never reached
    // the backend's v26 baseline does not have some of these tables at all —
    // widening is this migration's job, creating them is not.
    const hasTable = (name: string): boolean =>
      !!db.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ? LIMIT 1').get('table', name);

    // org_conversations: add team_id for team-scoped chats
    const convCols = new Set<string>();
    db.prepare('PRAGMA table_info(org_conversations)')
      .all()
      .forEach((row: { name: string }) => convCols.add(row.name));

    if (hasTable('org_conversations') && !convCols.has('team_id')) {
      db.exec('ALTER TABLE org_conversations ADD COLUMN team_id TEXT REFERENCES org_teams(id) ON DELETE CASCADE');
      db.exec('CREATE INDEX IF NOT EXISTS idx_org_conversations_team ON org_conversations(team_id)');
    }

    // org_directives: add team_id for team-scoped directives
    const dirCols = new Set<string>();
    db.prepare('PRAGMA table_info(org_directives)')
      .all()
      .forEach((row: { name: string }) => dirCols.add(row.name));

    if (hasTable('org_directives') && !dirCols.has('team_id')) {
      db.exec('ALTER TABLE org_directives ADD COLUMN team_id TEXT REFERENCES org_teams(id) ON DELETE CASCADE');
      db.exec('CREATE INDEX IF NOT EXISTS idx_org_directives_team ON org_directives(team_id)');
    }

    // org_notifications: add team_id for team-scoped notifications
    const notifCols = new Set<string>();
    db.prepare('PRAGMA table_info(org_notifications)')
      .all()
      .forEach((row: { name: string }) => notifCols.add(row.name));

    if (hasTable('org_notifications') && !notifCols.has('team_id')) {
      db.exec('ALTER TABLE org_notifications ADD COLUMN team_id TEXT REFERENCES org_teams(id) ON DELETE CASCADE');
      db.exec('CREATE INDEX IF NOT EXISTS idx_org_notifications_team ON org_notifications(team_id)');
    }

    // org_chat_threads: add team_id for team-scoped threads
    const threadCols = new Set<string>();
    db.prepare('PRAGMA table_info(org_chat_threads)')
      .all()
      .forEach((row: { name: string }) => threadCols.add(row.name));

    if (hasTable('org_chat_threads') && !threadCols.has('team_id')) {
      db.exec('ALTER TABLE org_chat_threads ADD COLUMN team_id TEXT REFERENCES org_teams(id) ON DELETE CASCADE');
      db.exec('CREATE INDEX IF NOT EXISTS idx_org_chat_threads_team ON org_chat_threads(team_id)');
    }

    // org_project_migrations table - tracks migration status for existing projects
    db.exec(`CREATE TABLE IF NOT EXISTS org_project_migrations (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      team_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'migrated', 'verified', 'failed')),
      migrated_at INTEGER,
      verified_at INTEGER,
      error TEXT,
      FOREIGN KEY (project_id) REFERENCES org_projects(id) ON DELETE CASCADE,
      FOREIGN KEY (team_id) REFERENCES org_teams(id) ON DELETE SET NULL
    )`);
    db.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_org_project_migrations_project ON org_project_migrations(project_id)'
    );
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_project_migrations_status ON org_project_migrations(status)');

    // org_project_migration_mappings table - explicit project-to-team mappings
    db.exec(`CREATE TABLE IF NOT EXISTS org_project_migration_mappings (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      team_id TEXT NOT NULL,
      preserve_folder INTEGER NOT NULL DEFAULT 1,
      preserve_chats INTEGER NOT NULL DEFAULT 1,
      preserve_tasks INTEGER NOT NULL DEFAULT 1,
      preserve_backend_links INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (project_id) REFERENCES org_projects(id) ON DELETE CASCADE,
      FOREIGN KEY (team_id) REFERENCES org_teams(id) ON DELETE CASCADE
    )`);
    db.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_org_project_migration_mappings_project ON org_project_migration_mappings(project_id)'
    );
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_org_project_migration_mappings_team ON org_project_migration_mappings(team_id)'
    );

    logger.info('[Migration v44] Added Phase 6/8 team permanence and Organization Projects migration support');
  },
  down: (_db: ISqliteDriver) => {
    logger.warn('[Migration v44] Rollback skipped: additive columns/tables are safe to leave in place');
  },
};

export const MIGRATIONS_V44: IMigration[] = [migration_v44];
