/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Replayable org run history & timeline.
 *
 * Builds a chronological timeline from durable org run state (orgRunManager) and
 * the cost ledger (costLedgerStore). Each run/task becomes a timeline entry with
 * who/what/when/tools/cost/result. Supports export to JSON and Markdown so runs
 * can be reviewed, audited and shared.
 *
 * The run manager is injected so the service is unit-testable under Node without
 * a real SQLite file.
 */
import type { OrgRunManager, OrgRunStatus } from './orgRunManager';
import { getLedgerEntries } from '@/common/costs/costLedgerStore';
import { createLogger } from '@/common/utils/logger';

const logger = createLogger('orgTimelineService');

export type TimelineEventType =
  | 'run_started'
  | 'run_completed'
  | 'run_failed'
  | 'run_paused'
  | 'run_interrupted'
  | 'run_resumed'
  | 'budget_warning'
  | 'budget_paused'
  | 'tool_call'
  | 'directive_completed'
  | 'directive_failed';

export interface TimelineEntry {
  id: string;
  runId: string;
  directiveId?: string;
  timestamp: number;
  type: TimelineEventType;
  actor: string;
  summary: string;
  cost?: number;
  status: OrgRunStatus;
}

export interface TimelineParams {
  projectId?: string;
  departmentId?: string;
  teamId?: string;
  status?: OrgRunStatus;
  limit?: number;
}

export class OrgTimelineService {
  constructor(private readonly runManager: OrgRunManager) {}

  /** Full org timeline, newest first, optionally filtered. */
  async getTimeline(params: TimelineParams = {}): Promise<TimelineEntry[]> {
    const directives = await this.runManager.listDirectives(params.limit ?? 200);
    const entries: TimelineEntry[] = [];

    for (const dir of directives) {
      const run = await this.runManager.getRunByDirectiveId(dir.directiveId);
      if (!run) continue;
      if (params.projectId && run.projectId !== params.projectId) continue;
      if (params.departmentId && run.departmentId !== params.departmentId) continue;
      if (params.teamId && run.teamId !== params.teamId) continue;
      if (params.status && run.status !== params.status) continue;

      entries.push({
        id: `tl:${dir.directiveId}:started`,
        runId: run.runId,
        directiveId: dir.directiveId,
        timestamp: run.startedAt,
        type: this.runEventType(run.status),
        actor: dir.fromNodeId,
        summary: dir.directive,
        status: run.status,
      });

      // Completion / failure / interruption entry.
      if (run.status === 'completed') {
        entries.push({
          id: `tl:${run.runId}:completed`,
          runId: run.runId,
          directiveId: dir.directiveId,
          timestamp: run.completedAt ?? run.updatedAt,
          type: 'run_completed',
          actor: dir.toNodeId,
          summary: run.resultPayload ? String(run.resultPayload) : 'Run completed.',
          status: run.status,
        });
      } else if (run.status === 'failed') {
        entries.push({
          id: `tl:${run.runId}:failed`,
          runId: run.runId,
          directiveId: dir.directiveId,
          timestamp: run.completedAt ?? run.updatedAt,
          type: 'run_failed',
          actor: dir.toNodeId,
          summary: run.resultPayload ? String(run.resultPayload) : 'Run failed.',
          status: run.status,
        });
      } else if (run.status === 'interrupted') {
        entries.push({
          id: `tl:${run.runId}:interrupted`,
          runId: run.runId,
          directiveId: dir.directiveId,
          timestamp: run.updatedAt,
          type: 'run_interrupted',
          actor: dir.toNodeId,
          summary: 'Run interrupted (crash recovery); resumable.',
          status: run.status,
        });
      }

      // Tool-call / cost entries from the ledger.
      try {
        const ledger = getLedgerEntries(run.runId);
        for (const e of ledger) {
          entries.push({
            id: `tl:${e.id}`,
            runId: run.runId,
            directiveId: dir.directiveId,
            timestamp: e.created_at,
            type: 'tool_call',
            actor: e.agent_role,
            summary: `${e.provider}/${e.model}`,
            cost: e.estimated_cost ?? null,
            status: run.status,
          });
        }
      } catch (err) {
        logger.error('[orgTimelineService] ledger read failed for run', run.runId, err);
      }
    }

    return entries.toSorted((a, b) => b.timestamp - a.timestamp);
  }

  /** Timeline for a single run/task (replayable view). */
  async getRunTimeline(runId: string): Promise<TimelineEntry[]> {
    const all = await this.getTimeline({});
    return all.filter((e) => e.runId === runId).toSorted((a, b) => a.timestamp - b.timestamp);
  }

  /** Export timeline as JSON. */
  exportToJSON(entries: TimelineEntry[]): string {
    return JSON.stringify(
      {
        exportedAt: Date.now(),
        count: entries.length,
        entries,
      },
      null,
      2
    );
  }

  /** Export timeline as Markdown. */
  exportToMarkdown(entries: TimelineEntry[]): string {
    const lines: string[] = [];
    lines.push('# Org Run Timeline');
    lines.push(`Generated: ${new Date().toISOString()}`);
    lines.push(`Total entries: ${entries.length}\n`);

    for (const e of entries) {
      const time = new Date(e.timestamp).toISOString();
      const cost = e.cost !== undefined ? ` (cost: ${e.cost})` : '';
      lines.push(`## ${e.type} — ${time}`);
      lines.push(`- Run: ${e.runId}`);
      if (e.directiveId) lines.push(`- Directive: ${e.directiveId}`);
      lines.push(`- Actor: ${e.actor}`);
      lines.push(`- Status: ${e.status}`);
      lines.push(`- Summary: ${e.summary}${cost}`);
      lines.push('');
    }

    return lines.join('\n');
  }

  private runEventType(status: OrgRunStatus): TimelineEventType {
    switch (status) {
      case 'completed':
        return 'run_completed';
      case 'failed':
        return 'run_failed';
      case 'interrupted':
        return 'run_interrupted';
      case 'queued':
        return 'run_started';
      default:
        return 'run_started';
    }
  }
}
