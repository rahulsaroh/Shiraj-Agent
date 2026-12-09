/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { OrgStorageBundle } from '@/types/organization';
import {
  authenticateSessionToken,
  canGrantAccessDepartment,
  canGrantAccessProject,
  canGrantPerformAction,
  checkGrantBudget,
  clearOrgAccessControlMemoryStore,
  createAccessGrant,
  createPairingCode,
  filterBundleForGrant,
  listAccessGrants,
  recordGrantTokenUsage,
  redeemPairingCode,
  resolveCrossOsSubpath,
  resolveGrantAllowedRoots,
  revokeAccessGrant,
  updateAccessGrant,
} from '@process/services/org/orgAccessControl';

describe('orgAccessControl', () => {
  let tempRoot: string;
  let engDir: string;
  let engAppDir: string;
  let designDir: string;
  let designBrandDir: string;

  beforeEach(() => {
    clearOrgAccessControlMemoryStore();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-org-access-'));
    engDir = path.join(tempRoot, 'engineering');
    engAppDir = path.join(engDir, 'mobile-app');
    designDir = path.join(tempRoot, 'design');
    designBrandDir = path.join(designDir, 'brand-refresh');
    fs.mkdirSync(engAppDir, { recursive: true });
    fs.mkdirSync(designBrandDir, { recursive: true });
  });

  afterEach(() => {
    clearOrgAccessControlMemoryStore();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('creates, updates, and revokes access grants and invalidates sessions on revocation', async () => {
    const grant = await createAccessGrant({
      name: 'Alex',
      role: 'contributor',
      allowedDepartmentIds: ['dept-eng'],
      dailyTokenLimit: 50_000,
    });

    expect(grant.id).toMatch(/^grant_/);
    expect(grant.name).toBe('Alex');
    expect(grant.role).toBe('contributor');
    expect(grant.allowedDepartmentIds).toEqual(['dept-eng']);
    expect(grant.dailyTokenLimit).toBe(50_000);

    const updated = await updateAccessGrant(grant.id, { role: 'lead', allowedProjectIds: ['proj-1'] });
    expect(updated?.role).toBe('lead');
    expect(updated?.allowedProjectIds).toEqual(['proj-1']);

    const { code } = await createPairingCode(grant.id);
    const redeemed = await redeemPairingCode(code, 'Windows-Laptop');
    expect(redeemed).not.toBeNull();
    expect(redeemed?.grant.id).toBe(grant.id);

    // One-time pairing code cannot be reused
    const reused = await redeemPairingCode(code);
    expect(reused).toBeNull();

    // Active session authenticates
    const authed = await authenticateSessionToken(redeemed!.sessionToken);
    expect(authed?.id).toBe(grant.id);

    // Revoking grant invalidates the session
    const revoked = await revokeAccessGrant(grant.id);
    expect(revoked).toBe(true);
    const afterRevoke = await authenticateSessionToken(redeemed!.sessionToken);
    expect(afterRevoke).toBeNull();

    const all = await listAccessGrants();
    expect(all[0].revokedAt).toBeTypeOf('number');
  });

  it('enforces role action permissions', async () => {
    const viewer = await createAccessGrant({ name: 'V', role: 'viewer' });
    const contributor = await createAccessGrant({ name: 'C', role: 'contributor' });
    const lead = await createAccessGrant({ name: 'L', role: 'lead' });
    const owner = await createAccessGrant({ name: 'O', role: 'owner' });

    expect(canGrantPerformAction(viewer, 'read')).toBe(true);
    expect(canGrantPerformAction(viewer, 'write')).toBe(false);
    expect(canGrantPerformAction(contributor, 'write')).toBe(true);
    expect(canGrantPerformAction(contributor, 'shell')).toBe(false);
    expect(canGrantPerformAction(lead, 'shell')).toBe(true);
    expect(canGrantPerformAction(lead, 'create_project')).toBe(true);
    expect(canGrantPerformAction(lead, 'manage_access')).toBe(false);
    expect(canGrantPerformAction(owner, 'manage_access')).toBe(true);
  });

  it('filters bundles and resolves allowed roots strictly within granted departments/projects', async () => {
    const bundle: OrgStorageBundle = {
      hierarchy: {
        rootCeo: { id: 'ceo', name: 'CEO', role: 'ceo' } as OrgStorageBundle['hierarchy']['rootCeo'],
        lastUpdated: Date.now(),
        departments: [
          {
            id: 'dept-eng',
            name: 'Engineering',
            workspacePath: engDir,
            teams: [
              {
                id: 'team-eng',
                departmentId: 'dept-eng',
                name: 'Eng Team',
              } as OrgStorageBundle['hierarchy']['departments'][number]['teams'][number],
            ],
          } as OrgStorageBundle['hierarchy']['departments'][number],
          {
            id: 'dept-design',
            name: 'Design',
            workspacePath: designDir,
            teams: [
              {
                id: 'team-design',
                departmentId: 'dept-design',
                name: 'Design Team',
              } as OrgStorageBundle['hierarchy']['departments'][number]['teams'][number],
            ],
          } as OrgStorageBundle['hierarchy']['departments'][number],
        ],
      },
      projects: [
        {
          id: 'proj-app',
          name: 'Mobile App',
          departmentId: 'dept-eng',
          teamIds: ['team-eng'],
          workspacePath: engAppDir,
        } as OrgStorageBundle['projects'][number],
        {
          id: 'proj-brand',
          name: 'Brand Refresh',
          departmentId: 'dept-design',
          teamIds: ['team-design'],
          workspacePath: designBrandDir,
        } as OrgStorageBundle['projects'][number],
      ],
      members: [
        {
          id: 'm-1',
          canonicalAgentId: 'a-1',
          name: 'Dev',
          role: 'specialist',
          assignedTeamIds: ['team-eng'],
          departmentId: 'dept-eng',
          lastActiveAt: null,
          status: 'idle',
        },
        {
          id: 'm-2',
          canonicalAgentId: 'a-2',
          name: 'Designer',
          role: 'specialist',
          assignedTeamIds: ['team-design'],
          departmentId: 'dept-design',
          lastActiveAt: null,
          status: 'idle',
        },
      ],
      cronJobs: [],
      conversations: [
        { id: 'conv-1', projectId: 'proj-app', departmentId: 'dept-eng' } as NonNullable<
          OrgStorageBundle['conversations']
        >[number],
        { id: 'conv-2', projectId: 'proj-brand', departmentId: 'dept-design' } as NonNullable<
          OrgStorageBundle['conversations']
        >[number],
      ],
    };

    const designOnlyGrant = await createAccessGrant({
      name: 'Maya',
      role: 'contributor',
      allowedProjectIds: ['proj-brand'],
    });

    expect(canGrantAccessProject(designOnlyGrant, bundle.projects[0])).toBe(false);
    expect(canGrantAccessProject(designOnlyGrant, bundle.projects[1])).toBe(true);
    expect(canGrantAccessDepartment(designOnlyGrant, 'dept-eng', bundle.projects)).toBe(false);
    expect(canGrantAccessDepartment(designOnlyGrant, 'dept-design', bundle.projects)).toBe(true);

    const filtered = filterBundleForGrant(bundle, designOnlyGrant);
    expect(filtered.projects.map((p) => p.id)).toEqual(['proj-brand']);
    expect(filtered.hierarchy.departments.map((d) => d.id)).toEqual(['dept-design']);
    expect(filtered.hierarchy.departments[0].teams.map((t) => t.id)).toEqual(['team-design']);
    expect(filtered.members.map((m) => m.id)).toEqual(['m-2']);
    expect(filtered.conversations?.map((c) => c.id)).toEqual(['conv-2']);

    const roots = await resolveGrantAllowedRoots(designOnlyGrant, bundle, tempRoot);
    expect(roots).toEqual([fs.realpathSync(designBrandDir)]);
  });

  it('normalizes cross-OS relative subpaths and blocks traversal or drive-letter escapes', async () => {
    const okWin = await resolveCrossOsSubpath(engAppDir, 'src\\components\\Button.tsx');
    expect(okWin.allowed).toBe(true);
    expect(okWin.resolved).toBe(path.join(fs.realpathSync(engAppDir), 'src', 'components', 'Button.tsx'));

    const traversal = await resolveCrossOsSubpath(engAppDir, '..\\..\\secret.txt');
    expect(traversal.allowed).toBe(false);

    const drivePrefix = await resolveCrossOsSubpath(engAppDir, 'C:\\Windows\\System32');
    expect(drivePrefix.allowed).toBe(false);
  });

  it('tracks daily LLM token usage and enforces daily budgets', async () => {
    const grant = await createAccessGrant({
      name: 'BudgetedUser',
      role: 'contributor',
      dailyTokenLimit: 1000,
    });

    const initial = await checkGrantBudget(grant);
    expect(initial).toEqual({ allowed: true, used: 0, limit: 1000, remaining: 1000 });

    await recordGrantTokenUsage(grant.id, 600);
    const mid = await checkGrantBudget(grant);
    expect(mid).toEqual({ allowed: true, used: 600, limit: 1000, remaining: 400 });

    await recordGrantTokenUsage(grant.id, 500);
    const over = await checkGrantBudget(grant);
    expect(over).toEqual({ allowed: false, used: 1100, limit: 1000, remaining: 0 });
  });
});
