/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setOrgBackendPortProviderForTests } from '@process/services/org/orgBackendClient';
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
});
