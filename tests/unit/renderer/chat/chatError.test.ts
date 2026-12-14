/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { dedupeOrganizationError } from '@/renderer/components/chat/chatError';

describe('organization error grouping', () => {
  it('increments identical failures and retains their original recovery action', () => {
    const retry = () => undefined;
    const first = dedupeOrganizationError(null, 'Network unavailable', retry, 1000);
    const repeated = dedupeOrganizationError(first, 'Network unavailable', undefined, 9000);

    expect(repeated).toEqual({ payload: 'Network unavailable', count: 2, occurredAt: 9000, onRetry: retry });
  });

  it('starts a new group after the deduplication window', () => {
    const current = dedupeOrganizationError(null, 'Network unavailable', undefined, 1000);
    expect(dedupeOrganizationError(current, 'Network unavailable', undefined, 11001).count).toBe(1);
  });

  it('does not combine different failures', () => {
    const current = dedupeOrganizationError(null, 'Timeout', undefined, 1000);
    const next = dedupeOrganizationError(current, 'Access denied', undefined, 1001);
    expect(next.payload).toBe('Access denied');
    expect(next.count).toBe(1);
  });
});
