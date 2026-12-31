/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { TMessage } from '@/common/chat/chatLib';
import { AIONUI_CLI_HANDOFF_END_MARKER, AIONUI_CLI_HANDOFF_MARKER } from '@/common/config/constants';
import { buildTeamCliHandoffBlock, stripCliHandoffBlock } from '@/common/team/teamCliHandoff';

function makeTextMessage(params: {
  id: string;
  position: 'left' | 'right';
  content: string;
  createdAt?: number;
  senderName?: string;
  hidden?: boolean;
}): TMessage {
  return {
    id: params.id,
    conversation_id: 'conv-1',
    type: 'text',
    position: params.position,
    content: {
      content: params.content,
      ...(params.senderName ? { senderName: params.senderName } : {}),
    },
    created_at: params.createdAt ?? 1000,
    hidden: params.hidden,
  } as TMessage;
}

describe('teamCliHandoff', () => {
  it('builds a bounded handoff transcript wrapped in markers for mid-chat CLI switches', () => {
    const messages: TMessage[] = [
      makeTextMessage({ id: 'm1', position: 'right', content: 'Refactor auth middleware', createdAt: 100 }),
      makeTextMessage({
        id: 'm2',
        position: 'left',
        content: 'Completed step 1 and identified 2 remaining files.',
        createdAt: 200,
      }),
    ];

    const block = buildTeamCliHandoffBlock(messages, {
      fromCli: 'claude',
      toCli: 'codex',
      cliHandoffAt: 300,
      assistantName: 'Architect',
    });

    expect(block).not.toBeNull();
    expect(block).toContain(AIONUI_CLI_HANDOFF_MARKER);
    expect(block).toContain(AIONUI_CLI_HANDOFF_END_MARKER);
    expect(block).toContain('switched from "claude" to "codex"');
    expect(block).toContain('User: Refactor auth middleware');
    expect(block).toContain('Architect: Completed step 1 and identified 2 remaining files.');
  });

  it('returns null when a user message was already sent after cliHandoffAt', () => {
    const messages: TMessage[] = [
      makeTextMessage({ id: 'm1', position: 'right', content: 'First prompt', createdAt: 100 }),
      makeTextMessage({ id: 'm2', position: 'right', content: 'Already continued after switch', createdAt: 500 }),
    ];

    const block = buildTeamCliHandoffBlock(messages, {
      fromCli: 'claude',
      toCli: 'codex',
      cliHandoffAt: 300,
    });

    expect(block).toBeNull();
  });

  it('strips nested handoff blocks cleanly for both UI bubbles and subsequent CLI switches', () => {
    const raw = `${AIONUI_CLI_HANDOFF_MARKER}\n[Earlier messages]\nUser: Old\n${AIONUI_CLI_HANDOFF_END_MARKER}\n\nContinue step 2`;
    expect(stripCliHandoffBlock(raw)).toBe('Continue step 2');

    const messages: TMessage[] = [
      makeTextMessage({ id: 'm1', position: 'right', content: raw, createdAt: 100 }),
      makeTextMessage({ id: 'm2', position: 'left', content: 'Step 2 done', createdAt: 200 }),
    ];

    const nextBlock = buildTeamCliHandoffBlock(messages, {
      fromCli: 'codex',
      toCli: 'antigravity',
      cliHandoffAt: 300,
    });
    expect(nextBlock).toContain('User: Continue step 2');
    expect(nextBlock).not.toContain('User: Old');
  });
});
