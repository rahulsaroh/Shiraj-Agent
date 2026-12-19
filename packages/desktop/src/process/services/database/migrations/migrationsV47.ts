/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 7: Repository-backed teams.
 * Adds repo_url/checkout_path/last_sync_sha/last_sync_at/branch/subpath
 * to org_teams plus a UNIQUE index on repo_url so exactly one persistent
 * team exists per repository identity (canonical URL only).
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../drivers/ISqliteDriver';
import type { IMigration } from '../migrations';

const logger = createLogger('migrationsV47');

const COLUMNS: Array<{ name: string; ddl: string }> = [
  { name: 'repo_url', ddl: 'ALTER TABLE org_teams ADD COLUMN repo_url TEXT' },
  { name: 'checkout_path', ddl: 'ALTER TABLE org_teams ADD COLUMN checkout_path TEXT' },
  { name: 'last_sync_sha', ddl: 'ALTER TABLE org_teams ADD COLUMN last_sync_sha TEXT' },
  { name: 'last_sync_at', ddl: 'ALTER TABLE org_teams ADD COLUMN last_sync_at INTEGER' },
  { name: 'branch', ddl: "ALTER TABLE org_teams ADD COLUMN branch TEXT NOT NULL DEFAULT ''" },
  { name: 'subpath', ddl: 'ALTER TABLE org_teams ADD COLUMN subpath TEXT' },
];

export const migration_v47: IMigration = {
  version: 47,
  name: 'Phase 7: repo columns + UNIQUE(repo_url) on org_teams',
  up: (db: ISqliteDriver) => {
    const cols = new Set<string>();
    db.prepare('PRAGMA table_info(org_teams)')
      .all()
      .forEach((row: { name: string }) => cols.add(row.name));

    for (const { name, ddl } of COLUMNS) {
      if (!cols.has(name)) {
        db.exec(ddl);
        logger.info(`[Migration v47] Added column ${name} to org_teams`);
      }
    }

    // Existing duplicate canonical repo_urls would make the UNIQUE index fail and
    // abort the whole upgrade. Earlier builds inserted per attach, so duplicates are
    // the same repository attached twice. Keep the earliest row as the repo team and
    // demote later duplicates to plain teams (repo_url = NULL) instead of deleting:
    // the migration runner sets PRAGMA foreign_keys = OFF, so ON DELETE CASCADE/SET
    // NULL would not fire and their tasks/members/chat links would be orphaned.
    // Demoted rows keep their identity and history; only their repo claim is dropped.
    const dups = db
      .prepare(
        'SELECT repo_url, COUNT(*) AS n FROM org_teams WHERE repo_url IS NOT NULL GROUP BY repo_url HAVING n > 1'
      )
      .all() as Array<{ repo_url: string; n: number }>;
    for (const dup of dups) {
      const demoted = db
        .prepare(
          `UPDATE org_teams SET repo_url = NULL WHERE repo_url = ? AND id NOT IN (
             SELECT id FROM org_teams WHERE repo_url = ? ORDER BY created_at, rowid LIMIT 1
           )`
        )
        .run(dup.repo_url, dup.repo_url);
      logger.warn(
        `[Migration v47] Demoted ${dup.n - 1} duplicate org_teams row(s) for repo_url "${dup.repo_url}" to plain teams (kept earliest)`,
        { changes: typeof demoted?.changes === 'number' ? demoted.changes : undefined }
      );
    }

    db.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_org_teams_repo_url ON org_teams(repo_url) WHERE repo_url IS NOT NULL'
    );
  },
  down: (_db: ISqliteDriver) => {
    logger.warn('[Migration v47] Rollback skipped: additive columns/index are safe to leave in place');
  },
};

export const MIGRATIONS_V47: IMigration[] = [migration_v47];
