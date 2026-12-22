/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { spawn } from 'child_process';
import * as fs from 'fs';
import type { LifeOsAppEntry, LifeOsAppLaunchRequest, LifeOsAppLaunchResult } from '@/common/lifeos/types';
import type { LifeOsStore } from './lifeOsStore';

export type AppLauncherDeps = {
  openExternal?: (url: string) => Promise<void>;
  spawnExe?: (exePath: string, args: string[]) => void;
  fileExists?: (filePath: string) => boolean;
};

function normalizeAction(action: string | undefined): string {
  return (action ?? 'open').trim().toLowerCase().replace(/\s+/g, '_');
}

function buildDeepLink(entry: LifeOsAppEntry, action: string): string | null {
  if (!entry.uriScheme) return null;
  const scheme = entry.uriScheme.endsWith('://') ? entry.uriScheme : `${entry.uriScheme.replace(/:+$/, '')}://`;
  return `${scheme}${encodeURIComponent(action)}`;
}

/**
 * Allowlisted launcher for companion Flutter desktop/mobile apps.
 * Resolves launch targets strictly from the persisted LifeOS app registry.
 */
export class AppLauncherService {
  private readonly store: LifeOsStore;
  private readonly deps: AppLauncherDeps;

  constructor(store: LifeOsStore, deps: AppLauncherDeps = {}) {
    this.store = store;
    this.deps = deps;
  }

  listApps(): LifeOsAppEntry[] {
    return this.store.getData().apps;
  }

  findApp(query: string): LifeOsAppEntry | undefined {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return undefined;
    const apps = this.store.getData().apps;
    return (
      apps.find((a) => a.appId.toLowerCase() === normalized) ??
      apps.find((a) => a.name.toLowerCase() === normalized) ??
      apps.find((a) => a.name.toLowerCase().includes(normalized) || a.appId.toLowerCase().includes(normalized))
    );
  }

  registerApp(entry: LifeOsAppEntry): LifeOsAppEntry {
    return this.store.upsertApp({
      ...entry,
      updatedAt: new Date().toISOString(),
    });
  }

  async launch(request: LifeOsAppLaunchRequest): Promise<LifeOsAppLaunchResult> {
    const entry = this.findApp(request.appId);
    if (!entry) {
      return {
        ok: false,
        appId: request.appId,
        message: `App "${request.appId}" is not in the LifeOS allowlist registry.`,
      };
    }

    const action = normalizeAction(request.action);
    if (entry.allowedActions.length > 0 && !entry.allowedActions.includes(action)) {
      return {
        ok: false,
        appId: entry.appId,
        message: `Action "${action}" is not allowlisted for ${entry.name}.`,
      };
    }

    const mode = request.mode ?? 'auto';
    const fileExists = this.deps.fileExists ?? ((p: string) => fs.existsSync(p));

    // 1. Windows native executable
    if ((mode === 'auto' || mode === 'windows_app') && entry.windowsExePath && fileExists(entry.windowsExePath)) {
      const args = action === 'open' ? [] : [`--action=${action}`];
      if (this.deps.spawnExe) {
        this.deps.spawnExe(entry.windowsExePath, args);
      } else {
        const child = spawn(entry.windowsExePath, args, { detached: true, stdio: 'ignore' });
        child.unref();
      }
      return {
        ok: true,
        appId: entry.appId,
        launchedVia: 'windows_exe',
        target: entry.windowsExePath,
        message: `Launched ${entry.name} (${action}) via Windows executable.`,
      };
    }

    // 2. Custom URI deep link (desktop or relayed mobile)
    const deepLink = buildDeepLink(entry, action);
    if ((mode === 'auto' || mode === 'uri_scheme') && deepLink) {
      if (this.deps.openExternal) {
        await this.deps.openExternal(deepLink);
      } else {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron') as { shell?: { openExternal?: (u: string) => Promise<void> } };
        if (electron.shell?.openExternal) {
          await electron.shell.openExternal(deepLink);
        }
      }
      return {
        ok: true,
        appId: entry.appId,
        launchedVia: 'uri_scheme',
        target: deepLink,
        message: `Triggered ${entry.name} via deep link ${deepLink}.`,
      };
    }

    // 3. Embedded web tab fallback
    if ((mode === 'auto' || mode === 'embedded_tab') && entry.webUrl) {
      return {
        ok: true,
        appId: entry.appId,
        launchedVia: 'embedded_tab',
        target: entry.webUrl,
        message: `Opening ${entry.name} in an embedded web tab.`,
      };
    }

    return {
      ok: false,
      appId: entry.appId,
      message: `${entry.name} has no runnable Windows binary, URI scheme, or web URL configured yet.`,
    };
  }
}
