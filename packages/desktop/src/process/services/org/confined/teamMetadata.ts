/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { fromBackendTeam } from '@/common/adapter/teamMapper';
import type { TeamCliChange } from '@/common/team/teamAdmin';
import { orgBackendJson } from '../orgBackendClient';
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

/** Switch an idle Organization roster in place. Removing a slot would delete its conversation. */
export async function changeMemberClis(id: string, changes: TeamCliChange[]): Promise<void> {
  if (
    !/^[a-z0-9-]+$/i.test(id) ||
    !Array.isArray(changes) ||
    !changes.length ||
    new Set(changes.map((c) => c.slotId)).size !== changes.length ||
    (await readBackendTeamMetadata([id]))[id]?.mode !== 'organization'
  )
    throw new Error('scope');
  const url = '/api/teams/' + encodeURIComponent(id);
  const team = fromBackendTeam(await orgBackendJson(url));
  if (
    team.id !== id ||
    team.assistants.some(
      (m) =>
        m.status === 'active' ||
        m.pending_confirmations ||
        ['busy', 'initializing', 'removing'].includes(m.context_reset.availability)
    )
  )
    throw new Error('busy');
  const db = await openBackendDb();
  if (!db) throw new Error('database');
  try {
    const targets = changes.map(({ slotId, from, cli, model }) => {
      const member = team.assistants.find((m) => m.slot_id === slotId && m.role === 'teammate');
      if (
        !member ||
        member.assistant_backend !== from ||
        typeof model !== 'string' ||
        !model ||
        typeof cli !== 'string' ||
        !/^[a-z0-9-]+$/.test(cli)
      )
        throw new Error('scope');
      const agent = db.get<{ agent_id: string; agent_type: string; assistant_id: string; definition: string }>(
        `SELECT a.agent_id, a.agent_type, d.assistant_id, d.id AS definition
         FROM agent_metadata a JOIN assistant_definitions d ON d.agent_id=a.agent_id
         WHERE a.backend=? AND a.enabled=1 AND a.last_check_status='online' AND a.agent_source='builtin'
         AND a.agent_type IN ('acp','antigravity') AND d.assistant_id='bare:'||a.agent_id
         AND d.user_id=(SELECT user_id FROM teams WHERE id=?) AND d.deleted_at IS NULL
         AND EXISTS(SELECT 1 FROM json_each(a.available_models,'$.available_models') WHERE json_extract(value,'$.id')=?)`,
        cli,
        id,
        model
      );
      if (!agent) throw new Error('catalog');
      return { member, agent, cli, model };
    });
    // Release idle cached runtimes before changing the backend. The next send attaches the new CLI.
    if (targets.some(({ member }) => member.context_reset.availability !== 'session_stopped'))
      await orgBackendJson(url + '/session', { method: 'DELETE' });
    db.run('BEGIN IMMEDIATE');
    try {
      const row = db.get<{ agents: string; user_id: string }>(
        'SELECT agents,user_id FROM teams WHERE id=? AND archived_at IS NULL',
        id
      );
      if (!row) throw new Error('scope');
      const slots = JSON.parse(row.agents) as Array<{
        slot_id: string;
        role: string;
        conversation_id: string;
        backend: string;
        assistant_id: string;
        model: string;
      }>;
      const now = Date.now();
      for (const { member, agent, cli, model } of targets) {
        const cid = member.conversation_id;
        const slot = slots.find(
          (s) => s.slot_id === member.slot_id && s.role === 'teammate' && s.conversation_id === cid
        );
        if (
          !slot ||
          slot.backend !== member.assistant_backend ||
          slot.assistant_id !== member.assistant_id ||
          slot.model !== member.model ||
          !db.get(
            `SELECT 1 FROM conversations c JOIN conversation_assistant_snapshots s ON c.id=s.conversation_id
               WHERE c.id=? AND c.user_id=? AND c.status!='running' AND json_extract(c.extra,'$.teamId')=?
               AND json_extract(c.extra,'$.slot_id')=?`,
            cid,
            row.user_id,
            id,
            member.slot_id
          )
        )
          throw new Error('stale');
        Object.assign(slot, { backend: cli, assistant_id: agent.assistant_id, model });
        db.run(
          `UPDATE conversations SET type=?,model=NULL,updated_at=?,extra=json_set(
          json_remove(extra,'$.current_mode_id','$.thought_level','$.session_id','$.team_mcp_stdio_config'),
          '$.backend',?,'$.assistant_id',?,'$.agent_id',?,'$.agent_source','builtin','$.provider_id',?,'$.current_model_id',?)
          WHERE id=?`,
          agent.agent_type,
          now,
          cli,
          agent.assistant_id,
          agent.agent_id,
          cli,
          model,
          cid
        );
        db.run(
          `UPDATE conversation_assistant_snapshots SET assistant_definition_id=?, assistant_id=?, assistant_source='generated',
          agent_id=?,resolved_model_id=?,updated_at=? WHERE conversation_id=?`,
          agent.definition,
          agent.assistant_id,
          agent.agent_id,
          model,
          now,
          cid
        );
        db.run(
          `INSERT INTO acp_session(conversation_id,agent_source,agent_id,session_config)
          VALUES (?,'builtin',?,?) ON CONFLICT(conversation_id) DO UPDATE SET agent_source='builtin',agent_id=excluded.agent_id,
          session_id=NULL,session_status='idle',session_config=excluded.session_config,suspended_at=NULL`,
          cid,
          agent.agent_id,
          JSON.stringify({ runtime: { current_model_id: model, config_selections: { model } } })
        );
      }
      db.run('UPDATE teams SET agents=?,updated_at=? WHERE id=?', JSON.stringify(slots), now, id);
      db.run('COMMIT');
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  } finally {
    db.close();
  }
}
