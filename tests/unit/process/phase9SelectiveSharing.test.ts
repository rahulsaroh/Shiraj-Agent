/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 9: selective sharing end-to-end over real isolated persistence.
 *
 * Real OrgStorageService (driver injected to a temporary on-disk SQLite file),
 * real v46 DDL, real rule-history service, real share-record store, real
 * executor entry point. Restart proof: a second service instance reads the same
 * database file after the writes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';

const harness = vi.hoisted(() => ({
  driver: null as unknown as ISqliteDriver,
  dbPath: '',
  tempDir: '',
  extraDrivers: [] as ISqliteDriver[],
}));

vi.mock('@/process/services/org/orgStorageService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/process/services/org/orgStorageService')>();
  const { createTestDatabase } = await import('../pipeline/testDbHelper');
  const { migration_v46 } = await import('@/process/services/database/migrations/migrationsV46');
  const nodeFs = await import('node:fs');
  const nodeOs = await import('node:os');
  const nodePath = await import('node:path');

  const tempDir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'aionui-phase9-real-'));
  const dbPath = nodePath.join(tempDir, 'aionui.db');
  const driver = createTestDatabase(dbPath);
  // The rule-history table only arrives with migration v46, so apply the real DDL.
  await migration_v46.up(driver);
  harness.driver = driver;
  harness.dbPath = dbPath;
  harness.tempDir = tempDir;

  const instance = new actual.OrgStorageService(driver);
  // Other services reach storage through the class singleton; point it at the same
  // temporary database so nothing in the verified path can touch the live one.
  actual.OrgStorageService.setInstance(instance);
  return { ...actual, orgStorageService: instance };
});

import { OrgStorageService, orgStorageService } from '@/process/services/org/orgStorageService';
import { executeOrgStateTool } from '@/process/services/org/orgStateToolExecutor';
import {
  loadSelectiveShareRecords,
  getSelectiveShareRecord,
  SHARE_RECORDS_STORAGE_KEY,
} from '@/process/services/org/orgSelectiveShareStore';
import { resetMasterRoot, setMasterRootForTesting } from '@/process/services/org/orgScope';
import { createTestDatabase } from '../pipeline/testDbHelper';

type Row = Record<string, unknown>;

const SOURCE_ID = 'm-src9';
const SOURCE_SKILLS = ['typescript refactor', 'deploy to prod via ssh'];
const SOURCE_PROMPT = 'You are the backend specialist.';
const SOURCE_RULE = 'From now on, always run the full test suite before reporting done.';
const SOURCE_RULE_V2 = 'From now on, always document API changes in the changelog.';
const LOCAL_RULE = 'From now on, prefer small focused commits.';

const folders: Record<string, string> = { a: '', b: '', c: '' };

function member(id: string, name: string, overrides: Row = {}): Row {
  return {
    id,
    canonicalAgentId: id,
    name,
    role: 'specialist',
    status: 'idle',
    lastActiveAt: null,
    workspacePath: folders.a,
    assignedTeamIds: ['team-a'],
    deptId: 'dept-a',
    skills: [],
    systemPrompt: '',
    model: { modelId: 'claude-sonnet-4.6', providerId: 'anthropic' },
    executionEngine: 'claude',
    linkedProjects: [],
    ...overrides,
  };
}

function team(id: string, name: string, deptId: string, folder: string, members: Row[]): Row {
  return { id, name, departmentId: deptId, workspacePath: folder, status: 'idle', lastActiveAt: null, members };
}

function dept(id: string, name: string, folder: string, teams: Row[]): Row {
  return {
    id,
    name,
    parentDepartmentId: null,
    workspacePath: folder,
    status: 'idle',
    lastActiveAt: null,
    linkedProjects: [],
    teams,
  };
}

function hierarchy(): Row {
  return {
    lastUpdated: 1,
    rootCeo: {
      id: 'root-ceo',
      name: 'Root CEO',
      parentId: null,
      status: 'idle',
      lastActiveAt: null,
      workspacePath: folders.a,
      ceoAgent: member('ceo-1', 'Root CEO', { role: 'ceo' }),
    },
    departments: [
      dept('dept-a', 'Engineering', folders.a, [
        team('team-a', 'Backend Team', 'dept-a', folders.a, [member(SOURCE_ID, 'Backend Engineer')]),
      ]),
      dept('dept-b', 'Platform', folders.b, [team('team-b', 'Platform Team', 'dept-b', folders.b, [])]),
      dept('dept-c', 'Tooling', folders.c, [team('team-c', 'Tooling Team', 'dept-c', folders.c, [])]),
    ],
  };
}

