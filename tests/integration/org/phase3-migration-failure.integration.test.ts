/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 3: a migration that fails takes the whole upgrade down with it.
 *
 * The startup migrator runs every migration inside one transaction and stamps
 * the version only after that transaction commits. A body that throws must
 * therefore leave nothing behind: not the tables it created, not the tables an
 * earlier migration in the same run created, and not a version stamp claiming
 * the work is done.
 *
 * The case that motivated this file: bodies declared `async`. A synchronous
 * transaction cannot wait for a promise, so such a body was abandoned mid-flight
 * — its throw became an unhandled rejection, the transaction committed on the
 * strength of a body that had already died, and the version advanced past it.
 * The runner now refuses that shape outright.
 *
 * The failure is injected by swapping the registered v49 for a body that fails.
 * Everything else runs the real registry, the real migrator, and the real
 * startup entry point against a disposable SQLite file; the driver
 * implementation is the only substitution, because better-sqlite3 cannot load
 * under this sandbox's Node ABI.
 */

import fs from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({ dataDir: '' }));

vi.mock('electron', () => ({
  app: { getPath: () => harness.dataDir },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { on: () => undefined, handle: () => undefined, removeHandler: () => undefined },
}));

vi.mock('@process/utils', async (importOriginal) => {
  const original = await importOriginal<typeof import('@process/utils')>();
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: joinPath } = await import('node:path');
  harness.dataDir = mkdtempSync(joinPath(tmpdir(), 'aionui-phase3-migration-failure-'));
  return { ...original, getDataPath: () => harness.dataDir };
});

vi.mock('@/process/services/database/drivers/BetterSqlite3Driver', async () => {
  const { createTestDatabase } = await import('../../unit/pipeline/testDbHelper');
  const TestDriver = function (dbPath: string) {
    return createTestDatabase(dbPath);
  } as unknown as typeof import('@/process/services/database/drivers/BetterSqlite3Driver').BetterSqlite3Driver;
  return { BetterSqlite3Driver: TestDriver };
});

import { createTestDatabase } from '../../unit/pipeline/testDbHelper';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { ALL_MIGRATIONS, type IMigration } from '@process/services/database/migrations';
import { runLegacyDatabaseMigrations } from '@process/services/database/runLegacyDatabaseMigrations';
import { CURRENT_DB_VERSION, getDatabaseVersion, setDatabaseVersion } from '@process/services/database/schema';

const PROBE_TABLE = 'migration_failure_probe';
const EARLIER_MIGRATION_TABLE = 'org_job_queue';

const v49Index = ALL_MIGRATIONS.findIndex((migration) => migration.version === CURRENT_DB_VERSION);
const realV49 = ALL_MIGRATIONS[v49Index];

function dbPath(name: string): string {
  return join(harness.dataDir, `${name}.db`);
}

/** A disposable database as an installation stands before the upgrade. */
function seedDatabase(name: string, version: number): string {
  const path = dbPath(name);
  const driver = createTestDatabase(path);
  setDatabaseVersion(driver, version);
  driver.close();
  return path;
}

function inspect<T>(path: string, read: (driver: ISqliteDriver) => T): T {
  const driver = createTestDatabase(path);
  try {
    return read(driver);
  } finally {
    driver.close();
  }
}

function tableExists(driver: ISqliteDriver, table: string): boolean {
  return !!driver.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ? LIMIT 1').get('table', table);
}

/** Swap the registered v49 for a body that fails, leaving the probe table behind first. */
function injectFailingV49(up: IMigration['up']): void {
  ALL_MIGRATIONS.splice(v49Index, 1, { ...realV49, up });
}

beforeAll(() => {
  fs.mkdirSync(harness.dataDir, { recursive: true });
});

beforeEach(() => {
  if (ALL_MIGRATIONS[v49Index] !== realV49) ALL_MIGRATIONS.splice(v49Index, 1, realV49);
});

afterEach(() => {
  ALL_MIGRATIONS.splice(v49Index, 1, realV49);
});

