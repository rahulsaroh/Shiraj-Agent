/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createLogger } from '@/common/utils/logger';
import { showNotification } from '@process/bridge/notificationBridge';
import { onOrgEvent, type OrgEvent } from './orgEventBus';
import { OrgNotificationCenter } from './orgNotificationCenter';
import { orgTelegramService } from './orgTelegramService';

const logger = createLogger('orgRunNotificationService');

export const orgRunNotificationCenter = new OrgNotificationCenter(
  {},
  new Map([
    [
      'desktop',
      {
        name: 'desktop',
        send: async (payload) => {
          const route =
            payload.event === 'approval_requested'
              ? '/approvals'
              : payload.event === 'budget_alert'
                ? '/costs'
                : undefined;
          await showNotification({
            title: payload.title,
            body: payload.body,
            run_id: payload.runId,
            route,
          });
          return true;
        },
      },
    ],
    [
      'telegram',
      {
        name: 'telegram',
        send: async (payload) => {
          const summaryLine = payload.body ? `${payload.title}\n${payload.body}` : payload.title;
          const runLine = payload.runId ? `\nRun: ${payload.runId}` : '';
          return orgTelegramService.sendNotification(`${summaryLine}${runLine}`);
        },
      },
    ],
  ])
);

/** Notify using the existing per-event notification-center settings. */
export async function handleOrgRunNotification(event: OrgEvent, center = orgRunNotificationCenter): Promise<void> {
  if (!event.payload || typeof event.payload !== 'object') return;
  const { runId, status } = event.payload as { runId?: unknown; status?: unknown };
  if (typeof runId !== 'string' || !runId.trim()) return;

  const notify = async (type: 'approval_requested' | 'run_failed' | 'job_completed', title: string): Promise<void> => {
    try {
      // OS notifications can appear on a lock screen. Never include run details.
      await center.notify(type, title, '', { runId });
    } catch (error) {
      logger.error('[orgRunNotificationService] delivery failed', error);
    }
  };
  if (event.type === 'org.runProgress') {
    if (status === 'failed') await notify('run_failed', 'Org run failed');
    if (status === 'completed') await notify('job_completed', 'Org run completed');
  } else if (event.type === 'org.approvalRequested') {
    await notify('approval_requested', 'Org approval required');
  }
}

/** Register once with the Organization execution event bus. */
export function registerOrgRunNotifications(center = orgRunNotificationCenter): () => void {
  return onOrgEvent((event) => void handleOrgRunNotification(event, center));
}
