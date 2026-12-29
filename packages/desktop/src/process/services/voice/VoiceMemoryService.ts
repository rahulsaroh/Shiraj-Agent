/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import Database from 'better-sqlite3';
import { randomUUID } from 'crypto';
import path from 'path';
import type { VoiceMemoryCategory, VoiceMemoryEntry, VoiceSettings } from '@/common/voice/types';
import { DEFAULT_VOICE_SETTINGS, DICTATE_SEND_MODES, VOICE_TURN_PAUSES_MS } from '@/common/voice/types';
import { ensureDirectory, getDataPath } from '@process/utils';

type MemoryRow = {
  id: string;
  category: VoiceMemoryCategory;
  key: string;
  content: string;
  confidence: number;
  hit_count: number;
  created_at: number;
  updated_at: number;
};

type ExtractedMemory = {
  category: VoiceMemoryCategory;
  key: string;
  content: string;
  confidence: number;
};

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'that',
  'this',
  'with',
  'you',
  'your',
  'from',
  'have',
  'what',
  'when',
  'where',
  'which',
  'about',
  'please',
  'could',
  'would',
  'should',
  'can',
  'will',
  'just',
  'like',
  'into',
]);

function normalizeKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

function tokenize(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const part of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (part.length >= 2 && !STOP_WORDS.has(part)) {
      tokens.add(part);
    }
  }
  return tokens;
}

