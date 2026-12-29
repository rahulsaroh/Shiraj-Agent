/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Renderer entry point for Organization chat turns (Phase R2).
 *
 * The renderer executes nothing: it composes the user-facing prompt fragments
 * that only the UI knows (prior local history when there is no backend
 * conversation yet, resume reconstruction, role guidance) and sends one typed
 * `org.runDirective` command to the main process, which owns delegation,
 * model/tool execution, approvals, budgets and run recovery.
 */

import type { TokenUsageData } from '@/common/config/storage';
import type { ChatFileRef } from '@/common/types/chatFile';
import { hasRunningToolMessages, normalizeToolMessages } from '@/common/chat/normalizeToolCall';
import type { ToolMessage } from '@/common/chat/normalizeToolCall';
import { composeMessage, transformMessage } from '@/common/chat/chatLib';
import { createAsyncEventQueue } from '@/common/utils';
import type { IResponseMessage } from '@/common/adapter/ipcBridge';
import { org } from '@/common/adapter/ipcBridge';
import {
  DuplicateResultDetector,
  fingerprintArgs,
  getTokenOptimizationSettings,
  microcompactHistoryToolSummaries,
  recordOptimizationEvent,
} from '@/common/costs/optimization';
import i18n from '@/renderer/services/i18n';
import type {
  OrgAgentMember,
  OrgConversation,
  OrgConversationMessage,
  OrgHierarchy,
  OrgProject,
} from '@/types/organization';

export type OrgChatTargetType = 'ceo' | 'department_head' | 'project_head' | 'member';

export type OrgChatTarget = {
  type: OrgChatTargetType;
  id: string;
  projectId?: string;
  createNew?: boolean;
};

export type AgentTurnEventType =
  | 'text-delta'
  | 'step'
  | 'tool-activity'
  | 'usage'
  | 'created-entities'
  | 'approval-request'
  | 'error'
  | 'done';

export interface AgentTurnEvent {
  type: AgentTurnEventType;
  data: {
    text?: string;
    thought?: string;
    replace?: boolean;
    step?: { from: string; to: string; message: string };
    toolMessages?: ToolMessage[];
    durationMs?: number;
    tokenUsage?: TokenUsageData;
    contextLimit?: number;
    tokensSaved?: number;
    createdEntities?: {
      departments?: import('@/types/organization').OrgDepartmentNode[];
      teams?: Array<{ departmentId: string; team: import('@/types/organization').OrgTeamNode }>;
      projects?: OrgProject[];
      members?: Array<{ teamId: string; member: OrgAgentMember }>;
    };
    error?: string;
    finalSynthesis?: string;
    backendConversationId?: string;
  };
}

export interface RunAgentTurnOptions {
  hierarchy: OrgHierarchy;
  projects: OrgProject[];
  threadId: string;
  target: OrgChatTarget;
  userText: string;
  files?: ChatFileRef[];
  agent: OrgAgentMember;
  members?: OrgAgentMember[];
  workspacePath: string;
  systemContext: string;
  conversation?: OrgConversation | null;
  userMessageId?: string;
  isCeo?: boolean;
  onNodeStatusUpdate?: (nodeId: string, status: string) => void;
  signal?: AbortSignal;
  mainRun?: { key: string; resume: boolean };
}

export interface RunAgentTurnResult {
  events: AsyncIterable<AgentTurnEvent>;
  cancel: () => Promise<void>;
}

const RESUME_RETRY_PATTERN =
  /^\s*(?:retry|try\s+again|resume(?:\s+(?:the\s+)?(?:task|prompt|work))?|continue(?:\s+(?:the\s+)?(?:task|prompt|work))?|go\s+on|proceed)\s*[.!]?\s*$/i;

/** Returns true when the user typed a short retry/resume/continue command instead of repeating the task. */
export function isResumeOrRetryPrompt(text: string): boolean {
  return RESUME_RETRY_PATTERN.test(text);
}

/**
 * Pins (or clears) a thread's CLI override. Any change to the pin invalidates
 * the backend session so the next turn starts fresh on the new CLI; local
 * history fallback is always supplied by runAgentTurn; main uses it only for a fresh session.
 * A visible system divider records mid-chat switches (never injected into the
 * model prompt, since history replay only forwards user/assistant messages).
 */
