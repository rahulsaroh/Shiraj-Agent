/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef } from 'react';
import { Message } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { SlashCommandItem } from '@/common/chat/slash/types';
import type { TokenUsageData } from '@/common/config/storage';
import {
  evaluateAutoCompaction,
  recordOptimizationEvent,
  setTokenOptimizationSettings,
  useTokenOptimization,
  type OptimizationScope,
} from '@/common/costs/optimization';

export const FALLBACK_COMPACT_PROMPT =
  'Summarize our conversation so far concisely (key decisions, files touched, current state, and next steps) so we can continue cleanly with compact context.';

type UseAutoCompactionOptions = {
  scope: OptimizationScope;
  conversationId?: string;
  tokenUsage: TokenUsageData | null | undefined;
  contextLimit: number;
  turnCount: number;
  isBusy: boolean;
  slashCommands?: SlashCommandItem[];
  onTriggerCompact: (prompt: string, isNative: boolean) => Promise<unknown> | void;
};

/**
 * Watches live context window occupancy and triggers native CLI `/compact`
 * (or structured summary fallback) when occupancy crosses the configured
 * threshold after a turn finishes, respecting cooldowns and prompt-cache risk.
 */
export function useAutoCompaction({
  scope,
  conversationId,
  tokenUsage,
  contextLimit,
  turnCount,
  isBusy,
  slashCommands,
  onTriggerCompact,
}: UseAutoCompactionOptions): {
  hasNativeCompact: boolean;
  buildCompactPrompt: () => { prompt: string; isNative: boolean };
} {
  const { t } = useTranslation();
  const { settings } = useTokenOptimization();
  const lastCompactByConvRef = useRef<Map<string, { turnCount: number; timestamp: number }>>(new Map());
  const inFlightRef = useRef(false);
  const triggerRef = useRef(onTriggerCompact);
  triggerRef.current = onTriggerCompact;

  const hasNativeCompact = Boolean(slashCommands?.some((cmd) => cmd.name.toLowerCase() === 'compact'));

  const buildCompactPrompt = () => ({
    prompt: hasNativeCompact ? '/compact' : FALLBACK_COMPACT_PROMPT,
    isNative: hasNativeCompact,
  });

  useEffect(() => {
    if (!conversationId || inFlightRef.current) return;

    const prior = lastCompactByConvRef.current.get(conversationId);
    const decision = evaluateAutoCompaction({
      settings,
      tokenUsage,
      contextLimit,
      isBusy,
      hasNativeCompact,
      turnCount,
      lastAutoCompactedAtTurn: prior?.turnCount,
      lastAutoCompactedAtMs: prior?.timestamp,
    });

    if (!decision.shouldCompact) return;

    inFlightRef.current = true;
    const now = Date.now();
    lastCompactByConvRef.current.set(conversationId, { turnCount, timestamp: now });

    const isNative = decision.reason === 'trigger_native';
    const prompt = isNative ? '/compact' : FALLBACK_COMPACT_PROMPT;

    recordOptimizationEvent({
      scope,
      strategy: 'auto_compact',
      conversationId,
      originalChars: tokenUsage?.context_tokens ?? 0,
      optimizedChars: 0,
      // Do not fabricate token savings for compaction: real post-compaction input/cached
      // tokens are measured directly in the Usage & Costs ledger on subsequent turns.
      estimatedTokensSaved: 0,
      detail: `${decision.usagePercent.toFixed(1)}% context (${isNative ? 'native /compact' : 'summary fallback'})`,
    });

    if (settings.showNotifications) {
      Message.info(
        t('costs.optimization.autoCompactTriggered', {
          percent: Math.round(decision.usagePercent),
          mode: isNative
            ? t('costs.optimization.modeNative', { defaultValue: 'native /compact' })
            : t('costs.optimization.modeSummary', { defaultValue: 'summary compaction' }),
          defaultValue: 'Context reached {{percent}}% — triggered {{mode}} to optimize token usage.',
        })
      );
    }

    void Promise.resolve(triggerRef.current(prompt, isNative))
      .catch((err) => {
        console.warn('[useAutoCompaction] Automatic compaction failed:', err);
      })
      .finally(() => {
        inFlightRef.current = false;
      });
  }, [conversationId, contextLimit, hasNativeCompact, isBusy, scope, settings, t, tokenUsage, turnCount]);

  return { hasNativeCompact, buildCompactPrompt };
}

/**
 * Syncs centralized Token Optimization settings and main-process optimization events
 * (RTK filtering, smart tool limits, duplicate detection, context deduplication)
 * into the renderer store so the dashboard and badges stay live across scopes.
 */
export function useTokenOptimizationSync(): void {
  useEffect(() => {
    let active = true;

    const hydrate = async () => {
      try {
        if (ipcBridge.tokenOptimization?.getSettings?.invoke) {
          const mainSettings = await ipcBridge.tokenOptimization.getSettings.invoke();
          if (active && mainSettings) {
            setTokenOptimizationSettings(mainSettings);
          }
        }
      } catch {
        // Non-desktop or offline fallback uses localStorage settings
      }

      try {
        if (ipcBridge.tokenOptimization?.getRecentEvents?.invoke) {
          const events = await ipcBridge.tokenOptimization.getRecentEvents.invoke();
          if (active && Array.isArray(events)) {
            for (const evt of events) {
              recordOptimizationEvent(evt);
            }
          }
        }
      } catch {
        // Ignore when main bridge is unavailable
      }
    };

    void hydrate();

    const unsubscribe = ipcBridge.tokenOptimization?.eventRecorded?.on
      ? ipcBridge.tokenOptimization.eventRecorded.on((event) => {
          if (event) recordOptimizationEvent(event);
        })
      : undefined;

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);
}
