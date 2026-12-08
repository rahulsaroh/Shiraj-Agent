/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

let testDir: string;

vi.mock('electron', () => ({
  app: {
    getPath: (_name: string) => testDir,
  },
  BrowserWindow: {
    getAllWindows: () => [],
  },
  ipcMain: {
    handle: vi.fn(),
  },
  shell: {
    openExternal: vi.fn(),
  },
  clipboard: {
    writeText: vi.fn(),
  },
}));

import {
  decodeJwtPayload,
  extractOpenAIAccountInfo,
  generatePkcePair,
  refreshOpenAIToken,
} from '@process/services/oauth/openaiOAuthService';
import { exchangeClaudeAuthorizationCode, refreshClaudeToken } from '@process/services/oauth/claudeOAuthService';
import { fetchKiloFreeModels, loginWithKiloInBrowser } from '@process/services/oauth/kiloOAuthService';
import { loginWithCopilotInBrowser, refreshCopilotSessionToken } from '@process/services/oauth/copilotOAuthService';
import { GatewayStore } from '@process/services/gateway/gatewayStore';
import { QuotaMonitor } from '@process/services/gateway/quotaMonitor';
import { ComboRouter } from '@process/services/gateway/comboRouter';

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig`;
}

describe('Gateway OAuth Services', () => {
  beforeEach(() => {
    testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-oauth-test-'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    try {
      fs.rmSync(testDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it('generates valid PKCE code verifier and SHA-256 challenge', () => {
    const { codeVerifier, codeChallenge } = generatePkcePair();
    expect(codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(codeChallenge).not.toBe(codeVerifier);
    expect(codeChallenge).not.toContain('=');
    expect(codeChallenge).not.toContain('+');
    expect(codeChallenge).not.toContain('/');
  });

  it('extracts email, name, and chatgpt_account_id from JWT claims', () => {
    const idToken = makeFakeJwt({
      email: 'user@example.com',
      name: 'Test User',
      'https://api.openai.com/auth': {
        chatgpt_account_id: 'acct_12345',
      },
    });

    expect(decodeJwtPayload(idToken)?.email).toBe('user@example.com');
    expect(extractOpenAIAccountInfo(idToken)).toEqual({
      email: 'user@example.com',
      name: 'Test User',
      accountId: 'acct_12345',
    });
    expect(decodeJwtPayload('invalid')).toBeNull();
  });

  it('exchanges Claude authorization code for tokens', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: 'sk-ant-oat01-new',
          refresh_token: 'rt-claude-1',
          expires_in: 3600,
          account: { email_address: 'claude@example.com' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const result = await exchangeClaudeAuthorizationCode({
      code: 'auth-code-123',
      state: 'state-123',
      codeVerifier: 'verifier-123',
      redirectUri: 'http://localhost:50000/callback',
    });

    expect(result.success).toBe(true);
    expect(result.accessToken).toBe('sk-ant-oat01-new');
    expect(result.refreshToken).toBe('rt-claude-1');
    expect(result.email).toBe('claude@example.com');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refreshes OpenAI and Claude OAuth tokens', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'oa-access-2',
            refresh_token: 'oa-refresh-2',
            expires_in: 7200,
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'cl-access-2',
            refresh_token: 'cl-refresh-2',
            expires_in: 3600,
          }),
          { status: 200 }
        )
      );

    const oa = await refreshOpenAIToken('oa-refresh-1');
    expect(oa.accessToken).toBe('oa-access-2');
    expect(oa.refreshToken).toBe('oa-refresh-2');

    const cl = await refreshClaudeToken('cl-refresh-1');
    expect(cl.accessToken).toBe('cl-access-2');
    expect(cl.refreshToken).toBe('cl-refresh-2');
  });

  it('sends Bearer + anthropic-beta header for Claude OAuth accounts', async () => {
    const store = new GatewayStore();
    const quotaMonitor = new QuotaMonitor(store);
    const router = new ComboRouter(store, quotaMonitor);

    store.saveAccount({
      id: 'acc-claude-oauth',
      name: 'Claude OAuth',
      platform: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: 'sk-ant-oat01-token',
      authType: 'oauth',
      oauth: { provider: 'anthropic', email: 'claude@example.com' },
      models: ['claude-sonnet-4-5'],
      enabled: true,
      status: 'active',
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await router.executeChat({
      model: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: 'hi' }],
    });

    const [, init] = fetchMock.mock.calls[0];
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk-ant-oat01-token');
    expect(headers['anthropic-beta']).toBe('oauth-2025-04-20');
    expect(headers['x-api-key']).toBeUndefined();
  });

  it('auto-refreshes expiring OpenAI OAuth tokens and sends ChatGPT-Account-Id', async () => {
    const store = new GatewayStore();
    const quotaMonitor = new QuotaMonitor(store);
    const router = new ComboRouter(store, quotaMonitor);

    store.saveAccount({
      id: 'acc-openai-oauth',
      name: 'ChatGPT OAuth',
      platform: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'old-access-token',
      authType: 'oauth',
      oauth: {
        provider: 'openai',
        refreshToken: 'rt-old',
        expiresAt: Date.now() - 1000,
        accountId: 'acct_999',
        email: 'chatgpt@example.com',
      },
      models: ['gpt-4o'],
      enabled: true,
      status: 'active',
    });

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'fresh-access-token',
            refresh_token: 'rt-new',
            expires_in: 3600,
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'hi' } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

    await router.executeChat({
      model: 'gpt-4o',
      messages: [{ role: 'user', content: 'hello' }],
    });

    const [, chatInit] = fetchMock.mock.calls[1];
    const headers = chatInit?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer fresh-access-token');
    expect(headers['ChatGPT-Account-Id']).toBe('acct_999');
    expect(store.getAccount('acc-openai-oauth')?.apiKey).toBe('fresh-access-token');
  });

  it('fetches free models from Kilo AI Gateway catalog', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            { id: 'kilo/auto-free', pricing: { prompt: '0', completion: '0' } },
            { id: 'deepseek/deepseek-r1:free' },
            { id: 'anthropic/claude-opus-4', pricing: { prompt: '0.000015', completion: '0.000075' } },
          ],
        }),
        { status: 200 }
      )
    );

    const models = await fetchKiloFreeModels();
    expect(models).toEqual(['kilo/auto-free', 'deepseek/deepseek-r1:free']);
  });

  it('completes Kilo Code device-auth login and returns free models', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              code: 'dev-code-1',
              verificationUrl: 'https://app.kilo.ai/device?code=dev-code-1',
              expiresIn: 60,
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              status: 'approved',
              token: 'kilo-token-123',
              userEmail: 'kilo@example.com',
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              data: [{ id: 'kilo/auto-free' }, { id: 'qwen/qwen3-coder:free' }],
            }),
            { status: 200 }
          )
        );

      const loginPromise = loginWithKiloInBrowser();
      await vi.advanceTimersByTimeAsync(2600);
      const res = await loginPromise;

      expect(res.success).toBe(true);
      expect(res.accessToken).toBe('kilo-token-123');
      expect(res.email).toBe('kilo@example.com');
      expect(res.models).toEqual(['kilo/auto-free', 'qwen/qwen3-coder:free']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('completes GitHub Copilot device-auth login and refreshes session token in ComboRouter', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              device_code: 'dc-1',
              user_code: 'ABCD-1234',
              verification_uri: 'https://github.com/login/device',
              expires_in: 900,
              interval: 1,
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              access_token: 'ghu_github_oauth_token',
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              login: 'octocat',
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              token: 'copilot_session_token_1',
              expires_at: Math.floor(Date.now() / 1000) + 1800,
            }),
            { status: 200 }
          )
        );

      const loginPromise = loginWithCopilotInBrowser();
      await vi.advanceTimersByTimeAsync(1100);
      const res = await loginPromise;

      expect(res.success).toBe(true);
      expect(res.email).toBe('octocat');
      expect(res.accessToken).toBe('copilot_session_token_1');
      expect(res.refreshToken).toBe('ghu_github_oauth_token');
    } finally {
      vi.useRealTimers();
    }

    const store = new GatewayStore();
    const quotaMonitor = new QuotaMonitor(store);
    const router = new ComboRouter(store, quotaMonitor);

    store.saveAccount({
      id: 'acc-copilot',
      name: 'GitHub Copilot (octocat)',
      platform: 'github_copilot',
      baseUrl: 'https://api.githubcopilot.com',
      apiKey: 'expired_session_token',
      authType: 'oauth',
      oauth: {
        provider: 'github_copilot',
        refreshToken: 'ghu_github_oauth_token',
        expiresAt: Date.now() - 1000,
        email: 'octocat',
      },
      models: ['gpt-4o'],
      enabled: true,
      status: 'active',
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock.mockClear();
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            token: 'fresh_copilot_session_token',
            expires_at: Math.floor(Date.now() / 1000) + 1800,
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

    await router.executeChat({
      model: 'gpt-4o',
      messages: [{ role: 'user', content: 'hi' }],
    });

    const [chatUrl, chatInit] = fetchMock.mock.calls[1];
    const headers = chatInit?.headers as Record<string, string>;
    expect(chatUrl).toBe('https://api.githubcopilot.com/chat/completions');
    expect(headers.Authorization).toBe('Bearer fresh_copilot_session_token');
    expect(headers['Copilot-Integration-Id']).toBe('vscode-chat');
    expect(store.getAccount('acc-copilot')?.apiKey).toBe('fresh_copilot_session_token');

    const refreshed = await refreshCopilotSessionToken('ghu_github_oauth_token').catch(() => null);
    expect(refreshed).toBeNull();
  });
});
