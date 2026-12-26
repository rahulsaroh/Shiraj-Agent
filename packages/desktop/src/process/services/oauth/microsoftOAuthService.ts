/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import * as http from 'node:http';
import { shell } from 'electron';

function getMsClientId(): string {
  return process.env.MICROSOFT_CLIENT_ID || '';
}

function getMsTenantId(): string {
  return process.env.MICROSOFT_TENANT_ID || 'common';
}

export const MICROSOFT_MAIL_SCOPES = ['offline_access', 'openid', 'profile', 'User.Read', 'Mail.Read'] as const;

export type MicrosoftOAuthOptions = {
  clientId?: string;
  tenantId?: string;
  scopes?: readonly string[];
  fetchImpl?: typeof fetch;
};

export type MicrosoftOAuthResult = {
  success: boolean;
  email?: string;
  name?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
  grantedScopes?: string[];
  error?: string;
};

export type MicrosoftTokenRefreshResult = {
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
  scope?: string;
};

function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Exchange a stored Microsoft Graph OAuth refresh token for a fresh access token.
 * Runs exclusively in the Electron main process.
 */
export async function refreshMicrosoftAccessToken(params: {
  refreshToken: string;
  clientId?: string;
  tenantId?: string;
  scopes?: readonly string[];
  fetchImpl?: typeof fetch;
}): Promise<MicrosoftTokenRefreshResult> {
  const refreshToken = params.refreshToken.trim();
  if (!refreshToken) {
    throw new Error('Microsoft OAuth refresh token is required.');
  }
  const clientId = params.clientId?.trim() || getMsClientId();
  const tenant = params.tenantId?.trim() || getMsTenantId();
  const scopes = params.scopes?.length ? params.scopes : MICROSOFT_MAIL_SCOPES;
  const fetchFn = params.fetchImpl ?? fetch;

  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`;
  const res = await fetchFn(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      scope: scopes.join(' '),
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch((): string => '');
    throw new Error(`Microsoft token refresh failed (${res.status}): ${errText.slice(0, 240)}`);
  }

  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!data.access_token) {
    throw new Error('Microsoft token refresh returned no access_token.');
  }

  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : undefined,
    expiresIn: typeof data.expires_in === 'number' ? data.expires_in : undefined,
    scope: typeof data.scope === 'string' ? data.scope : undefined,
  };
}

/**
 * Loopback PKCE OAuth 2.0 browser sign-in for Microsoft Graph Mail (Outlook / Microsoft 365).
 */
export async function loginWithMicrosoftInBrowser(options?: MicrosoftOAuthOptions): Promise<MicrosoftOAuthResult> {
  const clientId = options?.clientId?.trim() || getMsClientId();
  const tenant = options?.tenantId?.trim() || getMsTenantId();
  const scopes = options?.scopes?.length ? options.scopes : MICROSOFT_MAIL_SCOPES;
  const fetchFn = options?.fetchImpl ?? fetch;

  if (!clientId) {
    return { success: false, error: 'MICROSOFT_CLIENT_ID is not configured.' };
  }

  const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
  const codeChallenge = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());
  const expectedState = crypto.randomUUID();

  return new Promise((resolve) => {
    let server: http.Server | null = null;
    let timeoutTimer: NodeJS.Timeout | null = null;
    let resolved = false;

    const finish = (result: MicrosoftOAuthResult) => {
      if (resolved) return;
      resolved = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      server?.close();
      server = null;
      resolve(result);
    };

    server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (reqUrl.pathname !== '/callback') {
          res.writeHead(404).end();
          return;
        }
        const code = reqUrl.searchParams.get('code');
        const state = reqUrl.searchParams.get('state');
        const error = reqUrl.searchParams.get('error');
        if (error || !code || state !== expectedState) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<h2>Microsoft sign-in cancelled</h2><p>You can close this tab.</p>');
          finish({ success: false, error: error || 'Microsoft sign-in cancelled or state mismatch.' });
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>Microsoft Account Connected</h2><p>You can close this tab and return to AionUi.</p>');

        const address = server?.address();
        const port = typeof address === 'object' && address ? address.port : 51235;
        const redirectUri = `http://127.0.0.1:${port}/callback`;

        const tokenRes = await fetchFn(
          `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              client_id: clientId,
              grant_type: 'authorization_code',
              code,
              redirect_uri: redirectUri,
              code_verifier: codeVerifier,
              scope: scopes.join(' '),
            }),
          }
        );

        if (!tokenRes.ok) {
          const errText = await tokenRes.text().catch((): string => '');
          finish({ success: false, error: `Token exchange failed: ${errText.slice(0, 240)}` });
          return;
        }

        const tokenData = (await tokenRes.json()) as {
          access_token: string;
          refresh_token?: string;
          expires_in?: number;
          scope?: string;
        };

        let email = 'Outlook Account';
        let name = 'Microsoft User';
        try {
          const meRes = await fetchFn(
            'https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName,displayName',
            {
              headers: { Authorization: `Bearer ${tokenData.access_token}` },
            }
          );
          if (meRes.ok) {
            const me = (await meRes.json()) as { mail?: string; userPrincipalName?: string; displayName?: string };
            email = me.mail || me.userPrincipalName || email;
            name = me.displayName || name;
          }
        } catch {
          // Non-fatal profile lookup failure
        }

        finish({
          success: true,
          email,
          name,
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token,
          expiresIn: typeof tokenData.expires_in === 'number' ? tokenData.expires_in : undefined,
          grantedScopes: tokenData.scope ? tokenData.scope.split(/\s+/).filter(Boolean) : [...scopes],
        });
      } catch (err) {
        finish({ success: false, error: err instanceof Error ? err.message : String(err) });
      }
    });

    server.on('error', (err) => finish({ success: false, error: err.message }));
    server.listen(0, '127.0.0.1', () => {
      const addr = server?.address();
      if (!addr || typeof addr !== 'object') {
        finish({ success: false, error: 'Could not bind loopback callback port.' });
        return;
      }
      const redirectUri = `http://127.0.0.1:${addr.port}/callback`;
      const authUrl =
        `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize?` +
        new URLSearchParams({
          client_id: clientId,
          response_type: 'code',
          redirect_uri: redirectUri,
          response_mode: 'query',
          scope: scopes.join(' '),
          state: expectedState,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        }).toString();

      void shell.openExternal(authUrl);
      timeoutTimer = setTimeout(() => {
        finish({ success: false, error: 'Microsoft sign-in timed out.' });
      }, 120_000);
    });
  });
}
