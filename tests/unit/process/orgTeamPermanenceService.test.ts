import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrgProjectMigrationService,
  OrgTeamConversationService,
  OrgTeamDirectiveService,
  OrgMigrationOrchestrator,
} from '@process/services/org/orgTeamPermanenceService';
import { orgStorageService } from '@process/services/org/orgStorageService';

const PROJECT_MIGRATION_MAPPINGS_KEY = 'aionui:org-project-migration-mappings';
const TEAM_CONVERSATIONS_KEY = 'aionui:org-team-conversations';
const TEAM_DIRECTIVES_KEY = 'aionui:org-team-directives';

function createStorageMock() {
  const store = new Map<string, string>();
  return {
    loadData: vi.fn(async (key: string) => store.get(key) ?? null),
    saveData: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    deleteData: vi.fn(async (key: string) => {
      store.delete(key);
    }),
    snapshotKeys: vi.fn(async (keys: string[]) => {
      const snapshots = new Map<string, string | null>();
      for (const key of keys) {
        snapshots.set(key, store.get(key) ?? null);
      }
      return snapshots;
    }),
    restoreSnapshot: vi.fn(async (snapshots: Map<string, string | null>) => {
      for (const [key, value] of snapshots) {
        if (value === null) {
          store.delete(key);
        } else {
          store.set(key, value);
        }
      }
    }),
    // Folder boundary state lives in org_state; tests provide an isolated stub
    getDriver: vi.fn(async () => ({
      prepare: () => ({ get: () => undefined }),
    })),
  };
}

describe('OrgProjectMigrationService', () => {
  let service: OrgProjectMigrationService;
  let storageMock: ReturnType<typeof createStorageMock>;

  beforeEach(() => {
    service = new OrgProjectMigrationService();
    storageMock = createStorageMock();
    vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
    vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
  });

  describe('createMigrationMapping', () => {
    it('creates a new migration mapping', async () => {
      const mapping = await service.createMigrationMapping('project-1', 'team-1');
      expect(mapping.id).toBeDefined();
      expect(mapping.projectId).toBe('project-1');
      expect(mapping.teamId).toBe('team-1');
      expect(mapping.preserveFolder).toBe(true);
      expect(mapping.preserveChats).toBe(true);
      expect(mapping.preserveTasks).toBe(true);
      expect(mapping.preserveBackendLinks).toBe(true);
      expect(mapping.createdAt).toBeDefined();
    });

    it('respects mapping options', async () => {
      const mapping = await service.createMigrationMapping('project-1', 'team-1', {
        preserveFolder: false,
        preserveChats: false,
        preserveTasks: false,
        preserveBackendLinks: false,
      });
      expect(mapping.preserveFolder).toBe(false);
      expect(mapping.preserveChats).toBe(false);
      expect(mapping.preserveTasks).toBe(false);
      expect(mapping.preserveBackendLinks).toBe(false);
    });
  });

  describe('getMigrationMapping', () => {
    it('retrieves a mapping by project ID', async () => {
      await service.createMigrationMapping('project-1', 'team-1');
      const found = await service.getMigrationMapping('project-1');
      expect(found).not.toBeNull();
      expect(found?.projectId).toBe('project-1');
    });

    it('returns null for non-existent mapping', async () => {
      const found = await service.getMigrationMapping('non-existent');
      expect(found).toBeNull();
    });
  });

  describe('createMigration', () => {
    it('creates a new migration', async () => {
      const migration = await service.createMigration('project-1', 'team-1');
      expect(migration.id).toBeDefined();
      expect(migration.projectId).toBe('project-1');
      expect(migration.teamId).toBe('team-1');
      expect(migration.status).toBe('pending');
      expect(migration.error).toBeNull();
    });

    it('creates multiple migrations with unique IDs', async () => {
      const m1 = await service.createMigration('project-1', 'team-1');
      const m2 = await service.createMigration('project-2', 'team-1');
      expect(m1.id).not.toBe(m2.id);
    });
  });

  describe('getMigrationById', () => {
    it('retrieves migration by migration ID', async () => {
      const created = await service.createMigration('project-1', 'team-1');
      const found = await service.getMigrationById(created.id);
      expect(found).not.toBeNull();
      expect(found?.id).toBe(created.id);
    });
  });

  describe('getMigrationByProject', () => {
    it('retrieves migration by project ID', async () => {
      await service.createMigration('project-1', 'team-1');
      const found = await service.getMigrationByProject('project-1');
      expect(found).not.toBeNull();
      expect(found?.projectId).toBe('project-1');
    });

    it('returns null for non-existent project', async () => {
      const found = await service.getMigrationByProject('non-existent');
      expect(found).toBeNull();
    });
  });

  describe('listMigrations', () => {
    it('returns all migrations', async () => {
      await service.createMigration('project-1', 'team-1');
      await service.createMigration('project-2', 'team-1');
      const all = await service.listMigrations();
      expect(all).toHaveLength(2);
    });
  });

  describe('updateMigrationStatus', () => {
    it('updates migration status', async () => {
      const migration = await service.createMigration('project-1', 'team-1');
      await service.updateMigrationStatus(migration.id, 'migrated');
      const updated = await service.getMigrationById(migration.id);
      expect(updated?.status).toBe('migrated');
    });

    it('updates migration with error', async () => {
      const migration = await service.createMigration('project-1', 'team-1');
      await service.updateMigrationStatus(migration.id, 'failed', 'Test error');
      const updated = await service.getMigrationById(migration.id);
      expect(updated?.status).toBe('failed');
      expect(updated?.error).toBe('Test error');
    });
  });

  describe('getPendingMigrations', () => {
    it('returns only pending migrations', async () => {
      await service.createMigration('project-1', 'team-1');
      await service.createMigration('project-2', 'team-1');
      const m3 = await service.createMigration('project-3', 'team-1');
      await service.updateMigrationStatus(m3.id, 'migrated');
      const pending = await service.getPendingMigrations();
      expect(pending).toHaveLength(2);
    });
  });
});

