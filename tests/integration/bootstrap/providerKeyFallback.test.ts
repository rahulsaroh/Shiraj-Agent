import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ dataDir: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => fixture.dataDir },
  BrowserWindow: { getAllWindows: () => [] },
}));

import { getGatewayService } from '@process/services/gateway';

const backendBinary =
  process.env.AIONUI_BACKEND_BINARY || path.resolve('resources/bundled-aioncore/win32-x64/aioncore.exe');

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test server address');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

describe.skipIf(!existsSync(backendBinary))('Native backend with a multi-key Hub account', () => {
  let backend: ChildProcess;
  let upstream: Server;
  let baseUrl: string;
  let gatewayUrl: string;
  let exhausted = false;
  const seenKeys: string[] = [];
  const completion = {
    id: 'test-completion',
    object: 'chat.completion',
    created: 1,
    model: 'test-model',
    choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  };

  beforeAll(async () => {
    fixture.dataDir = mkdtempSync(path.join(tmpdir(), 'aion-key-fallback-'));
    upstream = createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      seenKeys.push(req.headers.authorization || '');
      if (exhausted || req.headers.authorization !== 'Bearer working-key') {
        res.writeHead(req.headers.authorization === 'Bearer rate-limited-key' ? 429 : 402, {
          'Content-Type': 'application/json',
          'Retry-After': '30',
        });
        res.end(JSON.stringify({ error: { code: 402, message: 'Insufficient credits' } }));
      } else if (JSON.parse(body).stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(`data: ${JSON.stringify(completion)}\n\ndata: [DONE]\n\n`);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(completion));
      }
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const address = upstream.address();
    if (!address || typeof address === 'string') throw new Error('Missing upstream address');

    const port = await freePort();
    baseUrl = `http://127.0.0.1:${port}`;
    backend = spawn(
      backendBinary,
      [
        '--local',
        '--port',
        String(port),
        '--data-dir',
        path.join(fixture.dataDir, 'backend'),
        '--log-level',
        'warn',
        '--app-version',
        'test',
      ],
      { stdio: 'ignore', windowsHide: true }
    );
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        if ((await fetch(`${baseUrl}/health`)).ok) {
          ready = true;
          break;
        }
      } catch {
        /* Backend is starting. */
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!ready) throw new Error('Test backend did not start');

    (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort = port;
    const service = getGatewayService();
    gatewayUrl = `http://127.0.0.1:${await service.start()}`;
    service.getStore().saveAccount({
      id: 'openrouter-accounts',
      name: 'OpenRouter accounts',
      platform: 'openrouter',
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      apiKey: 'spent-key\nrate-limited-key,other-spent-key working-key',
      models: ['test-model'],
      enabled: true,
      status: 'active',
    });
    await service.syncWithBackend();
    await service.syncWithBackend();
  }, 30_000);

  afterAll(async () => {
    delete (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort;
    await getGatewayService().stop();
    await new Promise<void>((resolve) => upstream?.close(() => resolve()) ?? resolve());
    if (backend && backend.exitCode === null) {
      await new Promise<void>((resolve) => {
        backend.once('exit', () => resolve());
        backend.kill();
      });
    }
    if (fixture.dataDir.startsWith(path.join(tmpdir(), 'aion-key-fallback-')))
      rmSync(fixture.dataDir, { recursive: true, force: true });
  });

  it('registers one Hub provider and successfully calls it from the native backend', async () => {
    const providers = await (await fetch(`${baseUrl}/api/providers`)).json();
    expect(providers.data.filter((provider: { id: string }) => provider.id === 'aionui-native-gateway')).toHaveLength(
      1
    );
    const health = await (
      await fetch(`${baseUrl}/api/agents/provider-health-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider_id: 'aionui-native-gateway', model: 'test-model' }),
      })
    ).json();
    expect(health.data.status).toBe('healthy');
    expect(seenKeys).toEqual([
      'Bearer spent-key',
      'Bearer rate-limited-key',
      'Bearer other-spent-key',
      'Bearer working-key',
    ]);
  });

  it('streams through the remembered working key without repeating failed keys', async () => {
    seenKeys.length = 0;
    const response = await fetch(`${gatewayUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'test-model', messages: [], stream: true }),
    });
    expect(await response.text()).toContain('data: [DONE]');
    expect(seenKeys).toEqual(['Bearer working-key']);
  });

  it('returns an error promptly when every key is exhausted, including for streaming requests', async () => {
    exhausted = true;
    getGatewayService().getRouter().resetKeys('openrouter-accounts');
    const response = await fetch(`${gatewayUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'test-model', messages: [], stream: true }),
      signal: AbortSignal.timeout(5000),
    });
    expect(response.status).toBe(500);
    expect(await response.json()).toHaveProperty('error');
  });
});
