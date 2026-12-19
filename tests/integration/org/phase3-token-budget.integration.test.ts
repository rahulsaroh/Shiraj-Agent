/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 3: a run's token budget is charged only what a turn proved it spent.
 *
 * The budget is enforced against explicit per-turn counters, attributed to the
 * run and turn that reported them. Context occupancy (`used`) says how full the
 * window was and cumulative cost says what the session has cost so far; neither
 * is what this turn spent, so neither is charged. A turn that reports no
 * counters is charged nothing — an unproven number is never invented.
 *
 * Because the counters are recorded in the database, they outlive the process
 * that saw them, and because the row is keyed by (run, turn) a completion frame
 * delivered twice — a reconnect, a replay, a restart mid-dispatch — cannot make
 * one turn count twice.
 *
 * Everything below runs the real budget module and the real migration against a
 * disposable SQLite file. The driver implementation is the only substitution,
 * because better-sqlite3 cannot load under this sandbox's Node ABI.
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
  harness.dataDir = mkdtempSync(joinPath(tmpdir(), 'aionui-phase3-tokens-'));
  return { ...original, getDataPath: () => harness.dataDir };
});

vi.mock('@/process/services/database/drivers/BetterSqlite3Driver', async () => {
  const { createTestDatabase } = await import('../../unit/pipeline/testDbHelper');
  const TestDriver = function (dbPath: string) {
    return createTestDatabase(dbPath);
  } as unknown as typeof import('@/process/services/database/drivers/BetterSqlite3Driver').BetterSqlite3Driver;
  return { BetterSqlite3Driver: TestDriver };
});

import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { ALL_MIGRATIONS, getMigrationsToRun } from '@process/services/database/migrations';
import { MIGRATIONS_V49 } from '@process/services/database/migrations/migrationsV49';
import { orgStorageService } from '@process/services/org/orgStorageService';
import {
  assertRunTokenBudget,
  getRunTokensSpent,
  recordTurnTokenUsage,
  recordTurnUsageFromFrame,
  readRunTokenBudget,
  RUN_TOKEN_BUDGET_KEY,
  turnTokenCountersFromFrame,
  type TurnTokenCounters,
} from '@process/services/org/orgTokenBudget';

const RUN_ID = 'run-task-budget';
const OTHER_RUN_ID = 'run-task-budget-other';
const NO_COUNTERS: TurnTokenCounters = {
  inputTokens: 0,
  outputTokens: 0,
  cachedReadTokens: 0,
  cachedWriteTokens: 0,
  cachedTokens: 0,
  thoughtTokens: 0,
};

let driver: ISqliteDriver;
let restarted: ISqliteDriver;

function setBudget(tokens: number | null): void {
  if (tokens === null) {
    driver.prepare('DELETE FROM org_state WHERE key = ?').run(RUN_TOKEN_BUDGET_KEY);
    return;
  }
  driver
    .prepare('INSERT OR REPLACE INTO org_state (key, value, updated_at) VALUES (?, ?, ?)')
    .run(RUN_TOKEN_BUDGET_KEY, String(tokens), Date.now());
}

function usageRow(runId: string, turnId: string) {
  return driver
    .prepare(
      'SELECT input_tokens, output_tokens, thought_tokens FROM org_run_token_usage WHERE run_id = ? AND turn_id = ?'
    )
    .get(runId, turnId);
}

function usageRowCount(runId: string): number {
  const row = driver.prepare('SELECT COUNT(*) AS n FROM org_run_token_usage WHERE run_id = ?').get(runId) as {
    n: number;
  };
  return row.n;
}

beforeAll(async () => {
  fs.mkdirSync(harness.dataDir, { recursive: true });
  driver = await orgStorageService.getDriver();
  for (const migration of MIGRATIONS_V49) migration.up(driver);
});

afterAll(() => {
  try {
    restarted?.close();
    driver?.close();
  } catch {
    // Already closed; nothing to release.
  }
  try {
    fs.rmSync(harness.dataDir, { recursive: true, force: true });
  } catch {
    // Windows keeps handles on the SQLite file briefly; the temp dir is disposable.
  }
});