export function applyCliSwitch(
  conversation: OrgConversation,
  opts: {
    assistantId?: string;
    from: string;
    to: string;
    createId?: () => string;
    now?: () => number;
  }
): OrgConversation {
  const previous = conversation.assistantId;
  const next = opts.assistantId;
  if (previous === next) return conversation;
  const switchedMidChat = Boolean(
    conversation.backendConversationId || conversation.messages.some((m) => m.role === 'user')
  );
  return {
    ...conversation,
    assistantId: next,
    assistantModel: undefined,
    assistantThoughtLevel: undefined,
    backendConversationId: undefined,
    messages: switchedMidChat
      ? [
          ...conversation.messages,
          {
            id: opts.createId?.() ?? crypto.randomUUID(),
            sender: 'system',
            role: 'system',
            content: '',
            cliSwitch: { from: opts.from, to: opts.to },
            timestamp: opts.now?.() ?? Date.now(),
          },
        ]
      : conversation.messages,
  };
}

/** Finds the most recent user task, skipping short retry and resume commands. */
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

function buildRoleSystemPrompt(options: RunAgentTurnOptions): string | undefined {
  const { agent, workspacePath, hierarchy, target } = options;
  const resolvedWorkspace = workspacePath || agent.workspacePath || hierarchy.rootCeo.workspacePath || '';
  let resolvedSystemPrompt = agent.systemPrompt || undefined;
  if (agent.role === 'team_lead' && resolvedWorkspace) {
    const basePrompt =
      resolvedSystemPrompt || `You are ${agent.name}, Team Lead. Coordinate and address the user's directive directly.`;
    if (!basePrompt.includes(resolvedWorkspace)) {
      resolvedSystemPrompt = `${basePrompt}\n\nCurrent workspace folder: "${resolvedWorkspace}"\nWhen calling scan_folder or inspecting files, use this path: scan_folder({ path: "${resolvedWorkspace}" })\nYou have full access to inspect, read, create, and modify files (scan_folder, list_dir, read_file, write_file, run_shell) and manage project staffing (hire_member, assign_member, list_org).\nNEVER ask the user to run tools for you — call them yourself.`;
    } else {
      resolvedSystemPrompt = basePrompt;
    }
  } else if (agent.role === 'department_head') {
    const resolvedDeptId =
      target.type === 'department_head'
        ? target.id
        : hierarchy.departments.find((d) => d.departmentCeoAgent?.id === agent.id)?.id || '';
    const basePrompt =
      resolvedSystemPrompt ||
      `You are ${agent.name}, Department Head. Manage this department, discover projects under its folder, attach GitHub knowledge repositories, and coordinate teams directly.`;
    const workspaceGuidance =
      resolvedWorkspace && !basePrompt.includes(resolvedWorkspace)
        ? `\n\nDepartment ID: "${resolvedDeptId}"\nDepartment workspace folder: "${resolvedWorkspace}"\nWhen asked to search or add projects under your department folder, call scan_folder({ path: "${resolvedWorkspace}", depth: 3 }) and automatically call create_project({ departmentId: "${resolvedDeptId}", name: "<project name>", folder: "<absolute subfolder path>" }) for every discovered project folder not already in list_org().`
        : `\n\nDepartment ID: "${resolvedDeptId}"`;
    const githubKnowledgeGuidance = !basePrompt.includes('attach_github_knowledge')
      ? `\n\nGITHUB KNOWLEDGE & TEAM CREATION:
- When the user gives a GitHub repo link and asks to mark/attach it to a teammate (or import skills) as knowledge, call attach_github_knowledge({ repoUrl: "<github url>", memberId: "<teammate name or ID>" }) (pass importSkills: true too if they ask to import SKILL.md skills into Shiraj Agent). This automatically downloads/clones the repo, scans its rules & skills, marks it trusted, and binds it to that teammate.
- When the user gives a GitHub repo link and asks to create a team, teammates, or assistants around it:
  1. Call attach_github_knowledge({ repoUrl: "<github url>" }) first to download, trust, and inspect the repo's alwaysOnRules, onDemandSkills, and repoMap.
  2. Call list_assistants() to inspect existing catalog assistants and create_team({ departmentId: "${resolvedDeptId}", name: "<team name>" }) to create the team.
  3. Create teammates tailored to the repo's rules & skills using hire_member({ departmentId: "${resolvedDeptId}", teamId: "<teamId>", name, role, skills, systemPrompt, knowledgeRepoIds: ["<repo.id>"] }) or create_assistant({ departmentId: "${resolvedDeptId}", teamId: "<teamId>", name, description, skills, systemPrompt, knowledgeRepoIds: ["<repo.id>"] }) (or assign_existing_assistants + attach_github_knowledge({ repoId: "<repo.id>", memberIds: [...] })).
- NEVER ask the user to clone, download, or attach the repository manually — call the tools yourself.`
      : '';
    resolvedSystemPrompt = `${basePrompt}${workspaceGuidance}${githubKnowledgeGuidance}`;
  }
  return resolvedSystemPrompt;
}

