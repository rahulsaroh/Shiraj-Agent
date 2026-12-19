/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  OrgFolderGrantService,
  isWithinActiveGrant,
  type FolderGrant,
} from '@/process/services/org/orgFolderGrantService';

let dir: string;
let service: OrgFolderGrantService;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'aionui-grants-'));
  service = new OrgFolderGrantService(dir);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const grant = (overrides: Partial<FolderGrant> = {}): FolderGrant => ({
  id: 'g1',
  projectId: 'proj-1',
  rootPath: path.join(dir, 'data'),
  scope: 'write',
  createdAt: 1000,
  expiresAt: null,
  ...overrides,
});

describe('isWithinActiveGrant', () => {
  it('matches paths under an active write grant', () => {
    expect(isWithinActiveGrant([grant()], 'proj-1', path.join(dir, 'data', 'sub', 'f.txt'), 'write')).toBe(true);
  });

  it('rejects expired, revoked, wrong-project, and read-only-for-write grants', () => {
    const file = path.join(dir, 'data', 'f.txt');
    expect(isWithinActiveGrant([grant({ expiresAt: 500 })], 'proj-1', file, 'write', 1000)).toBe(false);
    expect(isWithinActiveGrant([grant({ revokedAt: 900 })], 'proj-1', file, 'write', 1000)).toBe(false);
    expect(isWithinActiveGrant([grant({ projectId: 'other' })], 'proj-1', file, 'write')).toBe(false);
    expect(isWithinActiveGrant([grant({ scope: 'read' })], 'proj-1', file, 'write')).toBe(false);
    expect(isWithinActiveGrant([grant({ scope: 'read' })], 'proj-1', file, 'read')).toBe(true);
  });
});

describe('OrgFolderGrantService', () => {
  it('creates, lists, and revokes grants persisted outside the org data dir', async () => {
    const created = await service.create({
      projectId: 'proj-1',
      rootPath: path.join(dir, 'data'),
      scope: 'write',
      ttlMinutes: 60,
    });
    expect(created.expiresAt).toBeGreaterThan(Date.now());
    expect((await service.list('proj-1')).map((g) => g.id)).toContain(created.id);
    expect(await stat(path.join(dir, 'org-folder-grants.json'))).toBeTruthy();
    expect(await service.revoke(created.id)).toBe(true);
    expect(await service.revoke(created.id)).toBe(false);
    const [stored] = await service.list('proj-1');
    expect(stored.revokedAt).toBeTypeOf('number');
  });

  it('rejects protected roots and relative paths', async () => {
    await expect(service.create({ projectId: 'p', rootPath: path.parse(dir).root, scope: 'read' })).rejects.toThrow(
      /protected/
    );
    await expect(service.create({ projectId: 'p', rootPath: 'relative/path', scope: 'read' })).rejects.toThrow();
    await expect(service.create({ projectId: 'p', rootPath: path.join(dir, '.git'), scope: 'write' })).rejects.toThrow(
      /protected/
    );
  });
});
