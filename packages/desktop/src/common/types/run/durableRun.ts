/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Durable Run read model — shared contract for the Runs inbox.
 *
 * Projects org runs (and later ordinary conversations, scheduled runs) into
 * a single read shape. Write paths stay with the owning subsystem
 * (orgRunManager, cron, ACP). This module owns only the projection.
 */

export type DurableRunSource = 'org' | 'conversation' | 'scheduled' | 'team';

export type DurableRunStatus = 'queued' | 'running' | 'waiting' | 'interrupted' | 'completed' | 'failed' | 'cancelled';

export type DurableRun = {
  runId: string;
  source: DurableRunSource;
  status: DurableRunStatus;
  /** Short human label (directive text, conversation title, …). */
  label: string;
  /** Id of the owning project/team/conversation when known. */
  parentId: string | null;
  startedAt: number;
  updatedAt: number;
  completedAt: number | null;
  /** True when the run was recovered after a crash (status `interrupted`). */
  recovered: boolean;
  /** Backend turn anchor required by conversation cancellation. */
  turnId?: string;
  projectId?: string;
  /** Delegation depth within an org tree (0 = root). Org runs only. */
  depth?: number;
  /** Parent *run* id in a delegation tree, when the parent row is known. */
  parentRunId?: string;
  /** Target node (agent) of an org directive. */
  targetNodeId?: string;
  /** Pending brokered permission snapshot when the run is waiting on approval. */
  pendingPermission?: { tool: string; description: string };
  /** Milestone names from an approved plan associated with the run, when derivable. */
  planSummary?: string[];
};

/** Map org run status to the shared status union. Unknown statuses fail closed. */
export function mapOrgRunStatus(status: string): DurableRunStatus {
  switch (status) {
    case 'running':
      return 'running';
    case 'queued':
      return 'queued';
    case 'interrupted':
      return 'interrupted';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'interrupted';
  }
}

type OrgRunLike = {
  runId: string;
  directiveId: string;
  directive: string;
  status: string;
  projectId?: string;
  teamId?: string;
  departmentId?: string;
  targetNodeId?: string;
  depth?: number;
  parentDirectiveId?: string;
  pendingPermission?: { tool: string; description: string };
  planSummary?: readonly string[];
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  recovered: number;
};

/** Project an org run row into the shared read model. */
export function projectOrgRun(row: OrgRunLike): DurableRun {
  const pendingTool = row.pendingPermission?.tool.trim() ?? '';
  const pendingDescription = row.pendingPermission?.description.trim() ?? '';
  const pendingPermission =
    pendingTool || pendingDescription ? { tool: pendingTool, description: pendingDescription } : undefined;
  const planSummary = row.planSummary?.map((name) => name.trim()).filter(Boolean);
  return {
    runId: row.runId,
    source: 'org',
    status: mapOrgRunStatus(row.status),
    label: row.directive,
    projectId: row.projectId,
    parentId: row.projectId ?? row.teamId ?? row.departmentId ?? null,
    startedAt: row.startedAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt ?? null,
    recovered: row.recovered === 1,
    depth: row.depth,
    targetNodeId: row.targetNodeId,
    parentRunId: row.parentDirectiveId ? `run-${row.parentDirectiveId}` : undefined,
    ...(pendingPermission ? { pendingPermission } : {}),
    ...(planSummary && planSummary.length > 0 ? { planSummary } : {}),
  };
}

export type ConversationRunLike = Pick<
  import('@/common/config/storage').TChatConversation,
  'id' | 'name' | 'created_at' | 'modified_at' | 'status' | 'runtime'
>;

/** Project a conversation without claiming recovery or retry support it lacks. */
export function projectConversationRun(conversation: ConversationRunLike): DurableRun | null {
  const { runtime, status } = conversation;
  const runStatus: DurableRunStatus | null =
    runtime?.state === 'waiting_confirmation'
      ? 'waiting'
      : (runtime?.is_processing ?? status === 'running')
        ? 'running'
        : status === 'finished'
          ? 'completed'
          : null;
  if (!runStatus) return null;
  return {
    runId: conversation.id,
    source: 'conversation',
    status: runStatus,
    label: conversation.name,
    parentId: conversation.id,
    startedAt: conversation.created_at,
    updatedAt: conversation.modified_at,
    completedAt: runStatus === 'completed' ? conversation.modified_at : null,
    recovered: false,
    turnId: runtime?.turn_id ?? undefined,
  };
}

export function isRunActionable(run: DurableRun): boolean {
  return run.status === 'waiting' || run.status === 'interrupted' || run.status === 'failed';
}

/** True for runs still consuming resources. */
export function isRunActive(run: DurableRun): boolean {
  return run.status === 'running' || run.status === 'queued';
}

export type RunTreeNode = {
  run: DurableRun;
  /** 0 = root run (no known parent). */
  level: number;
  children: RunTreeNode[];
};

/**
 * Build delegation trees from parent links. Orphans (parent not in the set)
 * become roots. Siblings keep inbox order. Pure read-model shaping.
 */
export function buildRunTree(runs: readonly DurableRun[]): RunTreeNode[] {
  const byId = new Map<string, RunTreeNode>();
  for (const run of runs) byId.set(run.runId, { run, level: 0, children: [] });
  const roots: RunTreeNode[] = [];
  for (const node of byId.values()) {
    const parent = node.run.parentRunId ? byId.get(node.run.parentRunId) : undefined;
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  const assign = (node: RunTreeNode, level: number): void => {
    node.level = level;
    for (const child of node.children) assign(child, level + 1);
  };
  for (const root of roots) assign(root, 0);
  return roots;
}

/** Sort most-recently-updated first; actionable runs surface above completed. */
export function sortRunsForInbox(runs: readonly DurableRun[]): DurableRun[] {
  return [...runs].toSorted((a, b) => {
    const aAction = isRunActionable(a) ? 0 : 1;
    const bAction = isRunActionable(b) ? 0 : 1;
    if (aAction !== bAction) return aAction - bAction;
    return b.updatedAt - a.updatedAt;
  });
}