describe('OrgTeamConversationService', () => {
  let service: OrgTeamConversationService;
  let storageMock: ReturnType<typeof createStorageMock>;

  beforeEach(() => {
    service = new OrgTeamConversationService();
    storageMock = createStorageMock();
    vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
    vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
  });

  describe('createConversation', () => {
    it('creates a team conversation', async () => {
      const conv = await service.createConversation('team-1', 'Test Conversation');
      expect(conv.id).toBeDefined();
      expect(conv.teamId).toBe('team-1');
      expect(conv.title).toBe('Test Conversation');
    });
  });

  describe('getConversationsForTeam', () => {
    it('retrieves conversations by team ID', async () => {
      await service.createConversation('team-1', 'Conv 1');
      await service.createConversation('team-1', 'Conv 2');
      const convs = await service.getConversationsForTeam('team-1');
      expect(convs).toHaveLength(2);
    });

    it('returns empty array for non-existent team', async () => {
      const convs = await service.getConversationsForTeam('non-existent');
      expect(convs).toHaveLength(0);
    });
  });

  describe('getConversation', () => {
    it('retrieves a conversation by ID', async () => {
      const created = await service.createConversation('team-1', 'Conv 1');
      const found = await service.getConversation(created.id);
      expect(found).not.toBeNull();
      expect(found?.title).toBe('Conv 1');
    });
  });

  describe('updateConversation', () => {
    it('updates conversation title', async () => {
      const created = await service.createConversation('team-1', 'Old Title');
      const updated = await service.updateConversation(created.id, 'New Title');
      expect(updated?.title).toBe('New Title');
    });

    it('updates conversation backend link', async () => {
      const created = await service.createConversation('team-1', 'Title');
      const updated = await service.updateConversation(created.id, 'Title', 'backend-123');
      expect(updated?.backendConversationId).toBe('backend-123');
    });
  });

  describe('deleteConversation', () => {
    it('deletes a conversation', async () => {
      const created = await service.createConversation('team-1', 'Conv 1');
      const deleted = await service.deleteConversation(created.id);
      expect(deleted).toBe(true);
      const found = await service.getConversation(created.id);
      expect(found).toBeNull();
    });
  });
});

