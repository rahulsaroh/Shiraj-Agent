/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process org state tool executor (Phase R2): tools execute directly
 * against SQLite-backed storage and never touch the renderer. Covers the
 * security invariants formerly covered by the deleted renderer
 * `orgToolExecutor` suites: folder scoping/grants, the per-run project cap,
 * CEO-only structural tools, approved-lineup validation for `assign_task`,
 * the delegation-depth cap, and mutation-queue reentrancy (a nested turn
 * issuing org tools while its own `assign_task` is in flight).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  stored: null as null | {
    hierarchy: Record<string, unknown>;
    projects: Array<Record<string, unknown>>;
    members: Array<Record<string, unknown>>;
    activeScope: string;
  },
  kv: new Map<string, string>(),
  masterRoot: '',
  runDirective: vi.fn(),
  backendJson: vi.fn(),
  backendFetch: vi.fn(),
  authorize: vi.fn(),
}));

vi.mock('@/process/services/org/orgStorageService', () => ({
  orgStorageService: {
    getFullBundle: vi.fn(async () =>
      harness.stored
        ? structuredClone({
            hierarchy: harness.stored.hierarchy,
            projects: harness.stored.projects,
            members: harness.stored.members,
            activeScope: harness.stored.activeScope,
          })
        : null
    ),
    loadData: vi.fn(async (key: string) => harness.kv.get(key) ?? null),
    saveData: vi.fn(async (key: string, value: string) => {
      harness.kv.set(key, value);
      if (!harness.stored) return true;
      if (key === 'aionui:org-hierarchy') harness.stored.hierarchy = JSON.parse(value) as Record<string, unknown>;
      if (key === 'aionui:org-projects') harness.stored.projects = JSON.parse(value) as Array<Record<string, unknown>>;
      if (key === 'aionui:org-members') harness.stored.members = JSON.parse(value) as Array<Record<string, unknown>>;
      return true;
    }),
    saveProjects: vi.fn(async (projects: Array<Record<string, unknown>>) => {
      if (harness.stored) harness.stored.projects = structuredClone(projects);
    }),
    deleteProject: vi.fn(async (id: string) => {
      if (harness.stored) {
        harness.stored.projects = harness.stored.projects.filter((p) => p.id !== id);
      }
      return true;
    }),
    deleteDepartment: vi.fn(async (id: string) => {
      if (harness.stored) {
        harness.stored.projects = harness.stored.projects.filter((p) => p.departmentId !== id);
      }
      return true;
    }),
    saveMembers: vi.fn(async (members: Array<Record<string, unknown>>) => {
      if (harness.stored) harness.stored.members = structuredClone(members);
    }),
    getProjects: vi.fn(async () => harness.stored?.projects ?? []),
    getMembers: vi.fn(async () => harness.stored?.members ?? []),
  },
}));

vi.mock('@/process/services/org/orgScope', () => ({
  getMasterRoot: vi.fn(async () => harness.masterRoot),
  authorizeWorkspaceFolder: (folder: string) => harness.authorize(folder),
  resolveEffectiveScope: vi.fn(async (folder: string) => folder),
}));

vi.mock('@/process/services/org/orgExecutionService', () => ({
  runOrgDirectiveStep: (params: unknown) => harness.runDirective(params),
}));

vi.mock('@/process/services/org/orgExecutionEngine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/process/services/org/orgExecutionEngine')>();
  return {
    ...actual,
    executeDirective: (context: Parameters<typeof actual.executeDirective>[0]) =>
      context.runStep?.({
        ...context,
        runId: `run-${context.idempotencyKey}`,
        signal: new AbortController().signal,
      }),
  };
});

