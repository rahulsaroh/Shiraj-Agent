/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Platform-agnostic application bridge handlers.
 * Safe to use in both Electron and WebUI server mode.
 * Electron-only handlers (restart, devtools, zoom, CDP) remain in applicationBridge.ts.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ipcBridge } from '@/common';
import { DATA_SUBDIR_NAME, getUserDataDir, scanAndPrepareDataDir, setStoredCustomDataDir } from '@/common/platform';
import { createSkillFileService } from '@process/services/skills';
import { getSystemDir, ProcessEnv } from '@process/utils/initStorage';
import { copyDirectoryRecursively, getConfigPath, getDataPath, resolveCliSafePath } from '@process/utils';
import {
  getBackupStatus,
  performBackup,
  restoreBackup,
  updateAutoBackupConfig,
} from '@process/services/backup/autoBackupService';

export function initApplicationBridgeCore(): void {
  const skillFiles = createSkillFileService();
  ipcBridge.fs.listSkillFiles.provider(({ skill_location }) => skillFiles.list(skill_location));
  ipcBridge.fs.readSkillFile.provider(({ skill_location, relative_path }) =>
    skillFiles.read(skill_location, relative_path)
  );

  ipcBridge.fs.transferWorkspaceFiles.provider(async ({ sourcePath, targetPath, operation = 'move' }) => {
    if (!sourcePath || !targetPath || sourcePath === targetPath) {
      return { success: true, movedCount: 0 };
    }

    const safeSource = path.resolve(sourcePath);
    const safeTarget = path.resolve(targetPath);

    if (safeSource === safeTarget) {
      return { success: true, movedCount: 0 };
    }
    const isInside = (parent: string, child: string) => {
      const relative = path.relative(parent, child);
      return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    };
    if (isInside(safeSource, safeTarget) || isInside(safeTarget, safeSource)) {
      throw new Error('The source and destination workspace folders overlap.');
    }

    if (!fs.existsSync(safeSource)) {
      return { success: true, movedCount: 0 };
    }

    if (!fs.existsSync(safeTarget)) {
      await fs.promises.mkdir(safeTarget, { recursive: true });
    }

    const entries = await fs.promises.readdir(safeSource, { withFileTypes: true });
    let movedCount = 0;

    for (const entry of entries) {
      const srcItem = path.join(safeSource, entry.name);
      const destItem = path.join(safeTarget, entry.name);

      if (entry.isDirectory()) {
        await copyDirectoryRecursively(srcItem, destItem, { overwrite: true });
      } else {
        await fs.promises.copyFile(srcItem, destItem);
      }
      movedCount++;
    }

    // Keep every source entry until all destination entries are copied.
    let cleanupFailed = false;
    if (operation === 'move') {
      for (const entry of entries) {
        const srcItem = path.join(safeSource, entry.name);
        try {
          await fs.promises.rm(srcItem, { recursive: true, force: true });
        } catch (err) {
          cleanupFailed = true;
          console.warn(`Failed to remove source item ${srcItem}:`, err);
        }
      }
    }

    if (operation === 'move') {
      try {
        const remaining = await fs.promises.readdir(safeSource);
        if (remaining.length === 0) {
          await fs.promises.rmdir(safeSource);
        }
      } catch {
        // Safe to ignore if directory cannot be removed
      }
    }

    return { success: !cleanupFailed, movedCount };
  });

  // application.systemInfo is served by the backend via HTTP; updateSystemInfo
  // and getPath below remain buildProvider (true IPC) because they need
  // main-process-only APIs (copyDirectoryRecursively, os.homedir()).
  ipcBridge.application.updateSystemInfo.provider(async ({ dataDir, cacheDir, workDir, logDir }) => {
    const oldDir = getSystemDir();

    if (dataDir && typeof dataDir === 'string' && dataDir.trim() !== '') {
      const safeDataDir = path.resolve(dataDir.trim());
      if (!fs.existsSync(safeDataDir)) {
        await fs.promises.mkdir(safeDataDir, { recursive: true });
      }

      // Check if target directory already contains an existing database
      const targetDb = path.join(safeDataDir, DATA_SUBDIR_NAME, 'aionui-backend.db');
      const rootDb = path.join(safeDataDir, 'aionui-backend.db');
      const hasExistingDb =
        (fs.existsSync(targetDb) && fs.statSync(targetDb).size > 0) ||
        (fs.existsSync(rootDb) && fs.statSync(rootDb).size > 0);

      // Scan and prepare the directory (ensures subdirectories exist, checks root db or backups)
      scanAndPrepareDataDir(safeDataDir);

      // If the target directory has NO existing database, copy current data to initialize it without deleting source
      if (!hasExistingDb) {
        const currentData = getDataPath();
        const currentConfig = getConfigPath();
        const safeWork = path.join(safeDataDir, DATA_SUBDIR_NAME);
        const safeConf = path.join(safeDataDir, 'config');
        if (fs.existsSync(currentData) && path.resolve(currentData) !== path.resolve(safeWork)) {
          await copyDirectoryRecursively(currentData, safeWork);
        }
        if (fs.existsSync(currentConfig) && path.resolve(currentConfig) !== path.resolve(safeConf)) {
          await copyDirectoryRecursively(currentConfig, safeConf);
        }

        // Also copy browser profiles, partitions, and history
        const userDataDir = path.dirname(currentData);
        const browserItems = ['Partitions', 'browser_profiles.json', 'chrome-profiles', 'browser_history.json'];
        for (const item of browserItems) {
          const srcPath = path.join(userDataDir, item);
          const destPath = path.join(safeDataDir, item);
          if (fs.existsSync(srcPath) && path.resolve(srcPath) !== path.resolve(destPath)) {
            try {
              if (fs.statSync(srcPath).isDirectory()) {
                await copyDirectoryRecursively(srcPath, destPath);
              } else {
                await fs.promises.copyFile(srcPath, destPath);
              }
            } catch (err) {
              console.warn(`[applicationBridgeCore] Could not copy browser item ${item}:`, err);
            }
          }
        }

        // Also copy knowledge repositories and member handbooks to the new data directory
        const extraDirs = ['knowledge-repos', 'knowledge_repos', 'member-handbooks'];
        for (const dirName of extraDirs) {
          const srcDir = path.join(userDataDir, dirName);
          const destDir = path.join(safeDataDir, dirName);
          if (fs.existsSync(srcDir) && path.resolve(srcDir) !== path.resolve(destDir)) {
            try {
              await copyDirectoryRecursively(srcDir, destDir);
            } catch (err) {
              console.warn(`[applicationBridgeCore] Could not copy ${dirName}:`, err);
            }
          }
        }
      }

      // Persist the custom data directory setting so Electron uses it on every startup
      setStoredCustomDataDir(safeDataDir);

      const safeWorkDir = path.join(safeDataDir, DATA_SUBDIR_NAME);
      const safeCacheDir = path.join(safeDataDir, 'config');
      const safeLogDir = path.join(safeDataDir, 'logs');

      await ProcessEnv.set('aionui.dir', {
        dataDir: safeDataDir,
        cacheDir: safeCacheDir,
        workDir: safeWorkDir,
        logDir: safeLogDir,
      });
      return;
    }

    const safeCacheDir = resolveCliSafePath(cacheDir || oldDir.cacheDir, getConfigPath());
    const safeWorkDir = resolveCliSafePath(workDir || oldDir.workDir, getDataPath());
    const safeLogDir = logDir ? resolveCliSafePath(logDir, oldDir.logDir) : oldDir.logDir;

    if (oldDir.cacheDir !== safeCacheDir && fs.existsSync(oldDir.cacheDir)) {
      await copyDirectoryRecursively(oldDir.cacheDir, safeCacheDir);
    }
    await ProcessEnv.set('aionui.dir', { cacheDir: safeCacheDir, workDir: safeWorkDir, logDir: safeLogDir });
  });

  ipcBridge.application.backupData.provider(async ({ targetDir }) => {
    return performBackup(targetDir);
  });

  ipcBridge.application.restoreData.provider(async ({ backupPath }) => {
    return restoreBackup(backupPath);
  });

  ipcBridge.application.getBackupStatus.provider(async () => {
    return getBackupStatus();
  });

  ipcBridge.application.setAutoBackup.provider(async ({ enabled, interval }) => {
    await updateAutoBackupConfig(enabled, interval);
  });

  ipcBridge.application.getPath.provider(({ name }) => {
    // Resolve common paths without Electron
    const home = os.homedir();
    const map: Record<string, string> = {
      home,
      desktop: path.join(home, 'Desktop'),
      downloads: path.join(home, 'Downloads'),
    };
    return Promise.resolve(map[name] ?? home);
  });
}
