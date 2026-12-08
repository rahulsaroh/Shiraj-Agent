type KeyPoolState = {
  keys: string[];
  current: number;
  cooldowns: Map<string, number>;
};

/** Retries account credentials before a response is streamed to the caller. */
export class KeyPool {
  private pools = new Map<string, KeyPoolState>();

  /** Clear cooldowns after credentials are edited or the user requests a reset. */
  reset(accountId: string): void {
    this.pools.delete(accountId);
  }

  /** Try available credentials in order, retaining the successful key for later requests. */
  async execute(
    accountId: string,
    credentials: string,
    operation: (key: string) => Promise<Response>
  ): Promise<Response> {
    const keys = [
      ...new Set(
        credentials
          .split(/[,\n]/)
          .map((key) => key.trim())
          .filter(Boolean)
      ),
    ];
    // Local servers may intentionally accept no credential.
    if (keys.length === 0) keys.push('');
    let pool = this.pools.get(accountId);
    if (!pool || pool.keys.join('\n') !== keys.join('\n')) {
      pool = { keys, current: 0, cooldowns: new Map() };
      this.pools.set(accountId, pool);
    }

    const candidates = keys
      .map((_, offset) => (pool.current + offset) % keys.length)
      .filter((index) => (pool.cooldowns.get(keys[index]) ?? 0) <= Date.now());

    if (candidates.length === 0) {
      return Response.json({ error: { message: 'All API keys are cooling down', code: 429 } }, { status: 429 });
    }

    for (const [attempt, index] of candidates.entries()) {
      // Only retry HTTP credential/quota failures; never replay a stream or an uncertain network failure.
      // oxlint-disable-next-line eslint/no-await-in-loop
      const response = await operation(keys[index]);
      if (![401, 402, 429].includes(response.status)) {
        if (response.ok) pool.current = index;
        return response;
      }

      const retryAfter = response.headers.get('retry-after');
      const seconds = retryAfter === null ? NaN : Number(retryAfter);
      const until = Number.isFinite(seconds)
        ? Date.now() + Math.max(1, seconds) * 1000
        : retryAfter && Number.isFinite(Date.parse(retryAfter))
          ? Math.max(Date.now() + 1000, Date.parse(retryAfter))
          : Date.now() + 90_000;
      pool.cooldowns.set(keys[index], until);

      if (attempt === candidates.length - 1) return response;
      // Release unsuccessful response bodies before trying another credential.
      // oxlint-disable-next-line eslint/no-await-in-loop
      await response.body?.cancel();
    }

    throw new Error('No API key available');
  }
}
