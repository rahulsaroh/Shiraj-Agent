/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserWindow } from 'electron';
import type { GatewayAccount, GatewayCombo, GatewayTelemetryLog } from '@/common/types/gateway/gatewayTypes';
import type { GatewayStore } from './gatewayStore';
import type { QuotaMonitor } from './quotaMonitor';
import { isAnthropicNative, convertOpenAiToAnthropicPayload } from './anthropicAdapter';
import { KeyPool } from './keyPool';
import { refreshOpenAIToken } from '../oauth/openaiOAuthService';
import { refreshClaudeToken } from '../oauth/claudeOAuthService';
import { COPILOT_HEADERS, refreshCopilotSessionToken } from '../oauth/copilotOAuthService';

type FallbackRecord = {
  accountId: string;
  accountName: string;
  model: string;
  error: string;
  statusCode?: number;
};

const DEFAULT_UPSTREAM_TIMEOUT_MS = 60_000;

export type ExecuteChatOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

export type ChatCompletionRequest = {
  model: string;
  messages: unknown[];
  stream?: boolean;
  temperature?: number;
  max_tokens?: number;
  [key: string]: unknown;
};

export class ComboRouter {
  private store: GatewayStore;
  private quotaMonitor: QuotaMonitor;
  private roundRobinIndices: Map<string, number> = new Map();
  private keyPool = new KeyPool();

  /** Clear remembered key failures for one account. */
  resetKeys(accountId: string): void {
    this.keyPool.reset(accountId);
  }

  constructor(store: GatewayStore, quotaMonitor: QuotaMonitor) {
    this.store = store;
    this.quotaMonitor = quotaMonitor;
  }

  private broadcastLog(log: GatewayTelemetryLog): void {
    try {
      const windows = BrowserWindow.getAllWindows();
      for (const win of windows) {
        if (!win.isDestroyed()) {
          win.webContents.send('gateway:logAdded', log);
        }
      }
    } catch {
      // Window might not be ready or in headless mode
    }
  }

