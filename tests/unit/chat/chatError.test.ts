/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { classifyChatError, isChatFailure } from '@/renderer/components/chat/chatError';

describe('classifyChatError', () => {
  it('classifies the real 403 license sample as access', () => {
    const payload =
      '[Inference Error: {"message":"403 Forbidden - Verify your account at https://example.com/verify. No valid license found for this account.","status":403}]';
    expect(classifyChatError(payload)).toBe('access');
  });

  it('classifies the real 504 timeout sample as timeout', () => {
    const payload = '[Inference Error: {"message":"504 Gateway Timeout - Fetch timeout after 110000ms","status":504}]';
    expect(classifyChatError(payload)).toBe('timeout');
  });

  it('classifies 429 as rateLimit', () => {
    expect(classifyChatError('429 Too Many Requests')).toBe('rateLimit');
    expect(classifyChatError('rate limit exceeded for org')).toBe('rateLimit');
  });

  it('classifies 5xx as unavailable', () => {
    expect(classifyChatError('500 Internal Server Error')).toBe('unavailable');
    expect(classifyChatError('502 Bad Gateway')).toBe('unavailable');
  });

  it('falls back to unknown for unrecognized shapes', () => {
    expect(classifyChatError('something completely unexpected happened')).toBe('unknown');
    expect(classifyChatError('')).toBe('unknown');
  });
});

describe('isChatFailure', () => {
  it('detects the [Inference Error: prefix', () => {
    expect(isChatFailure('[Inference Error: {"message":"boom"}', false, false)).toBe(true);
    expect(isChatFailure('  [inference error: x]', false, false)).toBe(true);
  });

  it('does not flag normal assistant prose', () => {
    expect(isChatFailure('Here is your answer.', false, false)).toBe(false);
    expect(isChatFailure('mentions [Inference Error: in prose mid-sentence', false, false)).toBe(false);
  });

  it('detects halted system messages', () => {
    expect(isChatFailure('Error: killed', true, true)).toBe(true);
    expect(isChatFailure('Error: killed', true, false)).toBe(true);
    expect(isChatFailure('all good', true, false)).toBe(false);
  });
});