describe('OrgTeamDirectiveService', () => {
  let service: OrgTeamDirectiveService;
  let storageMock: ReturnType<typeof createStorageMock>;

  beforeEach(() => {
    service = new OrgTeamDirectiveService();
    storageMock = createStorageMock();
    vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
    vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
  });

  describe('createDirective', () => {
    it('creates a team directive', async () => {
      const dir = await service.createDirective('team-1', 'Test Directive');
      expect(dir.id).toBeDefined();
      expect(dir.teamId).toBe('team-1');
      expect(dir.content).toBe('Test Directive');
    });
  });

  describe('getDirectivesForTeam', () => {
    it('retrieves directives by team ID', async () => {
      await service.createDirective('team-1', 'Dir 1');
      await service.createDirective('team-1', 'Dir 2');
      const dirs = await service.getDirectivesForTeam('team-1');
      expect(dirs).toHaveLength(2);
    });

    it('returns empty array for non-existent team', async () => {
      const dirs = await service.getDirectivesForTeam('non-existent');
      expect(dirs).toHaveLength(0);
    });
  });

  describe('getDirective', () => {
    it('retrieves a directive by ID', async () => {
      const created = await service.createDirective('team-1', 'Dir 1');
      const found = await service.getDirective(created.id);
      expect(found).not.toBeNull();
      expect(found?.content).toBe('Dir 1');
    });
  });

  describe('updateDirective', () => {
    it('updates directive content', async () => {
      const created = await service.createDirective('team-1', 'Old content');
      const updated = await service.updateDirective(created.id, 'New content');
      expect(updated?.content).toBe('New content');
    });

    it('updates directive backend link', async () => {
      const created = await service.createDirective('team-1', 'Content');
      const updated = await service.updateDirective(created.id, 'Content', 'backend-456');
      expect(updated?.backendConversationId).toBe('backend-456');
    });
  });

  describe('deleteDirective', () => {
    it('deletes a directive', async () => {
      const created = await service.createDirective('team-1', 'Dir 1');
      const deleted = await service.deleteDirective(created.id);
      expect(deleted).toBe(true);
      const found = await service.getDirective(created.id);
      expect(found).toBeNull();
    });
  });
});

