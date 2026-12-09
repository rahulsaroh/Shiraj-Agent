/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect } from 'react';
import { ipcBridge } from '@/common';
import type { OrgTelegramTurnRequest } from '@/common/types/orgTelegram';
import type { OrgHierarchy, OrgProject, OrgStorageBundle } from '@/types/organization';
import {
  createDefaultOrgHierarchy,
  createDefaultOrgProjects,
} from '@/renderer/pages/organization/utils/defaultOrgSeed';
import { runCeoTurn } from '@/renderer/pages/organization/utils/ceoExecutionService';

async function executeTelegramOrgTurn(req: OrgTelegramTurnRequest): Promise<void> {
  try {
    const bundle = (await ipcBridge.org.getFullBundle()) as OrgStorageBundle | null;
    const hierarchy: OrgHierarchy = bundle?.hierarchy?.rootCeo ? bundle.hierarchy : createDefaultOrgHierarchy();
    const projects: OrgProject[] = Array.isArray(bundle?.projects) ? bundle.projects : createDefaultOrgProjects();

    const promptPrefix =
      req.target.kind === 'member'
        ? `[Telegram request addressed to ${req.target.name}]\n`
        : req.target.kind === 'department'
          ? `[Telegram request addressed to Department: ${req.target.name}]\n`
          : '';

    const { events } = runCeoTurn(`telegram-${req.chatId}`, `${promptPrefix}${req.userText}`, {
      hierarchy,
      projects,
      userPrompt: `${promptPrefix}${req.userText}`,
      rawUserText: req.userText,
      targetDeptId: req.target.departmentId ?? (req.target.kind === 'department' ? req.target.id : undefined),
      targetTeamId: req.target.teamId ?? (req.target.kind === 'team' ? req.target.id : undefined),
      useRealExecution: true,
    });

    let streamedText = '';
    let finalSynthesis = '';
    let errorMsg = '';

    for await (const ev of events) {
      if (ev.type === 'text-delta' && ev.data.text) {
        streamedText += ev.data.text;
      } else if (ev.type === 'done' && ev.data.finalSynthesis) {
        finalSynthesis = ev.data.finalSynthesis;
      } else if (ev.type === 'error' && ev.data.error) {
        errorMsg = ev.data.error;
      }
    }

    const replyText = (finalSynthesis || streamedText).trim();
    if (errorMsg && !replyText) {
      ipcBridge.org.telegram.sendTurnResult({
        requestId: req.requestId,
        success: false,
        error: errorMsg,
      });
      return;
    }

    ipcBridge.org.telegram.sendTurnResult({
      requestId: req.requestId,
      success: true,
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

/**
 * Listens for incoming Telegram Organization Mode turn requests from the main process
 * and routes them through the Organization CEO/delegation execution engine.
 */
export function useOrgTelegramBridge(): void {
  useEffect(() => {
    return ipcBridge.org.telegram.onTurnRequest((req) => {
      void executeTelegramOrgTurn(req);
    });
  }, []);
}
