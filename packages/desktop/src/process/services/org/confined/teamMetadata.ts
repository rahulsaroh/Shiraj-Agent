/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { getDataPath } from '@process/utils';

export type StoredTeamMetadata = {
  mode?: 'workplace' | 'organization';
  parentId?: string | null;
  departmentRole?: string;
  description?: string;
};

export type UpdateBackendTeamMetadataParams = {
  id: string;
  name?: string;
  workspace?: string;
  leader_assistant_id?: string;
  parent_id?: string | null;
  department_role?: string;
  description?: string;
  sub_team_ids?: string[];
  mode?: 'workplace' | 'organization';
};

async function openBackendDb() {
  const dbPath = path.join(getDataPath(), 'aionui-backend.db');
  if (!existsSync(dbPath)) return null;

  if (typeof (process.versions as Record<string, unknown>)?.bun === 'string') {
    type BunSqliteDatabase = {
      new (dbFilePath: string): {
        prepare: (sql: string) => {
          run: (...params: unknown[]) => unknown;
          get: (...params: unknown[]) => unknown;
        };
        close: () => void;
      };
    };
    const bunSqliteModule = 'bun:sqlite';
    const { Database } = (await import(/* @vite-ignore */ bunSqliteModule)) as { Database: BunSqliteDatabase };
    const db = new Database(dbPath);
    return {
      run: (sql: string, ...params: unknown[]) => db.prepare(sql).run(...params),
      get: <T = unknown>(sql: string, ...params: unknown[]): T | undefined =>
        db.prepare(sql).get(...params) as T | undefined,
      close: () => db.close(),
    };
  }

  try {
    const { BetterSqlite3Driver } = await import('@process/services/database/drivers/BetterSqlite3Driver');
    const driver = new BetterSqlite3Driver(dbPath);
    return {
      run: (sql: string, ...params: unknown[]) => driver.prepare(sql).run(...params),
      get: <T = unknown>(sql: string, ...params: unknown[]): T | undefined =>
        driver.prepare(sql).get(...params) as T | undefined,
      close: () => driver.close(),
    };
  } catch (err) {
    console.error('[TeamMetadata] Failed to initialize SQLite driver:', err);
    return null;
  }
}

export async function readBackendTeamMetadata(ids: string[]): Promise<Record<string, StoredTeamMetadata>> {
  if (!ids.length) return {};
  const db = await openBackendDb();
  if (!db) throw new Error('Team database is unavailable.');
  try {
    if (!db.get("SELECT 1 FROM sqlite_master WHERE name = 'aionui_team_metadata'")) return {};
    const rows = db.get<{ metadata: string }>(
      "SELECT json_group_object(team_id, json_object('mode', mode, 'parentId', parent_id, 'departmentRole', department_role, 'description', description)) AS metadata FROM aionui_team_metadata WHERE team_id IN (SELECT value FROM json_each(?))",
      JSON.stringify(ids)
    );
    const parsed = JSON.parse(rows?.metadata ?? '{}') as Record<
      string,
      {
        mode: 'organization' | 'workplace' | null;
        parentId: string | null;
        departmentRole: string | null;
        description: string | null;
      }
    >;
    return Object.fromEntries(
      Object.entries(parsed).map(([id, value]) => [
        id,
        {
          ...(value.mode ? { mode: value.mode } : {}),
          ...(value.parentId !== null ? { parentId: value.parentId || null } : {}),
          ...(value.departmentRole !== null ? { departmentRole: value.departmentRole } : {}),
          ...(value.description !== null ? { description: value.description } : {}),
        },
      ])
    );
  } finally {
    db.close();
  }
}

