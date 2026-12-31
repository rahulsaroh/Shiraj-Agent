/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ICronJob } from '@/common/adapter/ipcBridge';
import type { OrgJobQueueItem } from '@/common/ecosystem/types';
import { computeNextCronRunAt } from '@/common/org/orgCronRules';
import type { OrgConversation, OrgCronJob, OrgDepartmentNode, OrgProject } from '@/types/organization';
import type { OrgTask } from '@/types/orgTasks';

export type ScheduledTaskSource = 'app_cron' | 'org_cron' | 'recurring_task' | 'job_queue';

export type ScheduledTaskStatus = 'active' | 'paused' | 'running' | 'error' | 'missed' | 'queued';

export type ScheduledTaskScopeKind = 'global' | 'department' | 'project' | 'team' | 'conversation';

export interface UnifiedScheduledTaskItem {
  id: string;
  source: ScheduledTaskSource;
  /** Raw ID in the underlying store/API (used for pause/resume/run/delete actions). */
  rawId: string;
  /** Linked backend cron ID when an OrgCronJob is synced to the backend cron table. */
  backendJobId?: string;
  name: string;
  description?: string;
  instructions?: string;
  enabled: boolean;
  status: ScheduledTaskStatus;
  scheduleLabel: string;
  cronExpr?: string;
  timezone?: string;
  nextRunAt?: number;
  lastRunAt?: number;
  runCount?: number;
  lastError?: string;
  agentLabel?: string;
  modelLabel?: string;
  workspacePath?: string;
  conversationId?: string;
  conversationTitle?: string;
  scopeKind: ScheduledTaskScopeKind;
  scopeKey: string;
  scopeLabel: string;
  departmentId?: string;
  departmentName?: string;
  projectId?: string;
  projectName?: string;
  teamId?: string;
  teamName?: string;
  /** Non-null when this item overlaps/duplicates another enabled scheduled task in the app. */
  duplicateGroupKey?: string | null;
}

export interface ScheduledTasksAggregation {
  items: UnifiedScheduledTaskItem[];
  activeCount: number;
  pausedCount: number;
  errorCount: number;
  duplicateCount: number;
  duplicateGroupCount: number;
  nextUpcoming: UnifiedScheduledTaskItem | null;
  upcomingTimeline: UnifiedScheduledTaskItem[];
  byDepartment: Array<{
    key: string;
    label: string;
    departmentId?: string;
    count: number;
    activeCount: number;
    errorCount: number;
  }>;
}

function normalizePath(p?: string | null): string {
  if (!p) return '';
  return p
    .trim()
    .replace(/[\\/]+/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 3 && !STOP_WORDS.has(tok));
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'your',
  'run',
  'task',
  'daily',
  'weekly',
  'monthly',
  'every',
  'day',
  'org',
  'cron',
  'job',
  'schedule',
  'scheduled',
  'auto',
  'automation',
]);

function describeCronSchedule(job: ICronJob): { label: string; expr?: string; tz?: string } {
  const sched = job.schedule;
  if (!sched) return { label: 'Scheduled' };
  if (sched.kind === 'cron') {
    return {
      label: sched.description?.trim() || sched.expr,
      expr: sched.expr,
      tz: sched.tz,
    };
  }
  if (sched.kind === 'every') {
    const mins = Math.max(1, Math.round(sched.everyMs / 60_000));
    const fallback = mins >= 60 ? `Every ${Math.round(mins / 60)}h` : `Every ${mins}m`;
    return { label: sched.description?.trim() || fallback };
  }
  if (sched.kind === 'at') {
    return {
      label: sched.description?.trim() || formatShortDateTime(sched.atMs),
    };
  }
  return { label: 'Scheduled' };
}

