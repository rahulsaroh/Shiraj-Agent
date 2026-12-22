/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Assistant } from '@/common/types/agent/assistantTypes';
import type { ManagedAgent } from '@/renderer/hooks/agent/useManagedAgents';

const mocks = vi.hoisted(() => ({
  listProviders: vi.fn(),
  createConversation: vi.fn(),
  getConversation: vi.fn(),
  getConversationMessages: vi.fn(),
  sendMessage: vi.fn(),
  responseStreamOn: vi.fn(() => vi.fn()),
  presetAssistants: [] as Assistant[],
  runtimeCatalog: [] as ManagedAgent[],
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    mode: {
      listProviders: { invoke: mocks.listProviders },
    },
    database: {
      getConversationMessages: { invoke: mocks.getConversationMessages },
    },
    conversation: {
      create: { invoke: mocks.createConversation },
      get: { invoke: mocks.getConversation },
      sendMessage: { invoke: mocks.sendMessage },
      stop: { invoke: vi.fn(async () => undefined) },
      confirmation: { confirm: { invoke: vi.fn(async () => undefined) } },
      responseStream: { on: mocks.responseStreamOn },
    },
    dialog: {
      showOpen: { invoke: vi.fn(async () => []) },
    },
  },
}));

vi.mock('@/renderer/pages/conversation/hooks/useConversationAssistants', () => ({
  useConversationAssistants: () => ({
    presetAssistants: mocks.presetAssistants,
    isLoading: false,
    refresh: vi.fn(async () => undefined),
  }),
}));

vi.mock('@/renderer/hooks/agent/useManagedAgents', () => ({
  useManagedAgentRuntimeCatalog: () => mocks.runtimeCatalog,
}));

import { useJarvisAgent } from '@/renderer/pages/jarvis/useJarvisAgent';

describe('useJarvisAgent CLI agent and model selection', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    mocks.presetAssistants = [
      {
        id: 'bare:aionrs',
        source: 'generated',
        name: 'Aion CLI',
        name_i18n: {},
        description_i18n: {},
        enabled: true,
        sort_order: 0,
        agent_id: 'aionrs-id',
        agent: { type: 'aionrs', source: 'internal' },
        enabled_skills: [],
        custom_skill_names: [],
        disabled_builtin_skills: [],
        context_i18n: {},
        prompts: [],
        prompts_i18n: {},
        models: [],
        agent_status: 'online',
        team_selectable: true,
        deletable: false,
      },
      {
        id: 'bare:antigravity',
        source: 'generated',
        name: 'Antigravity',
        name_i18n: {},
        description_i18n: {},
        enabled: true,
        sort_order: 1,
        agent_id: 'antigravity-id',
        agent: { type: 'acp', source: 'builtin', acp_backend: 'antigravity' },
        enabled_skills: [],
        custom_skill_names: [],
        disabled_builtin_skills: [],
        context_i18n: {},
        prompts: [],
        prompts_i18n: {},
        models: [],
        agent_status: 'online',
        team_selectable: true,
        deletable: false,
      },
      {
        id: 'bare:codex',
        source: 'generated',
        name: 'Codex',
        name_i18n: {},
        description_i18n: {},
        enabled: true,
        sort_order: 2,
        agent_id: 'codex-id',
        agent: { type: 'acp', source: 'builtin', acp_backend: 'codex' },
        enabled_skills: [],
        custom_skill_names: [],
        disabled_builtin_skills: [],
        context_i18n: {},
        prompts: [],
        prompts_i18n: {},
        models: [],
        agent_status: 'online',
        team_selectable: true,
        deletable: false,
      },
    ];
    mocks.runtimeCatalog = [
      {
        id: 'antigravity-id',
        backend: 'antigravity',
        available_models: {
          current_model_id: 'gemini-neon-high',
          available_models: [
            { id: 'gemini-neon-high', label: 'Gemini Neon (High)' },
            { id: 'gemini-flash', label: 'Gemini Flash' },
          ],
        },
      } as unknown as ManagedAgent,
    ];
    mocks.listProviders.mockResolvedValue([
      {
        id: 'prov-1',
        name: 'OpenAI',
        enabled: true,
        models: ['gpt-5'],
      },
    ]);
    mocks.createConversation.mockResolvedValue({ id: 'conv-jarvis-1' });
    mocks.sendMessage.mockResolvedValue({ turn_id: 'turn-1' });
  });

  it('loads Antigravity runtime models and creates an Antigravity conversation instead of hardcoded aionrs', async () => {
    const { result } = renderHook(() => useJarvisAgent());

    await waitFor(() => {
      expect(result.current.availableAssistants.map((a) => a.id)).toEqual([
        'bare:aionrs',
        'bare:antigravity',
        'bare:codex',
      ]);
      expect(result.current.selectedAssistantId).toBe('bare:aionrs');
    });

    act(() => {
      result.current.setSelectedAssistantId('bare:antigravity');
    });

    await waitFor(() => {
      expect(result.current.availableModels.map((m) => m.modelId)).toEqual(['gemini-neon-high', 'gemini-flash']);
      expect(result.current.selectedModelKey).toBe('cli::gemini-neon-high');
    });

    let promptError: unknown;
    act(() => {
      void result.current.runPrompt('hello', { route: '/jarvis' }).catch((err) => {
        promptError = err;
      });
    });

    await waitFor(() => {
      expect(mocks.createConversation).toHaveBeenCalledTimes(1);
    });

    expect(promptError).toBeUndefined();
    const createArg = mocks.createConversation.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(createArg).not.toHaveProperty('type');
    expect(createArg.assistant).toEqual({
      id: 'bare:antigravity',
      conversation_overrides: { model: 'gemini-neon-high' },
    });
  });

  it('captures Turn 1 streamed reply immediately even before a re-render commits conversationId', async () => {
    let streamHandler: ((msg: Record<string, unknown>) => void) | undefined;
    mocks.responseStreamOn.mockImplementation((cb: (msg: Record<string, unknown>) => void) => {
      streamHandler = cb;
      return vi.fn();
    });
    mocks.createConversation.mockResolvedValue({ id: 'conv-turn-1' });
    mocks.sendMessage.mockImplementation(async () => {
      streamHandler?.({
        conversation_id: 'conv-turn-1',
        type: 'content',
        position: 'left',
        data: { content: 'Yes, I am listening!' },
      });
      streamHandler?.({
        conversation_id: 'conv-turn-1',
        type: 'finish',
        position: 'left',
      });
      return { turn_id: 'turn-1' };
    });

    const { result } = renderHook(() => useJarvisAgent());
    let replyText = '';
    await act(async () => {
      replyText = await result.current.runPrompt('Hey, are you listening?', { route: '/jarvis' });
    });

    expect(replyText).toBe('Yes, I am listening!');
  });
});
