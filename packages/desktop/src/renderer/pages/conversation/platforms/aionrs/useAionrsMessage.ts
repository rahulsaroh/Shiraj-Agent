/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { isErrorTipMessage, transformMessage } from '@/common/chat/chatLib';
import type { IResponseMessage } from '@/common/adapter/ipcBridge';
import { estimateTurnTokenUsage, isContextOnlyUsage, sumTokenUsages } from '@/common/chat/tokenUsage';
import { recordTokenUsageTurn } from '@/common/costs';
import type { TChatConversation, TokenUsageBreakdown, TokenUsageData } from '@/common/config/storage';
import { uuid } from '@/common/utils';
import type { ThoughtData } from '@/renderer/components/chat/ThoughtDisplay';
import { useMergeLiveMessage } from '@/renderer/pages/conversation/Messages/hooks';
import { logStreamTerminalObserved } from '@/renderer/pages/conversation/runtime/useConversationRuntimeView';
import {
  updateStreamProcessingConversationRuntimeView,
  getConversationRuntimeViewSnapshot,
} from '@/renderer/pages/conversation/runtime/conversationRuntimeViewStore';
import { CostOwnerContext } from '@/renderer/components/costs/CostOwnerContext';
import { useContext } from 'react';
import { getConversationOrNull } from '@/renderer/pages/conversation/utils/conversationCache';
import { isConversationProcessing } from '@/renderer/pages/conversation/utils/conversationRuntime';
import { beginConversationTurn, endConversationTurn } from '@/renderer/pages/conversation/utils/conversationTurnClock';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AgentModeOption } from '@/renderer/utils/model/agentTypes';
import { processLocalCronResponse } from './localCronCommands';
import { createLogger } from '@/common/utils/logger';
const logger = createLogger('useAionrsMessage');

type TokenUsage = {
  input_tokens?: number;
  output_tokens?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cached_read_tokens?: number;
  cached_write_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  cached_tokens?: number;
  cache_tokens?: number;
  thought_tokens?: number;
  reasoning_tokens?: number;
};

const SESSION_LEDGER_TURN_ID = '__aionrs_session__';

function computeUsageDelta(current: TokenUsageData, baseline: TokenUsageData | null): TokenUsageData | null {
  if (!baseline || baseline.total_tokens <= 0) {
    return current.total_tokens > 0 ? current : null;
  }
  const curB = current.breakdown;
  const baseB = baseline.breakdown;
  if (curB) {
    const input = Math.max(0, (curB.input_tokens ?? 0) - (baseB?.input_tokens ?? 0));
    const output = Math.max(0, (curB.output_tokens ?? 0) - (baseB?.output_tokens ?? 0));
    const cacheRead = Math.max(
      0,
      (curB.cached_read_tokens ?? curB.cached_tokens ?? 0) - (baseB?.cached_read_tokens ?? baseB?.cached_tokens ?? 0)
    );
    const cacheWrite = Math.max(0, (curB.cached_write_tokens ?? 0) - (baseB?.cached_write_tokens ?? 0));
    const thought = Math.max(0, (curB.thought_tokens ?? 0) - (baseB?.thought_tokens ?? 0));
    const total = input + output + cacheRead + cacheWrite + thought;
    if (total <= 0) return null;
    const breakdown: TokenUsageBreakdown = {
      input_tokens: input,
      output_tokens: output,
      ...(cacheRead > 0 ? { cached_read_tokens: cacheRead } : {}),
      ...(cacheWrite > 0 ? { cached_write_tokens: cacheWrite } : {}),
      ...(thought > 0 ? { thought_tokens: thought } : {}),
    };
    return {
      total_tokens: total,
      ...(typeof current.context_tokens === 'number' && current.context_tokens > 0
        ? { context_tokens: current.context_tokens }
        : {}),
      breakdown,
    };
  }
  const totalDelta = Math.max(0, current.total_tokens - baseline.total_tokens);
  if (totalDelta <= 0) return null;
  return {
    total_tokens: totalDelta,
    ...(typeof current.context_tokens === 'number' && current.context_tokens > 0
      ? { context_tokens: current.context_tokens }
      : {}),
  };
}

