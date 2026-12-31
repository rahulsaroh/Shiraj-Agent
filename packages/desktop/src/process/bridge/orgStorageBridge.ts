/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcMain } from 'electron';
import { DOCKED_CHAT_PREFS_STORAGE_KEY } from '@/common/lifeos/lifeLayoutRules';
import type { OrgAgentMember, OrgProject, OrgStorageBundle } from '@/types/organization';
import { emitOrgEvent } from '../services/org/orgEventBus';
import {
  orgStorageService,
  isValidOrgStorageKey,
  isOrgStorageValueTooLarge,
  type SaveOrgDataOptions,
} from '../services/org/orgStorageService';

const CONVERSATIONS_STORAGE_KEY = 'aionui:org-conversations';

function parseSaveOptions(raw: { deletedIds?: unknown; replaceAll?: unknown }): SaveOrgDataOptions | undefined {
  const deletedIds = Array.isArray(raw.deletedIds)
    ? raw.deletedIds
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0 && id.length <= 256)
        .slice(0, 500)
    : undefined;
  const replaceAll = raw.replaceAll === true ? true : undefined;
  if (!deletedIds?.length && !replaceAll) return undefined;
  return {
    ...(deletedIds?.length ? { deletedIds } : {}),
    ...(replaceAll ? { replaceAll } : {}),
  };
}

export function registerOrgStorageBridge(): void {
  ipcMain.handle(
    'org:saveData',
    async (
      event,
      params: { key: string; value: string; deletedIds?: string[]; replaceAll?: boolean }
    ): Promise<boolean> => {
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
        if (isOrgStorageValueTooLarge(params.key, params.value)) {
          console.error('[OrgStorageBridge] Value exceeds storage limit for saveData key:', params.key);
          return false;
        }
        const saveOptions = parseSaveOptions(params);
        const saved = await orgStorageService.saveData(params.key, params.value, false, saveOptions);
        if (saved) {
          const senderWebContentsId = typeof event?.sender?.id === 'number' ? event.sender.id : undefined;
          if (params.key === CONVERSATIONS_STORAGE_KEY) {
            emitOrgEvent('org.conversationsChanged', {
              ...(senderWebContentsId !== undefined ? { senderWebContentsId } : {}),
              ...(saveOptions?.deletedIds?.length ? { deletedIds: saveOptions.deletedIds } : {}),
              ...(saveOptions?.replaceAll ? { replaceAll: true } : {}),
              timestamp: Date.now(),
            });
          } else if (params.key === DOCKED_CHAT_PREFS_STORAGE_KEY) {
            emitOrgEvent('org.dockedPrefsChanged', {
              ...(senderWebContentsId !== undefined ? { senderWebContentsId } : {}),
              value: params.value,
              timestamp: Date.now(),
            });
          }
        }
        return saved;
      } catch (err) {
        console.error('[OrgStorageBridge] saveData failed:', err);
        return false;
      }
    }
  );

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
