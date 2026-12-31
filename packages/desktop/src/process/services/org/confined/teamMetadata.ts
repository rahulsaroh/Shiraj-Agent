/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { fromBackendTeam } from '@/common/adapter/teamMapper';
import { isBareAssistant, isRuntimeVariantAssistant, isSafeAgentId } from '@/common/team/assistantRuntimeResolver';
import type { TeamCliChange } from '@/common/team/teamAdmin';
import { resolveSessionModeForAgent } from '@/common/team/teamSessionMode';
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
          all: (...params: unknown[]) => unknown[];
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
      all: <T = unknown>(sql: string, ...params: unknown[]): T[] => db.prepare(sql).all(...params) as T[],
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
      all: <T = unknown>(sql: string, ...params: unknown[]): T[] => driver.prepare(sql).all(...params) as T[],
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

type AgentCatalogRow = {
  agent_id: string;
  backend: string | null;
  agent_type: string;
  agent_source: string;
  available_models: string | null;
  assistant_id: string;
  definition: string;
  assistant_source: string;
};

type ProviderRow = {
  id: string;
  platform: string;
  models: string | null;
  model_enabled: string | null;
};

function parseAvailableModelIds(raw: string | null | undefined): {
  currentModelId?: string;
  modelIds: string[];
} {
  if (!raw) return { modelIds: [] };
  try {
    const parsed = JSON.parse(raw) as {
      current_model_id?: string;
      available_models?: Array<{ id?: string }>;
    };
    const modelIds = Array.isArray(parsed.available_models)
      ? parsed.available_models.map((item) => (typeof item?.id === 'string' ? item.id.trim() : '')).filter(Boolean)
      : [];
    const currentModelId =
      typeof parsed.current_model_id === 'string' && parsed.current_model_id.trim()
        ? parsed.current_model_id.trim()
        : undefined;
    return { currentModelId, modelIds };
  } catch {
    return { modelIds: [] };
  }
}

function getEnabledModelsFromProvider(row: ProviderRow): string[] {
  try {
    const models = JSON.parse(row.models || '[]') as unknown;
    if (!Array.isArray(models)) return [];
    const enabledMap = row.model_enabled ? (JSON.parse(row.model_enabled) as Record<string, boolean>) : null;
    return models
      .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
      .filter((m) => !enabledMap || enabledMap[m] !== false);
  } catch {
    return [];
  }
}

function resolveAionrsProviderModel(
  providers: ProviderRow[],
  requestedModel?: string,
  requestedProviderId?: string
): { providerId: string; model: string } | null {
  const trimmedModel = requestedModel?.trim();
  const explicitModel = trimmedModel && trimmedModel !== 'default' ? trimmedModel : undefined;
  const nonGoogleAuth = providers.filter((p) => !p.platform?.toLowerCase().includes('gemini-with-google-auth'));
  const pool = nonGoogleAuth.length > 0 ? nonGoogleAuth : providers;

  if (requestedProviderId) {
    const matched = providers.find((p) => p.id === requestedProviderId);
    if (matched) {
      const enabledModels = getEnabledModelsFromProvider(matched);
      const chosenModel = explicitModel || enabledModels[0];
      if (chosenModel) return { providerId: matched.id, model: chosenModel };
    }
  }

  if (explicitModel) {
    for (const provider of pool) {
      const enabledModels = getEnabledModelsFromProvider(provider);
      if (enabledModels.includes(explicitModel)) {
        return { providerId: provider.id, model: explicitModel };
      }
    }
    if (pool[0]) {
      return { providerId: pool[0].id, model: explicitModel };
    }
  }

  for (const provider of pool) {
    const enabledModels = getEnabledModelsFromProvider(provider);
    if (enabledModels[0]) {
      return { providerId: provider.id, model: enabledModels[0] };
    }
  }
  return null;
}

const CROSS_CLI_YOLO_MODES = new Set([
  'yolo',
  'yolonosandbox',
  'all',
  'bypasspermissions',
  'full-access',
  'agent-full-access',
]);

function normalizeModelForCompare(model: string | null | undefined): string {
  const trimmed = (model ?? '').trim();
  return trimmed === 'default' ? '' : trimmed;
}

function normalizeSessionModeForTargetCli(existingMode: string | undefined, targetCli: string): string | undefined {
  const trimmed = existingMode?.trim();
  if (!trimmed) return undefined;
  const normalizedTarget = targetCli.trim().toLowerCase();
  if (CROSS_CLI_YOLO_MODES.has(trimmed.toLowerCase())) {
    if (normalizedTarget === 'claude') return 'bypassPermissions';
    return resolveSessionModeForAgent('yolo', { assistant_backend: normalizedTarget });
  }
  return resolveSessionModeForAgent(trimmed, { assistant_backend: normalizedTarget });
}

