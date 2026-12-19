/**
 * Phase 7: Repository-backed team service
 * Attach-or-open persistence: one persistent team per repository (URL only).
 * No automatic git pull before execution. Preserves roster/head/folder/checkout on reattach.
 * Uses SQLite transactions + UNIQUE constraint for atomicity and crash safety.
 */

import { orgStorageService } from './orgStorageService';
import type { OrgRepoTeam, OrgTeam } from '@/types/organization';
import { randomUUID } from 'node:crypto';
import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';

/** Maximum specialists per team roster. Separate from execution concurrency (OrgTeamConcurrency.maxConcurrent). */
export const MAX_SPECIALISTS_PER_TEAM = 15;

/** Null-safe parse of member_ids column. */
export function parseMemberIds(raw: string | null): string[] {
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed.map(String) : [];
}

/** Validate roster against the specialist cap. Head counts inside memberIds but is not a specialist, so cap is memberIds.length - (head present ? 1 : 0). */
export function assertSpecialistCap(memberIds: string[], headAgentId: string | null): void {
  const specialists = memberIds.filter((id) => id !== headAgentId).length;
  if (specialists > MAX_SPECIALISTS_PER_TEAM) {
    throw new Error(
      `Specialist roster cap exceeded: ${specialists} specialists > ${MAX_SPECIALISTS_PER_TEAM} (head excluded; concurrency is separate)`
    );
  }
}

/** Canonical path segments with `.`/`..` collapsed (no filesystem access; symlink escape stays the executor's job via assertWithinScope). */
function canonicalSegments(p: string): string[] {
  const segments: string[] = [];
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (segments.length > 0) segments.pop();
      continue;
    }
    segments.push(seg);
  }
  return segments;
}

/** True when targetPath is the team's authorized checkout or nested under it.
 * Both paths are canonicalized first, so `..` traversal (`/ws/repo/../../etc`)
 * and sibling-prefix tricks (`/ws/repo-evil`) cannot escape the root. */
export function isWithinCheckout(checkoutPath: string, targetPath: string): boolean {
  const root = canonicalSegments(checkoutPath);
  if (root.length === 0) return false;
  const target = canonicalSegments(targetPath);
  return target.length >= root.length && root.every((seg, i) => target[i].toLowerCase() === seg.toLowerCase());
}

/** Throw when targetPath escapes the team's authorized checkout. */
export function assertWithinCheckout(checkoutPath: string, targetPath: string): void {
  if (!isWithinCheckout(checkoutPath, targetPath)) {
    throw new Error(`Access denied: "${targetPath}" is outside authorized checkout "${checkoutPath}".`);
  }
}

/** Repo identity for deduplication: repo URL only (per-repo, not per branch/subpath). */
export interface RepoIdentity {
  repoUrl: string;
}

/** Repo team service for CRUD + attach-or-open persistence using SQLite. */
export class OrgRepoTeamService {
  /** Normalize repo URL to canonical form. */
  static normalizeRepoUrl(url: string): string {
    return url
      .trim()
      .replace(/\.git$/, '')
      .replace(/\/+$/, '')
      .toLowerCase();
  }

  /** SQLite driver from storage service (tests stub this method). */
  private async getDriver(): Promise<ISqliteDriver> {
    return orgStorageService.getDriver();
  }

  /** Normalize repo URL for storage. */
  private normalizeRepoUrl(url: string): string {
    return OrgRepoTeamService.normalizeRepoUrl(url);
  }

