/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { estimateTokenCount } from '@/common/chat/tokenUsage';
import { containsImportantErrorSignal } from './smartLimits';

export type DuplicateCheckParams = {
  sessionKey: string;
  toolName: string;
  argsFingerprint: string;
  output: string;
  isError?: boolean;
  protectErrors?: boolean;
  /** Minimum output length before duplicate stubbing applies (avoid replacing tiny outputs). */
  minChars?: number;
};

export type DuplicateCheckResult = {
  output: string;
  deduplicated: boolean;
  originalChars: number;
  optimizedChars: number;
  estimatedTokensSaved: number;
  protectedError: boolean;
  repeatCount: number;
};

type SessionToolCacheEntry = {
  contentHash: string;
  originalChars: number;
  timestamp: number;
  repeatCount: number;
};

const MAX_SESSIONS = 200;
const MAX_ENTRIES_PER_SESSION = 150;
const DEFAULT_MIN_DEDUP_CHARS = 400;

/**
 * Pure FNV-1a 64-bit-like hex digest (works identically in main Node and renderer browser
 * without importing node:crypto in shared common code).
 */
export function fingerprintText(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/** Stable JSON fingerprint for tool arguments. */
export function fingerprintArgs(args: unknown): string {
  if (args === null || args === undefined) return 'null';
  if (typeof args !== 'object') return fingerprintText(String(args));
  try {
    const sorted = JSON.stringify(args, Object.keys(args as Record<string, unknown>).toSorted());
    return fingerprintText(sorted);
  } catch {
    return fingerprintText(String(args));
  }
}

/**
 * Bounded per-session duplicate tool-result detector.
 *
 * When a tool is called repeatedly with identical arguments and produces the exact
 * same output within a session, replaces the repeated payload with a compact reference
 * stub so the model does not re-ingest redundant kilobytes of identical text.
 */
export class DuplicateResultDetector {
  private sessions = new Map<string, Map<string, SessionToolCacheEntry>>();

  checkAndRecord(params: DuplicateCheckParams): DuplicateCheckResult {
    const {
      sessionKey,
      toolName,
      argsFingerprint,
      output,
      isError = false,
      protectErrors = true,
      minChars = DEFAULT_MIN_DEDUP_CHARS,
    } = params;

    const originalChars = output.length;
    const hasError = isError || containsImportantErrorSignal(output);
    const protectedError = protectErrors && hasError;

    if (!sessionKey || originalChars < minChars) {
      return {
        output,
        deduplicated: false,
        originalChars,
        optimizedChars: originalChars,
        estimatedTokensSaved: 0,
        protectedError,
        repeatCount: 1,
      };
    }

    let sessionMap = this.sessions.get(sessionKey);
    if (!sessionMap) {
      if (this.sessions.size >= MAX_SESSIONS) {
        const oldestSession = this.sessions.keys().next().value;
        if (oldestSession !== undefined) this.sessions.delete(oldestSession);
      }
      sessionMap = new Map();
      this.sessions.set(sessionKey, sessionMap);
    } else {
      // Refresh LRU order
      this.sessions.delete(sessionKey);
      this.sessions.set(sessionKey, sessionMap);
    }

    const entryKey = `${toolName}:${argsFingerprint}`;
    const contentHash = fingerprintText(output);
    const existing = sessionMap.get(entryKey);

    if (existing && existing.contentHash === contentHash) {
      existing.repeatCount += 1;
      existing.timestamp = Date.now();

      // When error protection is active, never hide repeated error outputs.
      if (protectedError) {
        return {
          output,
          deduplicated: false,
          originalChars,
          optimizedChars: originalChars,
          estimatedTokensSaved: 0,
          protectedError: true,
          repeatCount: existing.repeatCount,
        };
      }

      const estimatedFullTokens = estimateTokenCount(output);
      const stub =
        `[Token Optimization: Identical ${toolName} result already in context ` +
        `(repeat #${existing.repeatCount}, ${originalChars.toLocaleString('en-US')} chars / ~${estimatedFullTokens.toLocaleString('en-US')} est. tokens omitted, hash ${contentHash.slice(0, 8)}). ` +
        `Refer to the earlier ${toolName} output above.]`;

      if (stub.length >= originalChars) {
        return {
          output,
          deduplicated: false,
          originalChars,
          optimizedChars: originalChars,
          estimatedTokensSaved: 0,
          protectedError: false,
          repeatCount: existing.repeatCount,
        };
      }

      const saved = Math.max(0, estimatedFullTokens - estimateTokenCount(stub));
      return {
        output: stub,
        deduplicated: true,
        originalChars,
        optimizedChars: stub.length,
        estimatedTokensSaved: saved,
        protectedError: false,
        repeatCount: existing.repeatCount,
      };
    }

    if (sessionMap.size >= MAX_ENTRIES_PER_SESSION) {
      const oldestEntry = sessionMap.keys().next().value;
      if (oldestEntry !== undefined) sessionMap.delete(oldestEntry);
    }
    sessionMap.set(entryKey, {
      contentHash,
      originalChars,
      timestamp: Date.now(),
      repeatCount: 1,
    });

    return {
      output,
      deduplicated: false,
      originalChars,
      optimizedChars: originalChars,
      estimatedTokensSaved: 0,
      protectedError,
      repeatCount: 1,
    };
  }

  clearSession(sessionKey: string): void {
    this.sessions.delete(sessionKey);
  }

  clearAll(): void {
    this.sessions.clear();
  }
}
