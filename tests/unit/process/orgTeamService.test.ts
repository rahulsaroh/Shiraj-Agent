import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrgTeamService,
  OrgContractService,
  OrgRoutedRunService,
  OrgRunDispatchService,
} from '@process/services/org/orgTeamService';
import { orgStorageService } from '@process/services/org/orgStorageService';

function createStorageMock() {
  const store = new Map<string, string>();
  return {
    loadData: vi.fn(async (key: string) => store.get(key) ?? null),
    saveData: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
  };
}

describe('OrgTeamService', () => {
  let service: OrgTeamService;
  let storageMock: ReturnType<typeof createStorageMock>;

  beforeEach(() => {
    service = new OrgTeamService();
    storageMock = createStorageMock();
    vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
    vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
  });

  describe('createTeam', () => {
    it('creates team with stable ID', async () => {
      const team = await service.createTeam('Test Team', 'dept-1', '/path/to/folder', 'agent-1', [
        'agent-1',
        'agent-2',
      ]);

      expect(team.id).toBeDefined();
      expect(team.name).toBe('Test Team');
      expect(team.departmentId).toBe('dept-1');
      expect(team.folder).toBe('/path/to/folder');
      expect(team.headAgentId).toBe('agent-1');
      expect(team.memberIds).toEqual(['agent-1', 'agent-2']);
      expect(team.createdAt).toBeDefined();
      expect(team.updatedAt).toBeDefined();
    });
  });

  describe('getTeam', () => {
    it('returns team by ID', async () => {
      const created = await service.createTeam('Test Team', 'dept-1', '/path', null, []);
      const found = await service.getTeam(created.id);

      expect(found).toEqual(created);
    });

    it('returns null for unknown ID', async () => {
      const found = await service.getTeam('unknown-id');
      expect(found).toBeNull();
    });
  });

  describe('listTeams', () => {
    it('returns empty array initially', async () => {
      const teams = await service.listTeams();
      expect(teams).toEqual([]);
    });

    it('returns all created teams', async () => {
      await service.createTeam('Team 1', 'dept-1', '/path1', null, []);
      await service.createTeam('Team 2', 'dept-2', '/path2', null, []);

      const teams = await service.listTeams();
      expect(teams).toHaveLength(2);
    });
  });

  describe('updateTeam', () => {
    it('updates team properties', async () => {
      const created = await service.createTeam('Original', 'dept-1', '/path', null, []);
      const updated = await service.updateTeam(created.id, { name: 'Updated', memberIds: ['agent-1'] });

      expect(updated?.name).toBe('Updated');
      expect(updated?.memberIds).toEqual(['agent-1']);
      expect(updated?.updatedAt).toBeGreaterThanOrEqual(created.updatedAt);
    });
  });

  describe('deleteTeam', () => {
    it('removes team from list', async () => {
      const created = await service.createTeam('To Delete', 'dept-1', '/path', null, []);
      const deleted = await service.deleteTeam(created.id);

      expect(deleted).toBe(true);
      const teams = await service.listTeams();
      expect(teams).toHaveLength(0);
    });
  });
});

describe('OrgContractService', () => {
  let service: OrgContractService;
  let storageMock: ReturnType<typeof createStorageMock>;

  beforeEach(() => {
    service = new OrgContractService();
    storageMock = createStorageMock();
    vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
    vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
  });

  describe('setContract', () => {
    it('creates contract for team', async () => {
      const contract = await service.setContract('team-1', ['code-review', 'testing'], 'Standard terms', 1);

      expect(contract.teamId).toBe('team-1');
      expect(contract.capabilities).toEqual(['code-review', 'testing']);
      expect(contract.terms).toBe('Standard terms');
      expect(contract.version).toBe(1);
    });

    it('updates existing contract', async () => {
      await service.setContract('team-1', ['old'], 'Old terms', 1);
      const updated = await service.setContract('team-1', ['new'], 'New terms', 2);

      expect(updated.capabilities).toEqual(['new']);
      expect(updated.terms).toBe('New terms');
      expect(updated.version).toBe(2);
    });
  });

  describe('getContractByTeam', () => {
    it('returns contract for team', async () => {
      await service.setContract('team-1', ['cap1'], 'Terms', 1);
      const found = await service.getContractByTeam('team-1');

      expect(found?.teamId).toBe('team-1');
      expect(found?.capabilities).toEqual(['cap1']);
    });

    it('returns null for unknown team', async () => {
      const found = await service.getContractByTeam('unknown');
      expect(found).toBeNull();
    });
  });
});

