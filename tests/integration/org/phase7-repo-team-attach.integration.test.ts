/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 7: production repository-team attach (`attach_repo_team`).
 * Attaches repositories through the real production entry point and verifies
 * the two stores stay consistent: the org_teams identity and the hierarchy
 * mirror share one id, reattaching a repository reopens the same team with its
 * roster/head/checkout preserved, and Ask R&D routes requests into the
 * attached teams without any hand-seeded hierarchy.
 */

import fs from 'node:fs';
import path from 'node:path';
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
  const { join } = await import('node:path');
  // Created while the mocks load, before any service resolves its database path:
  // orgRunManager computes `getDataPath()/aionui.db` at module scope.
  harness.dataDir = mkdtempSync(join(tmpdir(), 'aionui-phase7-attach-'));
  return { ...original, getDataPath: () => harness.dataDir };
});

vi.mock('@/process/services/database/drivers/BetterSqlite3Driver', async () => {
  const { createTestDatabase } = await import('../../unit/pipeline/testDbHelper');
  const TestDriver = function (dbPath: string) {
    return createTestDatabase(dbPath);
  } as unknown as typeof import('@/process/services/database/drivers/BetterSqlite3Driver').BetterSqlite3Driver;
  return { BetterSqlite3Driver: TestDriver };
});

/**
 * The dispatch step is overridden only while a test opts in; the default and the
 * captured `real` both route to the production implementation.
 */
const stepOverride = vi.hoisted(() => ({
  current: undefined as undefined | ((params: unknown) => Promise<unknown>),
  real: undefined as undefined | ((params: unknown) => Promise<unknown>),
}));

vi.mock('@process/services/org/orgExecutionService', async (importOriginal) => {
  const original = await importOriginal<typeof import('@process/services/org/orgExecutionService')>();
  const real = original.runOrgDirectiveStep as unknown as (params: unknown) => Promise<unknown>;
  stepOverride.real = real;
  return {
    ...original,
    runOrgDirectiveStep: (params: unknown) => (stepOverride.current ? stepOverride.current(params) : real(params)),
  };
});

import { executeOrgStateTool } from '@process/services/org/orgStateToolExecutor';
import { orgRepoTeamService } from '@process/services/org/orgRepoTeamService';
import { orgStorageService } from '@process/services/org/orgStorageService';
import { orgTaskService } from '@process/services/org/orgTaskService';
import { resetMasterRoot, setMasterRootForTesting } from '@process/services/org/orgScope';
import { migration_v42 } from '@process/services/database/migrations/migrationsV42';
import { migration_v43 } from '@process/services/database/migrations/migrationsV43';
import { migration_v47 } from '@process/services/database/migrations/migrationsV47';
import type { OrgAgentMember } from '@/types/organization';

function orgMember(id: string, name: string, role: string): OrgAgentMember {
  return {
    id,
    canonicalAgentId: `canonical-${id}`,
    name,
    role,
    assignedTeamIds: [],
    lastActiveAt: null,
    status: 'idle',
  };
}

const CEO = { agentId: 'ceo', role: 'ceo' };
const DEPT_ID = 'dept-rd';
const ALPHA_URL = 'https://github.com/acme/alpha';
const BETA_URL = 'https://github.com/acme/beta';

let workspace = '';
let teamFolder = '';
let checkoutAlpha = '';
let checkoutBeta = '';
let specialistId = '';
const evidence: Record<string, unknown> = {};

async function attachRepo(repoUrl: string, name: string, checkoutPath: string, extra: Record<string, unknown> = {}) {
  return (await executeOrgStateTool(
    'attach_repo_team',
    {
      repo_url: repoUrl,
      department_id: DEPT_ID,
      name,
      folder: teamFolder,
      checkout_path: checkoutPath,
      ...extra,
    },
    CEO
  )) as {
    success: boolean;
    repoTeamId: string;
    hierarchyTeamId: string;
    reattached: boolean;
    memberIds: string[];
    checkoutPath: string;
  };
}

async function storedHierarchy() {
  const raw = await orgStorageService.loadData('aionui:org-hierarchy');
  return (raw ? JSON.parse(raw) : null) as {
    departments: Array<{ id: string; teams: Array<Record<string, unknown>> }>;
  } | null;
}

