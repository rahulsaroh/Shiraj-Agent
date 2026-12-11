/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ChatFileRef } from '@/common/types/chatFile';
import { OrgDelegationEngine } from './orgDelegationEngine';
import { buildResumePromptWithContext, isResumeOrRetryPrompt, runCeoTurn, type CeoEvent } from './ceoExecutionService';
import { buildOrgDirectory, getOrgDirectoryPrompt } from './orgDirectory';
import type { ToolMessage } from '@/common/chat/normalizeToolCall';
import { createAsyncEventQueue } from '@/common/utils';
import { org } from '@/common/adapter/ipcBridge';
import { memberHandbook } from '@/common/adapter/ipcBridge';
import { buildOrgTeamKnowledge } from '../store/orgTeamKnowledge';
import {
  loadKnowledgeRepoMaps,
  resolveEntityKnowledgeInstructions,
  withKnowledgeTaskLock,
} from '@/renderer/components/knowledge';
import type { OrgAgentMember, OrgConversation, OrgHierarchy, OrgProject } from '@/types/organization';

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
  | 'created-entities'
  | 'approval-request'
  | 'error'
  | 'done';

export interface AgentTurnEvent {
  type: AgentTurnEventType;
  data: {
    text?: string;
    step?: { from: string; to: string; message: string };
    toolMessages?: ToolMessage[];
    durationMs?: number;
    createdEntities?: CeoEvent['data']['createdEntities'];
    error?: string;
    finalSynthesis?: string;
    backendConversationId?: string;
  };
}

export type ExecutionMode = 'renderer' | 'main-process';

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
  isCeo?: boolean;
  onNodeStatusUpdate?: (nodeId: string, status: string) => void;
  signal?: AbortSignal;
  /** Execution mode: 'renderer' (default, uses OrgDelegationEngine) or 'main-process' (uses IPC to org:runDirective) */
  executionMode?: ExecutionMode;
  mainRun?: { key: string; resume: boolean };
}

export interface RunAgentTurnResult {
  events: AsyncIterable<AgentTurnEvent>;
  cancel: () => Promise<void>;
}

