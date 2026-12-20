/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { estimateTokenCount } from '@/common/chat/tokenUsage';

export type SmartLimitOptions = {
  toolName?: string;
  /** Override maximum output character budget for normal results. */
  maxChars?: number;
  /** Protect errors, stack traces, and test failures when truncating. */
  protectErrors?: boolean;
  /** Explicit error flag (e.g. non-zero shell exit code or tool isError). */
  isError?: boolean;
};

export type SmartLimitResult = {
  output: string;
  truncated: boolean;
  originalChars: number;
  optimizedChars: number;
  estimatedTokensSaved: number;
  protectedError: boolean;
};

const DEFAULT_LIMITS_BY_TOOL: Record<string, number> = {
  run_shell: 12_000,
  read_file: 24_000,
  list_dir: 10_000,
  scan_folder: 12_000,
  load_knowledge_repo: 24_000,
};

const DEFAULT_GENERIC_LIMIT = 16_000;
const ERROR_BUDGET_MULTIPLIER = 1.5;
const ERROR_LINE_PATTERN =
  /(?:^|\b)(?:error|err!|exception|traceback|fatal|failed|failure|panic|syntaxerror|typeerror|referenceerror|assertionerror|enoent|eacces|segmentation fault|unhandled|exit code [1-9]\d*|FAIL\b|×\s)/i;
const STACK_FRAME_PATTERN = /^\s*(?:at\s+.+\(.+:\d+:\d+\)|File\s+"[^"]+",\s+line\s+\d+)/;

/** Detect whether a tool output carries error or test-failure signals. */
export function containsImportantErrorSignal(text: string): boolean {
  if (!text) return false;
  return ERROR_LINE_PATTERN.test(text) || STACK_FRAME_PATTERN.test(text);
}

/** Resolve the character cap for a given tool name. */
export function getToolCharLimit(toolName?: string, overrideMaxChars?: number): number {
  if (typeof overrideMaxChars === 'number' && Number.isFinite(overrideMaxChars) && overrideMaxChars >= 500) {
    return Math.floor(overrideMaxChars);
  }
  const key = toolName?.trim().toLowerCase() ?? '';
  return DEFAULT_LIMITS_BY_TOOL[key] ?? DEFAULT_GENERIC_LIMIT;
}

/**
 * Apply smart head+tail output limiting before a tool result enters model context.
 *
 * When `protectErrors` is enabled and error signals are detected, the limiter:
 * 1. Expands the budget by 1.5x so diagnostic context is not lost.
 * 2. Extracts salient error / stack-trace lines from the omitted middle section.
 */
export function applySmartToolOutputLimit(text: string, options: SmartLimitOptions = {}): SmartLimitResult {
  const originalChars = text.length;
  if (originalChars === 0) {
    return {
      output: text,
      truncated: false,
      originalChars: 0,
      optimizedChars: 0,
      estimatedTokensSaved: 0,
      protectedError: false,
    };
  }

  const protectErrors = options.protectErrors !== false;
  const hasErrorSignal = Boolean(options.isError) || containsImportantErrorSignal(text);
  const protectedError = protectErrors && hasErrorSignal;
  const baseLimit = getToolCharLimit(options.toolName, options.maxChars);
  const effectiveLimit = protectedError ? Math.floor(baseLimit * ERROR_BUDGET_MULTIPLIER) : baseLimit;

  if (originalChars <= effectiveLimit) {
    return {
      output: text,
      truncated: false,
      originalChars,
      optimizedChars: originalChars,
      estimatedTokensSaved: 0,
      protectedError,
    };
  }

  // Reserve space for the omission marker and optional protected error excerpt.
  const markerReserve = 240;
  const contentBudget = Math.max(400, effectiveLimit - markerReserve);
  const headBudget = Math.floor(contentBudget * (protectedError ? 0.35 : 0.55));
  const tailBudget = Math.floor(contentBudget * (protectedError ? 0.45 : 0.45));
  const errorExcerptBudget = protectedError ? Math.max(0, contentBudget - headBudget - tailBudget) : 0;

  const head = text.slice(0, headBudget).trimEnd();
  const tail = text.slice(originalChars - tailBudget).trimStart();
  const middle = text.slice(headBudget, originalChars - tailBudget);

  let errorExcerpt = '';
  if (protectedError && errorExcerptBudget >= 120 && middle.length > 0) {
    const errorLines: string[] = [];
    let used = 0;
    for (const line of middle.split(/\r?\n/)) {
      if (!ERROR_LINE_PATTERN.test(line) && !STACK_FRAME_PATTERN.test(line)) continue;
      const trimmed = line.length > 260 ? `${line.slice(0, 260)}...` : line;
      if (used + trimmed.length + 1 > errorExcerptBudget) break;
      errorLines.push(trimmed);
      used += trimmed.length + 1;
    }
    if (errorLines.length > 0) {
      errorExcerpt = `\n[Preserved error lines from omitted middle]\n${errorLines.join('\n')}\n`;
    }
  }

  const omittedChars = Math.max(0, originalChars - head.length - tail.length - errorExcerpt.length);
  const omittedTokensEst = estimateTokenCount(middle) - (errorExcerpt ? estimateTokenCount(errorExcerpt) : 0);
  const marker =
    `\n\n[Token Optimization: Omitted ${omittedChars.toLocaleString('en-US')} chars (~${Math.max(1, omittedTokensEst).toLocaleString('en-US')} est. tokens) ` +
    `from ${options.toolName || 'tool'} output (${originalChars.toLocaleString('en-US')} chars total).` +
    `${protectedError ? ' Recent errors preserved.' : ''}]\n\n`;

  const output = `${head}${marker}${errorExcerpt}${tail}`;
  const optimizedChars = output.length;
  const savedTokens =
    optimizedChars < originalChars ? Math.max(0, estimateTokenCount(text) - estimateTokenCount(output)) : 0;

  return {
    output: optimizedChars < originalChars ? output : text,
    truncated: optimizedChars < originalChars,
    originalChars,
    optimizedChars: optimizedChars < originalChars ? optimizedChars : originalChars,
    estimatedTokensSaved: savedTokens,
    protectedError,
  };
}
