/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import * as http from 'http';
import type { GatewayStore } from './gatewayStore';
import type { ComboRouter, ChatCompletionRequest } from './comboRouter';
import {
  transformAnthropicSseLine,
  convertAnthropicToOpenAiResponse,
  type AnthropicStreamState,
} from './anthropicAdapter';
import { estimateUsageCost } from '@/common/costs/priceTable';
import { createLogger } from '@/common/utils/logger';
const logger = createLogger('gatewayServer');

type ParsedUsageMetrics = {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  cacheWriteTokens: number;
  thoughtTokens: number;
  providerCost?: number;
};

function mergeUsageObject(target: ParsedUsageMetrics, raw: Record<string, unknown>): void {
  const prompt = Number(raw.prompt_tokens ?? raw.input_tokens);
  if (Number.isFinite(prompt) && prompt > 0) target.promptTokens = prompt;

  const completion = Number(raw.completion_tokens ?? raw.output_tokens);
  if (Number.isFinite(completion) && completion > 0) target.completionTokens = completion;

  const promptDetails = raw.prompt_tokens_details as Record<string, unknown> | undefined;
  const cached = Number(promptDetails?.cached_tokens ?? raw.cache_read_input_tokens ?? raw.cached_tokens);
  if (Number.isFinite(cached) && cached > 0) target.cachedTokens = cached;

  const cacheWrite = Number(raw.cache_creation_input_tokens ?? promptDetails?.cache_write_tokens);
  if (Number.isFinite(cacheWrite) && cacheWrite > 0) target.cacheWriteTokens = cacheWrite;

  const completionDetails = raw.completion_tokens_details as Record<string, unknown> | undefined;
  const thought = Number(completionDetails?.reasoning_tokens ?? raw.reasoning_tokens ?? raw.thought_tokens);
  if (Number.isFinite(thought) && thought > 0) target.thoughtTokens = thought;

  const cost = Number(raw.cost ?? raw.total_cost);
  if (Number.isFinite(cost) && cost >= 0) target.providerCost = cost;
}

function readHeaderCost(headers: Headers): number | undefined {
  for (const key of ['x-cost', 'x-openrouter-cost', 'x-usage-cost']) {
    const val = headers.get(key);
    if (val !== null) {
      const parsed = Number(val);
      if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    }
  }
  return undefined;
}

function resolveTelemetryCost(
  targetModel: string,
  metrics: ParsedUsageMetrics,
  isAnthropic: boolean
): { amount: number; currency: string } | undefined {
  if (metrics.providerCost !== undefined) {
    return { amount: metrics.providerCost, currency: 'USD' };
  }
  const uncachedInput =
    !isAnthropic && metrics.cachedTokens > 0 && metrics.promptTokens >= metrics.cachedTokens
      ? metrics.promptTokens - metrics.cachedTokens
      : metrics.promptTokens;
  const est = estimateUsageCost(targetModel, {
    total_tokens: uncachedInput + metrics.completionTokens + metrics.cachedTokens + metrics.cacheWriteTokens,
    breakdown: {
      input_tokens: uncachedInput,
      output_tokens: metrics.completionTokens,
      ...(metrics.cachedTokens > 0 ? { cached_read_tokens: metrics.cachedTokens } : {}),
      ...(metrics.cacheWriteTokens > 0 ? { cached_write_tokens: metrics.cacheWriteTokens } : {}),
      ...(metrics.thoughtTokens > 0 ? { thought_tokens: metrics.thoughtTokens } : {}),
    },
  });
  return est ? { amount: est.amount, currency: est.currency } : undefined;
}

export class GatewayServer {
  private server: http.Server | null = null;
  private store: GatewayStore;
  private router: ComboRouter;
  private port = 13408;

  constructor(store: GatewayStore, router: ComboRouter) {
    this.store = store;
    this.router = router;
  }

  getPort(): number {
    return this.port;
  }

