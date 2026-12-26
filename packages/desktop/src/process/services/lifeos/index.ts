/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { AppLauncherService } from './appLauncherService';
import { GoogleDriveSyncService } from './googleDriveSyncService';
import { LifeOsDigestService } from './lifeOsDigestService';
import { LifeOsStore } from './lifeOsStore';
import { MentorAggregatorService } from './mentorAggregatorService';

let storeInstance: LifeOsStore | null = null;
let syncInstance: GoogleDriveSyncService | null = null;
let launcherInstance: AppLauncherService | null = null;
let digestInstance: LifeOsDigestService | null = null;
let mentorInstance: MentorAggregatorService | null = null;

export function getLifeOsStore(): LifeOsStore {
  if (!storeInstance) storeInstance = new LifeOsStore();
  return storeInstance;
}

export function getGoogleDriveSyncService(): GoogleDriveSyncService {
  if (!syncInstance) syncInstance = new GoogleDriveSyncService(getLifeOsStore());
  return syncInstance;
}

export function getAppLauncherService(): AppLauncherService {
  if (!launcherInstance) launcherInstance = new AppLauncherService(getLifeOsStore());
  return launcherInstance;
}

export function getLifeOsDigestService(): LifeOsDigestService {
  if (!digestInstance) digestInstance = new LifeOsDigestService(getLifeOsStore(), getGoogleDriveSyncService());
  return digestInstance;
}

export function getMentorAggregatorService(): MentorAggregatorService {
  if (!mentorInstance) mentorInstance = new MentorAggregatorService(getLifeOsStore());
  return mentorInstance;
}

export { AppLauncherService, GoogleDriveSyncService, LifeOsDigestService, LifeOsStore, MentorAggregatorService };
export { reconcileSyncRecords } from './googleDriveSyncService';
export { computeRoiSummary } from './mentorAggregatorService';
export {
  OrgCardWindowService,
  getOrgCardWindowService,
  setOrgCardWindowMainWindow,
  closeAllOrgCardWindows,
} from './orgCardWindowService';
