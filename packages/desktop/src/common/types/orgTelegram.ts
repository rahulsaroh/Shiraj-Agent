/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type OrgTelegramMode = 'assistant' | 'organization';

export type OrgTelegramTargetKind = 'ceo' | 'department' | 'team' | 'member';

export type OrgTelegramTarget = {
  kind: OrgTelegramTargetKind;
  id?: string;
  name: string;
  departmentId?: string;
  teamId?: string;
};

export type OrgTelegramAuthorizedUser = {
  chatId: string;
  username?: string;
  displayName: string;
  authorizedAt: number;
  lastActive?: number;
  activeTarget?: OrgTelegramTarget;
};

export type OrgTelegramPendingPairing = {
  code: string;
  chatId: string;
  username?: string;
  displayName: string;
  requestedAt: number;
  expiresAt: number;
};

export type OrgTelegramConfigSnapshot = {
  enabled: boolean;
  hasToken: boolean;
  botUsername?: string;
  connected: boolean;
  lastError?: string;
  autoRunTasks: boolean;
  defaultTarget: OrgTelegramTarget;
  authorizedUsers: OrgTelegramAuthorizedUser[];
  pendingPairings: OrgTelegramPendingPairing[];
};

export type OrgTelegramTurnRequest = {
  requestId: string;
  chatId: string;
  userText: string;
  target: OrgTelegramTarget;
  taskId?: string;
};

export type OrgTelegramTurnResult = {
  requestId: string;
  success: boolean;
  replyText?: string;
  error?: string;
};
