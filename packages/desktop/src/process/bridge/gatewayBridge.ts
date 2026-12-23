/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcMain } from 'electron';
import { parseApiKeys } from '@/common/utils/protocolDetector';
import { getGatewayService } from '../services/gateway';
import { readAionrsSessionUsage } from '../backend';
import type { GatewayAccount, GatewayCombo } from '@/common/types/gateway/gatewayTypes';

export type GatewayFetchModelsParams = {
  baseUrl: string;
  apiKey?: string;
  platform?: string;
  isOAuth?: boolean;
};

export type GatewayFetchModelsResult = {
  success: boolean;
  models?: string[];
  error?: string;
};

/**
 * Fetch available model IDs from a provider endpoint in the main process,
 * bypassing renderer CSP/CORS restrictions while rotating across multiple keys.
 */
export async function fetchGatewayModels(params: GatewayFetchModelsParams): Promise<GatewayFetchModelsResult> {
  const baseUrl = params.baseUrl || '';
  if (!baseUrl.trim()) {
    return { success: false, error: 'Please enter a Base URL first' };
  }

  const keys = [...new Set(parseApiKeys(params.apiKey || ''))];
  try {
    let cleanUrl = baseUrl.trim().replace(/\/+$/, '');
    if (params.platform === 'gemini' && !cleanUrl.includes('/openai')) {
      cleanUrl = `${cleanUrl}/openai`;
    }
    const modelsEndpoint = cleanUrl.endsWith('/models') ? cleanUrl : `${cleanUrl}/models`;
    let res: Response | undefined;
    for (const apiKey of keys.length ? keys : ['']) {
      const headers: Record<string, string> = {};
      if (apiKey) {
        if (params.platform === 'anthropic' && !params.isOAuth) {
          headers['x-api-key'] = apiKey;
          headers['anthropic-version'] = '2023-06-01';
        } else {
          headers.Authorization = `Bearer ${apiKey}`;
        }
      }
      // oxlint-disable-next-line eslint/no-await-in-loop
      res = await fetch(modelsEndpoint, { headers });
      if (![401, 402, 429].includes(res.status)) break;
      // oxlint-disable-next-line eslint/no-await-in-loop
      await res.body?.cancel();
    }
    if (!res) {
      return { success: false, error: 'No response received' };
    }
    if (res.ok) {
      const data = (await res.json()) as { data?: Array<{ id?: string; name?: string }> };
      if (Array.isArray(data.data)) {
        const modelIds: string[] = data.data.map((m) => m.id || m.name || '').filter(Boolean);
        modelIds.sort((a, b) => {
          const aAg = a.startsWith('antigravity/') || a.startsWith('claude');
          const bAg = b.startsWith('antigravity/') || b.startsWith('claude');
          if (aAg && !bAg) return -1;
          if (!aAg && bAg) return 1;
          return a.localeCompare(b);
        });
        return { success: true, models: modelIds };
      }
    }
    return { success: false, error: `Server returned HTTP ${res.status}` };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function registerGatewayBridge(): void {
  const service = getGatewayService();
  const store = service.getStore();

  ipcMain.handle('gateway:getStatus', async () => {
    try {
      return { success: true, data: service.getStatus() };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:getAccounts', async () => {
    try {
      return { success: true, data: store.getAccounts() };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:saveAccount', async (_event, account: GatewayAccount) => {
    try {
      store.saveAccount(account);
      service.getRouter().resetKeys(account.id);
      await service.syncWithBackend();
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:deleteAccount', async (_event, id: string) => {
    try {
      store.deleteAccount(id);
      service.getRouter().resetKeys(id);
      void service.syncWithBackend();
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:getCombos', async () => {
    try {
      return { success: true, data: store.getCombos() };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:saveCombo', async (_event, combo: GatewayCombo) => {
    try {
      store.saveCombo(combo);
      void service.syncWithBackend();
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:deleteCombo', async (_event, id: string) => {
    try {
      store.deleteCombo(id);
      void service.syncWithBackend();
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:syncBackend', async () => {
    try {
      await service.syncWithBackend();
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:fetchModels', async (_event, params: GatewayFetchModelsParams) => {
    return fetchGatewayModels(params);
  });

  ipcMain.handle('gateway:getLogs', async (_event, params?: { limit?: number; offset?: number }) => {
    try {
      const res = store.getLogs(params?.limit ?? 100, params?.offset ?? 0);
      return { success: true, data: res };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:clearLogs', async () => {
    try {
      store.clearLogs();
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:resetCooldown', async (_event, accountId: string) => {
    try {
      store.updateAccountQuota(accountId, undefined, 'active', 0);
      service.getRouter().resetKeys(accountId);
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:googleOAuthLogin', async () => {
    try {
      const { loginWithGoogleInBrowser } = await import('../services/oauth/googleOAuthService');
      const res = await loginWithGoogleInBrowser();
      return res;
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:openaiOAuthLogin', async () => {
    try {
      const { loginWithOpenAIInBrowser } = await import('../services/oauth/openaiOAuthService');
      const res = await loginWithOpenAIInBrowser();
      return res;
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:claudeOAuthLogin', async () => {
    try {
      const { loginWithClaudeInBrowser } = await import('../services/oauth/claudeOAuthService');
      const res = await loginWithClaudeInBrowser();
      return res;
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:kiloOAuthLogin', async () => {
    try {
      const { loginWithKiloInBrowser } = await import('../services/oauth/kiloOAuthService');
      const res = await loginWithKiloInBrowser();
      return res;
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('gateway:copilotOAuthLogin', async () => {
    try {
      const { loginWithCopilotInBrowser } = await import('../services/oauth/copilotOAuthService');
      const res = await loginWithCopilotInBrowser();
      return res;
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('aionrs:getSessionUsage', async (_event, conversationId: string) => {
    try {
      const snapshot = await readAionrsSessionUsage(conversationId, {
        resolveModel: (model) => service.resolveModelForPricing(model),
      });
      return { success: true, data: snapshot };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}
