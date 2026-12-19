/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 2/3: Add routing_contract column to org_tasks for routing contract persistence
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../drivers/ISqliteDriver';
import type { IMigration } from '../migrations';

const logger = createLogger('migrationsV45');

export const migration_v45: IMigration = {
  version: 45,
  name: 'Add routing_contract column to org_tasks',
  up: (db: ISqliteDriver) => {
    const cols = new Set<string>();
    db.prepare('PRAGMA table_info(org_tasks)')
      .all()
      .forEach((row: { name: string }) => cols.add(row.name));

    if (!cols.has('routing_contract')) {
      db.exec('ALTER TABLE org_tasks ADD COLUMN routing_contract TEXT');
      logger.info('[Migration v45] Added routing_contract column to org_tasks');
    }
  },
  down: (_db: ISqliteDriver) => {
    logger.warn('[Migration v45] Rollback skipped: additive column is safe to leave in place');
  },
};

export const MIGRATIONS_V45: IMigration[] = [migration_v45];