function describeRecurrence(task: OrgTask): string {
  const rec = task.recurrence;
  if (!rec || rec.type === 'none') {
    return task.scheduledStartAt ? `Scheduled ${formatShortDateTime(task.scheduledStartAt)}` : 'Scheduled task';
  }
  const interval = rec.interval && rec.interval > 1 ? `Every ${rec.interval} ` : 'Every ';
  if (rec.type === 'daily') return rec.interval && rec.interval > 1 ? `${interval}days` : 'Daily';
  if (rec.type === 'weekly') {
    const days = rec.daysOfWeek?.length ? ` (${rec.daysOfWeek.join(', ')})` : '';
    return `${rec.interval && rec.interval > 1 ? `${interval}weeks` : 'Weekly'}${days}`;
  }
  if (rec.type === 'monthly') return rec.interval && rec.interval > 1 ? `${interval}months` : 'Monthly';
  return `Recurring (${rec.type})`;
}

/** Format an epoch timestamp as compact human-readable local date/time (e.g. "Today 1:35 PM"). */
export function formatShortDateTime(ts?: number | null, now = Date.now()): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return '—';
  try {
    const d = new Date(ts);
    const n = new Date(now);
    const timeStr = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
    if (sameDay) return `Today ${timeStr}`;

    const tomorrow = new Date(n);
    tomorrow.setDate(n.getDate() + 1);
    const isTomorrow =
      d.getFullYear() === tomorrow.getFullYear() &&
      d.getMonth() === tomorrow.getMonth() &&
      d.getDate() === tomorrow.getDate();
    if (isTomorrow) return `Tomorrow ${timeStr}`;

    const dateStr = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    return `${dateStr}, ${timeStr}`;
  } catch {
    return '—';
  }
}

/** Format a compact relative countdown or elapsed duration (e.g. "in 14m", "in 2h 10m", "5m ago"). */
export function formatRelativeCountdown(ts?: number | null, now = Date.now()): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return '';
  const diffMs = ts - now;
  const absMin = Math.round(Math.abs(diffMs) / 60_000);
  if (absMin < 1) return diffMs >= 0 ? 'in <1m' : 'just now';
  if (absMin < 60) return diffMs >= 0 ? `in ${absMin}m` : `${absMin}m ago`;
  const hours = Math.floor(absMin / 60);
  const mins = absMin % 60;
  if (hours < 24) {
    const body = mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    return diffMs >= 0 ? `in ${body}` : `${body} ago`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  const body = remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
  return diffMs >= 0 ? `in ${body}` : `${body} ago`;
}

interface ScopeResolution {
  scopeKind: ScheduledTaskScopeKind;
  scopeKey: string;
  scopeLabel: string;
  departmentId?: string;
  departmentName?: string;
  projectId?: string;
  projectName?: string;
  teamId?: string;
  teamName?: string;
}

function buildTeamLookup(departments: OrgDepartmentNode[]): Map<string, { name: string; departmentId: string }> {
  const map = new Map<string, { name: string; departmentId: string }>();
  const walk = (deptId: string, teams: OrgDepartmentNode['teams']) => {
    for (const team of teams ?? []) {
      map.set(team.id, { name: team.name, departmentId: deptId });
      if (team.subTeams?.length) walk(deptId, team.subTeams);
    }
  };
  for (const dept of departments) {
    walk(dept.id, dept.teams);
  }
  return map;
}

