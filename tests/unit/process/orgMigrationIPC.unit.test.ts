import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@/process/services/database/drivers/BetterSqlite3Driver', async () => {
  const { createInMemoryTestDb } = await import('../pipeline/testDbHelper');
  const TestDriver = function () {
    return createInMemoryTestDb();
  } as unknown as typeof import('@/process/services/database/drivers/BetterSqlite3Driver').BetterSqlite3Driver;
  return { BetterSqlite3Driver: TestDriver };
});

import { orgStorageService } from '../../../packages/desktop/src/process/services/org/orgStorageService';
import { orgTeamService } from '../../../packages/desktop/src/process/services/org/orgTeamService';

// Mock ipcMain before importing orgBridge - use vi.hoisted to avoid hoisting issues
const { mockHandle, mockOn } = vi.hoisted(() => ({
  mockHandle: vi.fn(),
  mockOn: vi.fn(),
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: mockHandle,
    on: mockOn,
    removeHandler: vi.fn(),
    removeAllListeners: vi.fn(),
  },
}));

// Initialize the org bridge handlers
import { registerOrgBridge } from '../../../packages/desktop/src/process/bridge/orgBridge';

describe('org:teamMigration IPC handlers', () => {
  beforeEach(async () => {
    // Reset mocks
    mockHandle.mockReset();
    mockOn.mockReset();

    // Reset storage state
    await orgStorageService.saveData('aionui:org-project-migrations', '[]');
    await orgStorageService.saveData('aionui:org-project-migration-mappings', '[]');
    await orgStorageService.saveData('aionui:org-conversations', '[]', false, { replaceAll: true });
    await orgStorageService.saveData('aionui:org-directives', '[]');
    await orgStorageService.saveData('aionui:org-team-conversations', '[]');
    await orgStorageService.saveData('aionui:org-team-directives', '[]');

    // Register handlers
    registerOrgBridge();
  });

  it('org:teamMigration:preview returns preview with conversation/directive counts', async () => {
    // Seed source project data
    await orgStorageService.saveData(
      'aionui:org-conversations',
      JSON.stringify([
        { id: 'conv-1', projectId: 'project-1', title: 'Chat 1' },
        { id: 'conv-2', projectId: 'project-1', title: 'Chat 2' },
      ])
    );
    await orgStorageService.saveData(
      'aionui:org-directives',
      JSON.stringify([{ id: 'dir-1', projectId: 'project-1', title: 'Task 1' }])
    );

    // Get the registered handler
    const previewCall = mockHandle.mock.calls.find((c) => c[0] === 'org:teamMigration:preview');
    expect(previewCall).toBeDefined();
    const handler = previewCall[1];

    // Invoke handler with event and params
    const mockEvent = { sender: { send: vi.fn() } };
    const result = await handler(mockEvent, { projectId: 'project-1', teamId: 'team-1' });

    expect(result.conversationsToMigrate).toBe(2);
    expect(result.directivesToMigrate).toBe(1);
    expect(result.ambiguousMappings.conversations).toHaveLength(0);
    expect(result.ambiguousMappings.directives).toHaveLength(0);
    expect(result.options.preserveChats).toBe(true);
    expect(result.options.preserveTasks).toBe(true);
  });

  it('org:teamMigration:preview returns zero counts for empty project', async () => {
    const previewCall = mockHandle.mock.calls.find((c) => c[0] === 'org:teamMigration:preview');
    const handler = previewCall[1];
    const mockEvent = { sender: { send: vi.fn() } };
    const result = await handler(mockEvent, { projectId: 'empty-project', teamId: 'team-1' });

    expect(result.conversationsToMigrate).toBe(0);
    expect(result.directivesToMigrate).toBe(0);
  });

  it('org:teamMigration:migrate performs migration and returns result', async () => {
    const team = await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

    // Seed source project data
    await orgStorageService.saveData(
      'aionui:org-conversations',
      JSON.stringify([{ id: 'conv-1', projectId: 'project-1', title: 'Chat 1' }])
    );
    await orgStorageService.saveData(
      'aionui:org-directives',
      JSON.stringify([{ id: 'dir-1', projectId: 'project-1', title: 'Task 1' }])
    );

    const migrateCall = mockHandle.mock.calls.find((c) => c[0] === 'org:teamMigration:migrate');
    expect(migrateCall).toBeDefined();
    const handler = migrateCall[1];
    const mockEvent = { sender: { send: vi.fn() } };
    const result = await handler(mockEvent, {
      projectId: 'project-1',
      teamId: team.id,
      preserveChats: true,
      preserveTasks: true,
    });

    expect(result.success).toBe(true);
    expect(result.migrationId).toBeDefined();
    expect(result.migratedConversations).toBe(1);
    expect(result.migratedDirectives).toBe(1);

    // Verify team-scoped records created
    const teamConvsData = await orgStorageService.loadData('aionui:org-team-conversations');
    const teamConvs = teamConvsData ? JSON.parse(teamConvsData) : [];
    expect(teamConvs.length).toBe(1);
    expect(teamConvs[0].teamId).toBe(team.id);

    const teamDirsData = await orgStorageService.loadData('aionui:org-team-directives');
    const teamDirs = teamDirsData ? JSON.parse(teamDirsData) : [];
    expect(teamDirs.length).toBe(1);
    expect(teamDirs[0].teamId).toBe(team.id);
  });

  it('org:teamMigration:verify returns verified=true for completed migration', async () => {
    const team = await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

    // Seed and migrate
    await orgStorageService.saveData(
      'aionui:org-conversations',
      JSON.stringify([{ id: 'conv-1', projectId: 'project-1', title: 'Chat 1' }])
    );
    const migrateCall = mockHandle.mock.calls.find((c) => c[0] === 'org:teamMigration:migrate');
    const migrateHandler = migrateCall[1];
    const mockEvent = { sender: { send: vi.fn() } };
    const migrateResult = await migrateHandler(mockEvent, { projectId: 'project-1', teamId: team.id });

    const verifyCall = mockHandle.mock.calls.find((c) => c[0] === 'org:teamMigration:verify');
    expect(verifyCall).toBeDefined();
    const verifyHandler = verifyCall[1];
    const verification = await verifyHandler(mockEvent, { migrationId: migrateResult.migrationId });

    expect(verification.verified).toBe(true);
    expect(verification.issues).toHaveLength(0);
  });

  it('org:teamMigration:verify returns verified=false for failed migration', async () => {
    const team = await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

    const { OrgMigrationOrchestrator } =
      await import('../../../packages/desktop/src/process/services/org/orgTeamPermanenceService');
    const orchestrator = new OrgMigrationOrchestrator();

    // Force a failure
    (orchestrator as any).migrateConversations = vi.fn().mockRejectedValue(new Error('DB error'));
    const migrateResult = await orchestrator.migrateProjectToTeam('project-1', team.id);

    const verifyCall = mockHandle.mock.calls.find((c) => c[0] === 'org:teamMigration:verify');
    expect(verifyCall).toBeDefined();
    const verifyHandler = verifyCall[1];
    const mockEvent = { sender: { send: vi.fn() } };
    const verification = await verifyHandler(mockEvent, { migrationId: migrateResult.migrationId });

    expect(verification.verified).toBe(false);
    // Failed migration will have status 'failed', not 'verified'
    expect(verification.issues.some((i) => i.includes('status is failed') || i.includes('expected verified'))).toBe(
      true
    );
  });

  it('org:teamMigration:list returns all migrations', async () => {
    const team = await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

    await orgStorageService.saveData(
      'aionui:org-conversations',
      JSON.stringify([{ id: 'conv-1', projectId: 'project-1', title: 'Chat 1' }])
    );
    const migrateCall = mockHandle.mock.calls.find((c) => c[0] === 'org:teamMigration:migrate');
    const migrateHandler = migrateCall[1];
    const mockEvent = { sender: { send: vi.fn() } };

    // Create two migrations
    await migrateHandler(mockEvent, { projectId: 'project-1', teamId: team.id });
    await migrateHandler(mockEvent, { projectId: 'project-2', teamId: team.id });

    const listCall = mockHandle.mock.calls.find((c) => c[0] === 'org:teamMigration:list');
    expect(listCall).toBeDefined();
    const listHandler = listCall[1];
    const migrations = await listHandler(mockEvent, {});

    expect(migrations.length).toBe(2);
    expect(migrations.every((m) => m.projectId && m.teamId)).toBe(true);
  });

  it('org:teamMigration:migrate rolls back on directive failure after conversations written', async () => {
    const team = await orgTeamService.createTeam('Target Team', 'dept-1', '/path/to/folder', null, []);

    await orgStorageService.saveData(
      'aionui:org-conversations',
      JSON.stringify([{ id: 'conv-1', projectId: 'project-1', title: 'Chat 1' }])
    );
    await orgStorageService.saveData(
      'aionui:org-directives',
      JSON.stringify([{ id: 'dir-1', projectId: 'project-1', title: 'Task 1' }])
    );

    // Mock the private method on the prototype to affect all instances
    const { OrgMigrationOrchestrator } =
      await import('../../../packages/desktop/src/process/services/org/orgTeamPermanenceService');
    const originalMigrateDirectives = OrgMigrationOrchestrator.prototype['migrateDirectives'];
    (OrgMigrationOrchestrator.prototype as any)['migrateDirectives'] = vi
      .fn()
      .mockRejectedValue(new Error('Directive DB failure after conversations written'));

    const migrateCall = mockHandle.mock.calls.find((c) => c[0] === 'org:teamMigration:migrate');
    const migrateHandler = migrateCall[1];
    const mockEvent = { sender: { send: vi.fn() } };
    const result = await migrateHandler(mockEvent, {
      projectId: 'project-1',
      teamId: team.id,
      preserveChats: true,
      preserveTasks: true,
    });

    // Restore original method
    (OrgMigrationOrchestrator.prototype as any)['migrateDirectives'] = originalMigrateDirectives;

    expect(result.success).toBe(false);
    expect(result.error).toBe('Directive DB failure after conversations written');

    // Verify rollback: NO team conversations (despite successful conversation writes)
    const teamConvsData = await orgStorageService.loadData('aionui:org-team-conversations');
    const teamConvs = teamConvsData ? JSON.parse(teamConvsData) : [];
    expect(teamConvs.length).toBe(0);

    // Verify NO team directives
    const teamDirsData = await orgStorageService.loadData('aionui:org-team-directives');
    const teamDirs = teamDirsData ? JSON.parse(teamDirsData) : [];
    expect(teamDirs.length).toBe(0);

    // Migration marked failed
    const migrationsData = await orgStorageService.loadData('aionui:org-project-migrations');
    const migrations = migrationsData ? JSON.parse(migrationsData) : [];
    const migration = migrations.find((m) => m.id === result.migrationId);
    expect(migration?.status).toBe('failed');
  });
});