describe('OrgMigrationOrchestrator', () => {
  let service: OrgMigrationOrchestrator;
  let storageMock: ReturnType<typeof createStorageMock>;

  beforeEach(() => {
    service = new OrgMigrationOrchestrator();
    storageMock = createStorageMock();
    vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
    vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
    vi.spyOn(orgStorageService, 'deleteData').mockImplementation(storageMock.deleteData);
    vi.spyOn(orgStorageService, 'snapshotKeys').mockImplementation(storageMock.snapshotKeys);
    vi.spyOn(orgStorageService, 'restoreSnapshot').mockImplementation(storageMock.restoreSnapshot);
    vi.spyOn(orgStorageService, 'getDriver').mockImplementation(storageMock.getDriver);
  });

  describe('migrateProjectToTeam', () => {
    it('creates migration record and returns success', async () => {
      const result = await service.migrateProjectToTeam('project-1', 'team-1');
      expect(result.success).toBe(true);
      expect(result.migrationId).toBeDefined();
    });

    it('handles migration failure', async () => {
      // Simulate DB error during snapshot by making snapshotKeys reject
      storageMock.snapshotKeys.mockRejectedValueOnce(new Error('DB error'));
      const result = await service.migrateProjectToTeam('project-1', 'team-1');
      expect(result.success).toBe(false);
      expect(result.error).toBe('DB error');
    });

    it('migrates conversations when preserveChats is true', async () => {
      // Setup: create conversations linked to project
      const CONVERSATIONS_KEY = 'aionui:org-conversations';
      const conversations = [
        { id: 'conv-1', title: 'Chat 1', projectId: 'project-1', backendConversationId: 'backend-1' },
        { id: 'conv-2', title: 'Chat 2', projectId: 'project-1', backendConversationId: 'backend-2' },
        { id: 'conv-3', title: 'Chat 3', projectId: 'project-2', backendConversationId: 'backend-3' }, // Different project
      ];
      await storageMock.saveData(CONVERSATIONS_KEY, JSON.stringify(conversations));

      const result = await service.migrateProjectToTeam('project-1', 'team-1', { preserveChats: true });

      expect(result.success).toBe(true);
      expect(result.migratedConversations).toBe(2); // Only project-1 conversations
      expect(result.migrationId).toBeDefined();

      // Verify team conversations were created
      const teamConvs = await storageMock.loadData('aionui:org-team-conversations');
      expect(teamConvs).toBeDefined();
      const parsed = JSON.parse(teamConvs!);
      expect(parsed.length).toBe(2);
    });

    it('skips conversation migration when preserveChats is false', async () => {
      const CONVERSATIONS_KEY = 'aionui:org-conversations';
      const conversations = [
        { id: 'conv-1', title: 'Chat 1', projectId: 'project-1', backendConversationId: 'backend-1' },
      ];
      await storageMock.saveData(CONVERSATIONS_KEY, JSON.stringify(conversations));

      const result = await service.migrateProjectToTeam('project-1', 'team-1', { preserveChats: false });

      expect(result.success).toBe(true);
      expect(result.migratedConversations).toBe(0);
    });

    it('migrates directives when preserveTasks is true', async () => {
      const DIRECTIVES_KEY = 'aionui:org-directives';
      const directives = [
        { id: 'dir-1', content: 'Task 1', projectId: 'project-1', backendConversationId: 'backend-1' },
        { id: 'dir-2', content: 'Task 2', projectId: 'project-1', backendConversationId: 'backend-2' },
        { id: 'dir-3', content: 'Task 3', projectId: 'project-2', backendConversationId: 'backend-3' },
      ];
      await storageMock.saveData(DIRECTIVES_KEY, JSON.stringify(directives));

      const result = await service.migrateProjectToTeam('project-1', 'team-1', { preserveTasks: true });

      expect(result.success).toBe(true);
      expect(result.migratedDirectives).toBe(2);
      expect(result.migrationId).toBeDefined();

      const teamDirs = await storageMock.loadData('aionui:org-team-directives');
      expect(teamDirs).toBeDefined();
      const parsed = JSON.parse(teamDirs!);
      expect(parsed.length).toBe(2);
    });

    it('skips directive migration when preserveTasks is false', async () => {
      const DIRECTIVES_KEY = 'aionui:org-directives';
      const directives = [{ id: 'dir-1', content: 'Task 1', projectId: 'project-1' }];
      await storageMock.saveData(DIRECTIVES_KEY, JSON.stringify(directives));

      const result = await service.migrateProjectToTeam('project-1', 'team-1', { preserveTasks: false });

      expect(result.success).toBe(true);
      expect(result.migratedDirectives).toBe(0);
    });

    it('preserves backend links when preserveBackendLinks is true', async () => {
      const CONVERSATIONS_KEY = 'aionui:org-conversations';
      const conversations = [
        { id: 'conv-1', title: 'Chat 1', projectId: 'project-1', backendConversationId: 'backend-1' },
      ];
      await storageMock.saveData(CONVERSATIONS_KEY, JSON.stringify(conversations));

      const result = await service.migrateProjectToTeam('project-1', 'team-1', { preserveBackendLinks: true });
      expect(result.success).toBe(true);

      // Verify backendConversationId is preserved in team conversation
      const teamConvs = await storageMock.loadData('aionui:org-team-conversations');
      const parsed = JSON.parse(teamConvs!);
      expect(parsed[0].backendConversationId).toBe('backend-1');
    });

    it('does not preserve backend links when preserveBackendLinks is false', async () => {
      const CONVERSATIONS_KEY = 'aionui:org-conversations';
      const conversations = [
        { id: 'conv-1', title: 'Chat 1', projectId: 'project-1', backendConversationId: 'backend-1' },
      ];
      await storageMock.saveData(CONVERSATIONS_KEY, JSON.stringify(conversations));

      const result = await service.migrateProjectToTeam('project-1', 'team-1', { preserveBackendLinks: false });
      expect(result.success).toBe(true);

      const teamConvs = await storageMock.loadData('aionui:org-team-conversations');
      const parsed = JSON.parse(teamConvs!);
      expect(parsed[0].backendConversationId).toBeUndefined();
    });

    it('rolls back migration on conversation migration failure', async () => {
      const CONVERSATIONS_KEY = 'aionui:org-conversations';
      const conversations = [{ id: 'conv-1', title: 'Chat 1', projectId: 'project-1' }];
      await storageMock.saveData(CONVERSATIONS_KEY, JSON.stringify(conversations));

      // Make conversation service throw on create
      (service as any).conversationService.createConversation = vi
        .fn()
        .mockRejectedValue(new Error('Conv create failed'));

      const result = await service.migrateProjectToTeam('project-1', 'team-1', { preserveChats: true });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Conv create failed');

      // Verify migration status is failed
      const migrationService = new OrgProjectMigrationService();
      vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
      vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
      const migration = await migrationService.getMigrationById(result.migrationId!);
      expect(migration?.status).toBe('failed');
    });
  });

  describe('phase 8 safeguards: persistence, traceability, idempotency, rollback', () => {
    const CONVERSATIONS_KEY = 'aionui:org-conversations';
    const DIRECTIVES_KEY = 'aionui:org-directives';

    type StoredConversation = {
      id: string;
      title?: string;
      projectId?: string;
      teamId?: string;
      backendConversationId?: string;
    };
    type StoredDirective = { id: string; content?: string; projectId?: string; teamId?: string };
    type StoredMapping = { sourceRecordId?: string; targetRecordId?: string; recordKind?: string };

    const read = async <T>(key: string): Promise<T[]> => JSON.parse((await storageMock.loadData(key))!) as T[];
    const internals = () =>
      service as unknown as {
        directiveService: { createDirective: (...args: unknown[]) => Promise<unknown> };
      };

    async function seedSourceRecords() {
      await storageMock.saveData(
        CONVERSATIONS_KEY,
        JSON.stringify([
          { id: 'conv-1', title: 'Chat 1', projectId: 'project-1', backendConversationId: 'backend-1' },
          { id: 'conv-2', title: 'Chat 2', projectId: 'project-1', backendConversationId: 'backend-2' },
          { id: 'conv-3', title: 'Chat 3', projectId: 'project-2', backendConversationId: 'backend-3' },
        ])
      );
      await storageMock.saveData(
        DIRECTIVES_KEY,
        JSON.stringify([
          { id: 'dir-1', content: 'Task 1', projectId: 'project-1' },
          { id: 'dir-2', content: 'Task 2', projectId: 'project-2' },
        ])
      );
    }

    it('persists updated project-scope conversation records instead of discarding them', async () => {
      await seedSourceRecords();

      const result = await service.migrateProjectToTeam('project-1', 'team-1');
      expect(result.success).toBe(true);
      expect(result.migratedConversations).toBe(2);

      const stored = await read<StoredConversation>(CONVERSATIONS_KEY);
      const migrated = stored.find((c) => c.id === 'conv-1')!;
      expect(migrated.teamId).toBe('team-1');
      expect(migrated.projectId).toBeUndefined();

      // Records belonging to another project are untouched
      const other = stored.find((c) => c.id === 'conv-3')!;
      expect(other.projectId).toBe('project-2');
      expect(other.teamId).toBeUndefined();
    });

    it('persists updated project-scope directive records', async () => {
      await seedSourceRecords();

      const result = await service.migrateProjectToTeam('project-1', 'team-1');
      expect(result.success).toBe(true);
      expect(result.migratedDirectives).toBe(1);

      const stored = await read<StoredDirective>(DIRECTIVES_KEY);
      expect(stored.find((d) => d.id === 'dir-1')!.teamId).toBe('team-1');
      expect(stored.find((d) => d.id === 'dir-2')!.teamId).toBeUndefined();
    });

    it('records durable source/target ids — one mapping row per migrated record', async () => {
      await seedSourceRecords();
      await service.migrateProjectToTeam('project-1', 'team-1');

      const mappings = await read<StoredMapping>(PROJECT_MIGRATION_MAPPINGS_KEY);
      const convMappings = mappings.filter((m) => m.recordKind === 'conversation');
      const dirMappings = mappings.filter((m) => m.recordKind === 'directive');

      expect(convMappings).toHaveLength(2);
      expect(dirMappings).toHaveLength(1);
      for (const mapping of [...convMappings, ...dirMappings]) {
        expect(typeof mapping.sourceRecordId).toBe('string');
        expect(typeof mapping.targetRecordId).toBe('string');
      }
      expect(new Set(convMappings.map((m) => m.sourceRecordId)).size).toBe(2);
    });

    it('is idempotent: re-running migration creates no duplicate team records or mappings', async () => {
      await seedSourceRecords();

      const first = await service.migrateProjectToTeam('project-1', 'team-1');
      const second = await service.migrateProjectToTeam('project-1', 'team-1');

      expect(first.migratedConversations).toBe(2);
      expect(second.migratedConversations).toBe(0);
      expect(second.migratedDirectives).toBe(0);

      const teamConvs = await read<StoredConversation>(TEAM_CONVERSATIONS_KEY);
      const teamDirs = await read<StoredDirective>(TEAM_DIRECTIVES_KEY);
      const mappings = await read<StoredMapping>(PROJECT_MIGRATION_MAPPINGS_KEY);

      expect(teamConvs).toHaveLength(2);
      expect(teamDirs).toHaveLength(1);
      expect(mappings.filter((m) => m.recordKind === 'conversation')).toHaveLength(2);
    });

    it('restores source records on partial failure (directive stage)', async () => {
      await seedSourceRecords();

      const originalCreate = internals().directiveService.createDirective;
      internals().directiveService.createDirective = vi.fn().mockRejectedValue(new Error('Directive create failed'));

      try {
        const result = await service.migrateProjectToTeam('project-1', 'team-1');
        expect(result.success).toBe(false);
        expect(result.error).toBe('Directive create failed');

        // Source conversations were already rewritten before the failure → must be rolled back
        const stored = await read<StoredConversation>(CONVERSATIONS_KEY);
        expect(stored.find((c) => c.id === 'conv-1')!.projectId).toBe('project-1');
        expect(stored.find((c) => c.id === 'conv-1')!.teamId).toBeUndefined();
      } finally {
        internals().directiveService.createDirective = originalCreate;
      }
    });

    it('reopen check: migrated state is durable across fresh instances over isolated persistence', async () => {
      await seedSourceRecords();
      await service.migrateProjectToTeam('project-1', 'team-1');

      // Fresh instances read the same isolated store, simulating an app reopen
      const reopenedOrchestrator = new OrgMigrationOrchestrator();
      const reopenedConversations = new OrgTeamConversationService();
      const reopenedMigrations = new OrgProjectMigrationService();

      const conversations = await reopenedConversations.getConversationsForTeam('team-1');
      expect(conversations).toHaveLength(2);

      const mappings = await reopenedMigrations.getMigrationMappingsForProject('project-1');
      expect(mappings.filter((m) => m.recordKind === 'conversation')).toHaveLength(2);
      expect(mappings.filter((m) => m.recordKind === 'directive')).toHaveLength(1);

      const stored = await read<StoredConversation>(CONVERSATIONS_KEY);
      expect(stored.find((c) => c.id === 'conv-1')!.teamId).toBe('team-1');

      // Second run after reopen must still be a no-op
      const rerun = await reopenedOrchestrator.migrateProjectToTeam('project-1', 'team-1');
      expect(rerun.migratedConversations).toBe(0);
      expect(await reopenedConversations.getConversationsForTeam('team-1')).toHaveLength(2);
    });
  });

  describe('verifyMigration', () => {
    it('verifies successful migration', async () => {
      const teamService = await import('@process/services/org/orgTeamService');
      vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
      vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
      const team = await teamService.orgTeamService.createTeam('Test Team', 'dept-1', '/path', null, []);

      const result = await service.migrateProjectToTeam('project-1', team.id);
      const verification = await service.verifyMigration(result.migrationId);

      expect(verification.verified).toBe(true);
      expect(verification.issues).toHaveLength(0);
    });

    it('reports issues for failed migration', async () => {
      const migrationService = new OrgProjectMigrationService();
      vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
      vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);

      const migration = await migrationService.createMigration('project-1', 'team-1');
      await migrationService.updateMigrationStatus(migration.id, 'failed', 'Error');

      const verification = await service.verifyMigration(migration.id);
      expect(verification.verified).toBe(false);
      expect(verification.issues.length).toBeGreaterThan(0);
    });

    it('returns not found for non-existent migration', async () => {
      const verification = await service.verifyMigration('non-existent');
      expect(verification.verified).toBe(false);
      expect(verification.issues).toContain('Migration not found');
    });

    it('reports issue when target team does not exist', async () => {
      const migrationService = new OrgProjectMigrationService();
      vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
      vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);

      const migration = await migrationService.createMigration('project-1', 'non-existent-team');
      await migrationService.updateMigrationStatus(migration.id, 'verified');

      const verification = await service.verifyMigration(migration.id);
      expect(verification.verified).toBe(false);
      expect(verification.issues.some((i) => i.includes('not found'))).toBe(true);
    });

    it('reports issue when migration status is not verified', async () => {
      const migrationService = new OrgProjectMigrationService();
      vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
      vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);

      const migration = await migrationService.createMigration('project-1', 'team-1');
      await migrationService.updateMigrationStatus(migration.id, 'migrated'); // Not verified

      const verification = await service.verifyMigration(migration.id);
      expect(verification.verified).toBe(false);
      expect(verification.issues.some((i) => i.includes('expected verified'))).toBe(true);
    });
  });

  describe('previewMigration (dry-run)', () => {
    it('returns preview of what would be migrated without applying', async () => {
      const CONVERSATIONS_KEY = 'aionui:org-conversations';
      const DIRECTIVES_KEY = 'aionui:org-directives';

      const conversations = [
        { id: 'conv-1', title: 'Chat 1', projectId: 'project-1', backendConversationId: 'backend-1' },
        { id: 'conv-2', title: 'Chat 2', projectId: 'project-1', backendConversationId: 'backend-2' },
        { id: 'conv-3', title: 'Chat 3', projectId: 'project-2' },
      ];
      const directives = [
        { id: 'dir-1', content: 'Task 1', projectId: 'project-1' },
        { id: 'dir-2', content: 'Task 2', projectId: 'project-2' },
      ];
      await storageMock.saveData(CONVERSATIONS_KEY, JSON.stringify(conversations));
      await storageMock.saveData(DIRECTIVES_KEY, JSON.stringify(directives));

      const preview = await service.previewMigration('project-1', 'team-1');

      expect(preview.conversationsToMigrate).toBe(2);
      expect(preview.directivesToMigrate).toBe(1);
      expect(preview.ambiguousMappings).toBeDefined();
    });

    it('detects ambiguous mappings (conversations without projectId)', async () => {
      const CONVERSATIONS_KEY = 'aionui:org-conversations';
      const conversations = [
        { id: 'conv-1', title: 'Chat 1', projectId: 'project-1' },
        { id: 'conv-2', title: 'Chat 2', projectId: undefined }, // Ambiguous
        { id: 'conv-3', title: 'Chat 3', projectId: null }, // Ambiguous
      ];
      await storageMock.saveData(CONVERSATIONS_KEY, JSON.stringify(conversations));

      const preview = await service.previewMigration('project-1', 'team-1');

      expect(preview.ambiguousMappings.conversations.length).toBe(2);
      expect(preview.ambiguousMappings.conversations.map((c) => c.id).toSorted()).toEqual(['conv-2', 'conv-3']);
    });

    it('detects directives without projectId as ambiguous', async () => {
      const DIRECTIVES_KEY = 'aionui:org-directives';
      const directives = [
        { id: 'dir-1', content: 'Task 1', projectId: 'project-1' },
        { id: 'dir-2', content: 'Task 2', projectId: undefined },
      ];
      await storageMock.saveData(DIRECTIVES_KEY, JSON.stringify(directives));

      const preview = await service.previewMigration('project-1', 'team-1');

      expect(preview.ambiguousMappings.directives.length).toBe(1);
      expect(preview.ambiguousMappings.directives[0].id).toBe('dir-2');
    });
  });

  describe('getAllMigrationStatuses', () => {
    it('returns all migration statuses', async () => {
      await service.migrateProjectToTeam('project-1', 'team-1');
      await service.migrateProjectToTeam('project-2', 'team-1');
      const statuses = await service.getAllMigrationStatuses();
      expect(statuses).toHaveLength(2);
    });
  });
});