export function runAgentTurn(options: RunAgentTurnOptions): RunAgentTurnResult {
  const {
    hierarchy,
    projects,
    threadId,
    target,
    userText,
    files,
    agent,
    members,
    workspacePath,
    systemContext,
    conversation,
    isCeo,
    onNodeStatusUpdate,
    signal,
    executionMode = 'renderer',
  } = options;

  // Main-process execution path: use IPC to org:runDirective
  if (executionMode === 'main-process') {
    return runAgentTurnMainProcess({
      hierarchy,
      projects,
      threadId,
      target,
      userText,
      files,
      agent,
      members: members ?? [],
      workspacePath,
      systemContext,
      conversation,
      isCeo,
      onNodeStatusUpdate,
      signal,
      mainRun: options.mainRun,
    });
  }

  const directoryDoc = buildOrgDirectory({ hierarchy, projects, members });
  const directoryBlock = getOrgDirectoryPrompt(directoryDoc, {
    conversationId: conversation?.backendConversationId || conversation?.id,
  });

  if ((isCeo || target.type === 'ceo') && conversation?.mode !== 'organization') {
    const msgs = conversation?.messages || [];
    const lastAssistantIdx = msgs.findLastIndex((m) => m.role === 'assistant');
    const recentSystemMsgs = msgs
      .slice(lastAssistantIdx >= 0 ? lastAssistantIdx + 1 : 0)
      .filter((m) => m.role === 'system' && m.content);

    let effectivePrompt = `${directoryBlock}\n\n${userText}`;
    if (recentSystemMsgs.length > 0) {
      const systemContextPrefix = recentSystemMsgs.map((m) => m.content).join('\n\n');
      effectivePrompt = `${directoryBlock}\n\n${systemContextPrefix}\n\n${userText}`;
    }

    const effectiveCeoAgent: OrgAgentMember = {
      ...hierarchy.rootCeo.ceoAgent,
      model: agent.model || hierarchy.rootCeo.ceoAgent.model,
      assistant_backend: agent.assistant_backend || hierarchy.rootCeo.ceoAgent.assistant_backend || 'aionrs',
    };
    const effectiveHierarchy: OrgHierarchy = {
      ...hierarchy,
      rootCeo: {
        ...hierarchy.rootCeo,
        ceoAgent: effectiveCeoAgent,
      },
    };

    const ceo = runCeoTurn(threadId, effectivePrompt, {
      hierarchy: effectiveHierarchy,
      projects,
      userPrompt: effectivePrompt,
      rawUserText: userText,
      files,
      useRealExecution: true,
      onNodeStatusUpdate,
      signal,
      conversationId: conversation?.backendConversationId,
      conversation,
    });
    return {
      events: (async function* () {
        for await (const ev of ceo.events) {
          // Map CeoEvent to AgentTurnEvent (convert fromName/toName to from/to)
          let mapped: AgentTurnEvent;
          if (ev.type === 'step' && ev.data.step) {
            mapped = {
              type: ev.type,
              data: {
                ...ev.data,
                step: { from: ev.data.step.fromName, to: ev.data.step.toName, message: ev.data.step.message },
              },
            };
          } else {
            mapped = ev as unknown as AgentTurnEvent;
          }
          yield mapped;
        }
      })(),
      cancel: ceo.cancel,
    };
  }

  let cancelled = false;
  let failed = false;
  const queue = createAsyncEventQueue<AgentTurnEvent>();
  const startedAt = Date.now();
  let latestToolMessages: ToolMessage[] = [];
  const cancel = async () => {
    cancelled = true;
    queue.close();
  };

  let engine: OrgDelegationEngine | null = null;
  void (async () => {
    onNodeStatusUpdate?.(agent.id, 'working');
    try {
      engine = new OrgDelegationEngine(hierarchy, undefined, undefined, onNodeStatusUpdate, {
        projects,
        onToolActivity: (toolMessages) => {
          if (cancelled) return;
          latestToolMessages = toolMessages;
          queue.push({ type: 'tool-activity', data: { toolMessages } });
        },
      });

      const convIdForKnowledge = conversation?.backendConversationId || conversation?.id;
      const knowledgeMaps = await loadKnowledgeRepoMaps();
      const enrichedDirectoryDoc = buildOrgDirectory({
        hierarchy,
        projects,
        members,
        knowledgeReposByMemberId: knowledgeMaps.byMemberId,
        knowledgeReposByProjectId: knowledgeMaps.byProjectId,
      });
      const enrichedDirectoryBlock = getOrgDirectoryPrompt(enrichedDirectoryDoc, {
        conversationId: convIdForKnowledge,
      });

      const targetProjectId = target.projectId || conversation?.projectId;
      const targetProject = targetProjectId ? projects.find((p) => p.id === targetProjectId) : undefined;

      let handbookBlock = '';
      try {
        const memberKey = `org:${agent.id}`;
        const hb = await memberHandbook.getInjectedBlock({
          memberKey,
          conversationId: convIdForKnowledge,
          model: agent.model?.modelId,
        });
        if (hb?.promptBlock) {
          handbookBlock = hb.promptBlock;
        }
      } catch (err) {
        console.warn('[agentTurn] Failed to load agent handbook:', err);
      }

      const knowledgeRes = await resolveEntityKnowledgeInstructions({
        memberKey: `org:${agent.id}`,
        memberName: agent.name,
        projectId: targetProject?.id,
        projectRepoIds: targetProject?.context?.repos,
        conversationId: convIdForKnowledge,
      });
      const teamKnowledge =
        agent.role === 'team_lead' && targetProject?.backendTeamId
          ? await buildOrgTeamKnowledge(targetProject.backendTeamId)
          : '';
      const knowledgeBlock = [knowledgeRes.instructions, teamKnowledge].filter(Boolean).join('\n\n');

      const priorMessages = !conversation?.backendConversationId
        ? (conversation?.messages ?? [])
            .slice(0, -1)
            .filter((message) => message.role === 'user' || message.role === 'assistant')
            .slice(-30)
        : [];
      const conversationHistory = priorMessages
        .map((message) => `${message.role === 'user' ? 'User' : agent.name}: ${message.content}`)
        .join('\n\n')
        .slice(-24_000);
      const promptBlocks = [
        enrichedDirectoryBlock,
        handbookBlock,
        knowledgeBlock,
        systemContext,
        conversation?.mode === 'organization'
          ? 'Organization staffing uses existing teammates assigned directly to projects. Use list_org to resolve people and projects, assign_member to staff a project, and assign_task to delegate.'
          : '',
        isCeo
          ? 'For department relocation use move_department, for consolidating departments use merge_departments, and for moving existing projects or teams between departments use transfer_project or transfer_team. If the user asks to resume a department move, call move_department with resume: true. The desktop resumes its saved move and any unfinished workspace updates.'
          : '',
        conversationHistory ? `Previous conversation:\n${conversationHistory}` : '',
      ].filter(Boolean);
      const effectiveUserText = isResumeOrRetryPrompt(userText)
        ? buildResumePromptWithContext(userText, conversation?.messages ?? [])
        : userText;
      const composedPrompt = `${promptBlocks.join('\n\n')}\n\n---\nUser: ${effectiveUserText}`;
      // For Team Lead and Department Head agents in direct chat, inject workspace path into the system prompt
      // so the agent knows which path and IDs to pass when calling scan_folder / create_project autonomously.
      const resolvedWorkspace = workspacePath || agent.workspacePath || hierarchy.rootCeo.workspacePath || '';
      let resolvedSystemPrompt = agent.systemPrompt || undefined;
      if (agent.role === 'team_lead' && resolvedWorkspace) {
        const basePrompt =
          resolvedSystemPrompt ||
          `You are ${agent.name}, Team Lead. Coordinate and address the user's directive directly.`;
        // Inject workspace path into the prompt if it isn't already there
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

      const response = await withKnowledgeTaskLock(knowledgeRes.repoIds, () =>
        engine.executeDirectMessage(
          agent,
          composedPrompt,
          resolvedWorkspace,
          true,
          resolvedSystemPrompt,
          conversation?.backendConversationId,
          targetProject?.id,
          files
        )
      );

      if (cancelled) return;

      if (response) {
        queue.push({ type: 'text-delta', data: { text: response } });
      }
      const finalTools = engine.lastToolMessages?.length ? engine.lastToolMessages : latestToolMessages;
      queue.push({
        type: 'done',
        data: {
          finalSynthesis: response || '',
          backendConversationId: engine.lastBackendConversationId,
          toolMessages: finalTools.length > 0 ? finalTools : undefined,
          durationMs: Date.now() - startedAt,
        },
      });
    } catch (err) {
      if (cancelled) return;
      failed = true;
      queue.push({
        type: 'error',
        data: {
          error: err instanceof Error ? err.message : String(err),
          backendConversationId: engine?.lastBackendConversationId,
        },
      });
    } finally {
      onNodeStatusUpdate?.(agent.id, cancelled ? 'idle' : failed ? 'error' : 'recently_finished');
      queue.close();
    }
  })();

  return { events: queue.iterate(), cancel };
}

/**
 * Main-process execution path for runAgentTurn.
 * Uses IPC to invoke org:runDirective on the main process.
 * This enables directive execution to survive renderer crashes.
 */
function runAgentTurnMainProcess(options: RunAgentTurnOptions): RunAgentTurnResult {
  const {
    hierarchy,
    projects,
    threadId,
    target,
    userText,
    files,
    agent,
    members,
    workspacePath,
    systemContext,
    conversation,
    isCeo,
    onNodeStatusUpdate,
    signal,
  } = options;

  let cancelled = false;
  let failed = false;
  const queue = createAsyncEventQueue<AgentTurnEvent>();
  const startedAt = Date.now();
  const idempotencyKey = options.mainRun?.key ?? crypto.randomUUID();
  const runId = 'run-' + idempotencyKey;
  let capturedFinalSynthesis = '';

  const cancel = async () => {
    cancelled = true;
    queue.close();
    await org.cancel({ runId }).catch(() => {});
  };

  void (async () => {
    onNodeStatusUpdate?.(agent.id, 'working');
    try {
      if (!options.mainRun?.resume && files?.length)
        throw new Error('Main-process execution does not yet support attachments');
      if (signal?.aborted || cancelled) return;
      // Build the directive text with full org context
      const directoryDoc = buildOrgDirectory({ hierarchy, projects, members });
      const directoryBlock = getOrgDirectoryPrompt(directoryDoc, {
        conversationId: conversation?.backendConversationId || conversation?.id,
      });

      let effectivePrompt = `${directoryBlock}\n\n${systemContext}\n\n${userText}`;

      // Resolve node IDs
      const fromNodeId =
        isCeo || target.type === 'ceo'
          ? 'root-ceo'
          : target.type === 'department_head'
            ? hierarchy.rootCeo.id
            : target.type === 'project_head'
              ? members.find((m) => m.id === target.id)?.departmentId || 'root-ceo'
              : agent.departmentId || agent.assignedTeamIds?.[0] || 'root-ceo';

      const toNodeId = target.id;

      // Resolve project/department/team IDs
      const projectId = conversation?.projectId || (target.type === 'project_head' ? target.id : target.projectId);
      const deptId = conversation?.departmentId || agent.departmentId;
      const teamId = conversation?.teamId || agent.assignedTeamIds?.[0];

      // Emit initial progress
      queue.push({
        type: 'step',
        data: { step: { from: 'System', to: agent.name, message: 'Directive dispatched to main process' } },
      } as AgentTurnEvent);
      onNodeStatusUpdate?.(agent.id, 'working');

      // Invoke main process directive execution
      const runResult = options.mainRun?.resume
        ? await org.resumeDirective(runId)
        : await org.runDirective({
            fromNodeId,
            toNodeId,
            directive: effectivePrompt,
            depth: 0,
            projectId,
            departmentId: deptId,
            teamId,
            idempotencyKey,
          });

      if (cancelled) return;

      // Emit progress from logs
      if (runResult.logs) {
        for (const log of runResult.logs) {
          queue.push({
            type: 'step',
            data: {
              step: { from: log.fromNodeId, to: log.toNodeId, message: log.message },
            },
          } as AgentTurnEvent);
        }
      }

      capturedFinalSynthesis = runResult.summary;

      if (!runResult.success) {
        failed = true;
        queue.push({
          type: 'error',
          data: {
            error: runResult.summary,
          },
        });
        return;
      }

      // Emit final synthesis
      queue.push({ type: 'text-delta', data: { text: capturedFinalSynthesis } });

      queue.push({
        type: 'done',
        data: {
          finalSynthesis: capturedFinalSynthesis,
          toolMessages: undefined,
          durationMs: Date.now() - startedAt,
        },
      });
    } catch (err) {
      if (cancelled) return;
      failed = true;
      queue.push({
        type: 'error',
        data: {
          error: err instanceof Error ? err.message : String(err),
        },
      });
    } finally {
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
  // Remind Team Lead agents of their autonomous tool access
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

  // Remind Department Head agents of their autonomous tool access
  if (opts.agent.role === 'department_head') {
    parts.push('');
    parts.push(
      `TOOL REMINDER: You have full access to attach_github_knowledge, import_github_skills, scan_folder, create_project, create_team, hire_member, update_member, list_assistants, create_assistant, assign_existing_assistants, assign_member, list_org, and get_org_directory.`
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