/** Applies a tool frame using the same call IDs and update rules as conversation chat. */
export function mergeOrgToolFrame(frame: IResponseMessage, messages: ToolMessage[]): ToolMessage[] {
  if (frame.type !== 'tool_call' && frame.type !== 'tool_group' && frame.type !== 'acp_tool_call') return messages;
  if (!frame.data || (frame.type === 'tool_group' ? !Array.isArray(frame.data) : typeof frame.data !== 'object')) {
    return messages;
  }
  const message = transformMessage(frame);
  return composeMessage(message, [...messages]) as ToolMessage[];
}

/**
 * Bounded excerpt of a single message.
 *
 * A long agent reply usually ends with the actionable offer ("say `flip 2` if
 * you want ..."), so keeping only the head would drop the very line the user's
 * short reply refers to. Keep the head and the tail.
 */
const HISTORY_MESSAGE_LIMIT = 2_000;

export function excerptHistoryMessage(content: string, limit = HISTORY_MESSAGE_LIMIT): string {
  if (content.length <= limit) return content;
  const head = Math.floor(limit * 0.6);
  const tail = limit - head;
  return `${content.slice(0, head)}\n...[truncated]...\n${content.slice(-tail)}`;
}

/** Bounded transcript used only when main must start a fresh backend conversation. */
export function buildHistoryFallback(
  messages: OrgConversationMessage[],
  agentName: string,
  currentMessageId?: string,
  conversationId?: string
): string {
  // If the thread was compacted, start replay from the most recent compaction
  // summary so older pre-compaction turns are not re-sent to the model.
  let compactionStartIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].isCompactionSummary && messages[i].content?.trim()) {
      compactionStartIndex = i;
      break;
    }
  }
  const sourceMessages = compactionStartIndex >= 0 ? messages.slice(compactionStartIndex) : messages;
  const filtered = sourceMessages
    .filter((message, index, all) => {
      const isCurrent = currentMessageId ? message.id === currentMessageId : index === all.length - 1;
      return !isCurrent && ['user', 'assistant', 'ceo'].includes(message.role) && Boolean(message.content?.trim());
    })
    .slice(-30);

  const optSettings = getTokenOptimizationSettings();
  let toolSummaryMap: Map<string, string> | null = null;
  if (optSettings.enabled && optSettings.microcompactEnabled) {
    const compactedTools = microcompactHistoryToolSummaries(
      filtered.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        isCompactionSummary: m.isCompactionSummary,
        toolMessages: normalizeToolMessages(m.toolMessages ?? []).map((tm) => ({
          id: tm.key,
          name: tm.name,
          status: tm.status,
          output: tm.output,
        })),
      })),
      {
        keepRecentToolResults: optSettings.keepRecentToolResults,
        protectRecentErrors: optSettings.protectRecentErrors,
      }
    );
    if (compactedTools.clearedCount > 0 && compactedTools.estimatedTokensSaved > 0) {
      toolSummaryMap = compactedTools.summaryByMessageId;
      recordOptimizationEvent({
        scope: 'organization',
        strategy: 'microcompact',
        conversationId,
        originalChars: compactedTools.originalChars,
        optimizedChars: compactedTools.optimizedChars,
        estimatedTokensSaved: compactedTools.estimatedTokensSaved,
        detail: `Cleared ${compactedTools.clearedCount} outdated tool result(s)`,
      });
    }
  }

  if (optSettings.enabled && optSettings.duplicateDetectionEnabled) {
    const detector = new DuplicateResultDetector();
    const sessionKey = conversationId || `org-history:${agentName}`;
    const dedupMap = new Map<string, string>(toolSummaryMap ?? []);
    let dedupCount = 0;
    let dedupOriginalChars = 0;
    let dedupOptimizedChars = 0;
    let dedupTokensSaved = 0;

    for (const msg of filtered) {
      const normalized = normalizeToolMessages(msg.toolMessages ?? []);
      if (normalized.length === 0) continue;
      const lines: string[] = [];
      let msgChanged = false;
      for (const tm of normalized) {
        const rawOutput = tm.output ?? '';
        if (!rawOutput.trim()) continue;
        const checked = detector.checkAndRecord({
          sessionKey,
          toolName: tm.name || 'tool',
          argsFingerprint: fingerprintArgs(tm.input ?? tm.name ?? ''),
          output: rawOutput,
          isError: tm.status === 'error',
          protectErrors: optSettings.protectRecentErrors,
        });
        if (checked.deduplicated && checked.estimatedTokensSaved > 0) {
          msgChanged = true;
          dedupCount += 1;
          dedupOriginalChars += checked.originalChars;
          dedupOptimizedChars += checked.optimizedChars;
          dedupTokensSaved += checked.estimatedTokensSaved;
        }
        lines.push(`[Tool ${tm.name || 'tool'}]: ${checked.output}`);
      }
      if (msgChanged) {
        dedupMap.set(msg.id, lines.join('\n'));
      }
    }

    if (dedupCount > 0 && dedupTokensSaved > 0) {
      toolSummaryMap = dedupMap;
      recordOptimizationEvent({
        scope: 'organization',
        strategy: 'duplicate_result',
        conversationId,
        originalChars: dedupOriginalChars,
        optimizedChars: dedupOptimizedChars,
        estimatedTokensSaved: dedupTokensSaved,
        detail: `Deduplicated ${dedupCount} repeated tool result(s)`,
      });
    }
  }

  return filtered
    .map((message) => {
      if (message.isCompactionSummary) {
        return `[Compacted conversation summary]\n${excerptHistoryMessage(message.content, 4_000)}`;
      }
      const toolExcerpt = toolSummaryMap?.get(message.id);
      const body = toolExcerpt
        ? `${excerptHistoryMessage(message.content)}\n${excerptHistoryMessage(toolExcerpt, 1_200)}`
        : excerptHistoryMessage(message.content);
      return `${message.role === 'user' ? 'User' : agentName}: ${body}`;
    })
    .join('\n\n')
    .slice(-24_000);
}

