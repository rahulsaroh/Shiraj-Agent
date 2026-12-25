/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import { migration_v47 } from '@/process/services/database/migrations/migrationsV47';
import { ALL_MIGRATIONS, getMigrationsToRun, runMigrations } from '@/process/services/database/migrations';
import { CURRENT_DB_VERSION } from '@/process/services/database/schema';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';

/** Fake driver capturing PRAGMA column list + exec SQL. */
const createFakeDriver = (existingCols: string[]): { driver: ISqliteDriver; execSql: string[] } => {
  const execSql: string[] = [];
  const driver = {
    prepare: vi.fn(() => ({
      all: () => existingCols.map((name) => ({ name })),
      get: vi.fn(),
      run: vi.fn(),
    })),
    exec: vi.fn((sql: string) => {
      execSql.push(sql);
    }),
    pragma: vi.fn(),
    transaction: vi.fn(),
    beginTransaction: vi.fn(),
    commitTransaction: vi.fn(),
    rollbackTransaction: vi.fn(),
    close: vi.fn(),
  } as unknown as ISqliteDriver;
  return { driver, execSql };
};

describe('migration v47 (Phase 7 repo columns)', () => {
  it('adds missing columns and creates UNIQUE partial index on repo_url', async () => {
    const { driver, execSql } = createFakeDriver(['id', 'name']);
    await migration_v47.up(driver);

    const joined = execSql.join('\n');
    expect(joined).toContain('ADD COLUMN repo_url TEXT');
    expect(joined).toContain('ADD COLUMN checkout_path TEXT');
    expect(joined).toContain("ADD COLUMN branch TEXT NOT NULL DEFAULT ''");
    expect(joined).toContain('ADD COLUMN subpath TEXT');
    expect(joined).toContain('CREATE UNIQUE INDEX IF NOT EXISTS idx_org_teams_repo_url');
    expect(joined).toContain('WHERE repo_url IS NOT NULL');
  });

  it('is idempotent when columns already exist', async () => {
    const all = ['id', 'repo_url', 'checkout_path', 'last_sync_sha', 'last_sync_at', 'branch', 'subpath'];
    const { driver, execSql } = createFakeDriver(all);
    await migration_v47.up(driver);

    expect(execSql.join('\n')).not.toContain('ADD COLUMN');
    expect(execSql.join('\n')).toContain('CREATE UNIQUE INDEX IF NOT EXISTS idx_org_teams_repo_url');
  });

  it('demotes duplicate canonical repo_url rows without deleting them, before creating the UNIQUE index', async () => {
    const all = ['id', 'repo_url', 'checkout_path', 'last_sync_sha', 'last_sync_at', 'branch', 'subpath'];
    const ops: Array<{ kind: 'exec' | 'run'; sql: string; params?: unknown[] }> = [];
    const driver = {
      prepare: vi.fn((sql: string) => ({
        all: () =>
          sql.includes('GROUP BY')
            ? [{ repo_url: 'https://github.com/owner/dup', n: 3 }]
            : all.map((name) => ({ name })),
        get: vi.fn(),
        run: vi.fn((...params: unknown[]) => {
          ops.push({ kind: 'run', sql, params });
        }),
      })),
      exec: vi.fn((sql: string) => {
        ops.push({ kind: 'exec', sql });
      }),
      pragma: vi.fn(),
      transaction: vi.fn(),
      beginTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      close: vi.fn(),
    } as unknown as ISqliteDriver;

    await migration_v47.up(driver);

    const dedupe = ops.filter((op) => op.kind === 'run');
    expect(dedupe).toHaveLength(1);
    // Demotion, never deletion: the migration runner has foreign_keys OFF, so a
    // DELETE would orphan the duplicates' tasks/members/chat links.
    expect(dedupe[0].sql).toContain('UPDATE org_teams SET repo_url = NULL');
    expect(dedupe[0].sql).not.toContain('DELETE');
    expect(dedupe[0].sql).toContain('ORDER BY created_at, rowid LIMIT 1');
    expect(dedupe[0].params).toEqual(['https://github.com/owner/dup', 'https://github.com/owner/dup']);

    // Demotion must precede the UNIQUE index, otherwise index creation aborts.
    const dedupeIndex = ops.indexOf(dedupe[0]);
    const indexOp = ops.findIndex((op) => op.kind === 'exec' && op.sql.includes('CREATE UNIQUE INDEX'));
    expect(indexOp).toBeGreaterThan(dedupeIndex);
  });

  it('skips the dedupe statement when no duplicate repo_url exists', async () => {
    const all = ['id', 'repo_url', 'checkout_path', 'last_sync_sha', 'last_sync_at', 'branch', 'subpath'];
    const run = vi.fn();
    const execSql: string[] = [];
    const driver = {
      prepare: vi.fn((sql: string) => ({
        all: () => (sql.includes('GROUP BY') ? [] : all.map((name) => ({ name }))),
        get: vi.fn(),
        run,
      })),
      exec: vi.fn((sql: string) => {
        execSql.push(sql);
      }),
      pragma: vi.fn(),
      transaction: vi.fn(),
      beginTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      close: vi.fn(),
    } as unknown as ISqliteDriver;

    await migration_v47.up(driver);

    expect(run).not.toHaveBeenCalled();
    expect(execSql.join('\n')).toContain('CREATE UNIQUE INDEX IF NOT EXISTS idx_org_teams_repo_url');
  });
});

