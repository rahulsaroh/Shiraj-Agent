/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect } from 'vitest';
import {
  OrgMobilePushService,
  isValidExpoPushToken,
  buildExpoPushMessages,
  type MobilePushTokenRecord,
  type MobilePushTokenStore,
} from '../../../packages/desktop/src/process/services/org/orgMobilePush';

function memoryStore(
  initial: MobilePushTokenRecord[] = []
): MobilePushTokenStore & { records: MobilePushTokenRecord[] } {
  const store = {
    records: [...initial],
    async load() {
      return [...store.records];
    },
    async save(records: MobilePushTokenRecord[]) {
      store.records = [...records];
      return true;
    },
  };
  return store;
}

const TOKEN_A = 'ExponentPushToken[aaaaaaaaaaaaaaaa]';
const TOKEN_B = 'ExpoPushToken[bbbbbbbbbbbbbbbb]';

describe('isValidExpoPushToken', () => {
  it('accepts well-formed Expo tokens', () => {
    expect(isValidExpoPushToken(TOKEN_A)).toBe(true);
    expect(isValidExpoPushToken(TOKEN_B)).toBe(true);
  });

  it('rejects malformed tokens', () => {
    expect(isValidExpoPushToken('')).toBe(false);
    expect(isValidExpoPushToken('not-a-token')).toBe(false);
    expect(isValidExpoPushToken('ExponentPushToken[]')).toBe(false);
    expect(isValidExpoPushToken('ExponentPushToken[short]')).toBe(false);
    expect(isValidExpoPushToken(`ExponentPushToken[${'a'.repeat(600)}]`)).toBe(false);
    expect(isValidExpoPushToken(123)).toBe(false);
    expect(isValidExpoPushToken(undefined)).toBe(false);
    expect(isValidExpoPushToken(null)).toBe(false);
  });
});

describe('OrgMobilePushService token store', () => {
  it('registers, dedupes and revokes tokens', async () => {
    const store = memoryStore();
    const svc = new OrgMobilePushService({ store, now: () => 1000 });

    expect(await svc.registerToken(TOKEN_A, 'ios')).toBe(true);
    expect(await svc.registerToken(TOKEN_A, 'ios')).toBe(true);
    expect(await svc.registerToken(TOKEN_B, 'android')).toBe(true);
    expect(await svc.registerToken('bogus')).toBe(false);

    const tokens = await svc.listTokens();
    expect(tokens.map((t) => t.token)).toEqual([TOKEN_A, TOKEN_B]);

    expect(await svc.revokeToken(TOKEN_A)).toBe(true);
    expect((await svc.listTokens()).map((t) => t.token)).toEqual([TOKEN_B]);
  });

  it('caps stored tokens at 10', async () => {
    const store = memoryStore();
    const svc = new OrgMobilePushService({ store });
    for (let i = 0; i < 12; i++) {
      await svc.registerToken(`ExponentPushToken[tokennumber${i}]`);
    }
    expect((await svc.listTokens()).length).toBe(10);
  });
});

describe('buildExpoPushMessages', () => {
  it('builds one message per valid token and truncates long bodies', () => {
    const messages = buildExpoPushMessages(
      [
        { token: TOKEN_A, updatedAt: 1 },
        { token: 'invalid', updatedAt: 1 },
      ],
      'Title',
      'x'.repeat(600),
      { type: 'task_failed' }
    );
    expect(messages.length).toBe(1);
    expect(messages[0].to).toBe(TOKEN_A);
    expect(messages[0].title).toBe('Title');
    expect(messages[0].body.length).toBeLessThanOrEqual(500);
    expect(messages[0].data).toEqual({ type: 'task_failed' });
  });
});

describe('OrgMobilePushService send', () => {
  it('returns 0 without calling fetch when no tokens are registered', async () => {
    let fetchCalls = 0;
    const svc = new OrgMobilePushService({
      store: memoryStore(),
      fetchFn: async () => {
        fetchCalls++;
        return { ok: true, json: async () => ({ data: [] }) };
      },
    });
    expect(await svc.send('T', 'B')).toBe(0);
    expect(fetchCalls).toBe(0);
  });

  it('prunes DeviceNotRegistered tokens', async () => {
    const store = memoryStore([
      { token: TOKEN_A, updatedAt: 1 },
      { token: TOKEN_B, updatedAt: 1 },
    ]);
    const svc = new OrgMobilePushService({
      store,
      fetchFn: async (_url, init) => {
        const messages = JSON.parse(init.body) as Array<{ to: string }>;
        expect(messages.length).toBe(2);
        return {
          ok: true,
          json: async () => ({
            data: [{ status: 'ok' }, { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }],
          }),
        };
      },
    });

    const sent = await svc.send('T', 'B');
    expect(sent).toBe(1);
    expect((await svc.listTokens()).map((t) => t.token)).toEqual([TOKEN_A]);
  });

  it('swallows fetch failures and returns 0', async () => {
    const svc = new OrgMobilePushService({
      store: memoryStore([{ token: TOKEN_A, updatedAt: 1 }]),
      fetchFn: async () => {
        throw new Error('network down');
      },
    });
    expect(await svc.send('T', 'B')).toBe(0);
  });

  it('immediate device revocation: a revoked token is excluded from the next send', async () => {
    const store = memoryStore([
      { token: TOKEN_A, updatedAt: 1 },
      { token: TOKEN_B, updatedAt: 1 },
    ]);
    let lastBody: unknown;
    const svc = new OrgMobilePushService({
      store,
      fetchFn: async (_url, init) => {
        lastBody = JSON.parse(init.body);
        return { ok: true, json: async () => ({ data: [{ status: 'ok' }, { status: 'ok' }] }) };
      },
    });

    await svc.revokeToken(TOKEN_A);
    const sent = await svc.send('T', 'B');

    const messages = lastBody as Array<{ to: string }>;
    expect(sent).toBe(1);
    expect(messages.map((m) => m.to)).toEqual([TOKEN_B]);
  });

  it('notifyApprovalRequest includes project context', async () => {
    const store = memoryStore([{ token: TOKEN_A, updatedAt: 1 }]);
    let body: unknown;
    const svc = new OrgMobilePushService({
      store,
      fetchFn: async (_url, init) => {
        body = JSON.parse(init.body);
        return { ok: true, json: async () => ({ data: [{ status: 'ok' }] }) };
      },
    });

    await svc.notifyApprovalRequest({
      projectId: 'proj-1',
      kind: 'shell',
      reason: 'Run command',
      requestId: 'req-1',
    });

    const messages = body as Array<{ title: string; body: string; data: Record<string, unknown> }>;
    expect(messages[0].title).toBe('Approval Requested');
    expect(messages[0].body).toContain('proj-1');
    expect(messages[0].data).toMatchObject({ type: 'approval_request', requestId: 'req-1' });
  });
});
