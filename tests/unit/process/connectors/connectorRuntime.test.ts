/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';
import {
  CIRCUIT_BACKOFF_TIERS_MS,
  ConnectorRuntime,
  createConnectorHttpError,
} from '@process/services/connectors/connectorRuntime';

describe('ConnectorRuntime circuit breakers, quota guardrails & stale-while-revalidate', () => {
  let db: ISqliteDriver;
  let runtime: ConnectorRuntime;

  beforeEach(() => {
    db = createInMemoryTestDb();
    runtime = new ConnectorRuntime({ driver: db });
  });

  afterEach(() => {
    db.close();
  });

  it('transitions immediately to AUTH_REQUIRED on HTTP 401/403 and preserves last valid cached snapshot', async () => {
    const t0 = Date.parse('2026-12-25T08:00:00Z');
    // Seed valid snapshot
    const initial = await runtime.executeWithCache(
      {
        connectorId: 'ig-main',
        connectorType: 'instagram',
        entityKey: 'account:summary',
        now: t0,
      },
      async () => ({ followers: 14_200, views30d: 92_500 })
    );
    expect(initial.sourceStatus).toBe('live');
    expect(initial.data).toEqual({ followers: 14_200, views30d: 92_500 });

    // Upstream returns 401 expired token
    const failed = await runtime.executeWithCache<{ followers: number; views30d: number }>(
      {
        connectorId: 'ig-main',
        connectorType: 'instagram',
        entityKey: 'account:summary',
        now: t0 + 60_000,
      },
      async () => {
        throw createConnectorHttpError('OAuth token expired', { httpStatus: 401 });
      }
    );
    expect(failed.circuitState).toBe('AUTH_REQUIRED');
    expect(failed.sourceStatus).toBe('auth_required');
    expect(failed.fromCache).toBe(true);
    // Cached metrics MUST NOT be overwritten with zeros
    expect(failed.data).toEqual({ followers: 14_200, views30d: 92_500 });

    // Subsequent calls are blocked without hitting network until markReauthenticated
    const fetcher = vi.fn(async () => ({ followers: 14_300, views30d: 93_000 }));
    const blocked = await runtime.executeWithCache(
      {
        connectorId: 'ig-main',
        connectorType: 'instagram',
        entityKey: 'account:summary',
        now: t0 + 120_000,
      },
      fetcher
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(blocked.circuitState).toBe('AUTH_REQUIRED');
    expect(blocked.data).toEqual({ followers: 14_200, views30d: 92_500 });

    // After re-auth, circuit resets to CLOSED and fetches live data
    runtime.markReauthenticated('ig-main', t0 + 180_000);
    const recovered = await runtime.executeWithCache(
      {
        connectorId: 'ig-main',
        connectorType: 'instagram',
        entityKey: 'account:summary',
        now: t0 + 180_000,
      },
      fetcher
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(recovered.sourceStatus).toBe('live');
    expect(recovered.data).toEqual({ followers: 14_300, views30d: 93_000 });
  });

  it('respects HTTP 429 Retry-After header and opens circuit for the requested cooldown', async () => {
    const t0 = Date.parse('2026-12-25T09:00:00Z');
    const res = await runtime.executeWithCache<{ ok: boolean }>(
      {
        connectorId: 'gh-main',
        connectorType: 'github',
        entityKey: 'repos',
        now: t0,
      },
      async () => {
        throw createConnectorHttpError('Rate limit exceeded', { httpStatus: 429, retryAfter: '120' });
      }
    );
    expect(res.circuitState).toBe('OPEN');
    const state = runtime.getState('gh-main')!;
    expect(state.cooldownUntil).toBe(t0 + 120_000);

    // Blocked at +60s, allowed as HALF_OPEN probe at +120s
    expect(runtime.canCall('gh-main', { now: t0 + 60_000 }).allowed).toBe(false);
    const probeGate = runtime.canCall('gh-main', { now: t0 + 120_000 });
    expect(probeGate.allowed).toBe(true);
    expect(probeGate.circuitState).toBe('HALF_OPEN');
  });

  it('trips OPEN after 3 consecutive 5xx failures with 15m/30m/60m backoff, probes HALF_OPEN, and recovers to CLOSED', async () => {
    const t0 = Date.parse('2026-12-25T10:00:00Z');
    const err503 = () => {
      throw createConnectorHttpError('Service Unavailable', { httpStatus: 503 });
    };

    // Failure 1 & 2 keep circuit CLOSED
    await runtime.executeWithCache(
      { connectorId: 'yt-ch1', connectorType: 'youtube', entityKey: 'stats', now: t0 },
      async () => err503()
    );
    expect(runtime.getState('yt-ch1')?.circuitState).toBe('CLOSED');
    await runtime.executeWithCache(
      { connectorId: 'yt-ch1', connectorType: 'youtube', entityKey: 'stats', now: t0 + 1000 },
      async () => err503()
    );
    expect(runtime.getState('yt-ch1')?.circuitState).toBe('CLOSED');

    // Failure 3 trips OPEN with 15m cooldown (tier 0)
    await runtime.executeWithCache(
      { connectorId: 'yt-ch1', connectorType: 'youtube', entityKey: 'stats', now: t0 + 2000 },
      async () => err503()
    );
    const open1 = runtime.getState('yt-ch1')!;
    expect(open1.circuitState).toBe('OPEN');
    expect(open1.cooldownUntil).toBe(t0 + 2000 + CIRCUIT_BACKOFF_TIERS_MS[0]);

    // After 15m, HALF_OPEN probe fails -> escalates to 30m (tier 1)
    const tProbe1 = open1.cooldownUntil!;
    await runtime.executeWithCache(
      { connectorId: 'yt-ch1', connectorType: 'youtube', entityKey: 'stats', now: tProbe1 },
      async () => err503()
    );
    const open2 = runtime.getState('yt-ch1')!;
    expect(open2.circuitState).toBe('OPEN');
    expect(open2.cooldownUntil).toBe(tProbe1 + CIRCUIT_BACKOFF_TIERS_MS[1]);

    // After 30m, HALF_OPEN probe succeeds -> recovers to CLOSED
    const tProbe2 = open2.cooldownUntil!;
    const okRes = await runtime.executeWithCache(
      { connectorId: 'yt-ch1', connectorType: 'youtube', entityKey: 'stats', now: tProbe2 },
      async () => ({ views: 50_000 })
    );
    expect(okRes.circuitState).toBe('CLOSED');
    expect(okRes.sourceStatus).toBe('live');
    expect(runtime.getState('yt-ch1')?.consecutiveFailures).toBe(0);
  });

  it('enforces YouTube 80% daily quota soft ceiling for background polling while reserving 20% for interactive calls', async () => {
    const t0 = Date.parse('2026-12-25T11:00:00Z');
    // Consume 8,000 of 10,000 units (80%)
    const first = await runtime.executeWithCache(
      {
        connectorId: 'yt-main',
        connectorType: 'youtube',
        entityKey: 'videos',
        quotaCost: 8_000,
        isBackground: true,
        now: t0,
      },
      async () => ({ count: 42 })
    );
    expect(first.sourceStatus).toBe('live');

    // Next background poll is blocked at 80% ceiling and serves cached snapshot
    const bgFetcher = vi.fn(async () => ({ count: 43 }));
    const bgRes = await runtime.executeWithCache(
      {
        connectorId: 'yt-main',
        connectorType: 'youtube',
        entityKey: 'videos',
        quotaCost: 1,
        isBackground: true,
        now: t0 + 5_000,
      },
      bgFetcher
    );
    expect(bgFetcher).not.toHaveBeenCalled();
    expect(bgRes.fromCache).toBe(true);
    expect(bgRes.data).toEqual({ count: 42 });
    expect(bgRes.lastError).toContain('Daily quota guardrail reached');

    // Interactive user request can still use the reserved 20%
    const interactiveRes = await runtime.executeWithCache(
      {
        connectorId: 'yt-main',
        connectorType: 'youtube',
        entityKey: 'videos',
        quotaCost: 500,
        isBackground: false,
        now: t0 + 10_000,
      },
      bgFetcher
    );
    expect(bgFetcher).toHaveBeenCalledTimes(1);
    expect(interactiveRes.sourceStatus).toBe('live');
    expect(interactiveRes.data).toEqual({ count: 43 });
  });

  it('getCachedSnapshot returns non-blocking staleAgeMs and never blocks on network', () => {
    const t0 = Date.parse('2026-12-25T06:00:00Z');
    runtime.recordSuccess({
      connectorId: 'sheets-gym',
      connectorType: 'google_sheets',
      entityKey: 'workouts',
      data: { sets: 18 },
      freshTtlMs: 30 * 60 * 1000,
      now: t0,
    });

    const fresh = runtime.getCachedSnapshot<{ sets: number }>('sheets-gym', 'workouts', t0 + 10 * 60 * 1000);
    expect(fresh.sourceStatus).toBe('live');
    expect(fresh.staleAgeMs).toBe(10 * 60 * 1000);
    expect(fresh.data).toEqual({ sets: 18 });

    const stale = runtime.getCachedSnapshot<{ sets: number }>('sheets-gym', 'workouts', t0 + 45 * 60 * 1000);
    expect(stale.sourceStatus).toBe('stale');
    expect(stale.staleAgeMs).toBe(45 * 60 * 1000);
    expect(stale.data).toEqual({ sets: 18 });
  });
});
