/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process folder-grant store. Grants widen the approval policy's
 * in-folder check only; they never bypass deny rules, protected paths, or
 * symlink/containment checks in pathGuard. Expired/revoked grants = ask.
 */

import type { FolderGrant, FolderGrantInput } from '@/common/types/run/folderGrant';
import { getConfigPath } from '@process/utils/utils';
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

let pendingWrite: Promise<unknown> = Promise.resolve();

function validateAbsoluteRoot(root: string): void {
  const windows = process.platform === 'win32';
  const segments = root.split(windows ? /[\\/]/ : '/');
  if (
    !path.isAbsolute(root) ||
    /\p{Cc}/u.test(root) ||
    segments.some((segment) => segment === '.' || segment === '..') ||
    (windows && !/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(root))
  ) {
    throw new Error('Folder grant root must be an explicit absolute path without traversal segments');
  }
}

/** Protected roots can never be granted: drive roots, homes, system dirs, .git. */
function isProtectedRoot(resolved: string): boolean {
  const lower = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  if (resolved === path.parse(resolved).root) return true;
  const home = os.homedir();
  if (path.resolve(home) === resolved) return true;
  const protectedPrefixes = [
    path.join(os.homedir(), '.ssh'),
    'c:\\windows',
    'c:\\program files',
    'c:\\program files (x86)',
    '/etc',
    '/usr',
    '/bin',
    '/sbin',
    '/system',
  ];
  if (protectedPrefixes.some((prefix) => lower === prefix || lower.startsWith(prefix + path.sep))) return true;
  return resolved.split(path.sep).includes('.git');
}

function parseGrant(value: unknown): FolderGrant {
  if (!value || typeof value !== 'object') throw new Error('Invalid folder grant');
  const grant = value as Record<string, unknown>;
  if (
    typeof grant.id !== 'string' ||
    !grant.id ||
    typeof grant.projectId !== 'string' ||
    !grant.projectId ||
    typeof grant.rootPath !== 'string' ||
    (grant.scope !== 'read' && grant.scope !== 'write') ||
    typeof grant.createdAt !== 'number' ||
    (grant.expiresAt !== null && typeof grant.expiresAt !== 'number')
  ) {
    throw new Error('Invalid folder grant');
  }
  validateAbsoluteRoot(grant.rootPath);
  return {
    id: grant.id,
    projectId: grant.projectId,
    rootPath: grant.rootPath,
    scope: grant.scope,
    createdAt: grant.createdAt,
    expiresAt: grant.expiresAt as number | null,
    revokedAt: typeof grant.revokedAt === 'number' ? grant.revokedAt : undefined,
  };
}

/** True when path is at/under an active (unexpired, unrevoked, scope-matching) grant for the project. */
export function isWithinActiveGrant(
  grants: readonly FolderGrant[],
  projectId: string,
  target: string,
  scope: 'read' | 'write',
  now = Date.now()
): boolean {
  return findActiveGrantRoot(grants, projectId, target, scope, now) !== null;
}

/** Root of an active grant covering target, or null. Read grants also cover reads (scope check in predicate). */
export function findActiveGrantRoot(
  grants: readonly FolderGrant[],
  projectId: string,
  target: string,
  scope: 'read' | 'write',
  now = Date.now()
): string | null {
  const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const targetNorm = norm(path.resolve(target));
  const match = grants.find((grant) => {
    if (grant.projectId !== projectId || grant.revokedAt !== undefined) return false;
    if (grant.expiresAt !== null && grant.expiresAt <= now) return false;
    if (scope === 'write' && grant.scope !== 'write') return false;
    const rootNorm = norm(path.resolve(grant.rootPath));
    return targetNorm === rootNorm || targetNorm.startsWith(rootNorm + path.sep);
  });
  return match ? match.rootPath : null;
}

/** Serialized atomic-JSON grant store in the main config directory. */
export class OrgFolderGrantService {
  private readonly file: string;

  constructor(configDirectory = getConfigPath()) {
    validateAbsoluteRoot(configDirectory);
    this.file = path.join(configDirectory, 'org-folder-grants.json');
  }

  private async load(): Promise<FolderGrant[]> {
    let data: string;
    try {
      data = await readFile(this.file, 'utf8');
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    }
    const records: unknown = JSON.parse(data);
    if (!Array.isArray(records)) throw new Error('Invalid folder grant storage');
    const grants = records.map(parseGrant);
    if (new Set(grants.map(({ id }) => id)).size !== grants.length) throw new Error('Duplicate folder grant IDs');
    return grants;
  }

  private async save(grants: FolderGrant[]): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    const handle = await open(temporary, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(JSON.stringify(grants), 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, this.file);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
  }

  private mutate<T>(fn: (grants: FolderGrant[]) => { grants?: FolderGrant[]; result: T }): Promise<T> {
    const run = pendingWrite.then(async () => {
      const grants = await this.load();
      const { grants: next, result } = fn(grants);
      if (next) await this.save(next);
      return result;
    });
    pendingWrite = run.catch(() => {});
    return run;
  }

  async list(projectId: string): Promise<FolderGrant[]> {
    const grants = await this.load();
    return grants.filter((grant) => grant.projectId === projectId);
  }

  async create(input: FolderGrantInput): Promise<FolderGrant> {
    if (!input.projectId?.trim()) throw new Error('Folder grant requires a project id');
    validateAbsoluteRoot(input.rootPath);
    const resolved = path.resolve(input.rootPath);
    if (isProtectedRoot(resolved)) throw new Error('This folder is protected and cannot be granted');
    if (input.scope !== 'read' && input.scope !== 'write') throw new Error('Folder grant scope must be read or write');
    const now = Date.now();
    const grant: FolderGrant = {
      id: randomUUID(),
      projectId: input.projectId,
      rootPath: resolved,
      scope: input.scope,
      createdAt: now,
      expiresAt: input.ttlMinutes && input.ttlMinutes > 0 ? now + input.ttlMinutes * 60_000 : null,
    };
    await this.mutate((grants) => ({ grants: [...grants, grant], result: grant }));
    return grant;
  }

  async revoke(id: string): Promise<boolean> {
    return this.mutate((grants) => {
      const index = grants.findIndex((grant) => grant.id === id);
      if (index < 0 || grants[index].revokedAt !== undefined) return { result: false };
      const next = [...grants];
      next[index] = { ...next[index], revokedAt: Date.now() };
      return { grants: next, result: true };
    });
  }

  /** Cached active-grant check for the execution hot path; load failures fail closed (false). */
  async hasActiveGrant(projectId: string, target: string, scope: 'read' | 'write'): Promise<boolean> {
    return (await this.findActiveGrantRoot(projectId, target, scope)) !== null;
  }

  /** Root of the active grant covering target, or null; load failures fail closed (null). */
  async findActiveGrantRoot(projectId: string, target: string, scope: 'read' | 'write'): Promise<string | null> {
    try {
      return findActiveGrantRoot(await this.load(), projectId, target, scope);
    } catch {
      return null;
    }
  }
}

export const orgFolderGrantService = new OrgFolderGrantService();
