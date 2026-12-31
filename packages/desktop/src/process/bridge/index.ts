/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { initApplicationBridge } from './applicationBridge';
import { initDialogBridge } from './dialogBridge';
import { initUpdateBridge } from './updateBridge';
import { initSystemSettingsBridge } from './systemSettingsBridge';
import { registerCompanionAppsBridge } from './companionAppsBridge';
import { initWindowControlsBridge } from './windowControlsBridge';
import { initNotificationBridge } from './notificationBridge';
import { initWebuiBridge } from './webuiBridge';
import { initThemeBridge } from './themeBridge';
import { initTailscaleBridge } from './tailscaleBridge';
import { registerBrowserService } from '../services/browserService';
import { registerBrowserBridge } from './browserBridge';
import { registerDesktopControlBridge } from './desktopControlBridge';
import { registerExcelWorkspaceBridge } from './excelWorkspaceBridge';
import { registerTeamworkHandlers } from '../services/teamwork/teamworkHandler';
import { registerTeamScopingHandlers } from '../services/teamwork/teamScopingHandler';
import { registerKnowledgeRepoBridge } from './knowledgeRepoBridge';
import { registerGatewayBridge } from './gatewayBridge';
import { registerOrgBridge } from './orgBridge';
import { registerWorkProjectBridge } from './workProjectBridge';
import { registerOrgRecoveryBridge } from './orgRecoveryBridge';
import { initOrgArtifactBridge } from './orgArtifactBridge';
import { registerPipelineBridge } from './pipelineBridge';
import { registerHandbookBridge } from './handbookBridge';
import { registerVoiceBridge } from './voiceBridge';
import { registerLifeOsBridge } from './lifeOsBridge';
import { registerEcosystemBridge } from './ecosystemBridge';
import { registerSocialBrowserBridge } from './socialBrowserBridge';
import { registerTriageBridge } from './triageBridge';
import { registerOrgCardWindowBridge } from './orgCardWindowBridge';
import { registerEmailRoutingBridge } from './emailRoutingBridge';
import { registerAssistantRuntimeBridge } from './assistantRuntimeBridge';
import { getGatewayService } from '../services/gateway';

export type BridgeDependencies = Record<string, never>;

export function initAllBridges(_deps: BridgeDependencies = {}): void {
  initDialogBridge();
  initApplicationBridge();
  initWindowControlsBridge();
  initUpdateBridge();
  initSystemSettingsBridge();
  registerCompanionAppsBridge();
  initNotificationBridge();
  initWebuiBridge();
  initTailscaleBridge();
  initThemeBridge();
  registerBrowserService();
  registerBrowserBridge();
  registerDesktopControlBridge();
  registerExcelWorkspaceBridge();
  registerTeamworkHandlers();
  registerTeamScopingHandlers();
  registerKnowledgeRepoBridge();
  registerGatewayBridge();
  registerOrgBridge();
  registerWorkProjectBridge();
  registerOrgRecoveryBridge();
  initOrgArtifactBridge();
  registerPipelineBridge();
  registerHandbookBridge();
  registerVoiceBridge();
  registerLifeOsBridge();
  registerEcosystemBridge();
  registerSocialBrowserBridge();
  registerTriageBridge();
  registerOrgCardWindowBridge();
  registerEmailRoutingBridge();
  registerAssistantRuntimeBridge();
  void getGatewayService()
    .start()
    .catch((err) => {
      console.error('[Gateway] Failed to start gateway service:', err);
    });
}

export {
  initApplicationBridge,
  initDialogBridge,
  initNotificationBridge,
  initSystemSettingsBridge,
  initThemeBridge,
  initTailscaleBridge,
  initUpdateBridge,
  initWebuiBridge,
  initWindowControlsBridge,
};
export { registerWindowMaximizeListeners } from './windowControlsBridge';
export const disposeAllTeamSessions = (): Promise<void> => Promise.resolve();
