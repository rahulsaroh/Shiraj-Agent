/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createOrgRecoveryHandlers, resolveGitWorktree } from '@process/bridge/orgRecoveryBridge';
import {
  createManifestCheckpoint,
  restoreManifestCheckpoint,
} from '@process/services/org/orgManifestCheckpointService';

let sandbox: string;
let rootPath: string;
const workProjectId = 'project-1';
const projects = {
  get: async (id: string) =>
    id === workProjectId ? { id, name: 'test', instructions: [], roots: [{ path: rootPath }] } : undefined,
};

beforeEach(async () => {
  sandbox = await mkdtemp(path.join(await realpath(os.tmpdir()), 'org-recovery-bridge-'));
  rootPath = path.join(sandbox, 'project');
  await mkdir(rootPath);
  await writeFile(path.join(rootPath, 'file.txt'), 'before');
});
afterEach(async () => {
  await rm(sandbox, { recursive: true, force: true });
});

async function capture(runId = 'run-1') {
  const result = await createManifestCheckpoint(rootPath, ['file.txt'], { workProjectId, runId });
  if (!result.success) throw new Error(result.error);
  return result.checkpointId;
}

describe('project-scoped recovery handlers', () => {
  it('lists manifests scoped to project and run without exposing legacy restore', async () => {
    const checkpointId = await capture();
    await capture('run-2');
    const handlers = createOrgRecoveryHandlers(projects);
    const response = await handlers.list({ workProjectId, rootPath, runId: 'run-1' });
    expect(response.manifests).toEqual([{ checkpointId, files: [{ path: 'file.txt' }] }]);
  });

  it('keeps recovery available when the root is not a Git repository', async () => {
    const handlers = createOrgRecoveryHandlers(projects, resolveGitWorktree);
    await expect(handlers.list({ workProjectId, rootPath })).resolves.toMatchObject({ worktreeInfo: null });
  });

  it('captures picker-selected project files without trusting outside paths', async () => {
    const handlers = createOrgRecoveryHandlers(projects);
    const result = await handlers.create({ workProjectId, rootPath, selectedPaths: [path.join(rootPath, 'file.txt')] });
    expect(result.success).toBe(true);
    if (result.success) {
      const manifest = JSON.parse(
        await readFile(path.join(rootPath, '.aionui-checkpoints', result.checkpointId, 'manifest.json'), 'utf8')
      );
      expect(manifest.files[0].path).toBe('file.txt');
    }
  });

  it('rejects a nonregistered root for capture and restore', async () => {
    const checkpointId = await capture();
    const handlers = createOrgRecoveryHandlers({
      get: async () => ({
        id: workProjectId,
        name: 'test',
        instructions: [],
        roots: [{ path: path.join(sandbox, 'registered') }],
      }),
    });
    await expect(handlers.create({ workProjectId, rootPath, selectedPaths: ['file.txt'] })).rejects.toThrow(
      'not registered'
    );
    await expect(
      handlers.restore({ workProjectId, rootPath, checkpointId, selectedPaths: ['file.txt'], force: true })
    ).rejects.toThrow('not registered');
  });

  it('rejects another project and run manifest', async () => {
    const otherProject = await createManifestCheckpoint(rootPath, ['file.txt'], {
      workProjectId: 'other',
      runId: 'run-1',
    });
    const otherRun = await capture('run-2');
    const handlers = createOrgRecoveryHandlers(projects);
    if (!otherProject.success) throw new Error(otherProject.error);
    for (const checkpointId of [otherProject.checkpointId, otherRun]) {
      await expect(
        handlers.restore({
          workProjectId,
          rootPath,
          runId: 'run-1',
          checkpointId,
          selectedPaths: ['file.txt'],
          force: true,
        })
      ).rejects.toThrow('unavailable');
    }
  });

  it('restores only explicitly confirmed files through the registered root', async () => {
    const checkpointId = await capture();
    await writeFile(path.join(rootPath, 'file.txt'), 'edited');
    const handlers = createOrgRecoveryHandlers(projects, async () => ({ rootPath, branch: 'main' }));
    await expect(
      handlers.restore({ workProjectId, rootPath, runId: 'run-1', checkpointId, selectedPaths: ['file.txt'] })
    ).resolves.toMatchObject({ success: false });
    await expect(
      handlers.restore({
        workProjectId,
        rootPath,
        runId: 'run-1',
        checkpointId,
        selectedPaths: ['file.txt'],
        force: true,
      })
    ).resolves.toMatchObject({ success: true });
    expect(await readFile(path.join(rootPath, 'file.txt'), 'utf8')).toBe('before');
  });

  it('does not rename any file when digests are stale for a later file', async () => {
    await writeFile(path.join(rootPath, 'second.txt'), 'second-after');
    const result = await createManifestCheckpoint(rootPath, ['file.txt', 'second.txt'], {
      workProjectId,
      runId: 'run-1',
    });
    if (!result.success) throw new Error(result.error);
    await writeFile(path.join(rootPath, 'file.txt'), 'edited');
    await writeFile(path.join(rootPath, 'second.txt'), 'edited-second');

    const response = await restoreManifestCheckpoint(rootPath, result.checkpointId, ['file.txt', 'second.txt'], {
      expectedCurrentDigests: { 'file.txt': '0'.repeat(64), 'second.txt': '1'.repeat(64) },
    });

    expect(response).toMatchObject({ success: false });
    expect(await readFile(path.join(rootPath, 'file.txt'), 'utf8')).toBe('edited');
    expect(await readFile(path.join(rootPath, 'second.txt'), 'utf8')).toBe('edited-second');
  });
});
