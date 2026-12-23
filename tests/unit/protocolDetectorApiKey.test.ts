/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { isSingleDirectApiKey, parseApiKeys, sanitizeApiKeyInput } from '@/common/utils/protocolDetector';

describe('protocolDetector API key sanitization and validation', () => {
  describe('sanitizeApiKeyInput', () => {
    it('trims outer whitespace and strips invisible characters', () => {
      expect(sanitizeApiKeyInput('  \u200Bsk-or-v1-abc123\uFEFF\n ')).toBe('sk-or-v1-abc123');
      expect(sanitizeApiKeyInput('')).toBe('');
    });
  });

  describe('parseApiKeys', () => {
    it('strips invisible characters and splits on commas and whitespace', () => {
      expect(parseApiKeys('\u200Bsk-one, sk-two\n\uFEFFsk-three')).toEqual(['sk-one', 'sk-two', 'sk-three']);
      expect(parseApiKeys('')).toEqual([]);
    });
  });

  describe('isSingleDirectApiKey', () => {
    it('accepts empty strings (handled by required rule) and single clean keys', () => {
      expect(isSingleDirectApiKey('')).toBe(true);
      expect(isSingleDirectApiKey('sk-or-v1-abc123')).toBe(true);
      expect(isSingleDirectApiKey('  \u200Bsk-or-v1-abc123\uFEFF  ')).toBe(true);
    });

    it('rejects multiple keys or keys containing commas, spaces, or newlines', () => {
      expect(isSingleDirectApiKey('sk-one,sk-two')).toBe(false);
      expect(isSingleDirectApiKey('sk-one\nsk-two')).toBe(false);
      expect(isSingleDirectApiKey('sk-one sk-two')).toBe(false);
      expect(isSingleDirectApiKey('sk-one,')).toBe(false);
      expect(isSingleDirectApiKey('sk-one\r\nsk-two')).toBe(false);
    });
  });
});
