/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { clipboard, shell } from 'electron';

const GITHUB_COPILOT_CLIENT_ID = process.env.GITHUB_COPILOT_CLIENT_ID || 'Iv1.b507a08c87ecfe98';
const GITHUB_DEVICE_CODE_URL = 'https://github.com/login/device/code';
const GITHUB_ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_USER_URL = 'https://api.github.com/user';
const COPILOT_TOKEN_URL = 'https://api.github.com/copilot_internal/v2/token';
const DEFAULT_TIMEOUT_MS = 180_000;

export const COPILOT_HEADERS = {
  'User-Agent': 'GitHubCopilotChat/0.22.4',
  'Editor-Version': 'vscode/1.95.0',
  'Editor-Plugin-Version': 'copilot-chat/0.22.4',
  'Copilot-Integration-Id': 'vscode-chat',
};

export const DEFAULT_COPILOT_MODELS = ['gpt-4o', 'gpt-4.1', 'claude-3.5-sonnet', 'claude-3.7-sonnet', 'o3-mini'];

export type CopilotOAuthResult = {
  success: boolean;
  email?: string;
  name?: string;
  userCode?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  models?: string[];
  error?: string;
};

type DeviceCodeResponse = {
  device_code?: string;
  user_code?: string;
  verification_uri?: string;
  expires_in?: number;
  interval?: number;
};

type AccessTokenPollResponse = {
  access_token?: string;
  error?: string;
  error_description?: string;
  interval?: number;
};

type CopilotSessionTokenResponse = {
  token?: string;
  expires_at?: number;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Exchange a long-lived GitHub OAuth token for a short-lived GitHub Copilot API session token.
 */
export async function refreshCopilotSessionToken(githubOAuthToken: string): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}> {
  const res = await fetch(COPILOT_TOKEN_URL, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `token ${githubOAuthToken}`,
      'User-Agent': COPILOT_HEADERS['User-Agent'],
      'Editor-Version': COPILOT_HEADERS['Editor-Version'],
      'Editor-Plugin-Version': COPILOT_HEADERS['Editor-Plugin-Version'],
    },
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub Copilot token exchange failed (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as CopilotSessionTokenResponse;
  if (!data.token) {
    throw new Error('GitHub Copilot token response missing session token');
  }

  return {
    accessToken: data.token,
    refreshToken: githubOAuthToken,
    expiresAt: typeof data.expires_at === 'number' ? data.expires_at * 1000 : Date.now() + 25 * 60_000,
  };
}

export async function loginWithCopilotInBrowser(): Promise<CopilotOAuthResult> {
  try {
    const codeRes = await fetch(GITHUB_DEVICE_CODE_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: GITHUB_COPILOT_CLIENT_ID,
        scope: 'read:user',
      }),
    });

    if (!codeRes.ok) {
      const errText = await codeRes.text();
      return {
        success: false,
        error: `Failed to initiate GitHub Copilot login (${codeRes.status}): ${errText}`,
      };
    }

    const codeData = (await codeRes.json()) as DeviceCodeResponse;
    const { device_code: deviceCode, user_code: userCode, verification_uri: verificationUri } = codeData;

    if (!deviceCode || !verificationUri) {
      return {
        success: false,
        error: 'GitHub device code response missing device_code or verification_uri',
      };
    }

    if (userCode) {
      try {
        clipboard?.writeText?.(userCode);
      } catch {
        // Ignore clipboard errors in headless environments
      }
    }

    void shell.openExternal(verificationUri);

    let pollIntervalMs = (codeData.interval ?? 5) * 1000;
    const expiresMs =
      typeof codeData.expires_in === 'number'
        ? Math.min(codeData.expires_in * 1000, DEFAULT_TIMEOUT_MS)
        : DEFAULT_TIMEOUT_MS;
    const deadline = Date.now() + expiresMs;

    while (Date.now() < deadline) {
      // oxlint-disable-next-line eslint/no-await-in-loop
      await sleep(pollIntervalMs);

      // oxlint-disable-next-line eslint/no-await-in-loop
      const tokenRes = await fetch(GITHUB_ACCESS_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          client_id: GITHUB_COPILOT_CLIENT_ID,
          device_code: deviceCode,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        }),
      });

      if (!tokenRes.ok) {
        // oxlint-disable-next-line eslint/no-await-in-loop
        const errText = await tokenRes.text();
        return {
          success: false,
          error: `GitHub token polling failed (${tokenRes.status}): ${errText}`,
        };
      }

      // oxlint-disable-next-line eslint/no-await-in-loop
      const tokenData = (await tokenRes.json()) as AccessTokenPollResponse;

      if (tokenData.error === 'authorization_pending') {
        continue;
      }
      if (tokenData.error === 'slow_down') {
        pollIntervalMs = ((tokenData.interval ?? 5) + 5) * 1000;
        continue;
      }
      if (tokenData.error) {
        return {
          success: false,
          error: tokenData.error_description || tokenData.error,
        };
      }

      if (tokenData.access_token) {
        const githubOAuthToken = tokenData.access_token;

        // Fetch GitHub user profile for display label
        let email = 'GitHub Copilot';
        let name = 'GitHub User';
        try {
          const userRes = await fetch(GITHUB_USER_URL, {
            headers: {
              Accept: 'application/json',
              Authorization: `token ${githubOAuthToken}`,
              'User-Agent': COPILOT_HEADERS['User-Agent'],
            },
          });
          if (userRes.ok) {
            const userData = (await userRes.json()) as { login?: string; email?: string; name?: string };
            email = userData.email || userData.login || email;
            name = userData.name || userData.login || name;
          }
        } catch {
          // ignore profile fetch error
        }

        // Exchange GitHub OAuth token for Copilot session token
        const session = await refreshCopilotSessionToken(githubOAuthToken);

        return {
          success: true,
          email,
          name,
          userCode,
          accessToken: session.accessToken,
          refreshToken: githubOAuthToken,
          expiresAt: session.expiresAt,
          models: DEFAULT_COPILOT_MODELS,
        };
      }
    }

    return {
      success: false,
      error: userCode ? `GitHub Copilot login timed out (device code: ${userCode})` : 'GitHub Copilot login timed out',
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