function departmentTeams(hierarchy: Awaited<ReturnType<typeof storedHierarchy>>) {
  return hierarchy?.departments.find((d) => d.id === DEPT_ID)?.teams ?? [];
}

beforeAll(async () => {
  workspace = path.join(harness.dataDir, 'workspace');
  teamFolder = path.join(workspace, 'repos');
  checkoutAlpha = path.join(teamFolder, 'alpha');
  checkoutBeta = path.join(teamFolder, 'beta');
  fs.mkdirSync(checkoutAlpha, { recursive: true });
  fs.mkdirSync(checkoutBeta, { recursive: true });
  setMasterRootForTesting(workspace);

  const driver = await orgStorageService.getDriver();
  await migration_v42.up(driver);
  await migration_v43.up(driver);
  await migration_v47.up(driver);

  // Written through the production store path: the bundle seeds the hierarchy
  // blob AND org_departments (org_teams.department_id is a foreign key to it).
  await orgStorageService.saveFullBundle({
    hierarchy: {
      rootCeo: {
        id: 'root',
        name: 'CEO',
        parentId: null,
        ceoAgent: orgMember('ceo', 'CEO', 'ceo'),
        lastActiveAt: null,
        status: 'idle',
        workspacePath: workspace,
      },
      departments: [
        {
          id: DEPT_ID,
          name: 'R&D',
          parentDepartmentId: null,
          departmentCeoAgent: orgMember('rd-head', 'R&D Head', 'department_head'),
          teams: [],
          linkedProjects: [],
          lastActiveAt: null,
          status: 'idle',
          workspacePath: teamFolder,
        },
      ],
      lastUpdated: Date.now(),
    },
    projects: [],
    members: [],
    teams: [],
    cronJobs: [],
  });

  const hired = (await executeOrgStateTool('hire_member', { name: 'Ada Repo', role: 'specialist' }, CEO)) as {
    id: string;
  };
  specialistId = hired.id;
});

afterAll(async () => {
  stepOverride.current = undefined;
  resetMasterRoot();
  try {
    (await orgStorageService.getDriver()).close();
  } catch {
    // Driver already closed.
  }
  try {
    fs.rmSync(harness.dataDir, { recursive: true, force: true });
  } catch {
    // Windows may still hold a lock on the scratch database briefly.
  }
});

