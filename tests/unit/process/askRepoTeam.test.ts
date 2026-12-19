/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 7 follow-up: production Ask R&D route (`ask_repo_team` / `ask_repo_teams`).
 * Verifies the route resolves repo teams to real org tasks through the existing
 * dispatch path, dispatches inside the receiving checkout, and fails closed when
 * the checkout escapes the receiving team's authorized folder.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrgRepoTeam } from '@/types/organization';

const harness = vi.hoisted(() => ({
  stored: null as null | {
    hierarchy: Record<string, unknown>;
    projects: Array<Record<string, unknown>>;
    members: Array<Record<string, unknown>>;
    activeScope: string;
  },
  kv: new Map<string, string>(),
  repoTeams: [] as OrgRepoTeam[],
  masterRoot: '',
  runDirective: vi.fn(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  directives: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/process/services/org/orgScope', () => ({
  getMasterRoot: vi.fn(async () => harness.masterRoot),
  authorizeWorkspaceFolder: vi.fn(async () => true),
  resolveEffectiveScope: vi.fn(async (folder: string) => folder),
}));

vi.mock('@/process/services/org/orgExecutionService', () => ({
  runOrgDirectiveStep: (params: unknown) => harness.runDirective(params),
}));

vi.mock('@/process/services/org/orgStorageService', () => ({
  orgStorageService: {
    getFullBundle: vi.fn(async () => (harness.stored ? structuredClone(harness.stored) : null)),
    loadData: vi.fn(async (key: string) => harness.kv.get(key) ?? null),
    saveData: vi.fn(async (key: string, value: string) => {
      harness.kv.set(key, value);
      return true;
    }),
    saveProjects: vi.fn(async (projects: Array<Record<string, unknown>>) => {
      if (harness.stored) harness.stored.projects = structuredClone(projects);
    }),
    saveMembers: vi.fn(async (members: Array<Record<string, unknown>>) => {
      if (harness.stored) harness.stored.members = structuredClone(members);
    }),
  },
}));

vi.mock('@/process/services/org/orgTaskService', () => ({
  orgTaskService: {
    listTasks: vi.fn(async () => ({ tasks: [] })),
    createTask: (input: Record<string, unknown>) => harness.createTask(input),
    updateTask: (input: Record<string, unknown>) => harness.updateTask(input),
  },
}));

vi.mock('@/process/services/org/orgExecutionEngine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/process/services/org/orgExecutionEngine')>();
  return {
    ...actual,
    executeDirective: (context: Record<string, unknown>) => {
      harness.directives.push(context);
      const runStep = context.runStep as ((ctx: Record<string, unknown>) => Promise<unknown>) | undefined;
      return runStep?.({ ...context, runId: 'run-1', signal: new AbortController().signal });
    },
  };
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

// The team folder boundary is owned by the folder-boundary work; stub it here so this
// test exercises checkout routing and containment, not another phase's storage.
vi.mock('@/process/services/org/orgFolderBoundaryService', () => ({
  FOLDER_BOUND_CONVERSATION_ERROR: 'stubbed',
  orgFolderBoundaryService: {
    ensureConfiguredBoundary: vi.fn(async (teamId: string, configuredRootPath?: string | null) => ({
      teamId,
      rootPath: configuredRootPath ?? '',
      allowSubfolders: true,
      createdAt: 0,
      updatedAt: 0,
    })),
    validatePath: vi.fn(async () => ({ valid: true })),
    getBoundary: vi.fn(async () => null),
    setBoundary: vi.fn(async () => null),
    removeBoundary: vi.fn(async () => false),
  },
}));

vi.mock('@/process/services/org/orgRepoTeamService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/process/services/org/orgRepoTeamService')>();
  return {
    ...actual,
    orgRepoTeamService: {
      listRepoTeams: vi.fn(async () => structuredClone(harness.repoTeams)),
      getRepoTeam: vi.fn(async (id: string) => harness.repoTeams.find((t) => t.id === id) ?? null),
      askAcrossRepoTeams: vi.fn(async ({ targetPath }: { targetPath: string }) => {
        const owner = harness.repoTeams.find((t) => actual.isWithinCheckout(t.checkoutPath, targetPath));
        if (!owner) throw new Error(`Ask R&D failed: "${targetPath}" is outside every repo team checkout.`);
        return {
          request: '',
          routedToTeamId: owner.id,
          executionFolder: owner.checkoutPath,
          repoUrl: owner.repoUrl,
        };
      }),
    },
  };
});

