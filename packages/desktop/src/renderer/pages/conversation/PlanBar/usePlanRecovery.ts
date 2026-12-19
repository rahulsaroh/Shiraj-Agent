/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { normalizeDbMessage, useUpdateMessageList } from '@renderer/pages/conversation/Messages/hooks';
import { useConversationRuntimeView } from '@renderer/pages/conversation/runtime/useConversationRuntimeView';
import { useEffect } from 'react';

/**
 * Restore the latest plan when a conversation is reopened.
 *
 * The paginated message load is not enough: `upsert_message` does not refresh
 * `created_at`, so a plan row stays anchored at the START of its turn and a turn
 * with many tool calls buries it outside the default page.
 *
 * Gated on `hydrated` only. The latest snapshot also remains available after
 * the turn ends; a new running turn still requires its own matching plan.
 */
export const usePlanRecovery = (conversation_id: string): void => {
  const update = useUpdateMessageList();
  const { hydrated } = useConversationRuntimeView(conversation_id);
  useEffect(() => {
    if (!conversation_id || !hydrated) return;

    let cancelled = false;
    void ipcBridge.database.getLatestConversationMessageOfType
      .invoke({ conversation_id, type: 'plan' })
      .then((message) => {
        if (cancelled || !message) return;
        const normalized = normalizeDbMessage(message);
        update((list) => (list.some((item) => item.id === normalized.id) ? list : list.concat(normalized)));
      })
      .catch(() => {
        // Best-effort: live plan frames still update the bar; a remount retries.
      });

    return () => {
      cancelled = true;
    };
  }, [conversation_id, hydrated, update]);
};
