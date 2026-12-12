/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Migration v41 (Phase R2): persist the full execution target on
 * `org_directives` so an interrupted run can be resumed with the exact same
 * target, backend conversation, attachments and system prompt after a
 * main-process restart — without going back to the renderer.
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../drivers/ISqliteDriver';
import type { IMigration } from '../migrations';

const logger = createLogger('migrationsV41');

const ADDED_COLUMNS: Array<[string, string]> = [
  ['target_type', 'TEXT'],
  ['target_id', 'TEXT'],
  ['backend_conversation_id', 'TEXT'],
  ['files_json', 'TEXT'],
  ['system_prompt', 'TEXT'],
];

export const migration_v41: IMigration = {
  version: 41,
  name: 'org_directives execution target (R2 durable resume)',
  up: (db: ISqliteDriver) => {
    const existing = new Set(
      db
        .prepare("SELECT name FROM pragma_table_info('org_directives')")
        .all()
        .map((row) => (row as { name?: unknown }).name)
    );
    for (const [column, type] of ADDED_COLUMNS) {
      if (!existing.has(column)) {
        db.exec(`ALTER TABLE org_directives ADD COLUMN ${column} ${type}`);
      }
    }
    logger.info('[Migration v41] Added org_directives execution-target columns');
  },
  down: (_db: ISqliteDriver) => {
    logger.warn('[Migration v41] Rollback skipped: additive columns are safe to leave in place');
  },
};

export const MIGRATIONS_V41: IMigration[] = [migration_v41];
