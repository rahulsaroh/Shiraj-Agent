import { parseAgyUsage, familyQuota } from '@/common/team/teamAdmin';
import { reconcileRuntime, reconcileTeamRuntimes } from '@renderer/pages/team/admin/runtimeHealth';
import {
  quotaFor,
  observeOutcome,
  withHealth,
  raiseForValidation,
  listenForQuality,
} from '@renderer/pages/team/admin/runtimeHealth';
/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { isTeamConfigRetry, parseTeamAdmin, recommendForTask } from '@/common/team/teamAdmin';
import { executeAdmin } from '@renderer/pages/team/admin/executeAdmin';
import { describe, expect, it, vi } from 'vitest';
import { getCapacityTierColor, recommendModelCapacity } from '../../packages/desktop/src/common/team/modelCapacity';

describe('modelCapacity', () => {
  const sampleModels = [
    { value: 'gemini-helium-low', label: 'Gemini Helium (Low)' },
    { value: 'gemini-helium-medium', label: 'Gemini Helium (Medium)' },
    { value: 'gemini-helium-high', label: 'Gemini Helium (High)' },
    { value: 'claude-3-5-haiku', label: 'Haiku' },
    { value: 'claude-sonnet-4-5', label: 'Sonnet' },
    { value: 'claude-opus-4-5', label: 'Opus' },
  ];

  it('recommends low capacity for monitor, QA, scout, and documenter roles', () => {
    const monitor = recommendModelCapacity({ name: 'Progress Monitor', availableModels: sampleModels });
    expect(monitor.tier).toBe('low');
    expect(monitor.suggestedModels).toContain('Gemini Helium (Low)');
    expect(monitor.suggestedModels).toContain('Haiku');

    const qa = recommendModelCapacity({ name: 'Cost QA Engineer', availableModels: sampleModels });
    expect(qa.tier).toBe('low');
  });

  it('recommends high capacity for architect, security, migration, and CEO roles', () => {
    const architect = recommendModelCapacity({ name: 'System Architect', availableModels: sampleModels });
    expect(architect.tier).toBe('high');
    expect(architect.suggestedModels).toContain('Gemini Helium (High)');
    expect(architect.suggestedModels).toContain('Opus');

    const ceo = recommendModelCapacity({ name: 'Root CEO', isLeader: true, availableModels: sampleModels });
    expect(ceo.tier).toBe('high');
  });

  it('recommends medium capacity for general engineers and standard team leaders', () => {
    const ui = recommendModelCapacity({ name: 'Workplace UI Engineer', availableModels: sampleModels });
    expect(ui.tier).toBe('medium');
    expect(ui.suggestedModels).toContain('Gemini Helium (Medium)');
    expect(ui.suggestedModels).toContain('Sonnet');

    const lead = recommendModelCapacity({ name: 'Antigravity', roleLabel: 'Leader', isLeader: true });
    expect(lead.tier).toBe('medium');
  });

  it('maps capacity tiers to expected semantic Arco tag colors', () => {
    expect(getCapacityTierColor('low')).toBe('green');
    expect(getCapacityTierColor('medium')).toBe('arcoblue');
    expect(getCapacityTierColor('high')).toBe('purple');
  });
});

