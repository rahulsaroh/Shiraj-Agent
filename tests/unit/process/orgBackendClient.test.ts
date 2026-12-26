/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_BACKEND_FETCH_TIMEOUT_MS,
  orgBackendFetch,
  orgBackendJson,
  setOrgBackendPortProviderForTests,
} from '@/process/services/org/orgBackendClient';

describe('orgBackendClient', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    setOrgBackendPortProviderForTests(() => 13400);
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    setOrgBackendPortProviderForTests(null);
    vi.unstubAllGlobals();
  });

  it('attaches a default timeout signal when caller passes no signal', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await orgBackendFetch('/api/health');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(DEFAULT_BACKEND_FETCH_TIMEOUT_MS).toBeGreaterThanOrEqual(30_000);
  });

  it('preserves caller-provided AbortSignal', async () => {
    const controller = new AbortController();
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await orgBackendFetch('/api/health', { signal: controller.signal });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.signal).toBe(controller.signal);
  });

  it('never retries 4xx POST responses even when retryPost is true', async () => {
    fetchMock.mockResolvedValue(new Response('bad request', { status: 400 }));
    await expect(orgBackendJson('/api/teams/t1/messages', { method: 'POST', retryPost: true })).rejects.toThrow(/400/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries POST once on 503 when retryPost is true', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { ok: true } }), { status: 200 }));

    const result = await orgBackendJson<{ ok: boolean }>('/api/teams/t1/messages', {
      method: 'POST',
      retryPost: true,
    });
    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries POST once on network error when retryPost is true', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { ok: true } }), { status: 200 }));

    const result = await orgBackendJson<{ ok: boolean }>('/api/teams/t1/messages', {
      method: 'POST',
      retryPost: true,
    });
    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
