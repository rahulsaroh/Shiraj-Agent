/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 3: the per-turn usage table reaches an existing database through the
 * path production actually runs.
 *
 * Registering a migration is not the same as shipping it. The startup migrator
 * upgrades a database only as far as `CURRENT_DB_VERSION`, so a migration whose
 * version sits above that ceiling is registered, selected by nothing, and
 * silently never applied. These tests build a database at the previous version,
 * hand it to the production entry point, and require the upgrade to land: the
 * ceiling moved, the table exists, and reopening the same file at the new
 * version is a no-op rather than a re-run.
 *
 * Everything below runs the real startup migrator against a disposable SQLite
 * file. The driver implementation is the only substitution, because
 * better-sqlite3 cannot load under this sandbox's Node ABI.
 */

import fs from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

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
  harness.dataDir = mkdtempSync(joinPath(tmpdir(), 'aionui-phase3-upgrade-'));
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
import { runLegacyDatabaseMigrations } from '@process/services/database/runLegacyDatabaseMigrations';
import { CURRENT_DB_VERSION, getDatabaseVersion, setDatabaseVersion } from '@process/services/database/schema';

const PREVIOUS_VERSION = 48;
const dbPath = () => join(harness.dataDir, 'aionui.db');

function tableExists(driver: ISqliteDriver, table: string): boolean {
  return !!driver.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ? LIMIT 1').get('table', table);
}

beforeAll(() => {
  fs.mkdirSync(harness.dataDir, { recursive: true });

  // An installation as it stands before this change: everything up to v48
  // applied, stamped with the version the startup migrator stopped at. What the
  // version stamp buys is the upgrade decision itself, so the fixture is left at
  // the base catalog rather than dragging in the legacy chain — that chain reads
  // tables only a real legacy database has, and the v49 step below creates a new
  // table without depending on any of its contents.
  const driver = createTestDatabase(dbPath());
  setDatabaseVersion(driver, PREVIOUS_VERSION);
  driver.close();
});

afterAll(() => {
  try {
    fs.rmSync(harness.dataDir, { recursive: true, force: true });
  } catch {
    // Windows keeps handles on the SQLite file briefly; the temp dir is disposable.
  }
});

describe('the ceiling and the registry agree', () => {
  it('keeps the startup migrator reaching the highest registered migration', () => {
    expect(CURRENT_DB_VERSION).toBeGreaterThan(PREVIOUS_VERSION);
  });
});

describe('a v48 database upgrades to the usage table through startup', () => {
  it('runs the v49 upgrade on open and reports the new version', async () => {
    const result = await runLegacyDatabaseMigrations(dbPath());

    expect(result).toMatchObject({ fromVersion: PREVIOUS_VERSION, toVersion: CURRENT_DB_VERSION, migrated: true });
    expect(CURRENT_DB_VERSION).toBeGreaterThanOrEqual(PREVIOUS_VERSION + 1);

    // The upgrade landed in the file, not just in the result object.
    const reopened = createTestDatabase(dbPath());
    try {
      expect(getDatabaseVersion(reopened)).toBe(CURRENT_DB_VERSION);
      expect(tableExists(reopened, 'org_run_token_usage')).toBe(true);
    } finally {
      reopened.close();
    }
  });

  it('treats the next startup as already current and changes nothing', async () => {
    const reopened = createTestDatabase(dbPath());
    const columnsBefore = reopened
      .prepare(`SELECT name FROM pragma_table_info('org_run_token_usage') ORDER BY name`)
      .all();
    reopened.close();

    const result = await runLegacyDatabaseMigrations(dbPath());

    expect(result).toMatchObject({ fromVersion: CURRENT_DB_VERSION, toVersion: CURRENT_DB_VERSION, migrated: false });

    const after = createTestDatabase(dbPath());
    try {
      expect(after.prepare(`SELECT name FROM pragma_table_info('org_run_token_usage') ORDER BY name`).all()).toEqual(
        columnsBefore
      );
      // The interval the startup migrator sat at matters: an unset version
      // re-runs the whole migration chain, so a stamp is part of the upgrade.
      expect(getDatabaseVersion(after)).toBe(CURRENT_DB_VERSION);
    } finally {
      after.close();
    }
  });
});
