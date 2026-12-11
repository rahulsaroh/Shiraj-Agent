/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Listens for Telegram Organization turn requests from the main process and
 * routes them through the main-process execution engine (Phase R2: the
 * renderer executes nothing; it only forwards the typed directive).
 */

import { useEffect } from 'react';
import { ipcBridge } from '@/common';
import type { OrgTelegramTurnRequest } from '@/common/types/orgTelegram';

async function executeTelegramOrgTurn(req: OrgTelegramTurnRequest): Promise<void> {
  try {
    const promptPrefix =
      req.target.kind === 'member'
        ? `[Telegram request addressed to ${req.target.name}]\n`
        : req.target.kind === 'department'
          ? `[Telegram request addressed to Department: ${req.target.name}]\n`
          : '';

    const targetType =
      req.target.kind === 'member'
        ? 'member'
        : req.target.kind === 'department'
          ? 'department_head'
          : req.target.kind === 'team'
            ? 'team_lead'
            : 'ceo';
    const targetId = req.target.kind === 'member' ? req.target.id : undefined;

    const result = await ipcBridge.org.runDirective({
      fromNodeId: 'telegram-bridge',
      toNodeId: req.target.id || 'root-ceo',
      directive: `${promptPrefix}${req.userText}`,
      depth: 0,
      targetType: targetType as never,
      targetId,
      departmentId: req.target.departmentId ?? (req.target.kind === 'department' ? req.target.id : undefined),
      teamId: req.target.teamId ?? (req.target.kind === 'team' ? req.target.id : undefined),
      idempotencyKey: `telegram:${req.requestId}`,
    });

    const replyText = result.summary.trim();
    if (!result.success && !replyText) {
      ipcBridge.org.telegram.sendTurnResult({
        requestId: req.requestId,
        success: false,
        error: result.summary || 'Organization turn failed.',
      });
      return;
    }

    ipcBridge.org.telegram.sendTurnResult({
      requestId: req.requestId,
      success: result.success,
      replyText: replyText || 'Done.',
    });
  } catch (err) {
    ipcBridge.org.telegram.sendTurnResult({
      requestId: req.requestId,
      success: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function useOrgTelegramBridge(): void {
  useEffect(() => {
    return ipcBridge.org.telegram.onTurnRequest((req) => {
      void executeTelegramOrgTurn(req);
    });
  }, []);
}
