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

  it('merges aionui:org-conversations on write so a stale window cannot erase another window chat', async () => {
    const key = 'aionui:org-conversations';
    const convSharedFresher = {
      id: 'conv-shared',
      type: 'ceo_directive',
      title: 'Shared Chat',
      timestamp: 1000,
      updatedAt: 2000,
      messages: [
        { id: 'm1', role: 'user', content: 'old', timestamp: 1000 },
        { id: 'm2', role: 'assistant', content: 'latest reply', timestamp: 2000 },
      ],
    };
    const convRootCeoNew = {
      id: 'conv-ceo-new',
      type: 'ceo_directive',
      targetNodeId: 'root-ceo',
      title: 'Root CEO Card Chat',
      timestamp: 2500,
      updatedAt: 2500,
      messages: [{ id: 'm3', role: 'user', content: 'check why my sleep is not showing', timestamp: 2500 }],
    };

    // Window A (pop-out card) persists a newly created Root CEO chat + fresher shared chat
    expect(await service.saveData(key, JSON.stringify([convSharedFresher, convRootCeoNew]))).toBe(true);

    // Window B (stale main window) does not know about conv-ceo-new and has an older conv-shared,
    // while adding conv-team-b
    const convSharedStale = {
      id: 'conv-shared',
      type: 'ceo_directive',
      title: 'Shared Chat',
      timestamp: 1000,
      updatedAt: 1000,
      messages: [{ id: 'm1', role: 'user', content: 'old', timestamp: 1000 }],
    };
    const convTeamB = {
      id: 'conv-team-b',
      type: 'team_chat',
      title: 'Team B',
      timestamp: 2200,
      updatedAt: 2200,
      messages: [{ id: 'm4', role: 'user', content: 'hello team', timestamp: 2200 }],
    };
    expect(await service.saveData(key, JSON.stringify([convSharedStale, convTeamB]))).toBe(true);

    const loadedRaw = await service.loadData(key);
    expect(loadedRaw).not.toBeNull();
    const loaded = JSON.parse(loadedRaw!) as Array<{ id: string; messages: Array<{ content: string }> }>;
    const byId = new Map(loaded.map((c) => [c.id, c]));

    expect(byId.has('conv-ceo-new')).toBe(true);
    expect(byId.has('conv-team-b')).toBe(true);
    expect(byId.get('conv-shared')?.messages).toHaveLength(2);
    expect(byId.get('conv-ceo-new')?.messages[0]?.content).toBe('check why my sleep is not showing');
  });

  it('respects explicit deletedIds tombstones and prevents stale windows from resurrecting deleted chats', async () => {
    const key = 'aionui:org-conversations';
    const convKeep = { id: 'conv-keep', type: 'ceo_directive', timestamp: 1000, updatedAt: 1000, messages: [] };
    const convDelete = {
      id: 'conv-delete',
      type: 'ceo_directive',
      timestamp: 1100,
      updatedAt: 1100,
      messages: [{ id: 'm1', role: 'user', content: 'remove me', timestamp: 1100 }],
    };

    expect(await service.saveData(key, JSON.stringify([convKeep, convDelete]))).toBe(true);

    // Window A explicitly deletes conv-delete
    expect(await service.saveData(key, JSON.stringify([convKeep]), false, { deletedIds: ['conv-delete'] })).toBe(true);
    const afterDelete = JSON.parse((await service.loadData(key))!) as Array<{ id: string }>;
    expect(afterDelete.map((c) => c.id)).toEqual(['conv-keep']);

    // Stale Window B still has conv-delete in memory and saves its snapshot without deletedIds
    expect(await service.saveData(key, JSON.stringify([convKeep, convDelete]))).toBe(true);
    const afterStaleSave = JSON.parse((await service.loadData(key))!) as Array<{ id: string }>;
    expect(afterStaleSave.map((c) => c.id)).toEqual(['conv-keep']);
  });

  it('replaces all conversations and clears tombstones when replaceAll is true', async () => {
    const key = 'aionui:org-conversations';
    const convA = { id: 'conv-a', type: 'ceo_directive', timestamp: 1000, updatedAt: 1000, messages: [] };
    expect(await service.saveData(key, JSON.stringify([convA]))).toBe(true);
    expect(await service.saveData(key, JSON.stringify([]), false, { deletedIds: ['conv-a'] })).toBe(true);

    // Reset via replaceAll clears tombstones
    expect(await service.saveData(key, JSON.stringify([]), false, { replaceAll: true })).toBe(true);
    expect(JSON.parse((await service.loadData(key))!)).toEqual([]);

    // Re-creating a chat with id conv-a is allowed after replaceAll
    expect(await service.saveData(key, JSON.stringify([convA]))).toBe(true);
    const reloaded = JSON.parse((await service.loadData(key))!) as Array<{ id: string }>;
    expect(reloaded.map((c) => c.id)).toEqual(['conv-a']);
  });
});
