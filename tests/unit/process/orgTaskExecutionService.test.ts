import path from 'node:path';
import { migration_v42 } from '@process/services/database/migrations/migrationsV42';
import { migration_v43 } from '@process/services/database/migrations/migrationsV43';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrgTaskConcurrencyService,
  OrgTaskCancellationService,
  OrgTaskStateMachine,
} from '@process/services/org/orgTaskExecutionService';
import { OrgFolderBoundaryService } from '@process/services/org/orgFolderBoundaryService';
import { createInMemoryTestDb } from '../pipeline/testDbHelper';
import { orgStorageService } from '@process/services/org/orgStorageService';

const teamFolder = path.resolve('/home/team1');
const otherFolder = path.resolve('/home/other');

function createStorageMock() {
  const store = new Map<string, string>();
  return {
    loadData: vi.fn(async (key: string) => store.get(key) ?? null),
    saveData: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
  };
}

describe('OrgTaskConcurrencyService', () => {
  let service: OrgTaskConcurrencyService;
  let storageMock: ReturnType<typeof createStorageMock>;

  beforeEach(() => {
    service = new OrgTaskConcurrencyService();
    storageMock = createStorageMock();
    vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
    vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
  });

  describe('getConcurrency', () => {
    it('returns default config for new team', async () => {
      const config = await service.getConcurrency('team-1');
      expect(config.teamId).toBe('team-1');
      expect(config.maxConcurrent).toBe(3);
      expect(config.activeSlots).toBe(0);
    });
  });

  describe('setMaxConcurrent', () => {
    it('updates max concurrent for team', async () => {
      const config = await service.setMaxConcurrent('team-1', 5);
      expect(config.maxConcurrent).toBe(5);
    });
  });

  describe('acquireSlot', () => {
    it('acquires slot when available', async () => {
      await service.setMaxConcurrent('team-1', 2);
      const slot = await service.acquireSlot('team-1', 'task-1');
      expect(slot).toBe(0);
    });

    it('returns null when no slots available', async () => {
      await service.setMaxConcurrent('team-1', 1);
      await service.acquireSlot('team-1', 'task-1');
      const slot = await service.acquireSlot('team-1', 'task-2');
      expect(slot).toBeNull();
    });
  });

  describe('releaseSlot', () => {
    it('releases slot and decrements active count', async () => {
      await service.setMaxConcurrent('team-1', 1);
      await service.acquireSlot('team-1', 'task-1');
      const released = await service.releaseSlot('team-1', 'task-1');
      expect(released).toBe(true);
    });
  });

  describe('hasAvailableSlot', () => {
    it('returns true when slots available', async () => {
      await service.setMaxConcurrent('team-1', 2);
      const hasSlot = await service.hasAvailableSlot('team-1');
      expect(hasSlot).toBe(true);
    });

    it('returns false when all slots used', async () => {
      await service.setMaxConcurrent('team-1', 1);
      await service.acquireSlot('team-1', 'task-1');
      const hasSlot = await service.hasAvailableSlot('team-1');
      expect(hasSlot).toBe(false);
    });
  });
});

describe('OrgTaskCancellationService', () => {
  let service: OrgTaskCancellationService;
  let storageMock: ReturnType<typeof createStorageMock>;

  beforeEach(() => {
    service = new OrgTaskCancellationService();
    storageMock = createStorageMock();
    vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
    vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
  });

  describe('requestCancellation', () => {
    it('creates cancellation request', async () => {
      const cancellation = await service.requestCancellation('task-1', 'user-1', 'Testing');
      expect(cancellation.id).toBeDefined();
      expect(cancellation.taskId).toBe('task-1');
      expect(cancellation.requestedBy).toBe('user-1');
      expect(cancellation.reason).toBe('Testing');
      expect(cancellation.processedAt).toBeNull();
    });
  });

  describe('hasPendingCancellation', () => {
    it('returns true for pending cancellation', async () => {
      await service.requestCancellation('task-1', 'user-1');
      const hasPending = await service.hasPendingCancellation('task-1');
      expect(hasPending).toBe(true);
    });

    it('returns false when no cancellation', async () => {
      const hasPending = await service.hasPendingCancellation('task-1');
      expect(hasPending).toBe(false);
    });

    it('returns false when cancellation processed', async () => {
      const c = await service.requestCancellation('task-1', 'user-1');
      await service.processCancellation(c.id);
      const hasPending = await service.hasPendingCancellation('task-1');
      expect(hasPending).toBe(false);
    });
  });

  describe('getCancellationsForTask', () => {
    it('returns all cancellations for task', async () => {
      await service.requestCancellation('task-1', 'user-1', 'Reason 1');
      await service.requestCancellation('task-1', 'user-2', 'Reason 2');
      const cancellations = await service.getCancellationsForTask('task-1');
      expect(cancellations).toHaveLength(2);
    });
  });
});

