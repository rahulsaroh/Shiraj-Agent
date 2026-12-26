/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';

let testDir: string;
let encryptionAvailable = true;
const appListeners = new Map<string, Array<() => void>>();

vi.mock('electron', () => ({
  app: {
    getPath: (_name: string) => testDir,
    on: (event: string, listener: () => void) => {
      const list = appListeners.get(event) ?? [];
      list.push(listener);
      appListeners.set(event, list);
    },
  },
  safeStorage: {
    isEncryptionAvailable: () => encryptionAvailable,
    encryptString: (value: string) => Buffer.from(`MOCK_ENC:${value}`, 'utf-8'),
    decryptString: (buf: Buffer) => {
      const text = buf.toString('utf-8');
      if (!text.startsWith('MOCK_ENC:')) {
        throw new Error('Invalid mock ciphertext');
      }
      return text.slice('MOCK_ENC:'.length);
    },
  },
  BrowserWindow: {
    getAllWindows: () => [],
  },
  ipcMain: {
    handle: vi.fn(),
  },
}));

import { GatewayStore } from '@process/services/gateway/gatewayStore';
import { QuotaMonitor } from '@process/services/gateway/quotaMonitor';
import { ComboRouter } from '@process/services/gateway/comboRouter';
import { GatewayServer } from '@process/services/gateway/gatewayServer';
import type { GatewayAccount, GatewayCombo } from '@/common/types/gateway/gatewayTypes';

function makeAccount(overrides: Partial<GatewayAccount> = {}): GatewayAccount {
  return {
    id: 'acc-1',
    name: 'Test Account',
    platform: 'openai',
    baseUrl: 'https://api.example.com/v1',
    apiKey: 'sk-test-secret-key',
    models: ['gpt-test'],
    enabled: true,
    status: 'active',
    ...overrides,
  };
}

describe('GatewayServer hardening', () => {
  let store: GatewayStore;
  let router: ComboRouter;
  let server: GatewayServer | null;

  beforeEach(() => {
    testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-harden-'));
    encryptionAvailable = true;
    appListeners.clear();
    store = new GatewayStore();
    router = new ComboRouter(store, new QuotaMonitor(store));
    server = null;
  });

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = null;
    }
    vi.restoreAllMocks();
    try {
      fs.rmSync(testDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  });

  it('rejects disallowed Origin headers with 403 and never emits wildcard CORS', async () => {
    server = new GatewayServer(store, router, { allowedOrigins: ['http://localhost:5173'] });
    const port = await server.start(0);

    const evilRes = await fetch(`http://127.0.0.1:${port}/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(evilRes.status).toBe(403);
    expect(evilRes.headers.get('access-control-allow-origin')).toBeNull();

    const cliRes = await fetch(`http://127.0.0.1:${port}/health`);
    expect(cliRes.status).toBe(200);
    expect(cliRes.headers.get('access-control-allow-origin')).toBeNull();

    const allowedRes = await fetch(`http://127.0.0.1:${port}/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(allowedRes.headers.get('vary')).toBe('Origin');
  });

  it('rejects oversized POST bodies with 413', async () => {
    server = new GatewayServer(store, router, { maxBodyBytes: 64 });
    const port = await server.start(0);

    const largePayload = JSON.stringify({ model: 'gpt-test', messages: [{ role: 'user', content: 'x'.repeat(200) }] });
    const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: largePayload,
    });
    expect(res.status).toBe(413);
    const json = (await res.json()) as { error?: { type?: string } };
    expect(json.error?.type).toBe('payload_too_large');
  });

  it('emits an SSE error event and still logs execution on mid-stream failure', async () => {
    store.saveAccount(makeAccount());
    server = new GatewayServer(store, router, { streamIdleTimeoutMs: 5000 });
    const port = await server.start(0);

    const encoder = new TextEncoder();
    const failingStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"id":"1","choices":[{"delta":{"content":"hello"}}]}\n\n'));
      },
      pull(controller) {
        controller.error(new Error('upstream connection reset'));
      },
    });

    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).startsWith(`http://127.0.0.1:${port}`)) {
        return realFetch(url, init);
      }
      return new Response(failingStream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-test',
        stream: true,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });

    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('"content":"hello"');
    expect(text).toContain('"type":"stream_error"');
    expect(text).toContain('upstream connection reset');

    const logs = store.getLogs().logs;
    expect(logs).toHaveLength(1);
    expect(logs[0].status).toBe('failed');
    expect(logs[0].statusCode).toBe(500);
  });

  it('aborts upstream and cancels reader when the client disconnects mid-stream', async () => {
    store.saveAccount(makeAccount());
    server = new GatewayServer(store, router, { streamIdleTimeoutMs: 5000 });
    const port = await server.start(0);

    let readerCancelled = false;
    let upstreamAborted = false;
    const encoder = new TextEncoder();

    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (_url, init) => {
      init?.signal?.addEventListener('abort', () => {
        upstreamAborted = true;
      });
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"id":"1","choices":[{"delta":{"content":"part1"}}]}\n\n'));
        },
        cancel() {
          readerCancelled = true;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    await new Promise<void>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/v1/chat/completions',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        },
        (res) => {
          res.once('data', () => {
            res.destroy();
            req.destroy();
            setTimeout(resolve, 100);
          });
        }
      );
      req.on('error', () => {
        // Expected after destroying client socket
      });
      req.setTimeout(3000, () => reject(new Error('Test request timed out')));
      req.write(JSON.stringify({ model: 'gpt-test', stream: true, messages: [{ role: 'user', content: 'stream' }] }));
      req.end();
    });

    expect(upstreamAborted).toBe(true);
    expect(readerCancelled).toBe(true);
  });
});

