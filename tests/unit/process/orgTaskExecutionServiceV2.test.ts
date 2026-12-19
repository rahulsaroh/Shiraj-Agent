/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migration_v42 } from '@process/services/database/migrations/migrationsV42';
import { migration_v43 } from '@process/services/database/migrations/migrationsV43';
import { createInMemoryTestDb } from '../pipeline/testDbHelper';
import { OrgTaskExecutionServiceV2 } from '@process/services/org/orgTaskExecutionServiceV2';
import {
  _setVerifiedConfinementBackendsForTests,
  backendEnforcesFolderBoundary,
  ORG_SESSION_BACKEND_ID,
  OrgFolderBoundaryService,
} from '@process/services/org/orgFolderBoundaryService';

const teamId = 'team-boundary';
const taskId = 'task-boundary';

describe('OrgTaskExecutionServiceV2 folder boundary', () => {
  let db: ReturnType<typeof createInMemoryTestDb>;
  let service: OrgTaskExecutionServiceV2;
  let boundaries: OrgFolderBoundaryService;
  let tempRoot: string;
  let teamFolder: string;
  let outsideFolder: string;

  beforeEach(async () => {
    db = createInMemoryTestDb();
    await migration_v42.up(db);
    await migration_v43.up(db);

    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-v2-boundary-'));
    teamFolder = path.join(tempRoot, 'team');
    outsideFolder = path.join(tempRoot, 'outside');
    fs.mkdirSync(teamFolder);
    fs.mkdirSync(outsideFolder);

    db.prepare('INSERT INTO org_departments (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
      'dept-boundary',
      'Boundary Department',
      Date.now(),
      Date.now()
    );
    db.prepare(
      'INSERT INTO org_teams (id, name, department_id, folder, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(teamId, 'Boundary Team', 'dept-boundary', teamFolder, Date.now(), Date.now());
    db.prepare('INSERT INTO org_tasks (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
      taskId,
      'Boundary Task',
      Date.now(),
      Date.now()
    );

    service = new OrgTaskExecutionServiceV2(db);
    boundaries = new OrgFolderBoundaryService(db);
  });

  afterEach(() => {
    _setVerifiedConfinementBackendsForTests([]);
    db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  describe('dispatch eligibility gate', () => {
    beforeEach(() => {
      _setVerifiedConfinementBackendsForTests([]);
    });

    it('reports no backend as confinement-capable and explains why', async () => {
      await boundaries.setBoundary(teamId, teamFolder);

      const status = await service.getBackendBoundaryStatus(teamId, ORG_SESSION_BACKEND_ID);

      expect(backendEnforcesFolderBoundary(ORG_SESSION_BACKEND_ID)).toBe(false);
      expect(status).toMatchObject({
        canEnforce: false,
        reason: `Backend "${ORG_SESSION_BACKEND_ID}" does not provide a verified team-folder sandbox.`,
        boundaries: [{ path: teamFolder, allowed: true }],
      });
    });

    it('refuses team dispatch on an unconfined backend with an actionable explanation', async () => {
      await boundaries.setBoundary(teamId, teamFolder);

      await expect(boundaries.assertBackendConfinement(teamId)).rejects.toThrow(
        `Refusing to dispatch team "${teamId}" work: Backend "${ORG_SESSION_BACKEND_ID}" does not provide a verified team-folder sandbox.`
      );
      // A missing boundary is refused for its own reason, not treated as confined.
      await expect(boundaries.assertBackendConfinement('team-without-boundary')).rejects.toThrow(
        'No folder boundary is configured for this team.'
      );
    });

    it('admits a backend only once confinement is proven for it', async () => {
      await boundaries.setBoundary(teamId, teamFolder);

      _setVerifiedConfinementBackendsForTests([ORG_SESSION_BACKEND_ID]);
      await expect(boundaries.assertBackendConfinement(teamId)).resolves.toBeUndefined();
      await expect(boundaries.assertBackendConfinement(teamId, 'some-other-backend')).rejects.toThrow(
        'does not provide a verified team-folder sandbox'
      );

      _setVerifiedConfinementBackendsForTests([]);
      await expect(boundaries.assertBackendConfinement(teamId)).rejects.toThrow(
        'does not provide a verified team-folder sandbox'
      );
    });
  });

  it('blocks a team task with no folderPath when no persisted boundary exists', async () => {
    const result = await service.prepareExecution({ taskId, teamId });

    expect(result).toMatchObject({ success: false, state: 'blocked' });
    expect(result.error).toContain('No folder boundary is configured');
    const task = db.prepare('SELECT run_state, concurrency_slot FROM org_tasks WHERE id = ?').get(taskId) as {
      run_state: string;
      concurrency_slot: number | null;
    };
    expect(task).toMatchObject({ run_state: 'queued', concurrency_slot: null });
  });

  it('rejects an outside folder before acquiring a concurrency slot', async () => {
    await boundaries.setBoundary(teamId, teamFolder);

    const result = await service.prepareExecution({ taskId, teamId, folderPath: outsideFolder });

    expect(result).toMatchObject({ success: false, state: 'blocked' });
    expect(result.error).toContain('outside team folder boundary');
    const task = db.prepare('SELECT run_state, concurrency_slot FROM org_tasks WHERE id = ?').get(taskId) as {
      run_state: string;
      concurrency_slot: number | null;
    };
    expect(task).toMatchObject({ run_state: 'queued', concurrency_slot: null });
  });

  it('uses the persisted boundary root when folderPath is omitted', async () => {
    await boundaries.setBoundary(teamId, teamFolder);
    const internals = service as unknown as {
      concurrencyService: {
        hasAvailableSlot: (id: string) => boolean;
        acquireSlot: (id: string, task: string) => number | null;
      };
      cancellationService: { hasPendingCancellation: (id: string) => boolean };
    };
    vi.spyOn(internals.cancellationService, 'hasPendingCancellation').mockReturnValue(false);
    vi.spyOn(internals.concurrencyService, 'hasAvailableSlot').mockReturnValue(true);
    vi.spyOn(internals.concurrencyService, 'acquireSlot').mockReturnValue(1);

    const result = await service.prepareExecution({ taskId, teamId });

    expect(result).toMatchObject({ success: true, state: 'running', concurrencySlot: 1 });
    const task = db
      .prepare('SELECT folder_path, team_id, run_state, status FROM org_tasks WHERE id = ?')
      .get(taskId) as {
      folder_path: string;
      team_id: string;
      run_state: string;
      status: string;
    };
    expect(task).toEqual({
      folder_path: teamFolder,
      team_id: teamId,
      run_state: 'running',
      status: 'in_progress',
    });
  });
});
