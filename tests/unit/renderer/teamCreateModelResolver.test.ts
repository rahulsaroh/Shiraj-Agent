/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const getAssistantMock = vi.fn();
const listProvidersMock = vi.fn();
const getManagedAgentsMock = vi.fn();

vi.mock('@/common', () => ({
  ipcBridge: {
    assistants: {
      get: {
        invoke: (...args: unknown[]) => getAssistantMock(...args),
      },
    },
    mode: {
      listProviders: {
        invoke: (...args: unknown[]) => listProvidersMock(...args),
      },
    },
    acpConversation: {
      getManagedAgents: {
        invoke: (...args: unknown[]) => getManagedAgentsMock(...args),
      },
    },
  },
}));

import { resolveDefaultTeamAgentModel } from '@/renderer/pages/team/components/teamCreateModelResolver';

describe('resolveDefaultTeamAgentModel', () => {
  beforeEach(() => {
    getAssistantMock.mockReset();
    listProvidersMock.mockReset();
    getManagedAgentsMock.mockReset();
    getManagedAgentsMock.mockResolvedValue([]);
  });

  it('prefers the assistant fixed default model over agent-level fallbacks', async () => {
    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'fixed', value: 'claude-sonnet-4-5-20250514' },
      },
      preferences: {
        last_model_id: 'claude-opus-4-1-20250805',
      },
    });

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'assistant-fixed',
      })
    ).resolves.toBe('claude-sonnet-4-5-20250514');
  });

  it('uses the assistant remembered auto model before falling back to backend defaults', async () => {
    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'auto' },
      },
      preferences: {
        last_model_id: 'gemini-2.5-pro',
      },
    });

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'assistant-auto',
      })
    ).resolves.toBe('gemini-2.5-pro');
  });

  it('falls back to the assistant engine backend when no assistant-owned model is stored', async () => {
    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'auto' },
      },
      preferences: {
        last_model_id: undefined,
      },
      engine: {
        agent_id: 'cc126dd5',
        agent: {
          id: 'cc126dd5',
          type: 'acp',
          source: 'builtin',
          acp_backend: 'gemini',
        },
      },
    });

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'assistant-gemini',
      })
    ).resolves.toBe('auto');
  });

  it('uses the provided assistant backend when detail lookup fails', async () => {
    getAssistantMock.mockRejectedValue(new Error('lookup failed'));

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'assistant-gemini',
        assistant_backend: 'gemini',
      })
    ).resolves.toBe('auto');
  });

  it('returns an empty model for antigravity assistants resolved from engine details', async () => {
    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'auto' },
      },
      preferences: {
        last_model_id: undefined,
      },
      engine: {
        agent_id: 'agy-agent',
        agent: {
          id: 'agy-agent',
          type: 'acp',
          source: 'builtin',
          acp_backend: 'antigravity',
        },
      },
    });

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'assistant-antigravity',
      })
    ).resolves.toBe('');
  });

  it('returns an empty model for the antigravity backend when detail lookup fails', async () => {
    getAssistantMock.mockRejectedValue(new Error('lookup failed'));

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'assistant-antigravity',
        assistant_backend: 'antigravity',
      })
    ).resolves.toBe('');
  });

  it('resolves active provider model for aionrs assistants when available', async () => {
    listProvidersMock.mockResolvedValue([
      { id: 'p1', name: 'OpenAI', models: ['gpt-4o', 'gpt-4o-mini'], enabled: true },
    ]);

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_backend: 'aionrs',
      })
    ).resolves.toBe('gpt-4o');
  });

  it('falls back to an enabled provider model when an aionrs assistant has an incompatible fixed default model', async () => {
    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'fixed', value: 'Haiku' },
      },
      preferences: {},
      engine: {
        agent_id: '632f31d2',
        agent: {
          id: '632f31d2',
          type: 'aionrs',
          source: 'internal',
        },
      },
    });
    listProvidersMock.mockResolvedValue([{ id: 'p1', name: 'Gateway', models: ['kilo-auto/free'], enabled: true }]);

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'bare:632f31d2',
        assistant_backend: 'aionrs',
      })
    ).resolves.toBe('kilo-auto/free');
  });

  it('keeps an aionrs assistant fixed default model when it exists in an enabled provider', async () => {
    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'fixed', value: 'gpt-4o-mini' },
      },
      preferences: {},
      engine: {
        agent_id: '632f31d2',
        agent: {
          id: '632f31d2',
          type: 'aionrs',
          source: 'internal',
        },
      },
    });
    listProvidersMock.mockResolvedValue([
      { id: 'p1', name: 'OpenAI', models: ['gpt-4o', 'gpt-4o-mini'], enabled: true },
    ]);

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'bare:632f31d2',
        assistant_backend: 'aionrs',
      })
    ).resolves.toBe('gpt-4o-mini');
  });

  it('falls back to an enabled provider model when an aionrs caller passes a stale preferredModel', async () => {
    listProvidersMock.mockResolvedValue([
      { id: '23815221', name: 'Custom', models: ['Kilo'], enabled: true, model_enabled: { Kilo: false } },
      { id: 'gateway', name: 'Gateway', models: ['Free'], enabled: true, model_enabled: { Free: true } },
    ]);

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_backend: 'aionrs',
        preferredModel: 'hydrogen-low',
      })
    ).resolves.toBe('Free');
  });

  it('keeps an aionrs caller preferredModel when it exists and is enabled in a provider', async () => {
    listProvidersMock.mockResolvedValue([
      { id: 'gateway', name: 'Gateway', models: ['Free', 'custom-model'], enabled: true },
    ]);

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_backend: 'aionrs',
        preferredModel: 'custom-model',
      })
    ).resolves.toBe('custom-model');
  });

  it('falls back to an enabled provider model when an aionrs assistant has stale last_model_id Haiku', async () => {
    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'auto' },
      },
      preferences: {
        last_model_id: 'Haiku',
      },
      engine: {
        agent_id: '632f31d2',
        agent: {
          id: '632f31d2',
          type: 'aionrs',
          source: 'internal',
        },
      },
    });
    listProvidersMock.mockResolvedValue([
      { id: '23815221', name: 'Custom', models: ['Kilo'], enabled: true, model_enabled: { Kilo: false } },
      { id: 'gateway', name: 'Gateway', models: ['Free'], enabled: true, model_enabled: { Free: true } },
    ]);

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'bare:632f31d2',
        assistant_backend: 'aionrs',
      })
    ).resolves.toBe('Free');
  });

  it('drops unavailable Haiku on antigravity even when fixed or passed as preferredModel', async () => {
    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'fixed', value: 'Haiku' },
      },
      preferences: {},
      engine: {
        agent_id: 'a9f3c21e',
        agent: {
          id: 'a9f3c21e',
          type: 'acp',
          source: 'builtin',
          acp_backend: 'antigravity',
        },
      },
    });
    getManagedAgentsMock.mockResolvedValue([
      {
        id: 'a9f3c21e',
        backend: 'antigravity',
        available_models: {
          current_model_id: 'gemini-helium-medium',
          available_models: [{ id: 'gemini-helium-medium' }],
        },
      },
    ]);

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'bare:a9f3c21e',
        assistant_backend: 'antigravity',
      })
    ).resolves.toBe('');

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'bare:a9f3c21e',
        assistant_backend: 'antigravity',
        preferredModel: 'Haiku',
      })
    ).resolves.toBe('');
  });

  it('keeps an antigravity preferredModel when it exists in cached available_models', async () => {
    getManagedAgentsMock.mockResolvedValue([
      {
        id: 'a9f3c21e',
        backend: 'antigravity',
        available_models: {
          current_model_id: 'gemini-helium-medium',
          available_models: [{ id: 'gemini-helium-medium' }, { id: 'gemini-helium-low' }],
        },
      },
    ]);

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_backend: 'antigravity',
        preferredModel: 'gemini-helium-low',
      })
    ).resolves.toBe('gemini-helium-low');
  });

  it('falls back when an ACP assistant passes unavailable Haiku against an authoritative catalog', async () => {
    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'auto' },
      },
      preferences: {
        last_model_id: 'Haiku',
      },
      engine: {
        agent_id: 'opencode-id',
        agent: {
          id: 'opencode-id',
          type: 'acp',
          source: 'builtin',
          acp_backend: 'opencode',
        },
      },
    });
    getManagedAgentsMock.mockResolvedValue([
      {
        id: 'opencode-id',
        backend: 'opencode',
        available_models: {
          current_model_id: 'minimax-m2.5',
          available_models: [{ id: 'minimax-m2.5' }],
        },
      },
    ]);

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'bare:opencode-id',
        assistant_backend: 'opencode',
      })
    ).resolves.toBe('minimax-m2.5');
  });

  it('keeps the default placeholder for aionrs assistants when no providers configured', async () => {
    listProvidersMock.mockResolvedValue([]);

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_backend: 'aionrs',
      })
    ).resolves.toBe('default');
  });

  it('keeps the default placeholder for other ACP backends such as claude when no cached models exist', async () => {
    await expect(
      resolveDefaultTeamAgentModel({
        assistant_backend: 'claude',
      })
    ).resolves.toBe('default');
  });

  it('resolves cached available_models for ACP backends such as codex', async () => {
    getManagedAgentsMock.mockResolvedValue([
      {
        id: '8e1acf31',
        backend: 'codex',
        available_models: {
          current_model_id: null,
          available_models: [{ id: 'gpt-5.6-luna', label: 'GPT-5.6-Luna' }],
        },
      },
    ]);

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_backend: 'codex',
      })
    ).resolves.toBe('gpt-5.6-luna');
  });

  it('drops an incompatible fixed model like haiku when resolved for codex', async () => {
    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'fixed', value: 'haiku' },
      },
      preferences: {},
      engine: {
        agent_id: '8e1acf31',
        agent: {
          id: '8e1acf31',
          type: 'acp',
          source: 'builtin',
          acp_backend: 'codex',
        },
      },
    });
    getManagedAgentsMock.mockResolvedValue([
      {
        id: '8e1acf31',
        backend: 'codex',
        available_models: {
          current_model_id: 'gpt-5.6-luna',
          available_models: [{ id: 'gpt-5.6-luna', label: 'GPT-5.6-Luna' }],
        },
      },
    ]);

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'bare:8e1acf31',
        assistant_backend: 'codex',
      })
    ).resolves.toBe('gpt-5.6-luna');
  });

  it('drops an incompatible model even when codex has no cached available_models yet', async () => {
    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'fixed', value: 'haiku' },
      },
      preferences: {},
      engine: {
        agent_id: '8e1acf31',
        agent: {
          id: '8e1acf31',
          type: 'acp',
          source: 'builtin',
          acp_backend: 'codex',
        },
      },
    });

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'bare:8e1acf31',
        assistant_backend: 'codex',
      })
    ).resolves.toBe('default');
  });

  it('ignores the assistant model when the caller requests a different backend than the assistant engine', async () => {
    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'fixed', value: 'claude-3-5-haiku' },
      },
      preferences: {},
      engine: {
        agent_id: 'claude-id',
        agent: {
          id: 'claude-id',
          type: 'acp',
          source: 'builtin',
          acp_backend: 'claude',
        },
      },
    });

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'assistant-claude',
        assistant_backend: 'codex',
      })
    ).resolves.toBe('default');
  });

  it('drops stale auto last_model_id on antigravity and gemini', async () => {
    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'auto' },
      },
      preferences: {
        last_model_id: 'haiku',
      },
      engine: {
        agent_id: 'gemini-id',
        agent: {
          id: 'gemini-id',
          type: 'acp',
          source: 'builtin',
          acp_backend: 'gemini',
        },
      },
    });

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'assistant-gemini',
      })
    ).resolves.toBe('auto');

    getAssistantMock.mockResolvedValue({
      defaults: {
        model: { mode: 'auto' },
      },
      preferences: {
        last_model_id: 'default',
      },
      engine: {
        agent_id: 'agy-id',
        agent: {
          id: 'agy-id',
          type: 'acp',
          source: 'builtin',
          acp_backend: 'antigravity',
        },
      },
    });

    await expect(
      resolveDefaultTeamAgentModel({
        assistant_id: 'assistant-agy',
      })
    ).resolves.toBe('');
  });
});
