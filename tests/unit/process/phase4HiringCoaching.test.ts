/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 4: independent hiring and durable coaching through the production tool route.
 * Org JSON state is mocked (as the renderer owns it), but the coaching rule history runs
 * against a REAL in-memory SQLite database using the real v46 migration DDL, so rule
 * persistence, rollback, and promotion are verified against actual SQL — not stubs.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';

type StoredState = {
  hierarchy: Record<string, unknown>;
  projects: Array<Record<string, unknown>>;
  members: Array<Record<string, unknown>>;
  activeScope: string;
};

const harness = vi.hoisted(() => ({
  driver: null as unknown as ISqliteDriver,
  stored: null as unknown as StoredState,
  kv: new Map<string, string>(),
  folders: { a: '', b: '', c: '', outside: '' },
}));

vi.mock('@/process/services/org/orgScope', () => ({
  getMasterRoot: vi.fn(async () => paths().master),
  authorizeWorkspaceFolder: vi.fn(async () => true),
  resolveEffectiveScope: vi.fn(async (folder: string) => folder),
}));

vi.mock('@/process/services/org/orgExecutionService', () => ({
  runOrgDirectiveStep: vi.fn(async () => ({ success: true })),
}));

vi.mock('@/process/services/org/orgExecutionEngine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/process/services/org/orgExecutionEngine')>();
  return { ...actual, executeDirective: vi.fn(async () => ({ success: true })) };
});

vi.mock('@/process/services/org/orgBackendClient', () => ({
  orgBackendJson: vi.fn(async () => ({})),
  orgBackendFetch: vi.fn(async () => ({})),
  orgBackendUrl: (route: string) => `http://127.0.0.1:13400${route}`,
  getOrgBackendPort: () => 13400,
  setOrgBackendPortProviderForTests: vi.fn(),
}));

vi.mock('@/process/services/knowledgeRepo/knowledgeRepoService', () => ({
  knowledgeRepoService: {
    getAssignment: vi.fn(() => undefined),
    setAssignment: vi.fn(async () => undefined),
    setTrustStatus: vi.fn(async () => undefined),
  },
}));

vi.mock('@/process/services/org/orgRepoTeamService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/process/services/org/orgRepoTeamService')>();
  return {
    ...actual,
    orgRepoTeamService: {
      getRepoTeam: vi.fn(async () => null),
      listRepoTeams: vi.fn(async () => []),
    },
  };
});

vi.mock('@/process/services/org/orgTaskService', () => ({
  orgTaskService: {
    listTasks: vi.fn(async () => ({ tasks: [] })),
    createTask: vi.fn(async () => ({ id: 'task-1', success: true })),
    updateTask: vi.fn(async () => ({ success: true })),
  },
}));

vi.mock('@/process/services/org/orgStorageService', () => ({
  orgStorageService: {
    getDriver: vi.fn(async () => harness.driver),
    getFullBundle: vi.fn(async () => structuredClone(harness.stored)),
    loadData: vi.fn(async (key: string) => harness.kv.get(key) ?? null),
    saveData: vi.fn(async (key: string, value: string) => {
      harness.kv.set(key, value);
      if (key === 'aionui:org-hierarchy') harness.stored.hierarchy = JSON.parse(value);
      return true;
    }),
    saveProjects: vi.fn(async (projects: Array<Record<string, unknown>>) => {
      harness.stored.projects = structuredClone(projects);
    }),
    saveMembers: vi.fn(async (members: Array<Record<string, unknown>>) => {
      harness.stored.members = structuredClone(members);
    }),
  },
}));

import { createInMemoryTestDb } from '../pipeline/testDbHelper';
import { migration_v46 } from '@/process/services/database/migrations/migrationsV46';
import { executeOrgStateTool } from '@/process/services/org/orgStateToolExecutor';

const SOURCE_ID = 'm-src';
const SOURCE_SKILLS = ['typescript refactor', 'deploy to prod via ssh'];
const SOURCE_PROMPT = 'You are the backend specialist.';

