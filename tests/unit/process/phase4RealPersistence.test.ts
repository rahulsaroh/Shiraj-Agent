/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 4 follow-up: real-persistence integration verification.
 *
 * Everything that can be real is real here: the REAL OrgStorageService (only its
 * driver is injected, so the live aionui.db is never opened), a temporary on-disk
 * SQLite database, the REAL v46 migration DDL, the REAL rule-history service, the
 * REAL executor entry point, the REAL bridge handler, and the REAL MCP server
 * registration. Nothing in the org state path is stubbed.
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

  const tempDir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'aionui-phase4-real-'));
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

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { OrgStorageService, orgStorageService } from '@/process/services/org/orgStorageService';
import { executeOrgStateTool } from '@/process/services/org/orgStateToolExecutor';
import { createOrgMcpServer } from '@/process/resources/builtinMcp/orgServer';
import { handleOrgToolRequest, setOrgToolExecutor } from '@/process/resources/builtinMcp/orgBridgeServer';
import { setMasterRootForTesting, resetMasterRoot } from '@/process/services/org/orgScope';

const SOURCE_ID = 'm-src';
const PEER_ID = 'm-peer';
const SOURCE_SKILLS = ['typescript refactor', 'deploy to prod via ssh'];
const SOURCE_PROMPT = 'You are the backend specialist.';
const DURABLE_RULE = 'From now on, always run the full test suite before reporting done.';
const SECOND_RULE = 'From now on, always document API changes in the changelog.';

const folders: Record<'a' | 'b' | 'c', string> = { a: '', b: '', c: '' };

type Row = Record<string, unknown>;

function member(id: string, name: string, extra: Row = {}): Row {
  return {
    id,
    canonicalAgentId: `c-${id}`,
    name,
    role: 'specialist',
    status: 'idle',
    assignedTeamIds: [],
    lastActiveAt: null,
    skills: [],
    ...extra,
  };
}

function team(id: string, name: string, departmentId: string, workspacePath: string, specialists: Row[]): Row {
  return {
    id,
    name,
    departmentId,
    workspacePath,
    specialistMembers: specialists,
    lastActiveAt: null,
    status: 'idle',
  };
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
      departmentId: 'dept-a',
      linkedAssistantId: 'assistant-shared',
    }),
    member(PEER_ID, 'Platform Engineer', {
      skills: ['kubernetes'],
      systemPrompt: 'Peer instructions',
      assignedTeamIds: ['team-b'],
      departmentId: 'dept-b',
    }),
  ];
}

/** Seed through the real storage API the app itself uses. */
async function seedStorage(): Promise<void> {
  const members = seedMembers();
  expect(await orgStorageService.saveData('aionui:org-hierarchy', JSON.stringify(hierarchy()))).toBe(true);
  expect(await orgStorageService.saveData('aionui:org-members', JSON.stringify(members))).toBe(true);
  expect(await orgStorageService.saveMembers(members)).toBe(true);
  expect(await orgStorageService.saveProjects([])).toBe(true);
}

/** Read the persisted member pool back through the real read path. */
async function persistedMembers(): Promise<Row[]> {
  const snapshot = await orgStorageService.loadData('aionui:org-members');
  return JSON.parse(snapshot ?? '[]') as Row[];
}

function tableRows(sql: string, ...params: unknown[]): Row[] {
  return harness.driver.prepare(sql).all(...params) as Row[];
}

function ruleRows(): Row[] {
  return tableRows(
    'SELECT member_id, version, rule_text, source, promoted_from, is_active FROM org_member_rule_history ORDER BY member_id, version'
  );
}

async function hire(sourceId: string, teamId: string): Promise<Row> {
  return (await executeOrgStateTool(
    'hire_into_team',
    { source_member_id: sourceId, team_id: teamId },
    { role: 'ceo' }
  )) as Row;
}

/** A second service on the same file: proves the data reached disk, not process memory. */
async function reopenFromDisk(): Promise<OrgStorageService> {
  const { createTestDatabase } = await import('../pipeline/testDbHelper');
  const driver = createTestDatabase(harness.dbPath);
  harness.extraDrivers.push(driver);
  return new OrgStorageService(driver);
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
  setOrgToolExecutor(null);
  resetMasterRoot();
  for (const driver of harness.extraDrivers.splice(0)) driver.close();
});

