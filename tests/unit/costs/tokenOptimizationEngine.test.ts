/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  _resetTokenOptimizationStoreForTests,
  applySmartToolOutputLimit,
  AUTO_COMPACT_COOLDOWN_MS,
  DEFAULT_TOKEN_OPTIMIZATION_SETTINGS,
  DuplicateResultDetector,
  evaluateAutoCompaction,
  fingerprintArgs,
  getEstimatedTokensSavedForConversation,
  getTokenSavingsSummary,
  microcompactToolResults,
  normalizeTokenOptimizationSettings,
  recordOptimizationEvent,
  setTokenOptimizationSettings,
} from '@/common/costs/optimization';
import { mainTokenOptimizer, parseRtkGainOutput } from '@process/backend/tokenOptimization';

describe('Token optimization settings normalization', () => {
  it('returns documented defaults when persisted settings are missing', () => {
    expect(normalizeTokenOptimizationSettings(undefined)).toEqual(DEFAULT_TOKEN_OPTIMIZATION_SETTINGS);
    expect(DEFAULT_TOKEN_OPTIMIZATION_SETTINGS).toMatchObject({
      enabled: true,
      keepRecentToolResults: 5,
      autoCompactThreshold: 75,
      protectRecentErrors: true,
      showNotifications: true,
    });
  });

  it('clamps out-of-range numeric settings safely', () => {
    const normalized = normalizeTokenOptimizationSettings({
      keepRecentToolResults: -10,
      autoCompactThreshold: 120,
    });
    expect(normalized.keepRecentToolResults).toBe(1);
    expect(normalized.autoCompactThreshold).toBe(95);
  });
});

describe('Smart tool output limits', () => {
  it('returns empty or short outputs unchanged without false savings', () => {
    const empty = applySmartToolOutputLimit('');
    const short = applySmartToolOutputLimit('ok\n', { toolName: 'run_shell' });
    expect(empty.truncated).toBe(false);
    expect(short.truncated).toBe(false);
    expect(short.estimatedTokensSaved).toBe(0);
  });

  it('truncates oversized normal output with head/tail preservation and records savings', () => {
    const noisy = Array.from({ length: 400 }, (_, i) => `line-${i}: ${'x'.repeat(60)}`).join('\n');
    const result = applySmartToolOutputLimit(noisy, { toolName: 'run_shell', maxChars: 2000 });
    expect(result.truncated).toBe(true);
    expect(result.optimizedChars).toBeLessThan(result.originalChars);
    expect(result.estimatedTokensSaved).toBeGreaterThan(100);
    expect(result.output).toContain('line-0:');
    expect(result.output).toContain('line-399:');
  });

  it('preserves error lines from omitted middle when protectErrors is enabled', () => {
    const head = Array.from({ length: 80 }, (_, i) => `info-${i}: ${'a'.repeat(50)}`).join('\n');
    const middleError = 'TypeError: Cannot read properties of undefined (reading "id")\n    at handler (app.ts:42:9)';
    const tail = Array.from({ length: 80 }, (_, i) => `done-${i}: ${'b'.repeat(50)}`).join('\n');
    const full = `${head}\n${middleError}\n${tail}`;

    const result = applySmartToolOutputLimit(full, {
      toolName: 'run_shell',
      maxChars: 2000,
      protectErrors: true,
      isError: true,
    });
    expect(result.protectedError).toBe(true);
    expect(result.output).toContain('TypeError: Cannot read properties of undefined');
  });
});

