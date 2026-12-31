/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetDataPath, mockOrgBackendJson } = vi.hoisted(() => ({
  mockGetDataPath: vi.fn<() => string>(),
  mockOrgBackendJson: vi.fn<(url: string, init?: RequestInit) => Promise<unknown>>(),
}));

vi.mock('@process/services/database/drivers/BetterSqlite3Driver', () => ({
  BetterSqlite3Driver: class {
    private inner: DatabaseSync;
    constructor(dbPath: string) {
      this.inner = new DatabaseSync(dbPath);
    }
    prepare(sql: string) {
      const stmt = this.inner.prepare(sql);
      return {
        run: (...params: unknown[]) => stmt.run(...(params as [])),
        get: (...params: unknown[]) => stmt.get(...(params as [])),
        all: (...params: unknown[]) => stmt.all(...(params as [])),
      };
    }
    exec(sql: string) {
      return this.inner.exec(sql);
    }
    close() {
      return this.inner.close();
    }
  },
}));

vi.mock('@process/utils', () => ({
  getDataPath: () => mockGetDataPath(),
}));

vi.mock('@process/services/org/orgBackendClient', () => ({
  orgBackendJson: (url: string, init?: RequestInit) => mockOrgBackendJson(url, init),
}));

import { changeMemberClis } from '@/process/services/org/confined/teamMetadata';

