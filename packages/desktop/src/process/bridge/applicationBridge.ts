/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { BrowserWindow } from 'electron';
import { app, session } from 'electron';
import { existsSync } from 'fs';
import path from 'path';
import { ipcBridge } from '@/common';
import { getDataPath } from '@process/utils';
import { BROWSER_SESSION_PARTITION } from '@/common/config/constants';
import { ProcessConfig } from '@process/utils/initStorage';
import { getZoomFactor, setZoomFactor } from '@process/utils/zoom';
import { getCdpStatus, updateCdpConfig } from '@process/utils/configureChromium';
import { getCdpBridgeHandle } from '@process/utils/cdpBridgeRegistry';
import { getGpuStatus, setGpuUserOverride } from '@process/utils/gpuRecovery';
import { initApplicationBridgeCore } from './applicationBridgeCore';
import type { IStartOnBootStatus } from '@/common/adapter/ipcBridge';
import { restartApplication } from './restartApplication';

let mainWindowRef: BrowserWindow | null = null;

const START_ON_BOOT_UNSUPPORTED_MESSAGE = 'Start on boot is only available in packaged macOS and Windows apps.';
export const START_ON_BOOT_WINDOWS_ARG = '--start-on-boot';

const isStartOnBootSupported = (): boolean => {
  return app.isPackaged && (process.platform === 'darwin' || process.platform === 'win32');
};

const getStartOnBootWindowsArgs = (): string[] => [START_ON_BOOT_WINDOWS_ARG];

const getLoginItemSettings = () => {
  return process.platform === 'win32'
    ? app.getLoginItemSettings({ args: getStartOnBootWindowsArgs() })
    : app.getLoginItemSettings();
};

export function wasLaunchedAtLogin(): boolean {
  if (!app.isPackaged) {
    return false;
  }

  if (process.platform === 'darwin') {
    return Boolean(getLoginItemSettings().wasOpenedAtLogin);
  }

  if (process.platform === 'win32') {
    return process.argv.includes(START_ON_BOOT_WINDOWS_ARG);
  }

  return false;
}

export function getStartOnBootStatus(): IStartOnBootStatus {
  if (!isStartOnBootSupported()) {
    return {
      supported: false,
      enabled: false,
      isPackaged: app.isPackaged,
      platform: process.platform,
    };
  }

  const settings = getLoginItemSettings();
  const enabled =
    process.platform === 'win32'
      ? Boolean(settings.openAtLogin || settings.executableWillLaunchAtLogin)
      : Boolean(settings.openAtLogin);

  return {
    supported: true,
    enabled,
    isPackaged: app.isPackaged,
    platform: process.platform,
  };
}

export function setStartOnBootEnabled(enabled: boolean): IStartOnBootStatus {
  const currentStatus = getStartOnBootStatus();
  if (!currentStatus.supported) {
    return currentStatus;
  }

  app.setLoginItemSettings({
    openAtLogin: enabled,
    ...(process.platform === 'win32'
      ? {
          args: getStartOnBootWindowsArgs(),
          enabled: true,
        }
      : {}),
  });

  return getStartOnBootStatus();
}

export function setApplicationMainWindow(win: BrowserWindow): void {
  mainWindowRef = win;
}