function paths(): { master: string } {
  return { master: path.dirname(harness.folders.a) };
}

type Team = {
  id: string;
  name: string;
  departmentId: string;
  workspacePath: string;
  specialistMembers: Array<Record<string, unknown>>;
  lastActiveAt: number | null;
  status: string;
};

function member(id: string, name: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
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

function seedState(options: { destSpecialists?: number } = {}): void {
  const { a, b, c } = harness.folders;
  const teamA: Team = {
    id: 'team-a',
    name: 'Backend Team',
    departmentId: 'dept-a',
    workspacePath: a,
    specialistMembers: [member(SOURCE_ID, 'Backend Engineer', { skills: SOURCE_SKILLS })],
    lastActiveAt: null,
    status: 'idle',
  };
  const teamB: Team = {
    id: 'team-b',
    name: 'Platform Team',
    departmentId: 'dept-b',
    workspacePath: b,
    specialistMembers: Array.from({ length: options.destSpecialists ?? 0 }, (_, i) =>
      member(`m-fill-${i}`, `Filler ${i}`)
    ),
    lastActiveAt: null,
    status: 'idle',
  };
  const teamC: Team = {
    id: 'team-c',
    name: 'Tooling Team',
    departmentId: 'dept-c',
    workspacePath: c,
    specialistMembers: [],
    lastActiveAt: null,
    status: 'idle',
  };
  const source = member(SOURCE_ID, 'Backend Engineer', {
    role: 'specialist',
    skills: SOURCE_SKILLS,
    systemPrompt: SOURCE_PROMPT,
    workspacePath: a,
    assignedTeamIds: ['team-a'],
    departmentId: 'dept-a',
    linkedAssistantId: 'assistant-shared',
  });
  const peer = member('m-peer', 'Platform Engineer', {
    skills: ['kubernetes'],
    systemPrompt: 'Peer instructions',
    assignedTeamIds: ['team-b'],
    departmentId: 'dept-b',
  });

  harness.stored = {
    projects: [],
    activeScope: 'organization',
    members: [source, peer],
    hierarchy: {
      lastUpdated: 1,
      rootCeo: {
        id: 'root-ceo',
        name: 'Root CEO',
        parentId: null,
        status: 'idle',
        lastActiveAt: null,
        workspacePath: paths().master,
        ceoAgent: member('ceo-1', 'Root CEO', { role: 'ceo' }),
      },
      departments: [
        {
          id: 'dept-a',
          name: 'Engineering',
          parentDepartmentId: null,
          workspacePath: a,
          status: 'idle',
          lastActiveAt: null,
          linkedProjects: [],
          teams: [teamA],
        },
        {
          id: 'dept-b',
          name: 'Platform',
          parentDepartmentId: null,
          workspacePath: b,
          status: 'idle',
          lastActiveAt: null,
          linkedProjects: [],
          teams: [teamB],
        },
        {
          id: 'dept-c',
          name: 'Tooling',
          parentDepartmentId: null,
          workspacePath: c,
          status: 'idle',
          lastActiveAt: null,
          linkedProjects: [],
          teams: [teamC],
        },
      ],
    },
  };
}

function storedMember(id: string): Record<string, unknown> {
  const found = harness.stored.members.find((entry) => entry.id === id);
  if (!found) throw new Error(`member ${id} not found in stored state`);
  return found;
}

function storedTeam(teamId: string): Team {
  for (const dept of harness.stored.hierarchy.departments as Array<{ teams: Team[] }>) {
    const found = dept.teams.find((team) => team.id === teamId);
    if (found) return found;
  }
  throw new Error(`team ${teamId} not found in stored state`);
}

function ruleRows(): Array<Record<string, unknown>> {
  return harness.driver
    .prepare(
      'SELECT member_id, version, rule_text, source, promoted_from, is_active FROM org_member_rule_history ORDER BY member_id, version'
    )
    .all() as Array<Record<string, unknown>>;
}

const CEO = { role: 'ceo' } as const;

beforeEach(async () => {
  const master = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-phase4-'));
  harness.folders = {
    a: path.join(master, 'dept-a', 'backend'),
    b: path.join(master, 'dept-b', 'platform'),
    c: path.join(master, 'dept-c', 'tools'),
    outside: path.join(master, 'outside'),
  };
  harness.kv.clear();
  harness.driver = createInMemoryTestDb();
  await migration_v46.up(harness.driver);
  seedState();
});

afterEach(() => {
  harness.driver.close();
  fs.rmSync(paths().master, { recursive: true, force: true });
});

describe('hire_into_team (production route)', () => {
  it('previews the copy plan, flags source-dependent skills, and creates nothing', async () => {
    const res = (await executeOrgStateTool(
      'hire_into_team',
      { source_member_id: SOURCE_ID, team_id: 'team-b', preview: true },
      CEO
    )) as Record<string, unknown>;

    expect(res.preview).toBe(true);
    expect((res.source as Record<string, unknown>).memberId).toBe(SOURCE_ID);
    expect((res.destination as Record<string, unknown>).folderAccess).toBe(harness.folders.b);

    const copied = res.copied as Record<string, unknown>;
    expect(copied.skills).toEqual(SOURCE_SKILLS);
    expect(copied.portableSkills).toEqual(['typescript refactor']);
    expect(copied.sourceDependentSkills).toEqual([
      { skill: 'deploy to prod via ssh', reason: 'depends on logins, credentials, or secrets' },
    ]);
    expect(copied.instructions).toBe(SOURCE_PROMPT);

    const notCopied = res.notCopied as string[];
    expect(notCopied).toContain('chat history');
    expect(notCopied).toContain('private memory');
    expect(notCopied).toContain('credentials');
    expect(notCopied).toContain('source folder grants');
    expect(notCopied).toContain('imported knowledge repositories');
    expect(notCopied).toContain('linked runtime assistant');

    const warnings = (res.warnings as string[]).join('\n');
    expect(warnings).toMatch(/deploy to prod via ssh/);
    expect(warnings).toMatch(/Machine-wide app settings and backend sign-ins stay shared/);

    expect(harness.stored.members).toHaveLength(2); // only the seeded members
    expect(storedTeam('team-b').specialistMembers).toHaveLength(0);
  });

  it('creates an independent copy in the destination team with provenance', async () => {
    const res = (await executeOrgStateTool(
      'hire_into_team',
      { source_member_id: SOURCE_ID, team_id: 'team-b', name: 'Platform Backend Engineer' },
      CEO
    )) as Record<string, unknown>;

    expect(res.created).toBe(true);
    const newId = res.id as string;
    expect(newId).not.toBe(SOURCE_ID);

    const created = storedMember(newId);
    expect(created.canonicalAgentId).toBe(`c-${newId}`);
    expect(created.name).toBe('Platform Backend Engineer');
    expect(created.skills).toEqual(SOURCE_SKILLS);
    expect(created.systemPrompt).toBe(SOURCE_PROMPT);
    expect(created.assignedTeamIds).toEqual(['team-b']);
    expect(created.departmentId).toBe('dept-b');
    // Destination folder access only — never the source's grant.
    expect(created.workspacePath).toBe(harness.folders.b);
    expect(created.workspacePath).not.toBe(harness.folders.a);
    // A roster entry pointing back at the source's runtime assistant would not be a hire.
    expect(created.linkedAssistantId).toBeUndefined();
    expect(created.hiredFrom).toMatchObject({ memberId: SOURCE_ID, name: 'Backend Engineer', teamId: 'team-a' });

    expect(storedTeam('team-b').specialistMembers.map((m) => m.id)).toEqual([newId]);
    // The source keeps its own identity and team.
    expect(storedTeam('team-a').specialistMembers.map((m) => m.id)).toEqual([SOURCE_ID]);
    expect(storedMember(SOURCE_ID).assignedTeamIds).toEqual(['team-a']);
    expect(storedMember(SOURCE_ID).workspacePath).toBe(harness.folders.a);
  });

  it('keeps the copy isolated from later edits to the source', async () => {
    const res = (await executeOrgStateTool(
      'hire_into_team',
      { source_member_id: SOURCE_ID, team_id: 'team-b' },
      CEO
    )) as Record<string, unknown>;
    const newId = res.id as string;

    await executeOrgStateTool(
      'update_member',
      { memberId: SOURCE_ID, addSkills: ['golang'], systemPrompt: 'Rewritten source instructions' },
      CEO
    );

    expect(storedMember(SOURCE_ID).skills).toEqual([...SOURCE_SKILLS, 'golang']);
    expect(storedMember(newId).skills).toEqual(SOURCE_SKILLS);
    expect(storedMember(newId).systemPrompt).toBe(SOURCE_PROMPT);
  });

  it('keeps two hires, the source, and each other independent (Phase 4 acceptance)', async () => {
    const hireB = (await executeOrgStateTool(
      'hire_into_team',
      { source_member_id: SOURCE_ID, team_id: 'team-b' },
      CEO
    )) as Record<string, unknown>;
    const hireC = (await executeOrgStateTool(
      'hire_into_team',
      { source_member_id: SOURCE_ID, team_id: 'team-c' },
      CEO
    )) as Record<string, unknown>;

    expect(hireB.id).not.toBe(hireC.id);
    expect(storedMember(hireB.id as string).workspacePath).toBe(harness.folders.b);
    expect(storedMember(hireC.id as string).workspacePath).toBe(harness.folders.c);
    for (const id of [hireB.id as string, hireC.id as string]) {
      expect(storedMember(id).workspacePath).not.toBe(harness.folders.a);
    }

    // Coach one hire and edit its skills; the other hire and the source stay put.
    const rule = 'From now on, always document API changes in the changelog.';
    await executeOrgStateTool('coach_member', { member_id: hireB.id, rule }, CEO);
    await executeOrgStateTool('update_member', { memberId: hireB.id, addSkills: ['graphql'] }, CEO);

    expect(storedMember(hireB.id as string).systemPrompt).toBe(`${SOURCE_PROMPT}\n\n${rule}`);
    expect(storedMember(hireB.id as string).skills).toEqual([...SOURCE_SKILLS, 'graphql']);
    expect(storedMember(hireC.id as string).systemPrompt).toBe(SOURCE_PROMPT);
    expect(storedMember(hireC.id as string).skills).toEqual(SOURCE_SKILLS);
    expect(storedMember(SOURCE_ID).systemPrompt).toBe(SOURCE_PROMPT);
    expect(storedMember(SOURCE_ID).skills).toEqual(SOURCE_SKILLS);
    // The coaching rule belongs to the coached hire only.
    expect(ruleRows().filter((row) => row.member_id === hireB.id)).toHaveLength(1);
    expect(ruleRows().filter((row) => row.member_id !== hireB.id)).toHaveLength(0);
  });

  it('rejects a hire when the destination roster is already at the cap', async () => {
    seedState({ destSpecialists: 15 });

    await expect(
      executeOrgStateTool('hire_into_team', { source_member_id: SOURCE_ID, team_id: 'team-b' }, CEO)
    ).rejects.toThrow(/already has 15 specialists \(cap 15\)/);

    expect(harness.stored.members).toHaveLength(2); // no copy appended to the member pool
    expect(storedTeam('team-b').specialistMembers).toHaveLength(15);
  });

  it('lets a department head hire inside its own department but not outside it', async () => {
    const deptHead = { role: 'department_head', deptId: 'dept-a' } as const;

    await expect(
      executeOrgStateTool('hire_into_team', { source_member_id: SOURCE_ID, team_id: 'team-b' }, deptHead)
    ).rejects.toThrow(/cannot hire into team "Platform Team" outside department "dept-a"/);

    const ok = (await executeOrgStateTool(
      'hire_into_team',
      { source_member_id: SOURCE_ID, team_id: 'team-a' },
      deptHead
    )) as Record<string, unknown>;
    expect(ok.created).toBe(true);
  });

  it('requires a source member and a destination team', async () => {
    await expect(executeOrgStateTool('hire_into_team', { team_id: 'team-b' }, CEO)).rejects.toThrow(
      /requires "source_member_id"/
    );
    await expect(executeOrgStateTool('hire_into_team', { source_member_id: SOURCE_ID }, CEO)).rejects.toThrow(
      /requires "team_id"/
    );
    await expect(
      executeOrgStateTool('hire_into_team', { source_member_id: SOURCE_ID, team_id: 'team-missing' }, CEO)
    ).rejects.toThrow(/Destination team "team-missing" was not found/);
  });
});

describe('coach_member (production route)', () => {
  it('saves a lasting rule to the rule history and appends it to the instructions', async () => {
    const rule = 'From now on, always run the full test suite before reporting done.';
    const res = (await executeOrgStateTool('coach_member', { member_id: SOURCE_ID, rule }, CEO)) as Record<
      string,
      unknown
    >;

    expect(res.saved).toBe(true);
    expect(res.scope).toBe('durable');
    expect((res.rule as Record<string, unknown>).version).toBe(1);

    const rows = ruleRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ member_id: SOURCE_ID, rule_text: rule, source: 'chat_correction', is_active: 1 });
    // Authored instructions survive coaching.
    expect(storedMember(SOURCE_ID).systemPrompt).toBe(`${SOURCE_PROMPT}\n\n${rule}`);
  });

  it('does not persist an assignment-only instruction', async () => {
    const res = (await executeOrgStateTool(
      'coach_member',
      { member_id: SOURCE_ID, rule: 'Skip it for this draft and keep the current formatting.' },
      CEO
    )) as Record<string, unknown>;

    expect(res.saved).toBe(false);
    expect(res.scope).toBe('assignment');
    expect(res.appliesTo).toBe('current assignment only');
    expect(ruleRows()).toHaveLength(0);
    expect(storedMember(SOURCE_ID).systemPrompt).toBe(SOURCE_PROMPT);
  });

  it('proposes the durable rule for confirmation when the scope is ambiguous, then saves on request', async () => {
    const rule = 'Be more careful with database migrations.';
    const proposed = (await executeOrgStateTool('coach_member', { member_id: SOURCE_ID, rule }, CEO)) as Record<
      string,
      unknown
    >;

    expect(proposed.saved).toBe(false);
    expect(proposed.needsConfirmation).toBe(true);
    expect(proposed.proposedRule).toMatchObject({ memberId: SOURCE_ID, scope: 'durable', ruleText: rule });
    expect(ruleRows()).toHaveLength(0);

    const saved = (await executeOrgStateTool('coach_member', { member_id: SOURCE_ID, rule, scope: 'durable' }, CEO)) as
      | Record<string, unknown>
      | undefined;
    expect(saved?.saved).toBe(true);
    expect(ruleRows()).toHaveLength(1);
    expect(storedMember(SOURCE_ID).systemPrompt).toBe(`${SOURCE_PROMPT}\n\n${rule}`);
  });

  it('rejects coaching without a rule', async () => {
    await expect(executeOrgStateTool('coach_member', { member_id: SOURCE_ID }, CEO)).rejects.toThrow(/requires "rule"/);
  });
});

