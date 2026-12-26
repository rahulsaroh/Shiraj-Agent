/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export const SOCIAL_BROWSER_CHANNELS = {
  GET_STATE: 'socialBrowser:getState',
  ADD_ACCOUNT: 'socialBrowser:addAccount',
  REMOVE_ACCOUNT: 'socialBrowser:removeAccount',
  RENAME_ACCOUNT: 'socialBrowser:renameAccount',
  SET_ACCOUNT_MUTED: 'socialBrowser:setAccountMuted',
  UPDATE_SETTINGS: 'socialBrowser:updateSettings',
  SELECT_ACCOUNT: 'socialBrowser:selectAccount',
  RELOAD_ACCOUNT: 'socialBrowser:reloadAccount',
  NAVIGATE_ACCOUNT: 'socialBrowser:navigateAccount',
  SET_BOUNDS: 'socialBrowser:setBounds',
  SET_VISIBLE: 'socialBrowser:setVisible',
  PREFILL_DRAFT: 'socialBrowser:prefillDraft',
  RECORD_CONSENT: 'socialBrowser:recordConsent',
  UPDATE_SEND_POLICY: 'socialBrowser:updateSendPolicy',
  SET_SEND_KILL_SWITCH: 'socialBrowser:setSendKillSwitch',
  EXECUTE_APPROVED_SEND: 'socialBrowser:executeApprovedSend',
  TRY_AUTO_STOCK_REPLY: 'socialBrowser:tryAutoStockReply',
  GET_AUDIT_LOG: 'socialBrowser:getAuditLog',
  // Main -> Renderer push events
  STATE_CHANGED: 'socialBrowser:stateChanged',
  NOTIFICATION_CAPTURED: 'socialBrowser:notificationCaptured',
  CHALLENGE_DETECTED: 'socialBrowser:challengeDetected',
} as const;

/** Internal IPC channel sent ONLY from the isolated Social Browser partition preload to main. */
export const SOCIAL_PARTITION_NOTIFICATION_CHANNEL = 'social-browser:partition-notification';