vi.mock('@/process/services/org/orgBackendClient', () => ({
  orgBackendJson: (route: string, init?: unknown) => harness.backendJson(route, init),
  orgBackendFetch: (route: string, init?: unknown) => harness.backendFetch(route, init),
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

vi.mock('@/process/services/org/orgTaskService', () => ({
  orgTaskService: {
    listTasks: vi.fn(async () => ({ tasks: [] })),
    createTask: vi.fn(async () => ({ id: 'task-1' })),
    updateTask: vi.fn(async () => ({})),
  },
}));

import {
  _resetOrgProjectCreationsForTests,
  MAX_PROJECTS_PER_RUN,
  executeOrgStateTool,
} from '@/process/services/org/orgStateToolExecutor';
import { MAX_DELEGATION_DEPTH } from '@/types/organization';

function member(id: string, name: string, role = 'specialist'): Record<string, unknown> {
  return {
    id,
    canonicalAgentId: `c-${id}`,
    name,
    role,
    status: 'idle',
    assignedTeamIds: ['team-1'],
    lastActiveAt: null,
    skills: [],
  };
}

function seed() {
  const master = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-org-exec-'));
  harness.masterRoot = master;
  const deptFolder = path.join(master, 'engineering');
  const growthFolder = path.join(master, 'growth');
  fs.mkdirSync(deptFolder, { recursive: true });
  fs.mkdirSync(growthFolder, { recursive: true });
  const specialist = member('spec-1', 'Specialist One');
  harness.stored = {
    hierarchy: {
      rootCeo: {
        id: 'root-ceo',
        name: 'Root CEO',
        parentId: null,
        status: 'idle',
        lastActiveAt: null,
        workspacePath: master,
        ceoAgent: { ...member('ceo-1', 'Root CEO', 'ceo'), assignedTeamIds: [] },
      },
      departments: [
        {
          id: 'dept-eng',
          name: 'Engineering',
          parentDepartmentId: null,
          workspacePath: deptFolder,
          status: 'idle',
          lastActiveAt: null,
          linkedProjects: [],
          departmentCeoAgent: { ...member('head-eng', 'Eng Head', 'department_head'), assignedTeamIds: [] },
          teams: [
            {
              id: 'team-1',
              name: 'Team One',
              departmentId: 'dept-eng',
              parentTeamId: null,
              status: 'idle',
              lastActiveAt: null,
              teamLeadAgent: { ...member('lead-1', 'Team Lead', 'team_lead') },
              specialistMembers: [specialist],
            },
          ],
        },
        {
          id: 'dept-growth',
          name: 'Growth',
          parentDepartmentId: null,
          workspacePath: growthFolder,
          status: 'idle',
          lastActiveAt: null,
          linkedProjects: [],
          departmentCeoAgent: { ...member('head-growth', 'Growth Head', 'department_head'), assignedTeamIds: [] },
          teams: [],
        },
      ],
      lastUpdated: 1,
    },
    projects: [],
    members: [specialist],
    activeScope: 'organization',
  };
  return { master, deptFolder, growthFolder, specialist };
}

function departments(): Array<Record<string, unknown>> {
  return (harness.stored!.hierarchy.departments as Array<Record<string, unknown>>) ?? [];
}

beforeEach(() => {
  harness.kv.clear();
  harness.runDirective.mockReset();
  harness.runDirective.mockResolvedValue({ success: true, summary: 'nested done' });
  harness.backendJson.mockReset();
  harness.backendJson.mockImplementation(async (route: string) => {
    if (route.includes('/knowledge')) return {};
    return {};
  });
  harness.backendFetch.mockReset();
  harness.authorize.mockReset();
  harness.authorize.mockImplementation(async (folder: string) => ({ valid: true, resolvedPath: folder }));
  _resetOrgProjectCreationsForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('executeOrgStateTool (main-process SQLite executor)', () => {
  it('list_org reports departments, projects and members from SQLite', async () => {
    seed();
    const res = (await executeOrgStateTool('list_org', {})) as {
      departmentsCount: number;
      projectsCount: number;
      membersCount: number;
      departments: Array<{ name: string }>;
    };
    expect(res.departmentsCount).toBe(2);
    expect(res.projectsCount).toBe(0);
    expect(res.membersCount).toBeGreaterThanOrEqual(1);
    expect(res.departments.map((d) => d.name)).toContain('Engineering');
  });

  it('create_department inside the master root creates the folder and persists', async () => {
    const { master } = seed();
    const folder = path.join(master, 'marketing');
    const res = (await executeOrgStateTool('create_department', { name: 'Marketing', folder })) as {
      id: string;
      created: boolean;
      folder: string;
    };
    expect(res.created).toBe(true);
    expect(fs.existsSync(folder)).toBe(true);
    expect(departments().some((d) => d.id === res.id && d.name === 'Marketing')).toBe(true);
    await expect(
      executeOrgStateTool('create_department', { name: 'Marketing', folder: path.join(master, 'marketing-2') })
    ).rejects.toThrow(/already exists/);
  });

  it('create_department outside the master root records a workspace grant instead of failing', async () => {
    const { master } = seed();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-org-outside-'));
    const folder = path.join(outside, 'external-dept');
    const res = (await executeOrgStateTool('create_department', { name: 'External', folder })) as { created: boolean };
    expect(res.created).toBe(true);
    expect(harness.authorize).toHaveBeenCalledWith(folder);
    expect(departments().some((d) => d.name === 'External')).toBe(true);
    expect(master).toBeTruthy();
  });

  it('create_project links the project to its department and is idempotent', async () => {
    const { deptFolder } = seed();
    const folder = path.join(deptFolder, 'proj-alpha');
    const res = (await executeOrgStateTool('create_project', {
      departmentId: 'dept-eng',
      name: 'Alpha',
      folder,
      goal: 'Ship alpha',
    })) as { id: string; created: boolean; alreadyExists?: boolean };
    expect(res.created).toBe(true);
    expect(harness.stored!.projects).toHaveLength(1);
    const dept = departments().find((d) => d.id === 'dept-eng')!;
    expect((dept.linkedProjects as Array<{ id: string }>).map((p) => p.id)).toContain(res.id);

    const again = (await executeOrgStateTool('create_project', {
      departmentId: 'dept-eng',
      name: 'Alpha',
      folder,
    })) as { created: boolean; alreadyExists?: boolean };
    expect(again.created).toBe(false);
    expect(again.alreadyExists).toBe(true);
    expect(harness.stored!.projects).toHaveLength(1);
  });

  it('create_project rejects projects for a department outside the caller scope', async () => {
    const { deptFolder } = seed();
    await expect(
      executeOrgStateTool(
        'create_project',
        { departmentId: 'dept-growth', name: 'Sneaky', folder: path.join(deptFolder, 'sneaky') },
        { role: 'department_head', deptId: 'dept-eng' }
      )
    ).rejects.toThrow(/own department/);
    expect(harness.stored!.projects).toHaveLength(0);
  });

  it(`enforces the per-run project cap (${MAX_PROJECTS_PER_RUN})`, async () => {
    const { deptFolder } = seed();
    for (let i = 0; i < MAX_PROJECTS_PER_RUN; i += 1) {
      await executeOrgStateTool(
        'create_project',
        { departmentId: 'dept-eng', name: `Cap ${i}`, folder: path.join(deptFolder, `cap-${i}`) },
        { runId: 'run-cap' }
      );
    }
    await expect(
      executeOrgStateTool(
        'create_project',
        { departmentId: 'dept-eng', name: 'Cap Overflow', folder: path.join(deptFolder, 'cap-overflow') },
        { runId: 'run-cap' }
      )
    ).rejects.toThrow(/Runaway limit/);
  });

  it('hire_member persists a new member — no reuse by name+role', async () => {
    seed();
    const res = (await executeOrgStateTool(
      'hire_member',
      { name: 'New Dev', role: 'engineer', teamId: 'team-1' },
      { role: 'ceo' }
    )) as { id: string; created: boolean; assignedToTeam: string | null };
    expect(res.created).toBe(true);
    expect(res.assignedToTeam).toBe('team-1');
    expect(harness.stored!.members.some((m) => m.id === res.id)).toBe(true);

    const again = (await executeOrgStateTool('hire_member', { name: 'New Dev', role: 'engineer' })) as {
      id: string;
      created: boolean;
    };
    expect(again.created).toBe(true);
    expect(again.id).not.toBe(res.id);
  });

  it('update_member patches skills and title across members and hierarchy', async () => {
    seed();
    const res = (await executeOrgStateTool('update_member', {
      memberId: 'spec-1',
      skills: ['typescript'],
      title: 'Senior Specialist',
    })) as { updated: boolean; skills: string[]; title?: string };
    expect(res.updated).toBe(true);
    expect(res.skills).toContain('typescript');
    expect(res.title).toBe('Senior Specialist');
    expect(harness.stored!.members.find((m) => m.id === 'spec-1')?.title).toBe('Senior Specialist');
  });

  it('delete_member removes the member from members, teams and projects', async () => {
    const { deptFolder } = seed();
    harness.stored!.projects = [
      {
        id: 'proj-1',
        name: 'Alpha',
        departmentId: 'dept-eng',
        workspacePath: deptFolder,
        memberIds: ['spec-1'],
        memberSources: { 'spec-1': 'direct' },
        teamIds: [],
        status: 'active',
      },
    ];
    const res = (await executeOrgStateTool('delete_member', { memberId: 'spec-1' })) as { deleted: boolean };
    expect(res.deleted).toBe(true);
    expect(harness.stored!.members.some((m) => m.id === 'spec-1')).toBe(false);
    expect(harness.stored!.projects[0].memberIds).toEqual([]);
    const dept = departments().find((d) => d.id === 'dept-eng')!;
    const team = (dept.teams as Array<Record<string, unknown>>)[0];
    expect((team.specialistMembers as Array<{ id: string }>).map((m) => m.id)).not.toContain('spec-1');
  });

  it('remove_member unassigns the member from a project without deleting them', async () => {
    const { deptFolder } = seed();
    harness.stored!.projects = [
      {
        id: 'proj-1',
        name: 'Alpha',
        departmentId: 'dept-eng',
        workspacePath: deptFolder,
        memberIds: ['spec-1'],
        memberSources: { 'spec-1': { direct: true } },
        teamIds: [],
        status: 'active',
      },
    ];
    const res = (await executeOrgStateTool('remove_member', { memberId: 'spec-1', projectId: 'proj-1' })) as {
      success: boolean;
    };
    expect(res.success).toBe(true);
    expect(harness.stored!.projects[0].memberIds).toEqual([]);
    expect(harness.stored!.members.some((m) => m.id === 'spec-1')).toBe(true);
  });

  it('merge_departments is CEO-only and moves teams and projects', async () => {
    const { growthFolder } = seed();
    harness.stored!.projects = [
      {
        id: 'proj-growth',
        name: 'Growth Proj',
        departmentId: 'dept-growth',
        workspacePath: growthFolder,
        teamIds: [],
        status: 'active',
      },
    ];
    await expect(
      executeOrgStateTool(
        'merge_departments',
        { sourceDepartmentId: 'dept-growth', targetDepartmentId: 'dept-eng' },
        { role: 'department_head', deptId: 'dept-eng' }
      )
    ).rejects.toThrow(/Only the Root CEO/);

    const res = (await executeOrgStateTool(
      'merge_departments',
      { sourceDepartmentId: 'dept-growth', targetDepartmentId: 'dept-eng' },
      { role: 'ceo' }
    )) as { success: boolean };
    expect(res.success).toBe(true);
    expect(departments()).toHaveLength(1);
    expect(harness.stored!.projects[0].departmentId).toBe('dept-eng');
  });

  it('propose_structure creates nothing before approval', async () => {
    seed();
    const before = departments().length;
    const res = (await executeOrgStateTool('propose_structure', {
      departments: [{ name: 'Proposed Dept' }],
      suggestedMembers: [{ name: 'Proposed Person' }],
    })) as { proposed: boolean; departmentsCount: number };
    expect(res.proposed).toBe(true);
    expect(res.departmentsCount).toBe(1);
    expect(departments()).toHaveLength(before);
    expect(harness.stored!.projects).toHaveLength(0);
  });

  it('assign_task rejects an invented approved_lineup without dispatching', async () => {
    const { deptFolder } = seed();
    harness.stored!.projects = [
      {
        id: 'proj-1',
        name: 'Alpha',
        departmentId: 'dept-eng',
        workspacePath: deptFolder,
        backendTeamId: 'team-backend-1',
        teamIds: [],
        status: 'active',
      },
    ];
    const res = (await executeOrgStateTool('assign_task', {
      project_id: 'proj-1',
      text: 'Build the thing',
      approved_lineup_id: 'invented-lineup',
      skip_org_task: true,
    })) as { success: boolean; dispatched: boolean; error?: string };
    expect(res.success).toBe(false);
    expect(res.dispatched).toBe(false);
    expect(res.error).toContain('approved_lineup not recognized');
    const dispatched = harness.backendJson.mock.calls.filter(([route]) => String(route).includes('/messages'));
    expect(dispatched).toHaveLength(0);
  });

  it('assign_task rejects an expired approved_lineup', async () => {
    const { deptFolder } = seed();
    harness.stored!.projects = [
      {
        id: 'proj-1',
        name: 'Alpha',
        departmentId: 'dept-eng',
        workspacePath: deptFolder,
        backendTeamId: 'team-backend-1',
        teamIds: [],
        status: 'active',
      },
    ];
    harness.kv.set(
      'aionui:org-approved-lineups',
      JSON.stringify([
        {
          id: 'lineup-old',
          lineup: [{ name: 'Alex' }],
          approvedAt: Date.now() - 25 * 60 * 60 * 1000,
          projectId: 'proj-1',
        },
      ])
    );
    const res = (await executeOrgStateTool('assign_task', {
      project_id: 'proj-1',
      text: 'Build the thing',
      approved_lineup_id: 'lineup-old',
      skip_org_task: true,
    })) as { success: boolean; dispatched: boolean };
    expect(res.success).toBe(false);
    expect(res.dispatched).toBe(false);
  });

  it('assign_task with a valid lineup dispatches to the backend team with approval lines and marks the lineup used', async () => {
    const { deptFolder } = seed();
    harness.stored!.projects = [
      {
        id: 'proj-1',
        name: 'Alpha',
        departmentId: 'dept-eng',
        workspacePath: deptFolder,
        backendTeamId: 'team-backend-1',
        teamIds: [],
        status: 'active',
      },
    ];
    harness.kv.set(
      'aionui:org-approved-lineups',
      JSON.stringify([
        {
          id: 'lineup-1',
          lineup: [{ name: 'Alex', role: 'QA Lead' }],
          approvedAt: Date.now(),
          projectId: 'proj-1',
        },
      ])
    );
    const res = (await executeOrgStateTool('assign_task', {
      project_id: 'proj-1',
      text: 'Build the thing',
      approved_lineup_id: 'lineup-1',
      skip_org_task: true,
    })) as { success: boolean; dispatched: boolean; status?: string };
    expect(res.success).toBe(true);
    expect(res.dispatched).toBe(true);
    expect(res.status).toBe('dispatched_to_team');
    const messageCall = harness.backendJson.mock.calls.find(([route]) =>
      String(route).includes('/api/teams/team-backend-1/messages')
    );
    expect(messageCall).toBeDefined();
    const body = JSON.parse(String((messageCall![1] as { body: string }).body)) as { input: string };
    expect(body.input).toContain('User approved: add Alex using QA Lead');
    const lineups = JSON.parse(harness.kv.get('aionui:org-approved-lineups') ?? '[]') as Array<{ usedAt?: number }>;
    expect(typeof lineups[0].usedAt).toBe('number');
  });

  it('assign_task to a member enforces the delegation depth cap', async () => {
    const { deptFolder } = seed();
    harness.stored!.projects = [
      {
        id: 'proj-1',
        name: 'Alpha',
        departmentId: 'dept-eng',
        workspacePath: deptFolder,
        memberIds: ['spec-1'],
        teamIds: [],
        status: 'active',
      },
    ];
    await expect(
      executeOrgStateTool(
        'assign_task',
        { project_id: 'proj-1', member_id: 'spec-1', text: 'Too deep', skip_org_task: true },
        { role: 'ceo', depth: MAX_DELEGATION_DEPTH }
      )
    ).rejects.toThrow(`Maximum delegation depth (${MAX_DELEGATION_DEPTH}) exceeded`);
    expect(harness.runDirective).not.toHaveBeenCalled();
  });

  it('starts distinct teammate turns concurrently and preserves results when one fails', async () => {
    const { deptFolder } = seed();
    harness.stored!.members.push(member('spec-2', 'Specialist Two'));
    harness.stored!.projects = [
      {
        id: 'proj-1',
        name: 'Alpha',
        departmentId: 'dept-eng',
        workspacePath: deptFolder,
        memberIds: ['spec-1', 'spec-2'],
        status: 'active',
      },
    ];
    const first = Promise.withResolvers<{ success: boolean; summary: string }>();
    harness.runDirective.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new Error('Provider unavailable'));
    const result = executeOrgStateTool(
      'assign_parallel_tasks',
      {
        tasks: [
          { member_id: 'spec-1', text: 'Review the data layer' },
          { member_id: 'spec-2', text: 'Review the presentation layer' },
        ],
      },
      { role: 'ceo', agentId: 'ceo-1', runId: 'run-outer', projectId: 'proj-1' }
    );
    try {
      await vi.waitFor(() => expect(harness.runDirective).toHaveBeenCalledTimes(2));
    } finally {
      first.resolve({ success: true, summary: 'Data review complete' });
    }
    await expect(result).resolves.toMatchObject({
      results: [
        { member_id: 'spec-1', result: { success: true, response: 'Data review complete' } },
        { member_id: 'spec-2', result: { success: false, error: 'Provider unavailable' } },
      ],
    });
  });

  it('rejects duplicate recipients before dispatching a parallel batch', async () => {
    seed();
    harness.stored!.projects = [{ id: 'proj-1', departmentId: 'dept-eng', memberIds: ['spec-1'] }];
    await expect(
      executeOrgStateTool(
        'assign_parallel_tasks',
        {
          tasks: [
            { member_id: 'spec-1', text: 'First task' },
            { member_id: 'spec-1', text: 'Second task' },
          ],
        },
        { role: 'ceo', agentId: 'ceo-1', runId: 'run-outer', projectId: 'proj-1' }
      )
    ).rejects.toThrow('distinct teammate ID');
    expect(harness.runDirective).not.toHaveBeenCalled();
  });

  it('denies further delegation for background workers', async () => {
    seed();
    harness.stored!.projects = [{ id: 'proj-1', departmentId: 'dept-eng', memberIds: ['spec-1'] }];

    for (const tool of ['assign_task', 'assign_parallel_tasks'] as const) {
      await expect(
        executeOrgStateTool(
          tool,
          { member_id: 'spec-1', text: 'Nested subteam' },
          { role: 'ceo', agentId: 'worker-1', runId: 'run-worker', projectId: 'proj-1', workerProfile: 'worker' }
        )
      ).rejects.toThrow('A background worker cannot delegate further: subteams are the last level of delegation.');
    }
    expect(harness.runDirective).not.toHaveBeenCalled();

    // A coordinator identity without the worker profile still passes the gate.
    const coordinatorError = await executeOrgStateTool(
      'assign_task',
      { member_id: 'spec-1', text: 'Delegate from coordinator' },
      { role: 'ceo', agentId: 'ceo-1', runId: 'run-outer', projectId: 'proj-1' }
    ).then(
      () => null,
      (error: Error) => error.message
    );
    expect(coordinatorError ?? '').not.toContain('cannot delegate further');

    // Non-delegation tools stay available to workers.
    await expect(executeOrgStateTool('list_org', {}, { role: 'ceo', workerProfile: 'worker' })).resolves.toBeDefined();
  });

  it('assign_task does not deadlock when the nested turn issues org-state tools', async () => {
    const { deptFolder } = seed();
    harness.stored!.projects = [
      {
        id: 'proj-1',
        name: 'Alpha',
        departmentId: 'dept-eng',
        workspacePath: deptFolder,
        memberIds: ['spec-1'],
        teamIds: [],
        status: 'active',
      },
    ];
    harness.runDirective.mockImplementation(async () => {
      await executeOrgStateTool('hire_member', { name: 'Nested Hire', role: 'engineer' });
      return { success: true, summary: 'nested done' };
    });
    const res = (await executeOrgStateTool(
      'assign_task',
      { project_id: 'proj-1', member_id: 'spec-1', text: 'Delegate with nesting', skip_org_task: true },
      { role: 'ceo', runId: 'run-outer' }
    )) as { success: boolean; dispatched: boolean };
    expect(res.success).toBe(true);
    expect(res.dispatched).toBe(true);
    expect(harness.stored!.members.some((m) => m.name === 'Nested Hire')).toBe(true);
  }, 15000);

  it('delete_project removes project from storage and department linkedProjects and enforces department scope', async () => {
    const { deptFolder } = seed();
    harness.stored!.projects = [
      {
        id: 'proj-del-1',
        name: 'Old Camera',
        departmentId: 'dept-eng',
        workspacePath: deptFolder,
        memberIds: ['spec-1'],
        teamIds: [],
        status: 'active',
      },
      {
        id: 'proj-keep-1',
        name: 'ProVideo',
        departmentId: 'dept-eng',
        workspacePath: deptFolder,
        memberIds: [],
        teamIds: [],
        status: 'active',
      },
    ];
    const depts = harness.stored!.hierarchy.departments as Array<Record<string, unknown>>;
    depts[0].linkedProjects = [
      { id: 'proj-del-1', name: 'Old Camera', path: deptFolder },
      { id: 'proj-keep-1', name: 'ProVideo', path: deptFolder },
    ];

    // Cross-department department_head is denied
    await expect(
      executeOrgStateTool(
        'delete_project',
        { projectId: 'proj-del-1' },
        { role: 'department_head', deptId: 'dept-other' }
      )
    ).rejects.toThrow(/Access denied/i);

    // Team lead is denied
    await expect(
      executeOrgStateTool('delete_project', { projectId: 'proj-del-1' }, { role: 'team_lead', deptId: 'dept-eng' })
    ).rejects.toThrow(/Root CEO or a Department Head/i);

    // Own department head succeeds
    const res = (await executeOrgStateTool(
      'delete_project',
      { projectId: 'proj-del-1' },
      { role: 'department_head', deptId: 'dept-eng' }
    )) as { success: boolean; deleted: boolean; projectId: string; name: string };
    expect(res).toMatchObject({ success: true, deleted: true, projectId: 'proj-del-1', name: 'Old Camera' });
    expect(harness.stored!.projects.map((p) => p.id)).toEqual(['proj-keep-1']);
    const updatedDepts = harness.stored!.hierarchy.departments as Array<{ linkedProjects: Array<{ id: string }> }>;
    expect(updatedDepts[0].linkedProjects.map((lp) => lp.id)).toEqual(['proj-keep-1']);
  });

  it('delete_department refuses non-empty department without force and deletes cleanly with force', async () => {
    const { deptFolder } = seed();
    harness.stored!.projects = [
      {
        id: 'proj-1',
        name: 'Alpha',
        departmentId: 'dept-eng',
        workspacePath: deptFolder,
        memberIds: [],
        teamIds: [],
        status: 'active',
      },
    ];

    // Non-CEO is denied
    await expect(
      executeOrgStateTool('delete_department', { departmentId: 'dept-eng', force: true }, { role: 'department_head' })
    ).rejects.toThrow(/Only the Root CEO/i);

    // Non-empty without force is rejected
    await expect(
      executeOrgStateTool('delete_department', { departmentId: 'dept-eng' }, { role: 'ceo' })
    ).rejects.toThrow(/still has 1 project/i);

    // With force: true succeeds and cascades child projects
    const res = (await executeOrgStateTool(
      'delete_department',
      { departmentId: 'dept-eng', force: true },
      { role: 'ceo' }
    )) as { success: boolean; deleted: boolean; departmentId: string; deletedProjectIds: string[] };
    expect(res).toMatchObject({
      success: true,
      deleted: true,
      departmentId: 'dept-eng',
      deletedProjectIds: ['proj-1'],
    });
    expect(harness.stored!.projects).toEqual([]);
    const remainingDeptIds = (harness.stored!.hierarchy.departments as Array<{ id: string }>).map((d) => d.id);
    expect(remainingDeptIds).not.toContain('dept-eng');
    expect(remainingDeptIds).toEqual(['dept-growth']);
  });
});
