/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { queryCostSummary, recordCostUsageEntry } from '@process/services/costs';
import { recordSqliteSpend, setBudgetGuardDriverForTests } from '@process/services/org/orgBudgetGuard';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';

describe('costQueryService (SQLite main-process range + scope queries)', () => {
  let db: ISqliteDriver;

  beforeEach(() => {
    db = createInMemoryTestDb();
    setBudgetGuardDriverForTests(db);
  });

  afterEach(() => {
    setBudgetGuardDriverForTests(undefined);
    db.close();
  });

  it('aggregates arbitrary custom [startMs, endMs] timestamps with organization + workplace breakdown', async () => {
    const tBefore = Date.UTC(2026, 4, 10, 7, 59, 59);
    const tStart = Date.UTC(2026, 4, 10, 8, 0, 0);
    const tMid = Date.UTC(2026, 4, 10, 13, 15, 0);
    const tEnd = Date.UTC(2026, 4, 10, 18, 0, 0);
    const tAfter = Date.UTC(2026, 4, 10, 18, 0, 1);

    await recordCostUsageEntry(
      {
        id: 'before-window',
        run_id: 'run-org-0',
        mode: 'organization',
        agent_role: 'ceo',
        provider: 'anthropic',
        model: 'claude-sonnet',
        input_tokens: 1000,
        output_tokens: 500,
        estimated_cost: 0.99,
        created_at: tBefore,
      },
      undefined,
      db
    );

    await recordCostUsageEntry(
      {
        id: 'org-in-1',
        run_id: 'run-org-1',
        mode: 'organization',
        department_id: 'dept-eng',
        agent_role: 'architect',
        provider: 'anthropic',
        model: 'claude-sonnet',
        input_tokens: 2000,
        output_tokens: 1000,
        cached_read_tokens: 400,
        thought_tokens: 100,
        estimated_cost: 0.5,
        created_at: tStart,
      },
      undefined,
      db
    );

    await recordCostUsageEntry(
      {
        id: 'wp-in-1',
        run_id: 'run-wp-1',
        mode: 'workplace',
        agent_role: 'assistant',
        provider: 'openai',
        model: 'gpt-4o',
        input_tokens: 3000,
        output_tokens: 500,
        cached_read_tokens: 250,
        estimated_cost: 0.75,
        created_at: tMid,
      },
      undefined,
      db
    );

    await recordCostUsageEntry(
      {
        id: 'wp-in-2',
        run_id: 'run-wp-2',
        mode: 'workplace',
        agent_role: 'assistant',
        provider: 'openai',
        model: 'gpt-4o',
        input_tokens: 1000,
        output_tokens: 250,
        estimated_cost: 0.25,
        created_at: tEnd,
      },
      undefined,
      db
    );

    await recordCostUsageEntry(
      {
        id: 'after-window',
        run_id: 'run-wp-3',
        mode: 'workplace',
        agent_role: 'assistant',
        provider: 'openai',
        model: 'gpt-4o',
        input_tokens: 9999,
        output_tokens: 9999,
        estimated_cost: 9.99,
        created_at: tAfter,
      },
      undefined,
      db
    );

    const allResult = await queryCostSummary({ startMs: tStart, endMs: tEnd, scope: 'all' }, db);
    expect(allResult.totals.totalSpend).toBe(1.5);
    expect(allResult.totals.entryCount).toBe(3);
    expect(allResult.totals.totalTokens).toBe(3500 + 3750 + 1250);
    expect(allResult.byMode.organization.totalSpend).toBe(0.5);
    expect(allResult.byMode.workplace.totalSpend).toBe(1.0);

    const orgOnly = await queryCostSummary({ startMs: tStart, endMs: tEnd, scope: 'organization' }, db);
    expect(orgOnly.totals.totalSpend).toBe(0.5);
    expect(orgOnly.totals.entryCount).toBe(1);
    expect(orgOnly.byMode.workplace.entryCount).toBe(0);
  });

  it('infers mode from conversations.mode and deduplicates org_cost_spend_ledger + usage_ledger rows', async () => {
    const now = Date.UTC(2026, 4, 12, 10, 0, 0);

    // Seed conversations table rows with distinct modes
    db.prepare(
      `INSERT INTO users (id, username, email, password_hash, created_at, updated_at)
       VALUES ('u1', 'tester', 't@example.com', 'hash', ?, ?)`
    ).run(now, now);
    db.prepare(
      `INSERT INTO conversations (id, user_id, name, type, extra, status, mode, created_at, updated_at)
       VALUES ('conv-wp', 'u1', 'Workplace Chat', 'acp', '{}', 'finished', 'workplace', ?, ?)`
    ).run(now, now);
    db.prepare(
      `INSERT INTO conversations (id, user_id, name, type, extra, status, mode, created_at, updated_at)
       VALUES ('conv-org', 'u1', 'Org Chat', 'acp', '{}', 'finished', 'organization', ?, ?)`
    ).run(now, now);

    // Legacy usage_ledger row WITHOUT explicit mode (resolved via conversations.mode = 'workplace')
    db.prepare(
      `INSERT INTO runs (id, project_id, team_id, trigger, started_at, ended_at, status)
       VALUES ('conv-wp', NULL, NULL, 'manual', ?, NULL, 'completed')`
    ).run(now);
    db.prepare(
      `INSERT INTO usage_ledger (id, run_id, agent_role, provider, model, input_tokens, output_tokens, estimated_cost, created_at)
       VALUES ('legacy-wp-1', 'conv-wp', 'assistant', 'acp', 'gemini-pro', 1500, 500, 0.30, ?)`
    ).run(now);

    // orgBudgetGuard mirrors into BOTH org_cost_spend_ledger and usage_ledger with the same id
    recordSqliteSpend(
      {
        id: 'mirrored-org-1',
        runId: 'conv-org',
        agentRole: 'dept-head',
        departmentId: 'dept-1',
        provider: 'anthropic',
        model: 'claude-sonnet',
        inputTokens: 2000,
        outputTokens: 1000,
        estimatedCostUsd: 0.45,
        createdAt: now,
      },
      db
    );

    const all = await queryCostSummary({ startMs: now - 1000, endMs: now + 1000, scope: 'all' }, db);
    expect(all.totals.entryCount).toBe(2);
    expect(all.totals.totalSpend).toBe(0.75);
    expect(all.byMode.workplace.totalSpend).toBe(0.3);
    expect(all.byMode.organization.totalSpend).toBe(0.45);
  });

  it('rejects invalid query ranges and invalid usage entries', async () => {
    await expect(queryCostSummary({ startMs: 5000, endMs: 1000, scope: 'all' }, db)).rejects.toThrow(
      /startMs must be less than or equal to endMs/
    );

    await expect(
      recordCostUsageEntry(
        {
          id: '',
          run_id: 'r1',
          agent_role: 'assistant',
          provider: 'openai',
          model: 'gpt-4o',
          input_tokens: 10,
          output_tokens: 5,
          estimated_cost: 0.01,
          created_at: Date.now(),
        },
        undefined,
        db
      )
    ).rejects.toThrow(/UsageLedgerEntry\.id is required/);
  });
});
