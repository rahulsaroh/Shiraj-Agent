/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { BUILTIN_DESKTOP_CONTROL_NAME } from './constants';

export const DESKTOP_CONTROL_PROMPT_MARKER = '[Desktop Control MCP available]';

const EXPLICIT_DESKTOP_CONTROL_REGEX =
  /\b(?:call|use|invoke|run|start|activate|launch|open|connect(?:\s+to)?)\s+(?:the\s+)?(?:desktop|pc|computer|gui)\s+mcp\b|\baionui-desktop-control\b|\b(?:use|control|operate|take\s+(?:over|control\s+of))\s+(?:my|the)\s+(?:desktop|screen|pc|gui|mouse|keyboard)\b|\b(?:take|capture|grab)\s+(?:a\s+)?screenshot\b|\b(?:look\s+at|see|inspect|read)\s+(?:my|the)\s+screen\b|\bdesktop_(?:screenshot|list_windows|focus_window|ui_tree|click|move|drag|type|hotkey|scroll|get_cursor)\b/i;

const CAPABILITY_QUESTION_REGEX =
  /\b(?:what\s+can\s+you\s+do|your\s+capabilities|can\s+you\s+(?:control|use|see|click|interact|operate)\s+(?:my\s+)?(?:pc|desktop|screen|gui|computer|mouse|keyboard))\b/i;

const DESKTOP_CONTROL_CAPABILITY_BLOCK = [
  DESKTOP_CONTROL_PROMPT_MARKER,
  `You have access to the built-in MCP server \`${BUILTIN_DESKTOP_CONTROL_NAME}\` for OS-level Windows desktop GUI control:`,
  '- Observe: `desktop_screenshot` (supports `gridOverlay: true`), `desktop_list_windows`, `desktop_ui_tree`, `desktop_get_cursor`',
  '- Act: `desktop_focus_window`, `desktop_click`, `desktop_move`, `desktop_drag`, `desktop_type`, `desktop_hotkey`, `desktop_scroll`',
  'Do NOT claim that you cannot see the screen, take screenshots, or click GUI elements. State-changing actions are gated by user confirmation when confirmation mode is enabled.',
].join('\n');

const DESKTOP_CONTROL_ACTIVE_DIRECTIVE = [
  'The user is explicitly asking you to use Desktop Control right now.',
  `Immediately invoke \`desktop_screenshot\` (with \`gridOverlay: true\` if you need pixel coordinates) or \`desktop_list_windows\` / \`desktop_ui_tree\` from \`${BUILTIN_DESKTOP_CONTROL_NAME}\` to inspect the desktop, then perform the requested actions.`,
].join(' ');

/**
 * Returns true when the user explicitly asks to invoke the desktop MCP or operate the PC/screen visually.
 */
export function isExplicitDesktopControlRequest(input: string): boolean {
  return EXPLICIT_DESKTOP_CONTROL_REGEX.test(input);
}

/**
 * Returns true when the prompt should include Desktop Control capability awareness.
 */
export function shouldInjectDesktopControlPrompt(input: string): boolean {
  return EXPLICIT_DESKTOP_CONTROL_REGEX.test(input) || CAPABILITY_QUESTION_REGEX.test(input);
}

/**
 * Prepends Desktop Control MCP guidance to a user prompt when relevant or forced.
 * Avoids duplicate injection and respects `enabled: false`.
 */
export function enforceDesktopControlPrompt(input: string, options?: { enabled?: boolean; force?: boolean }): string {
  if (options?.enabled === false) {
    return input;
  }
  if (input.includes(DESKTOP_CONTROL_PROMPT_MARKER)) {
    return input;
  }
  const explicit = isExplicitDesktopControlRequest(input);
  if (!options?.force && !explicit && !CAPABILITY_QUESTION_REGEX.test(input)) {
    return input;
  }

  const header =
    explicit || options?.force
      ? `${DESKTOP_CONTROL_CAPABILITY_BLOCK}\n${DESKTOP_CONTROL_ACTIVE_DIRECTIVE}`
      : DESKTOP_CONTROL_CAPABILITY_BLOCK;

  return `${header}\n\n${input}`;
}
