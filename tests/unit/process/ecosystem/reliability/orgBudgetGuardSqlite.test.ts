/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearCostLedgerForTesting } from '@/common/costs/costLedgerStore';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { createInMemoryTestDb } from '../../../pipeline/testDbHelper';
import {
  DEFAULT_OVERNIGHT_BUDGET_USD,
  enforceModelCallBudget,
  getOvernightBudgetCap,
  recordSqliteSpend,
  setBudgetGuardDriverForTests,
  setOvernightBudgetCap,
  setSqliteBudget,
} from '@process/services/org/orgBudgetGuard';

describe('orgBudgetGuard SQLite main-process enforcement (without localStorage)', () => {
  let db: ISqliteDriver;

  beforeEach(() => {
    clearCostLedgerForTesting();
    db = createInMemoryTestDb();
    setBudgetGuardDriverForTests(db);
  });

  afterEach(() => {
    setBudgetGuardDriverForTests(undefined);
    db.close();
  });

  it('halts an over-budget org run in Node main even when localStorage is undefined', () => {
    expect(typeof globalThis.localStorage).toBe('undefined');

    setSqliteBudget('org', 'org', 2.5, db);
    recordSqliteSpend(
      {
        runId: 'run-night-1',
        agentRole: 'youtube-producer',
        departmentId: 'dept-yt',
        estimatedCostUsd: 2.6,
      },
      db
    );

    const res = enforceModelCallBudget({
      runId: 'run-night-2',
      agentRole: 'youtube-producer',
      departmentId: 'dept-yt',
      db,
    });

    expect(res.allowed).toBe(false);
    expect(res.paused).toBe(true);
    expect(res.reason).toContain('Budget hard pause');
    expect(res.currentSpend).toBeCloseTo(2.6, 5);
  });

  it('enforces the $5/night default overnight hard-stop cap from SQLite', () => {
    expect(getOvernightBudgetCap(db)).toBe(DEFAULT_OVERNIGHT_BUDGET_USD);
    const now = Date.now();
    const windowStart = now - 6 * 60 * 60 * 1000;

    // $4.20 overnight spend -> warning at 84% (still allowed)
    recordSqliteSpend(
      {
        runId: 'run-on-1',
        agentRole: 'planner',
        estimatedCostUsd: 4.2,
        isOvernight: true,
        createdAt: now - 3600_000,
      },
      db
    );

    const warnRes = enforceModelCallBudget({
      runId: 'run-on-2',
      agentRole: 'planner',
      isOvernightRun: true,
      overnightWindowStartMs: windowStart,
      db,
    });
    expect(warnRes.allowed).toBe(true);
    expect(warnRes.warned).toBe(true);

    // +$0.85 -> $5.05 total -> hard pause at >= 100% of $5/night
    recordSqliteSpend(
      {
        runId: 'run-on-2',
        agentRole: 'planner',
        estimatedCostUsd: 0.85,
        isOvernight: true,
        createdAt: now - 1000,
      },
      db
    );

    const stopRes = enforceModelCallBudget({
      runId: 'run-on-3',
      agentRole: 'planner',
      isOvernightRun: true,
      overnightWindowStartMs: windowStart,
      db,
    });
    expect(stopRes.allowed).toBe(false);
    expect(stopRes.paused).toBe(true);
    expect(stopRes.reason).toContain('overnight');

    // Raising the overnight cap in SQLite immediately resumes execution
    setOvernightBudgetCap(10.0, db);
    expect(getOvernightBudgetCap(db)).toBe(10.0);
    const resumed = enforceModelCallBudget({
      runId: 'run-on-3',
      agentRole: 'planner',
      isOvernightRun: true,
      overnightWindowStartMs: windowStart,
      db,
    });
    expect(resumed.allowed).toBe(true);
    expect(resumed.paused).toBe(false);
  });
});
