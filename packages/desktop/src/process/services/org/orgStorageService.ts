/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'node:path';
import fs from 'node:fs';
import { isValidExecutionEngineId } from '@/common/team/assistantRuntimeResolver';
import { getDataPath } from '@process/utils';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import type {
  OrgHierarchy,
  OrgProject,
  OrgAgentMember,
  OrgDepartmentNode,
  OrgTeamNode,
  OrgCronJob,
  OrgConversation,
  OrgStorageBundle,
  RootCEO,
  OrgExecutionEngine,
} from '@/types/organization';

export const MAX_STORAGE_VALUE_BYTES = 10 * 1024 * 1024;
/** Conversation snapshots contain the entire history and have no application size cap. */
export function isOrgStorageValueTooLarge(key: string, value: string): boolean {
  return (
    key !== 'aionui:org-conversations' &&
    key !== 'conversations' &&
    Buffer.byteLength(value, 'utf8') > MAX_STORAGE_VALUE_BYTES
  );
}

const LEGACY_IMPORT_MARKER = 'org_local_storage_import_v1';
const CONVERSATIONS_STORAGE_KEY = 'aionui:org-conversations';
const DELETED_CONVERSATIONS_TOMBSTONE_KEY = 'aionui:org-deleted-conversations';
const MAX_CONVERSATION_TOMBSTONES = 500;

export type SaveOrgDataOptions = {
  deletedIds?: string[];
  replaceAll?: boolean;
};

type StoredConversationLike = Record<string, unknown> & {
  id?: unknown;
  updatedAt?: unknown;
  timestamp?: unknown;
  messages?: unknown;
};

function getConversationEffectiveTime(conv: StoredConversationLike): number {
  const updatedAt = typeof conv.updatedAt === 'number' && Number.isFinite(conv.updatedAt) ? conv.updatedAt : 0;
  const timestamp = typeof conv.timestamp === 'number' && Number.isFinite(conv.timestamp) ? conv.timestamp : 0;
  let lastMsgTs = 0;
  if (Array.isArray(conv.messages) && conv.messages.length > 0) {
    const last = conv.messages[conv.messages.length - 1] as { timestamp?: unknown } | undefined;
    if (typeof last?.timestamp === 'number' && Number.isFinite(last.timestamp)) {
      lastMsgTs = last.timestamp;
    }
  }
  return Math.max(updatedAt, timestamp, lastMsgTs);
}

function getConversationMessageCount(conv: StoredConversationLike): number {
  return Array.isArray(conv.messages) ? conv.messages.length : 0;
}

/**
 * Picks the fresher version of a single conversation when two windows persist
 * overlapping snapshots of `aionui:org-conversations`.
 */
function pickFresherConversation(
  existing: StoredConversationLike,
  incoming: StoredConversationLike
): StoredConversationLike {
  const existingTime = getConversationEffectiveTime(existing);
  const incomingTime = getConversationEffectiveTime(incoming);
  const existingMsgs = getConversationMessageCount(existing);
  const incomingMsgs = getConversationMessageCount(incoming);

  if (incomingTime > existingTime) {
    // Incoming was mutated more recently; however never drop messages unless incoming
    // explicitly has an updatedAt newer than existing (e.g., error-retry cleanup).
    const incomingExplicitUpdate =
      typeof incoming.updatedAt === 'number' && Number.isFinite(incoming.updatedAt) ? incoming.updatedAt : 0;
    if (incomingMsgs >= existingMsgs || incomingExplicitUpdate > existingTime) {
      return { ...existing, ...incoming };
    }
    return existing;
  }

  if (existingTime > incomingTime) {
    if (incomingMsgs > existingMsgs) {
      return { ...existing, ...incoming };
    }
    return existing;
  }

  // Equal timestamps: prefer higher message count, otherwise incoming (e.g. metadata/title tweak).
  if (existingMsgs > incomingMsgs) {
    return existing;
  }
  return { ...existing, ...incoming };
}

function mergeConversationSnapshots(
  existingRaw: string | null,
  incomingList: unknown[],
  tombstones: Record<string, number>
): unknown[] {
  let existingList: unknown[] = [];
  if (existingRaw) {
    try {
      const parsed = JSON.parse(existingRaw) as unknown;
      if (Array.isArray(parsed)) existingList = parsed;
    } catch {
      existingList = [];
    }
  }

  const byId = new Map<string, StoredConversationLike>();
  const keyless: unknown[] = [];

  for (const item of existingList) {
    if (!item || typeof item !== 'object') continue;
    const conv = item as StoredConversationLike;
    if (typeof conv.id !== 'string' || !conv.id) {
      keyless.push(item);
      continue;
    }
    const deletedAt = tombstones[conv.id];
    if (deletedAt !== undefined && getConversationEffectiveTime(conv) <= deletedAt) {
      continue;
    }
    byId.set(conv.id, conv);
  }

  for (const item of incomingList) {
    if (!item || typeof item !== 'object') continue;
    const conv = item as StoredConversationLike;
    if (typeof conv.id !== 'string' || !conv.id) {
      keyless.push(item);
      continue;
    }
    const deletedAt = tombstones[conv.id];
    if (deletedAt !== undefined && getConversationEffectiveTime(conv) <= deletedAt) {
      continue;
    }
    const prev = byId.get(conv.id);
    if (!prev) {
      byId.set(conv.id, conv);
    } else {
      byId.set(conv.id, pickFresherConversation(prev, conv));
    }
  }

  return [...byId.values(), ...keyless];
}

function trimTombstones(tombstones: Record<string, number>): Record<string, number> {
  const entries = Object.entries(tombstones).filter(
    ([id, ts]) => typeof id === 'string' && id.length > 0 && typeof ts === 'number' && Number.isFinite(ts)
  );
  if (entries.length <= MAX_CONVERSATION_TOMBSTONES) {
    return Object.fromEntries(entries);
  }
  entries.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(entries.slice(0, MAX_CONVERSATION_TOMBSTONES));
}

