/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * One definition of the Organization task tree, shared by the services that
 * walk it (cancellation, concurrency limits).
 *
 * The tree is stored as downward edges only: a task lists its prerequisites in
 * `depends_on_task_ids` and a generated occurrence points back at its series
 * through `recurrence_parent_id`. A dispatch records a second, equally durable
 * edge — the directive chain a run leaves behind — which holds even when the
 * commissioned task never declared a dependency. Membership is therefore the
 * connected component — the task's ancestors, their ancestors, and everything
 * hanging off any of them, along declared and dispatched edges alike — and
 * every walk is cycle-safe, because nothing in storage proves the edges are
 * acyclic.
 */

import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';

export const DEFAULT_TREE_CONCURRENCY = 3;
/** Operator override (a count) for how many tasks of one tree may run at once. */
export const TREE_CONCURRENCY_KEY = 'aionui:org-tree-concurrency';

/** Tasks that hang off `taskId`: dependents (whole JSON elements) and its occurrences. */
export function dependentIds(db: ISqliteDriver, taskId: string): string[] {
  return (
    db
      .prepare(`
      SELECT id FROM org_tasks t
      WHERE t.recurrence_parent_id = ?
         OR (
           json_valid(t.depends_on_task_ids)
           AND EXISTS (SELECT 1 FROM json_each(t.depends_on_task_ids) je WHERE je.value = ?)
         )
    `)
      .all(taskId, taskId) as { id: string }[]
  ).map((row) => row.id);
}

/**
 * Tasks commissioned by `taskId`: the tasks whose dispatch descends from its
 * directive. Unlike the declared dependency list, this edge is written by the
 * dispatch itself, so it holds even when the spawned task never declared a
 * dependency. The walk follows the directive chain, not just one hop, because a
 * dispatch may pass through a delegation that is not a task; it reports only
 * directives storage really holds a task for, so a run that never was a task (a
 * cron tick, a plain delegation) contributes no id. Cycles terminate because
 * `UNION` never visits a directive twice.
 */
export function lineageChildIds(db: ISqliteDriver, taskId: string): string[] {
  return (
    db
      .prepare(`
      WITH RECURSIVE dispatch(directive_id) AS (
        SELECT COALESCE(
          (SELECT directive_id FROM org_run_state WHERE idempotency_key = ? LIMIT 1),
          ?
        )
        UNION
        SELECT child.directive_id FROM org_directives child
          JOIN dispatch ON child.parent_directive_id = dispatch.directive_id
      )
      SELECT DISTINCT runs.idempotency_key AS id
      FROM dispatch
      JOIN org_run_state runs ON runs.directive_id = dispatch.directive_id
      WHERE runs.idempotency_key IS NOT NULL
        AND runs.idempotency_key <> ?
        AND EXISTS (SELECT 1 FROM org_tasks t WHERE t.id = runs.idempotency_key)
    `)
      .all(taskId, taskId, taskId) as { id: string }[]
  ).map((row) => row.id);
}

/**
 * Tasks whose dispatch commissioned `taskId`: the tasks that ran its directive's
 * ancestors, transitively. The same durable dispatch edge as `lineageChildIds`,
 * read in the other direction, so admission charges a task against the
 * commissioner it never declared a dependency on. Like the downward walk, it
 * crosses delegations that are not tasks and reports only directives storage
 * really holds a task for.
 */
export function lineageParentIds(db: ISqliteDriver, taskId: string): string[] {
  return (
    db
      .prepare(`
      WITH RECURSIVE dispatch(directive_id) AS (
        SELECT COALESCE(
          (SELECT directive_id FROM org_run_state WHERE idempotency_key = ? LIMIT 1),
          ?
        )
        UNION
        SELECT parent.parent_directive_id FROM org_directives parent
          JOIN dispatch ON parent.directive_id = dispatch.directive_id
        WHERE parent.parent_directive_id IS NOT NULL
      )
      SELECT DISTINCT runs.idempotency_key AS id
      FROM dispatch
      JOIN org_run_state runs ON runs.directive_id = dispatch.directive_id
      WHERE runs.idempotency_key IS NOT NULL
        AND runs.idempotency_key <> ?
        AND EXISTS (SELECT 1 FROM org_tasks t WHERE t.id = runs.idempotency_key)
    `)
      .all(taskId, taskId, taskId) as { id: string }[]
  ).map((row) => row.id);
}

/** Tasks `taskId` hangs off: the prerequisites it lists and its recurrence series. */
function parentIds(db: ISqliteDriver, taskId: string): string[] {
  const row = db
    .prepare('SELECT depends_on_task_ids AS dependencies, recurrence_parent_id AS series FROM org_tasks WHERE id = ?')
    .get(taskId) as { dependencies: string | null; series: string | null } | undefined;
  if (!row) return [];
  const parents: string[] = [];
  try {
    const dependencies: unknown = JSON.parse(row.dependencies ?? '[]');
    if (Array.isArray(dependencies)) {
      for (const dependency of dependencies) {
        if (typeof dependency === 'string' && dependency) parents.push(dependency);
      }
    }
  } catch {
    // An edge that cannot be read proves no neighbour, so the task stays alone in its tree.
  }
  if (row.series) parents.push(row.series);
  return parents;
}

/**
 * Every task in the same tree as `taskId`, including `taskId` itself. The edges
 * are one-directional in storage, so the walk has to close the component: the
 * parents of a task found by walking down (an occurrence reached through its
 * series, say) belong to the tree just as much as its children do. Dispatch
 * lineage is walked both ways too, so work a task commissioned is charged to
 * the same tree even though no dependency was ever declared.
 */
export function taskTreeMemberIds(db: ISqliteDriver, taskId: string): string[] {
  const members = new Set<string>([taskId]);
  const frontier = [taskId];
  while (frontier.length > 0) {
    const current = frontier.shift() as string;
    for (const neighbour of [
      ...parentIds(db, current),
      ...dependentIds(db, current),
      ...lineageParentIds(db, current),
      ...lineageChildIds(db, current),
    ]) {
      if (members.has(neighbour)) continue;
      members.add(neighbour);
      frontier.push(neighbour);
    }
  }
  return [...members];
}

/** Running tasks of the task's tree, across every team the tree spans. */
export function countRunningInTree(db: ISqliteDriver, taskId: string): number {
  const ids = JSON.stringify(taskTreeMemberIds(db, taskId));
  const row = db
    .prepare(`
    SELECT COUNT(*) AS total FROM org_tasks
    WHERE run_state = 'running' AND id IN (SELECT value FROM json_each(?))
  `)
    .get(ids) as { total: number } | undefined;
  return row?.total ?? 0;
}

/** How many tasks of one tree may run at once, from the operator override or the default. */
export function readTreeConcurrency(db: ISqliteDriver): number {
  const row = db.prepare('SELECT value FROM org_state WHERE key = ?').get(TREE_CONCURRENCY_KEY) as
    | { value: string }
    | undefined;
  const configured = Number(row?.value);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : DEFAULT_TREE_CONCURRENCY;
}

/** Whether the task's tree has room for one more running task. */
export function hasTreeCapacity(db: ISqliteDriver, taskId: string): boolean {
  return countRunningInTree(db, taskId) < readTreeConcurrency(db);
}