  start(preferredPort = 13408): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server = http.createServer(async (req, res) => {
        // Set CORS headers
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-api-key');

        if (req.method === 'OPTIONS') {
          res.writeHead(204);
          res.end();
          return;
        }

        const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);

        // Health check
        if (url.pathname === '/health' || url.pathname === '/v1/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok', port: this.port }));
          return;
        }

        // List models / combos
        if (url.pathname === '/v1/models' && req.method === 'GET') {
          const combos = this.store.getCombos().filter((c) => c.enabled);
          const accounts = this.store.getAccounts().filter((a) => a.enabled);

          const modelItems: Array<{ id: string; object: string; created: number; owned_by: string }> = [];

          // Add combos as models
          for (const c of combos) {
            modelItems.push({
              id: c.name,
              object: 'model',
              created: Math.floor(Date.now() / 1000),
              owned_by: 'aionui-combo',
            });
            if (c.id !== c.name) {
              modelItems.push({
                id: c.id,
                object: 'model',
                created: Math.floor(Date.now() / 1000),
                owned_by: 'aionui-combo',
              });
            }
          }

          // Add unique models from accounts
          const seen = new Set<string>();
          for (const acc of accounts) {
            for (const m of acc.models) {
              if (!seen.has(m)) {
                seen.add(m);
                modelItems.push({
                  id: m,
                  object: 'model',
                  created: Math.floor(Date.now() / 1000),
                  owned_by: acc.name,
                });
              }
            }
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ object: 'list', data: modelItems }));
          return;
        }

        // Chat completions
        if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });

          req.on('end', async () => {
            try {
              const reqBody: ChatCompletionRequest = JSON.parse(body);
              const startTime = Date.now();

              // If streaming requested, pipe upstream stream
              if (reqBody.stream) {
                const { response, targetAccount, targetModel, isAnthropic, fallbackAttempts, status } =
                  await this.router.executeChat(reqBody);
                res.writeHead(200, {
                  'Content-Type': 'text/event-stream',
                  'Cache-Control': 'no-cache',
                  Connection: 'keep-alive',
                });

                const metrics: ParsedUsageMetrics = {
                  promptTokens: 0,
                  completionTokens: 0,
                  cachedTokens: 0,
                  cacheWriteTokens: 0,
                  thoughtTokens: 0,
                  providerCost: readHeaderCost(response.headers),
                };
                let streamedChars = 0;

                if (response.body) {
                  const reader = response.body.getReader();
                  const decoder = new TextDecoder();

                  const parseOpenAiSseLine = (rawLine: string) => {
                    const line = rawLine.trim();
                    if (!line.startsWith('data:') || line.includes('[DONE]')) return;
                    try {
                      const parsed = JSON.parse(line.slice(5).trim()) as { usage?: Record<string, unknown> };
                      if (parsed.usage && typeof parsed.usage === 'object') {
                        mergeUsageObject(metrics, parsed.usage);
                      }
                    } catch {
                      // Non-json SSE data line
                    }
                  };

                  try {
                    if (isAnthropic) {
                      const anthropicState: AnthropicStreamState = {
                        id: `ant-${Date.now()}`,
                        model: targetModel,
                        inputTokens: 0,
                        outputTokens: 0,
                        cachedTokens: 0,
                        thoughtTokens: 0,
                      };
                      let buffer = '';

                      while (true) {
                        // oxlint-disable-next-line eslint/no-await-in-loop
                        const { done, value } = await reader.read();
                        if (done) break;

                        buffer += decoder.decode(value, { stream: true });
                        const lines = buffer.split('\n');
                        buffer = lines.pop() || '';

                        for (const line of lines) {
                          transformAnthropicSseLine(line, anthropicState, (chunk) => {
                            streamedChars += chunk.length;
                            res.write(chunk);
                          });
                        }
                      }
                      if (buffer.trim()) {
                        transformAnthropicSseLine(buffer, anthropicState, (chunk) => {
                          streamedChars += chunk.length;
                          res.write(chunk);
                        });
                      }
                      metrics.promptTokens = anthropicState.inputTokens;
                      metrics.completionTokens = anthropicState.outputTokens;
                      metrics.cachedTokens = anthropicState.cachedTokens;
                      metrics.thoughtTokens = anthropicState.thoughtTokens;
                    } else {
                      // Standard OpenAI-compatible SSE stream with proper line buffering
                      let sseBuffer = '';
                      while (true) {
                        // oxlint-disable-next-line eslint/no-await-in-loop
                        const { done, value } = await reader.read();
                        if (done) break;

                        const textChunk = decoder.decode(value, { stream: true });
                        streamedChars += textChunk.length;
                        res.write(textChunk);

                        sseBuffer += textChunk;
                        const lines = sseBuffer.split('\n');
                        sseBuffer = lines.pop() || '';
                        for (const line of lines) {
                          parseOpenAiSseLine(line);
                        }
                      }
                      const trailing = sseBuffer + decoder.decode();
                      if (trailing.trim()) {
                        for (const line of trailing.split('\n')) {
                          parseOpenAiSseLine(line);
                        }
                      }
                    }
                  } finally {
                    res.end();
                  }

                  // If usage wasn't reported by upstream, estimate roughly
                  if (metrics.promptTokens === 0 && metrics.completionTokens === 0) {
                    const promptStr = JSON.stringify(reqBody.messages || '');
                    metrics.promptTokens = Math.max(1, Math.round(promptStr.length / 4));
                    metrics.completionTokens = Math.max(1, Math.round(streamedChars / 4));
                  }

                  this.router.logExecution({
                    startTime,
                    reqModel: reqBody.model,
                    resolvedAccount: targetAccount,
                    resolvedModel: targetModel,
                    fallbackAttempts,
                    tokens: {
                      promptTokens: metrics.promptTokens,
                      completionTokens: metrics.completionTokens,
                      cachedTokens: metrics.cachedTokens,
                      ...(metrics.cachedTokens > 0 ? { cacheReadTokens: metrics.cachedTokens } : {}),
                      ...(metrics.cacheWriteTokens > 0 ? { cacheWriteTokens: metrics.cacheWriteTokens } : {}),
                      thoughtTokens: metrics.thoughtTokens,
                      totalTokens: metrics.promptTokens + metrics.completionTokens,
                    },
                    statusCode: 200,
                    status,
                    costEstimate: resolveTelemetryCost(targetModel, metrics, isAnthropic),
                  });
                } else {
                  res.end();
                }
                return;
              }

              // Non-streaming request
              const { response, targetAccount, targetModel, isAnthropic, fallbackAttempts, status } =
                await this.router.executeChat(reqBody);
              const rawData = await response.json();
              const data = isAnthropic
                ? convertAnthropicToOpenAiResponse(rawData as Record<string, unknown>, targetModel)
                : rawData;

              const metrics: ParsedUsageMetrics = {
                promptTokens: 0,
                completionTokens: 0,
                cachedTokens: 0,
                cacheWriteTokens: 0,
                thoughtTokens: 0,
                providerCost: readHeaderCost(response.headers),
              };

              if (data && typeof data === 'object' && 'usage' in data) {
                const u = (data as { usage?: Record<string, unknown> }).usage;
                if (u && typeof u === 'object') {
                  mergeUsageObject(metrics, u);
                }
              }

              this.router.logExecution({
                startTime,
                reqModel: reqBody.model,
                resolvedAccount: targetAccount,
                resolvedModel: targetModel,
                fallbackAttempts,
                tokens: {
                  promptTokens: metrics.promptTokens,
                  completionTokens: metrics.completionTokens,
                  cachedTokens: metrics.cachedTokens,
                  ...(metrics.cachedTokens > 0 ? { cacheReadTokens: metrics.cachedTokens } : {}),
                  ...(metrics.cacheWriteTokens > 0 ? { cacheWriteTokens: metrics.cacheWriteTokens } : {}),
                  thoughtTokens: metrics.thoughtTokens,
                  totalTokens: metrics.promptTokens + metrics.completionTokens,
                },
                statusCode: response.status,
                status,
                costEstimate: resolveTelemetryCost(targetModel, metrics, isAnthropic),
              });

              res.writeHead(response.status, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify(data));
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              console.error('[GatewayServer] Error processing chat completion:', err);
              if (!res.headersSent) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(
                  JSON.stringify({
                    error: { message: msg, type: 'gateway_error', code: 500 },
                  })
                );
              }
            }
          });
          return;
        }

        // 404 Not Found
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Endpoint not found' }));
      });

      this.server.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE') {
          console.warn(`[GatewayServer] Port ${this.port} in use, trying next port...`);
          this.port += 1;
          this.server?.listen(this.port, '127.0.0.1');
        } else {
          reject(err);
        }
      });

      this.port = preferredPort;
      this.server.listen(this.port, '127.0.0.1', () => {
        logger.info(`[GatewayServer] AionUi Native Gateway listening on http://127.0.0.1:${this.port}`);
        resolve(this.port);
      });
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      if (this.server) {
        this.server.close(() => {
          this.server = null;
          resolve();
        });
      } else {
        resolve();
      }
    });
  }
}
