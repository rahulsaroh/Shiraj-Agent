/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ISqliteDriver } from './drivers/ISqliteDriver';
import { createLogger } from '@/common/utils/logger';
import { MIGRATIONS_V1_TO_13 } from './migrations/migrationsV1To13';
import { MIGRATIONS_V14_TO_27 } from './migrations/migrationsV14To27';
import { MIGRATIONS_V28_TO_40 } from './migrations/migrationsV28To40';
import { MIGRATIONS_V41 } from './migrations/migrationsV41';
import { MIGRATIONS_V42 } from './migrations/migrationsV42';
import { MIGRATIONS_V43 } from './migrations/migrationsV43';
import { MIGRATIONS_V44 } from './migrations/migrationsV44';
import { MIGRATIONS_V45 } from './migrations/migrationsV45';
import { MIGRATIONS_V46 } from './migrations/migrationsV46';
import { MIGRATIONS_V47 } from './migrations/migrationsV47';
import { MIGRATIONS_V48 } from './migrations/migrationsV48';
import { MIGRATIONS_V49 } from './migrations/migrationsV49';
import { MIGRATIONS_V50 } from './migrations/migrationsV50';
import { MIGRATIONS_V51 } from './migrations/migrationsV51';
import { MIGRATIONS_V52 } from './migrations/migrationsV52';

const logger = createLogger('migrations');

/**
 * Migration script definition
 *
 * `up` must be synchronous. It runs inside the transaction opened below, and a
 * synchronous transaction cannot wait for a promise: an `async` body would be
 * abandoned mid-flight, committing the transaction on the strength of a body
 * that may still throw and stamping the version past it. The upgrade runner
 * refuses that shape rather than failing open.
 */
export interface IMigration {
  version: number; // Target version after this migration
  name: string; // Migration name for logging
  up: (db: ISqliteDriver) => void; // Upgrade script
  down: (db: ISqliteDriver) => void; // Downgrade script (for rollback)
}

/** Run a migration body and refuse a promise, which would escape the transaction. */
function runSynchronousMigrationBody(stage: string, body: () => unknown): void {
  const result = body();
  if (result && typeof (result as { then?: unknown }).then === 'function') {
    // The body has been abandoned; the failure below is the one to report, so
    // swallow whatever it settles with rather than raising a second report.
    void Promise.resolve(result as PromiseLike<unknown>).catch((): undefined => undefined);
    throw new Error(
      `[Migrations] ${stage} returned a promise; migration bodies must be synchronous so a failure rolls the transaction back.`
    );
  }
}

/**
 * All migrations in order
 */
export const ALL_MIGRATIONS: IMigration[] = [
  ...MIGRATIONS_V1_TO_13,
  ...MIGRATIONS_V14_TO_27,
  ...MIGRATIONS_V28_TO_40,
  ...MIGRATIONS_V41,
  ...MIGRATIONS_V42,
  ...MIGRATIONS_V43,
  ...MIGRATIONS_V44,
  ...MIGRATIONS_V45,
  ...MIGRATIONS_V46,
  ...MIGRATIONS_V47,
  ...MIGRATIONS_V48,
  ...MIGRATIONS_V49,
  ...MIGRATIONS_V50,
  ...MIGRATIONS_V51,
  ...MIGRATIONS_V52,
];

/**
 * Get migrations needed to upgrade from one version to another
 */
export function getMigrationsToRun(fromVersion: number, toVersion: number): IMigration[] {
  return ALL_MIGRATIONS.filter((m) => m.version > fromVersion && m.version <= toVersion).toSorted(
    (a, b) => a.version - b.version
  );
}

/**
 * Get migrations needed to downgrade from one version to another
 */
export function getMigrationsToRollback(fromVersion: number, toVersion: number): IMigration[] {
  return ALL_MIGRATIONS.filter((m) => m.version > toVersion && m.version <= fromVersion).toSorted(
    (a, b) => b.version - a.version
  );
}

/**
 * Run migrations in a transaction
 */