function seedBackendDb(dbPath: string) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE teams (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      workspace TEXT NOT NULL DEFAULT '',
      workspace_mode TEXT NOT NULL DEFAULT 'shared',
      agents TEXT NOT NULL DEFAULT '[]',
      lead_agent_id TEXT,
      session_mode TEXT,
      agents_version TEXT NOT NULL DEFAULT '1.0.0',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      archived_at INTEGER
    );
    CREATE TABLE conversations (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      extra TEXT NOT NULL DEFAULT '{}',
      model TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE messages (
      id TEXT PRIMARY KEY NOT NULL,
      conversation_id TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE conversation_assistant_snapshots (
      conversation_id TEXT PRIMARY KEY,
      assistant_definition_id TEXT NOT NULL,
      assistant_id TEXT NOT NULL,
      assistant_source TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      resolved_model_id TEXT,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE acp_session (
      conversation_id TEXT PRIMARY KEY,
      agent_source TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      session_id TEXT,
      session_status TEXT NOT NULL DEFAULT 'idle',
      session_config TEXT NOT NULL DEFAULT '{}',
      suspended_at INTEGER
    );
    CREATE TABLE agent_metadata (
      id TEXT PRIMARY KEY NOT NULL,
      agent_id TEXT NOT NULL,
      backend TEXT,
      agent_type TEXT NOT NULL,
      agent_source TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_check_status TEXT,
      available_models TEXT
    );
    CREATE TABLE assistant_definitions (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT,
      assistant_id TEXT NOT NULL,
      source TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      deleted_at INTEGER
    );
    CREATE TABLE providers (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL DEFAULT 'system_default_user',
      platform TEXT NOT NULL,
      name TEXT NOT NULL,
      models TEXT NOT NULL DEFAULT '[]',
      model_enabled TEXT,
      enabled INTEGER NOT NULL DEFAULT 1
    );
  `);

  db.prepare(
    `INSERT INTO agent_metadata (id, agent_id, backend, agent_type, agent_source, enabled, last_check_status, available_models)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    'am-claude',
    'claude-agent',
    'claude',
    'acp',
    'builtin',
    'online',
    JSON.stringify({
      current_model_id: 'claude-sonnet-4-5',
      available_models: [{ id: 'claude-sonnet-4-5' }, { id: 'claude-opus-4-5' }],
    })
  );
  db.prepare(
    `INSERT INTO agent_metadata (id, agent_id, backend, agent_type, agent_source, enabled, last_check_status, available_models)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    'am-codex',
    'codex-agent',
    'codex',
    'acp',
    'builtin',
    'online',
    JSON.stringify({
      current_model_id: 'gpt-5-codex',
      available_models: [{ id: 'gpt-5-codex' }],
    })
  );
  db.prepare(
    `INSERT INTO agent_metadata (id, agent_id, backend, agent_type, agent_source, enabled, last_check_status, available_models)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    'am-antigravity',
    'antigravity-agent',
    'antigravity',
    'antigravity',
    'builtin',
    'online',
    JSON.stringify({
      current_model_id: 'gemini-neon-high',
      available_models: [{ id: 'gemini-neon-high' }],
    })
  );
  db.prepare(
    `INSERT INTO agent_metadata (id, agent_id, backend, agent_type, agent_source, enabled, last_check_status, available_models)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
  ).run('am-aionrs', 'aionrs-agent', null, 'aionrs', 'internal', null, null);

  db.prepare(
    `INSERT INTO assistant_definitions (id, user_id, assistant_id, source, agent_id, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)`
  ).run('def-claude', 'u1', 'bare:claude-agent', 'generated', 'claude-agent');
  db.prepare(
    `INSERT INTO assistant_definitions (id, user_id, assistant_id, source, agent_id, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)`
  ).run('def-codex', 'u1', 'bare:codex-agent', 'generated', 'codex-agent');
  db.prepare(
    `INSERT INTO assistant_definitions (id, user_id, assistant_id, source, agent_id, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)`
  ).run('def-antigravity', 'u1', 'bare:antigravity-agent', 'generated', 'antigravity-agent');
  db.prepare(
    `INSERT INTO assistant_definitions (id, user_id, assistant_id, source, agent_id, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)`
  ).run('def-aionrs', 'u1', 'bare:aionrs-agent', 'generated', 'aionrs-agent');
  db.prepare(
    `INSERT INTO assistant_definitions (id, user_id, assistant_id, source, agent_id, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)`
  ).run('def-specialist', 'u1', 'cowork', 'builtin', 'claude-agent');

  db.prepare(
    `INSERT INTO providers (id, user_id, platform, name, models, model_enabled, enabled) VALUES (?, ?, ?, ?, ?, ?, 1)`
  ).run('prov-openrouter', 'u1', 'custom', 'OpenRouter', JSON.stringify(['minimax/m3.1-flash', 'gpt-4o']), null);

  const slots = [
    {
      slot_id: 'slot-lead',
      name: 'Leader',
      role: 'lead',
      conversation_id: 'conv-lead',
      backend: 'claude',
      assistant_id: 'bare:claude-agent',
      model: 'claude-sonnet-4-5',
    },
    {
      slot_id: 'slot-worker',
      name: 'Frontend Engineer',
      role: 'teammate',
      conversation_id: 'conv-worker',
      backend: 'claude',
      assistant_id: 'cowork',
      model: 'claude-sonnet-4-5',
    },
  ];
  db.prepare(
    `INSERT INTO teams (id, user_id, name, workspace, agents, lead_agent_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, 1)`
  ).run('team-1', 'u1', 'Alpha Team', '/tmp/ws', JSON.stringify(slots), 'slot-lead');

  db.prepare(
    `INSERT INTO conversations (id, user_id, name, type, extra, model, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, 'finished', 1, 1)`
  ).run(
    'conv-lead',
    'u1',
    'Leader',
    'acp',
    JSON.stringify({
      teamId: 'team-1',
      slot_id: 'slot-lead',
      role: 'lead',
      backend: 'claude',
      assistant_id: 'bare:claude-agent',
      agent_id: 'claude-agent',
      session_id: 'old-claude-session',
    })
  );
  db.prepare(
    `INSERT INTO conversations (id, user_id, name, type, extra, model, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, 'finished', 1, 1)`
  ).run(
    'conv-worker',
    'u1',
    'Frontend Engineer',
    'acp',
    JSON.stringify({
      teamId: 'team-1',
      slot_id: 'slot-worker',
      role: 'teammate',
      backend: 'claude',
      assistant_id: 'cowork',
      agent_id: 'claude-agent',
      session_id: 'old-worker-session',
    })
  );

  db.prepare(`INSERT INTO messages (id, conversation_id, content, created_at) VALUES (?, ?, ?, 1)`).run(
    'msg-lead-1',
    'conv-lead',
    'Existing leader chat history'
  );
  db.prepare(`INSERT INTO messages (id, conversation_id, content, created_at) VALUES (?, ?, ?, 1)`).run(
    'msg-worker-1',
    'conv-worker',
    'Existing teammate chat history'
  );

  db.prepare(
    `INSERT INTO conversation_assistant_snapshots (conversation_id, assistant_definition_id, assistant_id, assistant_source, agent_id, resolved_model_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1)`
  ).run('conv-lead', 'def-claude', 'bare:claude-agent', 'generated', 'claude-agent', 'claude-sonnet-4-5');
  db.prepare(
    `INSERT INTO conversation_assistant_snapshots (conversation_id, assistant_definition_id, assistant_id, assistant_source, agent_id, resolved_model_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1)`
  ).run('conv-worker', 'def-specialist', 'cowork', 'builtin', 'claude-agent', 'claude-sonnet-4-5');

  db.prepare(
    `INSERT INTO acp_session (conversation_id, agent_source, agent_id, session_id, session_status) VALUES (?, 'builtin', ?, ?, 'idle')`
  ).run('conv-lead', 'claude-agent', 'old-claude-session');
  db.prepare(
    `INSERT INTO acp_session (conversation_id, agent_source, agent_id, session_id, session_status) VALUES (?, 'builtin', ?, ?, 'idle')`
  ).run('conv-worker', 'claude-agent', 'old-worker-session');

  db.close();
}

function makeBackendTeamResponse(dbPath: string, overrides?: { leadStatus?: string }) {
  const db = new DatabaseSync(dbPath);
  const row = db
    .prepare('SELECT id, user_id, name, workspace, agents, lead_agent_id FROM teams WHERE id = ?')
    .get('team-1') as {
    id: string;
    user_id: string;
    name: string;
    workspace: string;
    agents: string;
    lead_agent_id: string;
  };
  db.close();
  const slots = JSON.parse(row.agents) as Array<{
    slot_id: string;
    name: string;
    role: string;
    conversation_id: string;
    backend: string;
    assistant_id: string;
    model: string;
  }>;
  return {
    id: row.id,
    user_id: row.user_id,
    name: row.name,
    workspace: row.workspace,
    workspace_mode: 'shared',
    lead_agent_id: row.lead_agent_id,
    created_at: 1,
    updated_at: 1,
    agents: slots.map((s) => ({
      slot_id: s.slot_id,
      conversation_id: s.conversation_id,
      role: s.role === 'lead' ? 'lead' : 'teammate',
      assistant_id: s.assistant_id,
      name: s.name,
      backend: s.backend,
      model: s.model,
      status: s.role === 'lead' && overrides?.leadStatus ? overrides.leadStatus : 'idle',
      context_reset: { supported: true, availability: 'ready' },
    })),
  };
}

describe('changeMemberClis (in-place CLI switching)', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-team-cli-switch-'));
    dbPath = path.join(tmpDir, 'aionui-backend.db');
    seedBackendDb(dbPath);
    mockGetDataPath.mockReturnValue(tmpDir);
    mockOrgBackendJson.mockReset();
    mockOrgBackendJson.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE' && url.endsWith('/session')) {
        return {};
      }
      if (url === '/api/teams/team-1') {
        return makeBackendTeamResponse(dbPath);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('switches the team leader CLI in place (ACP -> Antigravity -> AionRS -> Codex) without losing chat history or creating a new chat', async () => {
    // 1. Switch leader from Claude (ACP) -> Antigravity
    await changeMemberClis('team-1', [
      {
        slotId: 'slot-lead',
        from: 'claude',
        cli: 'antigravity',
        model: 'gemini-neon-high',
        assistantId: 'bare:antigravity-agent',
      },
    ]);

    expect(mockOrgBackendJson).toHaveBeenCalledWith('/api/teams/team-1/session', { method: 'DELETE' });

    const db1 = new DatabaseSync(dbPath);
    const conv1 = db1.prepare('SELECT id, type, model, extra FROM conversations WHERE id = ?').get('conv-lead') as {
      id: string;
      type: string;
      model: string | null;
      extra: string;
    };
    const acp1 = db1
      .prepare('SELECT agent_id, session_id FROM acp_session WHERE conversation_id = ?')
      .get('conv-lead') as { agent_id: string; session_id: string | null };
    const msgs1 = db1.prepare('SELECT id, content FROM messages WHERE conversation_id = ?').all('conv-lead') as Array<{
      id: string;
      content: string;
    }>;
    db1.close();

    expect(conv1.type).toBe('antigravity');
    expect(conv1.model).toBeNull();
    expect(JSON.parse(conv1.extra)).toMatchObject({
      backend: 'antigravity',
      assistant_id: 'bare:antigravity-agent',
      agent_id: 'antigravity-agent',
      current_model_id: 'gemini-neon-high',
      cli_handoff_from: 'claude',
    });
    expect(typeof JSON.parse(conv1.extra).cli_handoff_at).toBe('number');
    expect(JSON.parse(conv1.extra).session_id).toBeUndefined();
    expect(acp1).toEqual({ agent_id: 'antigravity-agent', session_id: null });
    expect(msgs1).toEqual([{ id: 'msg-lead-1', content: 'Existing leader chat history' }]);

    // 2. Switch leader from Antigravity -> AionRS (with provider model)
    await changeMemberClis('team-1', [
      {
        slotId: 'slot-lead',
        from: 'antigravity',
        cli: 'aionrs',
        model: 'minimax/m3.1-flash',
        assistantId: 'bare:aionrs-agent',
        providerId: 'prov-openrouter',
      },
    ]);

    const db2 = new DatabaseSync(dbPath);
    const conv2 = db2.prepare('SELECT id, type, model, extra FROM conversations WHERE id = ?').get('conv-lead') as {
      id: string;
      type: string;
      model: string | null;
      extra: string;
    };
    const acp2 = db2.prepare('SELECT 1 FROM acp_session WHERE conversation_id = ?').get('conv-lead');
    const msgs2 = db2.prepare('SELECT id FROM messages WHERE conversation_id = ?').all('conv-lead');
    db2.close();

    expect(conv2.type).toBe('aionrs');
    expect(JSON.parse(conv2.model!)).toEqual({
      provider_id: 'prov-openrouter',
      model: 'minimax/m3.1-flash',
      use_model: null,
    });
    expect(JSON.parse(conv2.extra)).toMatchObject({
      backend: 'aionrs',
      assistant_id: 'bare:aionrs-agent',
      agent_id: 'aionrs-agent',
      agent_source: 'internal',
      current_model_id: 'minimax/m3.1-flash',
    });
    expect(JSON.parse(conv2.extra).cli_handoff_from).toBeUndefined();
    expect(JSON.parse(conv2.extra).cli_handoff_at).toBeUndefined();
    expect(acp2).toBeUndefined();
    expect(msgs2).toHaveLength(1);

    // 3. Switch leader from AionRS -> Codex (ACP) in the same chat
    await changeMemberClis('team-1', [
      {
        slotId: 'slot-lead',
        from: 'aionrs',
        cli: 'codex',
        model: 'gpt-5-codex',
        assistantId: 'bare:codex-agent',
      },
    ]);

    const db3 = new DatabaseSync(dbPath);
    const teamRow3 = db3.prepare('SELECT lead_agent_id, agents FROM teams WHERE id = ?').get('team-1') as {
      lead_agent_id: string;
      agents: string;
    };
    const conv3 = db3.prepare('SELECT type, model, extra FROM conversations WHERE id = ?').get('conv-lead') as {
      type: string;
      model: string | null;
      extra: string;
    };
    const acp3 = db3
      .prepare('SELECT agent_id, session_id FROM acp_session WHERE conversation_id = ?')
      .get('conv-lead') as { agent_id: string; session_id: string | null };
    db3.close();

    expect(teamRow3.lead_agent_id).toBe('slot-lead');
    const leadSlot = JSON.parse(teamRow3.agents).find((s: { slot_id: string }) => s.slot_id === 'slot-lead');
    expect(leadSlot).toMatchObject({
      slot_id: 'slot-lead',
      conversation_id: 'conv-lead',
      backend: 'codex',
      assistant_id: 'bare:codex-agent',
      model: 'gpt-5-codex',
    });
    expect(conv3.type).toBe('acp');
    expect(conv3.model).toBeNull();
    expect(acp3).toEqual({ agent_id: 'codex-agent', session_id: null });
  });

  it('switches a specialist teammate CLI in place while preserving specialist persona and chat history', async () => {
    await changeMemberClis('team-1', [
      {
        slotId: 'slot-worker',
        from: 'claude',
        cli: 'codex',
        model: 'gpt-5-codex',
        assistantId: 'bare:codex-agent',
      },
    ]);

    const db = new DatabaseSync(dbPath);
    const teamRow = db.prepare('SELECT agents FROM teams WHERE id = ?').get('team-1') as { agents: string };
    const workerSlot = JSON.parse(teamRow.agents).find((s: { slot_id: string }) => s.slot_id === 'slot-worker');
    const snap = db
      .prepare(
        'SELECT assistant_id, agent_id, resolved_model_id FROM conversation_assistant_snapshots WHERE conversation_id = ?'
      )
      .get('conv-worker') as { assistant_id: string; agent_id: string; resolved_model_id: string };
    const msgs = db.prepare('SELECT id, content FROM messages WHERE conversation_id = ?').all('conv-worker');
    db.close();

    expect(workerSlot).toMatchObject({
      slot_id: 'slot-worker',
      conversation_id: 'conv-worker',
      backend: 'codex',
      assistant_id: 'cowork',
      model: 'gpt-5-codex',
    });
    expect(snap).toEqual({
      assistant_id: 'cowork',
      agent_id: 'codex-agent',
      resolved_model_id: 'gpt-5-codex',
    });
    expect(msgs).toEqual([{ id: 'msg-worker-1', content: 'Existing teammate chat history' }]);
  });

  it('normalizes backend-specific session_mode across CLIs and handles default/null model parity', async () => {
    const dbSetup = new DatabaseSync(dbPath);
    dbSetup
      .prepare(
        `UPDATE conversations
         SET extra = json_set(extra, '$.session_mode', 'bypassPermissions')
         WHERE id = 'conv-worker'`
      )
      .run();
    const row = dbSetup.prepare('SELECT agents FROM teams WHERE id = ?').get('team-1') as { agents: string };
    const updatedSlots = (JSON.parse(row.agents) as Array<Record<string, unknown>>).map((slot) =>
      slot.slot_id === 'slot-worker' ? { ...slot, model: 'default' } : slot
    );
    dbSetup.prepare('UPDATE teams SET agents = ? WHERE id = ?').run(JSON.stringify(updatedSlots), 'team-1');
    dbSetup.close();

    mockOrgBackendJson.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE' && url.endsWith('/session')) return {};
      if (url === '/api/teams/team-1') {
        const teamRes = makeBackendTeamResponse(dbPath);
        teamRes.agents = teamRes.agents.map((a) => (a.slot_id === 'slot-worker' ? { ...a, model: '' } : a));
        return teamRes;
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    await changeMemberClis('team-1', [
      {
        slotId: 'slot-worker',
        from: 'claude',
        cli: 'codex',
        model: 'gpt-5-codex',
        assistantId: 'bare:codex-agent',
      },
    ]);

    const dbCheck = new DatabaseSync(dbPath);
    const conv = dbCheck.prepare('SELECT extra FROM conversations WHERE id = ?').get('conv-worker') as {
      extra: string;
    };
    dbCheck.close();

    const parsedExtra = JSON.parse(conv.extra) as Record<string, unknown>;
    expect(parsedExtra.session_mode).toBe('full-access');
    expect(parsedExtra.cli_handoff_from).toBe('claude');
    expect(typeof parsedExtra.cli_handoff_at).toBe('number');
  });

  it('rejects switching when a team member is actively running', async () => {
    mockOrgBackendJson.mockImplementation(async (url: string) => {
      if (url === '/api/teams/team-1') {
        return makeBackendTeamResponse(dbPath, { leadStatus: 'working' });
      }
      return {};
    });

    await expect(
      changeMemberClis('team-1', [{ slotId: 'slot-lead', from: 'claude', cli: 'codex', model: 'gpt-5-codex' }])
    ).rejects.toThrow('busy');
  });
});