function resolveScopeFromIdsOrSignals(params: {
  departmentId?: string | null;
  projectId?: string | null;
  teamId?: string | null;
  conversationId?: string;
  conversationTitle?: string;
  workspacePath?: string;
  textBlob?: string;
  departments: OrgDepartmentNode[];
  projects: OrgProject[];
  conversations: OrgConversation[];
  teamLookup: Map<string, { name: string; departmentId: string }>;
}): ScopeResolution {
  const {
    departments,
    projects,
    conversations,
    teamLookup,
    conversationId,
    conversationTitle,
    workspacePath,
    textBlob,
  } = params;

  const deptById = new Map(departments.map((d) => [d.id, d]));
  const projById = new Map(projects.map((p) => [p.id, p]));

  let deptId = params.departmentId || undefined;
  let projId = params.projectId || undefined;
  const teamId = params.teamId || undefined;

  // 1. Check OrgConversation linkage by conversationId
  if (!deptId && !projId && conversationId) {
    const conv = conversations.find((c) => c.id === conversationId || c.backendConversationId === conversationId);
    if (conv) {
      if (conv.departmentId) deptId = conv.departmentId;
      if (conv.projectId) projId = conv.projectId;
    }
  }

  // 2. Infer project/department from workspace path or embedded folder paths in instructions
  const normWs = normalizePath(workspacePath);
  const normBlob = (textBlob || '').replace(/[\\/]+/g, '/').toLowerCase();

  if (!projId) {
    // Prefer longest matching project workspace path to avoid root-folder false matches
    let bestProj: { proj: OrgProject; score: number } | null = null;
    for (const proj of projects) {
      const candidatePaths = [
        proj.workspacePath,
        ...(proj.workspacePaths ?? []),
        ...(proj.context?.workspacePaths ?? []),
      ]
        .map((p) => normalizePath(p))
        .filter((p) => p.length >= 6);

      for (const pPath of candidatePaths) {
        if (
          (normWs && (normWs === pPath || normWs.startsWith(`${pPath}/`))) ||
          (normBlob && normBlob.includes(pPath))
        ) {
          const score = pPath.length + 100;
          if (!bestProj || score > bestProj.score) bestProj = { proj, score };
        }
      }

      // Name match against title/instructions when project name is distinctive (>= 5 chars)
      const pName = proj.name.trim().toLowerCase();
      if (pName.length >= 5 && normBlob && normBlob.includes(pName)) {
        const score = pName.length;
        if (!bestProj || score > bestProj.score) bestProj = { proj, score };
      }
    }
    if (bestProj) {
      projId = bestProj.proj.id;
      if (!deptId) deptId = bestProj.proj.departmentId;
    }
  }

  if (!deptId) {
    let bestDept: { dept: OrgDepartmentNode; score: number } | null = null;
    for (const dept of departments) {
      const dPath = normalizePath(dept.workspacePath);
      if (
        dPath.length >= 6 &&
        ((normWs && (normWs === dPath || normWs.startsWith(`${dPath}/`))) || (normBlob && normBlob.includes(dPath)))
      ) {
        const score = dPath.length + 100;
        if (!bestDept || score > bestDept.score) bestDept = { dept, score };
      }
      const dName = dept.name.trim().toLowerCase();
      if (dName.length >= 5 && normBlob && normBlob.includes(dName)) {
        const score = dName.length;
        if (!bestDept || score > bestDept.score) bestDept = { dept, score };
      }
    }
    if (bestDept) {
      deptId = bestDept.dept.id;
    }
  }

  // 3. Backfill department from project or team
  const project = projId ? projById.get(projId) : undefined;
  if (project && !deptId) {
    deptId = project.departmentId;
  }
  const team = teamId ? teamLookup.get(teamId) : undefined;
  if (team && !deptId) {
    deptId = team.departmentId;
  }
  const dept = deptId ? deptById.get(deptId) : undefined;

  if (dept && project) {
    return {
      scopeKind: 'project',
      scopeKey: `dept:${dept.id}`,
      scopeLabel: `${dept.name} › ${project.name}`,
      departmentId: dept.id,
      departmentName: dept.name,
      projectId: project.id,
      projectName: project.name,
      teamId,
      teamName: team?.name,
    };
  }
  if (dept && team) {
    return {
      scopeKind: 'team',
      scopeKey: `dept:${dept.id}`,
      scopeLabel: `${dept.name} › ${team.name}`,
      departmentId: dept.id,
      departmentName: dept.name,
      teamId,
      teamName: team.name,
    };
  }
  if (dept) {
    return {
      scopeKind: 'department',
      scopeKey: `dept:${dept.id}`,
      scopeLabel: dept.name,
      departmentId: dept.id,
      departmentName: dept.name,
    };
  }
  if (project) {
    return {
      scopeKind: 'project',
      scopeKey: `proj:${project.id}`,
      scopeLabel: project.name,
      projectId: project.id,
      projectName: project.name,
    };
  }

  const title = conversationTitle?.trim();
  if (title && !title.toLowerCase().includes('global organization ceo')) {
    return {
      scopeKind: 'conversation',
      scopeKey: 'global',
      scopeLabel: title,
    };
  }

  return {
    scopeKind: 'global',
    scopeKey: 'global',
    scopeLabel: 'Global / CEO',
  };
}

