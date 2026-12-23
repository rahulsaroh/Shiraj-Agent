/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import {
  applySmartToolOutputLimit,
  DEFAULT_TOKEN_OPTIMIZATION_SETTINGS,
  DuplicateResultDetector,
  fingerprintArgs,
  normalizeTokenOptimizationSettings,
  type OptimizationScope,
  type RtkGainSnapshot,
  type TokenOptimizationEvent,
  type TokenOptimizationSettings,
} from '@/common/costs/optimization';
import { estimateTokenCount } from '@/common/chat/tokenUsage';
import { detectRtkStatus, getCachedRtkStatus, rewriteCommandForRtk, type RtkRewriteResult } from './rtkAdapter';

type EventSink = (event: TokenOptimizationEvent) => void;

/**
 * Main-process centralized token optimization coordinator.
 *
 * Applies pre-context savings in priority order:
 * 1. RTK command rewriting for supported terminal commands (reduces output at source)
 * 2. Smart tool output limiting (with error/stack-trace preservation)
 * 3. Per-session duplicate result detection
 *
 * Emits structured, explicitly estimated savings events to registered sinks
 * (bridged to renderer via IPC) without touching actual provider token counters.
 */
class MainTokenOptimizer {
  private settings: TokenOptimizationSettings = { ...DEFAULT_TOKEN_OPTIMIZATION_SETTINGS };
  private duplicateDetector = new DuplicateResultDetector();
  private sinks = new Set<EventSink>();
  private recentEvents: TokenOptimizationEvent[] = [];
  private rtkWatermark: RtkGainSnapshot | null = null;

  getSettings(): TokenOptimizationSettings {
    return { ...this.settings };
  }

  setSettings(patch: Partial<TokenOptimizationSettings>): TokenOptimizationSettings {
    this.settings = normalizeTokenOptimizationSettings({ ...this.settings, ...patch });
    return { ...this.settings };
  }

  getRtkWatermark(): RtkGainSnapshot | null {
    return this.rtkWatermark ? { ...this.rtkWatermark } : null;
  }

  setRtkWatermark(snapshot: RtkGainSnapshot | null): void {
    this.rtkWatermark = snapshot ? { ...snapshot } : null;
  }

  /**
   * Sync cumulative savings reported by `rtk gain` using a persisted baseline/watermark
   * so external CLI runs (Claude/Codex/Gemini/Antigravity) and AionUi shell runs are all
   * captured cleanly without double-counting or dumping historical pre-install totals.
   */
  syncRtkGain(
    snapshot: RtkGainSnapshot | null,
    options?: { scope?: OptimizationScope; detail?: string }
  ): TokenOptimizationEvent | null {
    if (!snapshot || !this.settings.enabled || !this.settings.rtkEnabled) {
      return null;
    }

    const prev = this.rtkWatermark;
    this.rtkWatermark = { ...snapshot };

    // First observation establishes the baseline without fabricating a historical spike.
    if (!prev) {
      return null;
    }

    // If RTK history was reset/truncated, adopt the new baseline silently.
    if (snapshot.totalCommands < prev.totalCommands || snapshot.totalSavedTokens < prev.totalSavedTokens) {
      return null;
    }

    const deltaCommands = snapshot.totalCommands - prev.totalCommands;
    const deltaSaved = snapshot.totalSavedTokens - prev.totalSavedTokens;
    const deltaInput = Math.max(0, snapshot.totalInputTokens - prev.totalInputTokens);
    const deltaOutput = Math.max(0, snapshot.totalOutputTokens - prev.totalOutputTokens);

    if (deltaCommands === 0 && deltaSaved === 0) {
      return null;
    }

    return this.emitEvent({
      scope: options?.scope ?? 'workplace',
      strategy: 'rtk_filter',
      toolName: 'rtk_gain',
      originalChars: deltaInput * 4,
      optimizedChars: deltaOutput * 4,
      estimatedTokensSaved: deltaSaved,
      detail: options?.detail ?? `RTK filtered ${deltaCommands} command(s) (saved ~${deltaSaved} tokens)`,
    });
  }

  subscribeEvents(sink: EventSink): () => void {
    this.sinks.add(sink);
    return () => {
      this.sinks.delete(sink);
    };
  }

  getRecentEvents(): TokenOptimizationEvent[] {
    return [...this.recentEvents];
  }

  clearRecentEvents(): void {
    this.recentEvents = [];
  }

  clearSession(sessionKey: string): void {
    this.duplicateDetector.clearSession(sessionKey);
  }