function mergeImportedRecords<T extends { id: string }>(stored: T[], incoming: T[]): T[] {
  const merged = new Map<string, T>();
  for (const item of [...incoming, ...stored]) {
    if (!item || typeof item.id !== 'string' || !item.id) throw new Error('Invalid Organization record ID');
    merged.set(item.id, item);
  }
  return [...merged.values()];
}

export const ORG_EXTERNAL_STORAGE_WHITELIST = [
  'active_scope',
  'root_ceo',
  'cron_jobs',
  'conversations',
  'initialized',
  'aionui:active-scope',
];

/**
 * Validates whether a storage key is whitelisted.
 * Allowed keys are strictly 'aionui:active-scope', 'aionui:org-*', and internal org persistence keys.
 * External callers (via IPC) are never permitted to write or read reserved keys like 'master_root'.
 */
export function isValidOrgStorageKey(key: unknown, allowInternal = false): boolean {
  if (typeof key !== 'string' || !key || key.length > 256) {
    return false;
  }
  if (
    key === LEGACY_IMPORT_MARKER ||
    key === 'master_root' ||
    key === 'master_root_configured' ||
    key === 'department_folder_grants' ||
    key === 'aionui:org-folder-boundary' ||
    key === 'remote_access_grants' ||
    key === 'remote_pairing_codes' ||
    key === 'remote_session_tokens' ||
    key === 'remote_usage_ledger' ||
    key.startsWith('department_move:')
  ) {
    return allowInternal === true;
  }
  if (key === 'aionui:active-scope' || key.startsWith('aionui:org-')) {
    return true;
  }
  return ORG_EXTERNAL_STORAGE_WHITELIST.includes(key);
}

/**
 * Validates member shape.
 */
export function validateMemberShape(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const m = raw as Record<string, unknown>;
  if (typeof m.id !== 'string' || !m.id || m.id.length > 128) return false;
  if (typeof m.name !== 'string' || !m.name || m.name.length > 256) return false;
  if (typeof m.role !== 'string' || !m.role || m.role.length > 256) return false;
  if (m.systemPrompt !== undefined && (typeof m.systemPrompt !== 'string' || m.systemPrompt.length > 50000))
    return false;
  if (m.executionEngine !== undefined && !isValidExecutionEngineId(m.executionEngine)) return false;
  if (m.model !== undefined && m.model !== null) {
    if (typeof m.model !== 'object') return false;
    const model = m.model as Record<string, unknown>;
    if (model.modelId !== undefined && typeof model.modelId !== 'string') return false;
    if (model.providerId !== undefined && typeof model.providerId !== 'string') return false;
    if (model.executionEngine !== undefined && !isValidExecutionEngineId(model.executionEngine)) return false;
  }
  return true;
}

/**
 * Validates project shape.
 */
export function validateProjectShape(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const p = raw as Record<string, unknown>;
  if (typeof p.id !== 'string' || !p.id || p.id.length > 128) return false;
  if (typeof p.name !== 'string' || !p.name || p.name.length > 256) return false;
  if (typeof p.departmentId !== 'string' || !p.departmentId || p.departmentId.length > 128) return false;
  if (p.workspacePath !== null && p.workspacePath !== undefined && typeof p.workspacePath !== 'string') return false;
  if (
    p.workspacePaths !== undefined &&
    (!Array.isArray(p.workspacePaths) ||
      p.workspacePaths.length > 20 ||
      !p.workspacePaths.every((item: unknown) => typeof item === 'string' && item.length <= 4096))
  )
    return false;
  if (
    p.approvalPolicy !== undefined &&
    (typeof p.approvalPolicy !== 'string' || !['read_only', 'auto_edit', 'full_auto'].includes(p.approvalPolicy))
  )
    return false;
  if (
    p.allowlist !== undefined &&
    (!Array.isArray(p.allowlist) ||
      p.allowlist.length > 20 ||
      !p.allowlist.every((item: unknown) => typeof item === 'string' && item.length <= 4096))
  )
    return false;
  if (
    p.memberSources !== undefined &&
    (typeof p.memberSources !== 'object' ||
      p.memberSources === null ||
      Array.isArray(p.memberSources) ||
      Object.keys(p.memberSources).length > 1000 ||
      !Object.entries(p.memberSources).every(
        ([memberId, source]) =>
          memberId.length <= 128 &&
          typeof source === 'object' &&
          source !== null &&
          (!('direct' in source) || typeof (source as { direct?: unknown }).direct === 'boolean') &&
          (!('teamIds' in source) ||
            (Array.isArray((source as { teamIds?: unknown }).teamIds) &&
              (source as { teamIds: unknown[] }).teamIds.length <= 100 &&
              (source as { teamIds: unknown[] }).teamIds.every(
                (id: unknown) => typeof id === 'string' && id.length <= 128
              )))
      ))
  )
    return false;
  return true;
}

function serializeProjectContext(project: OrgProject): string | null {
  const context = {
    ...project.context,
    ...(project.workspacePaths?.length ? { workspacePaths: project.workspacePaths } : {}),
    ...(project.approvalPolicy ? { approvalPolicy: project.approvalPolicy } : {}),
    ...(project.allowlist?.length ? { allowlist: project.allowlist } : {}),
    ...(project.memberSources ? { memberSources: project.memberSources } : {}),
    ...(project.cliDefaults ? { cliDefaults: project.cliDefaults } : {}),
    ...(project.backendTeamId ? { backendTeamId: project.backendTeamId } : {}),
    ...(project.leadAssistantId ? { leadAssistantId: project.leadAssistantId } : {}),
    ...(project.model ? { model: project.model } : {}),
  };
  return Object.keys(context).length > 0 ? JSON.stringify(context) : null;
}

