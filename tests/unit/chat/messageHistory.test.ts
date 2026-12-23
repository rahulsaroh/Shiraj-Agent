/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { TMessage } from '@/common/chat/chatLib';
import { enforceTaskBreakdownPrompt } from '@/common/chat/slash/antigravityCommands';
import { getConversationInputHistory } from '@/renderer/utils/chat/messageHistory';

const makeUserMessage = (id: string, content: string, conversationId = 'conv-1'): TMessage =>
  ({
    id,
    conversation_id: conversationId,
    type: 'text',
    position: 'right',
    content: { content },
    createdAt: Date.now(),
  }) as TMessage;

describe('getConversationInputHistory', () => {
  it('returns empty array when conversation_id is missing', () => {
    expect(getConversationInputHistory([makeUserMessage('1', 'hello')])).toEqual([]);
  });

  it('strips injected task breakdown instructions and trailing org team assignment block', () => {
    const wrapped = [
      enforceTaskBreakdownPrompt('start implementing'),
      '',
      '---',
      '# Organization team assignment',
      'You lead Shiraj Agent (teamId: 01a2a313-b43a-7c30-ac6b-23cc3a710357).',
    ].join('\n');

    expect(getConversationInputHistory([makeUserMessage('1', wrapped)], 'conv-1')).toEqual(['start implementing']);
  });

  it('strips standalone org team assignment and attached repository context blocks', () => {
    const withTeamAssignment =
      'Check status\n\n---\n# Organization team assignment\nYou lead Shiraj Agent (teamId: team-1).';
    const withRepoContext =
      'Review auth\n\n---\n# Organization attached repository context\nUse these existing attachments.';

    expect(
      getConversationInputHistory(
        [makeUserMessage('1', withTeamAssignment), makeUserMessage('2', withRepoContext)],
        'conv-1'
      )
    ).toEqual(['Review auth', 'Check status']);
  });

  it('deduplicates entries after stripping injected suffixes and skips empty cleaned entries', () => {
    const first = 'deploy\n\n---\n# Organization team assignment\nteamId: a';
    const second = enforceTaskBreakdownPrompt('deploy');
    const onlyInjected = '\n\n---\n# Organization team assignment\nteamId: b';

    expect(
      getConversationInputHistory(
        [makeUserMessage('1', first), makeUserMessage('2', second), makeUserMessage('3', onlyInjected)],
        'conv-1'
      )
    ).toEqual(['deploy']);
  });

  it('preserves normal user messages that contain horizontal rules', () => {
    const markdownMessage = 'First section\n\n---\nSecond section';
    expect(getConversationInputHistory([makeUserMessage('1', markdownMessage)], 'conv-1')).toEqual([markdownMessage]);
  });
});