describe('local configuration', () => {
  const prompt =
    'change model of every antigravity cli to helium medium. also check for those teammate which can work on low parameter model without compromizing quality but to save cost. lets change the cli/model of all teammates. name all teammates and tell me what model they need to run to get the best result with low cost.';
  function setup() {
    const source: string[][] = process.env.ADMIN_REPLAY
      ? JSON.parse(process.env.ADMIN_REPLAY)
      : Array.from({ length: 28 }, (_, i) =>
          i === 27 ? ['Tester', 'aionrs', 'Kilo'] : ['Member ' + i, 'antigravity', 'gemini-helium-medium']
        );
    const assistants = source.map(([assistant_name, assistant_backend, model], i) => ({
      slot_id: String(i),
      conversation_id: String(i),
      assistant_name,
      assistant_backend,
      model,
      role: i ? 'teammate' : 'leader',
      status: 'dormant',
    }));
    const send = vi.fn(() => {
      throw new Error('Unexpected provider send');
    });
    const api = {
      get: { invoke: async () => ({ assistants }) },
      getConfigOptions: { invoke: async () => ({ config_options: [] }) },
      updateAgentModel: {
        invoke: vi.fn(async ({ slot_id, model_id }: { slot_id: string; model_id: string }) => {
          assistants[Number(slot_id)].model = model_id;
        }),
      },
      sendMessage: { invoke: send },
      sendMessageToAgent: { invoke: send },
    };
    return {
      api: api as unknown as Parameters<typeof executeAdmin>[0],
      send,
      assistants,
      patch: api.updateAgentModel.invoke,
    };
  }
  it('saves the current mixed roster only for explicit leader requests and never sends a prompt', async () => {
    const { api, send, assistants, patch } = setup();
    const command = 'save current CLI and model assignments for all teammates permanently';
    const request = parseTeamAdmin(command)!;
    expect(request.persist).toBe(true);
    expect(parseTeamAdmin(command + '?')?.persist).toBeFalsy();
    const save = vi.fn(async () => new Set(assistants.map((m) => m.slot_id)));
    await expect(executeAdmin(api, 'team', request, '1', save)).rejects.toThrow('scope');
    const rows = await executeAdmin(api, 'team', request, undefined, save);
    expect(save).toHaveBeenCalledExactlyOnceWith('team', assistants);
    expect(rows.every((r) => r.status === 'applied')).toBe(true);
    expect(patch).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('handles the full cost and Helium prompt on a mixed roster without any chat sends', async () => {
    const { api, send, assistants } = setup();
    const request = parseTeamAdmin(prompt);
    if (!request) throw new Error('Fell through to provider');
    const rows = await executeAdmin(api, 'team', request);
    expect(rows).toHaveLength(28);
    expect(rows.filter((r) => r.status === 'applied')).toHaveLength(27);
    expect(send).not.toHaveBeenCalled();
    if (process.env.ADMIN_REPLAY)
      console.log(
        'Replay',
        assistants.length,
        'members',
        rows.filter((r) => r.status === 'applied').length,
        'confirmed',
        send.mock.calls.length,
        'chat sends'
      );
  });
  it('writes only changed exact matches including leader and flags missing defaults', async () => {
    const { api, assistants, patch } = setup();
    assistants[0].model = 'old';
    assistants[1].assistant_backend = 'antigravity-extra';
    const rows = await executeAdmin(api, 'team', parseTeamAdmin(prompt)!, undefined, async () => new Set());
    expect(patch).toHaveBeenCalledExactlyOnceWith({ team_id: 'team', slot_id: '0', model_id: 'gemini-helium-medium' });
    expect(rows[0].status).toBe('partial');
    expect(rows[1].status).toBe('unchanged');
  });
  it('rejects broad changes from a specialist and checks readback on a self change', async () => {
    const { api, patch, assistants } = setup();
    await expect(executeAdmin(api, 'team', parseTeamAdmin(prompt)!, '1')).rejects.toThrow('scope');
    patch.mockResolvedValueOnce(undefined);
    assistants[1].model = 'old';
    const rows = await executeAdmin(api, 'team', parseTeamAdmin('change your model to helium medium')!, '1');
    expect(rows[0].status).toBe('failed');
  });
  it('leaves development tasks and negated changes alone', () => {
    for (const s of [
      'do not change model of every antigravity cli to helium medium',
      'implement a model selector',
      'change model of every antigravity cli to helium medium except the leader',
    ])
      expect(parseTeamAdmin(s)?.model).toBeUndefined();
  });
  it('escalates risk and excludes unavailable models', () => {
    const member = setup().assistants[1];
    member.assistant_name = 'Research Lead';
    expect(recommendForTask(member, []).tier).toBe('medium');
    expect(
      recommendForTask(
        member,
        [
          { value: 'fast', tier: 'high', quotaRemaining: 0 },
          { value: 'safe', tier: 'high' },
        ],
        'production migration'
      )
    ).toMatchObject({ tier: 'high', suggestion: 'safe' });
    expect(recommendForTask(member, [], '', true).tier).toBe('high');
  });

  it('stages a supported CLI switch for the selected teammate without deleting the active slot', async () => {
    const { api, patch } = setup();
    const sync = vi.fn(async () => new Set(['1']));
    const request = parseTeamAdmin('switch your cli to claude with model sonnet')!;
    const rows = await executeAdmin(
      api,
      'team',
      request,
      '1',
      sync,
      new Map([['claude', [{ value: 'sonnet' }]]]),
      'bare:claude'
    );
    expect(rows[0].status).toBe('staged');
    expect(sync).toHaveBeenCalledWith('team', [
      expect.objectContaining({ slot_id: '1', assistant_backend: 'claude', model: 'sonnet' }),
    ]);
    expect(patch).not.toHaveBeenCalled();
  });
  it('keeps uncertain, unsupported or non-team requests out of automatic writes', () => {
    expect(parseTeamAdmin('change CLI of teammates')).toEqual({ review: true, teamEditor: 'open' });
    expect(parseTeamAdmin('update CLI documentation for teammates')).toBeUndefined();
    expect(isTeamConfigRetry('retry', 'Attach aionui-org to create a department')).toBe(false);
    expect(isTeamConfigRetry('retry', 'Model failed, please restart')).toBe(false);
    expect(parseTeamAdmin('change the background to black?')).toBeUndefined();
    expect(parseTeamAdmin('change every antigravity cli to helium medium')).toMatchObject({
      cli: 'antigravity',
      model: 'helium medium',
    });
    expect(parseTeamAdmin('enable yolo for everyone?')?.mode).toBeUndefined();
  });
});

describe('team model health', () => {
  const m = {
    slot_id: 'a',
    conversation_id: 'c',
    assistant_backend: 'testcli',
    assistant_name: 'Planner',
    role: 'teammate',
    model: 'helium-medium',
    status: 'idle',
  } as Parameters<typeof raiseForValidation>[2];
  function fixture(remainingPercent = 20) {
    const options = {
      id: 'model',
      current_value: m.model,
      options: [{ value: 'helium-medium' }, { value: 'helium-high' }],
    };
    const set = vi.fn(async () => ({ config_options: [{ ...options, current_value: 'helium-high' }] }));
    const on = vi.fn();
    const bridge = {
      conversation: {
        turnCompleted: { on },
        getProviderQuota: {
          invoke: async () => [
            { remainingPercent: 90, windowMinutes: 60 },
            { remainingPercent, windowMinutes: 120 },
          ],
        },
      },
      team: {
        get: { invoke: async () => ({ assistants: [m] }) },
        getConfigOptions: { invoke: async () => ({ config_options: [options] }) },
      },
      acpConversation: { setConfigOption: { invoke: set } },
    } as unknown as Parameters<typeof raiseForValidation>[0];
    return { bridge, set, on };
  }
  it('uses the tightest live window, skips exhausted providers and never fabricates quota', async () => {
    const { bridge, set } = fixture(0);
    expect(await quotaFor(bridge, 'c')).toBe(0);
    await raiseForValidation(bridge, 't', m);
    expect(set).not.toHaveBeenCalled();
    expect(await quotaFor({} as typeof bridge, 'c')).toBeUndefined();
  });
  it('never silently overrides the user-assigned model on validation errors, and restores drifted models on delegation/ready', async () => {
    const { bridge, set, on } = fixture();
    const taskHandlers: Array<(e: unknown) => void> = [];
    const teamSet = vi.fn(async () => ({
      config_options: [{ id: 'model', current_value: 'helium-medium', options: [{ value: 'helium-medium' }] }],
    }));
    const attach = vi.fn(async () => {});
    const fullBridge = {
      ...bridge,
      team: {
        ...bridge.team,
        getConfigOptions: {
          invoke: vi
            .fn()
            .mockRejectedValueOnce(Object.assign(new Error('not ready'), { code: 'TEAM_RUNTIME_NOT_READY' }))
            .mockResolvedValue({
              config_options: [
                {
                  id: 'model',
                  current_value: 'gemini-4-neon-high',
                  options: [{ value: 'helium-medium' }, { value: 'gemini-4-neon-high' }],
                },
              ],
            }),
        },
        attachAgent: { invoke: attach },
        setConfigOption: { invoke: teamSet },
        taskChanged: { on: vi.fn((cb: (e: unknown) => void) => (taskHandlers.push(cb), () => {})) },
      },
    } as unknown as Parameters<typeof listenForQuality>[0];
    const changed = vi.fn();
    listenForQuality(fullBridge, { id: 't', assistants: [m] } as Parameters<typeof listenForQuality>[1], changed);
    const event = {
      session_id: 'c',
      turn_id: 'v1',
      state: 'error',
      status: 'finished',
      detail: 'validation_failed',
    };
    const handler = on.mock.calls[0][0];
    handler(event);
    expect(set).not.toHaveBeenCalled();

    // Delegating a task to a dormant teammate must attach & restore the user's assigned model.
    taskHandlers[0]({ team_id: 't', task: { id: 'task-1', owner: 'a', status: 'pending' } });
    await vi.waitFor(() => expect(changed).toHaveBeenCalledWith('c'));
    expect(attach).toHaveBeenCalledWith({ team_id: 't', slot_id: 'a' });
    expect(teamSet).toHaveBeenCalledWith({
      team_id: 't',
      conversation_id: 'c',
      option_id: 'model',
      value: 'helium-medium',
    });
  });
  it('ranks observed reliability and quota before price within the requested capability tier', () => {
    const options = ['alpha-high', 'beta-high'].map((value, i) => {
      for (let n = 0; n < 5; n++) observeOutcome('rank', value, String(n), n >= i);
      return withHealth({ value, inputCost: 10 - i, outputCost: 1 }, 'rank', 60);
    });
    expect(recommendForTask(m, options).suggestion).toBe('alpha-high');
    expect(recommendForTask(m, [{ ...options[0], quotaRemaining: 1 }, options[1]]).suggestion).toBe('beta-high');
  });
});

it('uses only the matching provider family and the tighter valid window', () => {
  const windows = parseAgyUsage(
    'Gemini Models  Weekly Limit Remaining 37%\nGemini Models  Five Hour Limit Remaining 69%\nClaude and GPT models  Weekly Limit Remaining 88%'
  );
  expect(familyQuota('gemini-helium-medium', windows)).toBe(37);
  expect(familyQuota('claude-opus', windows)).toBe(88);
  expect(familyQuota('unknown', windows)).toBeUndefined();
});
it('corrects a vendor default when a dormant slot attaches', async () => {
  const model = 'gemini-helium-medium';
  const set = vi.fn(async () => ({ config_options: [{ id: 'model', current_value: model }] }));
  const api = {
    team: {
      get: {
        invoke: async () => ({
          assistants: [{ slot_id: 's', conversation_id: 'c', model, assistant_backend: 'antigravity' }],
        }),
      },
      getConfigOptions: {
        invoke: async () => ({
          config_options: [{ id: 'model', current_value: 'gemini-4-neon-high', options: [{ value: model }] }],
        }),
      },
      setConfigOption: { invoke: set },
    },
  } as unknown as Parameters<typeof reconcileRuntime>[0];
  expect(await reconcileRuntime(api, 't', 's', 'c')).toBe(true);
  vi.spyOn(api.team.getConfigOptions, 'invoke').mockResolvedValueOnce({ config_options: [] });
  await expect(reconcileRuntime(api, 't', 's', 'c', true)).rejects.toThrow('Assigned model unavailable');
  expect(set).toHaveBeenCalledExactlyOnceWith({ team_id: 't', conversation_id: 'c', option_id: 'model', value: model });
});

it('retries transient startup errors and reconciles all teammates with explicit models', async () => {
  const model = 'gemini-helium-medium';
  const set = vi
    .fn()
    .mockRejectedValueOnce(Object.assign(new Error('starting'), { code: 'TEAM_MEMBER_RUNTIME_STARTING' }))
    .mockResolvedValue({ config_options: [{ id: 'model', current_value: model }] });
  const attach = vi.fn(async () => {});
  const getConfigOptions = vi.fn(async ({ conversation_id }: { conversation_id: string }) => {
    if (conversation_id === 'c2' && attach.mock.calls.length === 0) {
      throw Object.assign(new Error('not ready'), { code: 'TEAM_RUNTIME_NOT_READY' });
    }
    return {
      config_options: [
        {
          id: 'model',
          current_value: 'gemini-4-neon-high',
          options: [{ value: model }, { value: 'gemini-4-neon-high' }],
        },
      ],
    };
  });
  const api = {
    team: {
      get: {
        invoke: async () => ({
          assistants: [
            { slot_id: 'lead', conversation_id: 'c0', model: 'gemini-4-neon-medium', assistant_backend: 'antigravity' },
            { slot_id: 's1', conversation_id: 'c1', model, assistant_backend: 'antigravity' },
            { slot_id: 's2', conversation_id: 'c2', model, assistant_backend: 'antigravity' },
            { slot_id: 's3', conversation_id: 'c3', model: 'default', assistant_backend: 'antigravity' },
            { slot_id: 's4', conversation_id: 'c4', model: 'gpt-4o', assistant_backend: 'aionrs' },
          ],
        }),
      },
      getConfigOptions: { invoke: getConfigOptions },
      attachAgent: { invoke: attach },
      setConfigOption: { invoke: set },
    },
  } as unknown as Parameters<typeof reconcileTeamRuntimes>[0];

  const onReconciled = vi.fn();
  const reconciled = await reconcileTeamRuntimes(api, 't', {
    attachDormant: true,
    excludeSlotId: 'lead',
    onReconciled,
  });
  expect(reconciled.toSorted()).toEqual(['c1', 'c2']);
  expect(attach).toHaveBeenCalledExactlyOnceWith({ team_id: 't', slot_id: 's2' });
  expect(onReconciled).toHaveBeenCalledTimes(2);
});

it('uses explicit effort and stays in family when no price advantage is known', () => {
  const member = {
    slot_id: 'p',
    assistant_name: 'Planner',
    role: 'teammate',
    conversation_id: 'x',
    assistant_backend: 'antigravity',
    model: 'gemini-helium-medium',
  };
  const options = ['claude-opus-low', 'gemini-4-neon-high', 'gemini-helium-high'].map((value) => ({
    value,
    quotaRemaining: value.includes('claude') ? 88 : 37,
  }));
  expect(recommendForTask(member, options).suggestion).toBe('gemini-helium-high');
  expect(recommendForTask(member, options.slice(0, 1)).matched).toBe(false);
});