describe('Duplicate result detection', () => {
  it('deduplicates identical repeated tool output within the same session', () => {
    const detector = new DuplicateResultDetector();
    const payload = 'file-entry-'.repeat(120);
    const argsFp = fingerprintArgs({ path: '/repo' });

    const first = detector.checkAndRecord({
      sessionKey: 'sess-1',
      toolName: 'list_dir',
      argsFingerprint: argsFp,
      output: payload,
    });
    const second = detector.checkAndRecord({
      sessionKey: 'sess-1',
      toolName: 'list_dir',
      argsFingerprint: argsFp,
      output: payload,
    });

    expect(first.deduplicated).toBe(false);
    expect(second.deduplicated).toBe(true);
    expect(second.estimatedTokensSaved).toBeGreaterThan(50);
    expect(second.output).toContain('repeat #2');
  });

  it('protects repeated error outputs when protectErrors is ON', () => {
    const detector = new DuplicateResultDetector();
    const errPayload = `FAIL src/app.test.ts\n${'AssertionError: expected 1 to be 2\n'.repeat(30)}`;
    const argsFp = fingerprintArgs({ command: 'bun test' });

    detector.checkAndRecord({
      sessionKey: 'sess-err',
      toolName: 'run_shell',
      argsFingerprint: argsFp,
      output: errPayload,
      isError: true,
      protectErrors: true,
    });
    const second = detector.checkAndRecord({
      sessionKey: 'sess-err',
      toolName: 'run_shell',
      argsFingerprint: argsFp,
      output: errPayload,
      isError: true,
      protectErrors: true,
    });

    expect(second.deduplicated).toBe(false);
    expect(second.protectedError).toBe(true);
  });

  it('does not replace outputs when sessionKey is empty or output is tiny', () => {
    const detector = new DuplicateResultDetector();
    const tiny = detector.checkAndRecord({
      sessionKey: 'sess-tiny',
      toolName: 'list_dir',
      argsFingerprint: 'abc',
      output: 'small',
    });
    const noSession = detector.checkAndRecord({
      sessionKey: '',
      toolName: 'list_dir',
      argsFingerprint: 'abc',
      output: 'x'.repeat(1000),
    });
    expect(tiny.deduplicated).toBe(false);
    expect(noSession.deduplicated).toBe(false);
  });
});

describe('Microcompact', () => {
  it('clears outdated bulky tool results beyond keepRecentToolResults while keeping recent N intact', () => {
    const entries = Array.from({ length: 7 }, (_, i) => ({
      id: `t-${i}`,
      toolName: 'read_file',
      output: `content-${i} ` + 'z'.repeat(800),
    }));

    const result = microcompactToolResults(entries, {
      keepRecentToolResults: 5,
      protectRecentErrors: true,
    });

    expect(result.clearedCount).toBe(2);
    expect(result.entries[0].output).toContain('[Microcompact: Cleared outdated read_file output');
    expect(result.entries[2].output).toContain('content-2');
    expect(result.estimatedTokensSaved).toBeGreaterThan(100);
  });

  it('protects errors and write tool results from microcompaction when protectRecentErrors is ON', () => {
    const entries = [
      { id: 'err-0', toolName: 'run_shell', output: 'Error: build failed\n' + 'x'.repeat(700), isError: true },
      { id: 'write-1', toolName: 'write_file', output: 'Wrote file successfully\n' + 'y'.repeat(700) },
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `recent-${i}`,
        toolName: 'read_file',
        output: 'ok'.repeat(300),
      })),
    ];

    const result = microcompactToolResults(entries, {
      keepRecentToolResults: 5,
      protectRecentErrors: true,
    });

    expect(result.clearedCount).toBe(0);
    expect(result.protectedCount).toBe(2);
    expect(result.entries[0].output).toContain('Error: build failed');
  });
});