export function runAgentTurn(options: RunAgentTurnOptions): RunAgentTurnResult {
  const { target, userText, files, agent, systemContext, conversation, isCeo, onNodeStatusUpdate, signal } = options;

  let cancelled = false;
  let failed = false;
  const queue = createAsyncEventQueue<AgentTurnEvent>();
  const startedAt = Date.now();
  const idempotencyKey = options.mainRun?.key ?? crypto.randomUUID();
  const runId = `run-${idempotencyKey}`;
  let toolMessages: ToolMessage[] = [];
  let streamedLiveText = false;
  const publishActivity = (text: string) => queue.push({ type: 'step', data: { text } });
  const unsubscribeActivity = org.onOrgEvent((event) => {
    const activity = event.payload;
    if (cancelled || event.type !== 'org.directiveActivity' || activity?.runId !== runId) return;
    switch (activity.phase) {
      case 'waitingForModel':
        publishActivity(i18n.t('conversation.thinking.label'));
        break;
      case 'thought':
        queue.push({
          type: 'step',
          data: {
            text: i18n.t('conversation.thinking.label'),
            thought: typeof activity.text === 'string' ? activity.text : undefined,
          },
        });
        break;
      case 'responding':
        publishActivity(i18n.t('team.organization.responding'));
        if (typeof activity.text === 'string' && activity.text) {
          streamedLiveText = true;
          queue.push({
            type: 'text-delta',
            data: { text: activity.text, replace: Boolean(activity.replace) },
          });
        }
        break;
      case 'tool': {
        const frame = activity.toolFrame as IResponseMessage | undefined;
        if (!frame) break;
        const updated = mergeOrgToolFrame(frame, toolMessages);
        if (updated === toolMessages) break;
        toolMessages = updated;
        queue.push({ type: 'tool-activity', data: { toolMessages } });
        publishActivity(
          hasRunningToolMessages(toolMessages)
            ? i18n.t('team.organization.executing')
            : i18n.t('messages.activity.working')
        );
        break;
      }
      case 'approval':
        publishActivity(i18n.t('messages.permissionRequest'));
        break;
      case 'delegating':
        if (typeof activity.target === 'string') {
          publishActivity(i18n.t('team.organization.directiveHandingOff', { target: activity.target }));
        }
        break;
      case 'usage':
        if (activity.tokenUsage && typeof activity.tokenUsage === 'object') {
          queue.push({
            type: 'usage',
            data: {
              tokenUsage: activity.tokenUsage as TokenUsageData,
              ...(typeof activity.contextLimit === 'number' ? { contextLimit: activity.contextLimit } : {}),
            },
          });
        }
        break;
    }
  });

  const cancel = async (): Promise<void> => {
    cancelled = true;
    unsubscribeActivity();
    queue.close();
    await org.cancel({ runId }).catch((): void => undefined);
  };

  void (async () => {
    onNodeStatusUpdate?.(agent.id, 'working');
    try {
      if (signal?.aborted || cancelled) return;

      const effectiveUserText = isResumeOrRetryPrompt(userText)
        ? buildResumePromptWithContext(userText, conversation?.messages ?? [])
        : userText;

      // Prior local history is only needed when there is no reused backend
      // conversation (the backend then owns continuity). Main builds the
      // directory/handbook/knowledge context itself from SQLite and deduplicates
      // unchanged sessionContext blocks on warm conversations.
      const historyFallback = buildHistoryFallback(
        conversation?.messages ?? [],
        agent.name,
        options.userMessageId,
        conversation?.id
      );
      const sessionContextBlocks = [
        systemContext,
        conversation?.mode === 'organization'
          ? 'Organization staffing uses existing teammates assigned directly to projects. Use list_org to resolve people and projects, assign_member to staff a project, and assign_task to delegate.'
          : '',
        isCeo
          ? 'For department relocation use move_department, for consolidating departments use merge_departments, for removing empty or unwanted departments use delete_department, for removing a project entry from its department use delete_project, and for moving existing projects or teams between departments use transfer_project or transfer_team. If the user asks to resume a department move, call move_department with resume: true. If the user\'s message is a short reply ("yes", "1", "2", "flip 2", "do it", "continue"), first resolve it against the options or commands you offered in your most recent message. Execute that action. Only ask a clarifying question if your last message offered nothing matching. The desktop resumes its saved move and any unfinished workspace updates.'
          : '',
      ].filter((part): part is string => typeof part === 'string' && part.trim().length > 0);
      const sessionContext = sessionContextBlocks.join('\n\n') || undefined;

      const fromNodeId =
        isCeo || target.type === 'ceo'
          ? 'root-ceo'
          : target.type === 'department_head'
            ? options.hierarchy.rootCeo.id
            : target.type === 'project_head'
              ? agent.departmentId || 'root-ceo'
              : agent.departmentId || agent.assignedTeamIds?.[0] || 'root-ceo';

      const projectId = conversation?.projectId || (target.type === 'project_head' ? target.id : target.projectId);
      const departmentId =
        conversation?.departmentId || agent.departmentId || (target.type === 'department_head' ? target.id : undefined);
      const teamId = conversation?.teamId || agent.assignedTeamIds?.[0];
      const targetType =
        target.type === 'ceo'
          ? 'ceo'
          : target.type === 'department_head'
            ? 'department_head'
            : target.type === 'project_head'
              ? 'project_head'
              : agent.role === 'team_lead'
                ? 'team_lead'
                : 'member';

      publishActivity(i18n.t('team.organization.processingDirective'));

      const runResult = options.mainRun?.resume
        ? await org.resumeDirective(runId)
        : await org.runDirective({
            fromNodeId,
            toNodeId: target.id,
            directive: effectiveUserText,
            depth: 0,
            projectId,
            departmentId,
            teamId,
            targetType: targetType as never,
            targetId: agent.id,
            backendConversationId: conversation?.backendConversationId,
            assistantId: conversation?.assistantId,
            assistantThoughtLevel: conversation?.assistantThoughtLevel,
            assistantModel: conversation?.assistantModel && {
              modelId: conversation.assistantModel.modelId,
              providerId: conversation.assistantModel.providerId,
            },
            files: files?.length ? files : undefined,
            systemPrompt: buildRoleSystemPrompt(options),
            sessionContext,
            historyFallback: historyFallback || undefined,
            idempotencyKey,
          });

      if (cancelled) return;

      for (const log of runResult.logs ?? []) {
        queue.push({
          type: 'step',
          data: { step: { from: log.fromNodeId, to: log.toNodeId, message: log.message } },
        });
      }

      if (!runResult.success) {
        failed = true;
        queue.push({
          type: 'error',
          data: { error: runResult.summary, backendConversationId: runResult.conversationId },
        });
        return;
      }

      if (runResult.summary) {
        queue.push({ type: 'text-delta', data: { text: runResult.summary, replace: streamedLiveText } });
      }
      queue.push({
        type: 'done',
        data: {
          finalSynthesis: runResult.summary,
          backendConversationId: runResult.conversationId,
          durationMs: Date.now() - startedAt,
          ...(runResult.tokenUsage ? { tokenUsage: runResult.tokenUsage } : {}),
          ...(runResult.contextLimit !== undefined ? { contextLimit: runResult.contextLimit } : {}),
          ...(runResult.tokensSaved ? { tokensSaved: runResult.tokensSaved } : {}),
        },
      });
    } catch (err) {
      if (cancelled) return;
      failed = true;
      queue.push({
        type: 'error',
        data: { error: err instanceof Error ? err.message : String(err) },
      });
    } finally {
      unsubscribeActivity();
      onNodeStatusUpdate?.(agent.id, cancelled ? 'idle' : failed ? 'error' : 'recently_finished');
      queue.close();
    }
  })();

  return { events: queue.iterate(), cancel };
}

