/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { GatewayStore } from './gatewayStore';
import { QuotaMonitor } from './quotaMonitor';
import { ComboRouter } from './comboRouter';
import { GatewayServer } from './gatewayServer';
import type { GatewayStatus } from '@/common/types/gateway/gatewayTypes';

class GatewayServiceManager {
  private store: GatewayStore;
  private quotaMonitor: QuotaMonitor;
  private router: ComboRouter;
  private server: GatewayServer;
  private isStarted = false;

  constructor() {
    this.store = new GatewayStore();
    this.quotaMonitor = new QuotaMonitor(this.store);
    this.router = new ComboRouter(this.store, this.quotaMonitor);
    this.server = new GatewayServer(this.store, this.router);
  }

  async start(): Promise<number> {
    if (this.isStarted) {
      return this.server.getPort();
    }
    const port = await this.server.start();
    this.isStarted = true;
    return port;
  }

  async stop(): Promise<void> {
    if (!this.isStarted) return;
    await this.server.stop();
    this.isStarted = false;
  }

  getStore(): GatewayStore {
    return this.store;
  }

  getQuotaMonitor(): QuotaMonitor {
    return this.quotaMonitor;
  }

  getRouter(): ComboRouter {
    return this.router;
  }

  getServer(): GatewayServer {
    return this.server;
  }

  /**
   * Resolve a requested gateway model or combo name (e.g. "Kilo" or "Account:model")
   * to its actual upstream model ID for accurate pricing.
   */
  resolveModelForPricing(requestedModel: string): string | undefined {
    const trimmed = requestedModel.trim();
    if (!trimmed) return undefined;

    // Prefer the most recent successful telemetry log for this requested model/combo
    const recentLogs = this.store.getLogs(50, 0).logs;
    const recentMatch = recentLogs.find(
      (log) =>
        log.status !== 'failed' &&
        log.requestedModelOrCombo.toLowerCase() === trimmed.toLowerCase() &&
        Boolean(log.resolvedModel)
    );
    if (recentMatch) {
      return recentMatch.resolvedModel;
    }

    // Fall back to router target resolution (handles combos & "Account:model")
    const { combo, targets } = this.router.resolveTargets(trimmed);
    if (combo && targets.length > 0) {
      return targets[0].model;
    }
    if (trimmed.includes(':') && targets.length > 0) {
      return targets[0].model;
    }
    return undefined;
  }

  getStatus(): GatewayStatus {
    const accounts = this.store.getAccounts();
    const combos = this.store.getCombos();
    const now = Date.now();
    const activeCooldowns = accounts.filter((a) => a.cooldownUntil && a.cooldownUntil > now).length;

    return {
      running: this.isStarted,
      port: this.server.getPort(),
      accountsCount: accounts.length,
      combosCount: combos.length,
      activeCooldownsCount: activeCooldowns,
    };
  }

  /**
   * Automatically registers or updates the native gateway as an active provider in aioncore (/api/providers).
   */
  async syncWithBackend(): Promise<void> {
    const port = (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort;
    if (!port || !this.isStarted) {
      return;
    }

    try {
      const combos = this.store.getCombos().filter((c) => c.enabled);
      const accounts = this.store.getAccounts().filter((a) => a.enabled);

      const modelsSet = new Set<string>();
      for (const c of combos) {
        modelsSet.add(c.name);
        if (c.id !== c.name) {
          modelsSet.add(c.id);
        }
      }
      for (const a of accounts) {
        for (const m of a.models) {
          modelsSet.add(m);
          modelsSet.add(`${a.name}:${m}`);
        }
      }

      const models = Array.from(modelsSet);

      const listRes = await fetch(`http://127.0.0.1:${port}/api/providers`);
      if (!listRes.ok) {
        return;
      }

      type BackendProviderSummary = {
        id: string;
        enabled?: boolean;
        model_enabled?: Record<string, boolean>;
      };
      const result = (await listRes.json()) as { data?: BackendProviderSummary[] } | BackendProviderSummary[];
      const providers = Array.isArray(result) ? result : result.data;
      const existingProvider = Array.isArray(providers)
        ? providers.find((p) => p.id === 'aionui-native-gateway')
        : undefined;
      const exists = Boolean(existingProvider);

      if (models.length === 0) {
        if (exists) {
          await fetch(`http://127.0.0.1:${port}/api/providers/aionui-native-gateway`, {
            method: 'DELETE',
          });
        }
        return;
      }

      let modelEnabled: Record<string, boolean> | undefined;
      if (existingProvider?.model_enabled) {
        const activeModels = new Set(models);
        const preserved: Record<string, boolean> = {};
        for (const [modelKey, isEnabled] of Object.entries(existingProvider.model_enabled)) {
          if (activeModels.has(modelKey)) {
            preserved[modelKey] = isEnabled;
          }
        }
        modelEnabled = preserved;
      }

      const providerPayload = {
        id: 'aionui-native-gateway',
        name: 'Model Provider Hub (Gateway)',
        platform: 'custom',
        base_url: `http://127.0.0.1:${this.server.getPort()}/v1`,
        api_key: 'sk-aionui-gateway',
        models,
        enabled: existingProvider ? existingProvider.enabled !== false : true,
        ...(modelEnabled ? { model_enabled: modelEnabled } : {}),
        capabilities: [{ type: 'text' }, { type: 'vision' }, { type: 'function_calling' }],
      };

      if (exists) {
        await fetch(`http://127.0.0.1:${port}/api/providers/aionui-native-gateway`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(providerPayload),
        });
      } else {
        await fetch(`http://127.0.0.1:${port}/api/providers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(providerPayload),
        });
      }
    } catch (err) {
      console.warn('[GatewayService] Failed to sync provider with aioncore:', err);
    }
  }
}

let instance: GatewayServiceManager | null = null;

export function getGatewayService(): GatewayServiceManager {
  if (!instance) {
    instance = new GatewayServiceManager();
  }
  return instance;
}
