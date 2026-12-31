/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TMessage } from '@/common/chat/chatLib';
import { stripTaskBreakdownPrompt } from '@/common/chat/slash/antigravityCommands';
import { AIONUI_CLI_HANDOFF_END_MARKER, AIONUI_CLI_HANDOFF_MARKER } from '@/common/config/constants';

const DEFAULT_MAX_HANDOFF_CHARS = 8_000;
const PER_MESSAGE_CHAR_LIMIT = 1_200;

function excerptMessage(content: string, limit = PER_MESSAGE_CHAR_LIMIT): string {
  if (content.length <= limit) return content;
  const head = Math.floor(limit * 0.6);
  const tail = limit - head;
  return `${content.slice(0, head)}\n...[truncated]...\n${content.slice(-tail)}`;
}

/**
 * Removes any `[[AION_CLI_HANDOFF]]...[[/AION_CLI_HANDOFF]]` context block
 * so user bubbles stay clean and subsequent CLI switches never nest transcripts.
 */
export function stripCliHandoffBlock(content: string): string {
  let result = content;
  let start = result.indexOf(AIONUI_CLI_HANDOFF_MARKER);
  while (start !== -1) {
    const end = result.indexOf(AIONUI_CLI_HANDOFF_END_MARKER, start + AIONUI_CLI_HANDOFF_MARKER.length);
    if (end === -1) break;
    const before = result.slice(0, start);
    const after = result.slice(end + AIONUI_CLI_HANDOFF_END_MARKER.length);
    result = `${before}${after}`;
    start = result.indexOf(AIONUI_CLI_HANDOFF_MARKER);
  }
  return result.trim();
}

export type TeamCliHandoffOptions = {
  fromCli?: string;
  toCli: string;
  cliHandoffAt?: number;
  assistantName?: string;
  maxChars?: number;
};

/**
 * Builds a bounded, one-shot conversation transcript for a team member whose
 * CLI backend was switched mid-chat (e.g., Claude -> Codex or Antigravity).
 *
 * Returns `null` when there is no prior visible text history or when a user
 * turn was already recorded after `cliHandoffAt`.
 */
export function buildTeamCliHandoffBlock(
  messages: ReadonlyArray<TMessage>,
  opts: TeamCliHandoffOptions
): string | null {
  if (!messages.length) return null;

  if (typeof opts.cliHandoffAt === 'number' && Number.isFinite(opts.cliHandoffAt)) {
    const alreadyContinuedAfterSwitch = messages.some(
      (msg) =>
        msg.type === 'text' &&
        msg.position === 'right' &&
        !msg.hidden &&
        typeof msg.created_at === 'number' &&
        msg.created_at > opts.cliHandoffAt!
    );
    if (alreadyContinuedAfterSwitch) return null;
  }

  const assistantLabel = opts.assistantName?.trim() || 'Assistant';
  const lines: string[] = [];

  for (const msg of messages) {
    if (msg.type !== 'text' || msg.hidden) continue;
    const raw = typeof msg.content?.content === 'string' ? msg.content.content : '';
    if (!raw.trim()) continue;
    const cleaned = stripTaskBreakdownPrompt(stripCliHandoffBlock(raw)).trim();
    if (!cleaned) continue;
    const speaker = msg.position === 'right' ? 'User' : msg.content?.senderName?.trim() || assistantLabel;
    lines.push(`${speaker}: ${excerptMessage(cleaned)}`);
  }

  if (lines.length === 0) return null;

  const maxChars = opts.maxChars ?? DEFAULT_MAX_HANDOFF_CHARS;
  const selected: string[] = [];
  let usedChars = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const entry = lines[i];
    const nextSize = usedChars + entry.length + (selected.length > 0 ? 2 : 0);
    if (selected.length > 0 && nextSize > maxChars) break;
    selected.unshift(entry);
    usedChars = nextSize;
  }

  const switchNote = opts.fromCli
    ? `The CLI for this team chat was switched from "${opts.fromCli}" to "${opts.toCli}" mid-conversation.`
    : `The CLI for this team chat was switched to "${opts.toCli}" mid-conversation.`;

  return [
    AIONUI_CLI_HANDOFF_MARKER,
    `[Earlier messages from this chat. ${switchNote} This transcript is your memory of the conversation so far. Continue from the exact same point without starting over or re-asking questions already answered.]`,
    selected.join('\n\n'),
    AIONUI_CLI_HANDOFF_END_MARKER,
  ].join('\n');
}
