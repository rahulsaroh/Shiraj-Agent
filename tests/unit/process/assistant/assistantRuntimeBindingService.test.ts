/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import type { Assistant, AssistantDetail } from '@/common/types/agent/assistantTypes';
import {
  applyDefaultCliToBuiltins,
  resolveAssistantForRuntime,
  type AssistantBackendDeps,
} from '@process/services/assistant/assistantRuntimeBindingService';

function makeDetail(overrides: Partial<AssistantDetail> & { id: string; agent_id: string }): AssistantDetail {
  return {
    id: overrides.id,
    source: overrides.source ?? 'builtin',
    agent_status: 'online',
    team_selectable: true,
    deletable: false,
    profile: {
      name: overrides.profile?.name ?? 'PPT Creator',
      name_i18n: overrides.profile?.name_i18n ?? {},
      description: overrides.profile?.description ?? 'Build decks',
      description_i18n: overrides.profile?.description_i18n ?? {},
      avatar: overrides.profile?.avatar,
    },
    state: { enabled: true, sort_order: 0 },
    engine: { agent_id: overrides.agent_id },
    rules: overrides.rules ?? { content: 'Always create clean slides.', storage_mode: 'file' },
    prompts: overrides.prompts ?? { recommended: ['Create a deck'], recommended_i18n: {} },
    defaults: {
      model: { mode: 'auto' },
      permission: { mode: 'auto' },
      thought_level: { mode: 'auto' },
      skills: { mode: 'auto', value: [] },
      mcps: { mode: 'auto', value: [] },
    },
    capabilities: overrides.capabilities ?? {
      default_skill_ids: ['pptx', 'design'],
      custom_skill_names: ['brand'],
      default_disabled_builtin_skill_ids: [],
    },
    preferences: {
      last_skill_ids: [],
      last_disabled_builtin_skill_ids: [],
      last_mcp_ids: [],
    },
  };
}

function makeDeps(details: Map<string, AssistantDetail>, list: Assistant[] = []): AssistantBackendDeps {
  return {
    listAssistants: vi.fn(async () => list),
    getAssistantDetail: vi.fn(async (id: string) => details.get(id) ?? null),
    createAssistant: vi.fn(async (req) => {
      const created = makeDetail({
        id: req.id ?? 'created-id',
        source: 'user',
        agent_id: req.agent_id ?? 'aionrs',
        profile: {
          name: req.name,
          name_i18n: req.name_i18n ?? {},
          description: req.description,
          description_i18n: req.description_i18n ?? {},
          avatar: req.avatar,
        },
        rules: { content: '', storage_mode: 'file' },
        prompts: { recommended: req.prompts ?? [], recommended_i18n: req.prompts_i18n ?? {} },
        capabilities: {
          default_skill_ids: req.enabled_skills ?? [],
          custom_skill_names: req.custom_skill_names ?? [],
          default_disabled_builtin_skill_ids: req.disabled_builtin_skills ?? [],
        },
      });
      details.set(created.id, created);
      return {
        id: created.id,
        source: 'user',
        name: created.profile.name,
        name_i18n: {},
        description_i18n: {},
        enabled: true,
        sort_order: 0,
        agent_id: created.engine.agent_id,
        enabled_skills: req.enabled_skills ?? [],
        custom_skill_names: req.custom_skill_names ?? [],
        disabled_builtin_skills: req.disabled_builtin_skills ?? [],
        context_i18n: {},
        prompts: req.prompts ?? [],
        prompts_i18n: {},
        models: [],
        agent_status: 'online',
        team_selectable: true,
        deletable: true,
      };
    }),
    updateAssistant: vi.fn(async (req) => {
      const existing = details.get(req.id);
      if (existing) {
        if (req.agent_id) existing.engine.agent_id = req.agent_id;
        if (req.enabled_skills) existing.capabilities.default_skill_ids = req.enabled_skills;
        if (req.prompts) existing.prompts.recommended = req.prompts;
      }
      return {
        id: req.id,
        source: existing?.source ?? 'builtin',
        name: existing?.profile.name ?? req.id,
        name_i18n: {},
        description_i18n: {},
        enabled: true,
        sort_order: 0,
        agent_id: req.agent_id ?? existing?.engine.agent_id ?? 'aionrs',
        enabled_skills: req.enabled_skills ?? [],
        custom_skill_names: [],
        disabled_builtin_skills: [],
        context_i18n: {},
        prompts: req.prompts ?? [],
        prompts_i18n: {},
        models: [],
        agent_status: 'online',
        team_selectable: true,
        deletable: false,
      };
    }),
    updateAssistantRules: vi.fn(async (id: string, content: string) => {
      const existing = details.get(id);
      if (existing) existing.rules.content = content;
    }),
  };
}

