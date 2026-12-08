/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import * as http from 'http';
import { randomBytes } from 'crypto';
import { shell } from 'electron';
import { generatePkcePair } from './openaiOAuthService';

const CLAUDE_CLIENT_ID = process.env.CLAUDE_OAUTH_CLIENT_ID || '9d1c250a-e61b-44d9-88ed-5944d1962f5e';
const CLAUDE_AUTH_URL = 'https://claude.ai/oauth/authorize';
const CLAUDE_TOKEN_URL = 'https://console.anthropic.com/v1/oauth/token';
const CLAUDE_SCOPES = 'org:create_api_key user:profile user:inference';

export type ClaudeOAuthResult = {
  success: boolean;
  email?: string;
  name?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  error?: string;
};

function renderHtmlPage(title: string, heading: string, body: string, isError: boolean): string {
  const accent = isError ? '#ef4444' : '#d97757';
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>${title}</title></head>
<body style="font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#121214;color:#fff;">
  <div style="text-align:center;background:#1e1e22;padding:40px;border-radius:16px;border:1px solid #2e2e34;max-width:420px;box-shadow:0 10px 30px rgba(0,0,0,0.6);">
    <h2 style="color:${accent};margin:0 0 12px;font-size:22px;">${heading}</h2>
    <p style="color:#a1a1aa;font-size:14px;margin:0;line-height:1.5;">${body}</p>
  </div>
  ${isError ? '' : '<script>setTimeout(() => window.close(), 3000);</script>'}
</body>
</html>`;
}

export async function exchangeClaudeAuthorizationCode(params: {
  code: string;
  state: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<ClaudeOAuthResult> {
  const tokenRes = await fetch(CLAUDE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      client_id: CLAUDE_CLIENT_ID,
      code: params.code,
      state: params.state,
      redirect_uri: params.redirectUri,
      code_verifier: params.codeVerifier,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    return { success: false, error: `Token exchange failed (${tokenRes.status}): ${errText}` };
  }

  const tokenData = (await tokenRes.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    account?: { email_address?: string; uuid?: string };
  };

  const expiresAt = typeof tokenData.expires_in === 'number' ? Date.now() + tokenData.expires_in * 1000 : undefined;

  return {
    success: true,
    email: tokenData.account?.email_address || 'Claude Account',
    name: tokenData.account?.email_address || 'Claude User',
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresAt,
  };
}

export async function loginWithClaudeInBrowser(): Promise<ClaudeOAuthResult> {
  return new Promise((resolve) => {
    let server: http.Server | null = null;
    let timeoutTimer: NodeJS.Timeout | null = null;
    let resolved = false;

    const cleanup = () => {
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (server) {
        server.close();
        server = null;
      }
    };

    const finish = (result: ClaudeOAuthResult) => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolve(result);
    };

    const { codeVerifier, codeChallenge } = generatePkcePair();
    const expectedState = randomBytes(16).toString('hex');

    server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://localhost');
        if (reqUrl.pathname !== '/callback' && reqUrl.pathname !== '/auth/callback') {
          res.writeHead(404).end();
          return;
        }

        const code = reqUrl.searchParams.get('code');
        const state = reqUrl.searchParams.get('state') || expectedState;
        const error = reqUrl.searchParams.get('error');

        if (error || !code) {
          const msg = error || 'No authorization code received';
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderHtmlPage(
              'AionUi - Claude Login Cancelled',
              'Authentication Cancelled',
              `${msg}. You can close this tab and return to AionUi.`,
              true
            )
          );
          finish({ success: false, error: msg });
          return;
        }

        if (state !== expectedState) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderHtmlPage(
              'AionUi - Invalid State',
              'State Mismatch',
              'OAuth state verification failed. Please retry from AionUi.',
              true
            )
          );
          finish({ success: false, error: 'OAuth state mismatch' });
          return;
        }

        const address = server?.address();
        const port = typeof address === 'object' && address ? address.port : 51235;
        const redirectUri = `http://localhost:${port}/callback`;

        const result = await exchangeClaudeAuthorizationCode({
          code,
          state,
          codeVerifier,
          redirectUri,
        });

        if (!result.success) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderHtmlPage(
              'AionUi - Claude Login Failed',
              'Token Exchange Failed',
              'Could not exchange authorization code for tokens. Please return to AionUi.',
              true
            )
          );
          finish(result);
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderHtmlPage(
            'AionUi - Claude Connected',
            'Claude Account Connected!',
            'Authentication was successful. You can close this browser tab and return to AionUi.',
            false
          )
        );
        finish(result);
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        finish({ success: false, error: errorMsg });
      }
    });

    server.on('error', (err) => {
      finish({ success: false, error: `Server error: ${err.message}` });
    });

    server.listen(0, '127.0.0.1', () => {
      const address = server?.address();
      if (!address || typeof address !== 'object') {
        finish({ success: false, error: 'Could not resolve loopback server port' });
        return;
      }

      const redirectUri = `http://localhost:${address.port}/callback`;
      const authUrl =
        `${CLAUDE_AUTH_URL}?` +
        new URLSearchParams({
          code: 'true',
          client_id: CLAUDE_CLIENT_ID,
          response_type: 'code',
          redirect_uri: redirectUri,
          scope: CLAUDE_SCOPES,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          state: expectedState,
        }).toString();

      void shell.openExternal(authUrl);

      timeoutTimer = setTimeout(() => {
        finish({ success: false, error: 'Authentication timed out (exceeded 3 minutes)' });
      }, 180_000);
    });
  });
}

export async function refreshClaudeToken(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}> {
  const res = await fetch(CLAUDE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      client_id: CLAUDE_CLIENT_ID,
      refresh_token: refreshToken,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Claude OAuth refresh failed (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
  };

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: typeof data.expires_in === 'number' ? Date.now() + data.expires_in * 1000 : undefined,
  };
}