/**
 * Switch any idle team leader or teammate CLI in place in the current chat.
 * Updates the team slot, conversation runtime, assistant snapshot, and ACP session
 * atomically while keeping the same team ID, slot ID, conversation ID, and chat history.
 */
export async function changeMemberClis(id: string, changes: TeamCliChange[]): Promise<void> {
  if (
    !/^[a-z0-9-]+$/i.test(id) ||
    !Array.isArray(changes) ||
    !changes.length ||
    new Set(changes.map((c) => c.slotId)).size !== changes.length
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
    const enabledProviders = db.all<ProviderRow>(
      `SELECT id, platform, models, model_enabled
       FROM providers
       WHERE enabled = 1
         AND (user_id = (SELECT user_id FROM teams WHERE id = ?) OR user_id = 'system_default_user')`,
      id
    );

    const targets = changes.map(({ slotId, from, cli, model, assistantId, providerId }) => {
      const member = team.assistants.find((m) => m.slot_id === slotId);
      const normalizedCli = typeof cli === 'string' ? cli.trim().toLowerCase() : '';
      const currentBackend = (member?.assistant_backend ?? '').trim().toLowerCase();
      if (
        !member ||
        (from && currentBackend && currentBackend !== from.trim().toLowerCase()) ||
        !normalizedCli ||
        !isSafeAgentId(normalizedCli)
      ) {
        throw new Error('scope');
      }

      let agent: AgentCatalogRow | undefined;
      const trimmedAssistantId = typeof assistantId === 'string' && assistantId.trim() ? assistantId.trim() : undefined;
      if (trimmedAssistantId) {
        agent = db.get<AgentCatalogRow>(
          `SELECT a.agent_id, a.backend, a.agent_type, a.agent_source, a.available_models,
                  d.assistant_id, d.id AS definition, d.source AS assistant_source
           FROM assistant_definitions d
           JOIN agent_metadata a ON a.agent_id = d.agent_id
           WHERE d.assistant_id = ?
             AND (d.user_id = (SELECT user_id FROM teams WHERE id = ?) OR d.user_id IS NULL)
             AND d.deleted_at IS NULL
             AND a.enabled = 1
             AND (a.last_check_status IS NULL OR a.last_check_status NOT IN ('offline', 'missing'))
           LIMIT 1`,
          trimmedAssistantId,
          id
        );
      }

      if (!agent) {
        if (normalizedCli === 'aionrs') {
          agent = db.get<AgentCatalogRow>(
            `SELECT a.agent_id, a.backend, a.agent_type, a.agent_source, a.available_models,
                    d.assistant_id, d.id AS definition, d.source AS assistant_source
             FROM agent_metadata a
             JOIN assistant_definitions d ON d.agent_id = a.agent_id
             WHERE a.agent_type = 'aionrs'
               AND a.enabled = 1
               AND (d.user_id = (SELECT user_id FROM teams WHERE id = ?) OR d.user_id IS NULL)
               AND d.deleted_at IS NULL
             ORDER BY CASE WHEN d.assistant_id = 'bare:' || a.agent_id THEN 0 ELSE 1 END ASC, d.assistant_id ASC
             LIMIT 1`,
            id
          );
        } else {
          agent = db.get<AgentCatalogRow>(
            `SELECT a.agent_id, a.backend, a.agent_type, a.agent_source, a.available_models,
                    d.assistant_id, d.id AS definition, d.source AS assistant_source
             FROM agent_metadata a
             JOIN assistant_definitions d ON d.agent_id = a.agent_id
             WHERE (a.backend = ? OR a.agent_type = ?)
               AND a.enabled = 1
               AND (a.last_check_status IS NULL OR a.last_check_status NOT IN ('offline', 'missing'))
               AND a.agent_type IN ('acp', 'antigravity')
               AND (d.user_id = (SELECT user_id FROM teams WHERE id = ?) OR d.user_id IS NULL)
               AND d.deleted_at IS NULL
             ORDER BY CASE WHEN d.assistant_id = 'bare:' || a.agent_id THEN 0 ELSE 1 END ASC, d.assistant_id ASC
             LIMIT 1`,
            normalizedCli,
            normalizedCli,
            id
          );
        }
      }

      if (!agent) throw new Error('catalog');

      const isAionrs = agent.agent_type === 'aionrs';
      const effectiveBackend = isAionrs ? 'aionrs' : agent.backend || agent.agent_type || normalizedCli;
      let resolvedModel: string;
      let aionrsModelJson: string | null = null;

      if (isAionrs) {
        const providerChoice = resolveAionrsProviderModel(enabledProviders, model, providerId);
        if (!providerChoice) throw new Error('catalog');
        resolvedModel = providerChoice.model;
        aionrsModelJson = JSON.stringify({
          provider_id: providerChoice.providerId,
          model: providerChoice.model,
          use_model: null,
        });
      } else {
        const { currentModelId, modelIds } = parseAvailableModelIds(agent.available_models);
        const requestedModel = typeof model === 'string' && model.trim() ? model.trim() : undefined;
        if (requestedModel && requestedModel !== 'default') {
          if (!trimmedAssistantId && modelIds.length > 0 && !modelIds.includes(requestedModel)) {
            throw new Error('catalog');
          }
          resolvedModel = requestedModel;
        } else {
          resolvedModel =
            currentModelId ||
            modelIds.find((candidate) => candidate !== 'default' && candidate !== 'auto') ||
            'default';
        }
      }

      return {
        member,
        agent,
        cli: effectiveBackend,
        model: resolvedModel,
        aionrsModelJson,
        explicitAssistantId: trimmedAssistantId,
      };
    });

    // Release cached runtimes before changing the backend. Subsequent ensureSession/send reloads fresh from SQLite.
    await orgBackendJson(url + '/session', { method: 'DELETE' }).catch(() => {});

    db.run('BEGIN IMMEDIATE');
    try {
      const row = db.get<{ agents: string; user_id: string }>(
        'SELECT agents, user_id FROM teams WHERE id = ? AND archived_at IS NULL',
        id
      );
      if (!row) throw new Error('scope');
      const slots = JSON.parse(row.agents) as Array<{
        slot_id: string;
        role: string;
        conversation_id: string;
        backend?: string | null;
        assistant_id: string;
        model?: string | null;
      }>;
      const now = Date.now();
      for (const { member, agent, cli, model, aionrsModelJson, explicitAssistantId } of targets) {
        const cid = member.conversation_id;
        const slot = slots.find((s) => s.slot_id === member.slot_id && s.conversation_id === cid);
        const slotBackend = (slot?.backend ?? '').trim().toLowerCase();
        const memberBackend = (member.assistant_backend ?? '').trim().toLowerCase();
        const convRow = db.get<{ extra: string | null }>(
          `SELECT c.extra FROM conversations c
           WHERE c.id = ? AND c.user_id = ? AND c.status != 'running'
             AND COALESCE(NULLIF(json_extract(c.extra, '$.team_id'), ''), NULLIF(json_extract(c.extra, '$.teamId'), '')) = ?
             AND json_extract(c.extra, '$.slot_id') = ?`,
          cid,
          row.user_id,
          id,
          member.slot_id
        );
        if (
          !slot ||
          (slotBackend && memberBackend && slotBackend !== memberBackend) ||
          slot.assistant_id !== member.assistant_id ||
          normalizeModelForCompare(slot.model) !== normalizeModelForCompare(member.model) ||
          !convRow
        ) {
          throw new Error('stale');
        }

        let existingSessionMode: string | undefined;
        try {
          const parsedExtra = JSON.parse(convRow.extra || '{}') as { session_mode?: unknown };
          if (typeof parsedExtra.session_mode === 'string') {
            existingSessionMode = parsedExtra.session_mode;
          }
        } catch {
          // ignore malformed extra
        }
        const normalizedSessionMode = normalizeSessionModeForTargetCli(existingSessionMode, cli);
        const previousBackend = memberBackend || slotBackend;
        const backendChanged = Boolean(previousBackend && previousBackend !== cli.trim().toLowerCase());
        const hasPriorMessages = Boolean(db.get('SELECT 1 FROM messages WHERE conversation_id = ? LIMIT 1', cid));

        const pickedExplicitNonBare = Boolean(
          explicitAssistantId &&
          (!isBareAssistant({ id: explicitAssistantId }) || isRuntimeVariantAssistant({ id: explicitAssistantId })) &&
          agent.assistant_id === explicitAssistantId
        );
        const keepExistingSpecialistPersona = Boolean(
          !pickedExplicitNonBare &&
          member.assistant_id &&
          (!isBareAssistant({ id: member.assistant_id }) || isRuntimeVariantAssistant({ id: member.assistant_id }))
        );
        const nextAssistantId = keepExistingSpecialistPersona ? member.assistant_id : agent.assistant_id;
        Object.assign(slot, { backend: cli, assistant_id: nextAssistantId, model });

        if (agent.agent_type === 'aionrs') {
          db.run(
            `UPDATE conversations
             SET type = 'aionrs',
                 model = ?,
                 updated_at = ?,
                 extra = json_set(
                   json_remove(
                     extra,
                     '$.current_mode_id',
                     '$.thought_level',
                     '$.session_id',
                     '$.team_mcp_stdio_config',
                     '$.acp_session_id',
                     '$.acp_session_conversation_id',
                     '$.acp_session_updated_at',
                     '$.provider_id',
                     '$.cli_handoff_from',
                     '$.cli_handoff_at'
                   ),
                   '$.backend', 'aionrs',
                   '$.assistant_id', ?,
                   '$.agent_id', ?,
                   '$.agent_source', ?,
                   '$.current_model_id', ?
                 )
             WHERE id = ?`,
            aionrsModelJson,
            now,
            nextAssistantId,
            agent.agent_id,
            agent.agent_source || 'internal',
            model,
            cid
          );
          if (normalizedSessionMode) {
            db.run(
              `UPDATE conversations SET extra = json_set(extra, '$.session_mode', ?) WHERE id = ?`,
              normalizedSessionMode,
              cid
            );
          }
          db.run('DELETE FROM acp_session WHERE conversation_id = ?', cid);
        } else {
          if (model && model !== 'default') {
            db.run(
              `UPDATE conversations
               SET type = ?,
                   model = NULL,
                   updated_at = ?,
                   extra = json_set(
                     json_remove(
                       extra,
                       '$.current_mode_id',
                       '$.thought_level',
                       '$.session_id',
                       '$.team_mcp_stdio_config',
                       '$.acp_session_id',
                       '$.acp_session_conversation_id',
                       '$.acp_session_updated_at'
                     ),
                     '$.backend', ?,
                     '$.assistant_id', ?,
                     '$.agent_id', ?,
                     '$.agent_source', ?,
                     '$.provider_id', ?,
                     '$.current_model_id', ?
                   )
               WHERE id = ?`,
              agent.agent_type,
              now,
              cli,
              nextAssistantId,
              agent.agent_id,
              agent.agent_source || 'builtin',
              cli,
              model,
              cid
            );
          } else {
            db.run(
              `UPDATE conversations
               SET type = ?,
                   model = NULL,
                   updated_at = ?,
                   extra = json_set(
                     json_remove(
                       extra,
                       '$.current_mode_id',
                       '$.thought_level',
                       '$.session_id',
                       '$.team_mcp_stdio_config',
                       '$.acp_session_id',
                       '$.acp_session_conversation_id',
                       '$.acp_session_updated_at',
                       '$.current_model_id'
                     ),
                     '$.backend', ?,
                     '$.assistant_id', ?,
                     '$.agent_id', ?,
                     '$.agent_source', ?,
                     '$.provider_id', ?
                   )
               WHERE id = ?`,
              agent.agent_type,
              now,
              cli,
              nextAssistantId,
              agent.agent_id,
              agent.agent_source || 'builtin',
              cli,
              cid
            );
          }
          if (normalizedSessionMode) {
            db.run(
              `UPDATE conversations SET extra = json_set(extra, '$.session_mode', ?) WHERE id = ?`,
              normalizedSessionMode,
              cid
            );
          }
          if (backendChanged && hasPriorMessages) {
            db.run(
              `UPDATE conversations
               SET extra = json_set(extra, '$.cli_handoff_from', ?, '$.cli_handoff_at', ?)
               WHERE id = ?`,
              previousBackend,
              now,
              cid
            );
          } else {
            db.run(
              `UPDATE conversations
               SET extra = json_remove(extra, '$.cli_handoff_from', '$.cli_handoff_at')
               WHERE id = ?`,
              cid
            );
          }
          db.run(
            `INSERT INTO acp_session(conversation_id, agent_source, agent_id, session_config)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(conversation_id) DO UPDATE SET
               agent_source = excluded.agent_source,
               agent_id = excluded.agent_id,
               session_id = NULL,
               session_status = 'idle',
               session_config = excluded.session_config,
               suspended_at = NULL`,
            cid,
            agent.agent_source || 'builtin',
            agent.agent_id,
            JSON.stringify(
              model && model !== 'default' ? { runtime: { current_model_id: model, config_selections: { model } } } : {}
            )
          );
        }

        const hasSnapshot = db.get('SELECT 1 FROM conversation_assistant_snapshots WHERE conversation_id = ?', cid);
        if (hasSnapshot) {
          if (keepExistingSpecialistPersona) {
            db.run(
              `UPDATE conversation_assistant_snapshots
               SET agent_id = ?, resolved_model_id = ?, updated_at = ?
               WHERE conversation_id = ?`,
              agent.agent_id,
              model === 'default' ? null : model,
              now,
              cid
            );
          } else {
            db.run(
              `UPDATE conversation_assistant_snapshots
               SET assistant_definition_id = ?, assistant_id = ?, assistant_source = ?,
                   agent_id = ?, resolved_model_id = ?, updated_at = ?
               WHERE conversation_id = ?`,
              agent.definition,
              agent.assistant_id,
              agent.assistant_source || 'generated',
              agent.agent_id,
              model === 'default' ? null : model,
              now,
              cid
            );
          }
        }
      }
      db.run('UPDATE teams SET agents = ?, updated_at = ? WHERE id = ?', JSON.stringify(slots), now, id);
      db.run('COMMIT');
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  } finally {
    db.close();
  }
}