function rowToEntry(row: MemoryRow): VoiceMemoryEntry {
  return {
    id: row.id,
    category: row.category,
    key: row.key,
    content: row.content,
    confidence: row.confidence,
    hitCount: row.hit_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Local pattern-based extractor that identifies user preferences, corrections,
 * personal facts, and workflow habits from conversational turns with zero LLM cost.
 */
export function extractMemoriesFromText(userText: string): ExtractedMemory[] {
  const trimmed = userText.trim();
  if (!trimmed || trimmed.length < 6) {
    return [];
  }

  const results: ExtractedMemory[] = [];
  const sentences = trimmed
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6 && s.length <= 280);

  for (const sentence of sentences) {
    // 1. Corrections ("when I say X, I mean Y", "don't use X, use Y")
    const correctionMatch = sentence.match(
      /^(?:when i say|by)\s+["']?([^,"']{2,40})["']?\s*,?\s*(?:i mean|do|use)\s+(.+)$/i
    );
    if (correctionMatch) {
      const trigger = correctionMatch[1].trim();
      const meaning = correctionMatch[2].trim();
      results.push({
        category: 'correction',
        key: `correction_${normalizeKey(trigger)}`,
        content: `When user says "${trigger}", they mean: ${meaning}`,
        confidence: 0.92,
      });
      continue;
    }

    // 2. Name / Identity ("call me X", "my name is X")
    const nameMatch = sentence.match(/^(?:call me|my name is|you can call me)\s+([a-zA-Z0-9 _-]{2,40})[.!?]?$/i);
    if (nameMatch) {
      const name = nameMatch[1].trim();
      results.push({
        category: 'fact',
        key: 'user_preferred_name',
        content: `User prefers to be addressed as ${name}.`,
        confidence: 0.95,
      });
      continue;
    }

    // 3. Style / Format / Behavioral Preferences ("always ...", "never ...", "i prefer ...", "keep answers ...")
    const styleMatch = sentence.match(
      /^(?:i prefer|please always|always|never|don't ever|keep (?:your )?(?:answers|responses|replies))\s+(.+)$/i
    );
    if (styleMatch) {
      const prefBody = sentence.replace(/^(?:please\s+)/i, '').trim();
      const keyBase = normalizeKey(prefBody.split(/\s+/).slice(0, 6).join('_'));
      results.push({
        category: 'preference',
        key: `pref_${keyBase || 'general'}`,
        content: prefBody,
        confidence: 0.85,
      });
      continue;
    }

    // 4. Tech stack / Project facts ("my project uses ...", "i am working on ...", "i use ...")
    const factMatch = sentence.match(/^(?:my project uses|i(?:'m| am) working on|i use|our stack is|we use)\s+(.+)$/i);
    if (factMatch) {
      const body = factMatch[1].trim();
      const keyBase = normalizeKey(body.split(/\s+/).slice(0, 5).join('_'));
      results.push({
        category: 'fact',
        key: `fact_${keyBase || 'context'}`,
        content: sentence,
        confidence: 0.8,
      });
    }
  }

  return results;
}

type SqliteStatement = {
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
  run: (...params: unknown[]) => { changes: number | bigint };
};

export type VoiceMemoryDb = {
  exec: (sql: string) => void;
  pragma?: (sql: string) => unknown;
  prepare: (sql: string) => SqliteStatement;
  close: () => void;
};

export class VoiceMemoryService {
  private readonly db: VoiceMemoryDb;

  constructor(dbPath?: string, customDb?: VoiceMemoryDb) {
    if (customDb) {
      this.db = customDb;
    } else {
      const resolvedPath = dbPath ?? path.join(getDataPath(), 'voice-memory.db');
      if (resolvedPath !== ':memory:') {
        ensureDirectory(path.dirname(resolvedPath));
      }
      this.db = new Database(resolvedPath) as unknown as VoiceMemoryDb;
    }
    this.initSchema();
  }

  private initSchema(): void {
    this.db.pragma?.('journal_mode = WAL');
    this.db.pragma?.('busy_timeout = 3000');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS voice_memories (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL CHECK(category IN ('preference', 'fact', 'correction', 'habit')),
        key TEXT NOT NULL UNIQUE,
        content TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.8,
        hit_count INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_voice_memories_updated ON voice_memories(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_voice_memories_category ON voice_memories(category);

      CREATE TABLE IF NOT EXISTS voice_settings (
        id INTEGER PRIMARY KEY CHECK(id = 1),
        payload TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  getSettings(): VoiceSettings {
    const row = this.db.prepare('SELECT payload FROM voice_settings WHERE id = 1').get() as
      | { payload: string }
      | undefined;
    if (!row) {
      return { ...DEFAULT_VOICE_SETTINGS };
    }
    try {
      const parsed = JSON.parse(row.payload) as Partial<VoiceSettings>;
      const merged = { ...DEFAULT_VOICE_SETTINGS, ...parsed };
      merged.waitForOver = merged.waitForOver === true;
      merged.autoSubmit = merged.autoSubmit !== false;
      if (!DICTATE_SEND_MODES.includes(parsed.dictateSendMode as VoiceSettings['dictateSendMode'])) {
        if (merged.waitForOver) {
          merged.dictateSendMode = 'over_cue';
        } else if (merged.dictateAutoSend === true) {
          merged.dictateSendMode = 'auto_pause';
        } else {
          merged.dictateSendMode = DEFAULT_VOICE_SETTINGS.dictateSendMode;
        }
      }
      if (!VOICE_TURN_PAUSES_MS.includes(merged.turnPauseMs)) {
        merged.turnPauseMs = DEFAULT_VOICE_SETTINGS.turnPauseMs;
      }

      if (!['auto', 'gpu', 'cpu'].includes(merged.localComputePreference)) {
        merged.localComputePreference = DEFAULT_VOICE_SETTINGS.localComputePreference;
      }
      if (!['edge', 'kokoro'].includes(merged.ttsEngine)) {
        merged.ttsEngine = DEFAULT_VOICE_SETTINGS.ttsEngine;
      }
      if (typeof merged.edgeVoice !== 'string' || !merged.edgeVoice.trim()) {
        merged.edgeVoice = DEFAULT_VOICE_SETTINGS.edgeVoice;
      }
      // Upgrade legacy English-only or small-base default so Hindi + English works accurately
      if (
        (merged.whisperModel === 'onnx-community/whisper-tiny.en' ||
          merged.whisperModel === 'onnx-community/whisper-base') &&
        (!parsed.language || parsed.language === 'en' || parsed.language === 'auto')
      ) {
        merged.whisperModel = DEFAULT_VOICE_SETTINGS.whisperModel;
        merged.language = DEFAULT_VOICE_SETTINGS.language;
      }
      return merged;
    } catch {
      return { ...DEFAULT_VOICE_SETTINGS };
    }
  }

  updateSettings(patch: Partial<VoiceSettings>): VoiceSettings {
    const next: VoiceSettings = { ...this.getSettings(), ...patch };
    next.waitForOver = next.waitForOver === true;
    next.autoSubmit = next.autoSubmit !== false;
    if (!DICTATE_SEND_MODES.includes(next.dictateSendMode)) {
      next.dictateSendMode = DEFAULT_VOICE_SETTINGS.dictateSendMode;
    }
    if (!VOICE_TURN_PAUSES_MS.includes(next.turnPauseMs)) {
      next.turnPauseMs = DEFAULT_VOICE_SETTINGS.turnPauseMs;
    }

    if (!['auto', 'gpu', 'cpu'].includes(next.localComputePreference)) {
      next.localComputePreference = DEFAULT_VOICE_SETTINGS.localComputePreference;
    }
    if (!['edge', 'kokoro'].includes(next.ttsEngine)) {
      next.ttsEngine = DEFAULT_VOICE_SETTINGS.ttsEngine;
    }
    if (typeof next.edgeVoice !== 'string' || !next.edgeVoice.trim()) {
      next.edgeVoice = DEFAULT_VOICE_SETTINGS.edgeVoice;
    }
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO voice_settings (id, payload, updated_at)
         VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`
      )
      .run(JSON.stringify(next), now);
    return next;
  }

  listMemories(limit = 100): VoiceMemoryEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM voice_memories ORDER BY updated_at DESC, hit_count DESC LIMIT ?')
      .all(limit) as MemoryRow[];
    return rows.map(rowToEntry);
  }

  upsertMemory(input: {
    category: VoiceMemoryCategory;
    key?: string;
    content: string;
    confidence?: number;
  }): VoiceMemoryEntry {
    const now = Date.now();
    const key = normalizeKey(input.key || input.content.slice(0, 48)) || `mem_${randomUUID().slice(0, 8)}`;
    const confidence = Math.max(0.1, Math.min(1, input.confidence ?? 0.85));

    const existing = this.db.prepare('SELECT * FROM voice_memories WHERE key = ?').get(key) as MemoryRow | undefined;
    if (existing) {
      this.db
        .prepare(
          `UPDATE voice_memories
           SET category = ?, content = ?, confidence = ?, hit_count = hit_count + 1, updated_at = ?
           WHERE id = ?`
        )
        .run(input.category, input.content.trim(), Math.max(existing.confidence, confidence), now, existing.id);
      const updated = this.db.prepare('SELECT * FROM voice_memories WHERE id = ?').get(existing.id) as MemoryRow;
      return rowToEntry(updated);
    }

    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO voice_memories (id, category, key, content, confidence, hit_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(id, input.category, key, input.content.trim(), confidence, now, now);
    const created = this.db.prepare('SELECT * FROM voice_memories WHERE id = ?').get(id) as MemoryRow;
    return rowToEntry(created);
  }

  deleteMemory(id: string): boolean {
    const res = this.db.prepare('DELETE FROM voice_memories WHERE id = ?').run(id);
    return res.changes > 0;
  }

  clearMemories(): void {
    this.db.exec('DELETE FROM voice_memories');
  }

  learnFromTurn(userText: string): VoiceMemoryEntry[] {
    const extracted = extractMemoriesFromText(userText);
    return extracted.map((item) => this.upsertMemory(item));
  }

  /**
   * Retrieve the most relevant learned preferences & facts for the given spoken query
   * and format them into a compact context block for the agent.
   */
  buildPromptContext(query: string, limit = 8): string {
    const all = this.listMemories(200);
    if (all.length === 0) {
      return '';
    }

    const queryTokens = tokenize(query);
    const now = Date.now();

    const scored = all.map((entry) => {
      const entryTokens = tokenize(entry.content);
      let overlap = 0;
      for (const tok of queryTokens) {
        if (entryTokens.has(tok)) {
          overlap += 1;
        }
      }
      const ageDays = Math.max(0, (now - entry.updatedAt) / (1000 * 60 * 60 * 24));
      const recencyScore = 1 / (1 + ageDays * 0.1);
      const categoryBoost = entry.category === 'correction' || entry.category === 'preference' ? 1.5 : 1.0;
      const score = (overlap * 2 + Math.min(entry.hitCount, 5) * 0.3 + recencyScore) * entry.confidence * categoryBoost;
      return { entry, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const selected = scored.slice(0, limit).map((s) => s.entry);
    if (selected.length === 0) {
      return '';
    }

    const lines = selected.map((m) => `- (${m.category}) ${m.content}`);
    return `[Learned User Profile & Preferences]\n${lines.join('\n')}`;
  }

  close(): void {
    this.db.close();
  }
}
