/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  fromBackendAssistant,
  fromBackendTeam,
  normalizeTeamStatus,
  toBackendAssistant,
  resolveTeamProviderModel,
} from '@/common/adapter/teamMapper';
import type { IProvider } from '@/common/config/storage';

const contextResetReady = {
  context_reset: { supported: true, availability: 'ready' },
} as const;

describe('teamMapper', () => {
  describe('provisioned Aion CLI model recovery', () => {
    const providers = [
      { id: 'disabled', enabled: false, models: ['preferred'] },
      { id: 'first', models: ['fallback'] },
      { id: 'second', models: ['preferred'] },
    ] as IProvider[];

    it('keeps the requested model and finds its enabled provider', () => {
      expect(resolveTeamProviderModel({ provider_id: 'aionrs', model: 'preferred' }, providers)).toEqual({
        provider_id: 'second',
        model: 'preferred',
        use_model: 'preferred',
      });
    });

    it('leaves an unavailable explicit model for the user to resolve', () => {
      expect(resolveTeamProviderModel({ provider_id: 'aionrs', model: 'unavailable' }, providers)).toBeUndefined();
    });

    it('does not invent a provider when none are configured', () => {
      expect(resolveTeamProviderModel({ provider_id: 'aionrs', model: 'default' }, [])).toBeUndefined();
    });

    it('preserves a real provider whose id happens to be aionrs', () => {
      expect(
        resolveTeamProviderModel({ provider_id: 'aionrs', model: 'default' }, [
          ...providers,
          { id: 'aionrs', models: ['actual'] } as IProvider,
        ])
      ).toBeUndefined();
    });
  });
  describe('normalizeTeamStatus', () => {
    it.each([
      ['pending', 'pending'],
      ['idle', 'idle'],
      ['working', 'active'],
      ['thinking', 'active'],
      ['tool_use', 'active'],
      ['completed', 'completed'],
      ['error', 'failed'],
      ['dormant', 'dormant'],
      ['unknown', 'idle'],
      [undefined, 'idle'],
    ] as const)('maps backend status %s to UI status %s', (raw, expected) => {
      expect(normalizeTeamStatus(raw)).toBe(expected);
    });

    it('passes dormant through without collapsing to idle', () => {
      expect(normalizeTeamStatus('dormant')).toBe('dormant');
      expect(normalizeTeamStatus('idle')).toBe('idle');
    });
  });

  it('uses normalized status when mapping backend agents', () => {
    const assistant = fromBackendAssistant({
      ...contextResetReady,
      slot_id: 'slot-1',
      conversation_id: 'conversation-1',
      role: 'teammate',
      backend: 'claude',
      name: 'Worker',
      status: 'thinking',
    });

    expect(assistant.status).toBe('active');
  });

  it('maps backend agent fields into assistant-first frontend runtime fields', () => {
    const assistant = fromBackendAssistant({
      ...contextResetReady,
      slot_id: 'slot-1',
      conversation_id: 'conversation-1',
      role: 'teammate',
      assistant_backend: 'codex',
      backend: 'claude',
      assistant_name: 'Writer',
      agent_type: 'claude',
      agent_name: 'Worker',
      status: 'idle',
    });

    expect(assistant.assistant_backend).toBe('codex');
    expect(assistant.assistant_name).toBe('Writer');
    expect(assistant).not.toHaveProperty('agent_type');
    expect(assistant).not.toHaveProperty('agent_name');
  });

  it('prefers assistant-first team response fields while keeping legacy aliases hydrated', () => {
    const team = fromBackendTeam({
      id: 'team-1',
      name: 'Alpha',
      workspace: '/tmp/ws',
      workspace_mode: 'shared',
      leader_assistant_id: 'slot-lead',
      assistants: [
        {
          ...contextResetReady,
          slot_id: 'slot-lead',
          conversation_id: 'conv-1',
          role: 'leader',
          assistant_backend: 'codex',
          assistant_name: 'Lead',
          status: 'idle',
        },
      ],
      created_at: 1,
      updated_at: 2,
    });

    expect(team.leader_assistant_id).toBe('slot-lead');
    expect(team.leader_agent_id).toBe('slot-lead');
    expect(team.assistants).toHaveLength(1);
    expect(team.agents).toHaveLength(1);
  });

  it('prefers the concrete backend over generic agent_type when hydrating assistant runtime fields', () => {
    const assistant = fromBackendAssistant({
      ...contextResetReady,
      slot_id: 'slot-1',
      conversation_id: 'conversation-1',
      role: 'teammate',
      backend: 'claude',
      agent_type: 'acp',
      agent_name: 'Worker',
      status: 'idle',
    });

    expect(assistant.assistant_backend).toBe('claude');
    expect(assistant).not.toHaveProperty('conversation_type');
  });

  it('hydrates assistant identity from assistant_id', () => {
    expect(
      fromBackendAssistant({
        ...contextResetReady,
        slot_id: 'slot-1',
        conversation_id: 'conversation-1',
        role: 'teammate',
        backend: 'aionrs',
        name: 'Worker',
        assistant_id: 'assistant-1',
      }).assistant_id
    ).toBe('assistant-1');
  });

  it('ignores legacy custom_agent_id when assistant_id is absent from the backend payload', () => {
    expect(
      fromBackendAssistant({
        ...contextResetReady,
        slot_id: 'slot-2',
        conversation_id: 'conversation-2',
        role: 'teammate',
        backend: 'aionrs',
        name: 'Worker',
        custom_agent_id: 'assistant-legacy',
      }).assistant_id
    ).toBeUndefined();
  });

  it('preserves assistant identity when serializing agents back to the backend payload', () => {
    expect(
      toBackendAssistant({
        role: 'leader',
        assistant_backend: 'aionrs',
        assistant_name: 'Aion CLI',
        status: 'pending',
        assistant_id: 'assistant-1',
      })
    ).toMatchObject({
      name: 'Aion CLI',
      role: 'lead',
      assistant_id: 'assistant-1',
    });
  });

  it('rejects a backend payload that omits the required context-reset capability', () => {
    expect(() =>
      fromBackendAssistant({
        slot_id: 'slot-1',
        conversation_id: 'conversation-1',
        role: 'teammate',
        backend: 'claude',
        name: 'Worker',
      })
    ).toThrow('Invalid team context-reset capability');
  });

  it('omits backend for new assistant-led payloads so the backend can derive it from assistant identity', () => {
    expect(
      toBackendAssistant({
        role: 'teammate',
        assistant_backend: 'codex',
        assistant_name: 'Writer',
        status: 'pending',
        assistant_id: 'assistant-writer',
        model: 'gpt-5',
      })
    ).not.toHaveProperty('backend');
  });

  it('rejects new team payloads without assistant identity', () => {
    expect(() =>
      toBackendAssistant({
        role: 'teammate',
        assistant_backend: 'acp',
        assistant_name: 'Legacy Worker',
        status: 'pending',
        model: 'claude',
      } as unknown as Parameters<typeof toBackendAssistant>[0])
    ).toThrow('assistant_id is required');
  });

  it('reads knowledgeRepoIds and whenToUseHint from backend while omitting unknown fields on write', () => {
    const raw = {
      ...contextResetReady,
      slot_id: 'slot-k',
      conversation_id: 'conv-k',
      role: 'teammate',
      backend: 'claude',
      name: 'KnowledgeWorker',
      status: 'idle',
      knowledgeRepoIds: ['repo-1', 'repo-2'],
      whenToUseHint: 'video editing',
    };
    const mapped = fromBackendAssistant(raw);
    expect(mapped.knowledgeRepoIds).toEqual(['repo-1', 'repo-2']);
    expect(mapped.whenToUseHint).toBe('video editing');

    const back = toBackendAssistant({
      assistant_id: 'ast-1',
      assistant_name: 'KnowledgeWorker',
      role: 'teammate',
      model: 'gpt-4',
      knowledgeRepoIds: mapped.knowledgeRepoIds,
      whenToUseHint: mapped.whenToUseHint,
    });
    expect(back).toEqual({
      assistant_id: 'ast-1',
      name: 'KnowledgeWorker',
      role: 'teammate',
      model: 'gpt-4',
    });
  });
});