function seedMembers(): Row[] {
  return [
    member(SOURCE_ID, 'Backend Engineer', {
      skills: SOURCE_SKILLS,
      systemPrompt: SOURCE_PROMPT,
      workspacePath: folders.a,
      assignedTeamIds: ['team-a'],
      linkedAssistantId: 'assistant-source-1',
    }),
  ];
}

async function seedStorage(): Promise<void> {
  const members = seedMembers();
  expect(await orgStorageService.saveData('aionui:org-hierarchy', JSON.stringify(hierarchy()))).toBe(true);
  expect(await orgStorageService.saveData('aionui:org-members', JSON.stringify(members))).toBe(true);
  await orgStorageService.saveMembers(members);
  await orgStorageService.saveProjects([]);
}

async function persistedMembers(): Promise<Row[]> {
  return JSON.parse((await orgStorageService.loadData('aionui:org-members')) ?? '[]') as Row[];
}

const meta = { role: 'ceo' } as const;

async function coach(memberId: string, rule: string): Promise<Row> {
  return (await executeOrgStateTool('coach_member', { member_id: memberId, rule, scope: 'durable' }, meta)) as Row;
}

async function hire(sourceMemberId: string, teamId: string, name: string): Promise<Row> {
  return (await executeOrgStateTool(
    'hire_into_team',
    { source_member_id: sourceMemberId, team_id: teamId, name },
    meta
  )) as Row;
}

async function sourceGain(sourceSkills: string[], nextRule: string): Promise<void> {
  await executeOrgStateTool('update_member', { memberId: SOURCE_ID, addSkills: sourceSkills }, meta);
  await coach(SOURCE_ID, nextRule);
}

function ruleRows(memberId: string): Row[] {
  return harness.driver
    .prepare(
      `SELECT version, rule_text, source, is_active FROM org_member_rule_history WHERE member_id = ? ORDER BY version`
    )
    .all(memberId) as Row[];
}

function reopenFromDisk(): OrgStorageService {
  const driver = createTestDatabase(harness.dbPath);
  harness.extraDrivers.push(driver);
  const instance = new OrgStorageService(driver);
  OrgStorageService.setInstance(instance);
  return instance;
}

beforeAll(() => {
  const master = harness.tempDir;
  folders.a = path.join(master, 'dept-a', 'backend');
  folders.b = path.join(master, 'dept-b', 'platform');
  folders.c = path.join(master, 'dept-c', 'tooling');
  for (const folder of Object.values(folders)) fs.mkdirSync(folder, { recursive: true });
  setMasterRootForTesting(master);
});

beforeEach(() => {
  for (const table of ['org_state', 'org_members', 'org_member_rule_history', 'org_departments', 'org_projects']) {
    harness.driver.prepare(`DELETE FROM ${table}`).run();
  }
});

afterEach(() => {
  resetMasterRoot();
  for (const driver of harness.extraDrivers.splice(0)) driver.close();
});

afterAll(() => {
  harness.driver.close();
  fs.rmSync(harness.tempDir, { recursive: true, force: true });
});

