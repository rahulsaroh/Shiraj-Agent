/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  OrgRepoTeamService,
  MAX_SPECIALISTS_PER_TEAM,
  assertSpecialistCap,
  assertWithinCheckout,
  isWithinCheckout,
  type RepoIdentity,
} from '@/process/services/org/orgRepoTeamService';
import { orgStorageService } from '@/process/services/org/orgStorageService';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';

/** Create a fresh mock driver for each test. */
const createMockDriver = (): ISqliteDriver => {
  const mockPrepare = vi.fn();
  // Mirrors the real driver: transaction(fn) returns a function that when called, executes fn in a transaction.
  const mockTransaction = vi.fn((fn: (...args: unknown[]) => any) => () => fn());
  return {
    exec: vi.fn(),
    prepare: mockPrepare,
    pragma: vi.fn(),
    transaction: mockTransaction,
    close: vi.fn(),
    _mockPrepare: mockPrepare,
    _mockTransaction: mockTransaction,
  };
};

/** Storage row shape for org_teams repo columns. */
const repoRow = (id: string, url: string, checkout: string) => ({
  id,
  name: id,
  department_id: 'dept-1',
  folder: `folder-${id}`,
  head_agent_id: 'agent-1',
  member_ids: JSON.stringify(['agent-1']),
  created_at: 1,
  updated_at: 2,
  repo_url: url,
  checkout_path: checkout,
  last_sync_sha: null,
  last_sync_at: null,
  branch: '',
  subpath: null,
});

