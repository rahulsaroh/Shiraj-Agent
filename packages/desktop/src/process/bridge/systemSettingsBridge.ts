/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 系统设置桥接模块
 * System Settings Bridge Module
 *
 * 负责���理系统级设置的读写操作（如关闭到托盘）
 * Handles read/write operations for system-level settings (e.g. close to tray)
 */

import { ipcBridge } from '@/common';
import { ProcessConfig } from '@process/utils/initStorage';
import { DEFAULT_LANGUAGE } from '@/common/config/i18n';
import { electronPowerSaveBlocker } from '@/common/electronSafe';
import type { PetSize } from '@process/pet/petTypes';
import { createOrUpdateTray, destroyTray, setCloseToTrayEnabled } from '@process/utils/tray';
import { readCloseToTraySetting, writeCloseToTraySetting } from '@process/utils/closeToTraySetting';
import { detectRtkStatus, fetchRtkGainSnapshot, mainTokenOptimizer } from '@process/backend/tokenOptimization';

type LanguageChangeListener = () => void;
let _languageChangeListener: LanguageChangeListener | null = null;
let _backgroundExecutionBlockerId: number | null = null;

/**
 * 注册语言变更监听器（供主进程 index.ts 使用）
 * Register a listener for language changes (used by main process index.ts)
 */
export function onLanguageChanged(listener: LanguageChangeListener): void {
  _languageChangeListener = listener;
}

function getBackgroundExecutionEnabled(): boolean {
  const value = ProcessConfig.getSync('org.backgroundExecution');
  return value ?? true;
}

function setBackgroundExecutionBlocker(enabled: boolean): void {
  if (enabled && _backgroundExecutionBlockerId === null && electronPowerSaveBlocker) {
    _backgroundExecutionBlockerId = electronPowerSaveBlocker.start('prevent-app-suspension');
  } else if (!enabled && _backgroundExecutionBlockerId !== null && electronPowerSaveBlocker) {
    electronPowerSaveBlocker.stop(_backgroundExecutionBlockerId);
    _backgroundExecutionBlockerId = null;
  }
}