import { executeOrgStateTool } from '@/process/services/org/orgStateToolExecutor';

const tmpRoots: string[] = [];

function member(id: string, name: string, role = 'specialist'): Record<string, unknown> {
  return {
    id,
    canonicalAgentId: `c-${id}`,
    name,
    role,
    status: 'idle',
    assignedTeamIds: ['team-repo-a'],
    lastActiveAt: null,
    skills: [],
  };
}

function seed(): { master: string; teamFolder: string; outsideFolder: string; checkout: string } {
  const master = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-ask-rnd-'));
  tmpRoots.push(master);
  harness.masterRoot = master;
  const teamFolder = path.join(master, 'repo-team');
  const outsideFolder = path.join(master, 'elsewhere');
  const checkout = path.join(teamFolder, 'checkout');
  fs.mkdirSync(checkout, { recursive: true });
  fs.mkdirSync(outsideFolder, { recursive: true });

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
          workspacePath: teamFolder,
          status: 'idle',
          lastActiveAt: null,
          linkedProjects: [],
          departmentCeoAgent: { ...member('head-eng', 'Eng Head', 'department_head'), assignedTeamIds: [] },
          teams: [
            {
              id: 'team-repo-a',
              name: 'Repo Team A',
              departmentId: 'dept-eng',
              parentTeamId: null,
              status: 'idle',
              lastActiveAt: null,
              workspacePath: teamFolder,
              teamLeadAgent: { ...member('lead-a', 'Lead A', 'team_lead') },
              specialistMembers: [],
            },
            {
              id: 'team-repo-b',
              name: 'Repo Team B',
              departmentId: 'dept-eng',
              parentTeamId: null,
              status: 'idle',
              lastActiveAt: null,
              workspacePath: teamFolder,
              teamLeadAgent: { ...member('lead-b', 'Lead B', 'team_lead') },
              specialistMembers: [],
            },
          ],
        },
      ],
    },
    projects: [],
    members: [member('lead-a', 'Lead A', 'team_lead')],
    activeScope: master,
  };
  return { master, teamFolder, outsideFolder, checkout };
}

function repoTeam(id: string, checkoutPath: string): OrgRepoTeam {
  return {
    id,
    name: `Repo Team ${id}`,
    departmentId: 'dept-eng',
    folder: 'repo-team',
    headAgentId: 'lead-a',
    memberIds: ['lead-a'],
    createdAt: 1,
    updatedAt: 2,
    repoUrl: `https://github.com/owner/${id}`,
    branch: '',
    subpath: null,
    checkoutPath,
    lastSyncSha: null,
    lastSyncAt: null,
  };
}

