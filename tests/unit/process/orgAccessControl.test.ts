/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  canGrantAccessDepartment,
  canGrantAccessProject,
  canGrantPerformAction,
  createAccessGrant,
  clearOrgAccessControlMemoryStore,
  filterBundleForGrant,
  resolveCrossOsSubpath,
  resolveGrantAllowedRoots,
  revokeAccessGrant,
  updateAccessGrant,
  type OrgAccessGrant,
} from '@/process/services/org/orgAccessControl';
import type { OrgStorageBundle } from '@/types/organization';

function grant(overrides: Partial<OrgAccessGrant> = {}): OrgAccessGrant {
  return {
    id: 'grant-1',
    name: 'Alice',
    role: 'contributor',
    allowedDepartmentIds: [],
    allowedProjectIds: [],
    dailyTokenLimit: null,
    createdAt: 1_700_000_000_000,
    revokedAt: null,
    lastSeenAt: null,
    ...overrides,
  };
}

describe('orgAccessControl', () => {
  beforeEach(() => {
    clearOrgAccessControlMemoryStore();
    vi.restoreAllMocks();
  });

  it('role matrix gates actions (canGrantPerformAction)', () => {
    expect(canGrantPerformAction(grant({ role: 'owner' }), 'shell')).toBe(true);
    expect(canGrantPerformAction(grant({ role: 'lead' }), 'shell')).toBe(true);
    expect(canGrantPerformAction(grant({ role: 'lead' }), 'manage_access')).toBe(false);
    expect(canGrantPerformAction(grant({ role: 'contributor' }), 'write')).toBe(true);
    expect(canGrantPerformAction(grant({ role: 'contributor' }), 'shell')).toBe(false);
    expect(canGrantPerformAction(grant({ role: 'viewer' }), 'read')).toBe(true);
    expect(canGrantPerformAction(grant({ role: 'viewer' }), 'write')).toBe(false);
    expect(canGrantPerformAction(grant({ revokedAt: 123 }), 'read')).toBe(false);
  });

  it('project access is granted directly, via department, or denied', () => {
    const project = { id: 'proj-1', departmentId: 'dept-9' };
    expect(canGrantAccessProject(grant({ role: 'owner' }), project)).toBe(true);
    expect(canGrantAccessProject(grant({ allowedProjectIds: ['proj-1'] }), project)).toBe(true);
    expect(canGrantAccessProject(grant({ allowedDepartmentIds: ['dept-9'] }), project)).toBe(true);
    expect(canGrantAccessProject(grant({ allowedProjectIds: ['other'] }), project)).toBe(false);
    expect(canGrantAccessProject(grant({ revokedAt: 1, allowedProjectIds: ['proj-1'] }), project)).toBe(false);
  });

  it('department access via a granted child project', () => {
    const g = grant({ allowedProjectIds: ['proj-1'] });
    const projects = [{ id: 'proj-1', departmentId: 'dept-9' }];
    expect(canGrantAccessDepartment(g, 'dept-9', projects)).toBe(true);
    expect(canGrantAccessDepartment(g, 'dept-other', projects)).toBe(false);
  });

  it('grant lifecycle uses the in-memory store under VITEST', async () => {
    const created = await createAccessGrant({ name: 'Bob', role: 'lead', allowedProjectIds: ['proj-1'] });
    expect(created.id).toMatch(/^grant_/);
    expect(created.role).toBe('lead');

    const updated = await updateAccessGrant(created.id, { role: 'contributor' });
    expect(updated!.role).toBe('contributor');

    expect(await revokeAccessGrant(created.id)).toBe(true);
    expect(canGrantPerformAction((await updateAccessGrant(created.id, { name: 'X' })) ?? created, 'read')).toBe(false);
  });

  it('rejects invalid grant input', async () => {
    await expect(createAccessGrant({ name: '', role: 'viewer' })).rejects.toThrow();
    // @ts-expect-error intentionally invalid role
    await expect(createAccessGrant({ name: 'Eve', role: 'root' })).rejects.toThrow();
  });

  it('filterBundleForGrant hides non-granted departments/projects for non-owners', () => {
    const bundle: OrgStorageBundle = {
      hierarchy: {
        rootCeo: {
          id: 'root-ceo',
          name: 'Root',
          parentId: null,
          ceoAgent: grant({
            id: 'ceo',
            name: 'CEO',
            role: 'ceo',
          }) as unknown as OrgStorageBundle['hierarchy']['rootCeo']['ceoAgent'],
          lastActiveAt: null,
          status: 'idle',
        },
        departments: [
          {
            id: 'dept-1',
            name: 'Engineering',
            parentDepartmentId: 'root-ceo',
            departmentCeoAgent: grant({
              id: 'head-1',
              name: 'Head',
              role: 'department_head',
            }) as unknown as OrgStorageBundle['hierarchy']['departments'][number]['departmentCeoAgent'],
            teams: [],
            linkedProjects: [],
            lastActiveAt: null,
            status: 'idle',
          },
          {
            id: 'dept-2',
            name: 'Finance',
            parentDepartmentId: 'root-ceo',
            departmentCeoAgent: grant({
              id: 'head-2',
              name: 'Head2',
              role: 'department_head',
            }) as unknown as OrgStorageBundle['hierarchy']['departments'][number]['departmentCeoAgent'],
            teams: [],
            linkedProjects: [],
            lastActiveAt: null,
            status: 'idle',
          },
        ],
        lastUpdated: 1_700_000_000_000,
      },
      projects: [
        { id: 'proj-1', name: 'App', departmentId: 'dept-1', teamIds: [], status: 'active' },
        { id: 'proj-2', name: 'Books', departmentId: 'dept-2', teamIds: [], status: 'active' },
      ],
      members: [],
      cronJobs: [],
    };

    const scoped = filterBundleForGrant(bundle, grant({ role: 'contributor', allowedDepartmentIds: ['dept-1'] }));
    expect(scoped.hierarchy.departments.map((d) => d.id)).toEqual(['dept-1']);
    expect(scoped.projects.map((p) => p.id)).toEqual(['proj-1']);

    const ownerView = filterBundleForGrant(bundle, grant({ role: 'owner' }));
    expect(ownerView.hierarchy.departments).toHaveLength(2);
  });

  it('resolveCrossOsSubpath blocks traversal and absolute drive paths', async () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'org-subpath-'));
    try {
      fs.mkdirSync(path.join(projectRoot, 'src'), { recursive: true });

      expect((await resolveCrossOsSubpath(projectRoot, '../../etc/passwd')).allowed).toBe(false);
      expect((await resolveCrossOsSubpath(projectRoot, 'C:/Windows/System32')).allowed).toBe(false);
      expect((await resolveCrossOsSubpath(projectRoot, 'src/index.ts')).allowed).toBe(true);
      expect((await resolveCrossOsSubpath(projectRoot, '.')).allowed).toBe(true);
    } finally {
      fs.rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it('resolveGrantAllowedRoots returns only the master root for owners and [] for revoked grants', async () => {
    const masterRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'org-roots-'));
    try {
      const bundle: Pick<OrgStorageBundle, 'hierarchy' | 'projects'> = {
        hierarchy: {
          rootCeo: {
            id: 'root-ceo',
            name: 'Root',
            parentId: null,
            ceoAgent: grant({
              id: 'ceo',
              name: 'CEO',
              role: 'ceo',
            }) as unknown as OrgStorageBundle['hierarchy']['rootCeo']['ceoAgent'],
            lastActiveAt: null,
            status: 'idle',
            workspacePath: masterRoot,
          },
          departments: [],
          lastUpdated: 1_700_000_000_000,
        },
        projects: [],
      };

      expect(await resolveGrantAllowedRoots(grant({ role: 'owner' }), bundle, masterRoot)).toEqual([
        path.resolve(masterRoot),
      ]);
      expect(await resolveGrantAllowedRoots(grant({ role: 'owner', revokedAt: 1 }), bundle, masterRoot)).toEqual([]);
    } finally {
      fs.rmSync(masterRoot, { recursive: true, force: true });
    }
  });
});
