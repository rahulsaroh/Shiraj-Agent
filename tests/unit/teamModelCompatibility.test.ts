/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  isModelCompatibleWithCli,
  isModelObviouslyIncompatibleWithCli,
  resolveCliFallbackModel,
} from '@/common/team/teamModelCompatibility';

describe('teamModelCompatibility', () => {
  describe('isModelObviouslyIncompatibleWithCli', () => {
    it('rejects Claude models on codex and gemini', () => {
      expect(isModelObviouslyIncompatibleWithCli('codex', 'haiku')).toBe(true);
      expect(isModelObviouslyIncompatibleWithCli('codex', 'claude-3-5-haiku')).toBe(true);
      expect(isModelObviouslyIncompatibleWithCli('codex', 'claude-sonnet-4-5')).toBe(true);
      expect(isModelObviouslyIncompatibleWithCli('gemini', 'opus')).toBe(true);
    });

    it('rejects OpenAI/Codex models on claude and gemini', () => {
      expect(isModelObviouslyIncompatibleWithCli('claude', 'gpt-5.6-luna')).toBe(true);
      expect(isModelObviouslyIncompatibleWithCli('claude', 'o3-mini')).toBe(true);
      expect(isModelObviouslyIncompatibleWithCli('gemini', 'gpt-4o')).toBe(true);
    });

    it('rejects Gemini models on claude and codex', () => {
      expect(isModelObviouslyIncompatibleWithCli('claude', 'gemini-2.5-pro')).toBe(true);
      expect(isModelObviouslyIncompatibleWithCli('codex', 'gemini-helium-medium')).toBe(true);
    });

    it('allows multi-family antigravity models but rejects the default placeholder', () => {
      expect(isModelObviouslyIncompatibleWithCli('antigravity', 'gemini-helium-medium')).toBe(false);
      expect(isModelObviouslyIncompatibleWithCli('antigravity', 'claude-sonnet-4-5')).toBe(false);
      expect(isModelObviouslyIncompatibleWithCli('antigravity', 'default')).toBe(true);
    });

    it('allows compatible models and permissive multi-provider backends', () => {
      expect(isModelObviouslyIncompatibleWithCli('codex', 'gpt-5.6-luna')).toBe(false);
      expect(isModelObviouslyIncompatibleWithCli('claude', 'claude-sonnet-4-5')).toBe(false);
      expect(isModelObviouslyIncompatibleWithCli('gemini', 'auto')).toBe(false);
      expect(isModelObviouslyIncompatibleWithCli('aionrs', 'haiku')).toBe(false);
    });
  });

  describe('isModelCompatibleWithCli', () => {
    it('treats availableModelIds as authoritative when provided', () => {
      expect(isModelCompatibleWithCli('codex', 'haiku', ['gpt-5.6-luna'])).toBe(false);
      expect(isModelCompatibleWithCli('codex', 'gpt-5.6-luna', ['gpt-5.6-luna'])).toBe(true);
      expect(isModelCompatibleWithCli('codex', 'GPT-5.6-LUNA', ['gpt-5.6-luna'])).toBe(true);
    });

    it('rejects empty models and falls back to cross-CLI heuristic without a catalog', () => {
      expect(isModelCompatibleWithCli('codex', '')).toBe(false);
      expect(isModelCompatibleWithCli('codex', 'haiku')).toBe(false);
      expect(isModelCompatibleWithCli('codex', 'gpt-5.6-luna')).toBe(true);
    });
  });

  describe('resolveCliFallbackModel', () => {
    it('returns backend-safe defaults', () => {
      expect(resolveCliFallbackModel('antigravity')).toBe('');
      expect(resolveCliFallbackModel('gemini')).toBe('auto');
      expect(resolveCliFallbackModel('codex')).toBe('default');
      expect(resolveCliFallbackModel('claude')).toBe('default');
    });
  });
});
