/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  extractMemoriesFromText,
  VoiceMemoryService,
  type VoiceMemoryDb,
} from '../../packages/desktop/src/process/services/voice/VoiceMemoryService';

function createTestDb(): VoiceMemoryDb {
  const raw = new DatabaseSync(':memory:');
  return {
    exec: (sql: string) => raw.exec(sql),
    prepare: (sql: string) => raw.prepare(sql) as unknown as ReturnType<VoiceMemoryDb['prepare']>,
    close: () => raw.close(),
  };
}

describe('extractMemoriesFromText', () => {
  it('extracts preferences, facts, and corrections from natural speech', () => {
    const items = extractMemoriesFromText(
      'Call me Tony. Always keep your answers concise. When I say deploy, I mean run the production build.'
    );
    expect(items.length).toBe(3);
    expect(items.map((i) => i.category)).toEqual(['fact', 'preference', 'correction']);
    expect(items[0].content).toContain('Tony');
    expect(items[2].content).toContain('deploy');
  });

  it('ignores short or non-preference utterances', () => {
    expect(extractMemoriesFromText('hi')).toEqual([]);
    expect(extractMemoriesFromText('Open the browser and check github.')).toEqual([]);
  });
});

describe('VoiceMemoryService', () => {
  it('persists, deduplicates, and retrieves relevant memories', () => {
    const svc = new VoiceMemoryService(undefined, createTestDb());
    try {
      const first = svc.learnFromTurn('Always keep answers short and direct.');
      expect(first.length).toBe(1);
      expect(first[0].hitCount).toBe(1);

      const second = svc.learnFromTurn('Always keep answers short and direct.');
      expect(second[0].hitCount).toBe(2);

      svc.upsertMemory({
        category: 'fact',
        key: 'fact_typescript',
        content: 'My project uses TypeScript and Vitest.',
      });

      const ctx = svc.buildPromptContext('run vitest tests');
      expect(ctx).toContain('[Learned User Profile & Preferences]');
      expect(ctx).toContain('TypeScript and Vitest');

      const removed = svc.deleteMemory(first[0].id);
      expect(removed).toBe(true);
      expect(svc.listMemories().length).toBe(1);

      svc.clearMemories();
      expect(svc.listMemories()).toEqual([]);
    } finally {
      svc.close();
    }
  });

  it('persists voice settings updates', () => {
    const svc = new VoiceMemoryService(undefined, createTestDb());
    try {
      const defaults = svc.getSettings();
      expect(defaults.kokoroVoice).toBe('bm_george');

      expect(defaults.turnPauseMs).toBe(2500);

      const updated = svc.updateSettings({ enabled: true, kokoroVoice: 'af_heart', turnPauseMs: 4000 });
      expect(svc.getSettings().turnPauseMs).toBe(4000);
      expect(updated.enabled).toBe(true);
      expect(updated.kokoroVoice).toBe('af_heart');
      expect(svc.getSettings().kokoroVoice).toBe('af_heart');
    } finally {
      svc.close();
    }
  });
});
