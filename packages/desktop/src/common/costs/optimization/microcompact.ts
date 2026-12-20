/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { estimateTokenCount } from '@/common/chat/tokenUsage';
import { containsImportantErrorSignal } from './smartLimits';

export type MicrocompactToolEntry = {
  id: string;
  toolName: string;
  output: string;
  isError?: boolean;
  /** Important results (e.g. write confirmations, diffs, approvals, compaction summaries). */
  isImportant?: boolean;
};

export type MicrocompactOptions = {
  /** Number of most recent tool results to keep intact (default: 5). */
  keepRecentToolResults: number;
  /** Protect errors and important results from being cleared (default: true). */
  protectRecentErrors: boolean;
  /** Skip clearing outputs shorter than this threshold (default: 400 chars). */
  minCharsToClear?: number;
};

export type MicrocompactResult = {
  entries: MicrocompactToolEntry[];
  clearedCount: number;
  protectedCount: number;
  originalChars: number;
  optimizedChars: number;
  estimatedTokensSaved: number;
};

const IMPORTANT_TOOL_PATTERNS = /(?:write|edit|patch|create|delete|approve|compact|plan|commit)/i;

/** Check whether a tool result should be protected from microcompaction. */
export function isProtectedToolResult(entry: MicrocompactToolEntry): boolean {
  if (entry.isError || entry.isImportant) return true;
  if (IMPORTANT_TOOL_PATTERNS.test(entry.toolName)) return true;
  return containsImportantErrorSignal(entry.output);
}

/**
 * Clear outdated tool results older than the most recent `keepRecentToolResults`,
 * replacing bulky historical payloads with compact tombstones while optionally
 * protecting errors and important results.
 */
export function microcompactToolResults(
  entries: MicrocompactToolEntry[],
  options: MicrocompactOptions
): MicrocompactResult {
  const keepRecent = Math.max(0, Math.floor(options.keepRecentToolResults));
  const minChars = options.minCharsToClear ?? 400;
  const cutoffIndex = Math.max(0, entries.length - keepRecent);

  let clearedCount = 0;
  let protectedCount = 0;
  let originalChars = 0;
  let optimizedChars = 0;
  let estimatedTokensSaved = 0;

  const resultEntries = entries.map((entry, index) => {
    const len = entry.output.length;
    originalChars += len;

    // Keep the most recent N tool results untouched.
    if (index >= cutoffIndex || len < minChars) {
      optimizedChars += len;
      return entry;
    }

    if (options.protectRecentErrors && isProtectedToolResult(entry)) {
      protectedCount += 1;
      optimizedChars += len;
      return entry;
    }

    const estTokens = estimateTokenCount(entry.output);
    const tombstone = `[Microcompact: Cleared outdated ${entry.toolName || 'tool'} output (${len.toLocaleString('en-US')} chars / ~${estTokens.toLocaleString('en-US')} est. tokens)]`;
    if (tombstone.length >= len) {
      optimizedChars += len;
      return entry;
    }

    clearedCount += 1;
    optimizedChars += tombstone.length;
    estimatedTokensSaved += Math.max(0, estTokens - estimateTokenCount(tombstone));
    return {
      ...entry,
      output: tombstone,
    };
  });

  return {
    entries: resultEntries,
    clearedCount,
    protectedCount,
    originalChars,
    optimizedChars,
    estimatedTokensSaved,
  };
}

export type HistoryMessageLike = {
  id: string;
  role: string;
  content: string;
  isCompactionSummary?: boolean;
  toolMessages?: Array<{
    id?: string;
    name?: string;
    status?: string;
    output?: string;
    content?: unknown;
  }>;
};

/**
 * Compact tool output snippets attached to historical conversation messages when
 * reconstructing fallback context for restarted or newly opened sessions.
 */
export function microcompactHistoryToolSummaries(
  messages: HistoryMessageLike[],
  options: MicrocompactOptions
): {
  summaryByMessageId: Map<string, string>;
  clearedCount: number;
  originalChars: number;
  optimizedChars: number;
  estimatedTokensSaved: number;
} {
  const flat: Array<{ messageId: string; entry: MicrocompactToolEntry }> = [];
  for (const msg of messages) {
    if (!Array.isArray(msg.toolMessages) || msg.toolMessages.length === 0) continue;
    for (let i = 0; i < msg.toolMessages.length; i++) {
      const tool = msg.toolMessages[i];
      const rawOutput =
        typeof tool.output === 'string' ? tool.output : typeof tool.content === 'string' ? tool.content : '';
      if (!rawOutput.trim()) continue;
      flat.push({
        messageId: msg.id,
        entry: {
          id: tool.id || `${msg.id}:${i}`,
          toolName: tool.name || 'tool',
          output: rawOutput,
          isError: tool.status === 'error' || tool.status === 'failed',
        },
      });
    }
  }

  if (flat.length === 0) {
    return {
      summaryByMessageId: new Map(),
      clearedCount: 0,
      originalChars: 0,
      optimizedChars: 0,
      estimatedTokensSaved: 0,
    };
  }

  const compacted = microcompactToolResults(
    flat.map((item) => item.entry),
    options
  );
  const summaryByMessageId = new Map<string, string>();
  flat.forEach((item, idx) => {
    const compactedEntry = compacted.entries[idx];
    const prev = summaryByMessageId.get(item.messageId);
    const line = `[Tool ${compactedEntry.toolName}]: ${compactedEntry.output}`;
    summaryByMessageId.set(item.messageId, prev ? `${prev}\n${line}` : line);
  });

  return {
    summaryByMessageId,
    clearedCount: compacted.clearedCount,
    originalChars: compacted.originalChars,
    optimizedChars: compacted.optimizedChars,
    estimatedTokensSaved: compacted.estimatedTokensSaved,
  };
}