describe('Automatic compaction policy', () => {
  const enabledAutoCompactSettings = {
    ...DEFAULT_TOKEN_OPTIMIZATION_SETTINGS,
    autoCompactEnabled: true,
  };

  it('is disabled by default so chats never auto-send compaction prompts unless opted in', () => {
    expect(DEFAULT_TOKEN_OPTIMIZATION_SETTINGS.autoCompactEnabled).toBe(false);
    const decision = evaluateAutoCompaction({
      settings: DEFAULT_TOKEN_OPTIMIZATION_SETTINGS,
      tokenUsage: { total_tokens: 90_000, context_tokens: 90_000 },
      contextLimit: 100_000,
      isBusy: false,
      hasNativeCompact: false,
      turnCount: 4,
    });
    expect(decision.shouldCompact).toBe(false);
    expect(decision.reason).toBe('disabled');
  });

  it('triggers native /compact once context crosses threshold after turn completes when enabled', () => {
    const decision = evaluateAutoCompaction({
      settings: enabledAutoCompactSettings,
      tokenUsage: { total_tokens: 80_000, context_tokens: 80_000 },
      contextLimit: 100_000,
      isBusy: false,
      hasNativeCompact: true,
      turnCount: 4,
    });
    expect(decision.shouldCompact).toBe(true);
    expect(decision.reason).toBe('trigger_native');
    expect(decision.usagePercent).toBe(80);
  });

  it('refuses to compact mid-turn, below threshold, or during cooldown', () => {
    const now = 1_000_000;
    const busy = evaluateAutoCompaction({
      settings: enabledAutoCompactSettings,
      tokenUsage: { total_tokens: 90_000, context_tokens: 90_000 },
      contextLimit: 100_000,
      isBusy: true,
      hasNativeCompact: true,
      turnCount: 5,
      nowMs: now,
    });
    const cooldown = evaluateAutoCompaction({
      settings: enabledAutoCompactSettings,
      tokenUsage: { total_tokens: 90_000, context_tokens: 90_000 },
      contextLimit: 100_000,
      isBusy: false,
      hasNativeCompact: true,
      turnCount: 6,
      lastAutoCompactedAtTurn: 5,
      lastAutoCompactedAtMs: now - AUTO_COMPACT_COOLDOWN_MS / 2,
      nowMs: now,
    });
    expect(busy.shouldCompact).toBe(false);
    expect(busy.reason).toBe('busy');
    expect(cooldown.shouldCompact).toBe(false);
    expect(cooldown.reason).toBe('cooldown');
  });

  it('defers aggressive low-threshold compaction when prompt cache hit rate is high', () => {
    const aggressive = { ...enabledAutoCompactSettings, autoCompactThreshold: 55 };
    const deferred = evaluateAutoCompaction({
      settings: aggressive,
      tokenUsage: {
        total_tokens: 65_000,
        context_tokens: 65_000,
        breakdown: { input_tokens: 10_000, cached_read_tokens: 40_000 },
      },
      contextLimit: 100_000,
      isBusy: false,
      hasNativeCompact: true,
      turnCount: 5,
    });
    expect(deferred.shouldCompact).toBe(false);
    expect(deferred.reason).toBe('cache_protection_deferred');
    expect(deferred.cacheRisk).toBe('high');
  });
});

describe('Token savings store', () => {
  beforeEach(() => {
    _resetTokenOptimizationStoreForTests();
  });

  it('tracks Workplace and Organization estimated savings separately and deduplicates event ids', () => {
    recordOptimizationEvent({
      id: 'evt-1',
      scope: 'workplace',
      strategy: 'microcompact',
      conversationId: 'conv-wp',
      originalChars: 4000,
      optimizedChars: 400,
      estimatedTokensSaved: 900,
    });
    // Duplicate id should not double-count
    recordOptimizationEvent({
      id: 'evt-1',
      scope: 'workplace',
      strategy: 'microcompact',
      conversationId: 'conv-wp',
      originalChars: 4000,
      optimizedChars: 400,
      estimatedTokensSaved: 900,
    });
    recordOptimizationEvent({
      id: 'evt-2',
      scope: 'organization',
      strategy: 'smart_limit',
      conversationId: 'conv-org',
      originalChars: 20000,
      optimizedChars: 4000,
      estimatedTokensSaved: 4000,
    });

    const summary = getTokenSavingsSummary();
    expect(summary.totalEvents).toBe(2);
    expect(summary.workplaceEstimatedTokensSaved).toBe(900);
    expect(summary.organizationEstimatedTokensSaved).toBe(4000);
    expect(getEstimatedTokensSavedForConversation('conv-wp')).toBe(900);
  });

  it('updates and persists settings cleanly', () => {
    const next = setTokenOptimizationSettings({ keepRecentToolResults: 8, autoCompactThreshold: 80 });
    expect(next.keepRecentToolResults).toBe(8);
    expect(next.autoCompactThreshold).toBe(80);
  });

  it('ignores legacy inflated char totals for auto_compact in summary', () => {
    recordOptimizationEvent({
      scope: 'workplace',
      strategy: 'auto_compact',
      conversationId: 'conv-compact',
      originalChars: 6_200_000,
      optimizedChars: 0,
      estimatedTokensSaved: 0,
      detail: '82.0% context (native /compact)',
    });
    const summary = getTokenSavingsSummary();
    expect(summary.byStrategy.auto_compact.events).toBe(1);
    expect(summary.byStrategy.auto_compact.originalChars).toBe(0);
    expect(summary.byStrategy.auto_compact.optimizedChars).toBe(0);
    expect(summary.byStrategy.auto_compact.estimatedTokensSaved).toBe(0);
  });
});