describe('ComboRouter timeouts and cancellation', () => {
  beforeEach(() => {
    testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-router-'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    try {
      fs.rmSync(testDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  });

  it('falls back to the next target when the first upstream times out', async () => {
    const store = new GatewayStore();
    const router = new ComboRouter(store, new QuotaMonitor(store));

    store.saveAccount(makeAccount({ id: 'slow', name: 'Slow Upstream', baseUrl: 'https://slow.example/v1' }));
    store.saveAccount(makeAccount({ id: 'fast', name: 'Fast Upstream', baseUrl: 'https://fast.example/v1' }));
    const combo: GatewayCombo = {
      id: 'combo-timeout',
      name: 'Timeout Fallback',
      strategy: 'priority',
      targets: [
        { accountId: 'slow', model: 'gpt-test' },
        { accountId: 'fast', model: 'gpt-test' },
      ],
      enabled: true,
    };
    store.saveCombo(combo);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).includes('slow.example')) {
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new Error('aborted'));
          });
        });
      }
      return Response.json({ id: 'ok', choices: [{ message: { role: 'assistant', content: 'backup' } }] });
    });

    const result = await router.executeChat(
      { model: 'combo-timeout', messages: [{ role: 'user', content: 'hi' }] },
      undefined,
      { timeoutMs: 40 }
    );

    expect(result.status).toBe('fallback_success');
    expect(result.targetAccount.id).toBe('fast');
    expect(result.fallbackAttempts).toHaveLength(1);
    expect(result.fallbackAttempts[0].error).toContain('timeout');
  });

  it('stops without falling back when caller AbortSignal is already aborted', async () => {
    const store = new GatewayStore();
    const router = new ComboRouter(store, new QuotaMonitor(store));
    store.saveAccount(makeAccount({ id: 'acc-a' }));
    store.saveAccount(makeAccount({ id: 'acc-b' }));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const controller = new AbortController();
    controller.abort(new Error('client cancelled'));

    await expect(
      router.executeChat({ model: 'gpt-test', messages: [{ role: 'user', content: 'hi' }] }, undefined, {
        signal: controller.signal,
      })
    ).rejects.toThrow('client cancelled');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('removes the caller abort listener once a streaming response finishes or is cancelled', async () => {
    const store = new GatewayStore();
    const router = new ComboRouter(store, new QuotaMonitor(store));
    store.saveAccount(makeAccount({ id: 'acc-stream' }));

    const controller = new AbortController();
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const addSpy = vi.spyOn(controller.signal, 'addEventListener');
    const encoder = new TextEncoder();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'));
          streamController.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    const result = await router.executeChat(
      { model: 'gpt-test', stream: true, messages: [{ role: 'user', content: 'hi' }] },
      undefined,
      { signal: controller.signal }
    );
    expect(addSpy).toHaveBeenCalledWith('abort', expect.any(Function), { once: true });

    // Drain the stream to completion -> listener must be removed
    const text = await result.response.text();
    expect(text).toContain('"content":"ok"');
    expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function));

    // Also verify cancel() path removes the listener
    addSpy.mockClear();
    removeSpy.mockClear();
    const result2 = await router.executeChat(
      { model: 'gpt-test', stream: true, messages: [{ role: 'user', content: 'hi2' }] },
      undefined,
      { signal: controller.signal }
    );
    await result2.response.body?.cancel();
    expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function));
  });
});

