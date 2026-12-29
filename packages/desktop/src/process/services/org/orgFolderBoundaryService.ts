/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'node:path';
import type { OrgFolderBoundary } from '@/types/organization';
import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';
import { resolveEffectiveScope } from './orgScope';
import { orgStorageService } from './orgStorageService';
import { assertWithinScope } from './pathGuard';

const LEGACY_BOUNDARY_KEY = 'aionui:org-folder-boundary';

export const FOLDER_BOUND_CONVERSATION_ERROR =
  'Folder-bound assignments require an execution backend that enforces the team folder. The conversation backend cannot enforce this boundary.';

/** Execution backend that serves Organization conversation sessions. */
export const ORG_SESSION_BACKEND_ID = 'conversation';

/** Windows AppContainer confined execution backend verified in Phase 2. */
const WINDOWS_CONFINED_BACKEND_ID = 'windows-appcontainer';

// The generic conversation backend never confines native file/shell tools and
// is never added here. In live Windows desktop runs (outside Vitest), the
// verified Windows AppContainer backend is enabled; tests start closed and use
// verifyDisposableAssignment() or _setVerifiedConfinementBackendsForTests().
const isTestRuntime = (): boolean => process.env.VITEST === 'true' || import.meta.env?.MODE === 'test';

let verifiedConfinementBackends = new Set<string>(
  process.platform === 'win32' && !isTestRuntime() ? [WINDOWS_CONFINED_BACKEND_ID] : []
);

/** True only when the backend is verified to confine every native tool a session receives. */
export function backendEnforcesFolderBoundary(backendId: string): boolean {
  return verifiedConfinementBackends.has(backendId);
}

export function _setVerifiedConfinementBackendsForTests(backendIds: string[]): void {
  verifiedConfinementBackends = new Set(backendIds);
}

export class OrgFolderBoundaryService {
  constructor(private readonly driver?: ISqliteDriver) {}

  private async getDriver(): Promise<ISqliteDriver> {
    return this.driver ?? orgStorageService.getDriver();
  }

  /** Store the team's authorized root in main-process Organization storage. */
  async setBoundary(teamId: string, rootPath: string, allowSubfolders = true): Promise<OrgFolderBoundary> {
    if (!path.isAbsolute(rootPath)) throw new Error('The team folder must be an absolute path.');
    const now = Date.now();
    const previous = await this.getBoundary(teamId);
    const boundary = {
      teamId,
      rootPath: path.normalize(rootPath),
      allowSubfolders,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    };
    await this.writeBoundary(teamId, boundary);
    return boundary;
  }

  /**
   * Initialize a missing boundary from the team's already configured workspace.
   * Existing boundaries remain authoritative and are never widened here.
   */
  async ensureConfiguredBoundary(teamId: string, configuredRootPath?: string | null): Promise<OrgFolderBoundary> {
    const existing = await this.getBoundary(teamId);
    if (existing) return existing;
    if (!configuredRootPath?.trim()) throw new Error(`Team "${teamId}" has no configured workspace folder.`);

    const authorizedRoot = await resolveEffectiveScope(configuredRootPath.trim());
    return this.setBoundary(teamId, authorizedRoot);
  }

  private async writeBoundary(teamId: string, boundary: OrgFolderBoundary | null): Promise<void> {
    const db = await this.getDriver();
    db.prepare(
      `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(`team_folder_boundary:${teamId}`, JSON.stringify(boundary), Date.now());
  }

  /** Clear the authorization, including any inherited record from earlier versions. */
  async removeBoundary(teamId: string): Promise<boolean> {
    if (!(await this.getBoundary(teamId))) return false;
    await this.writeBoundary(teamId, null);
    return true;
  }

  /** Read the configured root, with compatibility for V43 and earlier JSON records. */
  async getBoundary(teamId: string): Promise<OrgFolderBoundary | null> {
    const db = await this.getDriver();
    const current = db.prepare('SELECT value FROM org_state WHERE key = ?').get(`team_folder_boundary:${teamId}`) as
      | { value: string }
      | undefined;
    if (current) return JSON.parse(current.value) as OrgFolderBoundary | null;

    const hasV43Table = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'org_folder_boundary'")
      .get();
    if (hasV43Table) {
      const stored = db
        .prepare(
          `SELECT team_id AS teamId, root_path AS rootPath, allow_subfolders AS allowSubfolders,
           created_at AS createdAt, updated_at AS updatedAt FROM org_folder_boundary WHERE team_id = ?`
        )
        .get(teamId) as (Omit<OrgFolderBoundary, 'allowSubfolders'> & { allowSubfolders: number }) | undefined;
      if (stored) return { ...stored, allowSubfolders: Boolean(stored.allowSubfolders) };
    }

    const legacy = db.prepare('SELECT value FROM org_state WHERE key = ?').get(LEGACY_BOUNDARY_KEY) as
      | { value: string }
      | undefined;
    if (!legacy) return null;
    const records = JSON.parse(legacy.value) as unknown;
    if (!Array.isArray(records)) return null;
    return (
      (records as OrgFolderBoundary[]).find(
        (record) =>
          record?.teamId === teamId &&
          typeof record.rootPath === 'string' &&
          path.isAbsolute(record.rootPath) &&
          typeof record.allowSubfolders === 'boolean'
      ) ?? null
    );
  }

  /** Check the candidate and resolve links through the existing filesystem guard. */
  async validatePath(teamId: string, candidate: string): Promise<{ valid: boolean; reason?: string }> {
    let boundary: OrgFolderBoundary | null;
    try {
      boundary = await this.getBoundary(teamId);
    } catch {
      return { valid: false, reason: 'Invalid folder boundary configuration for this team.' };
    }
    if (!boundary || typeof boundary.rootPath !== 'string' || !path.isAbsolute(boundary.rootPath)) {
      return { valid: false, reason: 'No folder boundary is configured for this team.' };
    }
    if (typeof candidate !== 'string' || !candidate.trim() || !path.isAbsolute(candidate)) {
      return { valid: false, reason: 'The task folder must be an absolute path.' };
    }
    const verdict = await assertWithinScope(candidate, boundary.rootPath);
    if (!verdict.allowed) {
      return { valid: false, reason: `Path ${candidate} is outside team folder boundary ${boundary.rootPath}` };
    }
    if (!boundary.allowSubfolders) {
      const root = await assertWithinScope(boundary.rootPath, boundary.rootPath);
      if (path.relative(root.resolved, verdict.resolved) !== '') {
        return { valid: false, reason: `Subfolders not allowed within team boundary ${boundary.rootPath}` };
      }
    }
    return { valid: true };
  }

  /**
   * Fail-closed dispatch gate: team work may not start on a backend that cannot
   * prove it confines native file and shell tools to the team folder.
   */
  async assertBackendConfinement(teamId: string, backendId = ORG_SESSION_BACKEND_ID): Promise<void> {
    if (backendEnforcesFolderBoundary(backendId)) return;
    const boundary = await this.getBoundary(teamId);
    const reason = boundary
      ? `Backend "${backendId}" does not provide a verified team-folder sandbox.`
      : 'No folder boundary is configured for this team.';
    throw new Error(
      `Refusing to dispatch team "${teamId}" work: ${reason} Native file and shell tools would escape the team folder. ${FOLDER_BOUND_CONVERSATION_ERROR}`
    );
  }
}

export const orgFolderBoundaryService = new OrgFolderBoundaryService();