describe('per-turn usage comes only from explicit counters', () => {
  it('is registered as an upgrade every database passes through', () => {
    // The watchdog above the module is only real if the table is created on the
    // upgrade path, not just when a test names the migration.
    expect(ALL_MIGRATIONS.some((migration) => migration.version === 49)).toBe(true);
    expect(getMigrationsToRun(48, 49).map((migration) => migration.version)).toEqual([49]);
  });

  it.each([
    {
      name: 'counters nested under the usage payload',
      frame: { type: 'finish', data: { usage: { _meta: { input_tokens: 120, output_tokens: 30 } } } },
      expected: { ...NO_COUNTERS, inputTokens: 120, outputTokens: 30 },
    },
    {
      name: 'counters sitting directly on the usage payload, under their aliases',
      frame: { type: 'finish', data: { usage: { prompt_tokens: 7, completion_tokens: 3 } } },
      expected: { ...NO_COUNTERS, inputTokens: 7, outputTokens: 3 },
    },
    {
      name: 'counters on the frame data itself',
      frame: { type: 'finish', data: { output_tokens: 9 } },
      expected: { ...NO_COUNTERS, outputTokens: 9 },
    },
    {
      name: 'counters and context occupancy together, charging only the counters',
      frame: {
        type: 'finish',
        data: { usage: { used: 51200, size: 200000, cost: 0.42, _meta: { input_tokens: 40, thought_tokens: 11 } } },
      },
      expected: { ...NO_COUNTERS, inputTokens: 40, thoughtTokens: 11 },
    },
    {
      name: 'the cached and reasoning aliases, stored for later widening',
      frame: {
        type: 'finish',
        data: {
          usage: {
            _meta: {
              input_tokens: 1,
              cache_read_input_tokens: 10,
              cache_creation_input_tokens: 20,
              reasoning_tokens: 4,
            },
          },
        },
      },
      expected: { ...NO_COUNTERS, inputTokens: 1, cachedReadTokens: 10, cachedWriteTokens: 20, thoughtTokens: 4 },
    },
    {
      name: 'an input-only or output-only report',
      frame: { type: 'finish', data: { usage: { _meta: { input_tokens: 5 } } } },
      expected: { ...NO_COUNTERS, inputTokens: 5 },
    },
  ])('reads $name', ({ frame, expected }) => {
    expect(turnTokenCountersFromFrame(frame)).toEqual(expected);
  });

  it.each([
    { name: 'context occupancy alone', frame: { type: 'finish', data: { usage: { used: 51200, size: 200000 } } } },
    { name: 'cumulative session cost alone', frame: { type: 'finish', data: { usage: { cost: 0.4213, used: 900 } } } },
    { name: 'a frame that reports nothing at all', frame: { type: 'finish' } },
  ])('reports no usable usage for $name', ({ frame }) => {
    expect(turnTokenCountersFromFrame(frame)).toBeNull();
  });

  it('drops a counter that is not a usable number instead of guessing at it', () => {
    // A negative or non-numeric report is not evidence of spend: the field is
    // left at zero and the run is not charged for it.
    expect(turnTokenCountersFromFrame({ type: 'finish', data: { input_tokens: -5, output_tokens: 3 } })).toEqual({
      ...NO_COUNTERS,
      outputTokens: 3,
    });
    expect(turnTokenCountersFromFrame({ type: 'finish', data: { input_tokens: '120' } })).toBeNull();
    expect(turnTokenCountersFromFrame({ type: 'finish', data: { input_tokens: Number.NaN } })).toBeNull();
    expect(turnTokenCountersFromFrame({ type: 'finish', data: { input_tokens: Number.POSITIVE_INFINITY } })).toBeNull();
  });
});

