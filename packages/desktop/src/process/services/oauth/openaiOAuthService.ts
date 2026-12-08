/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import * as http from 'http';
import { createHash, randomBytes } from 'crypto';
import { shell } from 'electron';

const OPENAI_CLIENT_ID = process.env.OPENAI_OAUTH_CLIENT_ID || 'app_EMoamEEZ73f0CkXaXp7hrann';
const OPENAI_AUTH_URL = 'https://auth.openai.com/oauth/authorize';
const OPENAI_TOKEN_URL = 'https://auth.openai.com/oauth/token';
const OPENAI_CALLBACK_PORT = 1455;
const OPENAI_REDIRECT_URI = `http://localhost:${OPENAI_CALLBACK_PORT}/auth/callback`;
const OPENAI_SCOPES = 'openid profile email offline_access';

export type OpenAIOAuthResult = {
  success: boolean;
  email?: string;
  name?: string;
  accountId?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  error?: string;
};

function base64UrlEncode(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64UrlEncode(randomBytes(32));
  const codeChallenge = base64UrlEncode(createHash('sha256').update(codeVerifier).digest());
  return { codeVerifier, codeChallenge };
}

/**
 * Safely decode JWT payload claims without verifying signature (for display/metadata only).
 */
export function decodeJwtPayload(token?: string): Record<string, unknown> | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(padded, 'base64').toString('utf-8');
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function extractOpenAIAccountInfo(
  idToken?: string,
  accessToken?: string
): {
  email?: string;
  name?: string;
  accountId?: string;
} {
  const idClaims = decodeJwtPayload(idToken);
  const accessClaims = decodeJwtPayload(accessToken);

  const email =
    (typeof idClaims?.email === 'string' ? idClaims.email : undefined) ??
    (typeof accessClaims?.email === 'string' ? accessClaims.email : undefined);
  const name = typeof idClaims?.name === 'string' ? idClaims.name : undefined;

  const authClaim =
    (idClaims?.['https://api.openai.com/auth'] as Record<string, unknown> | undefined) ??
    (accessClaims?.['https://api.openai.com/auth'] as Record<string, unknown> | undefined);
  const accountId = typeof authClaim?.chatgpt_account_id === 'string' ? authClaim.chatgpt_account_id : undefined;

  return { email, name, accountId };
}

function renderHtmlPage(title: string, heading: string, body: string, isError: boolean): string {
  const accent = isError ? '#ef4444' : '#10b981';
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

export async function loginWithOpenAIInBrowser(): Promise<OpenAIOAuthResult> {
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

    const finish = (result: OpenAIOAuthResult) => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolve(result);
    };

    const { codeVerifier, codeChallenge } = generatePkcePair();
    const expectedState = base64UrlEncode(randomBytes(16));

    server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', `http://localhost:${OPENAI_CALLBACK_PORT}`);
        if (reqUrl.pathname !== '/auth/callback' && reqUrl.pathname !== '/callback') {
          res.writeHead(404).end();
          return;
        }

        const code = reqUrl.searchParams.get('code');
        const state = reqUrl.searchParams.get('state');
        const error = reqUrl.searchParams.get('error');
        const errorDescription = reqUrl.searchParams.get('error_description');

        if (error || !code) {
          const msg = errorDescription || error || 'No authorization code received';
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderHtmlPage(
              'AionUi - ChatGPT Login Cancelled',
              'Authentication Cancelled',
              `${msg}. You can close this tab and return to AionUi.`,
              true
            )
          );
          finish({ success: false, error: msg });
          return;
        }

        if (state && state !== expectedState) {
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

        const tokenRes = await fetch(OPENAI_TOKEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: OPENAI_CLIENT_ID,
            code,
            redirect_uri: OPENAI_REDIRECT_URI,
            code_verifier: codeVerifier,
          }),
        });

        if (!tokenRes.ok) {
          const errText = await tokenRes.text();
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderHtmlPage(
              'AionUi - ChatGPT Login Failed',
              'Token Exchange Failed',
              'Could not exchange authorization code for tokens. Please return to AionUi.',
              true
            )
          );
          finish({ success: false, error: `Token exchange failed: ${errText}` });
          return;
        }

        const tokenData = (await tokenRes.json()) as {
          access_token: string;
          refresh_token?: string;
          id_token?: string;
          expires_in?: number;
        };

        const info = extractOpenAIAccountInfo(tokenData.id_token, tokenData.access_token);
        const expiresAt =
          typeof tokenData.expires_in === 'number' ? Date.now() + tokenData.expires_in * 1000 : undefined;

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderHtmlPage(
            'AionUi - ChatGPT Connected',
            'ChatGPT Account Connected!',
            'Authentication was successful. You can close this browser tab and return to AionUi.',
            false
          )
        );

        finish({
          success: true,
          email: info.email || 'ChatGPT Account',
          name: info.name || 'ChatGPT User',
          accountId: info.accountId,
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token,
          expiresAt,
        });
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        finish({ success: false, error: errorMsg });
      }
    });

    server.on('error', (err) => {
      const msg =
        (err as NodeJS.ErrnoException).code === 'EADDRINUSE'
          ? `Port ${OPENAI_CALLBACK_PORT} is already in use (another Codex/ChatGPT login may be running). Close it and try again.`
          : `Server error: ${err.message}`;
      finish({ success: false, error: msg });
    });

    server.listen(OPENAI_CALLBACK_PORT, '127.0.0.1', () => {
      const authUrl =
        `${OPENAI_AUTH_URL}?` +
        new URLSearchParams({
          response_type: 'code',
          client_id: OPENAI_CLIENT_ID,
          redirect_uri: OPENAI_REDIRECT_URI,
          scope: OPENAI_SCOPES,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          id_token_add_organizations: 'true',
          codex_cli_simplified_flow: 'true',
          originator: 'codex_cli_rs',
          state: expectedState,
        }).toString();

      void shell.openExternal(authUrl);

      timeoutTimer = setTimeout(() => {
        finish({ success: false, error: 'Authentication timed out (exceeded 3 minutes)' });
      }, 180_000);
    });
  });
}

export async function refreshOpenAIToken(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}> {
  const res = await fetch(OPENAI_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: OPENAI_CLIENT_ID,
      refresh_token: refreshToken,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI OAuth refresh failed (${res.status}): ${errText}`);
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