describe('assistantRuntimeBindingService', () => {
  it('reuses source assistant when targetAgentId is omitted or already matches', async () => {
    const details = new Map([['ppt-creator', makeDetail({ id: 'ppt-creator', agent_id: 'aionrs' })]]);
    const deps = makeDeps(details);

    const same = await resolveAssistantForRuntime({ assistantId: 'ppt-creator', targetAgentId: 'aionrs' }, deps);
    expect(same).toEqual({
      assistantId: 'ppt-creator',
      agentId: 'aionrs',
      sourceAssistantId: 'ppt-creator',
      reused: true,
    });
    expect(deps.createAssistant).not.toHaveBeenCalled();
  });

  it('creates a runtime-bound variant copying full rules, skills, and prompts for another CLI', async () => {
    const details = new Map([['ppt-creator', makeDetail({ id: 'ppt-creator', agent_id: 'aionrs' })]]);
    const deps = makeDeps(details);

    const res = await resolveAssistantForRuntime({ assistantId: 'ppt-creator', targetAgentId: 'claude' }, deps);
    expect(res).toEqual({
      assistantId: 'rtv--ppt-creator--claude',
      agentId: 'claude',
      sourceAssistantId: 'ppt-creator',
      reused: false,
    });
    expect(deps.createAssistant).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'rtv--ppt-creator--claude',
        agent_id: 'claude',
        enabled_skills: ['pptx', 'design'],
        custom_skill_names: ['brand'],
      })
    );
    expect(deps.updateAssistantRules).toHaveBeenCalledWith('rtv--ppt-creator--claude', 'Always create clean slides.');
  });

  it('reuses and syncs an existing runtime-bound variant when source rules or skills change', async () => {
    const details = new Map([
      ['ppt-creator', makeDetail({ id: 'ppt-creator', agent_id: 'aionrs' })],
      [
        'rtv--ppt-creator--codex',
        makeDetail({
          id: 'rtv--ppt-creator--codex',
          source: 'user',
          agent_id: 'codex',
          rules: { content: 'Old rules', storage_mode: 'file' },
          capabilities: {
            default_skill_ids: ['pptx'],
            custom_skill_names: [],
            default_disabled_builtin_skill_ids: [],
          },
        }),
      ],
    ]);
    const deps = makeDeps(details);

    const res = await resolveAssistantForRuntime({ assistantId: 'ppt-creator', targetAgentId: 'codex' }, deps);
    expect(res.reused).toBe(true);
    expect(deps.createAssistant).not.toHaveBeenCalled();
    expect(deps.updateAssistant).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'rtv--ppt-creator--codex', enabled_skills: ['pptx', 'design'] })
    );
    expect(deps.updateAssistantRules).toHaveBeenCalledWith('rtv--ppt-creator--codex', 'Always create clean slides.');
  });

  it('rejects empty assistantId and invalid targetAgentId cleanly', async () => {
    const deps = makeDeps(new Map());
    await expect(resolveAssistantForRuntime({ assistantId: '', targetAgentId: 'claude' }, deps)).rejects.toThrow();
    await expect(
      resolveAssistantForRuntime({ assistantId: 'ppt-creator', targetAgentId: 'bad agent!' }, deps)
    ).rejects.toThrow();
  });

  it('updates default CLI for enabled builtin assistants via applyDefaultCliToBuiltins', async () => {
    const list: Assistant[] = [
      {
        id: 'ppt-creator',
        source: 'builtin',
        name: 'PPT',
        name_i18n: {},
        description_i18n: {},
        enabled: true,
        sort_order: 0,
        agent_id: 'aionrs',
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
        id: 'disabled-builtin',
        source: 'builtin',
        name: 'Disabled',
        name_i18n: {},
        description_i18n: {},
        enabled: false,
        sort_order: 1,
        agent_id: 'aionrs',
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
        id: 'custom-1',
        source: 'user',
        name: 'Custom',
        name_i18n: {},
        description_i18n: {},
        enabled: true,
        sort_order: 2,
        agent_id: 'aionrs',
        enabled_skills: [],
        custom_skill_names: [],
        disabled_builtin_skills: [],
        context_i18n: {},
        prompts: [],
        prompts_i18n: {},
        models: [],
        agent_status: 'online',
        team_selectable: true,
        deletable: true,
      },
    ];
    const deps = makeDeps(new Map(), list);
    const result = await applyDefaultCliToBuiltins({ targetAgentId: 'claude' }, deps);
    expect(result).toEqual({ updatedCount: 1, failedIds: [], targetAgentId: 'claude' });
    expect(deps.updateAssistant).toHaveBeenCalledTimes(1);
    expect(deps.updateAssistant).toHaveBeenCalledWith({ id: 'ppt-creator', agent_id: 'claude' });

    await expect(
      applyDefaultCliToBuiltins({ targetAgentId: 'claude', assistantIds: [123 as unknown as string] }, deps)
    ).rejects.toThrow();
  });
});
