/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import {
  getTailscaleStatus,
  startTailscale,
  stopTailscale,
  openTailscaleAuth,
  downloadTailscaleInstaller,
  runTailscaleInstaller,
  getTailscalePeers,
  checkTailscaleInstalled,
  getHttpsServeStatus,
  enableHttpsServe,
  disableHttpsServe,
} from '@/process/services/tailscale/tailscaleService';

/**
 * Register the main-process handlers for the shared Tailscale IPC channels.
 */
export function initTailscaleBridge(): void {
  const { tailscale } = ipcBridge;
  tailscale.getStatus.provider(getTailscaleStatus);
  tailscale.start.provider(startTailscale);
  tailscale.stop.provider(stopTailscale);
  tailscale.openAuth.provider(openTailscaleAuth);
  tailscale.downloadInstaller.provider(downloadTailscaleInstaller);
  tailscale.runInstaller.provider(() => runTailscaleInstaller());
  tailscale.checkInstalled.provider(() => checkTailscaleInstalled());
  tailscale.getPeers.provider(getTailscalePeers);
  tailscale.getHttpsServeStatus.provider(() => getHttpsServeStatus());
  tailscale.enableHttpsServe.provider((params) => enableHttpsServe(params.localPort));
  tailscale.disableHttpsServe.provider(() => disableHttpsServe());
}
