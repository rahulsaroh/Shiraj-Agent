/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { OrgDelegationEngine } from './orgDelegationEngine';
import { ipcBridge } from '@/common';
import { normalizeToolMessages, type ToolMessage } from '@/common/chat/normalizeToolCall';
import { createAsyncEventQueue } from '@/common/utils';
import type {
  OrgHierarchy,
  OrgProject,
  OrgDepartmentNode,
  OrgTeamNode,
  OrgAgentMember,
  OrgCreatedEntityRef,
  OrgNodeStatus,
  OrgConversation,
  OrgConversationMessage,
} from '@/types/organization';

export type CeoEventType =
  | 'text-delta'
  | 'step'
  | 'tool-activity'
  | 'created-entities'
  | 'approval-request'
  | 'error'
  | 'done';

export interface CeoEvent {
  type: CeoEventType;
  data: {
    text?: string;
    step?: {
      fromName: string;
      toName: string;
      message: string;
    };
    toolMessages?: ToolMessage[];
    durationMs?: number;
    createdEntities?: {
      departments?: OrgDepartmentNode[];
      teams?: Array<{ departmentId: string; team: OrgTeamNode }>;
      projects?: OrgProject[];
      members?: Array<{ teamId: string; member: OrgAgentMember }>;
    };
    error?: string;
    finalSynthesis?: string;
    involvedDepartmentIds?: string[];
    involvedTeamIds?: string[];
    backendConversationId?: string;
  };
}

export interface RunCeoTurnOptions {
  files?: import('@/common/types/chatFile').ChatFileRef[];
  hierarchy: OrgHierarchy;
  projects: OrgProject[];
  userPrompt: string;
  rawUserText?: string;
  targetDeptId?: string;
  targetTeamId?: string;
  targetProjectId?: string;
  fallbackPath?: string;
  useRealExecution?: boolean;
  onNodeStatusUpdate?: (nodeId: string, status: string) => void;
  signal?: AbortSignal;
  conversationId?: string;
  conversation?: OrgConversation | null;
}

const RESUME_RETRY_PATTERN =
  /^\s*(?:retry|try\s+again|resume(?:\s+(?:the\s+)?(?:task|prompt|work))?|continue(?:\s+(?:the\s+)?(?:task|prompt|work))?|go\s+on|proceed)\s*[.!]?\s*$/i;

/** Returns true when the user typed a short retry/resume/continue command instead of repeating the task. */
export function isResumeOrRetryPrompt(text: string): boolean {
  return RESUME_RETRY_PATTERN.test(text);
}

/** Finds the most recent user message containing an actual task/prompt (excluding short retry/resume commands). */
export function findLastSubstantiveUserMessage(messages: OrgConversationMessage[]): OrgConversationMessage | undefined {
  return [...messages]
    .toReversed()
    .find((m) => m.role === 'user' && (m.files?.length || m.content?.trim()) && !isResumeOrRetryPrompt(m.content));
}

