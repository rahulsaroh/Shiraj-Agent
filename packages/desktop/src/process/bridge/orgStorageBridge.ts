/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcMain } from 'electron';
import { createLogger } from '@/common/utils/logger';
const logger = createLogger('orgStorageBridge');
import type { OrgAgentMember, OrgProject, OrgStorageBundle } from '@/types/organization';
import { orgStorageService, isValidOrgStorageKey, MAX_STORAGE_VALUE_BYTES } from '../services/org/orgStorageService';

export function registerOrgStorageBridge(): void {
  ipcMain.handle('org:saveData', async (_event, params: { key: string; value: string }): Promise<boolean> => {
    try {
      if (!params || typeof params.key !== 'string' || typeof params.value !== 'string') {
        return false;
      }
      if (params.key === 'master_root' || params.key === 'master_root_configured') {
        console.error('[OrgStorageBridge] Rejected reserved key for external saveData:', params.key);
        return false;
      }
      if (!isValidOrgStorageKey(params.key, false)) {
        console.error('[OrgStorageBridge] Rejected unwhitelisted storage key:', params.key);
        return false;
      }
      if (Buffer.byteLength(params.value, 'utf8') > MAX_STORAGE_VALUE_BYTES) {
        console.error('[OrgStorageBridge] Value exceeds 10 MB limit for saveData key:', params.key);
        return false;
      }
      return await orgStorageService.saveData(params.key, params.value, false);
    } catch (err) {
      console.error('[OrgStorageBridge] saveData failed:', err);
      return false;
    }
  });

  ipcMain.handle('org:loadData', async (_event, params: { key: string }): Promise<string | null> => {
    try {
      if (!params || typeof params.key !== 'string') {
        return null;
      }
      if (params.key === 'master_root' || params.key === 'master_root_configured') {
        console.error('[OrgStorageBridge] Rejected reserved key for external loadData:', params.key);
        return null;
      }
      if (!isValidOrgStorageKey(params.key, false)) {
        console.error('[OrgStorageBridge] Rejected unwhitelisted storage key:', params.key);
        return null;
      }
      return await orgStorageService.loadData(params.key, false);
    } catch (err) {
      console.error('[OrgStorageBridge] loadData failed:', err);
      return null;
    }
  });

  ipcMain.handle('org:getFullBundle', async (): Promise<unknown> => {
    try {
      return await orgStorageService.getFullBundle();
    } catch (err) {
      console.error('[OrgStorageBridge] getFullBundle failed:', err);
      return null;
    }
  });

  ipcMain.handle('org:saveFullBundle', async (_event, bundle: unknown): Promise<boolean> => {
    try {
      if (!bundle || typeof bundle !== 'object') {
        return false;
      }
      return await orgStorageService.saveFullBundle(bundle as OrgStorageBundle);
    } catch (err) {
      console.error('[OrgStorageBridge] saveFullBundle failed:', err);
      return false;
    }
  });

  ipcMain.handle('org:getMembers', async (): Promise<unknown[]> => {
    try {
      return await orgStorageService.getMembers();
    } catch (err) {
      console.error('[OrgStorageBridge] getMembers failed:', err);
      return [];
    }
  });

  ipcMain.handle('org:saveMembers', async (_event, members: unknown[]): Promise<boolean> => {
    try {
      if (!Array.isArray(members)) {
        return false;
      }
      return await orgStorageService.saveMembers(members as OrgAgentMember[]);
    } catch (err) {
      console.error('[OrgStorageBridge] saveMembers failed:', err);
      return false;
    }
  });

  ipcMain.handle(
    'org:getProjects',
    async (_event, params?: { mode?: 'workplace' | 'organization' }): Promise<unknown[]> => {
      try {
        return await orgStorageService.getProjects(params?.mode);
      } catch (err) {
        console.error('[OrgStorageBridge] getProjects failed:', err);
        return [];
      }
    }
  );

  ipcMain.handle(
    'org:saveProjects',
    async (
      _event,
      params: { projects: OrgProject[]; mode?: 'workplace' | 'organization'; deletedProjectId?: string }
    ): Promise<boolean> => {
      try {
        if (!Array.isArray(params.projects)) {
          return false;
        }
        return await orgStorageService.saveProjects(params.projects, params.mode, params.deletedProjectId);
      } catch (err) {
        console.error('[OrgStorageBridge] saveProjects failed:', err);
        return false;
      }
    }
  );
}
