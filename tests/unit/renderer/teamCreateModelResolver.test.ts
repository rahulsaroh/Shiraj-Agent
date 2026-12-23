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
});