  resetForTests(): void {
    this.settings = { ...DEFAULT_TOKEN_OPTIMIZATION_SETTINGS };
    this.duplicateDetector.clearAll();
    this.recentEvents = [];
    this.rtkWatermark = null;
  }

  emitEvent(
    event: Omit<TokenOptimizationEvent, 'id' | 'timestamp' | 'estimated'> & {
      id?: string;
      timestamp?: number;
    }
  ): TokenOptimizationEvent {
    const full: TokenOptimizationEvent = {
      id: event.id ?? `mopt_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      timestamp: event.timestamp ?? Date.now(),
      estimated: true,
      ...event,
      originalChars: Math.max(0, Math.floor(event.originalChars)),
      optimizedChars: Math.max(0, Math.floor(event.optimizedChars)),
      estimatedTokensSaved: Math.max(0, Math.floor(event.estimatedTokensSaved)),
    };
    this.recentEvents = [...this.recentEvents.slice(-199), full];
    for (const sink of this.sinks) {
      try {
        sink(full);
      } catch {
        // Never allow telemetry sink failures to break tool execution
      }
    }
    return full;
  }

  /**
   * Prepare a shell command for execution with RTK filtering if enabled and available.
   * Ensures RTK availability has been probed at least once without failing on missing binary.
   */
  async prepareShellCommand(command: string): Promise<RtkRewriteResult> {
    if (!this.settings.enabled || !this.settings.rtkEnabled) {
      return { command, rewritten: false, originalCommand: command, reason: 'disabled' };
    }
    const status = getCachedRtkStatus() ?? (await detectRtkStatus().catch((): null => null));
    return rewriteCommandForRtk(command, {
      enabled: this.settings.enabled && this.settings.rtkEnabled,
      rtkStatus: status,
    });
  }

  /**
   * Optimize a shell tool's stdout/stderr before returning it into model context.
   */
  optimizeShellOutput(params: {
    stdout: string;
    stderr: string;
    exitCode: number;
    command: string;
    rtkRewritten?: boolean;
    scope?: OptimizationScope;
    sessionKey?: string;
    runId?: string;
    conversationId?: string;
  }): {
    stdout: string;
    stderr: string;
    estimatedTokensSaved: number;
    truncated: boolean;
  } {
    const scope = params.scope ?? 'organization';
    const isError = params.exitCode !== 0;

    if (params.rtkRewritten) {
      // RTK already compacted stdout before it reached Node.js; record a conservative
      // notice event without inventing inflated savings (actual savings are tracked by `rtk gain`).
      const outChars = params.stdout.length + params.stderr.length;
      this.emitEvent({
        scope,
        strategy: 'rtk_filter',
        toolName: 'run_shell',
        runId: params.runId,
        conversationId: params.conversationId,
        originalChars: outChars,
        optimizedChars: outChars,
        estimatedTokensSaved: 0,
        detail: `RTK filtered: ${params.command.slice(0, 80)}`,
      });
    }

    if (!this.settings.enabled || !this.settings.smartToolLimitsEnabled) {
      return { stdout: params.stdout, stderr: params.stderr, estimatedTokensSaved: 0, truncated: false };
    }

    const stdoutLimit = applySmartToolOutputLimit(params.stdout, {
      toolName: 'run_shell',
      protectErrors: this.settings.protectRecentErrors,
      isError,
    });
    const stderrLimit = applySmartToolOutputLimit(params.stderr, {
      toolName: 'run_shell',
      maxChars: 8_000,
      protectErrors: this.settings.protectRecentErrors,
      isError: true,
    });

    const totalSaved = stdoutLimit.estimatedTokensSaved + stderrLimit.estimatedTokensSaved;
    const truncated = stdoutLimit.truncated || stderrLimit.truncated;
    if (truncated && totalSaved > 0) {
      this.emitEvent({
        scope,
        strategy: 'smart_limit',
        toolName: 'run_shell',
        runId: params.runId,
        conversationId: params.conversationId,
        originalChars: stdoutLimit.originalChars + stderrLimit.originalChars,
        optimizedChars: stdoutLimit.optimizedChars + stderrLimit.optimizedChars,
        estimatedTokensSaved: totalSaved,
        detail: params.command.slice(0, 80),
        protectedResult: stdoutLimit.protectedError || stderrLimit.protectedError,
      });
    }

    return {
      stdout: stdoutLimit.output,
      stderr: stderrLimit.output,
      estimatedTokensSaved: totalSaved,
      truncated,
    };
  }

  /**
   * Optimize any structured or string tool response (read_file, list_dir, scan_folder,
   * org bridge tools) using smart limits + duplicate result detection before MCP serialization.
   */
  optimizeToolPayload(params: {
    toolName: string;
    args: unknown;
    result: unknown;
    isError?: boolean;
    scope?: OptimizationScope;
    sessionKey?: string;
    runId?: string;
    conversationId?: string;
  }): {
    result: unknown;
    estimatedTokensSaved: number;
    optimized: boolean;
  } {
    if (!this.settings.enabled) {
      return { result: params.result, estimatedTokensSaved: 0, optimized: false };
    }

    const scope = params.scope ?? 'organization';
    const isString = typeof params.result === 'string';
    const serialized: string =
      typeof params.result === 'string'
        ? params.result
        : params.result !== undefined
          ? JSON.stringify(params.result, null, 2)
          : '';

    if (!serialized) {
      return { result: params.result, estimatedTokensSaved: 0, optimized: false };
    }

    let currentText = serialized;
    let totalSaved = 0;
    let optimized = false;

    // 1. Smart output limit first
    if (this.settings.smartToolLimitsEnabled) {
      const limited = applySmartToolOutputLimit(currentText, {
        toolName: params.toolName,
        protectErrors: this.settings.protectRecentErrors,
        isError: params.isError,
      });
      if (limited.truncated && limited.estimatedTokensSaved > 0) {
        currentText = limited.output;
        totalSaved += limited.estimatedTokensSaved;
        optimized = true;
        this.emitEvent({
          scope,
          strategy: 'smart_limit',
          toolName: params.toolName,
          runId: params.runId,
          conversationId: params.conversationId,
          originalChars: limited.originalChars,
          optimizedChars: limited.optimizedChars,
          estimatedTokensSaved: limited.estimatedTokensSaved,
          protectedResult: limited.protectedError,
        });
      }
    }

    // 2. Duplicate result detection per session
    if (this.settings.duplicateDetectionEnabled && params.sessionKey) {
      const dup = this.duplicateDetector.checkAndRecord({
        sessionKey: params.sessionKey,
        toolName: params.toolName,
        argsFingerprint: fingerprintArgs(params.args),
        output: currentText,
        isError: params.isError,
        protectErrors: this.settings.protectRecentErrors,
      });
      if (dup.deduplicated && dup.estimatedTokensSaved > 0) {
        currentText = dup.output;
        totalSaved += dup.estimatedTokensSaved;
        optimized = true;
        this.emitEvent({
          scope,
          strategy: 'duplicate_result',
          toolName: params.toolName,
          runId: params.runId,
          conversationId: params.conversationId,
          originalChars: dup.originalChars,
          optimizedChars: dup.optimizedChars,
          estimatedTokensSaved: dup.estimatedTokensSaved,
          detail: `repeat #${dup.repeatCount}`,
        });
      }
    }

    if (!optimized) {
      return { result: params.result, estimatedTokensSaved: 0, optimized: false };
    }

    // For string payloads (e.g. scan_folder tree) or deduplicated stubs, return compact string directly.
    // For read_file / list_dir / object payloads, preserve object shape when feasible or return compact text.
    if (isString || currentText.startsWith('[Token Optimization:')) {
      return { result: currentText, estimatedTokensSaved: totalSaved, optimized: true };
    }

    // If result was an object with a `content` string (e.g. read_file / list_dir), optimize `content` in-place
    // to preserve downstream structured fields (`success`, `filePath`, `truncated`, `size`).
    if (
      params.result &&
      typeof params.result === 'object' &&
      !Array.isArray(params.result) &&
      typeof (params.result as Record<string, unknown>).content === 'string'
    ) {
      const record = params.result as Record<string, unknown>;
      const rawContent = record.content as string;
      const contentLimit = applySmartToolOutputLimit(rawContent, {
        toolName: params.toolName,
        protectErrors: this.settings.protectRecentErrors,
        isError: params.isError,
      });
      if (contentLimit.truncated) {
        return {
          result: { ...record, content: contentLimit.output, truncated: true },
          estimatedTokensSaved: Math.max(
            totalSaved,
            Math.max(0, estimateTokenCount(rawContent) - estimateTokenCount(contentLimit.output))
          ),
          optimized: true,
        };
      }
    }

    return { result: currentText, estimatedTokensSaved: totalSaved, optimized: true };
  }
}

export const mainTokenOptimizer = new MainTokenOptimizer();