  /** List all repo teams from SQLite. */
  async listRepoTeams(): Promise<OrgRepoTeam[]> {
    const db = await this.getDriver();
    const rows = db
      .prepare(
        `SELECT id, name, department_id, folder, head_agent_id, member_ids,
                created_at, updated_at, repo_url, checkout_path, last_sync_sha, last_sync_at, branch, subpath
         FROM org_teams
         WHERE repo_url IS NOT NULL`
      )
      .all() as Array<{
      id: string;
      name: string;
      department_id: string;
      folder: string;
      head_agent_id: string | null;
      member_ids: string;
      created_at: number;
      updated_at: number;
      repo_url: string;
      checkout_path: string | null;
      last_sync_sha: string | null;
      last_sync_at: number | null;
      branch: string | null;
      subpath: string | null;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      departmentId: r.department_id,
      folder: r.folder,
      headAgentId: r.head_agent_id,
      memberIds: parseMemberIds(r.member_ids),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      repoUrl: r.repo_url,
      checkoutPath: r.checkout_path || '',
      lastSyncSha: r.last_sync_sha,
      lastSyncAt: r.last_sync_at,
      branch: r.branch || '',
      subpath: r.subpath,
    }));
  }

  /** Get repo team by ID. */
  async getRepoTeam(teamId: string): Promise<OrgRepoTeam | null> {
    const db = await this.getDriver();
    const row = db
      .prepare(
        `SELECT id, name, department_id, folder, head_agent_id, member_ids,
                created_at, updated_at, repo_url, checkout_path, last_sync_sha, last_sync_at, branch, subpath
         FROM org_teams
         WHERE id = ? AND repo_url IS NOT NULL`
      )
      .get(teamId) as
      | {
          id: string;
          name: string;
          department_id: string;
          folder: string;
          head_agent_id: string | null;
          member_ids: string;
          created_at: number;
          updated_at: number;
          repo_url: string;
          checkout_path: string | null;
          last_sync_sha: string | null;
          last_sync_at: number | null;
          branch: string | null;
          subpath: string | null;
        }
      | undefined;

    if (!row) return null;

    return {
      id: row.id,
      name: row.name,
      departmentId: row.department_id,
      folder: row.folder,
      headAgentId: row.head_agent_id,
      memberIds: parseMemberIds(row.member_ids),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      repoUrl: row.repo_url,
      checkoutPath: row.checkout_path || '',
      lastSyncSha: row.last_sync_sha,
      lastSyncAt: row.last_sync_at,
      branch: row.branch || '',
      subpath: row.subpath,
    };
  }

  /** Find existing repo team by identity (attach-or-open). */
  async findByIdentity(identity: RepoIdentity): Promise<OrgRepoTeam | null> {
    const db = await this.getDriver();
    const normalizedUrl = this.normalizeRepoUrl(identity.repoUrl);
    const row = db
      .prepare(
        `SELECT id, name, department_id, folder, head_agent_id, member_ids,
                created_at, updated_at, repo_url, checkout_path, last_sync_sha, last_sync_at, branch, subpath
         FROM org_teams
         WHERE repo_url = ?`
      )
      .get(normalizedUrl) as
      | {
          id: string;
          name: string;
          department_id: string;
          folder: string;
          head_agent_id: string | null;
          member_ids: string;
          created_at: number;
          updated_at: number;
          repo_url: string;
          checkout_path: string | null;
          last_sync_sha: string | null;
          last_sync_at: number | null;
          branch: string | null;
          subpath: string | null;
        }
      | undefined;

    if (!row) return null;

    return {
      id: row.id,
      name: row.name,
      departmentId: row.department_id,
      folder: row.folder,
      headAgentId: row.head_agent_id,
      memberIds: parseMemberIds(row.member_ids),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      repoUrl: row.repo_url,
      checkoutPath: row.checkout_path || '',
      lastSyncSha: row.last_sync_sha,
      lastSyncAt: row.last_sync_at,
      branch: row.branch || '',
      subpath: row.subpath,
    };
  }

  /** Create or get existing repo team (attach-or-open).
   * Returns existing team if repo identity matches, otherwise creates new.
   * PRESERVES: roster (memberIds), head (headAgentId), folder, checkoutPath, branch, subpath, sync meta on reattach.
   * Uses SQLite INSERT OR IGNORE + UNIQUE constraint for atomicity. */
  async attachOrOpen(
    identity: RepoIdentity,
    name: string,
    departmentId: string,
    folder: string,
    headAgentId: string | null,
    memberIds: string[],
    checkoutPath: string
  ): Promise<OrgRepoTeam> {
    const db = await this.getDriver();
    const normalizedUrl = this.normalizeRepoUrl(identity.repoUrl);
    const now = Date.now();
    const memberIdsJson = JSON.stringify(memberIds);
    assertSpecialistCap(memberIds, headAgentId);

    const SELECT_COLS = `id, name, department_id, folder, head_agent_id, member_ids,
                  created_at, updated_at, repo_url, checkout_path, last_sync_sha, last_sync_at, branch, subpath`;
    const toRepoTeam = (row: {
      id: string;
      name: string;
      department_id: string;
      folder: string;
      head_agent_id: string | null;
      member_ids: string | null;
      created_at: number;
      updated_at: number;
      repo_url: string;
      checkout_path: string | null;
      last_sync_sha: string | null;
      last_sync_at: number | null;
      branch: string | null;
      subpath: string | null;
    }): OrgRepoTeam => ({
      id: row.id,
      name: row.name,
      departmentId: row.department_id,
      folder: row.folder,
      headAgentId: row.head_agent_id,
      memberIds: parseMemberIds(row.member_ids),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      repoUrl: row.repo_url,
      checkoutPath: row.checkout_path || '',
      lastSyncSha: row.last_sync_sha,
      lastSyncAt: row.last_sync_at,
      branch: row.branch || '',
      subpath: row.subpath,
    });

    // SELECT first: reattach never re-inserts (preserves roster/head/folder/checkout/sync meta).
    const existing = db.prepare(`SELECT ${SELECT_COLS} FROM org_teams WHERE repo_url = ?`).get(normalizedUrl) as
      | Parameters<typeof toRepoTeam>[0]
      | undefined;
    if (existing) {
      db.prepare(
        `UPDATE org_teams SET name = ?, department_id = ?, updated_at = ?, checkout_path = ?
         WHERE repo_url = ?`
      ).run(name, departmentId, now, checkoutPath, normalizedUrl);
      const row = db.prepare(`SELECT ${SELECT_COLS} FROM org_teams WHERE repo_url = ?`).get(normalizedUrl)!;
      return toRepoTeam(row as Parameters<typeof toRepoTeam>[0]);
    }

    const insertStmt = db.prepare(
      `INSERT OR IGNORE INTO org_teams (id, name, department_id, folder, head_agent_id, member_ids,
                                         created_at, updated_at, repo_url, checkout_path, last_sync_sha, last_sync_at, branch, subpath)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, '', NULL)`
    );
    const teamId = randomUUID();
    const insertResult = insertStmt.run(
      teamId,
      name,
      departmentId,
      folder,
      headAgentId,
      memberIdsJson,
      now,
      now,
      normalizedUrl,
      checkoutPath
    );

    if (insertResult.changes > 0) {
      // Insert succeeded - new team created
      const row = db.prepare(`SELECT ${SELECT_COLS} FROM org_teams WHERE repo_url = ?`).get(normalizedUrl)!;
      return toRepoTeam(row as Parameters<typeof toRepoTeam>[0]);
    }

    // Insert was ignored (UNIQUE conflict / race) - team exists, update mutable fields only
    db.prepare(
      `UPDATE org_teams SET name = ?, department_id = ?, updated_at = ?, checkout_path = ?
       WHERE repo_url = ?`
    ).run(name, departmentId, now, checkoutPath, normalizedUrl);

    const row = db.prepare(`SELECT ${SELECT_COLS} FROM org_teams WHERE repo_url = ?`).get(normalizedUrl)!;
    return toRepoTeam(row as Parameters<typeof toRepoTeam>[0]);
  }

  /** Update repo team (mutable fields only: name, departmentId, folder, headAgentId, checkoutPath).
   * Preserves immutable: id, createdAt, repoUrl, memberIds, branch, subpath, sync meta. */
  async updateRepoTeam(team: OrgRepoTeam): Promise<void> {
    assertSpecialistCap(team.memberIds, team.headAgentId);
    const db = await this.getDriver();
    const now = Date.now();

    db.prepare(`
      UPDATE org_teams
      SET name = ?, department_id = ?, folder = ?, head_agent_id = ?,
          checkout_path = ?, updated_at = ?
      WHERE id = ?
    `).run(team.name, team.departmentId, team.folder, team.headAgentId, team.checkoutPath, now, team.id);
  }

  /** Delete repo team by ID. */
  async deleteRepoTeam(teamId: string): Promise<void> {
    const db = await this.getDriver();
    db.prepare('DELETE FROM org_teams WHERE id = ? AND repo_url IS NOT NULL').run(teamId);
  }

  /** Update sync metadata after manual sync. */
  async updateSyncMeta(teamId: string, sha: string): Promise<void> {
    const db = await this.getDriver();
    const now = Date.now();
    db.prepare(`
      UPDATE org_teams
      SET last_sync_sha = ?, last_sync_at = ?, updated_at = ?
      WHERE id = ? AND repo_url IS NOT NULL
    `).run(sha, now, now, teamId);
  }

  /** Ask R&D: deliver a request to the repo team that owns the target path.
   * Cross-repo requests are rejected so work always executes in the owning
   * team's authorized checkout. Returns the receiving team and its execution
   * folder; a caller can then drive its normal task execution path from there. */
  async askAcrossRepoTeams(request: { request: string; targetPath: string }): Promise<{
    request: string;
    routedToTeamId: string;
    executionFolder: string;
    repoUrl: string;
  }> {
    const teams = await this.listRepoTeams();
    if (teams.length === 0) throw new Error('Ask R&D failed: no repository teams are attached.');

    const target = request.targetPath.replace(/\\/g, '/');
    // Overlapping checkouts are legal (e.g. a monorepo root and a package inside it);
    // the longest matching root owns the target so a wider checkout cannot shadow it.
    let owner: OrgRepoTeam | undefined;
    for (const team of teams) {
      if (!isWithinCheckout(team.checkoutPath, target)) continue;
      if (!owner || canonicalSegments(team.checkoutPath).length > canonicalSegments(owner.checkoutPath).length) {
        owner = team;
      }
    }
    if (!owner) {
      throw new Error(
        `Ask R&D failed: "${request.targetPath}" is outside every repo team checkout (${teams
          .map((t) => t.checkoutPath)
          .join(', ')}).`
      );
    }
    return {
      request: request.request,
      routedToTeamId: owner.id,
      executionFolder: owner.checkoutPath,
      repoUrl: owner.repoUrl,
    };
  }

  /** Convert to base OrgTeam for compatibility. */
  static toOrgTeam(repoTeam: OrgRepoTeam): OrgTeam {
    return {
      id: repoTeam.id,
      name: repoTeam.name,
      departmentId: repoTeam.departmentId,
      folder: repoTeam.folder,
      headAgentId: repoTeam.headAgentId,
      memberIds: repoTeam.memberIds,
      createdAt: repoTeam.createdAt,
      updatedAt: repoTeam.updatedAt,
    };
  }
}

export const orgRepoTeamService = new OrgRepoTeamService();