export function runMigrations(db: ISqliteDriver, fromVersion: number, toVersion: number): void {
  if (fromVersion === toVersion) {
    logger.info('[Migrations] Already at target version');
    return;
  }

  if (fromVersion > toVersion) {
    throw new Error(`[Migrations] Downgrade not supported in production. Use rollbackMigration() for testing only.`);
  }

  const migrations = getMigrationsToRun(fromVersion, toVersion);

  if (migrations.length === 0) {
    logger.info(`[Migrations] No migrations needed from v${fromVersion} to v${toVersion}`);
    return;
  }

  logger.info(`[Migrations] Running ${migrations.length} migrations from v${fromVersion} to v${toVersion}`);

  // Disable foreign keys BEFORE the transaction to allow table recreation
  // (DROP TABLE + CREATE TABLE). PRAGMA foreign_keys cannot be changed inside
  // a transaction — it is silently ignored.
  // See: https://www.sqlite.org/lang_altertable.html#otheralter
  db.pragma('foreign_keys = OFF');

  // Run all migrations in a single transaction
  const runAll = db.transaction(() => {
    for (const migration of migrations) {
      try {
        logger.info(`[Migrations] Running migration v${migration.version}: ${migration.name}`);
        runSynchronousMigrationBody(`Migration v${migration.version} (${migration.name}) up()`, () => migration.up(db));

        logger.info(`[Migrations] ✓ Migration v${migration.version} completed`);
      } catch (error) {
        console.error(`[Migrations] ✗ Migration v${migration.version} failed:`, error);
        throw error; // Transaction will rollback
      }
    }

    // Verify foreign key integrity after all migrations
    const fkViolations = db.pragma('foreign_key_check') as unknown[];
    if (fkViolations.length > 0) {
      console.error('[Migrations] Foreign key violations detected:', fkViolations);
      throw new Error(`[Migrations] Foreign key check failed: ${fkViolations.length} violation(s)`);
    }
  });

  try {
    runAll();
    logger.info(`[Migrations] All migrations completed successfully`);
  } catch (error) {
    console.error('[Migrations] Migration failed, all changes rolled back:', error);
    throw error;
  } finally {
    // Re-enable foreign keys regardless of success or failure
    db.pragma('foreign_keys = ON');
  }
}

/**
 * Rollback migrations (for testing/emergency use)
 * WARNING: This can cause data loss!
 */
export function rollbackMigrations(db: ISqliteDriver, fromVersion: number, toVersion: number): void {
  if (fromVersion <= toVersion) {
    throw new Error('[Migrations] Cannot rollback to a higher or equal version');
  }

  const migrations = getMigrationsToRollback(fromVersion, toVersion);

  if (migrations.length === 0) {
    logger.info(`[Migrations] No rollback needed from v${fromVersion} to v${toVersion}`);
    return;
  }

  logger.info(`[Migrations] Rolling back ${migrations.length} migrations from v${fromVersion} to v${toVersion}`);
  console.warn('[Migrations] WARNING: This may cause data loss!');

  // Disable foreign keys BEFORE the transaction (same reason as runMigrations)
  db.pragma('foreign_keys = OFF');

  // Run all rollbacks in a single transaction
  const rollbackAll = db.transaction(() => {
    for (const migration of migrations) {
      try {
        logger.info(`[Migrations] Rolling back migration v${migration.version}: ${migration.name}`);
        migration.down(db);

        logger.info(`[Migrations] ✓ Rollback v${migration.version} completed`);
      } catch (error) {
        console.error(`[Migrations] ✗ Rollback v${migration.version} failed:`, error);
        throw error; // Transaction will rollback
      }
    }

    // Verify foreign key integrity after rollback
    const fkViolations = db.pragma('foreign_key_check') as unknown[];
    if (fkViolations.length > 0) {
      console.error('[Migrations] Foreign key violations detected after rollback:', fkViolations);
      throw new Error(`[Migrations] Foreign key check failed: ${fkViolations.length} violation(s)`);
    }
  });

  try {
    rollbackAll();
    logger.info(`[Migrations] All rollbacks completed successfully`);
  } catch (error) {
    console.error('[Migrations] Rollback failed:', error);
    throw error;
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

/**
 * Get migration history
 * Now simplified - just returns the current version
 */
export function getMigrationHistory(db: ISqliteDriver): Array<{ version: number; name: string; timestamp: number }> {
  const currentVersion = db.pragma('user_version', { simple: true }) as number;

  // Return a simple array with just the current version
  return [
    {
      version: currentVersion,
      name: `Current schema version`,
      timestamp: Date.now(),
    },
  ];
}

/**
 * Check if a specific migration has been applied
 * Now simplified - checks if current version >= target version
 */
export function isMigrationApplied(db: ISqliteDriver, version: number): boolean {
  const currentVersion = db.pragma('user_version', { simple: true }) as number;
  return currentVersion >= version;
}