beforeEach(() => {
  harness.kv.clear();
  harness.repoTeams = [];
  harness.directives = [];
  harness.createTask.mockReset();
  harness.createTask.mockResolvedValue({ id: 'task-ask-1' });
  harness.updateTask.mockReset();
  harness.updateTask.mockResolvedValue({});
  harness.runDirective.mockReset();
  harness.runDirective.mockResolvedValue({ success: true, status: 'completed', summary: 'done', runId: 'run-1' });
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of tmpRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('ask_repo_team production route', () => {
  it('routes by target path to the owning repo team, creates a real task and dispatches in its checkout', async () => {
    const { checkout } = seed();
    harness.repoTeams = [repoTeam('team-repo-a', checkout)];

    const res = (await executeOrgStateTool(
      'ask_repo_team',
      {
        request: 'Audit the auth module',
        target_path: path.join(checkout, 'src'),
      },
      { role: 'ceo' }
    )) as { success: boolean; askRAndD: boolean; receivers: Array<Record<string, unknown>> };

    expect(res.success).toBe(true);
    expect(res.receivers).toHaveLength(1);
    expect(res.receivers[0].repoTeamId).toBe('team-repo-a');

    expect(harness.createTask).toHaveBeenCalledTimes(1);
    const taskInput = harness.createTask.mock.calls[0][0] as Record<string, unknown>;
    expect(taskInput.teamId).toBe('team-repo-a');
    expect(String(taskInput.description)).toContain('Audit the auth module');

    expect(harness.directives).toHaveLength(1);
    expect(harness.directives[0].teamId).toBe('team-repo-a');
    expect(String(harness.directives[0].folderPath).replace(/\\/g, '/')).toContain('/checkout/');
  });

  it('rejects a target path outside the receiving checkout without creating a task', async () => {
    const { checkout, outsideFolder } = seed();
    harness.repoTeams = [repoTeam('team-repo-a', checkout)];

    await expect(
      executeOrgStateTool(
        'ask_repo_team',
        {
          request: 'Audit elsewhere',
          target_path: path.join(outsideFolder, 'src'),
        },
        { role: 'ceo' }
      )
    ).rejects.toThrow(/outside every repo team checkout/);

    expect(harness.createTask).not.toHaveBeenCalled();
    expect(harness.directives).toHaveLength(0);
  });

  it('fails closed when the receiving checkout escapes its organization folder boundary', async () => {
    const { outsideFolder } = seed();
    // Checkout outside the team's authorized folder: dispatch must not happen.
    harness.repoTeams = [repoTeam('team-repo-a', outsideFolder)];

    await expect(
      executeOrgStateTool('ask_repo_team', { request: 'Audit it', repo_team_id: 'team-repo-a' }, { role: 'ceo' })
    ).rejects.toThrow(/outside its organization folder/);

    expect(harness.directives).toHaveLength(0);
  });

  it('denies dispatch when the receiving team has no authorized folder (folder-boundary dependency)', async () => {
    const { checkout } = seed();
    const teams = (harness.stored!.hierarchy.departments as Array<{ teams: Array<Record<string, unknown>> }>)[0].teams;
    delete teams[0].workspacePath;
    harness.repoTeams = [repoTeam('team-repo-a', checkout)];

    await expect(
      executeOrgStateTool('ask_repo_team', { request: 'Audit it', repo_team_id: 'team-repo-a' }, { role: 'ceo' })
    ).rejects.toThrow(/outside its organization folder/);

    expect(harness.createTask).not.toHaveBeenCalled();
    expect(harness.directives).toHaveLength(0);
  });

  it('ask_repo_teams dispatches the same request to every attached repo team', async () => {
    const { checkout } = seed();
    harness.repoTeams = [repoTeam('team-repo-a', checkout), repoTeam('team-repo-b', checkout)];
    harness.createTask.mockResolvedValueOnce({ id: 'task-a' }).mockResolvedValueOnce({ id: 'task-b' });

    const res = (await executeOrgStateTool('ask_repo_teams', { request: 'Report status' }, { role: 'ceo' })) as {
      success: boolean;
      receivers: Array<{ repoTeamId: string }>;
    };

    expect(res.success).toBe(true);
    expect(res.receivers.map((r) => r.repoTeamId)).toEqual(['team-repo-a', 'team-repo-b']);
    expect(harness.createTask).toHaveBeenCalledTimes(2);
    expect(harness.directives).toHaveLength(2);
  });

  it('reports a clear error when no repository teams are attached', async () => {
    seed();
    await expect(executeOrgStateTool('ask_repo_team', { request: 'Anything' }, { role: 'ceo' })).rejects.toThrow(
      /no repository teams are attached/
    );
  });

  it('rejects an unknown explicit repo team id', async () => {
    const { checkout } = seed();
    harness.repoTeams = [repoTeam('team-repo-a', checkout)];
    await expect(
      executeOrgStateTool('ask_repo_team', { request: 'x', repo_team_id: 'team-missing' }, { role: 'ceo' })
    ).rejects.toThrow(/is not attached/);
  });
});