describe('RTK gain parsing and delta syncing', () => {
  beforeEach(() => {
    mainTokenOptimizer.resetForTests();
  });

  it('parses rtk gain --format json output accurately', () => {
    const parsed = parseRtkGainOutput(
      JSON.stringify({
        summary: {
          total_commands: 14195,
          total_input: 19672053,
          total_output: 18859619,
          total_saved: 813272,
        },
      })
    );
    expect(parsed).toEqual({
      totalCommands: 14195,
      totalInputTokens: 19672053,
      totalOutputTokens: 18859619,
      totalSavedTokens: 813272,
    });
  });

  it('falls back to plain-text rtk gain parsing and returns null for invalid output', () => {
    const parsed = parseRtkGainOutput(
      'Total commands: 120\nInput tokens: 2.5M\nOutput tokens: 2.0M\nTokens saved: 500.0K (20.0%)'
    );
    expect(parsed).toEqual({
      totalCommands: 120,
      totalInputTokens: 2_500_000,
      totalOutputTokens: 2_000_000,
      totalSavedTokens: 500_000,
    });
    expect(parseRtkGainOutput('not valid rtk output')).toBeNull();
  });

  it('baselines first snapshot, emits exact deltas without double-counting, and resets on counter drop', () => {
    const first = mainTokenOptimizer.syncRtkGain({
      totalCommands: 100,
      totalInputTokens: 10_000,
      totalOutputTokens: 8_000,
      totalSavedTokens: 2_000,
    });
    expect(first).toBeNull();

    const second = mainTokenOptimizer.syncRtkGain({
      totalCommands: 105,
      totalInputTokens: 12_000,
      totalOutputTokens: 9_500,
      totalSavedTokens: 2_500,
    });
    expect(second).not.toBeNull();
    expect(second?.strategy).toBe('rtk_filter');
    expect(second?.estimatedTokensSaved).toBe(500);
    expect(second?.originalChars).toBe(8_000);
    expect(second?.optimizedChars).toBe(6_000);

    // Identical replay should not double-count
    const replay = mainTokenOptimizer.syncRtkGain({
      totalCommands: 105,
      totalInputTokens: 12_000,
      totalOutputTokens: 9_500,
      totalSavedTokens: 2_500,
    });
    expect(replay).toBeNull();

    // Reset/drop re-baselines silently
    const reset = mainTokenOptimizer.syncRtkGain({
      totalCommands: 2,
      totalInputTokens: 500,
      totalOutputTokens: 300,
      totalSavedTokens: 200,
    });
    expect(reset).toBeNull();
  });

  it('deduplicates repeated tool payloads across mainTokenOptimizer.optimizeToolPayload', () => {
    const payload = 'duplicate-entry-'.repeat(80);
    const first = mainTokenOptimizer.optimizeToolPayload({
      toolName: 'read_file',
      args: { path: '/src/index.ts' },
      result: payload,
      scope: 'workplace',
      sessionKey: 'wp-session-1',
    });
    const second = mainTokenOptimizer.optimizeToolPayload({
      toolName: 'read_file',
      args: { path: '/src/index.ts' },
      result: payload,
      scope: 'workplace',
      sessionKey: 'wp-session-1',
    });
    expect(first.optimized).toBe(false);
    expect(second.optimized).toBe(true);
    expect(second.estimatedTokensSaved).toBeGreaterThan(50);
    expect(String(second.result)).toContain('Identical read_file result already in context');
  });
});