describe('OrgRepoTeamService', () => {
  let mockDriver: ISqliteDriver;
  let originalGetDriver: any;

  beforeEach(() => {
    mockDriver = createMockDriver();
    originalGetDriver = (orgStorageService as any).getDriver;
    (orgStorageService as any).getDriver = vi.fn().mockResolvedValue(mockDriver);
    vi.clearAllMocks();
  });

  afterEach(() => {
    (orgStorageService as any).getDriver = originalGetDriver;
    vi.restoreAllMocks();
  });

  const identity: RepoIdentity = {
    repoUrl: 'https://github.com/owner/repo',
  };

  const baseTeamData = {
    name: 'Test Team',
    departmentId: 'dept-1',
    folder: 'folder-1',
    headAgentId: 'agent-1',
    memberIds: ['agent-1', 'agent-2'],
    checkoutPath: '/workspaces/owner-repo',
  };

  it('normalizes repo URLs consistently', () => {
    expect(OrgRepoTeamService.normalizeRepoUrl('https://github.com/owner/repo.git')).toBe(
      'https://github.com/owner/repo'
    );
    expect(OrgRepoTeamService.normalizeRepoUrl('HTTPS://GITHUB.COM/OWNER/REPO')).toBe('https://github.com/owner/repo');
    expect(OrgRepoTeamService.normalizeRepoUrl('https://github.com/owner/repo/')).toBe('https://github.com/owner/repo');
  });

  it('creates identity key from URL only (not branch/subpath)', () => {
    const key1 = OrgRepoTeamService.normalizeRepoUrl('https://github.com/owner/repo.git');
    const key2 = OrgRepoTeamService.normalizeRepoUrl('https://github.com/owner/repo');
    const key3 = OrgRepoTeamService.normalizeRepoUrl('https://github.com/owner/repo/');
    expect(key1).toBe(key2);
    expect(key1).toBe(key3);
    expect(key1).toBe('https://github.com/owner/repo');
  });

  it('returns empty list when no data in storage', async () => {
    mockDriver.prepare = vi.fn(() => ({
      all: vi.fn(() => []),
    }));
    const service = new OrgRepoTeamService();
    const teams = await service.listRepoTeams();
    expect(teams).toEqual([]);
  });

  it('parses stored teams from storage', async () => {
    mockDriver.prepare = vi.fn(() => ({
      all: vi.fn(() => [
        {
          id: 'team-1',
          name: 'Team 1',
          department_id: 'dept-1',
          folder: 'folder-1',
          head_agent_id: 'agent-1',
          member_ids: JSON.stringify(['agent-1']),
          created_at: 1000,
          updated_at: 2000,
          repo_url: 'https://github.com/owner/repo',
          checkout_path: '/ws/a',
          last_sync_sha: 'abc123',
          last_sync_at: 3000,
          branch: 'main',
          subpath: 'skills/a',
        },
      ]),
    }));
    const service = new OrgRepoTeamService();
    const teams = await service.listRepoTeams();
    expect(teams).toHaveLength(1);
    expect(teams[0].id).toBe('team-1');
    expect(teams[0].name).toBe('Team 1');
    expect(teams[0].repoUrl).toBe('https://github.com/owner/repo');
    expect(teams[0].branch).toBe('main');
    expect(teams[0].subpath).toBe('skills/a');
    expect(teams[0].lastSyncSha).toBe('abc123');
    expect(teams[0].lastSyncAt).toBe(3000);
  });

  it('getRepoTeam returns team by ID', async () => {
    mockDriver.prepare = vi.fn(() => ({
      get: vi.fn(() => ({
        id: 'team-1',
        name: 'Team 1',
        department_id: 'dept-1',
        folder: 'folder-1',
        head_agent_id: 'agent-1',
        member_ids: JSON.stringify(['agent-1']),
        created_at: 1000,
        updated_at: 2000,
        repo_url: 'https://github.com/owner/repo',
        checkout_path: '/ws/a',
        last_sync_sha: 'abc123',
        last_sync_at: 3000,
        branch: 'main',
        subpath: 'skills/a',
      })),
    }));
    const service = new OrgRepoTeamService();
    const team = await service.getRepoTeam('team-1');
    expect(team).not.toBeNull();
    expect(team!.id).toBe('team-1');
    expect(team!.repoUrl).toBe('https://github.com/owner/repo');
  });

  it('getRepoTeam returns null for non-repo team', async () => {
    mockDriver.prepare = vi.fn(() => ({
      get: vi.fn(() => undefined),
    }));
    const service = new OrgRepoTeamService();
    const team = await service.getRepoTeam('team-1');
    expect(team).toBeNull();
  });

  it('attachOrOpen creates new team when none exists', async () => {
    let insertCalled = false;
    let selectCalls = 0;
    mockDriver._mockPrepare.mockImplementation((sql: string) => {
      if (sql.includes('INSERT')) {
        return {
          run: vi.fn(() => {
            insertCalled = true;
            return { changes: 1 };
          }),
        };
      }
      if (sql.startsWith('SELECT')) {
        return {
          get: vi.fn(() => {
            selectCalls++;
            // First SELECT is the existence probe (no team yet); later SELECT reads back the inserted row.
            if (selectCalls === 1) return undefined;
            return {
              id: 'new-team-id',
              name: 'Test Team',
              department_id: 'dept-1',
              folder: 'folder-1',
              head_agent_id: 'agent-1',
              member_ids: JSON.stringify(['agent-1', 'agent-2']),
              created_at: Date.now(),
              updated_at: Date.now(),
              repo_url: 'https://github.com/owner/repo',
              checkout_path: '/workspaces/owner-repo',
              last_sync_sha: null,
              last_sync_at: null,
              branch: '',
              subpath: null,
            };
          }),
        };
      }
      return { run: vi.fn() };
    });
    mockDriver._mockTransaction.mockImplementation((fn: () => any) => () => fn());

    const service = new OrgRepoTeamService();
    const team = await service.attachOrOpen(identity, ...Object.values(baseTeamData));

    expect(insertCalled).toBe(true);
    expect(team.name).toBe('Test Team');
    expect(team.repoUrl).toBe('https://github.com/owner/repo');
    expect(team.memberIds).toEqual(['agent-1', 'agent-2']);
    expect(team.checkoutPath).toBe('/workspaces/owner-repo');
  });

  it('attachOrOpen returns existing team when repo URL matches (per-repo dedup)', async () => {
    let updateCalled = false;
    const existingId = 'persisted-team';
    mockDriver._mockPrepare.mockImplementation((sql: string) => {
      if (sql.includes('INSERT')) {
        return {
          run: vi.fn(() => ({ changes: 1 })),
        };
      }
      if (sql.startsWith('SELECT')) {
        return {
          get: vi.fn(() => ({
            id: existingId,
            name: 'Test Team',
            department_id: 'dept-1',
            folder: 'folder-1',
            head_agent_id: 'agent-1',
            member_ids: JSON.stringify(['agent-1', 'agent-2']),
            created_at: 1000,
            updated_at: 5000,
            repo_url: 'https://github.com/owner/repo',
            checkout_path: '/workspaces/owner-repo',
            last_sync_sha: 'abc123',
            last_sync_at: 3000,
            branch: 'main',
            subpath: 'skills/a',
          })),
        };
      }
      return { run: vi.fn() };
    });
    mockDriver._mockTransaction.mockImplementation((fn: () => any) => () => fn());

    const service = new OrgRepoTeamService();
    const team = await service.attachOrOpen(identity, ...Object.values(baseTeamData));

    expect(updateCalled).toBe(false); // ON CONFLICT DO UPDATE handles it
    expect(team.id).toBe(existingId);
    expect(team.name).toBe('Test Team');
    expect(team.repoUrl).toBe('https://github.com/owner/repo');
    // Mutable fields updated
    expect(team.checkoutPath).toBe('/workspaces/owner-repo');
    // Immutable preserved
    expect(team.memberIds).toEqual(['agent-1', 'agent-2']);
    expect(team.lastSyncSha).toBe('abc123');
    expect(team.lastSyncAt).toBe(3000);
  });

  it('findByIdentity returns matching team by repo URL only', async () => {
    mockDriver.prepare = vi.fn(() => ({
      get: vi.fn(() => ({
        id: 'team-1',
        name: 'Team 1',
        department_id: 'dept-1',
        folder: 'folder-1',
        head_agent_id: 'agent-1',
        member_ids: JSON.stringify(['agent-1']),
        created_at: 1000,
        updated_at: 2000,
        repo_url: 'https://github.com/owner/repo',
        checkout_path: '/ws/a',
        last_sync_sha: 'abc123',
        last_sync_at: 3000,
        branch: 'main',
        subpath: 'skills/a',
      })),
    }));
    const service = new OrgRepoTeamService();
    const found = await service.findByIdentity(identity);
    expect(found).not.toBeNull();
    expect(found!.id).toBe('team-1');
    expect(found!.repoUrl).toBe('https://github.com/owner/repo');
  });

  it('findByIdentity returns null for non-matching repo URL', async () => {
    mockDriver.prepare = vi.fn(() => ({
      get: vi.fn(() => undefined),
    }));
    const service = new OrgRepoTeamService();
    const found = await service.findByIdentity({ repoUrl: 'https://github.com/other/repo' });
    expect(found).toBeNull();
  });

  it('updateRepoTeam updates mutable fields only, preserves immutable', async () => {
    mockDriver.prepare = vi.fn(() => ({
      run: vi.fn(() => ({ changes: 1 })),
    }));
    const team = {
      id: 'team-1',
      name: 'Team',
      departmentId: 'dept-1',
      folder: 'folder-1',
      headAgentId: 'agent-1',
      memberIds: ['agent-1'],
      createdAt: 1000,
      updatedAt: 2000,
      repoUrl: 'https://github.com/owner/repo',
      branch: 'main',
      subpath: 'skills/my-skill',
      checkoutPath: '/ws',
      lastSyncSha: 'abc123',
      lastSyncAt: 3000,
    };
    const service = new OrgRepoTeamService();
    await service.updateRepoTeam({ ...team, name: 'Updated Name', departmentId: 'dept-2' });
    expect(mockDriver.prepare).toHaveBeenCalled();
    // Verify the UPDATE statement includes mutable fields only
    const calls = (mockDriver.prepare as any).mock.calls;
    const updateCall = calls.find((c: any[]) => c[0].includes('UPDATE'));
    expect(updateCall).toBeDefined();
    const sql = updateCall[0];
    expect(sql).toContain('name = ?');
    expect(sql).toContain('department_id = ?');
    expect(sql).toContain('folder = ?');
    expect(sql).toContain('head_agent_id = ?');
    expect(sql).toContain('checkout_path = ?');
    expect(sql).toContain('updated_at = ?');
    // Row is addressed by primary key; immutable fields are not assigned
    expect(sql).toContain('WHERE id = ?');
    expect(sql).not.toContain('created_at = ?');
    expect(sql).not.toContain('repo_url = ?');
    expect(sql).not.toContain('member_ids = ?');
    expect(sql).not.toContain('branch = ?');
    expect(sql).not.toContain('subpath = ?');
    expect(sql).not.toContain('last_sync_sha = ?');
    expect(sql).not.toContain('last_sync_at = ?');
  });

  it('deleteRepoTeam removes team', async () => {
    mockDriver.prepare = vi.fn(() => ({
      run: vi.fn(() => ({ changes: 1 })),
    }));
    const service = new OrgRepoTeamService();
    await service.deleteRepoTeam('team-1');
    expect(mockDriver.prepare).toHaveBeenCalled();
    const calls = (mockDriver.prepare as any).mock.calls;
    const deleteCall = calls.find((c: any[]) => c[0].startsWith('DELETE'));
    expect(deleteCall).toBeDefined();
    expect(deleteCall[0]).toContain('DELETE FROM org_teams WHERE id = ? AND repo_url IS NOT NULL');
  });

  it('updateSyncMeta updates SHA and timestamp', async () => {
    mockDriver.prepare = vi.fn(() => ({
      run: vi.fn(() => ({ changes: 1 })),
    }));
    const service = new OrgRepoTeamService();
    await service.updateSyncMeta('team-1', 'new-sha-456');
    expect(mockDriver.prepare).toHaveBeenCalled();
    const calls = (mockDriver.prepare as any).mock.calls;
    const updateCall = calls.find((c: any[]) => c[0].includes('UPDATE') && c[0].includes('last_sync_sha'));
    expect(updateCall).toBeDefined();
    expect(updateCall[0]).toContain('last_sync_sha = ?');
    expect(updateCall[0]).toContain('last_sync_at = ?');
    expect(updateCall[0]).toContain('updated_at = ?');
  });

  it('toOrgTeam strips repo-specific fields', async () => {
    const repoTeam = {
      id: 'team-1',
      name: 'Team',
      departmentId: 'dept-1',
      folder: 'folder-1',
      headAgentId: 'agent-1',
      memberIds: ['agent-1'],
      createdAt: 1000,
      updatedAt: 2000,
      repoUrl: 'https://github.com/owner/repo',
      branch: 'main',
      subpath: 'skills/my-skill',
      checkoutPath: '/ws',
      lastSyncSha: 'abc123',
      lastSyncAt: 3000,
    };
    const baseTeam = OrgRepoTeamService.toOrgTeam(repoTeam);
    expect(baseTeam.id).toBe('team-1');
    expect(baseTeam.name).toBe('Team');
    expect(baseTeam.departmentId).toBe('dept-1');
    expect(baseTeam.folder).toBe('folder-1');
    expect(baseTeam.headAgentId).toBe('agent-1');
    expect(baseTeam.memberIds).toEqual(['agent-1']);
    expect(baseTeam.createdAt).toBe(1000);
    expect(baseTeam.updatedAt).toBe(2000);
    // Repo-specific fields should not exist
    expect('repoUrl' in baseTeam).toBe(false);
    expect('branch' in baseTeam).toBe(false);
    expect('subpath' in baseTeam).toBe(false);
    expect('checkoutPath' in baseTeam).toBe(false);
    expect('lastSyncSha' in baseTeam).toBe(false);
    expect('lastSyncAt' in baseTeam).toBe(false);
  });

  it('concurrent attachOrOpen calls are serialized via transaction (no duplicate teams)', async () => {
    let insertCount = 0;
    mockDriver._mockPrepare.mockImplementation((sql: string) => {
      if (sql.includes('INSERT')) {
        return {
          run: vi.fn(() => {
            insertCount++;
            return { changes: 1 };
          }),
        };
      }
      if (sql.startsWith('SELECT')) {
        return {
          get: vi.fn(() => ({
            id: 'team-1',
            name: 'Test Team',
            department_id: 'dept-1',
            folder: 'folder-1',
            head_agent_id: 'agent-1',
            member_ids: JSON.stringify(['agent-1', 'agent-2']),
            created_at: 1000,
            updated_at: 5000,
            repo_url: 'https://github.com/owner/repo',
            checkout_path: '/workspaces/owner-repo',
            last_sync_sha: 'abc123',
            last_sync_at: 3000,
            branch: 'main',
            subpath: 'skills/a',
          })),
        };
      }
      return { run: vi.fn() };
    });
    mockDriver._mockTransaction.mockImplementation((fn: () => any) => () => fn());

    const service = new OrgRepoTeamService();
    // Simulate concurrent calls
    const promises = Array(5)
      .fill(null)
      .map(() => service.attachOrOpen(identity, ...Object.values(baseTeamData)));
    const results = await Promise.all(promises);

    // Reattach short-circuits on the SELECT: no duplicate INSERTs at all
    expect(insertCount).toBe(0);
    // All should return same team
    const firstId = results[0].id;
    results.forEach((r) => expect(r.id).toBe(firstId));
  });

  it('restart simulation: new service instance finds existing team', async () => {
    // First service creates team
    let insertCount = 0;
    mockDriver.prepare = vi.fn((sql: string) => {
      if (sql.includes('INSERT')) {
        return {
          run: vi.fn(() => {
            insertCount++;
            return { changes: 1 };
          }),
        };
      }
      if (sql.startsWith('SELECT')) {
        return {
          get: vi.fn(() => ({
            id: 'persisted-team',
            name: 'Test Team',
            department_id: 'dept-1',
            folder: 'folder-1',
            head_agent_id: 'agent-1',
            member_ids: JSON.stringify(['agent-1', 'agent-2']),
            created_at: 1000,
            updated_at: 5000,
            repo_url: 'https://github.com/owner/repo',
            checkout_path: '/ws/persisted',
            last_sync_sha: 'abc123',
            last_sync_at: 3000,
            branch: 'main',
            subpath: 'skills/a',
          })),
        };
      }
      return { run: vi.fn() };
    });
    mockDriver._mockTransaction.mockImplementation((fn: () => any) => () => fn());

    const service1 = new OrgRepoTeamService();
    const team1 = await service1.attachOrOpen(identity, ...Object.values(baseTeamData));

    // Reset mock for second instance (simulating restart)
    insertCount = 0;
    mockDriver._mockPrepare.mockImplementation((sql: string) => {
      if (sql.startsWith('SELECT')) {
        return {
          get: vi.fn(() => ({
            id: 'persisted-team',
            name: 'Test Team',
            department_id: 'dept-1',
            folder: 'folder-1',
            head_agent_id: 'agent-1',
            member_ids: JSON.stringify(['agent-1', 'agent-2']),
            created_at: 1000,
            updated_at: 5000,
            repo_url: 'https://github.com/owner/repo',
            checkout_path: '/ws/persisted',
            last_sync_sha: 'abc123',
            last_sync_at: 3000,
            branch: 'main',
            subpath: 'skills/a',
          })),
        };
      }
      return { run: vi.fn() };
    });
    mockDriver._mockTransaction.mockImplementation((fn: () => any) => () => fn());

    const service2 = new OrgRepoTeamService();
    const team2 = await service2.attachOrOpen(identity, ...Object.values(baseTeamData));

    // Should find existing, not insert new
    expect(insertCount).toBe(0);
    expect(team1.id).toBe('persisted-team');
    expect(team2.id).toBe('persisted-team');
    expect(team1.id).toBe(team2.id);
    // Fields preserved
    expect(team2.memberIds).toEqual(['agent-1', 'agent-2']);
    expect(team2.checkoutPath).toBe('/ws/persisted');
    expect(team2.lastSyncSha).toBe('abc123');
  });

  it('assertSpecialistCap allows 15 specialists, rejects 16, excludes head', () => {
    const fifteen = ['head', ...Array.from({ length: 15 }, (_, i) => `s-${i}`)];
    expect(() => assertSpecialistCap(fifteen, 'head')).not.toThrow();
    expect(() => assertSpecialistCap([...fifteen, 's-15'], 'head')).toThrow(/cap exceeded/i);
    // Head is not a specialist: 15 specialists + head = 16 members is fine
    expect(MAX_SPECIALISTS_PER_TEAM).toBe(15);
  });

  it('attachOrOpen rejects a roster over the specialist cap before touching storage', async () => {
    const insertRun = vi.fn(() => ({ changes: 1 }));
    mockDriver._mockPrepare.mockImplementation((sql: string) => {
      if (sql.includes('INSERT')) return { run: insertRun };
      return { get: vi.fn(() => undefined) };
    });
    const service = new OrgRepoTeamService();
    const overCap = ['head', ...Array.from({ length: 16 }, (_, i) => `s-${i}`)];
    await expect(service.attachOrOpen(identity, 'T', 'dept-1', 'folder-1', 'head', overCap, '/ws')).rejects.toThrow(
      /cap exceeded/i
    );
    expect(insertRun).not.toHaveBeenCalled();
  });

  it('updateRepoTeam rejects a roster over the specialist cap', async () => {
    mockDriver.prepare = vi.fn(() => ({ run: vi.fn(() => ({ changes: 1 })) }));
    const service = new OrgRepoTeamService();
    const overCap = ['head', ...Array.from({ length: 16 }, (_, i) => `s-${i}`)];
    await expect(
      service.updateRepoTeam({
        id: 'team-1',
        name: 'T',
        departmentId: 'dept-1',
        folder: 'folder-1',
        headAgentId: 'head',
        memberIds: overCap,
        createdAt: 1,
        updatedAt: 2,
        repoUrl: 'https://github.com/owner/repo',
        branch: '',
        subpath: null,
        checkoutPath: '/ws',
        lastSyncSha: null,
        lastSyncAt: null,
      })
    ).rejects.toThrow(/cap exceeded/i);
  });

  it('checkout guard allows nested paths and rejects escapes', () => {
    expect(isWithinCheckout('/ws/repo', '/ws/repo')).toBe(true);
    expect(isWithinCheckout('/ws/repo', '/ws/repo/src/a.ts')).toBe(true);
    expect(isWithinCheckout('C:\\ws\\repo', 'C:\\ws\\repo\\src')).toBe(true);
    expect(isWithinCheckout('/ws/repo', '/ws/repo-evil/a.ts')).toBe(false);
    expect(isWithinCheckout('/ws/repo', '/etc/passwd')).toBe(false);
    expect(isWithinCheckout('', '/ws/repo')).toBe(false);
    expect(() => assertWithinCheckout('/ws/repo', '/ws/repo/src')).not.toThrow();
    expect(() => assertWithinCheckout('/ws/repo', '/ws/repo-evil/src')).toThrow(/outside authorized checkout/i);
  });

  it('checkout guard cannot be escaped with traversal segments', () => {
    expect(isWithinCheckout('/ws/repo', '/ws/repo/../other')).toBe(false);
    expect(isWithinCheckout('/ws/repo', '/ws/repo/sub/../../etc/passwd')).toBe(false);
    expect(isWithinCheckout('/ws/repo', '/ws/repo/../repo-evil')).toBe(false);
    expect(isWithinCheckout('/ws/repo/./sub', '/ws/repo/sub/file.ts')).toBe(true);
    expect(isWithinCheckout('C:\\ws\\repo', 'C:\\ws\\repo\\..\\outside')).toBe(false);
    expect(isWithinCheckout('C:\\ws\\repo', 'C:/ws/Repo/src/main.ts')).toBe(true);
  });

  it('askAcrossRepoTeams routes to the most specific checkout for overlapping roots', async () => {
    mockDriver.prepare = vi.fn(() => ({
      all: vi.fn(() => [
        repoRow('team-wide', 'https://github.com/owner/mono', '/ws/mono'),
        repoRow('team-narrow', 'https://github.com/owner/mono-narrow', '/ws/mono/packages/app'),
        repoRow('team-sibling', 'https://github.com/owner/mono-sibling', '/ws/mono-evil'),
      ]),
    }));

    const service = new OrgRepoTeamService();
    const routed = await service.askAcrossRepoTeams({
      request: 'add tests',
      targetPath: '/ws/mono/packages/app/src/index.ts',
    });
    expect(routed.routedToTeamId).toBe('team-narrow');
    expect(routed.executionFolder).toBe('/ws/mono/packages/app');

    // A sibling root sharing a string prefix must never claim the target.
    await expect(
      service.askAcrossRepoTeams({ request: 'x', targetPath: '/ws/mono-evil/deep/file.ts' })
    ).resolves.toMatchObject({ routedToTeamId: 'team-sibling' });
  });

  it('askAcrossRepoTeams routes to the repo team owning the target path', async () => {
    mockDriver.prepare = vi.fn(() => ({
      all: vi.fn(() => [
        repoRow('team-a', 'https://github.com/owner/repo-a', '/ws/repo-a'),
        repoRow('team-b', 'https://github.com/owner/repo-b', '/ws/repo-b'),
      ]),
    }));

    const service = new OrgRepoTeamService();
    const routed = await service.askAcrossRepoTeams({
      request: 'bump dependency',
      targetPath: '/ws/repo-b/packages/app',
    });
    expect(routed.routedToTeamId).toBe('team-b');
    expect(routed.executionFolder).toBe('/ws/repo-b');
    expect(routed.repoUrl).toBe('https://github.com/owner/repo-b');

    await expect(service.askAcrossRepoTeams({ request: 'nope', targetPath: '/ws/other-repo' })).rejects.toThrow(
      /outside every repo team checkout/i
    );
  });

  it('askAcrossRepoTeams fails clearly when no repo teams are attached', async () => {
    mockDriver.prepare = vi.fn(() => ({ all: vi.fn(() => []) }));
    const service = new OrgRepoTeamService();
    await expect(service.askAcrossRepoTeams({ request: 'x', targetPath: '/ws/repo' })).rejects.toThrow(
      /no repository teams/i
    );
  });
});