/** Returns true when a conversation message represents a halted, errored, or empty-reply turn. */
export function isInterruptedErrorMessage(msg: OrgConversationMessage, haltedPrefix = 'Halted:'): boolean {
  if (!msg.content) return false;
  if (msg.role === 'system') {
    return /^halted:/i.test(msg.content) || msg.content.startsWith(haltedPrefix);
  }
  if (msg.role === 'assistant') {
    return (
      /\[Error:\s*Agent\s+"[^"]+"\s+failed to respond/i.test(msg.content) ||
      /^\s*\[Error:\s*Agent\s+/i.test(msg.content) ||
      msg.content.includes('The agent finished without producing a reply')
    );
  }
  return false;
}

/**
 * Reconstructs the interrupted task context when resuming or retrying a failed/halted turn,
 * so the model remembers the original request, any partial progress, and the error that occurred.
 */
export function buildResumePromptWithContext(
  userText: string,
  messages: OrgConversationMessage[],
  rawUserText?: string
): string {
  const effectiveCommand = (rawUserText ?? userText).trim();
  const originalRequest = findLastSubstantiveUserMessage(messages);
  if (!originalRequest) return userText;

  const originalIdx = messages.lastIndexOf(originalRequest);
  const trailingMsgs = originalIdx >= 0 ? messages.slice(originalIdx + 1) : [];

  const progressLines = trailingMsgs
    .filter(
      (m) =>
        !isInterruptedErrorMessage(m) &&
        ((m.role === 'assistant' && Boolean(m.content?.trim())) || (m.role === 'system' && Boolean(m.content?.trim())))
    )
    .map((m) => `${m.sender || m.role}: ${m.content.slice(0, 1200)}`)
    .slice(-4);

  const usedToolNames = Array.from(
    new Set(
      normalizeToolMessages(trailingMsgs.flatMap((m) => m.toolMessages ?? []))
        .map((t) => t.name)
        .filter((name): name is string => Boolean(name))
    )
  );
  if (usedToolNames.length > 0) {
    progressLines.push(`Tools already invoked before interruption: ${usedToolNames.join(', ')}`);
  }

  const lastErrorMsg = [...trailingMsgs].toReversed().find((m) => isInterruptedErrorMessage(m));

  const resumeBlockParts = [
    '[Resume Interrupted Task]',
    `Original user task:\n${originalRequest.content}`,
    ...(progressLines.length > 0 ? [`Progress before interruption:\n${progressLines.join('\n\n')}`] : []),
    ...(lastErrorMsg ? [`Previous attempt failed with:\n${lastErrorMsg.content}`] : []),
    `User instruction: ${effectiveCommand || 'Resume and complete the task.'}`,
    'Please resume and complete the original task from where it stopped without losing context.',
  ];
  const resumeBlock = resumeBlockParts.join('\n\n');

  if (rawUserText && userText.endsWith(rawUserText)) {
    const prefix = userText.slice(0, userText.length - rawUserText.length);
    return `${prefix}${resumeBlock}`;
  }
  return resumeBlock;
}

export interface RunCeoTurnResult {
  events: AsyncIterable<CeoEvent>;
  cancel: () => Promise<void>;
}

/**
 * Single execution interface for Root CEO turns (Requirement 7):
 * runCeoTurn(threadId, userText, options): { events: AsyncIterable<CeoEvent>, cancel: () => Promise<void> }
 */
export function runCeoTurn(_threadId: string, userText: string, options: RunCeoTurnOptions): RunCeoTurnResult {
  const {
    hierarchy,
    projects,
    targetDeptId,
    targetTeamId,
    targetProjectId,
    fallbackPath,
    useRealExecution = true,
    onNodeStatusUpdate,
    signal,
  } = options;

  // Track active conversation IDs and turn IDs for cancellation
  const activeConversations = new Map<string, string>(); // conversationId -> turnId
  const queue = createAsyncEventQueue<CeoEvent>();
  const startedAt = Date.now();
  let latestToolMessages: ToolMessage[] = [];
  let hasReplyText = false;

  const cancelTurn = async () => {
    for (const [conversationId, turnId] of activeConversations) {
      try {
        await ipcBridge.conversation.stop.invoke({ conversation_id: conversationId, turn_id: turnId });
      } catch (err) {
        console.warn('[runCeoTurn] Failed to cancel conversation:', conversationId, err);
      }
    }
    activeConversations.clear();
    queue.close();
  };
  let cancellation: Promise<void> | undefined;
  const cancel = () => (cancellation ??= cancelTurn());

  // Listen for abort signal
  if (signal) {
    signal.addEventListener(
      'abort',
      () => {
        cancel();
      },
      { once: true }
    );
  }

  void (async () => {
    const engine = new OrgDelegationEngine(
      hierarchy,
      (log) => {
        queue.push({
          type: 'step',
          data: { step: { fromName: log.fromName, toName: log.toName, message: log.message } },
        });
      },
      (text, kind, agentId) => {
        if (agentId !== hierarchy.rootCeo.ceoAgent.id) return;
        if (kind === 'notice') {
          queue.push({ type: 'step', data: { text: text.trim() } });
        } else {
          hasReplyText = true;
          queue.push({ type: 'text-delta', data: { text } });
        }
      },
      onNodeStatusUpdate,
      {
        simulationMode: !useRealExecution,
        projects,
        onToolActivity: (toolMessages) => {
          latestToolMessages = toolMessages;
          queue.push({ type: 'tool-activity', data: { toolMessages } });
        },
      }
    );

    let finalResult: Awaited<ReturnType<typeof engine.executeDirective>> | null = null;

    try {
      onNodeStatusUpdate?.('root-ceo', 'working');

      let effectiveUserText = userText;
      if (options.conversation?.messages) {
        const msgs = options.conversation.messages;
        const commandText = options.rawUserText ?? userText;
        if (isResumeOrRetryPrompt(commandText)) {
          effectiveUserText = buildResumePromptWithContext(userText, msgs, options.rawUserText);
        }
        const lastAssistantIdx = msgs.findLastIndex((m: OrgConversationMessage) => m.role === 'assistant');
        const recentSystemMsgs = msgs
          .slice(lastAssistantIdx >= 0 ? lastAssistantIdx + 1 : 0)
          .filter(
            (m: OrgConversationMessage) =>
              m.role === 'system' && m.content && !/halted:/i.test(m.content) && !effectiveUserText.includes(m.content)
          );
        if (recentSystemMsgs.length > 0) {
          const prefix = recentSystemMsgs.map((m: OrgConversationMessage) => m.content).join('\n\n');
          effectiveUserText = `${prefix}\n\n${effectiveUserText}`;
        }
      }

      // Start the directive execution
      finalResult = await engine.executeDirective(
        effectiveUserText,
        targetDeptId,
        targetTeamId,
        targetProjectId,
        useRealExecution,
        fallbackPath,
        options.conversationId,
        options.files
      );

      // Push created entities if any
      if (
        finalResult.createdDepartments?.length ||
        finalResult.createdTeams?.length ||
        finalResult.createdProjects?.length ||
        finalResult.createdMembers?.length
      ) {
        queue.push({
          type: 'created-entities',
          data: {
            createdEntities: {
              departments: finalResult.createdDepartments,
              teams: finalResult.createdTeams,
              projects: finalResult.createdProjects,
              members: finalResult.createdMembers,
            },
          },
        });
      }

      if (!hasReplyText && finalResult.finalSynthesis) {
        queue.push({
          type: 'text-delta',
          data: { text: finalResult.finalSynthesis },
        });
      }

      const finalTools = finalResult.toolMessages?.length ? finalResult.toolMessages : latestToolMessages;
      queue.push({
        type: 'done',
        data: {
          finalSynthesis: finalResult.finalSynthesis,
          involvedDepartmentIds: finalResult.involvedDepartmentIds,
          involvedTeamIds: finalResult.involvedTeamIds,
          backendConversationId: finalResult.backendConversationId || engine.lastBackendConversationId,
          toolMessages: finalTools.length > 0 ? finalTools : undefined,
          durationMs: Date.now() - startedAt,
        },
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      queue.push({
        type: 'error',
        data: {
          error: errorMessage,
          backendConversationId: engine.lastBackendConversationId,
        },
      });
    } finally {
      onNodeStatusUpdate?.('root-ceo', 'recently_finished');
      queue.close();
    }
  })();

  return { events: queue.iterate(), cancel };
}

export function useCeoExecution() {
  const runTurn = async function* (options: RunCeoTurnOptions): AsyncIterable<CeoEvent> {
    const { events } = runCeoTurn('', options.userPrompt, options);
    yield* events;
  };

  return { runTurn };
}

export default useCeoExecution;