function extractScriptTargets(text?: string): string[] {
  if (!text) return [];
  const matches = text.match(/[a-zA-Z0-9_.-]+\.(py|ts|js|mjs|ps1|sh|bat)/gi) ?? [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

/**
 * Detects duplicate/overlapping enabled scheduled tasks across different conversations,
 * projects, and departments so the user can enforce a single-instance rule app-wide.
 */
export function detectDuplicateScheduledTasks(items: UnifiedScheduledTaskItem[]): {
  annotated: UnifiedScheduledTaskItem[];
  duplicateCount: number;
  duplicateGroupCount: number;
} {
  const enabledItems = items.filter((it) => it.enabled && it.source !== 'job_queue');
  const groupKeyByItemId = new Map<string, string>();
  const groups = new Map<string, string[]>();

  const registerPair = (key: string, idA: string, idB: string) => {
    const existing = groups.get(key) ?? [];
    if (!existing.includes(idA)) existing.push(idA);
    if (!existing.includes(idB)) existing.push(idB);
    groups.set(key, existing);
    groupKeyByItemId.set(idA, key);
    groupKeyByItemId.set(idB, key);
  };

  for (let i = 0; i < enabledItems.length; i++) {
    const a = enabledItems[i];
    const aNormName = a.name
      .trim()
      .toLowerCase()
      .replace(/^org:\s*/i, '');
    const aTokens = new Set(normalizeTokens(aNormName));
    const aScripts = extractScriptTargets(a.instructions);

    for (let j = i + 1; j < enabledItems.length; j++) {
      const b = enabledItems[j];
      const bNormName = b.name
        .trim()
        .toLowerCase()
        .replace(/^org:\s*/i, '');
      const bTokens = new Set(normalizeTokens(bNormName));
      const bScripts = extractScriptTargets(b.instructions);

      // 1. Exact normalized title match
      if (aNormName && aNormName === bNormName) {
        registerPair(`name:${aNormName}`, a.id, b.id);
        continue;
      }

      // 2. Shared target script (e.g. youtube_uploader.py or daily_ai_news_post.py)
      const sharedScript = aScripts.find((s) => bScripts.includes(s));
      if (sharedScript) {
        registerPair(`script:${sharedScript}`, a.id, b.id);
        continue;
      }

      // 3. High token overlap (>= 70% Jaccard with at least 2 shared meaningful tokens)
      if (aTokens.size >= 2 && bTokens.size >= 2) {
        let shared = 0;
        for (const tok of aTokens) {
          if (bTokens.has(tok)) shared++;
        }
        const union = aTokens.size + bTokens.size - shared;
        if (shared >= 2 && union > 0 && shared / union >= 0.7) {
          const sig = Array.from(aTokens)
            .filter((t) => bTokens.has(t))
            .toSorted()
            .join('_');
          registerPair(`similar:${sig}`, a.id, b.id);
        }
      }
    }
  }

  let duplicateCount = 0;
  const annotated = items.map((item) => {
    const groupKey = groupKeyByItemId.get(item.id) ?? null;
    if (groupKey) duplicateCount++;
    return { ...item, duplicateGroupKey: groupKey };
  });

  return {
    annotated,
    duplicateCount,
    duplicateGroupCount: groups.size,
  };
}

function scheduledItemSortRank(it: UnifiedScheduledTaskItem): number {
  if (it.status === 'running') return 0;
  if (it.status === 'error' || it.status === 'missed') return 1;
  if (it.enabled) return 2;
  return 3;
}

/**
 * Merges App-wide Cron jobs, Organization Cron jobs, Recurring/Scheduled Org Tasks,
 * and active Job Queue items into a single deduplicated, scope-attributed view.
 */
export function buildUnifiedScheduledTasks(params: {
  appCronJobs: ICronJob[];
  orgCronJobs: OrgCronJob[];
  orgTasks: OrgTask[];
  queueJobs: OrgJobQueueItem[];
  departments: OrgDepartmentNode[];
  projects: OrgProject[];
  conversations: OrgConversation[];
  now?: number;
}): ScheduledTasksAggregation {
  const {
    appCronJobs,
    orgCronJobs,
    orgTasks,
    queueJobs,
    departments,
    projects,
    conversations,
    now = Date.now(),
  } = params;

  const teamLookup = buildTeamLookup(departments);
  const items: UnifiedScheduledTaskItem[] = [];

  // Map OrgCronJobs by backendJobId/id so linked backend crons get rich org attribution without double-counting
  const orgCronByBackendId = new Map<string, OrgCronJob>();
  for (const oc of orgCronJobs) {
    if (oc.backendJobId) orgCronByBackendId.set(oc.backendJobId, oc);
    orgCronByBackendId.set(oc.id, oc);
  }
  const consumedOrgCronIds = new Set<string>();

  // 1. App-wide Cron Jobs (from /api/cron/jobs — Global CEO, projects, departments, conversations)
  for (const job of appCronJobs) {
    const linkedOrg = orgCronByBackendId.get(job.id);
    if (linkedOrg) consumedOrgCronIds.add(linkedOrg.id);

    const sched = describeCronSchedule(job);
    const instructions = job.target?.payload?.text || linkedOrg?.taskDirective || '';
    const workspacePath = job.metadata?.agent_config?.workspace;
    const scope = resolveScopeFromIdsOrSignals({
      departmentId: linkedOrg?.departmentId,
      projectId: linkedOrg?.projectId,
      teamId: linkedOrg?.teamId,
      conversationId: job.metadata?.conversation_id,
      conversationTitle: job.metadata?.conversation_title,
      workspacePath,
      textBlob: `${job.name} ${job.description ?? ''} ${job.metadata?.conversation_title ?? ''} ${instructions}`,
      departments,
      projects,
      conversations,
      teamLookup,
    });

    let status: ScheduledTaskStatus = job.enabled ? 'active' : 'paused';
    if (job.state?.last_status === 'error') status = 'error';
    else if (job.state?.last_status === 'missed') status = 'missed';

    const nextRunAt =
      job.enabled && typeof job.state?.next_run_at_ms === 'number'
        ? job.state.next_run_at_ms
        : job.enabled && sched.expr
          ? computeNextCronRunAt(sched.expr, now)
          : undefined;

    items.push({
      id: `app_cron:${job.id}`,
      source: linkedOrg ? 'org_cron' : 'app_cron',
      rawId: job.id,
      backendJobId: job.id,
      name: job.name,
      description: job.description,
      instructions,
      enabled: job.enabled,
      status,
      scheduleLabel: sched.label,
      cronExpr: sched.expr,
      timezone: sched.tz,
      nextRunAt,
      lastRunAt: job.state?.last_run_at_ms,
      runCount: job.state?.run_count ?? 0,
      lastError: job.state?.last_error,
      agentLabel: job.metadata?.agent_config?.name || job.metadata?.agent_type,
      modelLabel: job.metadata?.agent_config?.model_id || job.metadata?.agent_config?.model?.model,
      workspacePath,
      conversationId: job.metadata?.conversation_id,
      conversationTitle: job.metadata?.conversation_title,
      ...scope,
    });
  }

  // 2. Unlinked Organization Cron Jobs (stored in Org store)
  for (const oc of orgCronJobs) {
    if (consumedOrgCronIds.has(oc.id)) continue;
    const scope = resolveScopeFromIdsOrSignals({
      departmentId: oc.departmentId,
      projectId: oc.projectId,
      teamId: oc.teamId,
      textBlob: `${oc.name} ${oc.taskDirective}`,
      departments,
      projects,
      conversations,
      teamLookup,
    });

    const nextRunAt = oc.enabled ? (oc.nextRunAt ?? computeNextCronRunAt(oc.cronExpression, now)) : undefined;
    items.push({
      id: `org_cron:${oc.id}`,
      source: 'org_cron',
      rawId: oc.id,
      backendJobId: oc.backendJobId,
      name: oc.name,
      instructions: oc.taskDirective,
      enabled: oc.enabled,
      status: oc.enabled ? 'active' : 'paused',
      scheduleLabel: oc.cronExpression,
      cronExpr: oc.cronExpression,
      nextRunAt,
      lastRunAt: oc.lastRunAt,
      ...scope,
    });
  }

  // 3. Recurring or explicitly scheduled Org Tasks (active / planned / in_progress / blocked)
  for (const task of orgTasks) {
    if (task.status === 'completed' || task.status === 'cancelled') continue;
    const hasRecurrence = Boolean(task.recurrence && task.recurrence.type !== 'none');
    const hasScheduledTime = Boolean(task.scheduledStartAt && task.scheduledStartAt > 0);
    if (!hasRecurrence && !hasScheduledTime) continue;

    const scope = resolveScopeFromIdsOrSignals({
      departmentId: task.departmentId,
      projectId: task.projectId,
      teamId: task.teamId,
      conversationId: task.conversationId ?? undefined,
      textBlob: `${task.title} ${task.description ?? ''}`,
      departments,
      projects,
      conversations,
      teamLookup,
    });

    let status: ScheduledTaskStatus = 'active';
    if (task.status === 'in_progress') status = 'running';
    else if (task.status === 'blocked') status = 'error';

    items.push({
      id: `recurring_task:${task.id}`,
      source: 'recurring_task',
      rawId: task.id,
      name: task.title,
      instructions: task.description,
      enabled: true,
      status,
      scheduleLabel: describeRecurrence(task),
      nextRunAt: task.scheduledStartAt ?? task.dueAt ?? undefined,
      lastRunAt: task.completedAt ?? task.startedAt ?? undefined,
      lastError: task.blockerReason ?? undefined,
      conversationId: task.conversationId ?? undefined,
      ...scope,
    });
  }

  // 4. Active / Failed SQLite Job Queue entries (only if not already represented as a cron job)
  const existingSourceIds = new Set(items.map((i) => i.rawId));
  for (const qj of queueJobs) {
    if (qj.status === 'completed' || qj.status === 'cancelled') continue;
    if (qj.sourceId && existingSourceIds.has(qj.sourceId)) continue;

    const scope = resolveScopeFromIdsOrSignals({
      departmentId: qj.departmentId,
      projectId: qj.projectId,
      teamId: qj.teamId,
      textBlob: `${qj.name} ${qj.directive ?? ''}`,
      departments,
      projects,
      conversations,
      teamLookup,
    });

    let status: ScheduledTaskStatus = 'queued';
    if (qj.status === 'running') status = 'running';
    else if (qj.status === 'failed' || qj.status === 'dead_letter') status = 'error';

    items.push({
      id: `job_queue:${qj.id}`,
      source: 'job_queue',
      rawId: qj.id,
      name: qj.name,
      instructions: qj.directive,
      enabled: qj.status !== 'failed' && qj.status !== 'dead_letter',
      status,
      scheduleLabel: qj.scheduledAt ? formatShortDateTime(qj.scheduledAt, now) : 'Queued job',
      nextRunAt: qj.scheduledAt,
      lastRunAt: qj.finishedAt ?? qj.startedAt ?? undefined,
      lastError: qj.lastError ?? undefined,
      ...scope,
    });
  }

  // Run app-wide duplicate detection
  const { annotated, duplicateCount, duplicateGroupCount } = detectDuplicateScheduledTasks(items);

  // Sort: errors/running first, then enabled with soonest nextRunAt, then paused
  const sortedItems = annotated.toSorted((a, b) => {
    const rDiff = scheduledItemSortRank(a) - scheduledItemSortRank(b);
    if (rDiff !== 0) return rDiff;
    const aNext = a.nextRunAt ?? Number.MAX_SAFE_INTEGER;
    const bNext = b.nextRunAt ?? Number.MAX_SAFE_INTEGER;
    if (aNext !== bNext) return aNext - bNext;
    return a.name.localeCompare(b.name);
  });

  const activeCount = sortedItems.filter((i) => i.enabled).length;
  const pausedCount = sortedItems.filter((i) => !i.enabled && i.source !== 'job_queue').length;
  const errorCount = sortedItems.filter((i) => i.status === 'error' || i.status === 'missed').length;

  const upcomingTimeline = sortedItems
    .filter((i) => i.enabled && typeof i.nextRunAt === 'number' && i.nextRunAt >= now - 60_000)
    .toSorted((a, b) => (a.nextRunAt ?? 0) - (b.nextRunAt ?? 0));

  const nextUpcoming = upcomingTimeline[0] ?? null;

  // Group counts by department / global scope
  const deptCounts = new Map<
    string,
    { key: string; label: string; departmentId?: string; count: number; activeCount: number; errorCount: number }
  >();
  for (const item of sortedItems) {
    const key = item.departmentId ? `dept:${item.departmentId}` : 'global';
    const label = item.departmentName || 'Global / CEO';
    const cur = deptCounts.get(key) ?? {
      key,
      label,
      departmentId: item.departmentId,
      count: 0,
      activeCount: 0,
      errorCount: 0,
    };
    cur.count++;
    if (item.enabled) cur.activeCount++;
    if (item.status === 'error' || item.status === 'missed') cur.errorCount++;
    deptCounts.set(key, cur);
  }

  const byDepartment = Array.from(deptCounts.values()).toSorted(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label)
  );

  return {
    items: sortedItems,
    activeCount,
    pausedCount,
    errorCount,
    duplicateCount,
    duplicateGroupCount,
    nextUpcoming,
    upcomingTimeline,
    byDepartment,
  };
}

/** Count distinct schedules, not attempts. A repeating job can finish and be due again today. */
export function dailyAutomation(params: Parameters<typeof buildUnifiedScheduledTasks>[0], dateKey: string) {
  const start = new Date(dateKey + 'T00:00:00');
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const today = (ts?: number | null) => ts != null && ts >= start.getTime() && ts < end.getTime();
  const items = buildUnifiedScheduledTasks(params).items;
  const names = new Map(items.map((item) => [item.rawId, item.name]));
  const done = new Set<string>();
  const pending = new Set<string>();
  const failed = new Set<string>();
  const aliases = new Map(
    params.orgCronJobs.map((j) => [j.id, j.backendJobId && names.has(j.backendJobId) ? j.backendJobId : j.id])
  );
  for (const job of params.appCronJobs) {
    if (!today(job.state?.last_run_at_ms)) continue;
    if (job.state.last_status === 'ok') done.add(job.id);
    else if (job.state.last_status === 'missed' || job.state.last_status === 'error') failed.add(job.id);
  }
  for (const item of items) {
    if (item.source === 'job_queue') continue;
    if (
      item.enabled &&
      (today(item.nextRunAt) ||
        item.status === 'running' ||
        (item.status === 'queued' && (item.nextRunAt ?? Infinity) < start.getTime()))
    )
      pending.add(item.rawId);
    if (
      item.source !== 'app_cron' &&
      item.source !== 'org_cron' &&
      item.status === 'error' &&
      today(item.lastRunAt ?? item.nextRunAt)
    )
      failed.add(item.rawId);
  }
  for (const task of params.orgTasks) {
    if (
      task.status === 'completed' &&
      today(task.completedAt) &&
      (task.scheduledStartAt || (task.recurrence && task.recurrence.type !== 'none'))
    ) {
      done.add(task.id);
      names.set(task.id, task.title);
    }
  }
  for (const job of params.queueJobs) {
    const id = job.sourceId ? (aliases.get(job.sourceId) ?? job.sourceId) : job.id;
    if (job.status === 'cancelled') continue;
    if (job.status === 'completed' && today(job.finishedAt)) done.add(id);
    if ((job.status === 'failed' || job.status === 'dead_letter') && today(job.finishedAt ?? job.startedAt))
      failed.add(id);
    if (
      job.status === 'running' ||
      (job.status === 'queued' && job.scheduledAt < end.getTime()) ||
      (job.status === 'retry_wait' && job.nextAttemptAt < end.getTime())
    )
      pending.add(id);
    if (!names.has(id)) names.set(id, job.name);
  }
  const titles = (ids: Set<string>) => [...ids].map((id) => names.get(id) ?? id);
  return {
    configured: items.filter((i) => i.source !== 'job_queue').map((i) => i.name),
    done: titles(done),
    pending: titles(pending),
    failed: titles(failed),
  };
}