/**
 * Regression guard for the Phase 7 review finding: CURRENT_DB_VERSION was 45 while
 * ALL_MIGRATIONS tops out at 47, so runLegacyDatabaseMigrations() never ran v46/v47.
 */
describe('database version contract (production upgrade reaches latest migration)', () => {
  it('CURRENT_DB_VERSION equals the highest registered migration', () => {
    const highest = Math.max(...ALL_MIGRATIONS.map((m) => m.version));
    expect(CURRENT_DB_VERSION).toBe(highest);
    expect(CURRENT_DB_VERSION).toBeGreaterThanOrEqual(51);
  });

  it('the production selection (40 -> CURRENT_DB_VERSION) includes v46, v47, v48 and v49', () => {
    const versions = getMigrationsToRun(40, CURRENT_DB_VERSION).map((m) => m.version);
    expect(versions).toContain(46);
    expect(versions).toContain(47);
    expect(versions).toContain(48);
    expect(versions).toContain(49);
    expect(versions).toEqual([...versions].toSorted((a, b) => a - b));
  });

  it('runMigrations executes v46, v47, v48 and v49 when upgrading a v45 database to CURRENT_DB_VERSION', () => {
    const ops: string[] = [];
    const driver = {
      prepare: vi.fn((sql: string) => ({
        all: () => (sql.includes('GROUP BY') ? [] : sql.includes('PRAGMA') ? [{ name: 'id' }, { name: 'name' }] : []),
        get: vi.fn(),
        run: vi.fn(),
      })),
      exec: vi.fn((sql: string) => {
        ops.push(sql);
      }),
      pragma: vi.fn(() => []),
      transaction: vi.fn((fn: () => void) => () => {
        fn();
      }),
      beginTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      close: vi.fn(),
    } as unknown as ISqliteDriver;

    runMigrations(driver, 45, CURRENT_DB_VERSION);

    const joined = ops.join('\n');
    // v46 ran: rule-history table + indexes.
    expect(joined).toContain('CREATE TABLE IF NOT EXISTS org_member_rule_history');
    expect(joined).toContain('idx_org_member_rule_history_member_active');
    // v47 ran: the six repo columns + UNIQUE partial index.
    expect(joined).toContain('ALTER TABLE org_teams ADD COLUMN repo_url TEXT');
    expect(joined).toContain('ALTER TABLE org_teams ADD COLUMN last_sync_at INTEGER');
    expect(joined).toContain('CREATE UNIQUE INDEX IF NOT EXISTS idx_org_teams_repo_url');
    // v48 ran: the operational-control tables are reconciled with their services.
    expect(joined).toContain('CREATE TABLE IF NOT EXISTS org_task_concurrency');
    expect(joined).toContain('CREATE UNIQUE INDEX IF NOT EXISTS idx_org_task_concurrency_team_slot');
    // v49 ran: the per-turn token usage a run's budget is charged from.
    expect(joined).toContain('CREATE TABLE IF NOT EXISTS org_run_token_usage');
  });

  it('a database already at CURRENT_DB_VERSION selects no migrations', () => {
    expect(getMigrationsToRun(CURRENT_DB_VERSION, CURRENT_DB_VERSION)).toEqual([]);
  });
});