export function initApplicationBridge(): void {
  // Platform-agnostic handlers: systemInfo, updateSystemInfo, getPath
  initApplicationBridgeCore();

  ipcBridge.application.restart.provider(async () => {
    // Backend subprocess shutdown is handled by backendManager.stop() in the
    // main window's before-quit hook; agent children are killed transitively
    // when backend exits.
    return restartApplication(app);
  });

  ipcBridge.application.isDevToolsOpened.provider(() => {
    if (mainWindowRef && !mainWindowRef.isDestroyed()) {
      return Promise.resolve(mainWindowRef.webContents.isDevToolsOpened());
    }
    return Promise.resolve(false);
  });

  ipcBridge.application.openDevTools.provider(() => {
    if (mainWindowRef && !mainWindowRef.isDestroyed()) {
      const win = mainWindowRef;
      const wasOpen = win.webContents.isDevToolsOpened();

      if (wasOpen) {
        win.webContents.closeDevTools();
        return Promise.resolve(false);
      } else {
        return new Promise((resolve) => {
          const onOpened = () => {
            win.webContents.off('devtools-opened', onOpened);
            resolve(true);
          };

          win.webContents.once('devtools-opened', onOpened);
          win.webContents.openDevTools();

          setTimeout(() => {
            win.webContents.off('devtools-opened', onOpened);
            if (win.isDestroyed()) {
              resolve(false);
              return;
            }
            resolve(win.webContents.isDevToolsOpened());
          }, 500);
        });
      }
    }
    return Promise.resolve(false);
  });

  ipcBridge.application.getZoomFactor.provider(() => Promise.resolve(getZoomFactor()));

  ipcBridge.application.setZoomFactor.provider(async ({ factor }) => {
    const updatedFactor = setZoomFactor(factor);
    try {
      await ProcessConfig.set('ui.zoomFactor', updatedFactor);
    } catch (error) {
      console.error('[ApplicationBridge] Failed to persist zoom factor:', error);
    }
    return updatedFactor;
  });

  ipcBridge.application.writeRendererLog.provider(async ({ level, tag, message, data }) => {
    const prefix = `[Renderer:${tag}] ${message}`;
    const args = data === undefined ? [prefix] : [prefix, data];
    if (level === 'error') {
      console.error(...args);
    } else if (level === 'warn') {
      console.warn(...args);
    } else if (level === 'debug') {
      console.debug(...args);
    } else {
      console.info(...args);
    }
  });

  // CDP status and configuration
  ipcBridge.application.getCdpStatus.provider(async () => {
    try {
      const status = getCdpStatus();
      // If port is set, CDP is considered enabled (verification is optional)
      return { success: true, data: status };
    } catch (e) {
      return { success: false, msg: e.message || e.toString() };
    }
  });

  ipcBridge.application.updateCdpConfig.provider(async (config) => {
    try {
      const updatedConfig = updateCdpConfig(config);
      return { success: true, data: updatedConfig };
    } catch (e) {
      return { success: false, msg: e.message || e.toString() };
    }
  });

  /**
   * 清空应用内浏览器的登录态与缓存。
   *
   * 登录态是全局共享的（所有 tab、所有项目共用一个 partition），所以这里是唯一
   * 的"退出全部网站"入口。已打开的浏览器 tab 需要刷新后才会体现，这在设置项的
   * 说明文案里告诉用户。
   *
   * Clear the in-app browser's sign-in state and cache. Sign-in state is globally
   * shared (one partition across all tabs and projects), so this is the only way
   * to sign out everywhere. Already-open browser tabs reflect it after a reload,
   * which the settings copy tells the user.
   */
  ipcBridge.application.clearBrowserData.provider(async () => {
    try {
      const browserSession = session.fromPartition(BROWSER_SESSION_PARTITION);
      // clearStorageData 只清 cookie 和各类 storage，不含 HTTP 缓存和认证缓存 ——
      // 而设置里的文案承诺了「清理缓存」，所以三个都要清。
      //
      // clearStorageData covers cookies and storages but neither the HTTP cache nor
      // the HTTP auth cache, and the settings copy promises the cache is cleared.
      await browserSession.clearStorageData();
      await browserSession.clearCache();
      await browserSession.clearAuthCache();
      return { success: true };
    } catch (e) {
      return { success: false, msg: e instanceof Error ? e.message : String(e) };
    }
  });

  ipcBridge.application.reportBrowserWebContentsId.provider(async ({ webContentsId }) => {
    /**
     * 把单目标 CDP 通道附加到侧边浏览器。
     *
     * 每次浏览器 tab 切换都会重报一次：通道同时只服务一个目标，切换即改附加对象，
     * 这样 Agent 操作的始终是用户当前看到的那个页面。多 tab 情况下这是刻意的取舍 ——
     * 与其同时暴露 10 个 webContents，不如只暴露活跃的那一个。
     *
     * Attaches the single-target CDP bridge to the in-app browser. Re-reported on every
     * browser tab switch: the bridge serves one target at a time, so switching re-points
     * it and the agent always drives the page the user is actually looking at. With
     * multiple tabs this is a deliberate trade-off — exposing only the active webContents
     * rather than all ten at once.
     */
    try {
      const handle = getCdpBridgeHandle();
      if (!handle) return { success: false, msg: 'Agent browser control is not enabled.' };
      const result = handle.attach(webContentsId);
      if (result.ok === false) return { success: false, msg: result.reason };
      return { success: true };
    } catch (e) {
      return { success: false, msg: e instanceof Error ? e.message : String(e) };
    }
  });

  ipcBridge.application.getStartOnBootStatus.provider(async () => {
    try {
      return { success: true, data: getStartOnBootStatus() };
    } catch (e) {
      return { success: false, msg: e.message || e.toString() };
    }
  });

  ipcBridge.application.setStartOnBoot.provider(async ({ enabled }) => {
    try {
      const status = setStartOnBootEnabled(enabled);
      if (!status.supported) {
        return { success: false, msg: START_ON_BOOT_UNSUPPORTED_MESSAGE, data: status };
      }
      return { success: true, data: status };
    } catch (e) {
      return { success: false, msg: e.message || e.toString() };
    }
  });

  ipcBridge.application.getGpuStatus.provider(async () => {
    try {
      return { success: true, data: getGpuStatus() };
    } catch (e) {
      return { success: false, msg: e.message || e.toString() };
    }
  });

  ipcBridge.application.setGpuOverride.provider(async ({ override }) => {
    try {
      return { success: true, data: setGpuUserOverride(override) };
    } catch (e) {
      return { success: false, msg: e.message || e.toString() };
    }
  });

  ipcBridge.team.getMetadata.provider(async ({ ids }) => {
    const db = await openBackendDb();
    if (!db) throw new Error('Team database is unavailable.');
    try {
      if (!db.get("SELECT 1 FROM sqlite_master WHERE name = 'aionui_team_metadata'")) return {};
      const rows = db.get<{ metadata: string }>(
        "SELECT json_group_object(team_id, json_object('mode', mode, 'parentId', parent_id, 'departmentRole', department_role, 'description', description)) AS metadata FROM aionui_team_metadata WHERE team_id IN (SELECT value FROM json_each(?))",
        JSON.stringify(ids)
      );
      const parsed = JSON.parse(rows?.metadata ?? '{}') as Record<
        string,
        {
          mode: 'organization' | 'workplace' | null;
          parentId: string | null;
          departmentRole: string | null;
          description: string | null;
        }
      >;
      return Object.fromEntries(
        Object.entries(parsed).map(([id, value]) => [
          id,
          {
            ...(value.mode ? { mode: value.mode } : {}),
            ...(value.parentId !== null ? { parentId: value.parentId || null } : {}),
            ...(value.departmentRole !== null ? { departmentRole: value.departmentRole } : {}),
            ...(value.description !== null ? { description: value.description } : {}),
          },
        ])
      );
    } finally {
      db.close();
    }
  });
  ipcBridge.team.updateTeam.provider(
    async ({ id, name, workspace, leader_assistant_id, parent_id, department_role, description, mode }) => {
      const db = await openBackendDb();
      if (!db) {
        throw new Error('Team database is unavailable.');
      }
      let inTransaction = false;
      try {
        db.run('BEGIN IMMEDIATE');
        inTransaction = true;
        const now = Date.now();
        const teamRow = db.get<{ folder_id?: string; agents?: string; lead_agent_id?: string }>(
          'SELECT folder_id, agents, lead_agent_id FROM teams WHERE id = ?',
          id
        );
        if (!teamRow) throw new Error('Team is unavailable.');

        if (
          mode !== undefined ||
          parent_id !== undefined ||
          department_role !== undefined ||
          description !== undefined
        ) {
          db.run(
            'CREATE TABLE IF NOT EXISTS aionui_team_metadata (team_id TEXT PRIMARY KEY, mode TEXT, parent_id TEXT, department_role TEXT, description TEXT)'
          );
          db.run('INSERT OR IGNORE INTO aionui_team_metadata (team_id) VALUES (?)', id);
          if (mode !== undefined) db.run('UPDATE aionui_team_metadata SET mode = ? WHERE team_id = ?', mode, id);
          if (parent_id !== undefined)
            db.run('UPDATE aionui_team_metadata SET parent_id = ? WHERE team_id = ?', parent_id ?? '', id);
          if (department_role !== undefined)
            db.run('UPDATE aionui_team_metadata SET department_role = ? WHERE team_id = ?', department_role, id);
          if (description !== undefined)
            db.run('UPDATE aionui_team_metadata SET description = ? WHERE team_id = ?', description.trim(), id);
        }

        if (mode === 'workplace' || mode === 'organization') {
          const hasTeamModeCol = db.get<{ name: string }>(
            "SELECT name FROM pragma_table_info('teams') WHERE name = 'mode'"
          );
          if (hasTeamModeCol) {
            db.run('UPDATE teams SET mode = ?, updated_at = ? WHERE id = ?', mode, now, id);
          }

          const hasConvModeCol = db.get<{ name: string }>(
            "SELECT name FROM pragma_table_info('conversations') WHERE name = 'mode'"
          );
          if (hasConvModeCol) {
            db.run(
              `UPDATE conversations
               SET mode = ?, extra = json_set(extra, '$.mode', ?), updated_at = ?
               WHERE COALESCE(NULLIF(json_extract(extra, '$.team_id'), ''), NULLIF(json_extract(extra, '$.teamId'), '')) = ?`,
              mode,
              mode,
              now,
              id
            );
          } else {
            db.run(
              `UPDATE conversations
               SET extra = json_set(extra, '$.mode', ?), updated_at = ?
               WHERE COALESCE(NULLIF(json_extract(extra, '$.team_id'), ''), NULLIF(json_extract(extra, '$.teamId'), '')) = ?`,
              mode,
              now,
              id
            );
          }
        }

        if (workspace !== undefined) {
          const ws = workspace.trim();
          db.run('UPDATE teams SET workspace = ?, updated_at = ? WHERE id = ?', ws, now, id);

          if (teamRow.folder_id) {
            const normalizedPath = ws.replace(/\\/g, '/');
            const uri = normalizedPath.startsWith('/')
              ? `file://${encodeURI(normalizedPath)}`
              : `file:///${encodeURI(normalizedPath)}`;
            const canonical = uri.toLowerCase();
            db.run(
              'UPDATE folders SET resource_uri = ?, resource_canonical = ?, updated_at = ? WHERE folder_id = ?',
              uri,
              canonical,
              now,
              teamRow.folder_id
            );
          }

          db.run(
            `UPDATE conversations
           SET extra = json_set(extra, '$.workspace', ?), updated_at = ?
           WHERE COALESCE(NULLIF(json_extract(extra, '$.team_id'), ''), NULLIF(json_extract(extra, '$.teamId'), '')) = ?`,
            ws,
            now,
            id
          );
        }

        if (name !== undefined) {
          const trimmedName = name.trim();
          db.run('UPDATE teams SET name = ?, updated_at = ? WHERE id = ?', trimmedName, now, id);
          db.run(
            `UPDATE conversations
           SET extra = json_set(extra, '$.team_name', ?), updated_at = ?
           WHERE COALESCE(NULLIF(json_extract(extra, '$.team_id'), ''), NULLIF(json_extract(extra, '$.teamId'), '')) = ?`,
            trimmedName,
            now,
            id
          );
        }

        if (leader_assistant_id !== undefined) {
          try {
            const agentsList = JSON.parse(teamRow.agents || '[]');
            if (Array.isArray(agentsList)) {
              for (const a of agentsList) {
                a.role = a.slot_id === leader_assistant_id ? 'leader' : 'teammate';
              }
              db.run(
                'UPDATE teams SET lead_agent_id = ?, agents = ?, updated_at = ? WHERE id = ?',
                leader_assistant_id,
                JSON.stringify(agentsList),
                now,
                id
              );
            } else {
              db.run('UPDATE teams SET lead_agent_id = ?, updated_at = ? WHERE id = ?', leader_assistant_id, now, id);
            }
          } catch {
            db.run('UPDATE teams SET lead_agent_id = ?, updated_at = ? WHERE id = ?', leader_assistant_id, now, id);
          }

          db.run(
            `UPDATE conversations
           SET extra = json_set(extra, '$.role',
             CASE WHEN json_extract(extra, '$.slot_id') = ? THEN 'leader' ELSE 'teammate' END
           ), updated_at = ?
           WHERE COALESCE(NULLIF(json_extract(extra, '$.team_id'), ''), NULLIF(json_extract(extra, '$.teamId'), '')) = ?`,
            leader_assistant_id,
            now,
            id
          );
        }
        db.run('COMMIT');
        inTransaction = false;
      } catch (err) {
        if (inTransaction) db.run('ROLLBACK');
        throw err;
      } finally {
        db.close();
      }
    }
  );
}