afterAll(() => {
  harness.driver.close();
  fs.rmSync(harness.tempDir, { recursive: true, force: true });
});

describe('Phase 4 real persistence (real storage service + temporary SQLite)', () => {
  it('seeds and reads the org state back through the real storage service', async () => {
    await seedStorage();

    const bundle = await orgStorageService.getFullBundle();
    expect(bundle).not.toBeNull();
    expect(bundle?.members).toHaveLength(2);
    expect(bundle?.hierarchy?.departments).toHaveLength(3);
    // The SQL mirror is written by the same save path, not just the JSON blob.
    expect(tableRows('SELECT id FROM org_members ORDER BY id').map((row) => row.id)).toEqual([PEER_ID, SOURCE_ID]);
  });

  it('persists two hires into separate team folders without granting the source folder', async () => {
    await seedStorage();

    const hireB = await hire(SOURCE_ID, 'team-b');
    const hireC = await hire(SOURCE_ID, 'team-c');

    expect(hireB.created).toBe(true);
    expect(hireC.created).toBe(true);
    const hireBId = hireB.id as string;
    const hireCId = hireC.id as string;
    expect(hireBId).not.toBe(hireCId);

    // A second service on the same file: the hires are on disk, not in process memory.
    const onDisk = (await (await reopenFromDisk()).getFullBundle())?.members ?? [];
    const ids = onDisk.map((entry) => entry.id);
    expect(ids).toEqual(expect.arrayContaining([SOURCE_ID, PEER_ID, hireBId, hireCId]));

    const diskHireB = onDisk.find((entry) => entry.id === hireBId) as unknown as Row;
    const diskHireC = onDisk.find((entry) => entry.id === hireCId) as unknown as Row;
    expect(diskHireB.workspacePath).toBe(folders.b);
    expect(diskHireC.workspacePath).toBe(folders.c);
    // Neither hire receives the source folder grant.
    for (const copy of [diskHireB, diskHireC]) {
      expect(copy.workspacePath).not.toBe(folders.a);
      expect(copy.assignedTeamIds).not.toContain('team-a');
      expect(copy.linkedAssistantId).toBeUndefined();
    }
    expect(diskHireB.hiredFrom).toMatchObject({ memberId: SOURCE_ID, teamId: 'team-a' });

    // The source keeps its own identity, folder, team, assistant link, and skills.
    const diskSource = onDisk.find((entry) => entry.id === SOURCE_ID) as unknown as Row;
    expect(diskSource.workspacePath).toBe(folders.a);
    expect(diskSource.assignedTeamIds).toEqual(['team-a']);
    expect(diskSource.linkedAssistantId).toBe('assistant-shared');
    expect(diskSource.skills).toEqual(SOURCE_SKILLS);

    // The SQL mirror carries both hires too.
    const mirrored = tableRows('SELECT id, role FROM org_members WHERE id IN (?, ?) ORDER BY id', hireBId, hireCId);
    expect(mirrored).toHaveLength(2);
  });

  it('keeps durable coaching, assignment-only coaching, and rollback real and independent', async () => {
    await seedStorage();

    const hireB = await hire(SOURCE_ID, 'team-b');
    const hireC = await hire(SOURCE_ID, 'team-c');
    const hireBId = hireB.id as string;
    const hireCId = hireC.id as string;

    const durable = (await executeOrgStateTool(
      'coach_member',
      { member_id: hireBId, rule: DURABLE_RULE },
      { role: 'ceo' }
    )) as Row;
    expect(durable.saved).toBe(true);
    expect(durable.scope).toBe('durable');

    const assignmentOnly = (await executeOrgStateTool(
      'coach_member',
      { member_id: hireBId, rule: 'Skip it for this draft and keep the current formatting.' },
      { role: 'ceo' }
    )) as Row;
    expect(assignmentOnly).toMatchObject({ saved: false, scope: 'assignment' });

    const ambiguous = (await executeOrgStateTool(
      'coach_member',
      { member_id: hireBId, rule: 'Be more careful with database migrations.' },
      { role: 'ceo' }
    )) as Row;
    expect(ambiguous.needsConfirmation).toBe(true);

    // Exactly one durable rule exists, on the coached hire only.
    expect(ruleRows()).toEqual([
      expect.objectContaining({ member_id: hireBId, version: 1, rule_text: DURABLE_RULE, is_active: 1 }),
    ]);

    const onDisk = (await (await reopenFromDisk()).getFullBundle())?.members ?? [];
    const coachedB = onDisk.find((entry) => entry.id === hireBId) as unknown as Row;
    const untouchedC = onDisk.find((entry) => entry.id === hireCId) as unknown as Row;
    expect(coachedB.systemPrompt).toBe(`${SOURCE_PROMPT}\n\n${DURABLE_RULE}`);
    expect(untouchedC.systemPrompt).toBe(SOURCE_PROMPT);
    expect(untouchedC.skills).toEqual(SOURCE_SKILLS);
    expect(tableRows('SELECT system_prompt FROM org_members WHERE id = ?', hireBId)[0].system_prompt).toBe(
      `${SOURCE_PROMPT}\n\n${DURABLE_RULE}`
    );

    // Second durable rule, then rollback to the first.
    await executeOrgStateTool('coach_member', { member_id: hireBId, rule: SECOND_RULE }, { role: 'ceo' });
    const rolledBack = (await executeOrgStateTool(
      'rule_history',
      { member_id: hireBId, action: 'rollback', version: 1 },
      { role: 'ceo' }
    )) as Row;
    expect(rolledBack.rolledBackTo).toBe(1);

    expect(ruleRows().map((row) => [row.version, row.is_active])).toEqual([
      [1, 1],
      [2, 0],
    ]);
    const rolledMember = (await (await reopenFromDisk()).getFullBundle())?.members.find(
      (entry) => entry.id === hireBId
    ) as unknown as Row;
    expect(rolledMember.systemPrompt).toBe(`${SOURCE_PROMPT}\n\n${DURABLE_RULE}`);
  });

  it('promotes a rule to another teammate and records its origin in real SQL', async () => {
    await seedStorage();
    await executeOrgStateTool('coach_member', { member_id: SOURCE_ID, rule: DURABLE_RULE }, { role: 'ceo' });

    const promoted = (await executeOrgStateTool(
      'rule_history',
      { member_id: SOURCE_ID, action: 'promote', version: 1, to_member_id: PEER_ID },
      { role: 'ceo' }
    )) as Row;

    expect(promoted.promotedFrom).toBe(`${SOURCE_ID}:v1`);
    expect(ruleRows()).toEqual([
      expect.objectContaining({
        member_id: PEER_ID,
        rule_text: DURABLE_RULE,
        source: 'promotion',
        promoted_from: `${SOURCE_ID}:v1`,
      }),
      expect.objectContaining({
        member_id: SOURCE_ID,
        rule_text: DURABLE_RULE,
        source: 'chat_correction',
        promoted_from: null,
      }),
    ]);
    const peer = (await persistedMembers()).find((entry) => entry.id === PEER_ID) as Row;
    expect(peer.systemPrompt).toBe(`Peer instructions\n\n${DURABLE_RULE}`);
  });

  it('registers the Phase 4 tools on the real MCP server and reaches them through the real bridge', async () => {
    const registered: string[] = [];
    const toolSpy = vi.spyOn(McpServer.prototype, 'tool').mockImplementation(((...args: unknown[]) => {
      registered.push(String(args[0]));
      return undefined;
    }) as never);
    try {
      createOrgMcpServer('ceo');
    } finally {
      toolSpy.mockRestore();
    }

    expect(registered).toEqual(
      expect.arrayContaining(['hire_member', 'hire_into_team', 'coach_member', 'rule_history'])
    );

    // Real bridge → real executor → real persistence.
    await seedStorage();
    setOrgToolExecutor(executeOrgStateTool);
    const bridged = await handleOrgToolRequest({
      tool: 'coach_member',
      role: 'ceo',
      args: { member_id: SOURCE_ID, rule: DURABLE_RULE },
    });
    expect(bridged.success).toBe(true);
    expect(ruleRows()).toEqual([
      expect.objectContaining({ member_id: SOURCE_ID, rule_text: DURABLE_RULE, is_active: 1 }),
    ]);

    // The same tools are still gated by role.
    const denied = await handleOrgToolRequest({
      tool: 'hire_into_team',
      role: 'project_head',
      args: { source_member_id: SOURCE_ID, team_id: 'team-b' },
    });
    expect(denied.success).toBe(false);
    expect(String(denied.error)).toMatch(/Project Head role is not permitted/);
    expect((await persistedMembers()).map((entry) => entry.id)).toEqual([SOURCE_ID, PEER_ID]);
  });
});
