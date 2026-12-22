/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcMain } from 'electron';
import type {
  LifeOsAppEntry,
  LifeOsAppLaunchRequest,
  LifeOsContentItem,
  LifeOsDepartmentSummary,
  LifeOsHabitDefinition,
  LifeOsMetricSnapshot,
  LifeOsOkr,
  LifeOsRoiEntry,
} from '@/common/lifeos/types';
import {
  computeRoiSummary,
  getAppLauncherService,
  getGoogleDriveSyncService,
  getLifeOsDigestService,
  getLifeOsStore,
  getMentorAggregatorService,
} from '../services/lifeos';

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function registerLifeOsBridge(): void {
  const store = getLifeOsStore();
  const sync = getGoogleDriveSyncService();
  const launcher = getAppLauncherService();
  const digest = getLifeOsDigestService();
  const mentor = getMentorAggregatorService();

  ipcMain.handle('lifeos:getState', async () => {
    try {
      return { success: true, data: store.getData() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:getSyncState', async () => {
    try {
      return { success: true, data: sync.getSyncState() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:setDriveConfig', async (_event, params: { folderId?: string; accessToken?: string }) => {
    try {
      if (params?.folderId) sync.setDriveFolderId(params.folderId);
      if (params?.accessToken !== undefined) sync.setAccessToken(params.accessToken || undefined);
      return { success: true, data: sync.getSyncState() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:syncNow', async () => {
    try {
      const result = await sync.syncWithDrive();
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle(
    'lifeos:resolveConflict',
    async (_event, params: { syncId: string; resolution: 'keep_local' | 'keep_remote' }) => {
      try {
        const resolved = sync.resolveConflict(params.syncId, params.resolution);
        if (!resolved) return { success: false, error: `Conflict not found: ${params.syncId}` };
        return { success: true, data: resolved };
      } catch (error) {
        return { success: false, error: toErrorMessage(error) };
      }
    }
  );

  ipcMain.handle('lifeos:listApps', async () => {
    try {
      return { success: true, data: launcher.listApps() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:registerApp', async (_event, entry: LifeOsAppEntry) => {
    try {
      return { success: true, data: launcher.registerApp(entry) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:launchApp', async (_event, request: LifeOsAppLaunchRequest) => {
    try {
      const result = await launcher.launch(request);
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:upsertHabit', async (_event, habit: LifeOsHabitDefinition) => {
    try {
      return { success: true, data: store.upsertHabit(habit) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle(
    'lifeos:logHabit',
    async (
      _event,
      input: { habitId: string; date?: string; completed: boolean; value?: number; unit?: string; notes?: string }
    ) => {
      try {
        return { success: true, data: digest.logHabit(input) };
      } catch (error) {
        return { success: false, error: toErrorMessage(error) };
      }
    }
  );

  ipcMain.handle('lifeos:recordMetric', async (_event, snapshot: LifeOsMetricSnapshot) => {
    try {
      return { success: true, data: digest.recordMetric(snapshot) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:getMorningBriefing', async (_event, date?: string) => {
    try {
      return { success: true, data: digest.buildMorningBriefing(date) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:getGoodNightRoutine', async (_event, date?: string) => {
    try {
      return {
        success: true,
        data: {
          briefing: digest.buildGoodNightBriefing(date),
          checkIns: digest.buildGoodNightCheckIns(date),
        },
      };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:setDepartments', async (_event, departments: LifeOsDepartmentSummary[]) => {
    try {
      return { success: true, data: store.setDepartments(departments) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:getMentorSnapshot', async (_event, date?: string) => {
    try {
      return { success: true, data: mentor.getSnapshot(date) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:upsertOkr', async (_event, okr: LifeOsOkr) => {
    try {
      return { success: true, data: store.upsertOkr(okr) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:upsertContentItem', async (_event, item: LifeOsContentItem) => {
    try {
      return { success: true, data: store.upsertContentItem(item) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:addRoiEntry', async (_event, entry: LifeOsRoiEntry) => {
    try {
      return { success: true, data: store.addRoiEntry(entry) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:getRoiSummary', async () => {
    try {
      return { success: true, data: computeRoiSummary(store) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });
}