export async function updateBackendTeamMetadata({
  id,
  name,
  workspace,
  leader_assistant_id,
  parent_id,
  department_role,
  description,
  mode,
}: UpdateBackendTeamMetadataParams): Promise<void> {
  const db = await openBackendDb();
  if (!db) {
    throw new Error('Team database is unavailable.');
  }
  let inTransaction = false;
  try {
    db.run('BEGIN IMMEDIATE');
    inTransaction = true;
    const now = Date.now();
    const teamRow = db.get<{ folder_id?: string; agents?: string; lead_agent_id?: string }>(
      'SELECT folder_id, agents, lead_agent_id FROM teams WHERE id = ?',
      id
    );
    if (!teamRow) throw new Error('Team is unavailable.');

    if (mode !== undefined || parent_id !== undefined || department_role !== undefined || description !== undefined) {
      db.run(
        'CREATE TABLE IF NOT EXISTS aionui_team_metadata (team_id TEXT PRIMARY KEY, mode TEXT, parent_id TEXT, department_role TEXT, description TEXT)'
      );
      db.run('INSERT OR IGNORE INTO aionui_team_metadata (team_id) VALUES (?)', id);
      if (mode !== undefined) db.run('UPDATE aionui_team_metadata SET mode = ? WHERE team_id = ?', mode, id);
      if (parent_id !== undefined)
        db.run('UPDATE aionui_team_metadata SET parent_id = ? WHERE team_id = ?', parent_id ?? '', id);
      if (department_role !== undefined)
        db.run('UPDATE aionui_team_metadata SET department_role = ? WHERE team_id = ?', department_role, id);
      if (description !== undefined)
        db.run('UPDATE aionui_team_metadata SET description = ? WHERE team_id = ?', description.trim(), id);
    }

    if (mode === 'workplace' || mode === 'organization') {
      const hasTeamModeCol = db.get<{ name: string }>(
        "SELECT name FROM pragma_table_info('teams') WHERE name = 'mode'"
      );
      if (hasTeamModeCol) {
        db.run('UPDATE teams SET mode = ?, updated_at = ? WHERE id = ?', mode, now, id);
      }

      const hasConvModeCol = db.get<{ name: string }>(
        "SELECT name FROM pragma_table_info('conversations') WHERE name = 'mode'"
      );
      if (hasConvModeCol) {
        db.run(
          `UPDATE conversations
           SET mode = ?, extra = json_set(extra, '$.mode', ?), updated_at = ?
           WHERE COALESCE(NULLIF(json_extract(extra, '$.team_id'), ''), NULLIF(json_extract(extra, '$.teamId'), '')) = ?`,
          mode,
          mode,
          now,
          id
        );
      } else {
        db.run(
          `UPDATE conversations
           SET extra = json_set(extra, '$.mode', ?), updated_at = ?
           WHERE COALESCE(NULLIF(json_extract(extra, '$.team_id'), ''), NULLIF(json_extract(extra, '$.teamId'), '')) = ?`,
          mode,
          now,
          id
        );
      }
    }

    if (workspace !== undefined) {
      const ws = workspace.trim();
      db.run('UPDATE teams SET workspace = ?, updated_at = ? WHERE id = ?', ws, now, id);

      if (teamRow.folder_id) {
        const normalizedPath = ws.replace(/\\/g, '/');
        const uri = normalizedPath.startsWith('/')
          ? `file://${encodeURI(normalizedPath)}`
          : `file:///${encodeURI(normalizedPath)}`;
        const canonical = uri.toLowerCase();
        db.run(
          'UPDATE folders SET resource_uri = ?, resource_canonical = ?, updated_at = ? WHERE folder_id = ?',
          uri,
          canonical,
          now,
          teamRow.folder_id
        );
      }

      db.run(
        `UPDATE conversations
       SET extra = json_set(extra, '$.workspace', ?), updated_at = ?
       WHERE COALESCE(NULLIF(json_extract(extra, '$.team_id'), ''), NULLIF(json_extract(extra, '$.teamId'), '')) = ?`,
        ws,
        now,
        id
      );
    }

    if (name !== undefined) {
      const trimmedName = name.trim();
      db.run('UPDATE teams SET name = ?, updated_at = ? WHERE id = ?', trimmedName, now, id);
      db.run(
        `UPDATE conversations
       SET extra = json_set(extra, '$.team_name', ?), updated_at = ?
       WHERE COALESCE(NULLIF(json_extract(extra, '$.team_id'), ''), NULLIF(json_extract(extra, '$.teamId'), '')) = ?`,
        trimmedName,
        now,
        id
      );
    }

    if (leader_assistant_id !== undefined) {
      try {
        const agentsList = JSON.parse(teamRow.agents || '[]') as Array<{ slot_id?: string; role?: string }>;
        if (Array.isArray(agentsList)) {
          for (const a of agentsList) {
            a.role = a.slot_id === leader_assistant_id ? 'leader' : 'teammate';
          }
          db.run(
            'UPDATE teams SET lead_agent_id = ?, agents = ?, updated_at = ? WHERE id = ?',
            leader_assistant_id,
            JSON.stringify(agentsList),
            now,
            id
          );
        } else {
          db.run('UPDATE teams SET lead_agent_id = ?, updated_at = ? WHERE id = ?', leader_assistant_id, now, id);
        }
      } catch {
        db.run('UPDATE teams SET lead_agent_id = ?, updated_at = ? WHERE id = ?', leader_assistant_id, now, id);
      }

      db.run(
        `UPDATE conversations
       SET extra = json_set(extra, '$.role',
         CASE WHEN json_extract(extra, '$.slot_id') = ? THEN 'leader' ELSE 'teammate' END
       ), updated_at = ?
       WHERE COALESCE(NULLIF(json_extract(extra, '$.team_id'), ''), NULLIF(json_extract(extra, '$.teamId'), '')) = ?`,
        leader_assistant_id,
        now,
        id
      );
    }
    db.run('COMMIT');
    inTransaction = false;
  } catch (err) {
    if (inTransaction) db.run('ROLLBACK');
    throw err;
  } finally {
    db.close();
  }
}
