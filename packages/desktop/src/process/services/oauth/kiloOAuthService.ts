/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { shell } from 'electron';

const KILO_API_BASE = process.env.KILO_API_BASE || 'https://api.kilo.ai';
const KILO_GATEWAY_MODELS_URL = 'https://ai-gateway.kilo.ai/api/v1/models';
const POLL_INTERVAL_MS = 2500;
const DEFAULT_TIMEOUT_MS = 180_000;

export const DEFAULT_KILO_FREE_MODELS = [
  'kilo/auto-free',
  'deepseek/deepseek-r1:free',
  'qwen/qwen3-coder:free',
  'minimax/minimax-m2.1:free',
];

export type KiloOAuthResult = {
  success: boolean;
  email?: string;
  name?: string;
  accessToken?: string;
  models?: string[];
  error?: string;
};

type DeviceCodeCreateResponse = {
  code?: string;
  verificationUrl?: string;
  verification_uri?: string;
  expiresIn?: number;
  expires_in?: number;
};

type DeviceCodePollResponse = {
  status?: string;
  token?: string;
  access_token?: string;
  userEmail?: string;
  email?: string;
  error?: string;
};

/**
 * Fetch available free models from the Kilo AI Gateway catalog.
 */
export async function fetchKiloFreeModels(): Promise<string[]> {
  try {
    const res = await fetch(KILO_GATEWAY_MODELS_URL);
    if (!res.ok) return DEFAULT_KILO_FREE_MODELS;
    const data = (await res.json()) as {
      data?: Array<{
        id?: string;
        pricing?: { prompt?: string | number; completion?: string | number };
      }>;
    };
    if (!Array.isArray(data.data)) return DEFAULT_KILO_FREE_MODELS;

    const freeIds = data.data
      .filter((m) => {
        if (!m.id) return false;
        if (m.id.endsWith(':free') || m.id.includes('auto-free')) return true;
        const p = Number(m.pricing?.prompt);
        const c = Number(m.pricing?.completion);
        return Number.isFinite(p) && Number.isFinite(c) && p === 0 && c === 0;
      })
      .map((m) => m.id as string);

    return freeIds.length > 0 ? freeIds : DEFAULT_KILO_FREE_MODELS;
  } catch {
    return DEFAULT_KILO_FREE_MODELS;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function loginWithKiloInBrowser(): Promise<KiloOAuthResult> {
  try {
    const createRes = await fetch(`${KILO_API_BASE}/api/device-auth/codes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    if (!createRes.ok) {
      const errText = await createRes.text();
      return {
        success: false,
        error: `Failed to initiate Kilo Code login (${createRes.status}): ${errText}`,
      };
    }

    const codeData = (await createRes.json()) as DeviceCodeCreateResponse;
    const code = codeData.code;
    const verificationUrl = codeData.verificationUrl || codeData.verification_uri;
    const expiresInSec = codeData.expiresIn ?? codeData.expires_in;

    if (!code || !verificationUrl) {
      return {
        success: false,
        error: 'Kilo Code device auth response missing code or verificationUrl',
      };
    }

    void shell.openExternal(verificationUrl);

    const deadline =
      Date.now() +
      (typeof expiresInSec === 'number' ? Math.min(expiresInSec * 1000, DEFAULT_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS);

    while (Date.now() < deadline) {
      // oxlint-disable-next-line eslint/no-await-in-loop
      await sleep(POLL_INTERVAL_MS);

      // oxlint-disable-next-line eslint/no-await-in-loop
      const pollRes = await fetch(`${KILO_API_BASE}/api/device-auth/codes/${encodeURIComponent(code)}`);
      if (pollRes.status === 202 || pollRes.status === 404) {
        continue;
      }

      if (!pollRes.ok) {
        // oxlint-disable-next-line eslint/no-await-in-loop
        const errText = await pollRes.text();
        return {
          success: false,
          error: `Kilo Code login polling failed (${pollRes.status}): ${errText}`,
        };
      }

      // oxlint-disable-next-line eslint/no-await-in-loop
      const pollData = (await pollRes.json()) as DeviceCodePollResponse;
      const status = pollData.status?.toLowerCase();

      if (status === 'denied' || status === 'expired') {
        return {
          success: false,
          error: `Kilo Code authentication ${status}`,
        };
      }

      const token = pollData.token || pollData.access_token;
      if (status === 'approved' || token) {
        if (!token) {
          return { success: false, error: 'Kilo Code approved login without returning a token' };
        }
        const freeModels = await fetchKiloFreeModels();
        const email = pollData.userEmail || pollData.email || 'Kilo Code Account';
        return {
          success: true,
          email,
          name: email,
          accessToken: token,
          models: freeModels,
        };
      }
    }

    return { success: false, error: 'Kilo Code authentication timed out' };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