describe('attach_repo_team production route', () => {
  it('attaches a repository as one persistent team mirrored into the hierarchy with the same id', async () => {
    const res = await attachRepo(ALPHA_URL + '.git', 'Alpha Team', checkoutAlpha, {
      specialist_member_ids: [specialistId],
    });

    expect(res.success).toBe(true);
    expect(res.reattached).toBe(false);
    expect(res.hierarchyTeamId).toBe(res.repoTeamId);

    const stored = await orgRepoTeamService.getRepoTeam(res.repoTeamId);
    expect(stored?.repoUrl).toBe(ALPHA_URL);
    expect(stored?.checkoutPath).toBe(checkoutAlpha);
    expect(stored?.memberIds).toContain(specialistId);

    const teams = departmentTeams(await storedHierarchy());
    const node = teams.find((t) => t.id === res.repoTeamId) as
      | { workspacePath: string; specialistMembers: Array<{ id: string }> }
      | undefined;
    expect(node).toBeDefined();
    expect(node?.workspacePath).toBe(teamFolder);
    expect(node?.specialistMembers.map((m) => m.id)).toContain(specialistId);

    evidence.attachTwoStores = {
      repoTeamId: res.repoTeamId,
      checkout: stored?.checkoutPath,
      roster: stored?.memberIds,
    };
  });

  it('reattaches the same repository without duplicating the team and preserves roster and checkout', async () => {
    const first = await attachRepo(ALPHA_URL, 'Alpha Team', checkoutAlpha, {
      specialist_member_ids: [specialistId],
    });
    const again = await attachRepo(ALPHA_URL + '/', 'Alpha Renamed', checkoutAlpha);

    expect(again.reattached).toBe(true);
    expect(again.repoTeamId).toBe(first.repoTeamId);

    const driver = await orgStorageService.getDriver();
    const rows = (
      driver.prepare('SELECT id FROM org_teams WHERE repo_url = ?').all(ALPHA_URL) as Array<{ id: string }>
    ).map((row) => row.id);
    expect(rows).toEqual([first.repoTeamId]);

    const stored = await orgRepoTeamService.getRepoTeam(first.repoTeamId);
    expect(stored?.name).toBe('Alpha Renamed');
    expect(stored?.checkoutPath).toBe(checkoutAlpha);
    expect(stored?.memberIds).toContain(specialistId);

    const matches = departmentTeams(await storedHierarchy()).filter((t) => t.id === first.repoTeamId);
    expect(matches).toHaveLength(1);
    expect((matches[0] as { specialistMembers: Array<{ id: string }> }).specialistMembers.map((m) => m.id)).toContain(
      specialistId
    );

    evidence.reattach = { repoTeamId: first.repoTeamId, rows, roster: stored?.memberIds, name: stored?.name };
  });

  it('rejects a checkout outside the team folder without writing either store', async () => {
    await expect(
      attachRepo('https://github.com/acme/gamma', 'Gamma Team', path.join(workspace, 'elsewhere'))
    ).rejects.toThrow(/outside the team folder/);

    const driver = await orgStorageService.getDriver();
    const count = (
      driver.prepare('SELECT COUNT(*) AS n FROM org_teams WHERE repo_url = ?').get('https://github.com/acme/gamma') as {
        n: number;
      }
    ).n;
    expect(count).toBe(0);
    expect((await storedHierarchy())?.departments[0].teams.some((t) => t.name === 'Gamma Team')).toBe(false);
  });

  it('rejects unknown head and specialist members before touching storage', async () => {
    await expect(
      attachRepo('https://github.com/acme/delta', 'Delta Team', checkoutAlpha, { head_agent_id: 'ghost-head' })
    ).rejects.toThrow(/Head member "ghost-head" not found/);
    await expect(
      attachRepo('https://github.com/acme/delta', 'Delta Team', checkoutAlpha, {
        specialist_member_ids: ['ghost-member'],
      })
    ).rejects.toThrow(/Specialist members not found: ghost-member/);

    const driver = await orgStorageService.getDriver();
    const count = (
      driver.prepare('SELECT COUNT(*) AS n FROM org_teams WHERE repo_url = ?').get('https://github.com/acme/delta') as {
        n: number;
      }
    ).n;
    expect(count).toBe(0);
  });

  it('denies a department head attaching outside its own department', async () => {
    await expect(
      executeOrgStateTool(
        'attach_repo_team',
        {
          repo_url: 'https://github.com/acme/epsilon',
          department_id: DEPT_ID,
          name: 'Epsilon Team',
          folder: teamFolder,
          checkout_path: checkoutAlpha,
        },
        { agentId: 'other-head', role: 'department_head', deptId: 'dept-other' }
      )
    ).rejects.toThrow(/Access denied/);
  });

  it('makes attached teams routable: Ask R&D creates one real task per team in its own checkout', async () => {
    const alpha = await attachRepo(ALPHA_URL, 'Alpha Team', checkoutAlpha, {
      specialist_member_ids: [specialistId],
    });
    const beta = await attachRepo(BETA_URL, 'Beta Team', checkoutBeta);

    stepOverride.current = async () => ({ success: true, runId: 'run-stub' });
    let asked: { success: boolean; receivers: Array<{ repoTeamId: string; checkoutPath: string }> };
    try {
      asked = (await executeOrgStateTool('ask_repo_teams', { request: 'Report status' }, CEO)) as typeof asked;
    } finally {
      stepOverride.current = undefined;
    }

    expect(asked.success).toBe(true);
    expect(asked.receivers.map((r) => r.repoTeamId).toSorted()).toEqual([alpha.repoTeamId, beta.repoTeamId].toSorted());
    expect(asked.receivers.map((r) => r.checkoutPath).toSorted()).toEqual([checkoutAlpha, checkoutBeta].toSorted());

    const tasks = await orgTaskService.listTasks({});
    const taskTeamIds = tasks.tasks.map((t) => t.teamId).toSorted();
    expect(taskTeamIds).toEqual([alpha.repoTeamId, beta.repoTeamId].toSorted());

    evidence.askAfterAttach = {
      receivers: asked.receivers,
      tasks: tasks.tasks.map((t) => ({ id: t.id, teamId: t.teamId, title: t.title })),
    };
    console.log('[phase7 repo-team attach evidence]', JSON.stringify(evidence));
  });
});
