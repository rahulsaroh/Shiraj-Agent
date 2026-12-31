/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  buildRuntimeVariantId,
  getBaseAssistantId,
  isBareAssistant,
  isBuiltinAssistant,
  isRuntimeVariantAssistant,
  isSupportedAssistantCli,
  isValidExecutionEngineId,
  mergeAssistantPersona,
  RUNTIME_VARIANT_ID_PREFIX,
} from '@/common/team/assistantRuntimeResolver';

describe('assistantRuntimeResolver', () => {
  it('builds deterministic runtime-variant IDs and extracts the base assistant ID', () => {
    const variantId = buildRuntimeVariantId('ui-ux-pro-max', 'claude-code');
    expect(variantId.startsWith(RUNTIME_VARIANT_ID_PREFIX)).toBe(true);
    expect(variantId).toBe('rtv--ui-ux-pro-max--claude-code');
    expect(isRuntimeVariantAssistant({ id: variantId })).toBe(true);
    expect(getBaseAssistantId({ id: variantId })).toBe('ui-ux-pro-max');

    // Re-binding a variant yields a clean variant anchored to the original base ID
    const rebound = buildRuntimeVariantId(variantId, 'codex');
    expect(rebound).toBe('rtv--ui-ux-pro-max--codex');
    expect(getBaseAssistantId({ id: rebound })).toBe('ui-ux-pro-max');
  });

  it('classifies builtin, bare, and runtime-variant assistants accurately', () => {
    expect(isBuiltinAssistant({ source: 'builtin' })).toBe(true);
    expect(isBuiltinAssistant({ source: 'user' })).toBe(false);
    expect(isBareAssistant({ id: 'bare:codex' })).toBe(true);
    expect(isBareAssistant({ id: 'ppt-creator' })).toBe(false);
    expect(isRuntimeVariantAssistant({ id: 'ppt-creator' })).toBe(false);
  });

  it('accepts all valid coding agent CLIs and rejects invalid/disabled descriptors', () => {
    expect(isSupportedAssistantCli({ id: 'agent-1', backend: 'claude' })).toBe(true);
    expect(isSupportedAssistantCli({ id: 'agent-2', backend: 'codex' })).toBe(true);
    expect(isSupportedAssistantCli({ id: 'agent-3', backend: 'antigravity' })).toBe(true);
    expect(isSupportedAssistantCli({ id: 'agent-4', backend: 'gemini' })).toBe(true);
    expect(isSupportedAssistantCli({ id: 'agent-5', backend: 'opencode' })).toBe(true);
    expect(isSupportedAssistantCli({ id: 'agent-6', backend: 'qwen' })).toBe(true);
    expect(isSupportedAssistantCli({ id: 'agent-7', agent_type: 'aionrs' })).toBe(true);
    expect(isSupportedAssistantCli({ id: 'agent-8', backend: 'claude', enabled: false })).toBe(false);
    expect(isSupportedAssistantCli({ id: '' })).toBe(false);
    expect(isValidExecutionEngineId('opencode')).toBe(true);
    expect(isValidExecutionEngineId('claude')).toBe(true);
    expect(isValidExecutionEngineId('bogus')).toBe(false);
    expect(isValidExecutionEngineId(' codex ')).toBe(false);
    expect(isValidExecutionEngineId('bad id!')).toBe(false);
    expect(buildRuntimeVariantId('org.writer', 'claude')).not.toBe(buildRuntimeVariantId('org-writer', 'claude'));
    expect(() => buildRuntimeVariantId('!!!', 'claude')).toThrow();
  });

  it('merges base assistant persona rules and skills with member overrides without duplication', () => {
    const merged = mergeAssistantPersona({
      baseAssistantDetail: {
        rules: { content: 'You are a PPT designer.', storage_mode: 'file' },
        capabilities: {
          default_skill_ids: ['pptx', 'design'],
          custom_skill_names: ['brand'],
          default_disabled_builtin_skill_ids: ['legacy'],
        },
      },
      memberSkills: ['design', 'research'],
      memberSystemPrompt: 'Focus on executive decks.',
    });

    expect(merged.systemPrompt).toContain('You are a PPT designer.');
    expect(merged.systemPrompt).toContain('Focus on executive decks.');
    expect(merged.skillIds).toEqual(['pptx', 'design', 'research']);
    expect(merged.customSkillNames).toEqual(['brand']);
    expect(merged.disabledBuiltinSkills).toEqual(['legacy']);
  });
});
