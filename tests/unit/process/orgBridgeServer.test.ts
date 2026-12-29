/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  startOrgBridgeServer,
  stopOrgBridgeServer,
  setOrgToolExecutor,
  handleOrgToolRequest,
} from '@/process/resources/builtinMcp/orgBridgeServer';
import { callBridgeTool } from '@/process/resources/builtinMcp/orgServerBridge';
import { setMasterRootForTesting, resetMasterRoot } from '@/process/services/org/orgScope';
import { setOrgBashApprovalBroker } from '@/process/services/org/orgExecution';
import { orgStorageService } from '@/process/services/org/orgStorageService';
import { createInMemoryTestDb } from '../pipeline/testDbHelper';

describe('orgBridgeServer & Tool Protocol (Step 1 & Step 2)', () => {
  let tempBase: string;
  let masterRoot: string;

  beforeEach(() => {
    tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'org-bridge-test-'));
    masterRoot = path.join(tempBase, 'company-hq');
    fs.mkdirSync(masterRoot, { recursive: true });
    setMasterRootForTesting(masterRoot);
  });

  afterEach(async () => {
    await stopOrgBridgeServer();
    setOrgToolExecutor(null);
    setOrgBashApprovalBroker(null);
    resetMasterRoot();
    try {
      fs.rmSync(tempBase, { recursive: true, force: true });
    } catch {}
  });

  it('starts bridge server and accepts authenticated tool requests', async () => {
    const { port, token } = await startOrgBridgeServer();
    expect(port).toBeGreaterThan(0);
    expect(token).toBeDefined();

    // Create a mock flutter project inside masterRoot
    const flutterDir = path.join(masterRoot, 'app1');
    fs.mkdirSync(flutterDir, { recursive: true });
    fs.writeFileSync(path.join(flutterDir, 'pubspec.yaml'), 'name: app1');

    const res = await fetch(`http://127.0.0.1:${port}/api/org-tool`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        tool: 'scan_folder',
        args: { path: masterRoot },
        role: 'ceo',
      }),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.success).toBe(true);
    expect(data.result).toBeDefined();
    expect(data.result.children?.some((c: any) => c.name === 'app1')).toBe(true);
  });

  it('opens the HTTP response while the department move is still awaiting the desktop', async () => {
    let finish: () => void = () => {};
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    setOrgToolExecutor(async () => {
      await waiting;
      return { success: true, moved: true };
    });
    const { port, token } = await startOrgBridgeServer();

    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/org-tool`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool: 'move_department',
          args: { departmentId: 'dept', folder: masterRoot },
          role: 'ceo',
        }),
        signal: AbortSignal.timeout(2000),
      });
      expect(response.ok).toBe(true);
      finish();
      await expect(response.json()).resolves.toMatchObject({ success: true, result: { moved: true } });
    } finally {
      finish();
    }
  });

  it('rejects requests with invalid or missing authorization token', async () => {
    const { port } = await startOrgBridgeServer();

    const res = await fetch(`http://127.0.0.1:${port}/api/org-tool`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid-token-xyz',
      },
      body: JSON.stringify({
        tool: 'list_org',
        args: {},
      }),
    });

    expect(res.status).toBe(403);
  });

  it('enforces role boundaries: Department Head cannot create departments but CAN hire members', async () => {
    const resDept = await handleOrgToolRequest({
      tool: 'create_department',
      args: { name: 'Illegal Dept', folder: path.join(masterRoot, 'dept') },
      role: 'department_head',
    });
    expect(resDept.success).toBe(false);
    expect(resDept.error).toMatch(/Department Head role is not permitted/);

    // Department Head CAN hire members within their department (but needs dept scope)
    const resHire = await handleOrgToolRequest({
      tool: 'hire_member',
      args: { name: 'Illegal Member', role: 'specialist' },
      role: 'department_head',
    });
    // Without deptId/deptWorkspacePath, should fail with scope error
    expect(resHire.success).toBe(false);
    expect(resHire.error).toMatch(/cannot hire members without a bound department scope/);
  });

  it('enforces role boundaries: Project Head can only assign_task and get_status', async () => {
    const resCreate = await handleOrgToolRequest({
      tool: 'create_project',
      args: { departmentId: 'd1', name: 'p1', folder: masterRoot },
      role: 'project_head',
    });
    expect(resCreate.success).toBe(false);
    expect(resCreate.error).toMatch(/Project Head role is not permitted/);
  });

  it('denies further delegation for background workers at the bridge', async () => {
    for (const tool of ['assign_task', 'assign_parallel_tasks']) {
      const res = await handleOrgToolRequest({
        tool,
        args: { projectId: 'p1', text: 'Nested subteam' },
        role: 'member',
        agentId: 'worker-1',
        workerProfile: 'worker',
      });
      expect(res).toEqual({
        success: false,
        error: 'A background worker cannot delegate further: subteams are the last level of delegation.',
      });
    }

    // The same request without the worker identity is not rejected by the worker gate.
    const coordinator = await handleOrgToolRequest({
      tool: 'assign_task',
      args: { projectId: 'p1', text: 'Coordinator spawn' },
      role: 'member',
      agentId: 'coordinator-1',
    });
    expect(coordinator.error ?? '').not.toMatch(/cannot delegate further/);
  });

  it('forwards the worker identity from the session env and denies redelegation end-to-end', async () => {
    const { port, token } = await startOrgBridgeServer();
    process.env.AIONUI_ORG_BRIDGE_PORT = port;
    process.env.AIONUI_ORG_BRIDGE_TOKEN = token;
    process.env.AIONUI_ORG_WORKER_PROFILE = 'worker';
    try {
      const res = await callBridgeTool('assign_task', { projectId: 'p1', text: 'Nested subteam' });
      expect(res).toEqual({
        success: false,
        error: 'A background worker cannot delegate further: subteams are the last level of delegation.',
      });
    } finally {
      delete process.env.AIONUI_ORG_WORKER_PROFILE;
    }

    // Without the worker identity the same call is not rejected by the worker gate.
    const coordinator = await callBridgeTool('assign_task', { projectId: 'p1', text: 'Coordinator spawn' });
    expect(coordinator.error ?? '').not.toMatch(/cannot delegate further/);
  });

  it('enforces role boundaries: Team Lead has recruiting powers within own department', async () => {
    const deptFolder = path.join(masterRoot, 'engineering');
    fs.mkdirSync(deptFolder, { recursive: true });

    // Team Lead cannot create_project outside its own department
    const resCreate = await handleOrgToolRequest({
      tool: 'create_project',
      args: { departmentId: 'other-dept', name: 'MyProject', folder: path.join(deptFolder, 'myproj') },
      role: 'team_lead',
      deptId: 'd1',
      deptWorkspacePath: deptFolder,
    });
    expect(resCreate.success).toBe(false);
    expect(resCreate.error).toMatch(/can only create projects in its own department/);

    // Team Lead without dept scope cannot hire
    const resHireNoScope = await handleOrgToolRequest({
      tool: 'hire_member',
      args: { name: 'New Member', role: 'specialist' },
      role: 'team_lead',
    });
    expect(resHireNoScope.success).toBe(false);
    expect(resHireNoScope.error).toMatch(/cannot hire members without a bound department scope/);

    // Team Lead with dept scope can hire
    const resHire = await handleOrgToolRequest({
      tool: 'hire_member',
      args: { name: 'New Member', role: 'specialist' },
      role: 'team_lead',
      deptId: 'd1',
      deptWorkspacePath: deptFolder,
    });
    // This will fail because no tool executor is set up, but should pass role check
    // The error will be from the tool executor, not the role check
    if (!resHire.success) {
      // Either executor error or success - role check should pass
      expect(resHire.error).not.toMatch(/Access denied.*team_lead.*not permitted/);
    }

    // Team Lead cannot create_department
    const resDept = await handleOrgToolRequest({
      tool: 'create_department',
      args: { name: 'Illegal Dept', folder: path.join(masterRoot, 'dept') },
      role: 'team_lead',
      deptId: 'd1',
      deptWorkspacePath: deptFolder,
    });
    expect(resDept.success).toBe(false);
    expect(resDept.error).toMatch(/Only the Root CEO can do this/);

    // Team Lead CAN scan_folder within its department scope (same as Department Head)
    const scanDir = path.join(deptFolder, 'subapp');
    fs.mkdirSync(scanDir, { recursive: true });
    const resScan = await handleOrgToolRequest({
      tool: 'scan_folder',
      args: { path: scanDir },
      role: 'team_lead',
      deptId: 'd1',
      deptWorkspacePath: deptFolder,
    });
    expect(resScan.success).toBe(true);

    // Team Lead scan_folder outside scope is denied
    const outsideFolder = path.join(tempBase, 'outside');
    fs.mkdirSync(outsideFolder, { recursive: true });
    const resScanOutside = await handleOrgToolRequest({
      tool: 'scan_folder',
      args: { path: outsideFolder },
      role: 'team_lead',
      deptId: 'd1',
      deptWorkspacePath: deptFolder,
    });
    expect(resScanOutside.success).toBe(false);
    expect(resScanOutside.error).toMatch(/outside authorized boundary/i);
  });

  it('forwards custom tool executions to registered tool executor', async () => {
    setOrgToolExecutor(async (tool, args) => {
      if (tool === 'create_department') {
        return { id: 'dept-123', name: args.name, folder: args.folder };
      }
      return null;
    });

    const validFolder = path.join(masterRoot, 'marketing');
    fs.mkdirSync(validFolder, { recursive: true });

    const res = await handleOrgToolRequest({
      tool: 'create_department',
      args: { name: 'Marketing', folder: validFolder },
      role: 'ceo',
    });

    expect(res.success).toBe(true);
    expect(res.result.id).toBe('dept-123');
    expect(res.result.name).toBe('Marketing');
  });

  it('fails closed for external department authorization before Organization data is initialized', async () => {
    // R2 contract: org-state tools execute in the main process against
    // SQLite. The former renderer window-picker approval ("No active
    // application window") no longer exists; without an initialized
    // Organization bundle the executor must refuse rather than guess.
    // Inject a deterministic empty DB: the singleton otherwise reads the
    // shared developer database, whose state depends on prior local runs.
    const { orgStorageService } = await import('@/process/services/org/orgStorageService');
    (orgStorageService as unknown as { driver: unknown }).driver = createInMemoryTestDb();
    const outsideFolder = path.join(tempBase, 'outside_marketing');
    fs.mkdirSync(outsideFolder, { recursive: true });

    const res = await handleOrgToolRequest({
      tool: 'create_department',
      args: { name: 'Marketing', folder: outsideFolder },
      role: 'ceo',
    });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/not initialized in SQLite/);
  });

  it.each(['ceo', 'department_head', 'team_lead', 'project_head'] as const)(
    '%s can run shell commands in its workspace when policy allows',
    async (role) => {
      const workspace = path.join(masterRoot, 'app1');
      fs.mkdirSync(workspace, { recursive: true });
      const response = await handleOrgToolRequest({
        tool: 'run_shell',
        args: { command: 'echo org-shell-ok' },
        role,
        approvalPolicy: 'full_auto',
        ...(role === 'ceo' ? {} : { deptWorkspacePath: workspace }),
      });
      expect(response.success).toBe(true);
      expect(response.result).toMatchObject({ stdout: expect.stringContaining('org-shell-ok') });
    }
  );

  it('honors saved YOLO for Root CEO shell commands under the default project policy', async () => {
    const savedMode = vi.spyOn(orgStorageService, 'loadData').mockResolvedValue('"yolo"');
    try {
      await startOrgBridgeServer();
      const response = await handleOrgToolRequest({
        tool: 'run_shell',
        args: { command: 'echo org-yolo-ok' },
        role: 'ceo',
      });
      expect(response.success).toBe(true);
      expect(response.result).toMatchObject({ stdout: expect.stringContaining('org-yolo-ok') });
    } finally {
      savedMode.mockRestore();
    }
  });

  it('Root CEO can read, list, and write files bounded to its assigned folder', async () => {
    const appDir = path.join(masterRoot, 'app1');
    fs.mkdirSync(appDir, { recursive: true });
    const filePath = path.join(appDir, 'x.txt');

    const writeRes = await handleOrgToolRequest({
      tool: 'write_file',
      args: { path: filePath, content: 'ceo-edit' },
      role: 'ceo',
      deptWorkspacePath: appDir,
      approvalPolicy: 'full_auto',
    });
    expect(writeRes.success).toBe(true);

    const readRes = await handleOrgToolRequest({
      tool: 'read_file',
      args: { path: filePath },
      role: 'ceo',
      deptWorkspacePath: appDir,
      approvalPolicy: 'full_auto',
    });
    expect(readRes.success).toBe(true);
    expect(readRes.result.content).toBe('ceo-edit');

    const escapeRes = await handleOrgToolRequest({
      tool: 'write_file',
      args: { path: path.join(appDir, '..', 'escape.txt'), content: 'nope' },
      role: 'ceo',
      deptWorkspacePath: appDir,
      approvalPolicy: 'full_auto',
    });
    expect(escapeRes.success).toBe(false);
  });

  it('Project Head can list_dir inside its folder', async () => {
    const appDir = path.join(masterRoot, 'app1');
    fs.mkdirSync(appDir, { recursive: true });
    fs.writeFileSync(path.join(appDir, 'hello.txt'), 'hi');

    const res = await handleOrgToolRequest({
      tool: 'list_dir',
      args: { path: appDir },
      role: 'project_head',
      projectId: 'p1',
      projectFolder: appDir,
      approvalPolicy: 'auto_edit',
    });
    expect(res.success).toBe(true);
    const parsed = JSON.parse(res.result.content);
    expect(parsed.some((e: any) => e.name === 'hello.txt')).toBe(true);
  });

  it('Project Head write_file is jailed to its folder (rejects .. escape)', async () => {
    setOrgBashApprovalBroker(async () => 'deny');
    const appDir = path.join(masterRoot, 'app1');
    fs.mkdirSync(appDir, { recursive: true });

    const res = await handleOrgToolRequest({
      tool: 'write_file',
      args: { path: path.join(appDir, '..', 'escape.txt'), content: 'x' },
      role: 'project_head',
      projectId: 'p1',
      projectFolder: appDir,
      approvalPolicy: 'full_auto',
    });
    expect(res.success).toBe(false);
  });

  it('Team Lead has file execution tools (Aion CLI parity) jailed to workspace', async () => {
    const deptFolder = path.join(masterRoot, 'engineering');
    fs.mkdirSync(deptFolder, { recursive: true });
    const targetFile = path.join(deptFolder, 'config.json');

    // Write file as team_lead
    const writeRes = await handleOrgToolRequest({
      tool: 'write_file',
      args: { path: targetFile, content: '{"status":"ok"}' },
      role: 'team_lead',
      deptId: 'd1',
      deptWorkspacePath: deptFolder,
      approvalPolicy: 'full_auto',
    });
    expect(writeRes.success).toBe(true);

    // Read file as team_lead
    const readRes = await handleOrgToolRequest({
      tool: 'read_file',
      args: { path: targetFile },
      role: 'team_lead',
      deptId: 'd1',
      deptWorkspacePath: deptFolder,
      approvalPolicy: 'full_auto',
    });
    expect(readRes.success).toBe(true);
    expect(readRes.result.content).toBe('{"status":"ok"}');

    // List dir as team_lead
    const listRes = await handleOrgToolRequest({
      tool: 'list_dir',
      args: { path: deptFolder },
      role: 'team_lead',
      deptId: 'd1',
      deptWorkspacePath: deptFolder,
      approvalPolicy: 'full_auto',
    });
    expect(listRes.success).toBe(true);
  });

  it('Department Head can attach a GitHub repo as trusted knowledge onto a teammate (or inspect without target)', async () => {
    const { knowledgeRepoService } = await import('@/process/services/knowledgeRepo/knowledgeRepoService');
    const originalDataDir = knowledgeRepoService.dataDir;
    knowledgeRepoService.dataDir = path.join(tempBase, 'k-cache');
    await knowledgeRepoService.reload();

    // Create a local bare git repository fixture containing AGENTS.md and SKILL.md
    const bareRepo = path.join(tempBase, 'skills-fixture.git');
    const workDir = path.join(tempBase, 'skills-work');
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);

    await execFileAsync('git', ['init', '--bare', bareRepo]);
    await execFileAsync('git', ['clone', bareRepo, workDir]);
    fs.mkdirSync(path.join(workDir, 'skills', 'video-editor'), { recursive: true });
    fs.writeFileSync(path.join(workDir, 'AGENTS.md'), '# Repo Rules\nAlways verify deliverables.\n');
    fs.writeFileSync(
      path.join(workDir, 'skills', 'video-editor', 'SKILL.md'),
      '---\nname: video-editor\ndescription: Edit videos cleanly\n---\n# Skill\n'
    );
    await execFileAsync('git', ['-C', workDir, 'config', 'user.name', 'Test']);
    await execFileAsync('git', ['-C', workDir, 'config', 'user.email', 'test@example.com']);
    await execFileAsync('git', ['-C', workDir, 'add', '.']);
    await execFileAsync('git', ['-C', workDir, 'commit', '-m', 'init']);
    await execFileAsync('git', ['-C', workDir, 'push', 'origin', 'HEAD:main']);

    // Spy on attachGitHubRepo to redirect the parsed GitHub URL to our local bare git repo
    const origAttach = knowledgeRepoService.attachGitHubRepo.bind(knowledgeRepoService);
    const attachSpy = async (params: Parameters<typeof origAttach>[0]) => {
      return origAttach({ ...params, gitUrl: bareRepo });
    };
    const origFn = knowledgeRepoService.attachGitHubRepo;
    knowledgeRepoService.attachGitHubRepo = attachSpy;

    setOrgToolExecutor(async (tool, _args) => {
      if (tool === 'resolve_knowledge_targets') {
        return {
          members: [{ id: 'm-x', name: 'x', memberKey: 'org:m-x' }],
          project: null,
        };
      }
      return null;
    });

    try {
      const res = await handleOrgToolRequest({
        tool: 'attach_github_knowledge',
        args: { repoUrl: 'https://github.com/acme/video-playbook', memberId: 'x' },
        role: 'department_head',
        deptId: 'd1',
      });

      expect(res.success).toBe(true);
      expect(res.result.repo.syncStatus).toBe('ready');
      expect(res.result.repo.trustStatus).toBe('trusted');
      expect(res.result.manifest.alwaysOnRules[0].name).toBe('AGENTS.md');
      expect(res.result.manifest.onDemandSkills[0].name).toBe('video-editor');
      expect(knowledgeRepoService.getAssignment('org:m-x')?.repoIds).toContain(res.result.repo.id);
    } finally {
      knowledgeRepoService.attachGitHubRepo = origFn;
      knowledgeRepoService.dataDir = originalDataDir;
      await knowledgeRepoService.reload();
    }
  });

  it('rejects attach_github_knowledge without repoUrl/repoId and blocks cross-department create_assistant', async () => {
    const missingUrlRes = await handleOrgToolRequest({
      tool: 'attach_github_knowledge',
      args: {},
      role: 'department_head',
      deptId: 'd1',
    });
    expect(missingUrlRes.success).toBe(false);
    expect(missingUrlRes.error).toMatch(/requires either "repoUrl" or "repoId"/i);

    const crossDeptRes = await handleOrgToolRequest({
      tool: 'create_assistant',
      args: { name: 'Helper', departmentId: 'd2' },
      role: 'department_head',
      deptId: 'd1',
    });
    expect(crossDeptRes.success).toBe(false);
    expect(crossDeptRes.error).toMatch(/Access denied/i);
  });

  it('validates role and arguments for delete_project and delete_department', async () => {
    setOrgToolExecutor(async (tool, args) => ({ tool, args, deleted: true }));

    // Missing projectId
    const missingProj = await handleOrgToolRequest({
      tool: 'delete_project',
      args: {},
      role: 'ceo',
    });
    expect(missingProj.success).toBe(false);
    expect(missingProj.error).toMatch(/requires "projectId"/i);

    // Team lead denied delete_project
    const tlDenied = await handleOrgToolRequest({
      tool: 'delete_project',
      args: { projectId: 'proj-1' },
      role: 'team_lead',
      deptId: 'd1',
    });
    expect(tlDenied.success).toBe(false);
    expect(tlDenied.error).toMatch(/Access denied/i);

    // Department head allowed delete_project
    const dhAllowed = await handleOrgToolRequest({
      tool: 'delete_project',
      args: { projectId: 'proj-1' },
      role: 'department_head',
      deptId: 'd1',
    });
    expect(dhAllowed.success).toBe(true);

    // Department head denied delete_department
    const dhDeptDenied = await handleOrgToolRequest({
      tool: 'delete_department',
      args: { departmentId: 'd1' },
      role: 'department_head',
      deptId: 'd1',
    });
    expect(dhDeptDenied.success).toBe(false);
    expect(dhDeptDenied.error).toMatch(/Access denied/i);

    // CEO allowed delete_department
    const ceoDeptAllowed = await handleOrgToolRequest({
      tool: 'delete_department',
      args: { departmentId: 'd1' },
      role: 'ceo',
    });
    expect(ceoDeptAllowed.success).toBe(true);
  });
});