describe('recorded usage is durable and counted once', () => {
  it('charges a turn its input and output, and refuses to charge it twice', () => {
    const counters: TurnTokenCounters = { ...NO_COUNTERS, inputTokens: 250, outputTokens: 50 };

    expect(recordTurnTokenUsage(driver, RUN_ID, 'turn-1', counters)).toBe(true);
    expect(getRunTokensSpent(driver, RUN_ID)).toBe(300);
    expect(usageRow(RUN_ID, 'turn-1')).toEqual({ input_tokens: 250, output_tokens: 50, thought_tokens: 0 });

    // The same turn, delivered again: nothing is added and nothing is rewritten.
    expect(recordTurnTokenUsage(driver, RUN_ID, 'turn-1', { ...NO_COUNTERS, inputTokens: 9999 })).toBe(false);
    expect(getRunTokensSpent(driver, RUN_ID)).toBe(300);
    expect(usageRow(RUN_ID, 'turn-1')).toEqual({ input_tokens: 250, output_tokens: 50, thought_tokens: 0 });

    // A later turn of the same run accumulates; another run's usage is its own.
    expect(recordTurnTokenUsage(driver, RUN_ID, 'turn-2', { ...NO_COUNTERS, outputTokens: 100 })).toBe(true);
    expect(getRunTokensSpent(driver, RUN_ID)).toBe(400);
    expect(recordTurnTokenUsage(driver, OTHER_RUN_ID, 'turn-1', counters)).toBe(true);
    expect(getRunTokensSpent(driver, OTHER_RUN_ID)).toBe(300);
  });

  it('charges nothing for a frame that proves no usage', async () => {
    const runId = 'run-without-usage';

    await recordTurnUsageFromFrame(runId, 'turn-occupancy-only', {
      type: 'finish',
      data: { usage: { used: 51200, size: 200000, cost: 0.9 } },
    });
    await recordTurnUsageFromFrame(runId, 'turn-empty', { type: 'finish' });
    // Counters that cannot be attributed to a turn are not charged to the run either.
    await recordTurnUsageFromFrame(runId, null, { type: 'finish', data: { input_tokens: 700, output_tokens: 700 } });

    expect(usageRowCount(runId)).toBe(0);
    expect(getRunTokensSpent(driver, runId)).toBe(0);

    // A turn that does report counters is charged in full, so the silence above
    // is the frame's, not the recorder's.
    await recordTurnUsageFromFrame(runId, 'turn-real', {
      type: 'finish',
      data: { input_tokens: 30, output_tokens: 5 },
    });
    expect(usageRowCount(runId)).toBe(1);
    expect(getRunTokensSpent(driver, runId)).toBe(35);
  });
});

describe('the budget refuses the next model call at the configured limit', () => {
  it('never refuses a run when no limit is configured', () => {
    setBudget(null);
    expect(readRunTokenBudget(driver)).toBeNull();

    expect(recordTurnTokenUsage(driver, 'run-unlimited', 'turn-1', { ...NO_COUNTERS, inputTokens: 5_000_000 })).toBe(
      true
    );
    expect(() => assertRunTokenBudget(driver, 'run-unlimited')).not.toThrow();
  });

  it('refuses at the limit and above it, and lets the run work below it', () => {
    const runId = 'run-gated';
    setBudget(1000);
    expect(readRunTokenBudget(driver)).toBe(1000);

    // No recorded usage is not proof of spend.
    expect(() => assertRunTokenBudget(driver, runId)).not.toThrow();

    recordTurnTokenUsage(driver, runId, 'turn-1', { ...NO_COUNTERS, inputTokens: 400 });
    expect(() => assertRunTokenBudget(driver, runId)).not.toThrow();

    recordTurnTokenUsage(driver, runId, 'turn-2', { ...NO_COUNTERS, outputTokens: 599 });
    expect(() => assertRunTokenBudget(driver, runId)).not.toThrow();

    recordTurnTokenUsage(driver, runId, 'turn-3', { ...NO_COUNTERS, inputTokens: 1 });
    expect(getRunTokensSpent(driver, runId)).toBe(1000);
    expect(() => assertRunTokenBudget(driver, runId)).toThrow(/has spent 1000 of its 1000-token budget/);

    // Once refused, the refusal holds for every later attempt.
    expect(() => assertRunTokenBudget(driver, runId)).toThrow(/refusing the next model call/);
  });
});

describe('usage outlives the process that recorded it', () => {
  it('survives a restart and dedupes a frame replayed against the new process', async () => {
    const runId = 'run-restart';
    setBudget(null);
    await recordTurnUsageFromFrame(runId, 'turn-1', {
      type: 'finish',
      data: { usage: { _meta: { input_tokens: 800 } } },
    });
    expect(getRunTokensSpent(driver, runId)).toBe(800);

    // The process comes back: a fresh connection to the same database, which is
    // all a restart leaves behind.
    restarted = (await import('../../unit/pipeline/testDbHelper')).createTestDatabase(
      join(harness.dataDir, 'aionui.db')
    );
    expect(getRunTokensSpent(restarted, runId)).toBe(800);

    // The same turn arrives again after the restart and is still counted once.
    expect(recordTurnTokenUsage(restarted, runId, 'turn-1', { ...NO_COUNTERS, inputTokens: 800 })).toBe(false);
    expect(getRunTokensSpent(restarted, runId)).toBe(800);

    setBudget(1000);
    recordTurnTokenUsage(restarted, runId, 'turn-2', { ...NO_COUNTERS, outputTokens: 200 });
    expect(() => assertRunTokenBudget(restarted, runId)).toThrow(/has spent 1000 of its 1000-token budget/);
  });
});
