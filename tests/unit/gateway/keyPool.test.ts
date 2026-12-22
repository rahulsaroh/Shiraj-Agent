import { afterEach, describe, expect, it, vi } from 'vitest';
import { KeyPool } from '@process/services/gateway/keyPool';

afterEach(() => vi.useRealTimers());

describe('API key fallback', () => {
  it.each([401, 402, 429])('switches on HTTP %s and keeps the working key for the next request', async (status) => {
    const pool = new KeyPool();
    const send = vi.fn(async (key: string) => new Response(key, { status: key === 'first' ? status : 200 }));
    await pool.execute('account', 'first\nsecond', send);
    const next = await pool.execute('account', 'first\nsecond', send);
    expect(await next.text()).toBe('second');
    expect(send.mock.calls.map(([key]) => key)).toEqual(['first', 'second', 'second']);
  });

  it('tries every distinct key even when there are more than three', async () => {
    const pool = new KeyPool();
    const send = vi.fn(async (key: string) => new Response('', { status: key === 'fourth' ? 200 : 402 }));
    await pool.execute('account', ' first,second\r\nsecond third\tfourth ', send);
    expect(send.mock.calls.map(([key]) => key)).toEqual(['first', 'second', 'third', 'fourth']);
  });

  it('moves through keys as successive calls exhaust them', async () => {
    const pool = new KeyPool();
    const exhausted = new Set<string>();
    const send = vi.fn(async (key: string) => new Response(key, { status: exhausted.has(key) ? 429 : 200 }));
    const credentials = 'first second,third';
    expect(await (await pool.execute('account', credentials, send)).text()).toBe('first');
    exhausted.add('first');
    expect(await (await pool.execute('account', credentials, send)).text()).toBe('second');
    exhausted.add('second');
    expect(await (await pool.execute('account', credentials, send)).text()).toBe('third');
    expect(send.mock.calls.map(([key]) => key)).toEqual(['first', 'first', 'second', 'second', 'third']);
  });

  it('returns the final failure and avoids retrying exhausted keys until recovery', async () => {
    const pool = new KeyPool();
    const send = vi.fn(async () => new Response('exhausted', { status: 402 }));
    expect((await pool.execute('account', 'a,b', send)).status).toBe(402);
    expect((await pool.execute('account', 'a,b', send)).status).toBe(429);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each(['30', new Date(Date.now() + 30_000).toUTCString()])('honors Retry-After %s', async (retryAfter) => {
    vi.useFakeTimers();
    const pool = new KeyPool();
    const send = vi.fn(async () => new Response('', { status: 429, headers: { 'retry-after': retryAfter } }));
    await pool.execute('account', 'a,b', send);
    await pool.execute('account', 'a,b', send);
    expect(send).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(31_000);
    await pool.execute('account', 'a,b', send);
    expect(send).toHaveBeenCalledTimes(4);
  });

  it.each([
    [403, 'quota_exceeded'],
    [503, 'provider cooldown'],
  ] as const)('rotates on an explicit HTTP %s credential limit', async (status, message) => {
    const pool = new KeyPool();
    const send = vi.fn(
      async (key: string) =>
        new Response(key === 'first' ? JSON.stringify({ error: { message } }) : key, {
          status: key === 'first' ? status : 200,
        })
    );
    expect(await (await pool.execute('account', 'first second', send)).text()).toBe('second');
    expect(send.mock.calls.map(([key]) => key)).toEqual(['first', 'second']);
  });

  it('does not rotate on malformed requests or moderation failures', async () => {
    const pool = new KeyPool();
    const send = vi.fn(async () => new Response('invalid', { status: 403 }));
    expect((await pool.execute('account', 'a,b', send)).status).toBe(403);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not replay a request when a network error leaves its outcome uncertain', async () => {
    const pool = new KeyPool();
    const send = vi.fn(async () => {
      throw new Error('disconnected');
    });
    await expect(pool.execute('account', 'a,b', send)).rejects.toThrow('disconnected');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('keeps providers isolated and resets cooldowns when credentials change', async () => {
    const pool = new KeyPool();
    const send = vi.fn(async () => new Response('', { status: 401 }));
    await pool.execute('one', 'a,b', send);
    await pool.execute('two', 'a,b', send);
    await pool.execute('one', 'a,c', send);
    expect(send.mock.calls).toHaveLength(6);
  });

  it('allows a manual reset after replenishing credits', async () => {
    const pool = new KeyPool();
    const send = vi.fn(async () => new Response('', { status: 402 }));
    await pool.execute('one', 'a,b', send);
    pool.reset('one');
    await pool.execute('one', 'a,b', send);
    expect(send).toHaveBeenCalledTimes(4);
  });
});
