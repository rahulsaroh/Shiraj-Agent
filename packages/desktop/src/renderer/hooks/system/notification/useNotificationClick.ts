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
const logger = createLogger('useNotificationClick');

/**
 * Hook to listen for notification click events from main process.
 * Navigates to the corresponding conversation, run, or route when a notification is clicked.
 */
export const useNotificationClick = () => {
  const navigate = useNavigate();

  const handler = useCallback(
    (payload: INotificationClickPayload) => {
      logger.info('[useNotificationClick] Received notification click:', payload);
      if (typeof window !== 'undefined' && typeof window.focus === 'function') {
        window.focus();
      }
      if (payload.route) {
        logger.info('[useNotificationClick] Navigating to route:', payload.route);
        void navigate(payload.route);
        return;
      }
      if (payload.conversation_id) {
        logger.info('[useNotificationClick] Navigating to conversation:', payload.conversation_id);
        void navigate(`/conversation/${encodeURIComponent(payload.conversation_id)}`);
        return;
      }
      if (payload.run_id) {
        logger.info('[useNotificationClick] Navigating to run:', payload.run_id);
        void navigate(`/runs?runId=${encodeURIComponent(payload.run_id)}`);
        return;
      }
      console.warn('[useNotificationClick] No navigation target in payload');
    },
    [navigate]
  );

  useEffect(() => {
    logger.info('[useNotificationClick] Registering notification click handler');
    return ipcBridge.notification.clicked.on(handler);
  }, [handler]);
};
