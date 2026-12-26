/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIFE_LAYOUT_STORAGE_KEY, SIDEBAR_CARDS_STORAGE_KEY } from '@/common/lifeos/lifeLayoutRules';

const dataStore = new Map<string, string>();
const emittedEvents: Array<{ type: string; payload: unknown }> = [];

vi.mock('@process/services/org/orgStorageService', () => ({
  orgStorageService: {
    loadData: vi.fn(async (key: string) => dataStore.get(key) ?? null),
    saveData: vi.fn(async (key: string, value: string) => {
      dataStore.set(key, value);
      return true;
    }),
  },
}));

vi.mock('@process/services/org/orgEventBus', () => ({
  emitOrgEvent: vi.fn((type: string, payload: unknown) => {
    emittedEvents.push({ type, payload });
  }),
}));

import { executeOrgStateTool } from '@process/services/org/orgStateToolExecutor';

describe('orgStateToolExecutor layout & sidebar tools', () => {
  beforeEach(() => {
    dataStore.clear();
    emittedEvents.length = 0;
  });

  it('reorganizes Life widgets, persists to SQLite, emits org.layoutChanged, and supports undo', async () => {
    const moveRes = (await executeOrgStateTool(
      'organize_org_card_layout',
      { op: 'move_before', widgetId: 'goals', targetWidgetId: 'health' },
      { role: 'specialist' }
    )) as { ok: boolean; summary: string; receipt: { undoable: boolean } };
    expect(moveRes.ok).toBe(true);
    expect(moveRes.summary).toContain('Goals & Milestones');
    expect(moveRes.receipt.undoable).toBe(true);

    const saved = JSON.parse(dataStore.get(LIFE_LAYOUT_STORAGE_KEY) || '{}') as {
      widgets: Array<{ id: string }>;
    };
    expect(saved.widgets[0].id).toBe('goals_milestones');
    expect(saved.widgets[1].id).toBe('health_readiness');
    expect(emittedEvents.some((e) => e.type === 'org.layoutChanged')).toBe(true);

    const undoRes = (await executeOrgStateTool('organize_org_card_layout', { op: 'undo' }, { role: 'specialist' })) as {
      ok: boolean;
    };
    expect(undoRes.ok).toBe(true);
    const restored = JSON.parse(dataStore.get(LIFE_LAYOUT_STORAGE_KEY) || '{}') as {
      widgets: Array<{ id: string }>;
    };
    expect(restored.widgets[0].id).toBe('health_readiness');
  });

  it('hides YouTube widget and rejects unknown widget IDs cleanly', async () => {
    const hideRes = (await executeOrgStateTool(
      'organize_org_card_layout',
      { op: 'set_visibility', widgetId: 'youtube', visible: false },
      { role: 'ceo' }
    )) as { ok: boolean };
    expect(hideRes.ok).toBe(true);
    const saved = JSON.parse(dataStore.get(LIFE_LAYOUT_STORAGE_KEY) || '{}') as {
      widgets: Array<{ id: string; visible: boolean }>;
    };
    expect(saved.widgets.find((w) => w.id === 'youtube_social')?.visible).toBe(false);

    const badRes = (await executeOrgStateTool(
      'organize_org_card_layout',
      { op: 'set_visibility', widgetId: 'does_not_exist', visible: false },
      { role: 'ceo' }
    )) as { ok: boolean; error?: string };
    expect(badRes.ok).toBe(false);
    expect(badRes.error).toContain('Unknown widget');
  });

  it('reorders secondary sidebar cards and blocks hiding the primary Life card', async () => {
    const blocked = (await executeOrgStateTool(
      'organize_sidebar_cards',
      { op: 'set_visibility', cardId: 'life', visible: false },
      { role: 'specialist' }
    )) as { ok: boolean };
    expect(blocked.ok).toBe(false);

    const moved = (await executeOrgStateTool(
      'organize_sidebar_cards',
      { op: 'move_before', cardId: 'automation', targetCardId: 'canvas' },
      { role: 'specialist' }
    )) as { ok: boolean };
    expect(moved.ok).toBe(true);
    const saved = JSON.parse(dataStore.get(SIDEBAR_CARDS_STORAGE_KEY) || '{}') as {
      cards: Array<{ id: string }>;
    };
    const autoIdx = saved.cards.findIndex((c) => c.id === 'automation');
    const canvasIdx = saved.cards.findIndex((c) => c.id === 'canvas');
    expect(autoIdx).toBeLessThan(canvasIdx);
  });
});
