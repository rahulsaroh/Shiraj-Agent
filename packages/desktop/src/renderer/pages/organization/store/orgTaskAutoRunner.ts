/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { computeNextCronRunAt, isCronJobDue } from '@/common/org/orgCronRules';
import { findDueRecurringTasks, findReadyDependentTasks } from '@/common/org/orgTaskRules';
import { resolveEntityKnowledgeInstructions } from '@/renderer/components/knowledge';
import type { OrgConversation, OrgTeamNode } from '@/types/organization';
import type { OrgTask } from '@/types/orgTasks';
import { createTeamChatBackend } from './orgBackendTeam';
import { buildOrgTeamKnowledge } from './orgTeamKnowledge';
import {
  addOrgConversationImperative,
  clearOrgConversationCacheImperative,
  enqueueOrgTaskImperative,
  getOrgStoreSnapshot,
  setOrgNodeStatus,
  touchNodeActivity,
  updateOrgCronJobImperative,
} from './useOrgStore';

const inFlightAutoTaskIds = new Set<string>();
let tickInFlight = false;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;

function buildOrgTaskDirective(task: Pick<OrgTask, 'id' | 'title' | 'description'>): string {
  const base = task.description?.trim() ? `${task.title}\n\n${task.description.trim()}` : task.title;
  const marker = `[org-task:${task.id}]`;
  return base.includes(marker) ? base : `${base}\n\n${marker}`;
}

function findTeamInDepartments(
  departments: ReturnType<typeof getOrgStoreSnapshot>['hierarchy']['departments'],
  teamId?: string | null,
  projectTeamIds?: string[]
): OrgTeamNode | undefined {
  if (teamId) {
    for (const d of departments) {
      const found = d.teams.find((t) => t.id === teamId);
      if (found) return found;
    }
  }
  if (projectTeamIds && projectTeamIds.length > 0) {
    for (const d of departments) {
      const found = d.teams.find((t) => projectTeamIds.includes(t.id));
      if (found) return found;
    }
  }
  return undefined;
}

/**
 * Starts a brand-new backend team chat session (fresh member conversations,
 * zero cached tokens/context) and sends the task directive to the team leader.
 */
export async function dispatchFreshTeamRun(opts: {
  sourceBackendTeamId: string;
  orgTeam?: OrgTeamNode;
  departmentId: string;
  projectId?: string;
  teamId?: string;
  title: string;
  directive: string;
  orgTaskId?: string;
}): Promise<string> {
  const freshBackendTeamId = await createTeamChatBackend(opts.sourceBackendTeamId, opts.orgTeam);

  let instructions = '';
  try {
    const snap = getOrgStoreSnapshot();
    const proj = opts.projectId ? snap.projects.find((p) => p.id === opts.projectId) : undefined;
    const [teamKnowledge, projKnowledge] = await Promise.all([
      buildOrgTeamKnowledge(freshBackendTeamId).catch(() => ''),
      resolveEntityKnowledgeInstructions({
        memberName: opts.title,
        projectId: opts.projectId,
        projectRepoIds: proj?.context?.repos,
      }).catch(() => ({ instructions: '' })),
    ]);
    instructions = teamKnowledge || projKnowledge.instructions || '';
  } catch {
    instructions = '';
  }

  const teamInput = instructions ? `${instructions}\n\n---\n${opts.directive}` : opts.directive;
  const now = Date.now();
  const newConv: OrgConversation = {
    id: `team-chat-${freshBackendTeamId}`,
    title: opts.title.slice(0, 80),
    backendTeamId: freshBackendTeamId,
    departmentId: opts.departmentId,
    projectId: opts.projectId,
    teamId: opts.teamId,
    type: 'team_execution',
    sourceNodeId: opts.teamId || opts.projectId || opts.departmentId,
    targetNodeId: opts.teamId || opts.projectId || opts.departmentId,
    timestamp: now,
    summary: opts.directive.slice(0, 80),
    messages: [],
    mode: 'organization',
  };
  addOrgConversationImperative(newConv);

  if (opts.orgTaskId && typeof window !== 'undefined' && window.electronAPI?.orgTasksUpdate) {
    try {
      await ipcBridge.orgTasks.update({
        id: opts.orgTaskId,
        status: 'in_progress',
        conversationId: newConv.id,
        backendTeamId: freshBackendTeamId,
        actorId: 'system:auto-runner',
        actorName: 'Org Scheduler',
        actorKind: 'system',
      });
    } catch {
      // Non-fatal; team message will still proceed
    }
  }

  await ipcBridge.team.sendMessage.invoke({
    team_id: freshBackendTeamId,
    input: teamInput,
  });

  return freshBackendTeamId;
}