describe('rule_history (production route)', () => {
  const RULE_ONE = 'From now on, prefer PostgreSQL for new services.';
  const RULE_TWO = 'From now on, always add a rollback plan.';

  async function coachTwice(): Promise<void> {
    await executeOrgStateTool('coach_member', { member_id: SOURCE_ID, rule: RULE_ONE }, CEO);
    await executeOrgStateTool('coach_member', { member_id: SOURCE_ID, rule: RULE_TWO }, CEO);
  }

  it('lists the rules newest first and reports the active one', async () => {
    await coachTwice();

    const list = (await executeOrgStateTool('rule_history', { member_id: SOURCE_ID, action: 'list' }, CEO)) as {
      rules: Array<Record<string, unknown>>;
    };
    expect(list.rules.map((entry) => entry.version)).toEqual([2, 1]);
    expect(list.rules[0].ruleText).toBe(RULE_TWO);
    expect(list.rules[1].ruleText).toBe(RULE_ONE);
    expect(list.rules[0].memberId).toBe(SOURCE_ID);

    const active = (await executeOrgStateTool('rule_history', { member_id: SOURCE_ID, action: 'active' }, CEO)) as {
      active: Record<string, unknown>;
    };
    expect(active.active.version).toBe(2);
    expect(active.active.ruleText).toBe(RULE_TWO);
  });

  it('rolls back to an earlier rule in the history and in the teammate instructions', async () => {
    await coachTwice();

    const res = (await executeOrgStateTool(
      'rule_history',
      { member_id: SOURCE_ID, action: 'rollback', version: 1 },
      CEO
    )) as Record<string, unknown>;

    expect(res.rolledBackTo).toBe(1);
    expect((res.rule as Record<string, unknown>).ruleText).toBe(RULE_ONE);
    expect(ruleRows().map((row) => [row.version, row.is_active])).toEqual([
      [1, 1],
      [2, 0],
    ]);
    expect(storedMember(SOURCE_ID).systemPrompt).toBe(`${SOURCE_PROMPT}\n\n${RULE_ONE}`);
  });

  it('rejects a rollback to a version that does not exist', async () => {
    await coachTwice();
    await expect(
      executeOrgStateTool('rule_history', { member_id: SOURCE_ID, action: 'rollback', version: 7 }, CEO)
    ).rejects.toThrow(/version 7 not found/);
  });

  it('promotes a rule to another teammate and records where it came from', async () => {
    await executeOrgStateTool('coach_member', { member_id: SOURCE_ID, rule: RULE_ONE }, CEO);

    const res = (await executeOrgStateTool(
      'rule_history',
      { member_id: SOURCE_ID, action: 'promote', version: 1, to_member_id: 'm-peer' },
      CEO
    )) as Record<string, unknown>;

    expect(res.promotedFrom).toBe(`${SOURCE_ID}:v1`);
    expect((res.promotedTo as Record<string, unknown>).memberId).toBe('m-peer');

    const rows = ruleRows();
    const peerRow = rows.find((row) => row.member_id === 'm-peer');
    expect(peerRow).toMatchObject({
      version: 1,
      rule_text: RULE_ONE,
      source: 'promotion',
      promoted_from: `${SOURCE_ID}:v1`,
    });
    // The source keeps its own history untouched.
    expect(rows.filter((row) => row.member_id === SOURCE_ID)).toHaveLength(1);
    expect(storedMember('m-peer').systemPrompt).toBe(`Peer instructions\n\n${RULE_ONE}`);
  });

  it('refuses to promote a rule onto its own source member', async () => {
    await executeOrgStateTool('coach_member', { member_id: SOURCE_ID, rule: RULE_ONE }, CEO);
    await expect(
      executeOrgStateTool(
        'rule_history',
        { member_id: SOURCE_ID, action: 'promote', version: 1, to_member_id: SOURCE_ID },
        CEO
      )
    ).rejects.toThrow(/different from the source member/);
  });

  it('reports an unsupported action instead of guessing', async () => {
    await expect(executeOrgStateTool('rule_history', { member_id: SOURCE_ID, action: 'delete' }, CEO)).rejects.toThrow(
      /action "delete" is not supported/
    );
  });
});