export const useAionrsMessage = (
  conversation_id: string,
  options?: {
    onError?: (message: IResponseMessage) => void;
    onConfigChanged?: (capabilities: Record<string, unknown>) => void;
  }
) => {
  const onError = options?.onError;
  const onConfigChanged = options?.onConfigChanged;
  const onConfigChangedRef = useRef(onConfigChanged);
  const costOwner = useContext(CostOwnerContext);
  const mergeLiveMessage = useMergeLiveMessage();
  const [streamRunning, setStreamRunning] = useState(false);
  const [hasActiveTools, setHasActiveTools] = useState(false);
  const [waitingResponse, setWaitingResponse] = useState(false);
  const [hasHydratedRunningState, setHasHydratedRunningState] = useState(false);
  const [thought, setThought] = useState<ThoughtData>({
    description: '',
    subject: '',
  });
  const [tokenUsage, setTokenUsage] = useState<TokenUsageData | null>(null);
  const [turnsTokenUsage, setTurnsTokenUsage] = useState<Record<string, TokenUsageData>>({});
  const [cumulativeTokenUsage, setCumulativeTokenUsage] = useState<TokenUsageData | null>(null);
  const [resolvedModel, setResolvedModel] = useState<string | undefined>(undefined);
  const [dynamicModes, setDynamicModes] = useState<AgentModeOption[]>([]);
  // Turn start origin for the elapsed indicator; backed by the module-level
  // conversation turn clock so it survives unmount on conversation switches.
  const [turnStartedAtMs, setTurnStartedAtMs] = useState<number | null>(null);
  // Conversation whose running state has been hydrated from the backend. Guards
  // the turn-clock cleanup below: a pre-hydration `running === false` (stale
  // state from the previous conversation) must not delete the persisted origin.
  const hydratedConversationRef = useRef<string | null>(null);
  // Current active message ID to filter out events from old requests (prevents aborted request events from interfering with new ones)
  const activeMsgIdRef = useRef<string | null>(null);
  const messageBufferRef = useRef(new Map<string, string>());
  // Accumulates streamed assistant text for the active turn even when `finish` arrives with a different msg_id.
  const turnTextBufferRef = useRef<string>('');
  // Exact cumulative session usage captured at the start of the active turn (for computing per-turn deltas).
  const turnBaselineUsageRef = useRef<TokenUsageData | null>(null);
  const latestSessionUsageRef = useRef<TokenUsageData | null>(null);
  const resolvedModelRef = useRef<string | undefined>(undefined);
  const processedCronMsgIdsRef = useRef(new Set<string>());
  const lastPromptRef = useRef<string>('');

  useEffect(() => {
    if (!ipcBridge.conversation.userCreated?.on) return;
    return ipcBridge.conversation.userCreated.on((evt) => {
      if (evt?.conversation_id === conversation_id && evt?.content) {
        lastPromptRef.current = evt.content;
      }
    });
  }, [conversation_id]);

  // Use refs to avoid useEffect re-subscription when these states change
  const hasActiveToolsRef = useRef(hasActiveTools);
  const streamRunningRef = useRef(streamRunning);
  const waitingResponseRef = useRef(waitingResponse);

  // Track whether current turn has content output
  // Only reset waitingResponse when finish arrives after content (not after tool calls)
  const hasContentInTurnRef = useRef(false);

  useEffect(() => {
    onConfigChangedRef.current = onConfigChanged;
  }, [onConfigChanged]);
  useEffect(() => {
    hasActiveToolsRef.current = hasActiveTools;
  }, [hasActiveTools]);
  useEffect(() => {
    streamRunningRef.current = streamRunning;
  }, [streamRunning]);

  // Throttle thought updates to reduce render frequency
  const thoughtThrottleRef = useRef<{
    lastUpdate: number;
    pending: ThoughtData | null;
    timer: ReturnType<typeof setTimeout> | null;
  }>({ lastUpdate: 0, pending: null, timer: null });

  const throttledSetThought = useMemo(() => {
    const THROTTLE_MS = 50; // 50ms throttle interval
    return (data: ThoughtData) => {
      const now = Date.now();
      const ref = thoughtThrottleRef.current;

      if (now - ref.lastUpdate >= THROTTLE_MS) {
        ref.lastUpdate = now;
        ref.pending = null;
        if (ref.timer) {
          clearTimeout(ref.timer);
          ref.timer = null;
        }
        setThought(data);
      } else {
        ref.pending = data;
        if (!ref.timer) {
          ref.timer = setTimeout(
            () => {
              ref.lastUpdate = Date.now();
              ref.timer = null;
              if (ref.pending) {
                setThought(ref.pending);
                ref.pending = null;
              }
            },
            THROTTLE_MS - (now - ref.lastUpdate)
          );
        }
      }
    };
  }, []);

  // Cleanup throttle timer
  useEffect(() => {
    return () => {
      if (thoughtThrottleRef.current.timer) {
        clearTimeout(thoughtThrottleRef.current.timer);
      }
    };
  }, []);

  // Combined running state: waiting for response OR stream is running OR tools are active
  const running = waitingResponse || streamRunning || hasActiveTools;

  // Fetch exact provider-reported usage persisted by aionrs in state.json (works for
  // Model Provider Hub / Kilo as well as direct API keys like OmniRoute, OpenRouter, etc.).
  const syncAionrsSessionUsage = useCallback(
    async (opts?: {
      persist?: boolean;
      advanceBaseline?: boolean;
      turnId?: string;
    }): Promise<TokenUsageData | null> => {
      if (typeof window === 'undefined' || !window.electronAPI?.getAionrsSessionUsage || !conversation_id) {
        return null;
      }
      try {
        const res = await window.electronAPI.getAionrsSessionUsage(conversation_id);
        const snapshot = res?.success ? res.data : null;
        if (!snapshot?.usage || snapshot.usage.total_tokens <= 0) {
          return null;
        }
        const effectiveModel = snapshot.resolvedModel || snapshot.model;
        if (effectiveModel) {
          resolvedModelRef.current = effectiveModel;
          setResolvedModel(effectiveModel);
        }

        const sessionUsage = snapshot.usage;
        const prevSession = latestSessionUsageRef.current;
        const hasChanged =
          !prevSession ||
          prevSession.total_tokens !== sessionUsage.total_tokens ||
          prevSession.context_tokens !== sessionUsage.context_tokens ||
          prevSession.breakdown?.input_tokens !== sessionUsage.breakdown?.input_tokens ||
          prevSession.breakdown?.output_tokens !== sessionUsage.breakdown?.output_tokens ||
          prevSession.breakdown?.cached_read_tokens !== sessionUsage.breakdown?.cached_read_tokens;

        latestSessionUsageRef.current = sessionUsage;
        if (hasChanged || opts?.persist) {
          setCumulativeTokenUsage(sessionUsage);
          const liveDelta = computeUsageDelta(sessionUsage, turnBaselineUsageRef.current);
          setTokenUsage(liveDelta ?? sessionUsage);

          if (!isContextOnlyUsage(sessionUsage)) {
            void getConversationOrNull(conversation_id).then((conv) => {
              const convModel =
                effectiveModel ||
                (conv as { model?: { useModel?: string; name?: string } } | null)?.model?.useModel ||
                (conv as { model?: { name?: string } } | null)?.model?.name ||
                'default';
              recordTokenUsageTurn({
                conversationId: conversation_id,
                owner: costOwner ?? { chat_title: conv?.name, project_id: conv?.project_id },
                turnId: SESSION_LEDGER_TURN_ID,
                provider: snapshot.provider || 'aionrs',
                model: convModel,
                usage: sessionUsage,
              });
            });
          }
        }

        if (opts?.advanceBaseline) {
          const turnDelta = computeUsageDelta(sessionUsage, turnBaselineUsageRef.current) ?? sessionUsage;
          turnBaselineUsageRef.current = sessionUsage;
          if (opts.persist) {
            if (opts.turnId) {
              setTurnsTokenUsage((prev) => {
                // Drop old estimated placeholders once exact provider usage is available
                const exactPrev = Object.fromEntries(
                  Object.entries(prev).filter(([, turn]) => turn && !turn.estimated)
                );
                const updatedTurns = { ...exactPrev, [opts.turnId!]: turnDelta };
                void ipcBridge.conversation.update.invoke({
                  id: conversation_id,
                  updates: {
                    extra: {
                      last_token_usage: turnDelta,
                      turns_token_usage: updatedTurns,
                      cumulative_token_usage: sessionUsage,
                    } as TChatConversation['extra'],
                  },
                  merge_extra: true,
                });
                return updatedTurns;
              });
            } else {
              void ipcBridge.conversation.update.invoke({
                id: conversation_id,
                updates: {
                  extra: {
                    last_token_usage: turnDelta,
                    cumulative_token_usage: sessionUsage,
                  } as TChatConversation['extra'],
                },
                merge_extra: true,
              });
            }
          }
          return turnDelta;
        }

        return sessionUsage;
      } catch {
        return null;
      }
    },
    [conversation_id, costOwner]
  );

  // Poll aionrs session state.json while a turn is active so multi-step agent runs
  // show live provider-exact token count and price in the SendBox immediately.
  useEffect(() => {
    if (!running || !conversation_id) return;
    let active = true;
    const poll = () => {
      if (!active) return;
      void syncAionrsSessionUsage();
    };
    const timer = setInterval(poll, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [running, conversation_id, syncAionrsSessionUsage]);

  // Keep the persisted turn origin in sync with the running state so the
  // elapsed indicator does not restart from zero after a conversation switch.
  useEffect(() => {
    if (running) {
      // begin keeps an already-recorded origin, so re-entering a conversation
      // mid-turn restores the original start time instead of resetting it.
      setTurnStartedAtMs(beginConversationTurn(conversation_id));
      return;
    }
    // Only drop the origin once hydration confirmed the idle state belongs to
    // THIS conversation; transient falses during a switch must keep it alive.
    if (hydratedConversationRef.current === conversation_id) {
      endConversationTurn(conversation_id);
    }
    setTurnStartedAtMs(null);
  }, [running, conversation_id]);

  // Set current active message ID
  const setActiveMsgId = useCallback((msgId: string | null) => {
    activeMsgIdRef.current = msgId;
  }, []);

  const processCompletedAssistantMessage = useCallback(
    async (msgId: string) => {
      if (!msgId || processedCronMsgIdsRef.current.has(msgId)) {
        return;
      }

      const rawContent = messageBufferRef.current.get(msgId) ?? '';
      if (!rawContent.trim()) {
        return;
      }

      processedCronMsgIdsRef.current.add(msgId);

      try {
        const result = await processLocalCronResponse(conversation_id, rawContent);
        if (result.displayContent !== undefined && result.displayContent !== rawContent) {
          mergeLiveMessage({
            id: uuid(),
            msg_id: msgId,
            type: 'text',
            position: 'left',
            conversation_id,
            created_at: Date.now(),
            content: {
              content: result.displayContent,
              replace: true,
            },
          });
        }

        for (const response of result.systemResponses) {
          mergeLiveMessage(
            {
              id: uuid(),
              msg_id: `cron-local-${uuid()}`,
              type: 'tips',
              position: 'center',
              conversation_id,
              created_at: Date.now(),
              content: {
                content: response,
                type: response.startsWith('❌') ? 'error' : 'success',
              },
            },
            true
          );
        }
      } catch {
        processedCronMsgIdsRef.current.delete(msgId);
      }
    },
    [mergeLiveMessage, conversation_id]
  );

  useEffect(() => {
    return ipcBridge.conversation.responseStream.on((message) => {
      if (conversation_id !== message.conversation_id) {
        return;
      }
      logger.info(
        '[DEBUG aionrs event]',
        message.type,
        'msg_id:',
        message.msg_id,
        'data:',
        JSON.stringify(message.data)
      );

      if (isErrorTipMessage(message)) {
        setStreamRunning(false);
        streamRunningRef.current = false;
        setWaitingResponse(false);
        waitingResponseRef.current = false;
        setHasActiveTools(false);
        hasActiveToolsRef.current = false;
        setThought({ subject: '', description: '' });
        hasContentInTurnRef.current = false;
        const transformedMessage = transformMessage(message);
        if (transformedMessage) {
          mergeLiveMessage(transformedMessage);
        }
        return;
      }

      // Filter out events not belonging to current active request (prevents aborted events from interfering)
      // Note: only filter out thought and start messages, other messages must be rendered
      if (activeMsgIdRef.current && message.msg_id && message.msg_id !== activeMsgIdRef.current) {
        if (message.type === 'thought') {
          return;
        }
      }

      if ((message.type === 'content' || message.type === 'text') && message.msg_id) {
        const payload = message.data;
        const chunk =
          typeof payload === 'string'
            ? payload
            : typeof payload === 'object' &&
                payload !== null &&
                'content' in payload &&
                typeof (payload as { content?: unknown }).content === 'string'
              ? ((payload as { content: string }).content ?? '')
              : '';

        if (chunk) {
          const previous = messageBufferRef.current.get(message.msg_id) ?? '';
          messageBufferRef.current.set(message.msg_id, previous + chunk);
          turnTextBufferRef.current += chunk;
        }
      }

      switch (message.type) {
        case 'thought':
          // Auto-recover streamRunning if thought arrives after finish
          if (!streamRunningRef.current) {
            setStreamRunning(true);
            streamRunningRef.current = true;
          }
          throttledSetThought(message.data as ThoughtData);
          break;
        case 'start':
          turnTextBufferRef.current = '';
          if (latestSessionUsageRef.current) {
            turnBaselineUsageRef.current = latestSessionUsageRef.current;
          }
          setStreamRunning(true);
          streamRunningRef.current = true;
          // Don't reset waitingResponse here - let tool completion flow handle it
          break;
        case 'finish':
          {
            logStreamTerminalObserved(conversation_id, message.turn_id, 'aionrs', message.type);
            // aionrs stream_end carries usage in data field when reported by provider
            const rawData = message.data as ({ usage?: TokenUsage } & TokenUsage) | undefined;
            const usageData: TokenUsage | undefined =
              rawData?.usage && typeof rawData.usage === 'object' ? rawData.usage : rawData;
            const completedText =
              (message.msg_id ? messageBufferRef.current.get(message.msg_id) : undefined) ||
              turnTextBufferRef.current ||
              '';
            const rawInputTokens =
              typeof usageData?.input_tokens === 'number'
                ? usageData.input_tokens
                : typeof usageData?.prompt_tokens === 'number'
                  ? usageData.prompt_tokens
                  : undefined;
            const rawOutputTokens =
              typeof usageData?.output_tokens === 'number'
                ? usageData.output_tokens
                : typeof usageData?.completion_tokens === 'number'
                  ? usageData.completion_tokens
                  : undefined;
            const rawTotalTokens =
              typeof usageData?.total_tokens === 'number' && usageData.total_tokens > 0
                ? usageData.total_tokens
                : (rawInputTokens ?? 0) + (rawOutputTokens ?? 0);

            const applyFinishTokenUsage = (newTokenUsage: TokenUsageData, exactSessionCumulative?: TokenUsageData) => {
              setTokenUsage(newTokenUsage);
              if (exactSessionCumulative) {
                setCumulativeTokenUsage(exactSessionCumulative);
              }
              if (message.msg_id) {
                setTurnsTokenUsage((prev) => {
                  const baseTurns = exactSessionCumulative
                    ? Object.fromEntries(Object.entries(prev).filter(([, turn]) => turn && !turn.estimated))
                    : prev;
                  const updatedTurns = { ...baseTurns, [message.msg_id]: newTokenUsage };
                  const nextCumulative = exactSessionCumulative ?? sumTokenUsages(updatedTurns);
                  setCumulativeTokenUsage(nextCumulative);
                  void ipcBridge.conversation.update.invoke({
                    id: conversation_id,
                    updates: {
                      extra: {
                        last_token_usage: newTokenUsage,
                        turns_token_usage: updatedTurns,
                        cumulative_token_usage: nextCumulative,
                      } as TChatConversation['extra'],
                    },
                    merge_extra: true,
                  });
                  if (!exactSessionCumulative) {
                    void getConversationOrNull(conversation_id).then((conv) => {
                      const aionrsModel =
                        resolvedModelRef.current ||
                        (conv as { model?: { useModel?: string; name?: string } } | null)?.model?.useModel ||
                        (conv as { model?: { name?: string } } | null)?.model?.name ||
                        'default';
                      recordTokenUsageTurn({
                        conversationId: conversation_id,
                        owner: costOwner ?? { chat_title: conv?.name, project_id: conv?.project_id },
                        turnId: message.msg_id,
                        provider: 'aionrs',
                        model: aionrsModel,
                        usage: newTokenUsage,
                      });
                    });
                  }
                  return updatedTurns;
                });
                mergeLiveMessage({
                  id: message.msg_id,
                  msg_id: message.msg_id,
                  type: 'text',
                  position: 'left',
                  conversation_id,
                  content: {
                    content: '',
                    token_usage: newTokenUsage,
                  },
                });
              } else {
                void ipcBridge.conversation.update.invoke({
                  id: conversation_id,
                  updates: {
                    extra: {
                      last_token_usage: newTokenUsage,
                      ...(exactSessionCumulative ? { cumulative_token_usage: exactSessionCumulative } : {}),
                    } as TChatConversation['extra'],
                  },
                  merge_extra: true,
                });
              }
            };

            if (rawTotalTokens > 0) {
              const breakdown: TokenUsageBreakdown = {};
              if (typeof rawInputTokens === 'number') breakdown.input_tokens = rawInputTokens;
              if (typeof rawOutputTokens === 'number') breakdown.output_tokens = rawOutputTokens;
              const cachedRead =
                typeof usageData?.cached_read_tokens === 'number'
                  ? usageData.cached_read_tokens
                  : typeof usageData?.cache_read_input_tokens === 'number'
                    ? usageData.cache_read_input_tokens
                    : undefined;
              if (typeof cachedRead === 'number') breakdown.cached_read_tokens = cachedRead;
              const cachedWrite =
                typeof usageData?.cached_write_tokens === 'number'
                  ? usageData.cached_write_tokens
                  : typeof usageData?.cache_creation_input_tokens === 'number'
                    ? usageData.cache_creation_input_tokens
                    : undefined;
              if (typeof cachedWrite === 'number') breakdown.cached_write_tokens = cachedWrite;
              const cachedTokens =
                typeof usageData?.cached_tokens === 'number'
                  ? usageData.cached_tokens
                  : typeof usageData?.cache_tokens === 'number'
                    ? usageData.cache_tokens
                    : undefined;
              if (typeof cachedTokens === 'number') breakdown.cached_tokens = cachedTokens;
              const thoughtTokens =
                typeof usageData?.thought_tokens === 'number'
                  ? usageData.thought_tokens
                  : typeof usageData?.reasoning_tokens === 'number'
                    ? usageData.reasoning_tokens
                    : undefined;
              if (typeof thoughtTokens === 'number') breakdown.thought_tokens = thoughtTokens;

              applyFinishTokenUsage({
                total_tokens: rawTotalTokens,
                ...(Object.keys(breakdown).length > 0 ? { breakdown } : {}),
              });
            } else {
              // aioncore often sends finish without usage counters; read exact provider usage
              // from aionrs's session state.json before falling back to text estimation.
              const finishMsgId = message.msg_id;
              const fallbackPrompt = lastPromptRef.current;
              void syncAionrsSessionUsage({
                persist: true,
                advanceBaseline: true,
                turnId: finishMsgId || undefined,
              }).then((exactTurnDelta) => {
                if (exactTurnDelta && exactTurnDelta.total_tokens > 0) {
                  if (finishMsgId) {
                    mergeLiveMessage({
                      id: finishMsgId,
                      msg_id: finishMsgId,
                      type: 'text',
                      position: 'left',
                      conversation_id,
                      content: {
                        content: '',
                        token_usage: exactTurnDelta,
                      },
                    });
                  }
                  return;
                }
                applyFinishTokenUsage(estimateTurnTokenUsage(completedText, fallbackPrompt));
              });
            }

            turnTextBufferRef.current = '';
            setStreamRunning(false);
            setWaitingResponse(false);
            setThought({ subject: '', description: '' });
            if (message.msg_id) {
              void processCompletedAssistantMessage(message.msg_id);
            }
          }
          break;
        case 'tool_group':
          {
            // Mark that current turn has content output
            hasContentInTurnRef.current = true;

            // Auto-recover streamRunning if tool_group arrives after finish
            if (!streamRunningRef.current) {
              setStreamRunning(true);
              streamRunningRef.current = true;
            }

            // Check if any tools are executing or awaiting confirmation
            const tools = message.data as Array<{ status: string; name?: string }>;
            const activeStatuses = new Set(['Executing', 'Confirming', 'Pending']);
            const hasActive = tools.some((tool) => activeStatuses.has(tool.status));
            const wasActive = hasActiveToolsRef.current;

            setHasActiveTools(hasActive);
            hasActiveToolsRef.current = hasActive; // Sync update ref immediately

            // When tools transition from active to inactive, set waitingResponse=true
            // because backend needs to continue sending requests to model
            if (wasActive && !hasActive && tools.length > 0) {
              setWaitingResponse(true);
              waitingResponseRef.current = true;
            }

            // If tools are awaiting confirmation, update thought hint
            const confirmingTool = tools.find((tool) => tool.status === 'Confirming');
            if (confirmingTool) {
              setThought({
                subject: 'Awaiting Confirmation',
                description: confirmingTool.name || 'Tool execution',
              });
            } else if (hasActive) {
              const executingTool = tools.find((tool) => tool.status === 'Executing');
              if (executingTool) {
                setThought({
                  subject: 'Executing',
                  description: executingTool.name || 'Tool',
                });
              }
            } else if (!streamRunningRef.current) {
              // All tools completed and stream stopped, clear thought
              setThought({ subject: '', description: '' });
            }

            // Continue passing message to message list update
            mergeLiveMessage(transformMessage(message));
          }
          break;
        case 'permission':
        case 'acp_permission':
          if (!streamRunningRef.current) {
            setStreamRunning(true);
            streamRunningRef.current = true;
          }
          // Backend aionrs emits wire type 'acp_permission' but the payload is
          // Confirmation-shaped (legacy), which matches MessagePermission, not
          // MessageAcpPermission. Re-tag so transformMessage routes it correctly.
          mergeLiveMessage(transformMessage({ ...message, type: 'permission' }));
          break;
        case 'config_changed': {
          const modes = (message.data as { modes?: string[] })?.modes;
          if (modes && modes.length > 0) {
            setDynamicModes(
              modes.map((value) => ({
                value,
                label: value
                  .split('_')
                  .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
                  .join(' '),
              }))
            );
          }
          onConfigChangedRef.current?.(message.data as Record<string, unknown>);
          break;
        }
        default: {
          if (message.type === 'error') {
            logStreamTerminalObserved(conversation_id, message.turn_id, 'aionrs', message.type);
            setStreamRunning(false);
            streamRunningRef.current = false;
            setWaitingResponse(false);
            waitingResponseRef.current = false;
            setThought({ subject: '', description: '' });
            onError?.(message as IResponseMessage);
          } else {
            // Mark that current turn has content output (exclude error type)
            hasContentInTurnRef.current = true;
            // Reset waitingResponse when actual content arrives
            if (message.type === 'content') {
              setWaitingResponse(false);
              waitingResponseRef.current = false;
            }
            // Auto-recover streamRunning if content arrives after finish
            if (!streamRunningRef.current) {
              setStreamRunning(true);
              streamRunningRef.current = true;
            }
          }
          // Backend handles persistence, Frontend only updates UI
          mergeLiveMessage(transformMessage(message));
          break;
        }
      }
    });
    // Note: hasActiveTools and streamRunning are accessed via refs to avoid re-subscription
  }, [conversation_id, costOwner, mergeLiveMessage, onError, processCompletedAssistantMessage, syncAionrsSessionUsage]);

  useEffect(() => {
    let cancelled = false;

    setThought({ subject: '', description: '' });
    setTokenUsage(null);
    setTurnsTokenUsage({});
    setCumulativeTokenUsage(null);
    setResolvedModel(undefined);
    resolvedModelRef.current = undefined;
    turnTextBufferRef.current = '';
    turnBaselineUsageRef.current = null;
    latestSessionUsageRef.current = null;
    hasContentInTurnRef.current = false;
    setHasHydratedRunningState(false);

    // Check actual conversation status from backend before resetting all running states
    // to avoid flicker when switching to a running conversation
    void getConversationOrNull(conversation_id).then(async (res) => {
      if (cancelled) {
        return;
      }

      if (!res) {
        hydratedConversationRef.current = conversation_id;
        endConversationTurn(conversation_id);
        setStreamRunning(false);
        streamRunningRef.current = false;
        setHasActiveTools(false);
        hasActiveToolsRef.current = false;
        setWaitingResponse(false);
        waitingResponseRef.current = false;
        setHasHydratedRunningState(true);
        return;
      }
      const snapshot = getConversationRuntimeViewSnapshot(conversation_id);
      const isStoreRunning = snapshot?.isProcessing === true;
      const isRunning = isConversationProcessing(res) || isStoreRunning;
      hydratedConversationRef.current = conversation_id;
      if (!isRunning) {
        // Turn ended while this conversation was in the background — drop the
        // stale origin so the next turn starts from its own send time. (The
        // sync effect above cannot cover this: running may already be false,
        // so it never re-runs after hydration.)
        endConversationTurn(conversation_id);
      }
      setStreamRunning(isRunning);
      streamRunningRef.current = isRunning;
      // Reset tool states - they will be restored by incoming messages if still active
      setHasActiveTools(false);
      hasActiveToolsRef.current = false;
      setWaitingResponse(isRunning);
      waitingResponseRef.current = isRunning;

      // Hydrate exact provider-reported usage from aionrs session state.json first
      const exactSessionUsage = await syncAionrsSessionUsage({ advanceBaseline: !isRunning });
      if (cancelled) return;

      // Load persisted token usage stats (used for per-turn history or when state.json is unavailable)
      if (res.type === 'aionrs' && res.extra) {
        const { last_token_usage, turns_token_usage, cumulative_token_usage } = res.extra;
        if (turns_token_usage && Object.keys(turns_token_usage).length > 0) {
          const filteredTurns = exactSessionUsage
            ? Object.fromEntries(Object.entries(turns_token_usage).filter(([, turn]) => turn && !turn.estimated))
            : turns_token_usage;
          if (Object.keys(filteredTurns).length > 0) {
            setTurnsTokenUsage(filteredTurns);
          }
        }
        if (!exactSessionUsage) {
          if (last_token_usage && last_token_usage.total_tokens > 0) {
            setTokenUsage(last_token_usage);
          }
          if (cumulative_token_usage) {
            setCumulativeTokenUsage(cumulative_token_usage);
          } else if (turns_token_usage && Object.keys(turns_token_usage).length > 0) {
            setCumulativeTokenUsage(sumTokenUsages(turns_token_usage));
          } else if (last_token_usage && last_token_usage.total_tokens > 0) {
            setCumulativeTokenUsage(last_token_usage);
          }

          // Hydrate cost ledger from persisted turn/session usage
          const aionrsModel =
            resolvedModelRef.current ||
            (res as { model?: { useModel?: string; name?: string } }).model?.useModel ||
            (res as { model?: { name?: string } }).model?.name ||
            'default';
          if (turns_token_usage && Object.keys(turns_token_usage).length > 0) {
            for (const [turnId, turnUsage] of Object.entries(turns_token_usage)) {
              if (turnUsage && turnUsage.total_tokens > 0) {
                recordTokenUsageTurn({
                  conversationId: conversation_id,
                  owner: costOwner ?? { chat_title: res?.name, project_id: res?.project_id },
                  hydrated: true,
                  turnId,
                  provider: 'aionrs',
                  model: aionrsModel,
                  usage: turnUsage,
                });
              }
            }
          } else if (cumulative_token_usage || (last_token_usage && last_token_usage.total_tokens > 0)) {
            const fallbackUsage = cumulative_token_usage ?? last_token_usage;
            if (fallbackUsage && fallbackUsage.total_tokens > 0) {
              recordTokenUsageTurn({
                conversationId: conversation_id,
                owner: costOwner ?? { chat_title: res?.name, project_id: res?.project_id },
                hydrated: true,
                turnId: '__hydrated__',
                provider: 'aionrs',
                model: aionrsModel,
                usage: fallbackUsage,
              });
            }
          } else {
            // If no token usage was recorded yet, estimate from existing assistant messages
            void ipcBridge.database.getConversationMessages
              .invoke({ conversation_id, limit: 100 })
              .then(
                (page: {
                  items?: Array<{ position?: string; type?: string; content?: unknown; msg_id?: string; id?: string }>;
                }) => {
                  if (cancelled || !page?.items || page.items.length === 0) return;
                  const estimatedTurns: Record<string, TokenUsageData> = {};
                  for (const item of page.items) {
                    if (item.position === 'left' && item.type === 'text') {
                      const content =
                        typeof item.content === 'object' && item.content !== null
                          ? (item.content as { content?: string; token_usage?: TokenUsageData }).content
                          : String(item.content || '');
                      const existingUsage =
                        typeof item.content === 'object' && item.content !== null
                          ? (item.content as { token_usage?: TokenUsageData }).token_usage
                          : undefined;
                      const id = item.msg_id || item.id;
                      if (id) {
                        if (existingUsage && existingUsage.total_tokens > 0) {
                          estimatedTurns[id] = existingUsage;
                        } else if (content && typeof content === 'string' && content.trim()) {
                          estimatedTurns[id] = estimateTurnTokenUsage(content);
                        }
                      }
                    }
                  }
                  if (Object.keys(estimatedTurns).length > 0) {
                    setTurnsTokenUsage(estimatedTurns);
                    const nextCumulative = sumTokenUsages(estimatedTurns);
                    setCumulativeTokenUsage(nextCumulative);
                    void ipcBridge.conversation.update.invoke({
                      id: conversation_id,
                      updates: {
                        extra: {
                          turns_token_usage: estimatedTurns,
                          cumulative_token_usage: nextCumulative,
                        } as TChatConversation['extra'],
                      },
                      merge_extra: true,
                    });
                  }
                }
              )
              .catch(() => {});
          }
        }
      }
      setHasHydratedRunningState(true);
    });

    return () => {
      cancelled = true;
    };
  }, [conversation_id, syncAionrsSessionUsage]);

  const resetState = useCallback(() => {
    setWaitingResponse(false);
    waitingResponseRef.current = false;
    setStreamRunning(false);
    streamRunningRef.current = false;
    setHasActiveTools(false);
    hasActiveToolsRef.current = false;
    setThought({ subject: '', description: '' });
    hasContentInTurnRef.current = false;
    // Clear active message ID to prevent filtering events from new messages after stop
    activeMsgIdRef.current = null;
  }, []);

  return {
    thought,
    setThought,
    running,
    hasHydratedRunningState,
    turnStartedAtMs,
    tokenUsage,
    turnsTokenUsage,
    cumulativeTokenUsage,
    resolvedModel,
    dynamicModes,
    setActiveMsgId,
    setWaitingResponse,
    resetState,
  };
};

export type UseAionrsMessageReturn = ReturnType<typeof useAionrsMessage>;