afterAll(() => {
  try {
    fs.rmSync(harness.dataDir, { recursive: true, force: true });
  } catch {
    // Windows keeps handles on the SQLite file briefly; the temp dir is disposable.
  }
});

describe('a failing migration cannot commit', () => {
  it('rolls back the whole run, including migrations that succeeded before it', async () => {
    // Started at 47, so this run has two steps: the real v48, then a v49 that
    // fails. Both must disappear.
    const path = seedDatabase('rollback-run', CURRENT_DB_VERSION - 2);

    injectFailingV49((db) => {
      db.exec(`CREATE TABLE ${PROBE_TABLE} (id TEXT PRIMARY KEY)`);
      throw new Error('injected migration failure');
    });

    await expect(runLegacyDatabaseMigrations(path)).rejects.toThrow('injected migration failure');

    const state = inspect(path, (driver) => ({
      version: getDatabaseVersion(driver),
      probe: tableExists(driver, PROBE_TABLE),
      earlierMigration: tableExists(driver, EARLIER_MIGRATION_TABLE),
    }));
    expect(state).toEqual({ version: CURRENT_DB_VERSION - 2, probe: false, earlierMigration: false });
  });

  it('refuses an async body instead of abandoning it mid-transaction', async () => {
    const path = seedDatabase('async-body', CURRENT_DB_VERSION - 1);

    // The shape that used to fail open: the body runs, fails, and the promise
    // carrying the failure is dropped while the transaction commits.
    injectFailingV49(async (db) => {
      db.exec(`CREATE TABLE ${PROBE_TABLE} (id TEXT PRIMARY KEY)`);
      throw new Error('injected async migration failure');
    });

    await expect(runLegacyDatabaseMigrations(path)).rejects.toThrow(/must be synchronous/);

    const state = inspect(path, (driver) => ({
      version: getDatabaseVersion(driver),
      probe: tableExists(driver, PROBE_TABLE),
    }));
    expect(state).toEqual({ version: CURRENT_DB_VERSION - 1, probe: false });
  });
});

describe('a healthy upgrade is unaffected', () => {
  it('still upgrades v48 through CURRENT_DB_VERSION on startup', async () => {
    const path = seedDatabase('healthy', 48);

    const result = await runLegacyDatabaseMigrations(path);

    expect(result).toMatchObject({
      fromVersion: 48,
      toVersion: CURRENT_DB_VERSION,
      migrated: true,
    });
    const state = inspect(path, (driver) => ({
      version: getDatabaseVersion(driver),
      usageTable: tableExists(driver, 'org_run_token_usage'),
      ecosystemTable: tableExists(driver, 'eco_habits'),
    }));
    expect(state).toEqual({ version: CURRENT_DB_VERSION, usageTable: true, ecosystemTable: true });
  });

  it('upgrades an unversioned desktop catalog through the whole chain', async () => {
    // The legacy path: a catalog with no version stamp of its own, needing
    // everything from the base. It carries no backend-owned tables, so the
    // migrations that widen those tables have to skip them and keep going.
    const path = seedDatabase('legacy-catalog', 0);

    const result = await runLegacyDatabaseMigrations(path);

    expect(result).toMatchObject({ fromVersion: 0, toVersion: CURRENT_DB_VERSION, migrated: true });
    const state = inspect(path, (driver) => ({
      version: getDatabaseVersion(driver),
      conversations: tableExists(driver, 'org_conversations'),
      teams: tableExists(driver, 'org_teams'),
      usageTable: tableExists(driver, 'org_run_token_usage'),
      directiveColumns: (driver.prepare('PRAGMA table_info(org_directives)').all() as { name: string }[]).map(
        (column) => column.name
      ),
    }));
    expect(state).toMatchObject({ version: CURRENT_DB_VERSION, conversations: false, teams: true, usageTable: true });
    // The tables that are there are widened; only the absent one is skipped.
    expect(state.directiveColumns).toContain('team_id');
  });
});
