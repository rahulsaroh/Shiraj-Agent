/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IMessagePlan, TMessage } from '@/common/chat/chatLib';
import { useMessageList } from '@renderer/pages/conversation/Messages/hooks';
import { useMemo } from 'react';

/** Parse assistant checklist snapshots outside fenced code blocks. */
function checklistPlan(message: TMessage): IMessagePlan | undefined {
  if (
    message.type !== 'text' ||
    message.position !== 'left' ||
    message.hidden ||
    message.content.teammateMessage ||
    typeof message.content.content !== 'string'
  ) {
    return undefined;
  }
  const entries: IMessagePlan['content']['entries'] = [];
  let fence: string | undefined;
  for (const line of message.content.content.split(/\r?\n/)) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1][0];
      else if (marker[1][0] === fence) fence = undefined;
      continue;
    }
    if (fence) continue;
    const task = line.match(/^\s*[-*+]\s+\[([ xX/])\]\s+(.+?)\s*$/);
    if (!task) continue;
    const status = task[1] === ' ' ? 'pending' : task[1] === '/' ? 'in_progress' : 'completed';
    entries.push({ content: task[2], status });
  }
  if (!entries.length) return undefined;
  return {
    id: message.id,
    msg_id: message.msg_id,
    conversation_id: message.conversation_id,
    type: 'plan',
    position: 'left',
    created_at: message.created_at,
    content: {
      session_id: message.conversation_id,
      turn_id: message.backend_turn_id ?? message.content.turn_id,
      entries,
    },
  };
}

/** Keep the latest plan from either a native update or an assistant checklist.
 * A native snapshot is authoritative when both describe the same turn.
 */
export const selectLatestPlan = (list: TMessage[]): IMessagePlan | undefined => {
  let native: IMessagePlan | undefined;
  let checklist: IMessagePlan | undefined;
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const message = list[index];
    if (message.type === 'plan') {
      if (!native || (message.created_at ?? 0) > (native.created_at ?? 0)) native = message;
      continue;
    }
    if (checklist && (message.created_at ?? 0) <= (checklist.created_at ?? 0)) continue;
    const candidate = checklistPlan(message);
    if (candidate) checklist = candidate;
  }
  if (!native || !checklist) return native ?? checklist;
  if (native.content.turn_id && native.content.turn_id === checklist.content.turn_id) return native;
  return (checklist.created_at ?? 0) > (native.created_at ?? 0) ? checklist : native;
};

export const useLatestPlan = (): IMessagePlan | undefined => {
  const list = useMessageList();
  return useMemo(() => selectLatestPlan(list), [list]);
};
