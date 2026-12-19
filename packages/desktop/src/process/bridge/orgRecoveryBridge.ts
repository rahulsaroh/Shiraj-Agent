/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  OrgRecoveryCreate,
  OrgRecoveryInfo,
  OrgRecoveryRestore,
  OrgRecoveryScope,
  OrgWorktreeCreate,
  OrgWorktreeInfo,
  OrgWorktreeRemove,
} from '@/common/types/run/recovery';
import { ipcMain } from 'electron';
import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { WorkProjectService } from '../services/workProject/workProjectService';
import { listCheckpoints } from '../services/org/orgCheckpoint';
import { knowledgeRepoGitService } from '../services/knowledgeRepo/knowledgeRepoGitService';
import {
  createManifestCheckpoint,
  planManifestRestore,
  restoreManifestCheckpoint,
} from '../services/org/orgManifestCheckpointService';

export async function resolveGitWorktree(rootPath: string): Promise<OrgWorktreeInfo | null> {
  const { stdout } = await knowledgeRepoGitService.runGit(
    ['worktree', 'list', '--porcelain'],
    rootPath,
    undefined,
    10_000
  );
  const roots = await Promise.all(
    stdout.split('\n\n').map(async (block) => {
      const line = block.split('\n')[0];
      if (!line.startsWith('worktree ')) return null;
      const directory = line.slice('worktree '.length);
      return { block, directory, real: await realpath(directory).catch((): null => null) };
    })
  );
  const root = await realpath(rootPath);
  const match = roots.find((entry) => entry?.real === root);
  if (!match) return null;
  const branch = match.block.match(/^branch refs\/heads\/(.+)$/m)?.[1];
  return {
    rootPath: match.directory,
    branch,
    head: match.block.match(/^HEAD ([a-f0-9]{40})$/m)?.[1],
    isMainWorktree: roots.findIndex((entry) => entry?.real === root) === 0,
  };
}

const MANIFEST_ID = /^org-manifest-[a-f0-9-]{36}$/;
const MANIFEST_LIMIT = 1024 * 1024;

function parseScope(value: unknown): OrgRecoveryScope {
  const params = value as Partial<OrgRecoveryScope> | null;
  if (
    !params ||
    typeof params.workProjectId !== 'string' ||
    !params.workProjectId ||
    typeof params.rootPath !== 'string' ||
    !params.rootPath ||
    (params.runId !== undefined && (typeof params.runId !== 'string' || params.runId.length > 256))
  ) {
    throw new Error('Invalid recovery scope');
  }
  return { workProjectId: params.workProjectId, rootPath: params.rootPath, runId: params.runId };
}

