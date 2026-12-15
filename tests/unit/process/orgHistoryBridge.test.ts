/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { parseRunDirectiveParams } from '@/process/bridge/orgExecutionBridge';

const valid = { fromNodeId: 'root-ceo', toNodeId: 'ceo', directive: 'flip 2', idempotencyKey: 'key' };

describe('runDirective historyFallback validation', () => {
  it('accepts and bounds a transcript independently of directive length', () => {
    expect(parseRunDirectiveParams({ ...valid, historyFallback: 'x'.repeat(24_001) })?.historyFallback).toHaveLength(
      24_000
    );
    expect(parseRunDirectiveParams({ ...valid, historyFallback: 42 })?.historyFallback).toBeUndefined();
    expect(parseRunDirectiveParams({ ...valid, directive: 'x'.repeat(10_001) })).toBeNull();
  });
});