export function initSystemSettingsBridge(): void {
  // Initialize background execution blocker on startup
  setBackgroundExecutionBlocker(getBackgroundExecutionEnabled());

  ipcBridge.systemSettings.getCloseToTray.provider(async () => readCloseToTraySetting());

  ipcBridge.systemSettings.setCloseToTray.provider(async ({ enabled }) => {
    await writeCloseToTraySetting(enabled);
    setCloseToTrayEnabled(enabled);
    if (enabled) {
      createOrUpdateTray();
    } else {
      destroyTray();
    }
  });

  // Keep older clients on the application's English locale.
  ipcBridge.systemSettings.changeLanguage.provider(async () => {
    ipcBridge.systemSettings.languageChanged.emit({ language: DEFAULT_LANGUAGE });
    _languageChangeListener?.();
  });

  // Desktop pet settings
  ipcBridge.systemSettings.getPetEnabled.provider(async () => {
    const value = await ProcessConfig.get('pet.enabled');
    return value ?? false;
  });

  ipcBridge.systemSettings.setPetEnabled.provider(async ({ enabled }) => {
    const { createPetWindow, destroyPetWindow, isPetSupported } = await import('@process/pet/petManager');
    if (enabled && !isPetSupported()) {
      console.warn('[SystemSettings] Desktop pet is not supported in headless mode');
      return;
    }
    await ProcessConfig.set('pet.enabled', enabled);
    if (enabled) {
      createPetWindow();
    } else {
      destroyPetWindow();
    }
  });

  ipcBridge.systemSettings.getPetSize.provider(async () => {
    const value = await ProcessConfig.get('pet.size');
    return value ?? 280;
  });

  ipcBridge.systemSettings.setPetSize.provider(async ({ size }) => {
    await ProcessConfig.set('pet.size', size);
    const { resizePetWindow } = await import('@process/pet/petManager');
    resizePetWindow(size as PetSize);
  });

  ipcBridge.systemSettings.getPetDnd.provider(async () => {
    const value = await ProcessConfig.get('pet.dnd');
    return value ?? false;
  });

  ipcBridge.systemSettings.setPetDnd.provider(async ({ dnd }) => {
    await ProcessConfig.set('pet.dnd', dnd);
    const { setPetDndMode } = await import('@process/pet/petManager');
    setPetDndMode(dnd);
  });

  // Pet confirm-bubble toggle: when disabled, AI tool-call confirmations
  // are not routed to the pet's bubble window. Default true.
  ipcBridge.systemSettings.getPetConfirmEnabled.provider(async () => {
    const value = await ProcessConfig.get('pet.confirmEnabled');
    return value ?? true;
  });

  ipcBridge.systemSettings.setPetConfirmEnabled.provider(async ({ enabled }) => {
    await ProcessConfig.set('pet.confirmEnabled', enabled);
    const { setPetConfirmEnabled } = await import('@process/pet/petManager');
    setPetConfirmEnabled(enabled);
  });

  // Org background execution setting
  ipcBridge.systemSettings.getOrgBackgroundExecution.provider(async () => getBackgroundExecutionEnabled());

  ipcBridge.systemSettings.setOrgBackgroundExecution.provider(async ({ enabled }) => {
    await ProcessConfig.set('org.backgroundExecution', enabled);
    setBackgroundExecutionBlocker(enabled);
  });

  // Centralized Token Optimization settings & telemetry (Workplace + Organization)
  const storedTokenOpt = ProcessConfig.getSync('tokenOptimization.settings');
  if (storedTokenOpt) {
    mainTokenOptimizer.setSettings(storedTokenOpt);
  }
  const storedWatermark = ProcessConfig.getSync('tokenOptimization.rtkWatermark');
  if (storedWatermark) {
    mainTokenOptimizer.setRtkWatermark(storedWatermark);
  }

  const syncRtkSavings = async (scope: 'workplace' | 'organization' = 'workplace'): Promise<void> => {
    const snapshot = await fetchRtkGainSnapshot().catch((): null => null);
    if (!snapshot) return;
    const hadWatermark = Boolean(mainTokenOptimizer.getRtkWatermark());
    const event = mainTokenOptimizer.syncRtkGain(snapshot, { scope });
    if (!hadWatermark || event) {
      const nextWatermark = mainTokenOptimizer.getRtkWatermark();
      if (nextWatermark) {
        await ProcessConfig.set('tokenOptimization.rtkWatermark', nextWatermark).catch(() => {});
      }
    }
  };

  // Probe RTK availability and baseline/sync gain in the background so startup never blocks
  void detectRtkStatus()
    .then((status) => {
      if (status.available) return syncRtkSavings('workplace');
      return undefined;
    })
    .catch(() => {});

  mainTokenOptimizer.subscribeEvents((event) => {
    ipcBridge.tokenOptimization.eventRecorded.emit(event);
  });

  ipcBridge.tokenOptimization.getSettings.provider(async () => {
    const persisted = await ProcessConfig.get('tokenOptimization.settings');
    if (persisted) {
      return mainTokenOptimizer.setSettings(persisted);
    }
    return mainTokenOptimizer.getSettings();
  });

  ipcBridge.tokenOptimization.setSettings.provider(async (patch) => {
    const next = mainTokenOptimizer.setSettings(patch);
    await ProcessConfig.set('tokenOptimization.settings', next);
    return next;
  });

  ipcBridge.tokenOptimization.getRtkStatus.provider(async (params) => {
    const status = await detectRtkStatus({ forceRefresh: Boolean(params && params.forceRefresh) });
    if (status.available) {
      void syncRtkSavings('workplace');
    }
    return status;
  });

  ipcBridge.tokenOptimization.getRecentEvents.provider(async () => {
    await syncRtkSavings('workplace');
    return mainTokenOptimizer.getRecentEvents();
  });

  ipcBridge.tokenOptimization.clearEvents.provider(async () => {
    mainTokenOptimizer.clearRecentEvents();
  });
}
