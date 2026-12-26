/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import { OrgTaskConcurrencyService } from '@/process/services/org/orgTaskConcurrencyService';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';

function createMockDb(options: { candidates: number[]; claimResults: Record<number, number> }) {
  const updateCalls: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    prepare: vi.fn((sql: string) => ({
      get: vi.fn(() => ({ max_concurrency: 3 })),
      all: vi.fn(() => options.candidates.map((slot_number) => ({ slot_number }))),
      run: vi.fn((...params: unknown[]) => {
        updateCalls.push({ sql, params });
        if (sql.includes('UPDATE org_task_concurrency')) {
          const slotNumber = params[params.length - 1] as number;
          return { changes: options.claimResults[slotNumber] ?? 0 };
        }
        return { changes: 1 };
      }),
    })),
  };
  return { db: db as unknown as ISqliteDriver, updateCalls };
}

describe('OrgTaskConcurrencyService.acquireSlot', () => {
  it('retries the next free slot when the first candidate loses the atomic claim race', () => {
    const { db, updateCalls } = createMockDb({
      candidates: [1, 2],
      claimResults: { 1: 0, 2: 1 },
    });
    const service = new OrgTaskConcurrencyService(db);

    const slot = service.acquireSlot('team-1', 'task-1');
    expect(slot).toBe(2);

    const claimUpdates = updateCalls.filter((c) => c.sql.includes('UPDATE org_task_concurrency'));
    expect(claimUpdates).toHaveLength(2);
    expect(claimUpdates[0].sql).toContain('AND task_id IS NULL');
    expect(claimUpdates[1].sql).toContain('AND task_id IS NULL');
  });

  it('returns null without updating org_tasks if every candidate loses the race', () => {
    const { db, updateCalls } = createMockDb({
      candidates: [1, 2],
      claimResults: { 1: 0, 2: 0 },
    });
    const service = new OrgTaskConcurrencyService(db);

    const slot = service.acquireSlot('team-1', 'task-1');
    expect(slot).toBeNull();
    expect(updateCalls.some((c) => c.sql.includes('UPDATE org_tasks'))).toBe(false);
  });
});
