/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 4: durable coaching rule history against a REAL SQLite database
 * (node:sqlite / bun:sqlite via testDbHelper — better-sqlite3 cannot load in CI here).
 * Covers the camelCase mapping contract, active-rule switching, rollback, and the
 * provenance field surviving a rollback.
 */

import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';
import { migration_v46 } from '@/process/services/database/migrations/migrationsV46';
import { createInMemoryTestDb } from '../pipeline/testDbHelper';
import { createOrgRuleHistoryService } from '@/process/services/org/orgRuleHistoryService';

const MEMBER_ID = 'm-1';

function seedMember(driver: ISqliteDriver, id = MEMBER_ID): void {
  const now = Date.now();
  driver
    .prepare(
      `INSERT INTO org_members (id, name, role, system_prompt, model, skills, created_at, updated_at)
       VALUES (?, ?, 'specialist', ?, NULL, '[]', ?, ?)`
    )
    .run(id, `Member ${id}`, 'original instructions', now, now);
}

function readRow(driver: ISqliteDriver, where = 'member_id = ?', params: unknown[] = [MEMBER_ID]) {
  return driver
    .prepare(
      `SELECT id, member_id, version, rule_text, source, promoted_from, is_active, created_at, updated_at
       FROM org_member_rule_history WHERE ${where} ORDER BY version`
    )
    .all(...params) as Array<Record<string, unknown>>;
}

describe('orgRuleHistoryService (real SQLite)', () => {
  let driver: ISqliteDriver;
  let service: ReturnType<typeof createOrgRuleHistoryService>;

  beforeEach(async () => {
    driver = createInMemoryTestDb();
    // The rule-history table arrives with migration v46, so apply the real migration
    // instead of hand-rolling DDL that could drift from production.
    await migration_v46.up(driver);
    seedMember(driver);
    service = createOrgRuleHistoryService(driver);
  });

  afterEach(() => {
    driver.close();
  });

  it('appends version 1 and maps every field to camelCase', async () => {
    const entry = await service.appendRuleHistory({
      memberId: MEMBER_ID,
      ruleText: 'Always run the test suite before reporting done.',
      source: 'chat_correction',
    });

    expect(entry.version).toBe(1);
    expect(entry.ruleText).toBe('Always run the test suite before reporting done.');
    expect(entry.memberId).toBe(MEMBER_ID);
    expect(entry.source).toBe('chat_correction');
    expect(entry.isActive).toBe(true);
    expect(entry.promotedFrom).toBeNull();
    expect(typeof entry.createdAt).toBe('number');

    const listed = await service.listRuleHistory(MEMBER_ID);
    expect(listed).toHaveLength(1);
    // Regression guard: the read path must not leak snake_case rows.
    expect(listed[0].ruleText).toBe('Always run the test suite before reporting done.');
    expect(listed[0].memberId).toBe(MEMBER_ID);
    expect(typeof listed[0].updatedAt).toBe('number');
    expect((listed[0] as unknown as Record<string, unknown>).rule_text).toBeUndefined();
  });

  it('deactivates the previous rule and reports only the newest as active', async () => {
    await service.appendRuleHistory({ memberId: MEMBER_ID, ruleText: 'first', source: 'chat_correction' });
    await service.appendRuleHistory({ memberId: MEMBER_ID, ruleText: 'second', source: 'chat_correction' });

    expect(await service.getLatestVersion(MEMBER_ID)).toBe(2);
    const active = await service.getActiveRule(MEMBER_ID);
    expect(active?.version).toBe(2);
    expect(active?.ruleText).toBe('second');

    const rows = readRow(driver);
    expect(rows.map((row) => [row.version, row.is_active])).toEqual([
      [1, 0],
      [2, 1],
    ]);
  });

  it('rolls back to an earlier version and restores its rule text', async () => {
    await service.appendRuleHistory({ memberId: MEMBER_ID, ruleText: 'first rule', source: 'chat_correction' });
    await service.appendRuleHistory({ memberId: MEMBER_ID, ruleText: 'second rule', source: 'chat_correction' });

    const restored = await service.rollbackToVersion({ memberId: MEMBER_ID, targetVersion: 1 });

    expect(restored.version).toBe(1);
    expect(restored.ruleText).toBe('first rule');
    expect(restored.isActive).toBe(true);
    expect((await service.getActiveRule(MEMBER_ID))?.ruleText).toBe('first rule');

    const rows = readRow(driver);
    expect(rows.map((row) => [row.version, row.is_active, row.rule_text])).toEqual([
      [1, 1, 'first rule'],
      [2, 0, 'second rule'],
    ]);

    const mirror = driver.prepare('SELECT system_prompt FROM org_members WHERE id = ?').get(MEMBER_ID) as {
      system_prompt: string;
    };
    expect(mirror.system_prompt).toBe('first rule');
  });

  it('keeps promoted_from intact across a rollback', async () => {
    await service.appendRuleHistory({ memberId: MEMBER_ID, ruleText: 'source rule', source: 'chat_correction' });
    await service.appendRuleHistory({
      memberId: MEMBER_ID,
      ruleText: 'promoted rule',
      source: 'promotion',
      promotedFrom: 'm-source:v3',
    });
    await service.appendRuleHistory({ memberId: MEMBER_ID, ruleText: 'third rule', source: 'manual' });

    const restored = await service.rollbackToVersion({ memberId: MEMBER_ID, targetVersion: 2 });

    expect(restored.promotedFrom).toBe('m-source:v3');
    const rows = readRow(driver);
    expect(rows.find((row) => row.version === 2)?.promoted_from).toBe('m-source:v3');
  });

  it('reports version 0 and no active rule before any coaching', async () => {
    expect(await service.getLatestVersion(MEMBER_ID)).toBe(0);
    expect(await service.getActiveRule(MEMBER_ID)).toBeNull();
    expect(await service.listRuleHistory(MEMBER_ID)).toEqual([]);
  });

  it('rejects a rollback to an unknown version without changing the active rule', async () => {
    await service.appendRuleHistory({ memberId: MEMBER_ID, ruleText: 'only rule', source: 'chat_correction' });

    await expect(service.rollbackToVersion({ memberId: MEMBER_ID, targetVersion: 99 })).rejects.toThrow(
      /version 99 not found/
    );

    expect((await service.getActiveRule(MEMBER_ID))?.version).toBe(1);
    expect(readRow(driver).map((row) => row.is_active)).toEqual([1]);
  });

  it('scopes history per member', async () => {
    seedMember(driver, 'm-2');
    await service.appendRuleHistory({ memberId: MEMBER_ID, ruleText: 'rule for m-1', source: 'chat_correction' });

    expect(await service.listRuleHistory('m-2')).toEqual([]);
    expect((await service.listRuleHistory(MEMBER_ID))[0].memberId).toBe(MEMBER_ID);
  });
});