describe('Phase 9 selective sharing (real isolated persistence)', () => {
  it('captures a baseline snapshot at hire and compares two hires against a moved source', async () => {
    await seedStorage();
    await coach(SOURCE_ID, SOURCE_RULE);

    const h1 = await hire(SOURCE_ID, 'team-b', 'Hire One');
    const h2 = await hire(SOURCE_ID, 'team-b', 'Hire Two');
    const h1Id = String(h1.id);
    const h2Id = String(h2.id);

    // Baseline captured at hire for both copies; no grants/history/credentials recorded.
    const [record1, record2] = await Promise.all([
      getSelectiveShareRecord(orgStorageService, h1Id),
      getSelectiveShareRecord(orgStorageService, h2Id),
    ]);
    for (const record of [record1, record2]) {
      expect(record?.sourceMemberId).toBe(SOURCE_ID);
      expect(record?.baseline?.rule).toEqual({ version: 1, ruleText: SOURCE_RULE });
      expect(record?.baseline?.skills).toEqual(SOURCE_SKILLS);
      expect(Object.keys(record?.baseline ?? {}).toSorted()).toEqual(['rule', 'skills']);
      expect(record?.imports).toEqual([]);
    }
    const h1Member = (await persistedMembers()).find((entry) => entry.id === h1Id);
    expect(h1Member?.linkedAssistantId).toBeUndefined();

    // Source moves on: new rule plus one new skill.
    await sourceGain(['incident response'], SOURCE_RULE_V2);

    const compare = (await executeOrgStateTool('rule_history', { member_id: h1Id, action: 'compare' }, meta)) as Row;
    const comparison = compare.comparison as Row;
    expect(compare.baselineRecorded).toBe(true);
    expect((comparison.rule as Row).importCandidate).toBe(true);
    expect((comparison.skills as Row).sourceAdditions).toEqual(['incident response']);
    expect((compare.review as Row).needsReview).toBe(false);

    const compareH2 = (await executeOrgStateTool('rule_history', { member_id: h2Id, action: 'compare' }, meta)) as Row;
    expect(((compareH2.comparison as Row).skills as Row).sourceAdditions).toEqual(['incident response']);
  }, 60_000);

  it('imports only the selected improvements into one hire, leaving the other hire untouched', async () => {
    await seedStorage();
    await coach(SOURCE_ID, SOURCE_RULE);
    const h1Id = String((await hire(SOURCE_ID, 'team-b', 'Hire One')).id);
    const h2Id = String((await hire(SOURCE_ID, 'team-b', 'Hire Two')).id);
    await sourceGain(['incident response', 'observability'], SOURCE_RULE_V2);

    const imported = (await executeOrgStateTool(
      'rule_history',
      { member_id: h1Id, action: 'import', select_rule: true, select_skills: ['incident response'] },
      meta
    )) as Row;

    expect((imported.applied as Row).rule).toBe(true);
    expect((imported.applied as Row).importedRuleVersion).toBe(1);
    expect((imported.applied as Row).skills).toEqual(['incident response']);
    expect((imported.provenance as Row).sourceRuleVersion).toBe(2);
    expect((imported.provenance as Row).sourceMemberId).toBe(SOURCE_ID);
    expect(String(imported.importId)).toMatch(/^import-/);
    expect((imported.skipped as Row).skills).toEqual([]);

    // Hire one has the imported rule as its first revision, tagged "import" (not promotion).
    expect(ruleRows(h1Id)).toEqual([{ version: 1, rule_text: SOURCE_RULE_V2, source: 'import', is_active: 1 }]);
    const h1Member = (await persistedMembers()).find((entry) => entry.id === h1Id);
    expect(h1Member?.skills).toEqual([...SOURCE_SKILLS, 'incident response']);

    // The unselected source improvement stays available for hire one too.
    const compareH1 = (await executeOrgStateTool('rule_history', { member_id: h1Id, action: 'compare' }, meta)) as Row;
    expect(((compareH1.comparison as Row).skills as Row).sourceAdditions).toEqual(['observability']);
    expect(((compareH1.comparison as Row).rule as Row).importCandidate).toBe(false);

    // The other hire is untouched and the unselected improvement is still available.
    expect(ruleRows(h2Id)).toEqual([]);
    const h2Member = (await persistedMembers()).find((entry) => entry.id === h2Id);
    expect(h2Member?.skills).toEqual(SOURCE_SKILLS);
    const compareH2 = (await executeOrgStateTool('rule_history', { member_id: h2Id, action: 'compare' }, meta)) as Row;
    expect(((compareH2.comparison as Row).rule as Row).importCandidate).toBe(true);

    // The import record carries durable rollback snapshots.
    const record = await getSelectiveShareRecord(orgStorageService, h1Id);
    expect(record?.imports).toHaveLength(1);
    expect(record?.imports[0]).toMatchObject({
      sourceRuleVersion: 2,
      importedRuleVersion: 1,
      importedSkills: ['incident response'],
      previousActiveRuleVersion: null,
      previousSkills: SOURCE_SKILLS,
      rolledBackAt: null,
    });
  }, 60_000);

  it('treats a legacy hire without a baseline as unverifiable and requires acknowledgement before overwriting its rule', async () => {
    await seedStorage();
    await coach(SOURCE_ID, SOURCE_RULE);
    const h1Id = String((await hire(SOURCE_ID, 'team-b', 'Hire One')).id);

    // Legacy simulation: the share record disappears (hire predates Phase 9 capture).
    const records = await loadSelectiveShareRecords(orgStorageService);
    delete records[h1Id];
    expect(await orgStorageService.saveData(SHARE_RECORDS_STORAGE_KEY, JSON.stringify(records))).toBe(true);

    await coach(h1Id, LOCAL_RULE);
    await coach(SOURCE_ID, SOURCE_RULE_V2);

    const compare = (await executeOrgStateTool('rule_history', { member_id: h1Id, action: 'compare' }, meta)) as Row;
    expect(compare.baselineRecorded).toBe(false);
    expect((compare.review as Row).needsReview).toBe(true);
    expect(((compare.comparison as Row).rule as Row).flags).toMatchObject({ baselineAvailable: false, conflict: true });

    const refused = (await executeOrgStateTool(
      'rule_history',
      { member_id: h1Id, action: 'import', select_rule: true },
      meta
    )) as Row;
    expect((refused.applied as Row).rule).toBe(false);
    expect((refused.skipped as Row).rule).toBe('conflict_requires_acknowledgement');
    expect(refused.importId).toBeNull();

    const acknowledged = (await executeOrgStateTool(
      'rule_history',
      { member_id: h1Id, action: 'import', select_rule: true, acknowledge_local_edits: true },
      meta
    )) as Row;
    expect((acknowledged.applied as Row).rule).toBe(true);
    const record = await getSelectiveShareRecord(orgStorageService, h1Id);
    expect(record?.baseline).toBeNull();
    expect(record?.imports).toHaveLength(1);
  }, 60_000);

  it('rolls back only imported changes, refuses later local rule edits, and reads back after a restart', async () => {
    await seedStorage();
    await coach(SOURCE_ID, SOURCE_RULE);
    const h1Id = String((await hire(SOURCE_ID, 'team-b', 'Hire One')).id);
    await sourceGain(['incident response', 'observability'], SOURCE_RULE_V2);

    const imported = (await executeOrgStateTool(
      'rule_history',
      { member_id: h1Id, action: 'import', select_rule: true, select_skills: ['incident response'] },
      meta
    )) as Row;
    const importId = String(imported.importId);

    // A later local edit to skills must survive the rollback untouched.
    await executeOrgStateTool('update_member', { memberId: h1Id, addSkills: ['local-observability'] }, meta);

    const restarted = reopenFromDisk();
    const restartRecord = await getSelectiveShareRecord(restarted, h1Id);
    expect(restartRecord?.imports[0]?.id).toBe(importId);

    const rolledBack = (await executeOrgStateTool(
      'rule_history',
      { member_id: h1Id, action: 'rollback_import' },
      meta
    )) as Row;
    expect(rolledBack.rolledBack).toBe(true);
    expect(rolledBack.rule).toMatchObject({ restored: true, removed: true });
    expect((rolledBack.skills as Row).removed).toEqual(['incident response']);

    const h1Member = (await persistedMembers()).find((entry) => entry.id === h1Id);
    expect(h1Member?.skills).toEqual([...SOURCE_SKILLS, 'local-observability']);
    expect(ruleRows(h1Id)).toEqual([{ version: 1, rule_text: SOURCE_RULE_V2, source: 'import', is_active: 0 }]);
    const afterRollback = await getSelectiveShareRecord(restarted, h1Id);
    expect(afterRollback?.imports[0]?.rolledBackAt).not.toBeNull();
    expect(
      (await executeOrgStateTool('rule_history', { member_id: h1Id, action: 'rollback_import' }, meta)).rolledBack
    ).toBe(false);
  }, 60_000);

  it('refuses to roll back a rule that was edited locally after the import while still restoring skills', async () => {
    await seedStorage();
    await coach(SOURCE_ID, SOURCE_RULE);
    const h1Id = String((await hire(SOURCE_ID, 'team-b', 'Hire One')).id);
    await sourceGain(['incident response', 'observability'], SOURCE_RULE_V2);

    const imported = (await executeOrgStateTool(
      'rule_history',
      { member_id: h1Id, action: 'import', select_rule: true, select_skills: ['incident response'] },
      meta
    )) as Row;
    await coach(h1Id, LOCAL_RULE);
    await executeOrgStateTool('update_member', { memberId: h1Id, addSkills: ['local-observability'] }, meta);

    const rolledBack = (await executeOrgStateTool(
      'rule_history',
      { member_id: h1Id, action: 'rollback_import', import_id: String(imported.importId) },
      meta
    )) as Row;
    expect(rolledBack.rolledBack).toBe(false);
    expect(rolledBack.rule).toMatchObject({
      restored: false,
      reason: 'later_local_edit',
      importedVersion: 1,
      currentVersion: 2,
    });
    expect((rolledBack.skills as Row).removed).toEqual(['incident response']);

    const h1Member = (await persistedMembers()).find((entry) => entry.id === h1Id);
    expect(h1Member?.skills).toEqual([...SOURCE_SKILLS, 'local-observability']);
    expect(ruleRows(h1Id)).toEqual([
      { version: 1, rule_text: SOURCE_RULE_V2, source: 'import', is_active: 0 },
      { version: 2, rule_text: LOCAL_RULE, source: 'chat_correction', is_active: 1 },
    ]);
    const record = await getSelectiveShareRecord(orgStorageService, h1Id);
    expect(record?.imports[0]?.rolledBackAt).toBeNull();
  }, 60_000);
});