async function assertDirectory(directory: string): Promise<void> {
  const { root } = path.parse(directory);
  let current = root;
  for (const part of path.relative(root, directory).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stat = await lstat(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe recovery directory');
  }
  if (path.relative(directory, await realpath(directory))) throw new Error('Unsafe recovery directory');
}

async function readManifest(directory: string, checkpointId: string, scope: OrgRecoveryScope) {
  if (!MANIFEST_ID.test(checkpointId)) return null;
  try {
    const checkpoint = path.join(directory, checkpointId);
    await assertDirectory(checkpoint);
    const location = path.join(checkpoint, 'manifest.json');
    const stat = await lstat(location);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > MANIFEST_LIMIT) return null;
    const handle = await open(location, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const opened = await handle.stat();
      if (opened.ino !== stat.ino || opened.dev !== stat.dev || opened.size !== stat.size) return null;
      const buffer = Buffer.alloc(stat.size + 1);
      let total = 0;
      while (total < buffer.length) {
        const { bytesRead } = await handle.read(buffer, total, buffer.length - total, total);
        if (!bytesRead) break;
        total += bytesRead;
      }
      if (total !== stat.size) return null;
      const value = JSON.parse(buffer.subarray(0, total).toString('utf8')) as {
        version?: number;
        checkpointId?: string;
        metadata?: { workProjectId?: string; runId?: string; title?: string };
        files?: unknown[];
      };
      if (
        value.version !== 1 ||
        value.checkpointId !== checkpointId ||
        value.metadata?.workProjectId !== scope.workProjectId ||
        (scope.runId !== undefined && value.metadata.runId !== scope.runId) ||
        !Array.isArray(value.files) ||
        value.files.length > 1024
      )
        return null;
      const files = value.files.flatMap((entry) => {
        const relative = (entry as { path?: unknown } | null)?.path;
        return typeof relative === 'string' ? [{ path: relative }] : [];
      });
      if (files.length !== value.files.length) return null;
      return {
        checkpointId,
        title: typeof value.metadata.title === 'string' ? value.metadata.title : undefined,
        files,
      };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/** Bind caller scope to a persisted project and its exact registered root. This is not a sandbox. */
export function createOrgRecoveryHandlers(
  projects: Pick<WorkProjectService, 'get'>,
  resolveWorktree?: (rootPath: string) => Promise<OrgWorktreeInfo | null>
) {
  async function authorize(value: unknown) {
    const scope = parseScope(value);
    const project = await projects.get(scope.workProjectId);
    const root = project?.roots.find((entry) => entry.path === scope.rootPath);
    if (!root || !path.isAbsolute(root.path) || path.resolve(root.path) === path.parse(root.path).root) {
      throw new Error('Recovery root is not registered for this project');
    }
    const rootPath = path.resolve(root.path);
    await assertDirectory(rootPath);
    return { ...scope, rootPath };
  }

  return {
    async list(value: unknown): Promise<OrgRecoveryInfo> {
      const scope = await authorize(value);
      const directory = path.join(scope.rootPath, '.aionui-checkpoints');
      const worktreeInfo = resolveWorktree ? await resolveWorktree(scope.rootPath).catch((): null => null) : null;
      const manifests: OrgRecoveryInfo['manifests'] = [];
      try {
        await assertDirectory(directory);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { checkpoints: [], manifests, worktreeInfo };
        throw error;
      }
      let scanned = 0;
      for await (const entry of await opendir(directory)) {
        if (++scanned > 1024) break;
        if (!entry.isDirectory() || !MANIFEST_ID.test(entry.name)) continue;
        const manifest = await readManifest(directory, entry.name, scope);
        if (manifest) manifests.push(manifest);
      }
      return { checkpoints: await listCheckpoints(scope.rootPath, scope.workProjectId), manifests, worktreeInfo };
    },
    async create(value: unknown) {
      const scope = await authorize(value);
      const { selectedPaths, title } = value as OrgRecoveryCreate;
      const paths = Array.isArray(selectedPaths)
        ? selectedPaths.map((file) =>
            typeof file === 'string' && path.isAbsolute(file)
              ? path.relative(scope.rootPath, file).split(path.sep).join('/')
              : file
          )
        : selectedPaths;
      return createManifestCheckpoint(scope.rootPath, paths, {
        workProjectId: scope.workProjectId,
        runId: scope.runId,
        title,
      });
    },
    async restore(value: unknown) {
      const scope = await authorize(value);
      const { checkpointId, selectedPaths, expectedCurrentDigests, force } = value as OrgRecoveryRestore;
      if (
        typeof checkpointId !== 'string' ||
        !(await readManifest(path.join(scope.rootPath, '.aionui-checkpoints'), checkpointId, scope))
      ) {
        throw new Error('Manifest checkpoint is unavailable for this project');
      }
      return restoreManifestCheckpoint(scope.rootPath, checkpointId, selectedPaths, { expectedCurrentDigests, force });
    },
    async planRestore(value: unknown) {
      const scope = await authorize(value);
      const { checkpointId, selectedPaths } = value as OrgRecoveryRestore;
      if (
        typeof checkpointId !== 'string' ||
        !(await readManifest(path.join(scope.rootPath, '.aionui-checkpoints'), checkpointId, scope))
      ) {
        throw new Error('Manifest checkpoint is unavailable for this project');
      }
      return planManifestRestore(scope.rootPath, checkpointId, selectedPaths);
    },

    async createWorktree(value: unknown): Promise<OrgWorktreeInfo> {
      const scope = await authorize(value);
      const { branch } = value as OrgWorktreeCreate;
      const worktreePath = path.join(scope.rootPath, '.aionui-worktrees', `wt-${Date.now()}`);
      const args = ['worktree', 'add', worktreePath];
      if (branch) args.push('-b', branch, 'HEAD');
      else args.push('HEAD');
      await knowledgeRepoGitService.runGit(args, scope.rootPath, undefined, 60_000);
      const info = await resolveGitWorktree(worktreePath).catch((): OrgWorktreeInfo | null => null);
      return info ?? { rootPath: worktreePath, branch, isMainWorktree: false };
    },

    async removeWorktree(value: unknown): Promise<{ success: boolean }> {
      const scope = await authorize(value);
      const { worktreePath } = value as OrgWorktreeRemove;
      if (typeof worktreePath !== 'string' || !worktreePath) throw new Error('Worktree path is required');
      const resolved = path.resolve(worktreePath);
      const allowedRoot = path.resolve(scope.rootPath, '.aionui-worktrees');
      if (resolved !== allowedRoot && !resolved.startsWith(allowedRoot + path.sep)) {
        throw new Error('Only worktrees created under this project can be removed');
      }
      await knowledgeRepoGitService.runGit(
        ['worktree', 'remove', '--force', resolved],
        scope.rootPath,
        undefined,
        60_000
      );
      return { success: true };
    },
  };
}

/** Register desktop recovery handlers; optionally inject the worktree service's read-only lookup. */
export function registerOrgRecoveryBridge(
  projects = new WorkProjectService(),
  resolveWorktree: (rootPath: string) => Promise<OrgWorktreeInfo | null> = resolveGitWorktree
): void {
  const handlers = createOrgRecoveryHandlers(projects, resolveWorktree);
  ipcMain.handle('org:listRecovery', (_event, value: unknown) => handlers.list(value));
  ipcMain.handle('org:createRecovery', (_event, value: unknown) => handlers.create(value));
  ipcMain.handle('org:restoreRecovery', (_event, value: unknown) => handlers.restore(value));
  ipcMain.handle('org:planRecoveryRestore', (_event, value: unknown) => handlers.planRestore(value));
  ipcMain.handle('org:createWorktree', (_event, value: unknown) => handlers.createWorktree(value));
  ipcMain.handle('org:removeWorktree', (_event, value: unknown) => handlers.removeWorktree(value));
}
