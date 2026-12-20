/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { INotificationClickPayload } from '@/common/adapter/ipcBridge';
import { useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ipcBridge } from '@/common';
import { createLogger } from '@/common/utils/logger';
import { navigateToNotificationTarget } from './navigateToNotificationTarget';
const logger = createLogger('useNotificationClick');

/**
 * Hook to listen for notification click events from main process.
 * Navigates to the corresponding conversation, team, organization chat, run, or route when a notification is clicked.
 */
export const useNotificationClick = () => {
  const navigate = useNavigate();

  const handler = useCallback(
    (payload: INotificationClickPayload) => {
      logger.info('[useNotificationClick] Received notification click:', payload);
      if (typeof window !== 'undefined' && typeof window.focus === 'function') {
        window.focus();
      }
      if (!payload.route && !payload.conversation_id && !payload.run_id) {
        console.warn('[useNotificationClick] No navigation target in payload');
        return;
      }
      navigateToNotificationTarget(
        {
          route: payload.route,
          conversationId: payload.conversation_id,
          runId: payload.run_id,
        },
        navigate
      );
    },
    [navigate]
  );

  useEffect(() => {
    logger.info('[useNotificationClick] Registering notification click handler');
    return ipcBridge.notification.clicked.on(handler);
  }, [handler]);
};