describe('OrgRoutedRunService', () => {
  let service: OrgRoutedRunService;
  let storageMock: ReturnType<typeof createStorageMock>;

  beforeEach(() => {
    service = new OrgRoutedRunService();
    storageMock = createStorageMock();
    vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
    vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
  });

  describe('createRoutedRun', () => {
    it('creates run with pending status', async () => {
      const run = await service.createRoutedRun('task-1', 'team-1', null, 'node-1');

      expect(run.id).toBeDefined();
      expect(run.taskId).toBe('task-1');
      expect(run.teamId).toBe('team-1');
      expect(run.fromNodeId).toBeNull();
      expect(run.toNodeId).toBe('node-1');
      expect(run.status).toBe('pending');
    });
  });

  describe('updateRunStatus', () => {
    it('updates run status and timestamps', async () => {
      const created = await service.createRoutedRun('task-1', 'team-1', null, 'node-1');
      const updated = await service.updateRunStatus(created.id, 'running');

      expect(updated?.status).toBe('running');
      expect(updated?.startedAt).toBeDefined();
    });

    it('sets endedAt for terminal states', async () => {
      const created = await service.createRoutedRun('task-1', 'team-1', null, 'node-1');
      const updated = await service.updateRunStatus(created.id, 'completed');

      expect(updated?.status).toBe('completed');
      expect(updated?.endedAt).toBeDefined();
    });
  });

  describe('getRunsByTask', () => {
    it('returns runs for specific task', async () => {
      await service.createRoutedRun('task-1', 'team-1', null, 'node-1');
      await service.createRoutedRun('task-1', 'team-2', null, 'node-2');
      await service.createRoutedRun('task-2', 'team-1', null, 'node-3');

      const runs = await service.getRunsByTask('task-1');
      expect(runs).toHaveLength(2);
    });
  });

  describe('getRunsByTeam', () => {
    it('returns runs for specific team', async () => {
      await service.createRoutedRun('task-1', 'team-1', null, 'node-1');
      await service.createRoutedRun('task-2', 'team-1', null, 'node-2');
      await service.createRoutedRun('task-3', 'team-2', null, 'node-3');

      const runs = await service.getRunsByTeam('team-1');
      expect(runs).toHaveLength(2);
    });
  });
});

describe('OrgRunDispatchService', () => {
  let service: OrgRunDispatchService;
  let storageMock: ReturnType<typeof createStorageMock>;

  beforeEach(() => {
    service = new OrgRunDispatchService();
    storageMock = createStorageMock();
    vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
    vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
  });

  describe('createDispatch', () => {
    it('creates dispatch with queued status', async () => {
      const dispatch = await service.createDispatch('run-1', 'agent-1');

      expect(dispatch.id).toBeDefined();
      expect(dispatch.runId).toBe('run-1');
      expect(dispatch.agentId).toBe('agent-1');
      expect(dispatch.status).toBe('queued');
      expect(dispatch.dispatchedAt).toBeDefined();
    });
  });

  describe('updateDispatchStatus', () => {
    it('updates dispatch status', async () => {
      const created = await service.createDispatch('run-1', 'agent-1');
      const updated = await service.updateDispatchStatus(created.id, 'started');

      expect(updated?.status).toBe('started');
      expect(updated?.startedAt).toBeDefined();
    });

    it('sets completedAt for terminal states', async () => {
      const created = await service.createDispatch('run-1', 'agent-1');
      const updated = await service.updateDispatchStatus(created.id, 'completed');

      expect(updated?.status).toBe('completed');
      expect(updated?.completedAt).toBeDefined();
    });
  });

  describe('getDispatchesByRun', () => {
    it('returns dispatches for specific run', async () => {
      await service.createDispatch('run-1', 'agent-1');
      await service.createDispatch('run-1', 'agent-2');
      await service.createDispatch('run-2', 'agent-1');

      const dispatches = await service.getDispatchesByRun('run-1');
      expect(dispatches).toHaveLength(2);
    });
  });
});
