import { beforeEach, describe, expect, it, vi } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { createInMemoryTestDb } from '../unit/pipeline/testDbHelper';

vi.mock('@/process/services/database/drivers/BetterSqlite3Driver', async () => {
  const { createInMemoryTestDb: createDb } = await import('../unit/pipeline/testDbHelper');
  const TestDriver = function () {
    return createDb();
  } as unknown as typeof import('@/process/services/database/drivers/BetterSqlite3Driver').BetterSqlite3Driver;
  return { BetterSqlite3Driver: TestDriver };
});

import { OrgProjectMigrationService, OrgMigrationOrchestrator } from '@process/services/org/orgTeamPermanenceService';
import { OrgFolderBoundaryService } from '@process/services/org/orgFolderBoundaryService';
import { orgStorageService } from '@process/services/org/orgStorageService';
import { orgTeamService } from '@process/services/org/orgTeamService';

const CONVERSATIONS_KEY = 'aionui:org-conversations';
const DIRECTIVES_KEY = 'aionui:org-directives';

describe('OrgMigrationOrchestrator - Integration with Production Storage (JSON)', () => {
  let db: ReturnType<typeof createInMemoryTestDb>;

  beforeEach(() => {
    db = createInMemoryTestDb();

    // Create org_storage table (not in testDbHelper by default)
    db.exec('CREATE TABLE IF NOT EXISTS org_storage (key TEXT PRIMARY KEY, value TEXT NOT NULL)');

    // Override storage service to use SQLite (org_storage table)
    const storageMock = {
      loadData: vi.fn(async (key: string) => {
        const row = db.prepare('SELECT value FROM org_storage WHERE key = ?').get(key);
        return row?.value ?? null;
      }),
      saveData: vi.fn(async (key: string, value: string) => {
        db.prepare('INSERT OR REPLACE INTO org_storage (key, value) VALUES (?, ?)').run(key, value);
      }),
      deleteData: vi.fn(async (key: string) => {
        db.prepare('DELETE FROM org_storage WHERE key = ?').run(key);
      }),
      snapshotKeys: vi.fn(async (keys: string[]) => {
        const snapshots = new Map<string, string | null>();
        for (const key of keys) {
          const row = db.prepare('SELECT value FROM org_storage WHERE key = ?').get(key);
          snapshots.set(key, row?.value ?? null);
        }
        return snapshots;
      }),
      restoreSnapshot: vi.fn(async (snapshots: Map<string, string | null>) => {
        for (const [key, value] of snapshots) {
          if (value === null) {
            db.prepare('DELETE FROM org_storage WHERE key = ?').run(key);
          } else {
            db.prepare('INSERT OR REPLACE INTO org_storage (key, value) VALUES (?, ?)').run(key, value);
          }
        }
      }),
    };

    vi.spyOn(orgStorageService, 'loadData').mockImplementation(storageMock.loadData);
    vi.spyOn(orgStorageService, 'saveData').mockImplementation(storageMock.saveData);
    vi.spyOn(orgStorageService, 'deleteData').mockImplementation(storageMock.deleteData);
    vi.spyOn(orgStorageService, 'snapshotKeys').mockImplementation(storageMock.snapshotKeys);
    vi.spyOn(orgStorageService, 'restoreSnapshot').mockImplementation(storageMock.restoreSnapshot);

    // Seed conversations/directives using org_storage JSON (actual production storage)
    const now = Date.now();
    const seedConvs = [
      {
        id: 'conv-1',
        title: 'Chat 1',
        projectId: 'project-1',
        teamId: null,
        backendConversationId: 'backend-1',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'conv-2',
        title: 'Chat 2',
        projectId: 'project-1',
        teamId: null,
        backendConversationId: 'backend-2',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'conv-3',
        title: 'Chat 3',
        projectId: 'project-2',
        teamId: null,
        backendConversationId: 'backend-3',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'conv-4',
        title: 'Chat 4',
        projectId: null,
        teamId: null,
        backendConversationId: 'backend-4',
        createdAt: now,
        updatedAt: now,
      },
    ];
    const seedDirs = [
      {
        id: 'dir-1',
        content: 'Task 1',
        projectId: 'project-1',
        teamId: null,
        backendConversationId: 'backend-1',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'dir-2',
        content: 'Task 2',
        projectId: 'project-1',
        teamId: null,
        backendConversationId: 'backend-2',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'dir-3',
        content: 'Task 3',
        projectId: 'project-2',
        teamId: null,
        backendConversationId: 'backend-3',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'dir-4',
        content: 'Task 4',
        projectId: null,
        teamId: null,
        backendConversationId: 'backend-4',
        createdAt: now,
        updatedAt: now,
      },
    ];

    // Store in org_storage as JSON (this is what orgStorageService actually uses)
    db.prepare('INSERT INTO org_storage (key, value) VALUES (?, ?)').run(CONVERSATIONS_KEY, JSON.stringify(seedConvs));
    db.prepare('INSERT INTO org_storage (key, value) VALUES (?, ?)').run(DIRECTIVES_KEY, JSON.stringify(seedDirs));
  });

  afterEach(() => {
    db.close();
    vi.clearAllMocks();
  });

  describe('previewMigration with real storage', () => {
    it('shows correct counts for conversations and directives', async () => {
      const orchestrator = new OrgMigrationOrchestrator();
      const preview = await orchestrator.previewMigration('project-1', 'team-1');

      expect(preview.conversationsToMigrate).toBe(2); // conv-1, conv-2
      expect(preview.directivesToMigrate).toBe(2); // dir-1, dir-2
    });

    it('detects ambiguous mappings (null/undefined projectId)', async () => {
      const orchestrator = new OrgMigrationOrchestrator();
      const preview = await orchestrator.previewMigration('project-1', 'team-1');

      expect(preview.ambiguousMappings.conversations.length).toBe(1); // conv-4
      expect(preview.ambiguousMappings.conversations[0].id).toBe('conv-4');
      expect(preview.ambiguousMappings.directives.length).toBe(1); // dir-4
      expect(preview.ambiguousMappings.directives[0].id).toBe('dir-4');
    });
  });

  describe('migrateProjectToTeam with real storage', () => {
    it('migrates conversations and preserves backend links', async () => {
      const orchestrator = new OrgMigrationOrchestrator();

      // Create target team first
      await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

      const result = await orchestrator.migrateProjectToTeam('project-1', 'team-1', {
        preserveChats: true,
        preserveTasks: true,
        preserveBackendLinks: true,
      });

      expect(result.success).toBe(true);
      expect(result.migratedConversations).toBe(2);
      expect(result.migratedDirectives).toBe(2);
      expect(result.migrationId).toBeDefined();

      // Verify team conversations created with backend links (stored in org_storage JSON)
      const teamConvsData = await orgStorageService.loadData('aionui:org-team-conversations');
      const teamConvs = teamConvsData ? JSON.parse(teamConvsData) : [];
      expect(teamConvs.length).toBe(2);
      expect(teamConvs.every((c) => c.backendConversationId)).toBe(true);
      expect(teamConvs.map((c) => c.backendConversationId).toSorted()).toEqual(['backend-1', 'backend-2']);

      // Verify team directives created with backend links
      const teamDirsData = await orgStorageService.loadData('aionui:org-team-directives');
      const teamDirs = teamDirsData ? JSON.parse(teamDirsData) : [];
      expect(teamDirs.length).toBe(2);
      expect(teamDirs.every((d) => d.backendConversationId)).toBe(true);
    });

    it('migrates without backend links when preserveBackendLinks is false', async () => {
      await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

      const orchestrator = new OrgMigrationOrchestrator();
      const result = await orchestrator.migrateProjectToTeam('project-1', 'team-1', {
        preserveBackendLinks: false,
      });

      expect(result.success).toBe(true);

      const teamConvsData = await orgStorageService.loadData('aionui:org-team-conversations');
      const teamConvs = teamConvsData ? JSON.parse(teamConvsData) : [];
      expect(teamConvs.every((c) => c.backendConversationId === null || c.backendConversationId === undefined)).toBe(
        true
      );

      const teamDirsData = await orgStorageService.loadData('aionui:org-team-directives');
      const teamDirs = teamDirsData ? JSON.parse(teamDirsData) : [];
      expect(teamDirs.every((d) => d.backendConversationId === null || d.backendConversationId === undefined)).toBe(
        true
      );
    });

    it('skips conversation migration when preserveChats is false', async () => {
      await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

      const orchestrator = new OrgMigrationOrchestrator();
      const result = await orchestrator.migrateProjectToTeam('project-1', 'team-1', {
        preserveChats: false,
        preserveTasks: true,
      });

      expect(result.success).toBe(true);
      expect(result.migratedConversations).toBe(0);
      expect(result.migratedDirectives).toBe(2);

      const teamConvsData = await orgStorageService.loadData('aionui:org-team-conversations');
      const teamConvs = teamConvsData ? JSON.parse(teamConvsData) : [];
      expect(teamConvs.length).toBe(0);
    });

    it('creates migration record with verified status', async () => {
      const team = await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

      const orchestrator = new OrgMigrationOrchestrator();
      const result = await orchestrator.migrateProjectToTeam('project-1', team.id);

      expect(result.success).toBe(true);

      // Migration record stored in org_storage JSON
      const migrationsData = await orgStorageService.loadData('aionui:org-project-migrations');
      const migrations = migrationsData ? JSON.parse(migrationsData) : [];
      const migration = migrations.find((m) => m.id === result.migrationId);
      expect(migration).toBeDefined();
      expect(migration.status).toBe('verified');
      expect(migration.projectId).toBe('project-1');
      expect(migration.teamId).toBe(team.id);
    });

    it('creates migration mappings for traceability', async () => {
      const team = await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

      const orchestrator = new OrgMigrationOrchestrator();
      await orchestrator.migrateProjectToTeam('project-1', team.id);

      // Migration mappings stored in org_storage JSON
      const mappingsData = await orgStorageService.loadData('aionui:org-project-migration-mappings');
      const mappings = mappingsData ? JSON.parse(mappingsData) : [];
      const projectMappings = mappings.filter((m) => m.projectId === 'project-1' && m.teamId === team.id);
      expect(projectMappings.length).toBeGreaterThan(0); // At least one mapping per migrated entity
    });
  });

  describe('verifyMigration with real storage', () => {
    it('verifies successful migration', async () => {
      const team = await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

      const orchestrator = new OrgMigrationOrchestrator();
      const result = await orchestrator.migrateProjectToTeam('project-1', team.id);
      const verification = await orchestrator.verifyMigration(result.migrationId);

      expect(verification.verified).toBe(true);
      expect(verification.issues).toHaveLength(0);
    });

    it('reports issues when team does not exist', async () => {
      const orchestrator = new OrgMigrationOrchestrator();
      const migrationService = new OrgProjectMigrationService();
      vi.spyOn(orgStorageService, 'loadData').mockImplementation(async (key) => {
        if (key === 'aionui:org-project-migrations') return JSON.stringify([]);
        if (key === 'aionui:org-project-migration-mappings') return JSON.stringify([]);
        if (key === 'aionui:org-teams') return JSON.stringify([]);
        return null;
      });
      vi.spyOn(orgStorageService, 'saveData').mockImplementation(async () => {});

      const migration = await migrationService.createMigration('project-1', 'non-existent-team');
      await migrationService.updateMigrationStatus(migration.id, 'verified');

      const verification = await orchestrator.verifyMigration(migration.id);
      expect(verification.verified).toBe(false);
      expect(verification.issues.some((i) => i.includes('not found'))).toBe(true);
    });
  });

  describe('rollback behavior (transactional)', () => {
    it('marks migration as failed on conversation migration error', async () => {
      const team = await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

      const orchestrator = new OrgMigrationOrchestrator();
      // Corrupt the conversation service to fail
      (orchestrator as any).conversationService.createConversation = vi
        .fn()
        .mockRejectedValue(new Error('DB connection lost'));

      const result = await orchestrator.migrateProjectToTeam('project-1', team.id, { preserveChats: true });

      expect(result.success).toBe(false);
      expect(result.error).toBe('DB connection lost');

      // Migration record should be marked failed (stored in org_storage JSON)
      const migrationsData = await orgStorageService.loadData('aionui:org-project-migrations');
      const migrations = migrationsData ? JSON.parse(migrationsData) : [];
      const migration = migrations.find((m) => m.id === result.migrationId);
      expect(migration?.status).toBe('failed');
      expect(migration?.error).toBe('DB connection lost');
    });

    it('verifies no partial records written after rollback', async () => {
      const team = await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

      const orchestrator = new OrgMigrationOrchestrator();
      // Force a failure after conversation migration starts
      (orchestrator as any).migrateConversations = vi.fn().mockRejectedValue(new Error('Partial failure'));

      const result = await orchestrator.migrateProjectToTeam('project-1', team.id, { preserveChats: true });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Partial failure');

      // Verify NO team conversations were created (rolled back) - stored in org_storage JSON
      const teamConvsData = await orgStorageService.loadData('aionui:org-team-conversations');
      const teamConvs = teamConvsData ? JSON.parse(teamConvsData) : [];
      expect(teamConvs.length).toBe(0);

      // Verify NO team directives were created (rolled back)
      const teamDirsData = await orgStorageService.loadData('aionui:org-team-directives');
      const teamDirs = teamDirsData ? JSON.parse(teamDirsData) : [];
      expect(teamDirs.length).toBe(0);

      // Migration record should be marked as failed, not left as 'migrated'
      const migrationsData = await orgStorageService.loadData('aionui:org-project-migrations');
      const migrations = migrationsData ? JSON.parse(migrationsData) : [];
      const migration = migrations.find((m) => m.id === result.migrationId);
      expect(migration?.status).toBe('failed');
      expect(migration?.error).toBe('Partial failure');
    });

    it('verifies rollback after successful conversation writes then directive failure', async () => {
      // This test injects failure AFTER conversations are written, verifying atomic rollback
      const team = await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

      const orchestrator = new OrgMigrationOrchestrator();

      // Allow conversations to succeed, then fail on directive migration
      // (migrateConversations runs first and succeeds, then migrateDirectives throws)
      (orchestrator as any).migrateDirectives = vi
        .fn()
        .mockRejectedValue(new Error('Directive DB failure after conversations written'));

      const result = await orchestrator.migrateProjectToTeam('project-1', team.id, {
        preserveChats: true,
        preserveTasks: true,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Directive DB failure after conversations written');

      // Verify NO team conversations exist (rolled back despite successful writes)
      const teamConvsData = await orgStorageService.loadData('aionui:org-team-conversations');
      const teamConvs = teamConvsData ? JSON.parse(teamConvsData) : [];
      expect(teamConvs.length).toBe(0);

      // Verify NO team directives exist
      const teamDirsData = await orgStorageService.loadData('aionui:org-team-directives');
      const teamDirs = teamDirsData ? JSON.parse(teamDirsData) : [];
      expect(teamDirs.length).toBe(0);

      // Migration record marked failed
      const migrationsData = await orgStorageService.loadData('aionui:org-project-migrations');
      const migrations = migrationsData ? JSON.parse(migrationsData) : [];
      const migration = migrations.find((m) => m.id === result.migrationId);
      expect(migration?.status).toBe('failed');
      expect(migration?.error).toBe('Directive DB failure after conversations written');
    });
  });

  describe('folder preservation (real isolated SQLite)', () => {
    const PROJECTS_KEY = 'aionui:org-projects';
    const PROJECT_FOLDER = path.join(os.tmpdir(), 'org-migration-folder-test');

    let orchestrator: OrgMigrationOrchestrator;

    const readFolderMappings = async () => {
      const data = await orgStorageService.loadData('aionui:org-project-migration-mappings');
      const mappings = data ? JSON.parse(data) : [];
      return mappings.filter((m: { recordKind?: string }) => m.recordKind === 'folder');
    };

    beforeEach(() => {
      vi.spyOn(orgStorageService, 'getDriver').mockResolvedValue(db);
      orchestrator = new OrgMigrationOrchestrator();
      db.prepare('INSERT OR REPLACE INTO org_storage (key, value) VALUES (?, ?)').run(
        PROJECTS_KEY,
        JSON.stringify([{ id: 'project-1', name: 'Project 1', workspacePath: PROJECT_FOLDER }])
      );
    });

    it('preserves the project folder path as the team boundary and records traceability', async () => {
      const result = await orchestrator.migrateProjectToTeam('project-1', 'team-1');
      expect(result.success).toBe(true);

      const boundary = await new OrgFolderBoundaryService(db).getBoundary('team-1');
      expect(boundary?.rootPath).toBe(PROJECT_FOLDER);

      const folderMappings = await readFolderMappings();
      expect(folderMappings).toHaveLength(1);
      expect(folderMappings[0].sourceRecordId).toBe(PROJECT_FOLDER);
      expect(folderMappings[0].targetRecordId).toBe(PROJECT_FOLDER);

      // Source project folder path is preserved physically (no move, record untouched)
      const projects = JSON.parse((await orgStorageService.loadData(PROJECTS_KEY))!);
      expect(projects.find((p: { id: string }) => p.id === 'project-1').workspacePath).toBe(PROJECT_FOLDER);
    });

    it('blocks folder preservation when the team grant was explicitly revoked', async () => {
      db.prepare('INSERT OR REPLACE INTO org_state (key, value, updated_at) VALUES (?, ?, ?)').run(
        'team_folder_boundary:team-1',
        'null',
        Date.now()
      );

      const preview = await orchestrator.previewMigration('project-1', 'team-1');
      expect(preview.folderConflict).toContain('explicitly revoked');

      const result = await orchestrator.migrateProjectToTeam('project-1', 'team-1');
      expect(result.success).toBe(false);
      expect(result.error).toContain('explicitly revoked');

      // Revocation is not overwritten and no folder mapping is recorded
      expect(await new OrgFolderBoundaryService(db).getBoundary('team-1')).toBeNull();
      expect(await readFolderMappings()).toHaveLength(0);
    });

    it('rejects a conflicting existing team boundary instead of overwriting it', async () => {
      const conflicting = path.join(os.tmpdir(), 'other-team-folder');
      await new OrgFolderBoundaryService(db).setBoundary('team-1', conflicting, true);

      const preview = await orchestrator.previewMigration('project-1', 'team-1');
      expect(preview.folderConflict).toContain('Conflicting team folder boundary');

      const result = await orchestrator.migrateProjectToTeam('project-1', 'team-1');
      expect(result.success).toBe(false);
      expect(result.error).toContain('Conflicting team folder boundary');

      // Existing grant untouched, no folder mapping recorded
      const boundary = await new OrgFolderBoundaryService(db).getBoundary('team-1');
      expect(boundary?.rootPath).toBe(conflicting);
      expect(await readFolderMappings()).toHaveLength(0);
    });

    it('is idempotent for folder preservation across re-runs', async () => {
      await orchestrator.migrateProjectToTeam('project-1', 'team-1');
      const second = await orchestrator.migrateProjectToTeam('project-1', 'team-1');
      expect(second.success).toBe(true);

      expect(await readFolderMappings()).toHaveLength(1);
      const boundary = await new OrgFolderBoundaryService(db).getBoundary('team-1');
      expect(boundary?.rootPath).toBe(PROJECT_FOLDER);
    });

    it('rolls back the created boundary and folder mapping on partial failure', async () => {
      const statusSpy = vi
        .spyOn(OrgProjectMigrationService.prototype, 'updateMigrationStatus')
        .mockRejectedValueOnce(new Error('status write failed'));

      const result = await orchestrator.migrateProjectToTeam('project-1', 'team-1');
      expect(result.success).toBe(false);

      expect(await new OrgFolderBoundaryService(db).getBoundary('team-1')).toBeNull();
      expect(await readFolderMappings()).toHaveLength(0);
      statusSpy.mockRestore();
    });

    it('restores a pre-existing boundary on rollback', async () => {
      await new OrgFolderBoundaryService(db).setBoundary('team-1', PROJECT_FOLDER, false);

      const statusSpy = vi
        .spyOn(OrgProjectMigrationService.prototype, 'updateMigrationStatus')
        .mockRejectedValueOnce(new Error('status write failed'));

      const result = await orchestrator.migrateProjectToTeam('project-1', 'team-1');
      expect(result.success).toBe(false);

      const boundary = await new OrgFolderBoundaryService(db).getBoundary('team-1');
      expect(boundary?.rootPath).toBe(PROJECT_FOLDER);
      expect(boundary?.allowSubfolders).toBe(false);
      statusSpy.mockRestore();
    });

    it('reopen check: boundary and folder mapping survive fresh instances', async () => {
      await orchestrator.migrateProjectToTeam('project-1', 'team-1');

      const reopenedOrchestrator = new OrgMigrationOrchestrator();
      const reopenedBoundaryService = new OrgFolderBoundaryService(db);

      const boundary = await reopenedBoundaryService.getBoundary('team-1');
      expect(boundary?.rootPath).toBe(PROJECT_FOLDER);
      expect(await readFolderMappings()).toHaveLength(1);

      const rerun = await reopenedOrchestrator.migrateProjectToTeam('project-1', 'team-1');
      expect(rerun.success).toBe(true);
      expect(await readFolderMappings()).toHaveLength(1);
    });

    it('cancelling at the review gate is a no-op: conflict stays blocked with zero writes', async () => {
      const conflicting = path.join(os.tmpdir(), 'other-team-folder');
      await new OrgFolderBoundaryService(db).setBoundary('team-1', conflicting, true);

      const preview = await orchestrator.previewMigration('project-1', 'team-1');
      expect(preview.folderConflict).toContain('Conflicting team folder boundary');

      // User cancels instead of choosing → apply must not run and must not write anything
      const result = await orchestrator.migrateProjectToTeam('project-1', 'team-1');
      expect(result.success).toBe(false);

      const teamConvsData = await orgStorageService.loadData('aionui:org-team-conversations');
      expect(teamConvsData ? JSON.parse(teamConvsData) : []).toHaveLength(0);
      const projects = JSON.parse((await orgStorageService.loadData(PROJECTS_KEY))!);
      expect(projects.find((p: { id: string }) => p.id === 'project-1').workspacePath).toBe(PROJECT_FOLDER);
      expect(await readFolderMappings()).toHaveLength(0);
    });

    it('preview → reviewed choice → apply resolves the conflict without widening the grant', async () => {
      const conflicting = path.join(os.tmpdir(), 'existing-team-root');
      await new OrgFolderBoundaryService(db).setBoundary('team-1', conflicting, true);

      const reviewed = await orchestrator.migrateProjectToTeam('project-1', 'team-1', {
        folderReview: { acceptExistingTeamRoot: true },
      });
      expect(reviewed.success).toBe(true);

      // Destination grant is reused unchanged — never widened or overwritten
      const boundary = await new OrgFolderBoundaryService(db).getBoundary('team-1');
      expect(boundary?.rootPath).toBe(conflicting);

      // Traceability records the project folder and the reused team root
      const folderMappings = await readFolderMappings();
      expect(folderMappings).toHaveLength(1);
      expect(folderMappings[0].sourceRecordId).toBe(PROJECT_FOLDER);
      expect(folderMappings[0].targetRecordId).toBe(conflicting);

      // Re-running after an authorized migration is a no-op
      const rerun = await orchestrator.migrateProjectToTeam('project-1', 'team-1', {
        folderReview: { acceptExistingTeamRoot: true },
      });
      expect(rerun.success).toBe(true);
      expect(await readFolderMappings()).toHaveLength(1);
    });
  });
});
