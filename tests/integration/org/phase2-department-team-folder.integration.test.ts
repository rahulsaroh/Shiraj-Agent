/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  _setVerifiedConfinementBackendsForTests,
  ORG_SESSION_BACKEND_ID,
  orgFolderBoundaryService,
} from '@process/services/org/orgFolderBoundaryService';
import { CONFINED_BACKEND_ID } from '@process/services/org/confined/verification';
import { resetMasterRoot, setMasterRootForTesting } from '@process/services/org/orgScope';
import { handleOrgToolRequest } from '@process/resources/builtinMcp/orgBridgeServer';
import { executeOrgStateTool } from '@process/services/org/orgStateToolExecutor';
import { orgStorageService } from '@process/services/org/orgStorageService';
import { orgRunManager } from '@process/services/org/orgRunManager';
import { orgTaskService } from '@process/services/org/orgTaskService';
import { migration_v42 } from '@process/services/database/migrations/migrationsV42';
import { migration_v43 } from '@process/services/database/migrations/migrationsV43';
import { migration_v47 } from '@process/services/database/migrations/migrationsV47';

vi.mock('@/process/services/database/drivers/BetterSqlite3Driver', async () => {
  const { createTestDatabase } = await import('../../unit/pipeline/testDbHelper');
  const TestDriver = function (dbPath: string) {
    return createTestDatabase(dbPath);
  } as unknown as typeof import('@/process/services/database/drivers/BetterSqlite3Driver').BetterSqlite3Driver;
  return { BetterSqlite3Driver: TestDriver };
});

vi.mock('@process/services/org/confined/teamBackend', () => ({
  withTeamBackend: async (_scope: unknown, _workspace: string, work: () => Promise<unknown>) => work(),
}));

vi.mock('@process/utils', async (importOriginal) => {
  const original = await importOriginal<typeof import('@process/utils')>();
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dataPath = mkdtempSync(join(tmpdir(), 'aionui-phase2-'));
  return { ...original, getDataPath: () => dataPath };
});

import { getDataPath } from '@process/utils';

const workspace = getDataPath();
const inside = path.join(workspace, 'billing');
const outside = path.join(workspace, 'outside');
const teamId = 'team-billing';
const deptId = 'dept-revenue';
const title = 'Write the revenue runbook';
const head = { id: 'billing-head', name: 'Billing Head', role: 'team_lead', status: 'idle' };
const builtinMcpScript = path.resolve(process.cwd(), 'packages/desktop/src/process/utils/builtin-mcp-org.js');
const builtMcpScript = path.resolve(process.cwd(), 'out/main/builtin-mcp-org.js');
let stagedBuiltinMcpScript = false;

function cleanupStagedBuiltinMcpScript(): void {
  if (stagedBuiltinMcpScript && fs.existsSync(builtinMcpScript)) {
    fs.unlinkSync(builtinMcpScript);
    stagedBuiltinMcpScript = false;
  }
}

async function dispatch(teamFolder: string, direct = false) {
  await orgStorageService.saveData(
    'aionui:org-hierarchy',
    JSON.stringify({
      rootCeo: { id: 'root', ceoAgent: { id: 'ceo', name: 'CEO', role: 'ceo' }, workspacePath: workspace },
      departments: [
        {
          id: deptId,
          name: 'Revenue',
          departmentCeoAgent: { id: 'revenue-head', name: 'Revenue Head', role: 'department_head' },
          teams: [
            {
              id: teamId,
              departmentId: deptId,
              name: 'Billing',
              workspacePath: teamFolder,
              teamLeadAgent: head,
              specialistMembers: [],
              status: 'idle',
            },
          ],
        },
      ],
    })
  );
  return (await executeOrgStateTool(
    'assign_task',
    { text: title, ...(direct ? { team_id: teamId } : { department_id: deptId }) },
    direct ? { agentId: 'ceo', role: 'ceo' } : { agentId: 'revenue-head', role: 'department_head', deptId }
  )) as { success: boolean; error: string; target: string; orgTaskId: string; runId: string };
}

beforeAll(async () => {
  // Source-based Vitest resolves the script beside initStorage.ts, whereas the
  // normal app resolves it beside out/main/main.js. Stage the built artifact
  // only when the source-runtime path is absent, and remove only our own copy.
  if (!fs.existsSync(builtinMcpScript)) {
    if (!fs.existsSync(builtMcpScript)) {
      execFileSync(process.execPath, [path.resolve(process.cwd(), 'scripts/build-mcp-servers.js')], {
        stdio: 'inherit',
      });
    }
    if (!fs.existsSync(builtMcpScript)) {
      throw new Error('Build the built-in MCP servers before running this integration test.');
    }
    fs.copyFileSync(builtMcpScript, builtinMcpScript);
    stagedBuiltinMcpScript = true;
  }

  try {
    fs.mkdirSync(inside);
    fs.mkdirSync(outside);
    setMasterRootForTesting(workspace);
    // These tests cover assignment bookkeeping and the team bridge, not the dispatch
    // eligibility gate (which refuses unconfined backends, see the AionCore probe).
    // Declaring the backend verified here keeps the run-recording path under test.
    _setVerifiedConfinementBackendsForTests([ORG_SESSION_BACKEND_ID, CONFINED_BACKEND_ID]);
    // This scratch database starts from initSchema's legacy baseline. Apply the
    // Organization migrations required by the real assignment route, including
    // repo-team columns queried by orgRepoTeamService. Migrations V44–V46 are
    // unrelated to this fixture and depend on their own legacy tables.
    const driver = await orgStorageService.getDriver();
    await migration_v42.up(driver);
    await migration_v43.up(driver);
    await migration_v47.up(driver);
    await orgFolderBoundaryService.setBoundary(teamId, inside);
  } catch (error) {
    cleanupStagedBuiltinMcpScript();
    throw error;
  }
});