describe('OrgFolderBoundaryService', () => {
  let service: OrgFolderBoundaryService;
  let db: ReturnType<typeof createInMemoryTestDb>;
  beforeEach(() => {
    db = createInMemoryTestDb();
    service = new OrgFolderBoundaryService(db);
  });
  afterEach(() => db.close());

  describe('setBoundary', () => {
    it('creates folder boundary', async () => {
      const boundary = await service.setBoundary('team-1', teamFolder);
      expect(boundary.teamId).toBe('team-1');
      expect(boundary.rootPath).toBe(teamFolder);
      expect(boundary.allowSubfolders).toBe(true);
    });
  });

  describe('validatePath', () => {
    it('allows paths within boundary', async () => {
      await service.setBoundary('team-1', teamFolder);
      const result = await service.validatePath('team-1', path.join(teamFolder, 'project'));
      expect(result.valid).toBe(true);
    });

    it('rejects paths outside boundary', async () => {
      await service.setBoundary('team-1', teamFolder);
      const result = await service.validatePath('team-1', path.join(otherFolder, 'project'));
      expect(result.valid).toBe(false);
      expect(result.reason).toContain('outside team folder boundary');
    });

    it('rejects subfolders when not allowed', async () => {
      await service.setBoundary('team-1', teamFolder, false);
      const result = await service.validatePath('team-1', path.join(teamFolder, 'project'));
      expect(result.valid).toBe(false);
      expect(result.reason).toContain('Subfolders not allowed');
    });

    it('denies when no boundary is configured', async () => {
      const result = await service.validatePath('team-1', otherFolder);
      expect(result.valid).toBe(false);
    });
  });

  it('reads existing V43 roots and persists edits without rewriting the original row', async () => {
    await migration_v42.up(db);
    await migration_v43.up(db);
    db.prepare('INSERT INTO org_departments (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
      'dept-1',
      'Department',
      1,
      1
    );
    db.prepare('INSERT INTO org_teams (id, name, department_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
      'team-1',
      'Team',
      'dept-1',
      1,
      1
    );
    db.prepare(
      'INSERT INTO org_folder_boundary (team_id, root_path, allow_subfolders, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run('team-1', teamFolder, 0, 1, 1);
    await expect(service.getBoundary('team-1')).resolves.toMatchObject({
      rootPath: teamFolder,
      allowSubfolders: false,
    });
    await service.setBoundary('team-1', otherFolder);
    await expect(new OrgFolderBoundaryService(db).getBoundary('team-1')).resolves.toMatchObject({
      rootPath: otherFolder,
    });
    expect(db.prepare('SELECT root_path FROM org_folder_boundary WHERE team_id = ?').get('team-1')).toEqual({
      root_path: teamFolder,
    });
  });

  it('keeps legacy authorization readable and preserves an explicit revocation', async () => {
    db.prepare('INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)').run(
      'aionui:org-folder-boundary',
      JSON.stringify([{ teamId: 'team-1', rootPath: teamFolder, allowSubfolders: true, createdAt: 1, updatedAt: 1 }]),
      1
    );
    await expect(service.getBoundary('team-1')).resolves.toMatchObject({ rootPath: teamFolder });
    await service.removeBoundary('team-1');
    await expect(new OrgFolderBoundaryService(db).getBoundary('team-1')).resolves.toBeNull();
  });

  describe('removeBoundary', () => {
    it('removes existing boundary', async () => {
      await service.setBoundary('team-1', teamFolder);
      const removed = await service.removeBoundary('team-1');
      expect(removed).toBe(true);
      const boundary = await service.getBoundary('team-1');
      expect(boundary).toBeNull();
    });
  });
});

describe('OrgTaskStateMachine', () => {
  let db: ReturnType<typeof createInMemoryTestDb>;
  let service: OrgTaskStateMachine;
  let storageMock: ReturnType<typeof createStorageMock>;

  beforeEach(async () => {
    db = createInMemoryTestDb();
    vi.spyOn(orgStorageService, 'getDriver').mockResolvedValue(db);
    service = new OrgTaskStateMachine();
    await service['folderBoundaryService'].setBoundary('team-1', teamFolder);
    storageMock = createStorageMock();
    vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
    vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
  });

  afterEach(() => {
    vi.mocked(orgStorageService.getDriver).mockRestore();
    db.close();
  });

  describe('canStart', () => {
    it('allows start when all conditions met', async () => {
      const result = await service.canStart('task-1', 'team-1', teamFolder);
      expect(result.canStart).toBe(true);
    });

    it('rejects when cancellation pending', async () => {
      await service['cancellationService'].requestCancellation('task-1', 'user-1');
      const result = await service.canStart('task-1', 'team-1');
      expect(result.canStart).toBe(false);
      expect(result.reason).toContain('cancellation');
    });

    it('rejects when folder boundary violated', async () => {
      await service['folderBoundaryService'].setBoundary('team-1', teamFolder);
      const result = await service.canStart('task-1', 'team-1', otherFolder);
      expect(result.canStart).toBe(false);
      expect(result.reason).toContain('outside team folder boundary');
    });

    it('rejects when no concurrency slots', async () => {
      await service['concurrencyService'].setMaxConcurrent('team-1', 1);
      await service['concurrencyService'].acquireSlot('team-1', 'other-task');
      const result = await service.canStart('task-1', 'team-1');
      expect(result.canStart).toBe(false);
      expect(result.reason).toContain('No concurrency slots');
    });
  });

  describe('transitionToRunning', () => {
    it('acquires slot and succeeds', async () => {
      const result = await service.transitionToRunning('task-1', 'team-1', teamFolder);
      expect(result.success).toBe(true);
      expect(result.slot).toBe(0);
    });

    it('fails when folder boundary violated', async () => {
      await service['folderBoundaryService'].setBoundary('team-1', teamFolder);
      const result = await service.transitionToRunning('task-1', 'team-1', otherFolder);
      expect(result.success).toBe(false);
      expect(result.error).toContain('outside team folder boundary');
    });

    it('fails when cancellation pending', async () => {
      await service['cancellationService'].requestCancellation('task-1', 'user-1');
      const result = await service.transitionToRunning('task-1', 'team-1');
      expect(result.success).toBe(false);
      expect(result.error).toContain('cancellation');
    });
  });

  describe('transitionToCompleted', () => {
    it('releases slot', async () => {
      await service['concurrencyService'].acquireSlot('team-1', 'task-1');
      await service.transitionToCompleted('task-1', 'team-1');
      const hasSlot = await service['concurrencyService'].hasAvailableSlot('team-1');
      expect(hasSlot).toBe(true);
    });
  });
});