async function openBackendDb() {
  const dbPath = path.join(getDataPath(), 'aionui-backend.db');
  if (!existsSync(dbPath)) return null;

  if (typeof (process.versions as Record<string, unknown>)?.bun === 'string') {
    type BunSqliteDatabase = {
      new (path: string): {
        prepare: (sql: string) => {
          run: (...params: unknown[]) => unknown;
          get: (...params: unknown[]) => unknown;
        };
        close: () => void;
      };
    };
    const bunSqliteModule = 'bun:sqlite';
    const { Database } = (await import(/* @vite-ignore */ bunSqliteModule)) as { Database: BunSqliteDatabase };
    const db = new Database(dbPath);
    return {
      run: (sql: string, ...params: unknown[]) => db.prepare(sql).run(...params),
      get: <T = unknown>(sql: string, ...params: unknown[]): T | undefined =>
        db.prepare(sql).get(...params) as T | undefined,
      close: () => db.close(),
    };
  }

  try {
    const { BetterSqlite3Driver } = await import('@process/services/database/drivers/BetterSqlite3Driver');
    const driver = new BetterSqlite3Driver(dbPath);
    return {
      run: (sql: string, ...params: unknown[]) => driver.prepare(sql).run(...params),
      get: <T = unknown>(sql: string, ...params: unknown[]): T | undefined =>
        driver.prepare(sql).get(...params) as T | undefined,
      close: () => driver.close(),
    };
  } catch (err) {
    console.error('[TeamBridge] Failed to initialize SQLite driver:', err);
    return null;
  }
}
