/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrgRecoveryHandlers } from '@/process/bridge/orgRecoveryBridge';

const git = (cwd: string, args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

let root: string;
let worktreePath = '';

beforeAll(async () => {
  const sandbox = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aionui-wt-')));
  root = path.join(sandbox, 'project');
  await mkdir(root);
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.email', 't@t.t']);
  git(root, ['config', 'user.name', 't']);
  await writeFile(path.join(root, 'a.txt'), 'x');
  git(root, ['add', '.']);
  git(root, ['commit', '-qm', 'init']);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const projects = {
  get: async (id: string) => (id === 'p1' ? { roots: [{ path: root }] } : undefined),
} as never;

const handlers = createOrgRecoveryHandlers(projects, async () => null);
const scopeOf = () => ({ workProjectId: 'p1', rootPath: root });

describe('org worktree lifecycle handlers', () => {
  it('creates a linked worktree under the project and removes it', async () => {
    const info = await handlers.createWorktree(scopeOf());
    worktreePath = info.rootPath;
    expect(worktreePath).toContain('.aionui-worktrees');
    expect(await handlers.removeWorktree({ ...scopeOf(), worktreePath })).toEqual({ success: true });
  });

  it('refuses to remove a worktree outside the project worktrees dir', async () => {
    await expect(handlers.removeWorktree({ ...scopeOf(), worktreePath: root })).rejects.toThrow(/Only worktrees/);
  });

  it('refuses unauthorized project roots', async () => {
    await expect(handlers.createWorktree({ workProjectId: 'p1', rootPath: path.join(root, 'nope') })).rejects.toThrow();
  });
});