/**
 * Validates full bundle shape.
 */
export function validateBundleShape(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const bundle = raw as Record<string, unknown>;
  if (!bundle.hierarchy || typeof bundle.hierarchy !== 'object') return false;
  const hierarchy = bundle.hierarchy as Record<string, unknown>;
  if (!hierarchy.rootCeo || typeof hierarchy.rootCeo !== 'object') return false;
  if (!Array.isArray(hierarchy.departments) || hierarchy.departments.length > 100) return false;
  if (
    bundle.members &&
    (!Array.isArray(bundle.members) || bundle.members.length > 1000 || !bundle.members.every(validateMemberShape))
  )
    return false;
  if (
    bundle.projects &&
    (!Array.isArray(bundle.projects) || bundle.projects.length > 500 || !bundle.projects.every(validateProjectShape))
  )
    return false;
  if (bundle.teams && (!Array.isArray(bundle.teams) || bundle.teams.length > 200)) return false;
  if (bundle.cronJobs && (!Array.isArray(bundle.cronJobs) || bundle.cronJobs.length > 200)) return false;
  if (bundle.conversations && (!Array.isArray(bundle.conversations) || bundle.conversations.length > 1000))
    return false;
  return true;
}

export class OrgStorageService {
  private static instance: OrgStorageService | null = null;
  private driver: ISqliteDriver | null = null;

  constructor(customDriver?: ISqliteDriver) {
    if (customDriver) {
      this.driver = customDriver;
    }
  }

  public static hasInstance(): boolean {
    return OrgStorageService.instance !== null;
  }

  public static getInstance(): OrgStorageService {
    if (!OrgStorageService.instance) {
      OrgStorageService.instance = new OrgStorageService();
    }
    return OrgStorageService.instance;
  }

  public static setInstance(instance: OrgStorageService | null): void {
    OrgStorageService.instance = instance;
  }

  /** Get the SQLite driver (initializes if needed). Public for services that need direct SQL. */
  public async getDriver(): Promise<ISqliteDriver> {
    if (this.driver) {
      return this.driver;
    }
    try {
      const { BetterSqlite3Driver } = await import('@process/services/database/drivers/BetterSqlite3Driver');
      const dbPath = path.join(getDataPath(), 'aionui.db');
      this.driver = new BetterSqlite3Driver(dbPath);
      const { initSchema } = await import('@process/services/database/schema');
      initSchema(this.driver);
      return this.driver;
    } catch (err) {
      console.error('[OrgStorageService] Failed to initialize BetterSqlite3Driver:', err);
      throw err;
    }
  }