afterAll(async () => {
  try {
    resetMasterRoot();
    _setVerifiedConfinementBackendsForTests([]);
    (await orgStorageService.getDriver()).close();
    // Leave the isolated directory for reviewing the persisted evidence.
  } finally {
    cleanupStagedBuiltinMcpScript();
  }
});

describe('production Organization assignment preflight', () => {
  it('rejects an outside-folder assignment before creating a task or run', async () => {
    const before = await orgTaskService.listTasks({ teamId });
    let rejection = '';
    try {
      await dispatch(outside);
    } catch (error) {
      rejection = error instanceof Error ? error.message : String(error);
    }
    const after = await orgTaskService.listTasks({ teamId });
    console.log(
      '[department assignment preflight]',
      JSON.stringify({
        rejection,
        before: before.total,
        after: after.total,
        boundary: await orgFolderBoundaryService.getBoundary(teamId),
      })
    );
    expect(rejection).toContain('outside team folder boundary');
    expect(after.total).toBe(before.total);
  });

  it('records separate IDs for duplicate titles and records the real backend failure', async () => {
    await orgFolderBoundaryService.removeBoundary(teamId);
    const department = await dispatch(inside);
    const ceo = await dispatch(inside, true);
    const boundary = await orgFolderBoundaryService.getBoundary(teamId);
    const departmentTask = await orgTaskService.getTask(department.orgTaskId);
    const ceoTask = await orgTaskService.getTask(ceo.orgTaskId);
    const departmentRun = await orgRunManager.getRun(department.runId);
    const ceoRun = await orgRunManager.getRun(ceo.runId);
    console.log(
      '[department and CEO assignments]',
      JSON.stringify({
        department,
        ceo,
        departmentTaskStatus: departmentTask?.status,
        ceoTaskStatus: ceoTask?.status,
        departmentRun,
        ceoRun,
        boundary,
      })
    );
    expect(department.orgTaskId).not.toBe(ceo.orgTaskId);
    expect(boundary).toMatchObject({ teamId, rootPath: inside });
    expect(department.error).toContain('Organization backend port is unavailable');
    expect(ceo.error).toContain('Organization backend port is unavailable');
    expect(departmentRun).toMatchObject({ status: 'failed', teamId });
    expect(ceoRun).toMatchObject({ status: 'failed', teamId });
  });
});

describe('main-process Organization file tools', () => {
  it('creates a real inside file and rejects outside reads, writes, and shell use through the team bridge', async () => {
    const boundary = await orgFolderBoundaryService.getBoundary(teamId);
    if (!boundary) throw new Error('The fixture has no boundary');
    const accepted = path.join(inside, 'runbook.md');
    const rejected = path.join(outside, 'runbook.md');
    const existingOutside = path.join(outside, 'existing.md');
    fs.writeFileSync(existingOutside, 'outside fixture');
    const insideWrite = await handleOrgToolRequest({
      tool: 'write_file',
      args: { path: accepted, content: '# Revenue Runbook\n' },
      role: 'team_lead',
      teamId,
      deptWorkspacePath: boundary.rootPath,
      approvalPolicy: 'full_auto',
    });
    const insideRead = await handleOrgToolRequest({
      tool: 'read_file',
      args: { path: accepted },
      role: 'team_lead',
      teamId,
      deptWorkspacePath: boundary.rootPath,
    });
    const outsideWrite = await handleOrgToolRequest({
      tool: 'write_file',
      args: { path: rejected, content: 'outside' },
      role: 'team_lead',
      teamId,
      deptWorkspacePath: boundary.rootPath,
    });
    const outsideRead = await handleOrgToolRequest({
      tool: 'read_file',
      args: { path: existingOutside },
      role: 'team_lead',
      teamId,
      deptWorkspacePath: boundary.rootPath,
    });
    const shell = await handleOrgToolRequest({
      tool: 'run_shell',
      args: { command: 'echo should-not-run' },
      role: 'team_lead',
      teamId,
      deptWorkspacePath: boundary.rootPath,
    });
    const escapedSessionWrite = await handleOrgToolRequest({
      tool: 'write_file',
      args: { path: path.join(outside, 'wrong-root.md'), content: 'must not write' },
      role: 'team_lead',
      teamId,
      deptWorkspacePath: outside,
      approvalPolicy: 'full_auto',
    });
    console.log(
      '[team bridge tools]',
      JSON.stringify({
        teamId,
        boundary,
        accepted,
        insideWrite,
        insideRead,
        rejected,
        outsideWrite,
        outsideRead,
        shell,
        escapedSessionWrite,
        outsideExists: fs.existsSync(rejected),
        escapedSessionFileExists: fs.existsSync(path.join(outside, 'wrong-root.md')),
      })
    );
    expect(insideWrite.success).toBe(true);
    expect(insideRead).toMatchObject({
      success: true,
      result: { success: true, content: expect.stringContaining('# Revenue Runbook') },
    });
    expect(outsideWrite.error).toContain('outside the project folder');
    expect(outsideRead.error).toContain('outside the project folder');
    expect(shell.error).toContain('Shell execution is disabled for folder-bound team sessions');
    expect(escapedSessionWrite.error).toContain('outside team folder boundary');
    expect(fs.existsSync(rejected)).toBe(false);
    expect(fs.existsSync(path.join(outside, 'wrong-root.md'))).toBe(false);
  });
});