/**
 * Executes a queued `OrgTask` from a clean slate (fresh conversation / fresh
 * team runtime with zero cached tokens) and triggers dependent tasks on completion.
 */
export async function dispatchOrgTaskFresh(orgTaskId: string): Promise<void> {
  if (!orgTaskId) return;
  try {
    const task = await ipcBridge.orgTasks.get(orgTaskId);
    if (!task || task.status !== 'planned') {
      return;
    }

    const snap = getOrgStoreSnapshot();
    const proj = task.projectId ? snap.projects.find((p) => p.id === task.projectId) : undefined;
    const orgTeam = findTeamInDepartments(snap.hierarchy.departments, task.teamId, proj?.teamIds);
    const dept =
      snap.hierarchy.departments.find(
        (d) => d.id === (task.departmentId || proj?.departmentId || orgTeam?.departmentId)
      ) || snap.hierarchy.departments[0];

    if (!dept && !proj && !orgTeam) {
      return;
    }

    const directive = buildOrgTaskDirective(task);
    const sourceBackendTeamId = task.backendTeamId || proj?.backendTeamId || orgTeam?.backendTeamId;
    const resolvedDeptId = dept?.id || proj?.departmentId || orgTeam?.departmentId || '';

    if (sourceBackendTeamId) {
      await dispatchFreshTeamRun({
        sourceBackendTeamId,
        orgTeam,
        departmentId: resolvedDeptId,
        projectId: proj?.id ?? task.projectId ?? undefined,
        teamId: orgTeam?.id ?? task.teamId ?? undefined,
        title: task.title,
        directive,
        orgTaskId: task.id,
      });
      return;
    }

    // Department / project delegation path without a backend team:
    // Clear cached backendConversationId so execution opens a brand-new conversation.
    clearOrgConversationCacheImperative(resolvedDeptId || undefined);

    const affectedIds = new Set<string>([snap.hierarchy.rootCeo.id, snap.hierarchy.rootCeo.ceoAgent.id]);
    if (dept) {
      affectedIds.add(dept.id);
      affectedIds.add(dept.departmentCeoAgent.id);
    }
    if (proj) affectedIds.add(proj.id);
    if (orgTeam) {
      affectedIds.add(orgTeam.id);
      affectedIds.add(orgTeam.teamLeadAgent.id);
    }
    affectedIds.forEach((id) => {
      setOrgNodeStatus(id, 'working');
      touchNodeActivity(id);
    });

    await ipcBridge.orgTasks.update({
      id: task.id,
      status: 'in_progress',
      actorId: 'system:auto-runner',
      actorName: 'Org Scheduler',
      actorKind: 'system',
    });

    const { OrgDelegationEngine } = await import('../utils/orgDelegationEngine');
    const engine = new OrgDelegationEngine(snap.hierarchy, undefined, undefined, setOrgNodeStatus, {
      simulationMode: false,
      projects: snap.projects,
      autoApprovePermissions: snap.autoApprovePermissions,
    });

    const workspacePath =
      proj?.workspacePath ||
      proj?.path ||
      orgTeam?.workspacePath ||
      dept?.workspacePath ||
      snap.hierarchy.rootCeo.workspacePath ||
      '';

    const result = await engine.executeDirective(
      directive,
      resolvedDeptId || undefined,
      orgTeam?.id ?? task.teamId ?? undefined,
      proj?.id ?? task.projectId ?? undefined,
      true,
      workspacePath
    );

    if (!result.success) {
      affectedIds.forEach((id) => setOrgNodeStatus(id, 'error'));
      await ipcBridge.orgTasks.update({
        id: task.id,
        status: 'blocked',
        blockerReason: result.finalSynthesis || 'Automated task execution failed.',
        actorId: 'system:auto-runner',
        actorName: 'Org Scheduler',
        actorKind: 'system',
      });
      return;
    }

    affectedIds.forEach((id) => setOrgNodeStatus(id, 'recently_finished'));
    const nextStatus = task.acceptanceCriteria ? 'ready_for_review' : 'completed';
    await ipcBridge.orgTasks.update({
      id: task.id,
      status: nextStatus,
      actorId: 'system:auto-runner',
      actorName: 'Org Scheduler',
      actorKind: 'system',
    });

    if (nextStatus === 'completed') {
      await triggerReadyDependentTasks(task.id);
    }
  } catch (err) {
    console.warn('[orgTaskAutoRunner] Failed to dispatch org task:', orgTaskId, err);
  } finally {
    inFlightAutoTaskIds.delete(orgTaskId);
  }
}

/**
 * Checks whether completing `completedTaskId` unblocked any `'planned'` tasks
 * that depend on it, and enqueues them for sequential fresh execution.
 */