describe('GatewayStore encryption and debounced async logs', () => {
  beforeEach(() => {
    testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-store-'));
    encryptionAvailable = true;
    appListeners.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    try {
      fs.rmSync(testDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  });

  it('encrypts apiKey and oauth.refreshToken at rest and decrypts on load', () => {
    const store = new GatewayStore();
    store.saveAccount(
      makeAccount({
        apiKey: 'sk-plain-api-key',
        oauth: {
          provider: 'openai',
          refreshToken: 'rt-plain-refresh',
          expiresAt: Date.now() + 3600_000,
        },
      })
    );

    const configPath = path.join(testDir, 'gateway', 'gateway-config.json');
    const rawDisk = fs.readFileSync(configPath, 'utf-8');
    expect(rawDisk).not.toContain('sk-plain-api-key');
    expect(rawDisk).not.toContain('rt-plain-refresh');
    expect(rawDisk).toContain('enc:v1:');

    // Reload from disk in a fresh instance
    const reloaded = new GatewayStore();
    const acc = reloaded.getAccount('acc-1');
    expect(acc?.apiKey).toBe('sk-plain-api-key');
    expect(acc?.oauth?.refreshToken).toBe('rt-plain-refresh');
  });

  it('transparently migrates legacy plaintext accounts to encrypted on load', () => {
    const gatewayDir = path.join(testDir, 'gateway');
    fs.mkdirSync(gatewayDir, { recursive: true });
    const configPath = path.join(gatewayDir, 'gateway-config.json');
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        accounts: [
          makeAccount({
            id: 'legacy-1',
            apiKey: 'sk-legacy-plaintext',
            oauth: {
              provider: 'anthropic',
              refreshToken: 'rt-legacy-plaintext',
              expiresAt: Date.now() + 3600_000,
            },
          }),
        ],
        combos: [],
      }),
      'utf-8'
    );

    const store = new GatewayStore();
    expect(store.getAccount('legacy-1')?.apiKey).toBe('sk-legacy-plaintext');
    expect(store.getAccount('legacy-1')?.oauth?.refreshToken).toBe('rt-legacy-plaintext');

    const migratedDisk = fs.readFileSync(configPath, 'utf-8');
    expect(migratedDisk).not.toContain('sk-legacy-plaintext');
    expect(migratedDisk).not.toContain('rt-legacy-plaintext');
    expect(migratedDisk).toContain('enc:v1:');
  });

  it('preserves undecryptable enc:v1 ciphertext across saves until decrypt succeeds again', () => {
    // 1. Write valid encrypted config while encryption is available
    const initial = new GatewayStore();
    initial.saveAccount(
      makeAccount({
        id: 'acc-preserve',
        apiKey: 'sk-precious-secret',
        oauth: {
          provider: 'openai',
          refreshToken: 'rt-precious-refresh',
          expiresAt: Date.now() + 3600_000,
        },
      })
    );
    const configPath = path.join(testDir, 'gateway', 'gateway-config.json');
    const savedBefore = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { accounts: GatewayAccount[] };
    const originalApiKeyCiphertext = savedBefore.accounts[0].apiKey;
    const originalRefreshCiphertext = savedBefore.accounts[0].oauth?.refreshToken;
    expect(originalApiKeyCiphertext).toContain('enc:v1:');
    expect(originalRefreshCiphertext).toContain('enc:v1:');

    // 2. Simulate OS keychain unavailable -> load fails to decrypt, exposes '' in memory (never ciphertext)
    encryptionAvailable = false;
    const degraded = new GatewayStore();
    expect(degraded.getAccount('acc-preserve')?.apiKey).toBe('');
    expect(degraded.getAccount('acc-preserve')?.oauth?.refreshToken).toBe('');

    // 3. Unrelated save (quota update) must preserve exact original ciphertexts on disk
    degraded.updateAccountQuota('acc-preserve', { requestsRemaining: 42 }, 'active');
    const savedAfter = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { accounts: GatewayAccount[] };
    expect(savedAfter.accounts[0].apiKey).toBe(originalApiKeyCiphertext);
    expect(savedAfter.accounts[0].oauth?.refreshToken).toBe(originalRefreshCiphertext);

    // 4. Keychain recovers -> reload decrypts original secrets cleanly
    encryptionAvailable = true;
    const recovered = new GatewayStore();
    expect(recovered.getAccount('acc-preserve')?.apiKey).toBe('sk-precious-secret');
    expect(recovered.getAccount('acc-preserve')?.oauth?.refreshToken).toBe('rt-precious-refresh');
  });

  it('debounces log writes asynchronously and flushes compact JSON cleanly', async () => {
    const store = new GatewayStore();
    const logsPath = path.join(testDir, 'gateway', 'gateway-logs.json');

    store.addLog({
      id: 'log-debounced-1',
      timestamp: Date.now(),
      requestedModelOrCombo: 'gpt-test',
      resolvedAccountId: 'acc-1',
      resolvedAccountName: 'Test Account',
      resolvedModel: 'gpt-test',
      fallbackAttempts: [],
      tokens: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
      latencyMs: 120,
      statusCode: 200,
      status: 'success',
    });

    // Immediately visible in memory, not synchronously rewritten to disk yet
    expect(store.getLogs().total).toBe(1);
    expect(fs.existsSync(logsPath)).toBe(false);

    await store.flushLogs();
    expect(fs.existsSync(logsPath)).toBe(true);
    const raw = fs.readFileSync(logsPath, 'utf-8');
    // Compact JSON (not pretty-printed)
    expect(raw).not.toContain('\n  ');
    const parsed = JSON.parse(raw) as Array<{ id: string }>;
    expect(parsed[0].id).toBe('log-debounced-1');

    // Sync flush via will-quit listener
    store.addLog({
      id: 'log-quit-flush',
      timestamp: Date.now(),
      requestedModelOrCombo: 'gpt-test',
      resolvedAccountId: 'acc-1',
      resolvedAccountName: 'Test Account',
      resolvedModel: 'gpt-test',
      fallbackAttempts: [],
      tokens: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
      latencyMs: 10,
      statusCode: 200,
      status: 'success',
    });
    const willQuitHandlers = appListeners.get('will-quit') ?? [];
    expect(willQuitHandlers.length).toBeGreaterThan(0);
    for (const handler of willQuitHandlers) handler();

    const afterQuit = JSON.parse(fs.readFileSync(logsPath, 'utf-8')) as Array<{ id: string }>;
    expect(afterQuit[0].id).toBe('log-quit-flush');
  });
});