  public async saveData(
    key: string,
    value: string,
    allowInternal = false,
    options?: SaveOrgDataOptions
  ): Promise<boolean> {
    if (!isValidOrgStorageKey(key, allowInternal)) {
      console.error(`[OrgStorageService] Rejected unwhitelisted storage key: "${key}"`);
      return false;
    }
    if (typeof value !== 'string' || isOrgStorageValueTooLarge(key, value)) {
      console.error(`[OrgStorageService] Invalid or oversized value for key: "${key}"`);
      return false;
    }

    const db = await this.getDriver();
    const now = Date.now();
    try {
      if (key === CONVERSATIONS_STORAGE_KEY) {
        db.beginTransaction();
        try {
          if (options?.replaceAll) {
            db.prepare(
              `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
            ).run(key, value, now);
            db.prepare('DELETE FROM org_state WHERE key = ?').run(DELETED_CONVERSATIONS_TOMBSTONE_KEY);
            db.commitTransaction();
            return true;
          }

          const existingRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get(key) as
            | { value: string }
            | undefined;
          const deletedIds = Array.isArray(options?.deletedIds)
            ? options.deletedIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
            : [];

          if (!existingRow && deletedIds.length === 0) {
            db.prepare(
              `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
            ).run(key, value, now);
            db.commitTransaction();
            return true;
          }

          let parsedIncoming: unknown;
          try {
            parsedIncoming = JSON.parse(value);
          } catch {
            parsedIncoming = null;
          }

          if (!Array.isArray(parsedIncoming)) {
            db.prepare(
              `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
            ).run(key, value, now);
            db.commitTransaction();
            return true;
          }

          const tombstoneRow = db
            .prepare('SELECT value FROM org_state WHERE key = ?')
            .get(DELETED_CONVERSATIONS_TOMBSTONE_KEY) as { value: string } | undefined;
          let tombstones: Record<string, number> = {};
          if (tombstoneRow?.value) {
            try {
              const parsed = JSON.parse(tombstoneRow.value) as unknown;
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                tombstones = parsed as Record<string, number>;
              }
            } catch {
              tombstones = {};
            }
          }

          let tombstonesChanged = false;
          for (const id of deletedIds) {
            tombstones[id] = now;
            tombstonesChanged = true;
          }

          const merged = mergeConversationSnapshots(existingRow?.value ?? null, parsedIncoming, tombstones);
          db.prepare(
            `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
          ).run(key, JSON.stringify(merged), now);

          if (tombstonesChanged) {
            const trimmed = trimTombstones(tombstones);
            db.prepare(
              `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
            ).run(DELETED_CONVERSATIONS_TOMBSTONE_KEY, JSON.stringify(trimmed), now);
          }

          db.commitTransaction();
          return true;
        } catch (txErr) {
          db.rollbackTransaction();
          throw txErr;
        }
      }

      db.prepare(
        `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(key, value, now);
      return true;
    } catch (err) {
      console.error(`[OrgStorageService] Failed to save key "${key}":`, err);
      return false;
    }
  }

  public async loadData(key: string, allowInternal = false): Promise<string | null> {
    if (!isValidOrgStorageKey(key, allowInternal)) {
      console.error(`[OrgStorageService] Rejected unwhitelisted storage key: "${key}"`);
      return null;
    }

    const db = await this.getDriver();
    try {
      const row = db.prepare('SELECT value FROM org_state WHERE key = ?').get(key) as { value: string } | undefined;
      return row ? row.value : null;
    } catch (err) {
      console.error(`[OrgStorageService] Failed to load key "${key}":`, err);
      return null;
    }
  }

  /** Execute a function within a SQLite transaction (supports async operations). */
  public async runInTransaction<T>(fn: (db: ISqliteDriver) => Promise<T>): Promise<T> {
    const db = await this.getDriver();
    db.beginTransaction();
    try {
      const result = await fn(db);
      db.commitTransaction();
      return result;
    } catch (error) {
      db.rollbackTransaction();
      throw error;
    }
  }

  /** Snapshot a set of storage keys for potential rollback. */
  public async snapshotKeys(keys: string[]): Promise<Map<string, string | null>> {
    const snapshots = new Map<string, string | null>();
    for (const key of keys) {
      snapshots.set(key, await this.loadData(key, true));
    }
    return snapshots;
  }

  /** Restore storage keys from a snapshot. */
  public async restoreSnapshot(snapshots: Map<string, string | null>): Promise<void> {
    for (const [key, value] of snapshots) {
      if (value === null) {
        await this.deleteData(key);
      } else {
        await this.saveData(key, value);
      }
    }
  }

  /** Delete a storage key. */
  public async deleteData(key: string): Promise<void> {
    const db = await this.getDriver();
    db.prepare('DELETE FROM org_state WHERE key = ?').run(key);
  }

  public async getMembers(): Promise<OrgAgentMember[]> {
    const db = await this.getDriver();
    try {
      const rows = db
        .prepare('SELECT id, name, role, system_prompt, model, skills FROM org_members ORDER BY name ASC')
        .all() as Array<{
        id: string;
        name: string;
        role: string;
        system_prompt: string | null;
        model: string | null;
        skills: string | null;
      }>;

      return rows.map(
        (r): OrgAgentMember => ({
          id: r.id,
          canonicalAgentId: r.id,
          name: r.name,
          role: r.role,
          systemPrompt: r.system_prompt || undefined,
          model: r.model ? JSON.parse(r.model) : undefined,
          skills: r.skills ? JSON.parse(r.skills) : [],
          assignedTeamIds: [] as string[],
          lastActiveAt: null as number | null,
          status: 'idle',
          executionEngine: (r.model ? JSON.parse(r.model).executionEngine : undefined) as
            | OrgExecutionEngine
            | undefined,
        })
      );
    } catch (err) {
      console.error('[OrgStorageService] getMembers failed:', err);
      return [];
    }
  }

  public async saveMember(member: OrgAgentMember): Promise<boolean> {
    const db = await this.getDriver();
    const now = Date.now();
    try {
      db.prepare(
        `INSERT INTO org_members (id, name, role, system_prompt, model, skills, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           role = excluded.role,
           system_prompt = excluded.system_prompt,
           model = excluded.model,
           skills = excluded.skills,
           updated_at = excluded.updated_at`
      ).run(
        member.id,
        member.name,
        member.role,
        member.systemPrompt || null,
        member.model || member.executionEngine
          ? JSON.stringify({
              ...member.model,
              executionEngine: member.executionEngine,
            })
          : null,
        member.skills ? JSON.stringify(member.skills) : JSON.stringify([]),
        now,
        now
      );
      return true;
    } catch (err) {
      console.error('[OrgStorageService] saveMember failed:', err);
      return false;
    }
  }

  public async saveMembers(members: OrgAgentMember[]): Promise<boolean> {
    if (!Array.isArray(members) || members.length > 1000 || !members.every(validateMemberShape)) {
      console.error('[OrgStorageService] Invalid members payload shape');
      return false;
    }
    const db = await this.getDriver();
    const now = Date.now();
    try {
      const stmt = db.prepare(
        `INSERT INTO org_members (id, name, role, system_prompt, model, skills, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           role = excluded.role,
           system_prompt = excluded.system_prompt,
           model = excluded.model,
           skills = excluded.skills,
           updated_at = excluded.updated_at`
      );
      db.transaction(() => {
        for (const m of members) {
          stmt.run(
            m.id,
            m.name,
            m.role,
            m.systemPrompt || null,
            m.model ? JSON.stringify(m.model) : null,
            m.skills ? JSON.stringify(m.skills) : JSON.stringify([]),
            now,
            now
          );
        }
      })();
      return true;
    } catch (err) {
      console.error('[OrgStorageService] saveMembers failed:', err);
      return false;
    }
  }

  public async deleteMember(id: string): Promise<boolean> {
    const db = await this.getDriver();
    try {
      db.prepare('DELETE FROM org_members WHERE id = ?').run(id);
      return true;
    } catch (err) {
      console.error('[OrgStorageService] deleteMember failed:', err);
      return false;
    }
  }

  public async getProjects(mode?: 'workplace' | 'organization'): Promise<OrgProject[]> {
    const db = await this.getDriver();
    try {
      let query =
        'SELECT id, name, department_id, workspace_path, member_ids, team_ids, goal, description, status, context, mode, updated_at FROM org_projects';
      const params: unknown[] = [];
      if (mode) {
        // Projects created before mode-scoped storage have a NULL mode. Keep
        // those legacy rows visible in Organization mode, matching the mode
        // fallback applied while mapping rows below.
        query += mode === 'organization' ? ' WHERE mode = ? OR mode IS NULL' : ' WHERE mode = ?';
        params.push(mode);
      }
      query += ' ORDER BY name ASC';

      const rows = db.prepare(query).all(...params) as Array<{
        id: string;
        name: string;
        department_id: string;
        workspace_path: string | null;
        member_ids: string | null;
        team_ids: string | null;
        goal: string | null;
        description: string | null;
        status: string | null;
        context: string | null;
        mode: string | null;
        updated_at?: number;
      }>;

      return rows.map((r): OrgProject => {
        const context = r.context
          ? (JSON.parse(r.context) as OrgProject['context'] & {
              cliDefaults?: OrgProject['cliDefaults'];
              backendTeamId?: string;
              leadAssistantId?: string;
              model?: OrgProject['model'];
            })
          : undefined;
        let parsedTeamIds: string[] = [];
        if (r.team_ids) {
          try {
            parsedTeamIds = JSON.parse(r.team_ids);
          } catch {}
        }
        return Object.assign(
          {
            id: r.id,
            name: r.name,
            departmentId: r.department_id,
            teamIds: parsedTeamIds,
            memberIds: r.member_ids ? JSON.parse(r.member_ids) : [],
            goal: r.goal || undefined,
            description: r.description || undefined,
            status: (r.status as OrgProject[`status`]) || `active`,
            context,
            memberSources: context?.memberSources,
            workspacePaths: context?.workspacePaths,
            workspacePath: r.workspace_path || null,
            approvalPolicy: context?.approvalPolicy,
            allowlist: context?.allowlist,
          },
          context?.cliDefaults ? { cliDefaults: context.cliDefaults } : {},
          context?.backendTeamId ? { backendTeamId: context.backendTeamId } : {},
          context?.leadAssistantId ? { leadAssistantId: context.leadAssistantId } : {},
          context?.model ? { model: context.model } : {},
          { mode: (r.mode as `workplace` | `organization`) || `organization`, updatedAt: r.updated_at }
        );
      });
    } catch (err) {
      console.error('[OrgStorageService] getProjects failed:', err);
      return [];
    }
  }

  public async saveProject(project: OrgProject): Promise<boolean> {
    const db = await this.getDriver();
    const now = project.updatedAt || Date.now();
    try {
      db.prepare(
        `INSERT INTO org_projects (id, name, department_id, workspace_path, member_ids, team_ids, goal, description, status, context, mode, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           department_id = excluded.department_id,
           workspace_path = excluded.workspace_path,
           member_ids = excluded.member_ids,
           team_ids = excluded.team_ids,
           goal = excluded.goal,
           description = excluded.description,
           status = excluded.status,
           context = excluded.context,
           mode = excluded.mode,
           updated_at = excluded.updated_at`
      ).run(
        project.id,
        project.name,
        project.departmentId,
        project.workspacePath || null,
        JSON.stringify(project.memberIds || []),
        JSON.stringify(project.teamIds || []),
        project.goal || null,
        project.description || null,
        project.status || 'active',
        serializeProjectContext(project),
        project.mode || 'organization',
        project.createdAt || now,
        now
      );
      return true;
    } catch (err) {
      console.error('[OrgStorageService] saveProject failed:', err);
      return false;
    }
  }

  public async saveProjects(
    projects: OrgProject[],
    mode?: 'workplace' | 'organization',
    deletedProjectId?: string
  ): Promise<boolean> {
    if (!Array.isArray(projects)) {
      console.error('[OrgStorageService] Invalid projects payload shape: not an array');
      return false;
    }
    const db = await this.getDriver();
    const now = Date.now();
    try {
      const stmt = db.prepare(
        `INSERT INTO org_projects (id, name, department_id, workspace_path, member_ids, team_ids, goal, description, status, context, mode, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           department_id = excluded.department_id,
           workspace_path = excluded.workspace_path,
           member_ids = excluded.member_ids,
           team_ids = excluded.team_ids,
           goal = excluded.goal,
           description = excluded.description,
           status = excluded.status,
           context = excluded.context,
           mode = excluded.mode,
           updated_at = excluded.updated_at`
      );
      db.transaction(() => {
        if (deletedProjectId && mode) {
          db.prepare("DELETE FROM org_projects WHERE id = ? AND COALESCE(mode, 'organization') = ?").run(
            deletedProjectId,
            mode
          );
        }
        for (const p of projects) {
          if (!validateProjectShape(p)) {
            console.warn('[OrgStorageService] Skipping invalid project row:', p);
            continue;
          }
          const itemMode = p.mode || mode || 'organization';
          stmt.run(
            p.id,
            p.name,
            p.departmentId,
            p.workspacePath || null,
            JSON.stringify(p.memberIds || []),
            JSON.stringify(p.teamIds || []),
            p.goal || null,
            p.description || null,
            p.status || 'active',
            serializeProjectContext(p),
            itemMode,
            p.createdAt || now,
            p.updatedAt || now
          );
        }
      })();
      return true;
    } catch (err) {
      console.error('[OrgStorageService] saveProjects failed:', err);
      return false;
    }
  }

  public async deleteProject(id: string): Promise<boolean> {
    const db = await this.getDriver();
    try {
      db.prepare('DELETE FROM org_projects WHERE id = ?').run(id);
      return true;
    } catch (err) {
      console.error('[OrgStorageService] deleteProject failed:', err);
      return false;
    }
  }

  public async deleteDepartment(id: string): Promise<boolean> {
    const db = await this.getDriver();
    try {
      db.transaction(() => {
        db.prepare('DELETE FROM org_projects WHERE department_id = ?').run(id);
        db.prepare('DELETE FROM org_departments WHERE id = ?').run(id);
      })();
      return true;
    } catch (err) {
      console.error('[OrgStorageService] deleteDepartment failed:', err);
      return false;
    }
  }

  public async getDepartments(): Promise<
    Array<{
      id: string;
      name: string;
      workspacePath: string | null;
      headAgentId: string | null;
      parentDepartmentId: string | null;
      description?: string;
      icon?: string;
      color?: string;
      orderIndex?: number;
      status?: string;
    }>
  > {
    const db = await this.getDriver();
    try {
      const rows = db
        .prepare(
          'SELECT id, name, workspace_path, head_agent_id, parent_department_id, description, icon, color, order_index, status FROM org_departments ORDER BY order_index ASC'
        )
        .all() as Array<{
        id: string;
        name: string;
        workspace_path: string | null;
        head_agent_id: string | null;
        parent_department_id: string | null;
        description: string | null;
        icon: string | null;
        color: string | null;
        order_index: number | null;
        status: string | null;
      }>;

      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        workspacePath: r.workspace_path,
        headAgentId: r.head_agent_id,
        parentDepartmentId: r.parent_department_id,
        description: r.description || undefined,
        icon: r.icon || undefined,
        color: r.color || undefined,
        orderIndex: r.order_index ?? undefined,
        status: r.status || 'idle',
      }));
    } catch (err) {
      console.error('[OrgStorageService] getDepartments failed:', err);
      return [];
    }
  }

  public async getFullBundle(): Promise<OrgStorageBundle | null> {
    await this.getDriver();
    try {
      const rootCeoRaw = await this.loadData('root_ceo');
      const cronJobsRaw = (await this.loadData('aionui:org-cron-jobs')) ?? (await this.loadData('cron_jobs'));
      const conversationsRaw =
        (await this.loadData('aionui:org-conversations')) ?? (await this.loadData('conversations'));
      const activeScope = ((await this.loadData('aionui:active-scope')) ??
        (await this.loadData('active_scope'))) as OrgStorageBundle['activeScope'];
      const storedHierarchy = await this.loadData('aionui:org-hierarchy');

      const normalizedMembers = await this.getMembers();
      const memberSnapshot = await this.loadData('aionui:org-members');
      const snapshotMembers = memberSnapshot ? (JSON.parse(memberSnapshot) as OrgAgentMember[]) : [];
      const snapshotById = new Map(snapshotMembers.map((member) => [member.id, member]));
      const members = normalizedMembers.map((member) => {
        const snapshot = snapshotById.get(member.id);
        if (!snapshot) return member;
        return Object.assign(snapshot, {
          name: member.name,
          role: member.role,
          systemPrompt: member.systemPrompt,
          model: member.model,
          skills: member.skills,
        });
      });
      const projects = await this.getProjects();
      const deptRows = await this.getDepartments();

      // If nothing is initialized in SQLite, return null
      if (!storedHierarchy && !rootCeoRaw && members.length === 0 && deptRows.length === 0) {
        return null;
      }

      // Renderer saves hierarchy to 'aionui:org-hierarchy'; 'root_ceo' is a
      // legacy mirror only written by full-bundle import. Prefer the live
      // hierarchy so a freshly configured master folder is not shadowed by a
      // stale root_ceo (workspacePath empty → fail-closed scope check).
      let rootCeo: RootCEO;
      const hierarchyRootCeo: RootCEO | null = storedHierarchy ? (JSON.parse(storedHierarchy)?.rootCeo ?? null) : null;
      const legacyRootCeo: RootCEO | null = rootCeoRaw ? JSON.parse(rootCeoRaw) : null;
      if (hierarchyRootCeo && typeof hierarchyRootCeo === 'object') {
        rootCeo = { ...hierarchyRootCeo };
        if (!rootCeo.workspacePath && legacyRootCeo?.workspacePath) {
          rootCeo.workspacePath = legacyRootCeo.workspacePath;
        }
      } else if (legacyRootCeo) {
        rootCeo = legacyRootCeo;
      } else {
        rootCeo = {
          id: 'root-ceo',
          name: 'Global Executive HQ',
          parentId: null,
          workspacePath: null,
          ceoAgent: {
            id: 'agent-root-ceo',
            canonicalAgentId: 'canonical-root-ceo',
            name: 'Global Organization CEO',
            title: 'Chief Executive Officer',
            role: 'ceo',
            assignedTeamIds: [],
            lastActiveAt: Date.now(),
            status: 'idle',
          },
          status: 'idle',
          lastActiveAt: Date.now(),
        };
      }

      const memberMap = new Map<string, OrgAgentMember>();
      for (const m of members) {
        memberMap.set(m.id, m);
      }

      // Reconstruct departments without persisting duplicate rosters
      const departments: OrgDepartmentNode[] = deptRows.map((d) => {
        const headAgent = (d.headAgentId && memberMap.get(d.headAgentId)) || {
          id: `head-${d.id}`,
          canonicalAgentId: `head-${d.id}`,
          name: `${d.name} Head`,
          role: 'department_head',
          assignedTeamIds: [],
          lastActiveAt: null,
          status: 'idle',
        };

        const deptProjects = projects.filter((p) => p.departmentId === d.id);

        return {
          id: d.id,
          name: d.name,
          workspacePath: d.workspacePath,
          parentDepartmentId: d.parentDepartmentId,
          description: d.description,
          icon: d.icon,
          color: d.color,
          order: d.orderIndex,
          status: (d.status as OrgDepartmentNode['status']) || 'idle',
          departmentCeoAgent: headAgent,
          teams: [] as OrgDepartmentNode['teams'],
          linkedProjects: deptProjects.map((p) => ({
            id: p.id,
            name: p.name,
            path: p.workspacePath || undefined,
          })),
          lastActiveAt: null as number | null,
        };
      });

      const hierarchy: OrgHierarchy = storedHierarchy
        ? JSON.parse(storedHierarchy)
        : {
            rootCeo,
            departments,
            lastUpdated: Date.now(),
          };

      const cronJobs: OrgCronJob[] = cronJobsRaw ? JSON.parse(cronJobsRaw) : [];
      const conversations: OrgConversation[] = conversationsRaw ? JSON.parse(conversationsRaw) : [];

      // Collect all teams from all departments into a flat array
      const teams: OrgTeamNode[] = [];
      for (const dept of hierarchy.departments) {
        if (dept.teams && Array.isArray(dept.teams)) {
          for (const team of dept.teams) {
            teams.push({
              ...team,
              departmentId: dept.id,
            });
            // Include sub-teams if any
            if (team.subTeams && Array.isArray(team.subTeams)) {
              for (const subTeam of team.subTeams) {
                teams.push({
                  ...subTeam,
                  departmentId: dept.id,
                });
              }
            }
          }
        }
      }

      return {
        hierarchy,
        projects,
        members,
        teams,
        cronJobs,
        conversations,
        activeScope: activeScope || 'workplace',
      };
    } catch (err) {
      console.error('[OrgStorageService] getFullBundle failed:', err);
      return null;
    }
  }

  public async saveFullBundle(bundle: OrgStorageBundle): Promise<boolean> {
    if (!validateBundleShape(bundle)) {
      console.error('[OrgStorageService] Invalid bundle payload shape');
      return false;
    }
    const db = await this.getDriver();
    try {
      db.transaction(() => this.writeBundle(db, bundle))();
      return true;
    } catch (err) {
      console.error('[OrgStorageService] saveFullBundle failed:', err);
      return false;
    }
  }

  /** Import a legacy profile once, keeping both sources available for rollback. */
  public async importLegacyBundle(
    raw: unknown,
    options: { backupParent?: string; verifyWorkspaces: (bundle: OrgStorageBundle) => Promise<void> }
  ): Promise<'imported' | 'already-imported'> {
    if (!validateBundleShape(raw)) throw new Error('Invalid Organization migration bundle');
    const { hierarchy, projects, members, teams, cronJobs, conversations, activeScope } = raw as OrgStorageBundle;
    if (
      typeof hierarchy.rootCeo.id !== 'string' ||
      !hierarchy.rootCeo.id ||
      typeof hierarchy.rootCeo.name !== 'string' ||
      !hierarchy.departments.every(
        (department) => department && typeof department.id === 'string' && typeof department.name === 'string'
      ) ||
      !Array.isArray(projects) ||
      !Array.isArray(members) ||
      (teams !== undefined && !Array.isArray(teams)) ||
      !Array.isArray(cronJobs) ||
      (activeScope !== undefined && activeScope !== 'organization' && activeScope !== 'workplace')
    ) {
      throw new Error('Invalid Organization migration bundle');
    }
    const bundle = { hierarchy, projects, members, teams: teams ?? [], cronJobs, conversations, activeScope };
    if (Buffer.byteLength(JSON.stringify({ ...bundle, conversations: undefined }), 'utf8') > MAX_STORAGE_VALUE_BYTES)
      throw new Error('Organization migration bundle exceeds the storage limit');

    const db = await this.getDriver();
    const marker = db.prepare('SELECT 1 FROM org_state WHERE key = ?');
    if (marker.get(LEGACY_IMPORT_MARKER)) return 'already-imported';
    await options.verifyWorkspaces(bundle);
    if (marker.get(LEGACY_IMPORT_MARKER)) return 'already-imported';
    this.reconcileImportedBundle(db, bundle);
    const destinationRevision = db.pragma('data_version', { simple: true });
    const backupDir = fs.mkdtempSync(path.join(options.backupParent ?? getDataPath(), 'org-import-v1-'));
    fs.writeFileSync(path.join(backupDir, 'local-storage.json'), JSON.stringify(bundle), { flag: 'wx', mode: 0o600 });
    db.prepare('VACUUM INTO ?').run(path.join(backupDir, 'aionui.db'));
    return db.transaction(() => {
      if (marker.get(LEGACY_IMPORT_MARKER)) return 'already-imported' as const;
      if (db.pragma('data_version', { simple: true }) !== destinationRevision) {
        throw new Error('Organization SQLite data changed during the legacy import');
      }
      this.writeBundle(db, this.reconcileImportedBundle(db, bundle), true);
      db.prepare('INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)').run(
        LEGACY_IMPORT_MARKER,
        JSON.stringify({ version: 1, backupDir }),
        Date.now()
      );
      return 'imported' as const;
    })();
  }

  private reconcileImportedBundle(db: ISqliteDriver, incoming: OrgStorageBundle): OrgStorageBundle {
    const get = db.prepare('SELECT value FROM org_state WHERE key = ?');
    const read = (...keys: string[]): string | undefined =>
      keys.map((key) => (get.get(key) as { value: string } | undefined)?.value).find((value) => value !== undefined);
    const storedHierarchyRaw = read('aionui:org-hierarchy');
    const storedHierarchy = storedHierarchyRaw ? (JSON.parse(storedHierarchyRaw) as OrgHierarchy) : undefined;
    const rootRaw = read('root_ceo');
    const storedRoot = storedHierarchy?.rootCeo ?? (rootRaw ? (JSON.parse(rootRaw) as RootCEO) : undefined);
    if (
      (storedRoot && storedRoot.id !== incoming.hierarchy.rootCeo.id) ||
      (!storedHierarchy && db.prepare('SELECT 1 FROM org_departments LIMIT 1').get())
    ) {
      throw new Error('Organization SQLite data already exists. The legacy import requires reconciliation.');
    }
    const parseList = <T>(...keys: string[]): T[] => {
      const source = read(...keys);
      const list: unknown = source === undefined ? [] : JSON.parse(source);
      if (!Array.isArray(list)) throw new Error('Invalid persisted Organization list');
      return list as T[];
    };
    const storedScope = read('aionui:active-scope', 'active_scope');
    const merged: OrgStorageBundle = {
      ...incoming,
      hierarchy: {
        rootCeo: storedRoot ?? incoming.hierarchy.rootCeo,
        departments: mergeImportedRecords(storedHierarchy?.departments ?? [], incoming.hierarchy.departments),
        lastUpdated: Math.max(storedHierarchy?.lastUpdated ?? 0, incoming.hierarchy.lastUpdated ?? 0),
      },
      members: mergeImportedRecords(parseList<OrgAgentMember>('aionui:org-members'), incoming.members),
      cronJobs: mergeImportedRecords(parseList<OrgCronJob>('aionui:org-cron-jobs', 'cron_jobs'), incoming.cronJobs),
      conversations: mergeImportedRecords(
        parseList<OrgConversation>('aionui:org-conversations', 'conversations'),
        incoming.conversations ?? []
      ),
      activeScope: storedScope === 'organization' || storedScope === 'workplace' ? storedScope : incoming.activeScope,
    };
    if (!validateBundleShape(merged)) throw new Error('The reconciled Organization bundle exceeds the storage limits');
    return merged;
  }

  private writeBundle(db: ISqliteDriver, bundle: OrgStorageBundle, importing = false): void {
    const now = Date.now();
    // 1. Save metadata into org_state
    const stmtState = db.prepare(
      `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );
    stmtState.run('root_ceo', JSON.stringify(bundle.hierarchy.rootCeo), now);
    stmtState.run('aionui:org-hierarchy', JSON.stringify(bundle.hierarchy), now);
    stmtState.run('aionui:org-members', JSON.stringify(bundle.members), now);
    stmtState.run('cron_jobs', JSON.stringify(bundle.cronJobs || []), now);
    stmtState.run('aionui:org-cron-jobs', JSON.stringify(bundle.cronJobs || []), now);
    if (bundle.conversations) {
      const conversations = JSON.stringify(bundle.conversations);
      stmtState.run('conversations', conversations, now);
      stmtState.run('aionui:org-conversations', conversations, now);
    }
    if (bundle.activeScope) {
      stmtState.run('active_scope', bundle.activeScope, now);
      stmtState.run('aionui:active-scope', bundle.activeScope, now);
    }
    stmtState.run('initialized', 'true', now);

    // 2. Save members into org_members
    const stmtMember = db.prepare(
      `INSERT INTO org_members (id, name, role, system_prompt, model, skills, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             role = excluded.role,
             system_prompt = excluded.system_prompt,
             model = excluded.model,
             skills = excluded.skills,
             updated_at = excluded.updated_at`
    );
    const storedMember = importing ? db.prepare('SELECT 1 FROM org_members WHERE id = ?') : undefined;
    for (const m of bundle.members || []) {
      if (storedMember?.get(m.id)) continue;
      stmtMember.run(
        m.id,
        m.name,
        m.role,
        m.systemPrompt || null,
        m.model ? JSON.stringify(m.model) : null,
        JSON.stringify(m.skills || []),
        now,
        now
      );
    }

    // 3. Save departments into org_departments (roster is NOT stored)
    const stmtDept = db.prepare(
      `INSERT INTO org_departments (id, name, workspace_path, head_agent_id, parent_department_id, description, icon, color, order_index, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             workspace_path = excluded.workspace_path,
             head_agent_id = excluded.head_agent_id,
             parent_department_id = excluded.parent_department_id,
             description = excluded.description,
             icon = excluded.icon,
             color = excluded.color,
             order_index = excluded.order_index,
             status = excluded.status,
             updated_at = excluded.updated_at`
    );
    const storedDepartment = importing ? db.prepare('SELECT 1 FROM org_departments WHERE id = ?') : undefined;
    for (const d of bundle.hierarchy.departments || []) {
      if (storedDepartment?.get(d.id)) continue;
      stmtDept.run(
        d.id,
        d.name,
        d.workspacePath || null,
        d.departmentCeoAgent?.id || null,
        d.parentDepartmentId || null,
        d.description || null,
        d.icon || null,
        d.color || null,
        d.order ?? null,
        d.status || 'idle',
        now,
        now
      );
    }

    // 4. Save projects into org_projects
    const stmtProj = db.prepare(
      `INSERT INTO org_projects (id, name, department_id, workspace_path, member_ids, team_ids, goal, description, status, context, mode, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             department_id = excluded.department_id,
             workspace_path = excluded.workspace_path,
             member_ids = excluded.member_ids,
             team_ids = excluded.team_ids,
             goal = excluded.goal,
             description = excluded.description,
             status = excluded.status,
             context = excluded.context,
             mode = excluded.mode,
             updated_at = excluded.updated_at`
    );
    const storedProject = importing ? db.prepare('SELECT 1 FROM org_projects WHERE id = ?') : undefined;
    for (const p of bundle.projects || []) {
      if (storedProject?.get(p.id)) continue;
      stmtProj.run(
        p.id,
        p.name,
        p.departmentId,
        p.workspacePath || null,
        JSON.stringify(p.memberIds || []),
        JSON.stringify(p.teamIds || []),
        p.goal || null,
        p.description || null,
        p.status || 'active',
        serializeProjectContext(p),
        p.mode || 'organization',
        p.createdAt || now,
        p.updatedAt || now
      );
    }
  }
}

export const orgStorageService = OrgStorageService.getInstance();

export async function readAutoApproveMode(): Promise<'plan' | 'read_only' | 'yolo' | 'all' | 'none'> {
  try {
    const raw = await orgStorageService.loadData('aionui:org-auto-approve-permissions');
    if (!raw) return 'none';
    let mode: unknown = raw;
    try {
      mode = JSON.parse(raw);
    } catch {
      // Support values written before storage switched to JSON serialization.
    }
    if (mode === 'all' || mode === 'yolo' || mode === 'plan' || mode === 'read_only') return mode;
    if (mode === true) return 'yolo';
  } catch {
    // Settings are best-effort; default is manual approval.
  }
  return 'none';
}
