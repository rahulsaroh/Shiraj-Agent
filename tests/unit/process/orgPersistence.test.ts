/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createInMemoryTestDb, createTestDatabase } from '../pipeline/testDbHelper';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';
import { ALL_MIGRATIONS } from '@/process/services/database/migrations';
import { migration_v41 } from '@/process/services/database/migrations/migrationsV41';
import { OrgStorageService } from '@/process/services/org/orgStorageService';
import type { OrgStorageBundle, OrgAgentMember, OrgProject, OrgDepartmentNode } from '@/types/organization';

describe('Organization SQLite Persistence & Migration v33', () => {
  let db: ISqliteDriver;

  beforeEach(() => {
    db = createInMemoryTestDb();
  });

  afterEach(() => {
    db.close();
  });

  it('backs up and imports a legacy bundle only once', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'org-import-test-'));
    const service = new OrgStorageService(db);
    const options = { backupParent: parent, verifyWorkspaces: async () => {} };
    const bundle = {
      hierarchy: { rootCeo: { id: 'root-ceo', name: 'Legacy CEO' }, departments: [] },
      projects: [],
      members: [],
      teams: [],
      cronJobs: [],
    };
    try {
      await expect(service.importLegacyBundle(bundle, options)).resolves.toBe('imported');
      const [directory] = readdirSync(parent);
      expect(JSON.parse(readFileSync(join(parent, directory!, 'local-storage.json'), 'utf8'))).toEqual(bundle);
      expect(
        readFileSync(join(parent, directory!, 'aionui.db'))
          .subarray(0, 15)
          .toString()
      ).toBe('SQLite format 3');
      const backupDb = createTestDatabase(join(parent, directory!, 'aionui.db'));
      try {
        await expect(new OrgStorageService(backupDb).getFullBundle()).resolves.toBeNull();
      } finally {
        backupDb.close();
      }
      await expect(service.importLegacyBundle(bundle, options)).resolves.toBe('already-imported');
      expect(readdirSync(parent)).toEqual([directory]);
      await expect(service.getFullBundle()).resolves.toMatchObject({ hierarchy: bundle.hierarchy });
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it('preserves SQLite data if an import would overwrite it', async () => {
    const service = new OrgStorageService(db);
    await service.saveData('root_ceo', '{"name":"SQLite CEO"}');
    await expect(
      service.importLegacyBundle(
        {
          hierarchy: { rootCeo: { id: 'root-ceo', name: 'Legacy CEO' }, departments: [] },
          projects: [],
          members: [],
          cronJobs: [],
        },
        { verifyWorkspaces: async () => {} }
      )
    ).rejects.toThrow('SQLite data already exists');
    await expect(service.loadData('root_ceo')).resolves.toBe('{"name":"SQLite CEO"}');
  });

  it('adds legacy projects to a populated profile while preserving existing SQLite project fields', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'org-import-merge-'));
    const service = new OrgStorageService(db);
    const hierarchy: OrgStorageBundle['hierarchy'] = {
      rootCeo: {
        id: 'root-ceo',
        name: 'SQLite CEO',
        parentId: null,
        lastActiveAt: null,
        status: 'idle',
        ceoAgent: {
          id: 'ceo',
          canonicalAgentId: 'ceo',
          name: 'CEO',
          role: 'ceo',
          assignedTeamIds: [],
          lastActiveAt: null,
          status: 'idle',
        },
      },
      departments: [],
      lastUpdated: 1,
    };
    const project: OrgProject = {
      id: 'same',
      name: 'SQLite project',
      departmentId: 'department',
      status: 'active',
      teamIds: [],
    };
    const stored: OrgStorageBundle = {
      hierarchy,
      projects: [project],
      members: [],
      cronJobs: [],
    };
    try {
      expect(await service.saveFullBundle(stored)).toBe(true);
      const incoming = {
        ...stored,
        projects: [
          { ...project, name: 'Stale legacy project' },
          { ...project, id: 'legacy-only', name: 'Legacy project' },
        ],
      };
      await expect(
        service.importLegacyBundle(incoming, {
          backupParent: parent,
          verifyWorkspaces: async () => {},
        })
      ).resolves.toBe('imported');
      await expect(service.getFullBundle()).resolves.toMatchObject({
        projects: expect.arrayContaining([
          expect.objectContaining({ id: 'same', name: 'SQLite project' }),
          expect.objectContaining({ id: 'legacy-only', name: 'Legacy project' }),
        ]),
      });
      const [backup] = readdirSync(parent);
      const backupDriver = createTestDatabase(join(parent, backup!, 'aionui.db'));
      try {
        const backupProjects = await new OrgStorageService(backupDriver).getProjects();
        expect(backupProjects.map((item) => item.id)).toEqual(['same']);
      } finally {
        backupDriver.close();
      }
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it('rolls back all imported rows if the version marker cannot be committed', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'org-import-rollback-'));
    const service = new OrgStorageService(db);
    const options = { backupParent: parent, verifyWorkspaces: async () => {} };
    const bundle = {
      hierarchy: { rootCeo: { id: 'root-ceo', name: 'Legacy CEO' }, departments: [] },
      projects: [],
      members: [],
      teams: [],
      cronJobs: [],
    };
    db.exec(`CREATE TRIGGER block_import_marker BEFORE INSERT ON org_state
      WHEN NEW.key = 'org_local_storage_import_v1'
      BEGIN SELECT RAISE(ABORT, 'test marker failure'); END`);
    try {
      await expect(service.importLegacyBundle(bundle, options)).rejects.toThrow('test marker failure');
      await expect(service.getFullBundle()).resolves.toBeNull();
      db.exec('DROP TRIGGER block_import_marker');
      await expect(service.importLegacyBundle(bundle, options)).resolves.toBe('imported');
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it('runs migration v33 up and creates org_members, org_departments, org_projects, org_state', () => {
    const migration33 = ALL_MIGRATIONS.find((m) => m.version === 33);
    expect(migration33).toBeDefined();

    migration33!.up(db);

    // Verify org_members table exists
    const memberTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='org_members'").get() as
      | { name: string }
      | undefined;
    expect(memberTable?.name).toBe('org_members');

    // Verify org_departments table exists
    const deptTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='org_departments'")
      .get() as { name: string } | undefined;
    expect(deptTable?.name).toBe('org_departments');

    // Verify org_projects table exists
    const projTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='org_projects'").get() as
      | { name: string }
      | undefined;
    expect(projTable?.name).toBe('org_projects');

    // Verify org_state table exists
    const stateTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='org_state'").get() as
      | { name: string }
      | undefined;
    expect(stateTable?.name).toBe('org_state');

    // Verify down migration drops the tables
    migration33!.down(db);
    const memberTableAfter = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='org_members'")
      .get();
    expect(memberTableAfter).toBeFalsy();
  });

  it('saves and retrieves global members with skills and system prompts', async () => {
    const service = new OrgStorageService(db);
    const member: OrgAgentMember = {
      id: 'member-coder-1',
      canonicalAgentId: 'canonical-coder-1',
      name: 'Alice Coder',
      role: 'specialist',
      title: 'Fullstack Engineer',
      skills: ['react', 'typescript', 'sqlite'],
      systemPrompt: 'You are an expert fullstack engineer.',
      assignedTeamIds: [],
      lastActiveAt: 1000,
      status: 'idle',
    };

    const saved = await service.saveMember(member);
    expect(saved).toBe(true);

    const members = await service.getMembers();
    expect(members).toHaveLength(1);
    expect(members[0].id).toBe('member-coder-1');
    expect(members[0].name).toBe('Alice Coder');
    expect(members[0].skills).toEqual(['react', 'typescript', 'sqlite']);
    expect(members[0].systemPrompt).toBe('You are an expert fullstack engineer.');

    // Update member
    await service.saveMember({
      ...member,
      name: 'Alice Senior Coder',
      skills: ['react', 'typescript', 'sqlite', 'bun'],
    });

    const updated = await service.getMembers();
    expect(updated).toHaveLength(1);
    expect(updated[0].name).toBe('Alice Senior Coder');
    expect(updated[0].skills).toContain('bun');

    // Delete member
    await service.deleteMember('member-coder-1');
    const afterDelete = await service.getMembers();
    expect(afterDelete).toHaveLength(0);
  });

  it('saves and retrieves projects with memberIds array', async () => {
    const service = new OrgStorageService(db);
    const project: OrgProject = {
      id: 'proj-gateway',
      name: 'API Gateway',
      departmentId: 'dept-engineering',
      teamIds: [],
      memberIds: ['member-coder-1', 'member-designer-1'],
      workspacePath: '/company/engineering/gateway',
      goal: 'Build the unified API gateway',
      status: 'active',
    };

    const saved = await service.saveProject(project);
    expect(saved).toBe(true);

    const projects = await service.getProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0].id).toBe('proj-gateway');
    expect(projects[0].memberIds).toEqual(['member-coder-1', 'member-designer-1']);
    expect(projects[0].workspacePath).toBe('/company/engineering/gateway');

    await service.deleteProject('proj-gateway');
    const afterDelete = await service.getProjects();
    expect(afterDelete).toHaveLength(0);
  });

  it('saves and retrieves complete org storage bundle transactionally', async () => {
    const service = new OrgStorageService(db);
    const now = Date.now();

    const member1: OrgAgentMember = {
      id: 'm1',
      canonicalAgentId: 'c-m1',
      name: 'Dev One',
      role: 'specialist',
      skills: ['ts'],
      assignedTeamIds: [],
      lastActiveAt: now,
      status: 'idle',
    };
    const member2: OrgAgentMember = {
      id: 'm2',
      canonicalAgentId: 'c-m2',
      name: 'Dev Two',
      role: 'specialist',
      skills: ['python'],
      assignedTeamIds: [],
      lastActiveAt: now,
      status: 'idle',
    };

    const dept: OrgDepartmentNode = {
      id: 'dept-eng',
      name: 'Engineering',
      parentDepartmentId: null,
      workspacePath: '/org/eng',
      departmentCeoAgent: member1,
      teams: [],
      linkedProjects: [],
      lastActiveAt: now,
      status: 'idle',
    };

    const project: OrgProject = {
      id: 'p1',
      name: 'Core API',
      departmentId: 'dept-eng',
      teamIds: [],
      memberIds: ['m1', 'm2'],
      workspacePath: '/org/eng/api',
      status: 'active',
    };

    const bundle: OrgStorageBundle = {
      hierarchy: {
        rootCeo: {
          id: 'root-ceo',
          name: 'Executive Board',
          parentId: null,
          ceoAgent: {
            id: 'agent-ceo',
            canonicalAgentId: 'c-ceo',
            name: 'Root CEO',
            role: 'ceo',
            assignedTeamIds: [],
            lastActiveAt: now,
            status: 'idle',
          },
          status: 'idle',
          lastActiveAt: now,
        },
        departments: [dept],
        lastUpdated: now,
      },
      projects: [project],
      members: [member1, member2],
      cronJobs: [],
      activeScope: 'organization',
    };

    const saved = await service.saveFullBundle(bundle);
    expect(saved).toBe(true);

    const loaded = await service.getFullBundle();
    expect(loaded).not.toBeNull();
    expect(loaded!.hierarchy.rootCeo.name).toBe('Executive Board');
    expect(loaded!.hierarchy.departments).toHaveLength(1);
    expect(loaded!.hierarchy.departments[0].id).toBe('dept-eng');
    expect(loaded!.projects).toHaveLength(1);
    expect(loaded!.projects[0].memberIds).toEqual(['m1', 'm2']);
    expect(loaded!.members).toHaveLength(2);
    expect(loaded!.activeScope).toBe('organization');
  });

  it('runs migration v35 and adds team_ids column to org_projects', () => {
    const migration35 = ALL_MIGRATIONS.find((m) => m.version === 35);
    expect(migration35).toBeDefined();

    migration35!.up(db);

    const columns = (db.pragma('table_info(org_projects)') as Array<{ name: string }>).map((c) => c.name);
    expect(columns).toContain('team_ids');
  });

  it('persists and retrieves project teamIds and mode via saveProjects', async () => {
    const service = new OrgStorageService(db);
    const proj: OrgProject = {
      id: 'proj-team-test',
      name: 'Team Persistence Test',
      departmentId: 'dept-eng',
      teamIds: ['team-alpha', 'team-beta'],
      memberIds: [],
      mode: 'organization',
      status: 'active',
    };

    const saved = await service.saveProjects([proj], 'organization');
    expect(saved).toBe(true);

    const projects = await service.getProjects('organization');
    const loaded = projects.find((p) => p.id === 'proj-team-test');
    expect(loaded).toBeDefined();
    expect(loaded?.teamIds).toEqual(['team-alpha', 'team-beta']);
    expect(loaded?.mode).toBe('organization');
  });

  it('deletes a project only from the requested scope and keeps its sibling', async () => {
    const service = new OrgStorageService(db);
    const kept: OrgProject = {
      id: 'keep-assignment',
      name: 'News',
      departmentId: 'dept-eng',
      teamIds: ['team-news'],
      status: 'active',
    };
    const duplicate: OrgProject = { ...kept, id: 'remove-assignment', teamIds: [] };
    await service.saveProjects([kept, duplicate], 'organization');
    await service.saveProjects([], 'workplace', duplicate.id);
    expect((await service.getProjects('organization')).map((project) => project.id)).toContain(duplicate.id);
    await service.saveProjects([], 'organization', duplicate.id);
    expect((await service.getProjects('organization')).map((project) => project.id)).toEqual([kept.id]);
  });

  it('skips invalid project rows during saveProjects without rejecting valid rows', async () => {
    const service = new OrgStorageService(db);
    const validProj: OrgProject = {
      id: 'proj-valid',
      name: 'Valid Project',
      departmentId: 'dept-eng',
      teamIds: ['team-1'],
      status: 'active',
    };
    const invalidProj: any = {
      id: '', // invalid empty id
      name: 'Invalid Project',
    };

    const saved = await service.saveProjects([invalidProj, validProj], 'organization');
    expect(saved).toBe(true);

    const projects = await service.getProjects('organization');
    expect(projects.some((p) => p.id === 'proj-valid')).toBe(true);
    expect(projects.some((p) => p.id === '')).toBe(false);
  });

  it('migration v41 adds org_directives execution-target columns idempotently', () => {
    const columnNames = () =>
      db
        .prepare("SELECT name FROM pragma_table_info('org_directives')")
        .all()
        .map((row) => (row as { name?: unknown }).name);
    const added = ['target_type', 'target_id', 'backend_conversation_id', 'files_json', 'system_prompt'];
    expect(columnNames()).toEqual(expect.arrayContaining(added));

    // Simulate a pre-v41 database, then run the v41 upgrade path.
    for (const column of added) db.exec(`ALTER TABLE org_directives DROP COLUMN ${column}`);
    expect(columnNames()).not.toEqual(expect.arrayContaining(added));

    migration_v41.up(db);
    expect(columnNames()).toEqual(expect.arrayContaining(added));

    // Re-running is a no-op (guarded by pragma_table_info).
    expect(() => migration_v41.up(db)).not.toThrow();
    expect(columnNames()).toEqual(expect.arrayContaining(added));
    expect(ALL_MIGRATIONS.find((m) => m.version === 41)).toBeDefined();
  });

  it('deleteDepartment removes the department row and its child projects in SQLite', async () => {
    const service = new OrgStorageService(db);
    const now = Date.now();
    db.prepare(
      'INSERT INTO org_departments (id, name, workspace_path, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run('dept-to-delete', 'Temp Dept', '/tmp/dept', 'idle', now, now);
    db.prepare(
      'INSERT INTO org_departments (id, name, workspace_path, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run('dept-to-keep', 'Keep Dept', '/tmp/keep', 'idle', now, now);

    await service.saveProjects(
      [
        { id: 'proj-gone', name: 'Gone', departmentId: 'dept-to-delete', teamIds: [], status: 'active' },
        { id: 'proj-stay', name: 'Stay', departmentId: 'dept-to-keep', teamIds: [], status: 'active' },
      ],
      'organization'
    );

    const deleted = await service.deleteDepartment('dept-to-delete');
    expect(deleted).toBe(true);
    expect((await service.getDepartments()).map((d) => d.id)).toEqual(['dept-to-keep']);
    expect((await service.getProjects('organization')).map((p) => p.id)).toEqual(['proj-stay']);
  });
});