  private broadcastQuotaUpdate(account: GatewayAccount): void {
    try {
      const windows = BrowserWindow.getAllWindows();
      for (const win of windows) {
        if (!win.isDestroyed()) {
          win.webContents.send('gateway:quotaUpdated', account);
        }
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Resolve targets for the requested model name.
   */
  resolveTargets(modelName: string): {
    combo?: GatewayCombo;
    targets: Array<{ account: GatewayAccount; model: string }>;
  } {
    // 1. Check if model matches a Combo (by id, name, or combo:<id>)
    const cleanName = modelName.replace(/^combo:/i, '').trim();
    const combos = this.store.getCombos().filter((c) => c.enabled);
    const matchedCombo = combos.find((c) => c.id === cleanName || c.name.toLowerCase() === cleanName.toLowerCase());

    if (matchedCombo && matchedCombo.targets.length > 0) {
      let targets = [...matchedCombo.targets];
      if (matchedCombo.strategy === 'round-robin' && targets.length > 1) {
        const curIdx = this.roundRobinIndices.get(matchedCombo.id) ?? 0;
        const nextIdx = (curIdx + 1) % targets.length;
        this.roundRobinIndices.set(matchedCombo.id, nextIdx);
        // Rotate so curIdx is first
        targets = [...targets.slice(curIdx), ...targets.slice(0, curIdx)];
      }

      const resolved = targets
        .map((t) => {
          const acc = this.store.getAccount(t.accountId);
          return acc ? { account: acc, model: t.model } : null;
        })
        .filter((t): t is { account: GatewayAccount; model: string } => t !== null);

      return { combo: matchedCombo, targets: resolved };
    }

    // 2. Check if model has format "accountId:modelName" or "accountName:modelName"
    const allAccounts = this.store.getAccounts().filter((a) => a.enabled);
    if (modelName.includes(':')) {
      const parts = modelName.split(':');
      const accountKey = parts[0];
      const actualModel = parts.slice(1).join(':');
      const acc = this.store.getAccount(accountKey) ?? allAccounts.find((a) => a.name === accountKey);
      if (acc && acc.enabled) {
        return { targets: [{ account: acc, model: actualModel }] };
      }
    }

    // 3. Fallback: match by model name across all enabled accounts
    const matchedAccounts = allAccounts.filter((a) => a.models.includes(modelName));
    if (matchedAccounts.length > 0) {
      return {
        targets: matchedAccounts.map((acc) => ({ account: acc, model: modelName })),
      };
    }

    // 4. Default: try the first enabled account
    if (allAccounts.length > 0) {
      return {
        targets: [{ account: allAccounts[0], model: modelName }],
      };
    }

    return { targets: [] };
  }

  /**
   * Execute chat completion with automatic fallback across targets.
   */
  async executeChat(
    reqBody: ChatCompletionRequest,
    _onChunk?: (chunk: string) => void,
    options?: ExecuteChatOptions
  ): Promise<{
    response: Response;
    targetAccount: GatewayAccount;
    targetModel: string;
    isAnthropic: boolean;
    fallbackAttempts: FallbackRecord[];
    status: 'success' | 'fallback_success';
  }> {
    const startTime = Date.now();
    const { targets } = this.resolveTargets(reqBody.model);
    const timeoutMs = options?.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
    const callerSignal = options?.signal;

    if (targets.length === 0) {
      throw new Error(`[Gateway] No active provider accounts available for model "${reqBody.model}"`);
    }

    const fallbackAttempts: FallbackRecord[] = [];

    // oxlint-disable-next-line eslint/no-await-in-loop
    for (let i = 0; i < targets.length; i++) {
      if (callerSignal?.aborted) {
        throw callerSignal.reason instanceof Error
          ? callerSignal.reason
          : new Error('[Gateway] Request aborted by client');
      }

      const { account, model } = targets[i];

      // Check quota cooldown
      if (!this.quotaMonitor.isAccountAvailable(account)) {
        fallbackAttempts.push({
          accountId: account.id,
          accountName: account.name,
          model,
          error: `Account is currently cooling down (${account.status})`,
        });
        continue;
      }

      const targetController = new AbortController();
      let timedOut = false;
      const onCallerAbort = () => {
        targetController.abort(callerSignal?.reason ?? new Error('[Gateway] Request aborted by client'));
      };
      callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
      const connectTimer =
        timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              targetController.abort(new Error(`[Gateway] Upstream connect timeout after ${timeoutMs}ms`));
            }, timeoutMs)
          : undefined;

      const clearConnectTimer = () => {
        if (connectTimer !== undefined) clearTimeout(connectTimer);
      };

      try {
        await this.ensureFreshOAuthToken(account);

        const isAnthropic = isAnthropicNative(account.baseUrl, account.platform);
        const upstreamUrl = this.buildUpstreamUrl(account.baseUrl, account.platform);
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };

        if (isAnthropic) {
          headers['anthropic-version'] = '2023-06-01';
        }
        if (account.oauth?.provider === 'openai' && account.oauth.accountId) {
          headers['ChatGPT-Account-Id'] = account.oauth.accountId;
        }
        if (account.platform === 'github_copilot' || account.oauth?.provider === 'github_copilot') {
          Object.assign(headers, COPILOT_HEADERS);
        }

        const injectedStreamOptions = Boolean(reqBody.stream && !isAnthropic && !('stream_options' in reqBody));
        const basePayload = isAnthropic
          ? convertOpenAiToAnthropicPayload(reqBody, model)
          : {
              ...reqBody,
              model,
              ...(injectedStreamOptions ? { stream_options: { include_usage: true } } : {}),
            };

        const sendRequest = (requestPayload: Record<string, unknown>) =>
          this.keyPool.execute(account.id, account.apiKey, (key) => {
            const isAnthropicOAuth =
              isAnthropic && (account.oauth?.provider === 'anthropic' || key.startsWith('sk-ant-oat'));
            const authHeaders: Record<string, string> = isAnthropicOAuth
              ? {
                  Authorization: `Bearer ${key}`,
                  'anthropic-beta': 'oauth-2025-04-20',
                }
              : isAnthropic
                ? { 'x-api-key': key }
                : { Authorization: `Bearer ${key}` };

            return fetch(upstreamUrl, {
              method: 'POST',
              headers: {
                ...headers,
                ...authHeaders,
              },
              body: JSON.stringify(requestPayload),
              signal: targetController.signal,
            });
          });

        // oxlint-disable-next-line eslint/no-await-in-loop
        let res = await sendRequest(basePayload as Record<string, unknown>);
        let errText: string | null = null;

        // Some legacy OpenAI-compatible endpoints reject `stream_options`; retry once without it.
        if (!res.ok && res.status === 400 && injectedStreamOptions) {
          // oxlint-disable-next-line eslint/no-await-in-loop
          errText = await res.text();
          if (/stream_options|include_usage|unrecognized|extra_forbidden/i.test(errText)) {
            const { stream_options: _dropped, ...fallbackPayload } = basePayload as Record<string, unknown>;
            // oxlint-disable-next-line eslint/no-await-in-loop
            res = await sendRequest(fallbackPayload);
            errText = null;
          }
        }

        clearConnectTimer();

        // Record headers for quota tracking
        const resHeaders: Record<string, string> = {};
        res.headers.forEach((val, key) => {
          resHeaders[key] = val;
        });
        this.quotaMonitor.handleResponse(account, res.status, resHeaders);
        this.broadcastQuotaUpdate(account);

        // Check if upstream failed (429, 401, 5xx, etc.)
        if (!res.ok) {
          // oxlint-disable-next-line eslint/no-await-in-loop
          const finalErrText = errText ?? (await res.text());
          fallbackAttempts.push({
            accountId: account.id,
            accountName: account.name,
            model,
            error: finalErrText.slice(0, 300),
            statusCode: res.status,
          });

          // If there are more fallback targets, try the next one!
          if (i < targets.length - 1) {
            callerSignal?.removeEventListener('abort', onCallerAbort);
            console.warn(`[Gateway] Target ${account.name} failed (${res.status}). Falling back to next target...`);
            continue;
          }

          callerSignal?.removeEventListener('abort', onCallerAbort);
          // If no more targets, log failure and throw
          this.logExecution({
            startTime,
            reqModel: reqBody.model,
            resolvedAccount: account,
            resolvedModel: model,
            fallbackAttempts,
            tokens: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
            statusCode: res.status,
            status: 'failed',
          });
          throw new Error(`[Gateway] Upstream error (${res.status}): ${finalErrText}`);
        }

        // Upstream succeeded! Caller (GatewayServer) logs once after reading actual token usage.
        // Keep the caller's abort listener active while the response body is being consumed,
        // and remove it as soon as the stream completes, errors, or is cancelled.
        let finalResponse = res;
        if (callerSignal) {
          let listenerRemoved = false;
          const cleanupAbortListener = () => {
            if (listenerRemoved) return;
            listenerRemoved = true;
            callerSignal.removeEventListener('abort', onCallerAbort);
          };

          if (!res.body) {
            cleanupAbortListener();
          } else {
            const upstreamReader = res.body.getReader();
            const wrappedBody = new ReadableStream<Uint8Array>({
              async pull(controller) {
                try {
                  const { done, value } = await upstreamReader.read();
                  if (done) {
                    cleanupAbortListener();
                    controller.close();
                    return;
                  }
                  controller.enqueue(value);
                } catch (streamErr) {
                  cleanupAbortListener();
                  controller.error(streamErr);
                }
              },
              async cancel(reason) {
                cleanupAbortListener();
                try {
                  await upstreamReader.cancel(reason);
                } catch {
                  // Ignore reader cancel errors during teardown
                }
              },
            });
            finalResponse = new Response(wrappedBody, {
              status: res.status,
              statusText: res.statusText,
              headers: res.headers,
            });
          }
        }

        const status: 'success' | 'fallback_success' = fallbackAttempts.length > 0 ? 'fallback_success' : 'success';
        return {
          response: finalResponse,
          targetAccount: account,
          targetModel: model,
          isAnthropic,
          fallbackAttempts,
          status,
        };
      } catch (err) {
        clearConnectTimer();
        callerSignal?.removeEventListener('abort', onCallerAbort);
        // Do not fall back to another upstream if the caller explicitly cancelled.
        if (callerSignal?.aborted) {
          throw err;
        }
        const errorMsg = timedOut
          ? `Upstream connect timeout after ${timeoutMs}ms`
          : err instanceof Error
            ? err.message
            : String(err);
        fallbackAttempts.push({
          accountId: account.id,
          accountName: account.name,
          model,
          error: errorMsg,
        });

        if (i < targets.length - 1) {
          console.warn(`[Gateway] Error connecting to ${account.name}: ${errorMsg}. Falling back...`);
          continue;
        }

        this.logExecution({
          startTime,
          reqModel: reqBody.model,
          resolvedAccount: account,
          resolvedModel: model,
          fallbackAttempts,
          tokens: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          statusCode: timedOut ? 504 : 500,
          status: 'failed',
        });
        throw timedOut ? new Error(`[Gateway] ${errorMsg}`) : err;
      }
    }

    throw new Error(`[Gateway] All fallback targets failed for "${reqBody.model}"`);
  }