export function buildAgentSystemContext(opts: {
  agent: OrgAgentMember;
  projectName?: string;
  projectGoal?: string;
  workspacePath?: string;
  workspacePaths?: string[];
  departmentName?: string;
  departmentId?: string;
  roleLabel?: string;
}): string {
  const parts: string[] = [];
  parts.push('[Org Agent Context]');
  parts.push(`Role: ${opts.roleLabel || opts.agent.role || 'Agent'} (${opts.agent.name})`);
  if (opts.departmentName) parts.push(`Department: ${opts.departmentName}`);
  if (opts.projectName) parts.push(`Project: ${opts.projectName}`);
  if (opts.projectGoal) parts.push(`Goal: ${opts.projectGoal}`);
  if (opts.workspacePath) parts.push(`Workspace: ${opts.workspacePath}`);
  if (opts.workspacePaths && opts.workspacePaths.length > 1) {
    parts.push('Assigned folders available in this session:');
    for (const folderPath of opts.workspacePaths) parts.push(`- ${folderPath}`);
    parts.push('Work across all assigned folders as needed. Keep file operations inside the listed folders.');
  }
  if (opts.agent.role === 'team_lead' && opts.workspacePath) {
    parts.push('');
    parts.push(
      `TOOL REMINDER: You have full access to scan_folder, hire_member, assign_member, create_team, list_org, as well as file execution tools: list_dir, read_file, write_file, and run_shell.`
    );
    parts.push(
      `To inspect your workspace, call: scan_folder({ path: "${opts.workspacePath}" }) or list_dir({ path: "${opts.workspacePath}" })`
    );
    parts.push(`To create or edit files, call write_file. To run terminal commands, call run_shell.`);
    parts.push(`NEVER ask the user to run tools for you — call them yourself.`);
  }

  if (opts.agent.role === 'department_head') {
    parts.push('');
    parts.push(
      `TOOL REMINDER: You have full access to attach_github_knowledge, import_github_skills, scan_folder, create_project, delete_project, create_team, hire_member, update_member, list_assistants, create_assistant, assign_existing_assistants, assign_member, list_org, and get_org_directory.`
    );
    if (opts.workspacePath) {
      parts.push(
        `To inspect your department workspace, call: scan_folder({ path: "${opts.workspacePath}", depth: 3 })`
      );
      parts.push(
        `To add every discovered project subfolder automatically, call list_org() first to avoid duplicates, then call create_project({ departmentId: "${opts.departmentId || 'your-department-id'}", name: "Project Name", folder: "/absolute/path/to/subfolder", goal: "Project goal" }) for each discovered project.`
      );
    }
    parts.push(
      `To attach a GitHub repo as trusted knowledge to a teammate, call attach_github_knowledge({ repoUrl: "<github url>", memberId: "<teammate name or ID>" }).`
    );
    parts.push(
      `To build a team around a GitHub repo, call attach_github_knowledge({ repoUrl: "<github url>" }) to download, trust, and inspect its rules/skills, then call create_team, list_assistants / create_assistant / hire_member with knowledgeRepoIds: ["<repo.id>"].`
    );
    parts.push(`NEVER ask the user to run tools for you — call them yourself.`);
  }
  return parts.join('\n');
}