export async function triggerReadyDependentTasks(completedTaskId: string): Promise<string[]> {
  if (!completedTaskId) return [];
  if (typeof window === 'undefined' || !window.electronAPI?.orgTasksList) {
    return [];
  }

  try {
    const { tasks } = await ipcBridge.orgTasks.list({ limit: -1 });
    const ready = findReadyDependentTasks(completedTaskId, tasks);
    const enqueuedIds: string[] = [];

    for (const task of ready) {
      if (inFlightAutoTaskIds.has(task.id)) continue;
      if (!task.projectId && !task.teamId && !task.departmentId) continue;

      inFlightAutoTaskIds.add(task.id);
      enqueuedIds.push(task.id);
      enqueueOrgTaskImperative({
        id: `auto-dep-${task.id}-${Date.now()}`,
        departmentId: task.departmentId || '',
        projectId: task.projectId || undefined,
        teamId: task.teamId || undefined,
        orgTaskId: task.id,
        taskDirective: buildOrgTaskDirective(task),
        freshSession: true,
        createdAt: Date.now(),
      });
    }

    return enqueuedIds;
  } catch (err) {
    console.warn('[orgTaskAutoRunner] Failed to check dependent tasks:', err);
    return [];
  }
}

/**
 * Evaluates due OrgCronJobs and due recurring OrgTasks, scheduling fresh-session
 * sequential runs via the org task queue.
 */
export async function runOrgAutomationTick(now = Date.now()): Promise<{
  triggeredCronJobIds: string[];
  triggeredOrgTaskIds: string[];
}> {
  if (tickInFlight) {
    return { triggeredCronJobIds: [], triggeredOrgTaskIds: [] };
  }
  tickInFlight = true;
  const triggeredCronJobIds: string[] = [];
  const triggeredOrgTaskIds: string[] = [];

  try {
    const snap = getOrgStoreSnapshot();

    // 1. Evaluate OrgCronJobs
    for (const job of snap.cronJobs) {
      if (!job.enabled) continue;

      if (typeof job.nextRunAt !== 'number' || !Number.isFinite(job.nextRunAt)) {
        const computed = computeNextCronRunAt(job.cronExpression, now);
        if (computed !== undefined) {
          updateOrgCronJobImperative(job.id, { nextRunAt: computed });
        }
        continue;
      }

      if (isCronJobDue(job, now)) {
        const nextRunAt = computeNextCronRunAt(job.cronExpression, now + 1000);
        updateOrgCronJobImperative(job.id, {
          lastRunAt: now,
          nextRunAt,
        });
        triggeredCronJobIds.push(job.id);
        enqueueOrgTaskImperative({
          id: `cron-run-${job.id}-${now}`,
          departmentId: job.departmentId,
          projectId: job.projectId,
          teamId: job.teamId,
          cronJobId: job.id,
          taskDirective: job.taskDirective,
          freshSession: job.freshSession !== false,
          createdAt: now,
        });
      }
    }

    // 2. Evaluate due recurring OrgTasks
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksList) {
      const { tasks } = await ipcBridge.orgTasks.list({ statuses: ['planned'], limit: -1 });
      const dueTasks = findDueRecurringTasks(tasks, now);
      for (const task of dueTasks) {
        if (inFlightAutoTaskIds.has(task.id)) continue;
        if (!task.projectId && !task.teamId && !task.departmentId) continue;

        inFlightAutoTaskIds.add(task.id);
        triggeredOrgTaskIds.push(task.id);
        enqueueOrgTaskImperative({
          id: `auto-rec-${task.id}-${now}`,
          departmentId: task.departmentId || '',
          projectId: task.projectId || undefined,
          teamId: task.teamId || undefined,
          orgTaskId: task.id,
          taskDirective: buildOrgTaskDirective(task),
          freshSession: true,
          createdAt: now,
        });
      }
    }
  } catch (err) {
    console.warn('[orgTaskAutoRunner] Automation tick failed:', err);
  } finally {
    tickInFlight = false;
  }

  return { triggeredCronJobIds, triggeredOrgTaskIds };
}

/** Starts the background scheduler loop for OrgCronJobs and recurring OrgTasks. */
export function startOrgAutomationScheduler(intervalMs = 30_000): () => void {
  if (schedulerTimer) {
    return () => stopOrgAutomationScheduler();
  }
  void runOrgAutomationTick();
  schedulerTimer = setInterval(() => {
    void runOrgAutomationTick();
  }, intervalMs);
  return () => stopOrgAutomationScheduler();
}

export function stopOrgAutomationScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

export function resetAutoRunnerForTests(): void {
  inFlightAutoTaskIds.clear();
  tickInFlight = false;
  stopOrgAutomationScheduler();
}
