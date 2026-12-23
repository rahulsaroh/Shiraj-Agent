import type { IConfirmation, IMessageAcpPermission, TMessage } from '@/common/chat/chatLib';
import { describe, expect, it } from 'vitest';
import { buildMessageIndex, composeMessageWithIndex } from '@/renderer/pages/conversation/Messages/hooks';
import {
  buildPendingConfirmationMessage,
  hasPermissionMessageForCallId,
  removePermissionMessage,
} from '@/renderer/pages/conversation/Messages/usePendingConfirmationsRecovery';

const confirmation: IConfirmation<string> = {
  id: 'tool-1',
  call_id: 'tool-1',
  title: 'Write file',
  description: 'Write /tmp/current_time.txt',
  command_type: 'edit',
  options: [{ label: 'Allow', value: 'allow_once' }],
};

const acpPermission = (id: string): IMessageAcpPermission => ({
  id: `live-${id}`,
  msg_id: 'shared-turn',
  type: 'acp_permission',
  conversation_id: 'conv-1',
  position: 'left',
  content: { session_id: 'conv-1', tool_call: { tool_call_id: id, title: id }, options: [] },
});

describe('pending confirmations recovery', () => {
  it('keeps simultaneous ACP permission requests independent within one turn', () => {
    const original = [acpPermission('tool-1'), acpPermission('tool-2'), acpPermission('tool-3')];
    const index = buildMessageIndex([]);
    let messages: TMessage[] = [];
    for (const message of original) messages = composeMessageWithIndex(message, messages, index);
    expect(messages).toEqual(original);
    const repeated = { ...original[1], id: 'new-card-id' };
    messages = composeMessageWithIndex(repeated, messages, index);
    expect(messages).toEqual([original[0], repeated, original[2]]);
    expect(removePermissionMessage(messages, { id: 'tool-2' })).toEqual([original[0], original[2]]);
  });

  it('deduplicates live ACP cards and recovered permissions by exact request id', () => {
    const recovered = buildPendingConfirmationMessage('conv-1', confirmation);
    const live = acpPermission('tool-1');
    expect(hasPermissionMessageForCallId([live], 'tool-1')).toBe(true);
    const index = buildMessageIndex([recovered]);
    const merged = composeMessageWithIndex(live, [recovered], index);
    expect(merged).toEqual([live]);
    expect(composeMessageWithIndex(recovered, merged, index)).toEqual([live]);
  });

  it('builds a permission message with stable msg_id from confirmation id', () => {
    const message = buildPendingConfirmationMessage('conv-1', confirmation);

    expect(message.type).toBe('permission');
    expect(message.conversation_id).toBe('conv-1');
    expect(message.msg_id).toBe('confirmation:tool-1');
    expect(message.content.call_id).toBe('tool-1');
  });

  it('detects existing permission messages by call_id', () => {
    const list = [buildPendingConfirmationMessage('conv-1', confirmation)];

    expect(hasPermissionMessageForCallId(list, 'tool-1')).toBe(true);
    expect(hasPermissionMessageForCallId(list, 'tool-2')).toBe(false);
  });

  it('removes recovered permission messages by confirmation id or call_id', () => {
    const list = [
      buildPendingConfirmationMessage('conv-1', confirmation),
      { id: 'text-1', type: 'text', conversation_id: 'conv-1', content: { content: 'hello' } },
    ] as TMessage[];

    const result = removePermissionMessage(list, { id: 'tool-1', call_id: 'tool-1' });

    expect(result).toHaveLength(1);
    expect(result[0].type).toBe('text');
  });
});