  logExecution(params: {
    startTime: number;
    reqModel: string;
    resolvedAccount: GatewayAccount;
    resolvedModel: string;
    fallbackAttempts: FallbackRecord[];
    tokens: {
      promptTokens: number;
      completionTokens: number;
      cachedTokens?: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
      thoughtTokens?: number;
      totalTokens: number;
    };
    statusCode: number;
    status: 'success' | 'fallback_success' | 'failed';
    costEstimate?: {
      amount: number;
      currency: string;
    };
  }): void {
    const log: GatewayTelemetryLog = {
      id: `gw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: params.startTime,
      requestedModelOrCombo: params.reqModel,
      resolvedAccountId: params.resolvedAccount.id,
      resolvedAccountName: params.resolvedAccount.name,
      resolvedModel: params.resolvedModel,
      fallbackAttempts: params.fallbackAttempts,
      tokens: params.tokens,
      latencyMs: Date.now() - params.startTime,
      statusCode: params.statusCode,
      status: params.status,
      ...(params.costEstimate ? { costEstimate: params.costEstimate } : {}),
    };

    this.store.addLog(log);
    this.broadcastLog(log);
  }

  private async ensureFreshOAuthToken(account: GatewayAccount): Promise<void> {
    const oauth = account.oauth;
    if (!oauth?.refreshToken || !oauth.expiresAt) return;
    if (oauth.expiresAt - Date.now() > 60_000) return;

    try {
      const refreshed =
        oauth.provider === 'openai'
          ? await refreshOpenAIToken(oauth.refreshToken)
          : oauth.provider === 'anthropic'
            ? await refreshClaudeToken(oauth.refreshToken)
            : oauth.provider === 'github_copilot'
              ? await refreshCopilotSessionToken(oauth.refreshToken)
              : null;
      if (!refreshed) return;

      account.apiKey = refreshed.accessToken;
      account.oauth = {
        ...oauth,
        refreshToken: refreshed.refreshToken ?? oauth.refreshToken,
        expiresAt: refreshed.expiresAt ?? oauth.expiresAt,
      };
      this.store.saveAccount(account);
      this.keyPool.reset(account.id);
    } catch (err) {
      console.warn(`[Gateway] OAuth token refresh failed for ${account.name}:`, err);
    }
  }

  private buildUpstreamUrl(baseUrl: string, platform: string): string {
    let clean = baseUrl.trim().replace(/\/+$/, '');
    if (isAnthropicNative(baseUrl, platform)) {
      if (!clean.endsWith('/v1/messages')) {
        clean = clean.endsWith('/v1') ? `${clean}/messages` : `${clean}/v1/messages`;
      }
      return clean;
    }
    if (platform === 'gemini') {
      if (!clean.includes('/openai')) {
        clean = `${clean}/openai`;
      }
      if (!clean.endsWith('/chat/completions')) {
        clean = `${clean}/chat/completions`;
      }
      return clean;
    }
    if (platform === 'github_copilot') {
      return clean.endsWith('/chat/completions') ? clean : `${clean}/chat/completions`;
    }
    if (!clean.endsWith('/chat/completions')) {
      if (clean.endsWith('/v1')) {
        clean = `${clean}/chat/completions`;
      } else {
        clean = `${clean}/v1/chat/completions`;
      }
    }
    return clean;
  }
}
