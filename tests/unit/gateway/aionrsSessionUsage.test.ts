/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  computeAionrsUsageDelta,
  normalizeAionrsStateUsage,
  readAionrsSessionUsage,
} from '@process/backend/aionrsSessionUsage';

describe('aionrsSessionUsage', () => {
  let tempDataDir: string;

  beforeEach(() => {
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aionrs-usage-test-'));
  });

  afterEach(() => {
    try {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  });

  it('normalizes OpenAI-compatible usage (Kilo / OmniRoute) without double-counting cached reads', () => {
    const snapshot = normalizeAionrsStateUsage(
      {
        id: '1ad87edb',
        provider: 'openai',
        model: 'kilo-auto/free',
        total_usage: {
          input_tokens: 1_944_478,
          output_tokens: 29_885,
          cache_creation_tokens: 0,
          cache_read_tokens: 1_299_600,
        },
        context_state: {
          context_usage: 38_374,
          source: 'provider_exact',
        },
      },
      '1ad87edb'
    );

    expect(snapshot).not.toBeNull();
    expect(snapshot?.provider).toBe('openai');
    expect(snapshot?.model).toBe('kilo-auto/free');
    expect(snapshot?.usage.total_tokens).toBe(1_974_363);
    expect(snapshot?.usage.context_tokens).toBe(38_374);
    expect(snapshot?.usage.breakdown).toEqual({
      input_tokens: 644_878,
      output_tokens: 29_885,
      cached_read_tokens: 1_299_600,
    });
  });

  it('preserves Anthropic native uncached input_tokens separately from cache tokens', () => {
    const snapshot = normalizeAionrsStateUsage(
      {
        id: 'ant-1',
        provider: 'anthropic',
        model: 'claude-sonnet-4-5',
        total_usage: {
          input_tokens: 10_000,
          output_tokens: 2_500,
          cache_creation_tokens: 4_000,
          cache_read_tokens: 50_000,
        },
        context_state: {
          context_usage: 64_000,
          source: 'provider_exact',
        },
      },
      'ant-1'
    );

    expect(snapshot?.usage.total_tokens).toBe(66_500);
    expect(snapshot?.usage.breakdown).toEqual({
      input_tokens: 10_000,
      output_tokens: 2_500,
      cached_read_tokens: 50_000,
      cached_write_tokens: 4_000,
    });
  });

  it('returns null for unused local_projected sessions with zero token usage', () => {
    const snapshot = normalizeAionrsStateUsage(
      {
        id: 'empty-1',
        provider: 'openai',
        model: 'gpt-5',
        total_usage: {
          input_tokens: 0,
          output_tokens: 0,
          cache_creation_tokens: 0,
          cache_read_tokens: 0,
        },
        context_state: {
          context_usage: 4_650,
          source: 'local_projected',
        },
      },
      'empty-1'
    );

    expect(snapshot).toBeNull();
  });

  it('computes per-turn usage deltas cleanly', () => {
    const baseline = {
      total_tokens: 12_000,
      context_tokens: 11_000,
      breakdown: {
        input_tokens: 6_000,
        output_tokens: 1_000,
        cached_read_tokens: 5_000,
      },
    };
    const current = {
      total_tokens: 30_500,
      context_tokens: 18_500,
      breakdown: {
        input_tokens: 10_000,
        output_tokens: 2_500,
        cached_read_tokens: 18_000,
      },
    };

    const delta = computeAionrsUsageDelta(current, baseline);
    expect(delta).toEqual({
      total_tokens: 18_500,
      context_tokens: 18_500,
      breakdown: {
        input_tokens: 4_000,
        output_tokens: 1_500,
        cached_read_tokens: 13_000,
      },
    });
  });

  it('reads state.json from disk, resolves combo models, and rejects unsafe conversation IDs', async () => {
    const sessionDir = path.join(tempDataDir, 'aionrs-sessions', 'sessions', 'conv-kilo-1');
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.writeFileSync(
      path.join(sessionDir, 'state.json'),
      JSON.stringify({
        id: 'conv-kilo-1',
        provider: 'openai',
        model: 'Kilo',
        total_usage: {
          input_tokens: 25_000,
          output_tokens: 1_200,
          cache_creation_tokens: 0,
          cache_read_tokens: 10_000,
        },
        context_state: {
          context_usage: 14_000,
          source: 'provider_exact',
        },
      }),
      'utf-8'
    );

    const snapshot = await readAionrsSessionUsage('conv-kilo-1', {
      dataDir: tempDataDir,
      resolveModel: (m) => (m === 'Kilo' ? 'kilo-auto/free' : undefined),
    });

    expect(snapshot?.model).toBe('Kilo');
    expect(snapshot?.resolvedModel).toBe('kilo-auto/free');
    expect(snapshot?.usage.total_tokens).toBe(26_200);
    expect(snapshot?.usage.breakdown).toEqual({
      input_tokens: 15_000,
      output_tokens: 1_200,
      cached_read_tokens: 10_000,
    });

    // Reject path traversal
    expect(await readAionrsSessionUsage('../escape', { dataDir: tempDataDir })).toBeNull();
    // Missing session
    expect(await readAionrsSessionUsage('non-existent', { dataDir: tempDataDir })).toBeNull();
  });
});
