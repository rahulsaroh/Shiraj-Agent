/**
 * @vitest-environment node
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

type HttpCall = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
};

const httpBridgeMocks = vi.hoisted(() => {
  const calls: HttpCall[] = [];
  const provider =
    (method: HttpCall['method']) =>
    <Data, Params = undefined>(path: string | ((params: Params) => string), mapBody?: (params: Params) => unknown) => ({
      provider: vi.fn(),
      invoke: vi.fn(async (params?: Params) => {
        const resolvedPath = typeof path === 'function' ? path(params as Params) : path;
        calls.push({
          method,
          path: resolvedPath,
          body: mapBody && params !== undefined ? mapBody(params as Params) : undefined,
        });
        return { active_run: null } as Data;
      }),
    });
  const emitter = () => ({ on: vi.fn(() => vi.fn()), emit: vi.fn() });

  return {
    calls,
    httpGet: provider('GET'),
    httpPost: provider('POST'),
    httpPut: provider('PUT'),
    httpPatch: provider('PATCH'),
    httpDelete: provider('DELETE'),
    httpRequest: vi.fn(),
    stubProvider: vi.fn((name: string, defaultValue: unknown) => ({
      provider: vi.fn(),
      invoke: vi.fn(async () => defaultValue),
    })),
    withResponseMap: vi.fn(
      (
        inner: { provider: unknown; invoke: (params?: unknown) => Promise<unknown> },
        map: (raw: unknown) => unknown
      ) => ({
        provider: inner.provider,
        invoke: vi.fn(async (params?: unknown) => map(await inner.invoke(params))),
      })
    ),
    wsEmitter: vi.fn(emitter),
    wsMappedEmitter: vi.fn(emitter),
    stubEmitter: vi.fn(emitter),
  };
});

vi.mock('@/common/adapter/httpBridge', () => httpBridgeMocks);

vi.mock('@/common/platform/bridge', () => ({
  bridge: {
    buildProvider: vi.fn(() => ({
      provider: vi.fn(),
      invoke: vi.fn(),
    })),
    buildEmitter: vi.fn(() => ({
      on: vi.fn(() => vi.fn()),
      emit: vi.fn(),
    })),
  },
}));

describe('ipcBridge team adapter', () => {
  beforeEach(() => {
    httpBridgeMocks.calls.length = 0;
    httpBridgeMocks.httpRequest.mockReset();
  });

  it('repairs a provisioned Aion CLI provider before starting the existing team', async () => {
    const { team } = await import('@/common/adapter/ipcBridge');
    httpBridgeMocks.httpRequest
      .mockResolvedValueOnce({ assistants: [{ assistant_backend: 'aionrs', conversation_id: 'lead' }] })
      .mockResolvedValueOnce([{ id: 'custom', models: ['hydrogen-low'], enabled: true }])
      .mockResolvedValueOnce({ model: { provider_id: 'aionrs', model: 'default', use_model: null } })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);
    await team.ensureSession.invoke({ team_id: 'team-1' });
    expect(httpBridgeMocks.httpRequest).toHaveBeenNthCalledWith(4, 'PATCH', '/api/conversations/lead', {
      model: { provider_id: 'custom', model: 'hydrogen-low', use_model: 'hydrogen-low' },
    });
    expect(httpBridgeMocks.httpRequest).toHaveBeenNthCalledWith(5, 'POST', '/api/teams/team-1/session', {
      team_id: 'team-1',
    });
  });

  it('repairs an Aion CLI default placeholder using the first enabled provider model', async () => {
    const { team } = await import('@/common/adapter/ipcBridge');
    httpBridgeMocks.httpRequest
      .mockResolvedValueOnce({ assistants: [{ assistant_backend: 'aionrs', conversation_id: 'lead' }] })
      .mockResolvedValueOnce([
        { id: '23815221', models: ['Kilo'], enabled: true, model_enabled: { Kilo: false } },
        { id: 'gateway', models: ['Free', 'backup'], enabled: true, model_enabled: { Free: true } },
      ])
      .mockResolvedValueOnce({ model: { provider_id: 'aionrs', model: 'default', use_model: null } })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);
    await team.ensureSession.invoke({ team_id: 'team-stale' });
    expect(httpBridgeMocks.httpRequest).toHaveBeenNthCalledWith(4, 'PATCH', '/api/conversations/lead', {
      model: { provider_id: 'gateway', model: 'Free', use_model: 'Free' },
    });
    expect(httpBridgeMocks.httpRequest).toHaveBeenNthCalledWith(5, 'POST', '/api/teams/team-stale/session', {
      team_id: 'team-stale',
    });
  });

  it.each(['Kilo', 'hydrogen-low'])('leaves the unavailable explicit Aion CLI model %s unchanged', async (model) => {
    const { team } = await import('@/common/adapter/ipcBridge');
    const request = httpBridgeMocks.httpRequest;
    request
      .mockResolvedValueOnce({ assistants: [{ assistant_backend: 'aionrs', conversation_id: 'lead' }] })
      .mockResolvedValueOnce([
        { id: 'custom', models: ['Kilo'], enabled: true, model_enabled: { Kilo: false } },
        { id: 'gateway', models: ['Free'], enabled: true },
      ])
      .mockResolvedValueOnce({ model: { provider_id: 'aionrs', model, use_model: null } })
      .mockResolvedValueOnce(undefined);

    await team.ensureSession.invoke({ team_id: 'team-explicit' });
    expect(request.mock.calls.some(([method]) => method === 'PATCH')).toBe(false);
    expect(request).toHaveBeenLastCalledWith('POST', '/api/teams/team-explicit/session', {
      team_id: 'team-explicit',
    });
  });

  it.each(['read', 'write'])('continues startup when a removed teammate disappears during %s', async (stage) => {
    const { team } = await import('@/common/adapter/ipcBridge');
    const request = httpBridgeMocks.httpRequest;
    request
      .mockResolvedValueOnce({ assistants: [{ assistant_backend: 'aionrs', conversation_id: 'old' }] })
      .mockResolvedValueOnce([{ id: 'custom', models: ['selected'] }]);
    if (stage === 'write') request.mockResolvedValueOnce({ model: { provider_id: 'aionrs', model: 'selected' } });
    request.mockRejectedValueOnce({ status: 404 }).mockResolvedValueOnce({ assistants: [] });
    await team.ensureSession.invoke({ team_id: 'team-1' });
    expect(request).toHaveBeenLastCalledWith('POST', '/api/teams/team-1/session', { team_id: 'team-1' });
  });

  it('preserves an explicitly selected provider even when it is missing', async () => {
    const { team } = await import('@/common/adapter/ipcBridge');
    httpBridgeMocks.httpRequest
      .mockResolvedValueOnce({ assistants: [{ assistant_backend: 'aionrs', conversation_id: 'lead' }] })
      .mockResolvedValueOnce([{ id: 'custom', models: ['hydrogen-low'] }])
      .mockResolvedValueOnce({ model: { provider_id: 'deleted-provider', model: 'hydrogen-low' } })
      .mockRejectedValueOnce(new Error('provider not found'));
    await expect(team.ensureSession.invoke({ team_id: 'team-1' })).rejects.toThrow('provider not found');
    expect(httpBridgeMocks.httpRequest.mock.calls.some(([method]) => method === 'PATCH')).toBe(false);
  });

  it('does not start a team when persisting the repaired model fails', async () => {
    const { team } = await import('@/common/adapter/ipcBridge');
    httpBridgeMocks.httpRequest
      .mockResolvedValueOnce({ assistants: [{ assistant_backend: 'aionrs', conversation_id: 'lead' }] })
      .mockResolvedValueOnce([{ id: 'custom', models: ['hydrogen-low'] }])
      .mockResolvedValueOnce({ model: { provider_id: 'aionrs', model: 'hydrogen-low' } })
      .mockRejectedValueOnce(new Error('save failed'));
    await expect(team.ensureSession.invoke({ team_id: 'team-1' })).rejects.toThrow('save failed');
    expect(httpBridgeMocks.httpRequest.mock.calls.some(([method]) => method === 'POST')).toBe(false);
  });

  it('getRunState calls GET /api/teams/{team_id}/run-state', async () => {
    const { team } = await import('@/common/adapter/ipcBridge');

    await team.getRunState.invoke({ team_id: 'team-1' });

    expect(httpBridgeMocks.calls).toContainEqual({
      method: 'GET',
      path: '/api/teams/team-1/run-state',
      body: undefined,
    });
  });

  it('updateAgentModel persists the observed model through the team agent route', async () => {
    const { team } = await import('@/common/adapter/ipcBridge');

    await team.updateAgentModel.invoke({ team_id: 'team-1', slot_id: 'worker-1', model_id: 'gpt-5.6-sol' });

    expect(httpBridgeMocks.calls).toContainEqual({
      method: 'PATCH',
      path: '/api/teams/team-1/agents/worker-1/model',
      body: { model_id: 'gpt-5.6-sol' },
    });
  });

  it('interruptAgent posts the durable replacement message to the member interrupt route', async () => {
    const { team } = await import('@/common/adapter/ipcBridge');

    await team.interruptAgent.invoke({
      team_id: 'team-1',
      slot_id: 'worker-1',
      input: 'Use the corrected requirement',
      files: [{ kind: 'local', path: '/tmp/spec.md' }],
      reason: 'leader_intervention',
    });

    expect(httpBridgeMocks.calls).toContainEqual({
      method: 'POST',
      path: '/api/teams/team-1/agents/worker-1/interrupt',
      body: {
        message: 'Use the corrected requirement',
        files: [{ kind: 'local', path: '/tmp/spec.md' }],
        reason: 'leader_intervention',
        queued_policy: 'retain',
      },
    });
  });

  it('team.create posts canonical agents payload', async () => {
    const { team } = await import('@/common/adapter/ipcBridge');

    await team.create.invoke({
      user_id: 'user-1',
      name: 'Alpha',
      workspace: '/tmp/ws',
      workspace_mode: 'shared',
      agents: [
        {
          role: 'leader',
          assistant_name: 'Lead',
          assistant_id: 'assistant-lead',
          model: 'claude-sonnet-4',
        },
      ],
    });

    expect(httpBridgeMocks.calls).toContainEqual({
      method: 'POST',
      path: '/api/teams',
      body: {
        name: 'Alpha',
        workspace: '/tmp/ws',
        agents: [
          {
            name: 'Lead',
            role: 'lead',
            model: 'claude-sonnet-4',
            assistant_id: 'assistant-lead',
          },
        ],
      },
    });
    expect(JSON.stringify(httpBridgeMocks.calls.at(-1)?.body)).not.toContain('assistants');
  });
});
