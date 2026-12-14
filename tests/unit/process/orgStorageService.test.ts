import { describe, it, expect, vi, beforeEach } from 'vitest';
import { OrgStorageService } from '../../../packages/desktop/src/process/services/org/orgStorageService';
import { createInMemoryTestDb } from '../pipeline/testDbHelper';

describe('OrgStorageService', () => {
  let service: OrgStorageService;

  beforeEach(() => {
    service = new OrgStorageService(createInMemoryTestDb());
  });

  it('saves and retrieves key-value state in fallback store', async () => {
    const key = 'aionui:org-test-key';
    const payload = JSON.stringify({ hello: 'organization' });
    const saved = await service.saveData(key, payload);
    expect(saved).toBe(true);

    const loaded = await service.loadData(key);
    expect(loaded).toBe(payload);
  });

  it('round-trips conversation history larger than the general storage limit', async () => {
    const key = 'aionui:org-conversations';
    const payload = JSON.stringify([{ messages: [{ content: 'a'.repeat(10 * 1024 * 1024) }] }]);
    expect(await service.saveData(key, payload)).toBe(true);
    expect(await service.loadData(key)).toBe(payload);
  });

  it('still rejects oversized values for other organization keys', async () => {
    expect(await service.saveData('aionui:org-test-key', 'a'.repeat(10 * 1024 * 1024 + 1))).toBe(false);
  });

  it('returns null for missing key', async () => {
    const loaded = await service.loadData('non-existent-key');
    expect(loaded).toBeNull();
  });
});
