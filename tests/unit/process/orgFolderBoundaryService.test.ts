/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';
import {
  _setVerifiedConfinementBackendsForTests,
  OrgFolderBoundaryService,
} from '@/process/services/org/orgFolderBoundaryService';

function createInMemoryOrgStateDriver(initialRows: Record<string, string> = {}): ISqliteDriver {
  const rows = new Map<string, string>(Object.entries(initialRows));
  return {
    prepare(sql: string) {
      return {
        get(...params: unknown[]) {
          if (sql.includes('sqlite_master')) return undefined;
          const key = String(params[0] ?? '');
          const value = rows.get(key);
          return value !== undefined ? { value } : undefined;
        },
        run(...params: unknown[]) {
          rows.set(String(params[0] ?? ''), String(params[1] ?? ''));
          return { changes: 1, lastInsertRowid: 0 };
        },
      };
    },
  } as unknown as ISqliteDriver;
}

describe('OrgFolderBoundaryService fail-closed defaults', () => {
  let root: string;
  let subdir: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'org-boundary-'));
    subdir = path.join(root, 'child');
    fs.mkdirSync(subdir, { recursive: true });
    _setVerifiedConfinementBackendsForTests([]);
  });

  afterEach(() => {
    _setVerifiedConfinementBackendsForTests([]);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('fails closed when no boundary is configured', async () => {
    const service = new OrgFolderBoundaryService(createInMemoryOrgStateDriver());
    expect(await service.validatePath('team-1', root)).toMatchObject({ valid: false });
    await expect(service.assertBackendConfinement('team-1')).rejects.toThrow(/No folder boundary/);
  });

  it('fails closed when stored boundary JSON is malformed or missing rootPath', async () => {
    const malformed = new OrgFolderBoundaryService(
      createInMemoryOrgStateDriver({ 'team_folder_boundary:team-bad': '{not-json' })
    );
    expect(await malformed.validatePath('team-bad', root)).toMatchObject({ valid: false });

    const incomplete = new OrgFolderBoundaryService(
      createInMemoryOrgStateDriver({
        'team_folder_boundary:team-empty': JSON.stringify({ teamId: 'team-empty', allowSubfolders: true }),
      })
    );
    expect(await incomplete.validatePath('team-empty', root)).toMatchObject({ valid: false });
  });

  it('allows valid paths inside boundary and blocks traversal, relative, and unsafe Windows paths', async () => {
    const service = new OrgFolderBoundaryService(createInMemoryOrgStateDriver());
    await service.setBoundary('team-1', root, true);

    expect(await service.validatePath('team-1', subdir)).toEqual({ valid: true });
    expect(await service.validatePath('team-1', 'relative/path')).toMatchObject({ valid: false });
    expect(await service.validatePath('team-1', path.join(root, '..', 'outside'))).toMatchObject({ valid: false });
    expect(await service.validatePath('team-1', `${subdir}\0`)).toMatchObject({ valid: false });

    if (process.platform === 'win32') {
      expect(await service.validatePath('team-1', `${path.join(root, 'a.txt')}:stream`)).toMatchObject({
        valid: false,
      });
      expect(await service.validatePath('team-1', `\\\\?\\${root}`)).toMatchObject({ valid: false });
      expect(await service.validatePath('team-1', '\\\\127.0.0.1\\c$\\Windows')).toMatchObject({ valid: false });
    }
  });

  it('enforces allowSubfolders=false', async () => {
    const service = new OrgFolderBoundaryService(createInMemoryOrgStateDriver());
    await service.setBoundary('team-flat', root, false);

    expect(await service.validatePath('team-flat', root)).toEqual({ valid: true });
    expect(await service.validatePath('team-flat', subdir)).toMatchObject({ valid: false });
  });

  it('refuses unverified backends and permits explicitly verified confinement backends', async () => {
    const service = new OrgFolderBoundaryService(createInMemoryOrgStateDriver());
    await service.setBoundary('team-1', root, true);

    await expect(service.assertBackendConfinement('team-1', 'conversation')).rejects.toThrow(
      /does not provide a verified team-folder sandbox/
    );

    _setVerifiedConfinementBackendsForTests(['windows-appcontainer']);
    await expect(service.assertBackendConfinement('team-1', 'windows-appcontainer')).resolves.toBeUndefined();
    await expect(service.assertBackendConfinement('team-1', 'conversation')).rejects.toThrow();
  });
});
