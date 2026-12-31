/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setOrgBackendPortProviderForTests } from '@process/services/org/orgBackendClient';

const { changeMemberClisMock } = vi.hoisted(() => ({
  changeMemberClisMock: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@process/services/org/confined/teamMetadata', () => ({
  changeMemberClis: (...args: unknown[]) => changeMemberClisMock(...args),
}));

import { executeGetTeamCapacity, executeUpdateTeamConfig } from '@process/services/org/teamConfigTool';

describe('executeUpdateTeamConfig', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    setOrgBackendPortProviderForTests(() => 13400);
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    setOrgBackendPortProviderForTests(null);
    vi.unstubAllGlobals();
  });

  it('rejects when neither model nor permissionMode is provided', async () => {
    const result = await executeUpdateTeamConfig({ teamId: 'team-1' });
    expect(result.success).toBe(false);
    expect(result.error).toContain('requires at least one');
  });

  it('resolves display model labels and updates all teammates models and permissions', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.endsWith('/api/teams/team-1')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              id: 'team-1',
              name: 'Gym Mentor',
              assistants: [
                {
                  slot_id: 'slot-leader',
                  role: 'leader',
                  assistant_id: 'bare:a9f3c21e',
                  assistant_name: 'Gym Mentor',
                  conversation_id: 'conv-leader',
                  model: 'gemini-4-neon-low',
                },
                {
                  slot_id: 'slot-arch',
                  role: 'teammate',
                  assistant_id: 'bare:a9f3c21e',
                  assistant_name: 'Architect (ECC)',
                  conversation_id: 'conv-arch',
                  model: 'Haiku',
                },
                {
                  slot_id: 'slot-plan',
                  role: 'teammate',
                  assistant_id: 'bare:a9f3c21e',
                  assistant_name: 'Planner (ECC)',
                  conversation_id: 'conv-plan',
                  model: 'Haiku',
                },
              ],
            },
          }),
          { status: 200 }
        );
      }

      if (method === 'GET' && url.includes('/conversations/conv-leader/config-options')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              config_options: [
                {
                  id: 'model',
                  category: 'model',
                  current_value: 'gemini-4-neon-low',
                  options: [
                    { value: 'gemini-4-neon-low', label: 'Gemini Neon (Low)' },
                    { value: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
                  ],
                },
                {
                  id: 'mode',
                  category: 'mode',
                  current_value: 'yolo',
                  options: [
                    { value: 'default', label: 'Default' },
                    { value: 'yolo', label: 'YOLO' },
                  ],
                },
              ],
            },
          }),
          { status: 200 }
        );
      }

      return new Response(JSON.stringify({ success: true }), { status: 200 });
    });

    const result = await executeUpdateTeamConfig({
      teamId: 'team-1',
      model: 'gemini neon low',
      permissionMode: 'yolo',
    });

    expect(result.success).toBe(true);
    expect(result.data?.model).toBe('gemini-4-neon-low');
    expect(result.data?.permissionMode).toBe('yolo');
    expect(result.data?.updatedCount).toBe(2);
    expect(result.data?.updatedMembers.map((m) => m.name)).toEqual(['Architect (ECC)', 'Planner (ECC)']);

    // Verified team-wide session mode POST
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:13400/api/teams/team-1/session-mode',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ mode: 'yolo' }),
      })
    );

    // Verified persisted roster model PATCH for both teammates
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:13400/api/teams/team-1/agents/slot-arch/model',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ model_id: 'gemini-4-neon-low' }),
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:13400/api/teams/team-1/agents/slot-plan/model',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ model_id: 'gemini-4-neon-low' }),
      })
    );
  });

  it('reads per-runtime choices, matches exact CLIs and reports rejected writes', async () => {
    const assistants = ['antigravity', 'antigravity-extra', 'claude'].map((assistant_backend, i) => ({
      assistant_backend,
      assistant_name: 'Monitor',
      slot_id: String(i),
      conversation_id: 'conv' + i,
      role: i ? 'teammate' : 'leader',
      assistant_id: 'bare:' + i,
    }));
    const writes: string[] = [];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        writes.push(url);
        return new Response('failed', { status: 409 });
      }
      const data = url.endsWith('/team-1')
        ? { id: 'team-1', assistants }
        : { config_options: [{ id: 'model', options: [{ value: url.includes('conv2') ? 'haiku' : 'helium-low' }] }] };
      return Response.json({ success: true, data });
    });
    const result = await executeGetTeamCapacity({ teamId: 'team-1' });
    expect(result.data?.teams[0].members[2].suggestedModels).toEqual(['haiku']);
    const update = await executeUpdateTeamConfig({
      teamId: 'team-1',
      model: 'helium-low',
      currentCli: 'antigravity',
      includeLeader: true,
    });
    expect(writes).toHaveLength(1);
    expect([update.success, update.data?.updatedCount]).toEqual([false, 0]);
  });

  it('protects the backend lead role and rejects false positive persistence acknowledgements', async () => {
    const writes: string[] = [];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') writes.push(url);
      const assistants = ['lead', 'teammate'].map((role, i) => ({
        role,
        assistant_backend: 'antigravity',
        assistant_id: 'bare:agy',
        assistant_name: 'Agent' + i,
        slot_id: String(i),
        conversation_id: 'conv' + i,
        model: 'old',
      }));
      return Response.json({ success: true, data: { id: 'team-1', assistants } });
    });
    const response = await executeUpdateTeamConfig({
      teamId: 'team-1',
      currentCli: 'antigravity',
      model: 'gemini-helium-medium',
    });
    expect(writes).toEqual(['http://127.0.0.1:13400/api/teams/team-1/agents/1/model']);
    expect(response.success).toBe(false);
    expect(response.data?.updatedCount).toBe(0);
  });

  it('switches CLI in place for teammates and leader without deleting or recreating slots', async () => {
    const deletedUrls: string[] = [];
    const addedUrls: string[] = [];

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.endsWith('/api/teams/team-1')) {
        return Response.json({
          success: true,
          data: {
            id: 'team-1',
            name: 'Shiraj Agent',
            assistants: [
              {
                slot_id: 'slot-lead',
                role: 'lead',
                assistant_id: 'bare:agy',
                assistant_name: 'Shiraj Agent',
                assistant_backend: 'antigravity',
                conversation_id: 'conv-lead',
                model: 'gemini-helium-low',
              },
              {
                slot_id: 'slot-qa',
                role: 'teammate',
                assistant_id: 'bare:agy',
                assistant_name: 'QA Engineer',
                assistant_backend: 'antigravity',
                conversation_id: 'conv-qa',
                model: 'gemini-helium-medium',
                knowledgeRepoIds: ['repo-1'],
                whenToUseHint: 'Run tests',
              },
            ],
          },
        });
      }
      if (method === 'GET' && url.endsWith('/api/assistants')) {
        return Response.json({
          success: true,
          data: [
            {
              id: 'user:claude-custom',
              name: 'Custom Claude',
              enabled: true,
              team_selectable: true,
              agent: { type: 'acp', acp_backend: 'claude', source: 'builtin' },
            },
            {
              id: 'bare:632f31d2',
              name: 'Claude',
              enabled: true,
              team_selectable: true,
              agent: { type: 'acp', acp_backend: 'claude', source: 'builtin' },
            },
          ],
        });
      }
      if (method === 'DELETE' && url.includes('/agents/')) {
        deletedUrls.push(url);
        return Response.json({ success: true });
      }
      if (method === 'POST' && url.endsWith('/api/teams/team-1/agents')) {
        addedUrls.push(url);
        return Response.json({
          success: true,
          data: { slot_id: 'slot-qa-new', conversation_id: 'conv-qa-new' },
        });
      }
      return Response.json({ success: true, data: { config_options: [] } });
    });

    const teammateResult = await executeUpdateTeamConfig({
      teamId: 'team-1',
      memberNames: ['QA Engineer'],
      cli: 'claude',
    });

    expect(teammateResult.success).toBe(true);
    expect(teammateResult.data?.updatedCount).toBe(1);
    expect(teammateResult.data?.updatedMembers[0]).toMatchObject({
      slotId: 'slot-qa',
      assistantId: 'bare:632f31d2',
      cliUpdated: true,
    });
    expect(teammateResult.data?.updatedMembers[0]?.newSlotId).toBeUndefined();
    expect(changeMemberClisMock).toHaveBeenCalledWith('team-1', [
      expect.objectContaining({
        slotId: 'slot-qa',
        from: 'antigravity',
        cli: 'claude',
        model: 'default',
        assistantId: 'bare:632f31d2',
      }),
    ]);

    changeMemberClisMock.mockClear();
    const leaderResult = await executeUpdateTeamConfig({
      teamId: 'team-1',
      slotIds: ['slot-lead'],
      includeLeader: true,
      cli: 'claude',
    });
    expect(leaderResult.success).toBe(true);
    expect(leaderResult.data?.updatedMembers[0]).toMatchObject({
      slotId: 'slot-lead',
      role: 'leader',
      cliUpdated: true,
    });
    expect(changeMemberClisMock).toHaveBeenCalledWith('team-1', [
      expect.objectContaining({
        slotId: 'slot-lead',
        from: 'antigravity',
        cli: 'claude',
        assistantId: 'bare:632f31d2',
      }),
    ]);
    expect(deletedUrls).toEqual([]);
    expect(addedUrls).toEqual([]);
  });

  it('fetches providers from /api/providers when switching provider', async () => {
    const requestedUrls: string[] = [];
    let patchedConvBody: Record<string, unknown> | undefined;

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      requestedUrls.push(url);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.endsWith('/api/teams/team-1')) {
        return Response.json({
          success: true,
          data: {
            id: 'team-1',
            name: 'Shiraj Agent',
            assistants: [
              {
                slot_id: 'slot-1',
                role: 'teammate',
                assistant_id: 'bare:aionrs',
                assistant_name: 'Builder',
                conversation_id: 'conv-1',
                model: 'old-model',
              },
            ],
          },
        });
      }
      if (method === 'GET' && url.endsWith('/api/providers')) {
        return Response.json({
          success: true,
          data: [
            {
              id: 'prov-openai',
              name: 'OpenAI',
              platform: 'openai',
              enabled: true,
              models: ['gpt-4o'],
            },
          ],
        });
      }
      if (method === 'PATCH' && url.endsWith('/api/conversations/conv-1')) {
        patchedConvBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return Response.json({ success: true });
      }
      return Response.json({ success: true, data: { config_options: [] } });
    });

    const result = await executeUpdateTeamConfig({
      teamId: 'team-1',
      memberNames: ['Builder'],
      provider: 'openai',
    });

    expect(result.success).toBe(true);
    expect(requestedUrls).toContain('http://127.0.0.1:13400/api/providers');
    expect(requestedUrls).not.toContain('http://127.0.0.1:13400/api/mode/providers');
    expect(patchedConvBody).toMatchObject({
      model: { id: 'prov-openai', name: 'OpenAI', use_model: 'gpt-4o' },
    });
  });

  it('detects and removes duplicate non-leader teammates while protecting the leader and healthiest slot', async () => {
    const deletedUrls: string[] = [];

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.endsWith('/api/teams/team-1')) {
        return Response.json({
          success: true,
          data: {
            id: 'team-1',
            name: 'Shiraj Agent',
            assistants: [
              {
                slot_id: 'slot-lead',
                role: 'lead',
                assistant_id: 'bare:agy',
                assistant_name: 'Shiraj Agent',
                conversation_id: 'conv-lead',
                status: 'idle',
              },
              {
                slot_id: 'slot-qa-err',
                role: 'teammate',
                assistant_id: 'bare:claude',
                assistant_name: 'QA Engineer',
                conversation_id: 'conv-qa-1',
                status: 'error',
              },
              {
                slot_id: 'slot-qa-ok',
                role: 'teammate',
                assistant_id: 'bare:claude',
                assistant_name: 'QA Engineer',
                conversation_id: 'conv-qa-2',
                status: 'idle',
              },
            ],
          },
        });
      }
      if (method === 'DELETE') {
        deletedUrls.push(url);
        return Response.json({ success: true });
      }
      return Response.json({ success: true, data: { config_options: [] } });
    });

    const capacity = await executeGetTeamCapacity({ teamId: 'team-1' });
    expect(capacity.data?.duplicateCount).toBe(1);
    expect(capacity.data?.teams[0].duplicateNames).toEqual(['QA Engineer']);

    const removed = await executeUpdateTeamConfig({
      teamId: 'team-1',
      removeDuplicateNames: true,
    });
    expect(removed.success).toBe(true);
    expect(removed.data?.removedCount).toBe(1);
    expect(removed.data?.removedMembers).toEqual([{ slotId: 'slot-qa-err', name: 'QA Engineer', role: 'teammate' }]);
    expect(deletedUrls).toEqual(['http://127.0.0.1:13400/api/teams/team-1/agents/slot-qa-err']);
  });

  it('refuses to attach an incompatible model like haiku when switching a teammate to codex', async () => {
    const deletedUrls: string[] = [];
    const addedBodies: unknown[] = [];

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.endsWith('/api/teams/team-1')) {
        return Response.json({
          success: true,
          data: {
            id: 'team-1',
            name: 'Shiraj Agent',
            assistants: [
              {
                slot_id: 'slot-lead',
                role: 'lead',
                assistant_id: 'bare:claude',
                assistant_name: 'Lead',
                assistant_backend: 'claude',
                conversation_id: 'conv-lead',
                model: 'haiku',
              },
              {
                slot_id: 'slot-dev',
                role: 'teammate',
                assistant_id: 'bare:claude',
                assistant_name: 'Dev',
                assistant_backend: 'claude',
                conversation_id: 'conv-dev',
                model: 'haiku',
              },
            ],
          },
        });
      }
      if (method === 'GET' && url.endsWith('/api/assistants')) {
        return Response.json({
          success: true,
          data: [
            {
              id: 'bare:codex',
              name: 'Codex',
              enabled: true,
              team_selectable: true,
              agent: { type: 'acp', acp_backend: 'codex', source: 'builtin' },
            },
          ],
        });
      }
      if (method === 'DELETE') {
        deletedUrls.push(url);
        return Response.json({ success: true });
      }
      if (method === 'POST' && url.endsWith('/api/teams/team-1/agents')) {
        addedBodies.push(JSON.parse(String(init?.body)));
        return Response.json({ success: true, data: { slot_id: 'slot-new', conversation_id: 'conv-new' } });
      }
      return Response.json({ success: true, data: { config_options: [] } });
    });

    const result = await executeUpdateTeamConfig({
      teamId: 'team-1',
      memberNames: ['Dev'],
      cli: 'codex',
      model: 'haiku',
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('incompatible');
    expect(deletedUrls).toEqual([]);
    expect(addedBodies).toEqual([]);
  });

  it('rejects an incompatible model update even when config options are temporarily empty', async () => {
    const writes: string[] = [];

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') writes.push(url);
      if (url.endsWith('/api/teams/team-1')) {
        return Response.json({
          success: true,
          data: {
            id: 'team-1',
            name: 'Shiraj Agent',
            assistants: [
              {
                slot_id: 'slot-codex',
                role: 'teammate',
                assistant_id: 'bare:codex',
                assistant_name: 'Codex Worker',
                assistant_backend: 'codex',
                conversation_id: 'conv-codex',
                model: 'gpt-5.6-luna',
              },
            ],
          },
        });
      }
      return Response.json({ success: true, data: { config_options: [] } });
    });

    const result = await executeUpdateTeamConfig({
      teamId: 'team-1',
      memberNames: ['Codex Worker'],
      model: 'haiku',
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('Unsupported model');
    expect(writes).toEqual([]);
  });
});
