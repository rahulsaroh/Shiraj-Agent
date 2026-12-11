/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Today Digest: org-aware summary of what each department did today, spend,
 * blocked items and pending approvals. Produces markdown content suitable for
 * delivery to a channel (in-app, Telegram, Slack, Discord) and can be scheduled
 * via the org scheduler.
 *
 * Dependencies are injected so the service is unit-testable under Node.
 */
import type { OrgRunManager } from './orgRunManager';
import type { OrgNotificationCenter } from './orgNotificationCenter';
import { getSpendForOrg, getSpendForRun } from '@/common/costs/costLedgerStore';

export interface DeptDigest {
  departmentId: string;
  departmentName: string;
  runs: number;
  completed: number;
  failed: number;
  paused: number;
  spend: number;
}

export interface BlockedItem {
  id: string;
  type: 'run' | 'approval' | 'budget';
  departmentId?: string;
  runId?: string;
  reason: string;
}

export interface TodayDigest {
  date: string;
  orgId: string;
  generatedAt: number;
  totalSpend: number;
  departments: DeptDigest[];
  blockedItems: BlockedItem[];
  pendingApprovals: number;
  summary: string;
}

export interface TodayDigestDeps {
  runManager: OrgRunManager;
  notificationCenter?: OrgNotificationCenter;
  /** departmentId -> display name */
  departmentNames?: Record<string, string>;
}

function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export class OrgTodayDigestService {
  private readonly runManager: OrgRunManager;
  private readonly notificationCenter?: OrgNotificationCenter;
  private readonly departmentNames: Record<string, string>;

  constructor(deps: TodayDigestDeps) {
    this.runManager = deps.runManager;
    this.notificationCenter = deps.notificationCenter;
    this.departmentNames = deps.departmentNames ?? {};
  }

  /** Generate today's org digest. */
  async generateTodayDigest(orgId: string): Promise<TodayDigest> {
    const today = startOfDay(Date.now());
    const date = new Date(today).toISOString().slice(0, 10);

    const directives = await this.runManager.listDirectives(500);
    const deptMap = new Map<string, DeptDigest>();
    const blockedItems: BlockedItem[] = [];
    let totalSpend = 0;

    const orgSpend = getSpendForOrg().totalSpend;
    totalSpend = orgSpend;

    for (const dir of directives) {
      const run = await this.runManager.getRunByDirectiveId(dir.directiveId);
      if (!run) continue;
      if (run.startedAt < today) continue;
      if (run.departmentId && !deptMap.has(run.departmentId)) {
        deptMap.set(run.departmentId, {
          departmentId: run.departmentId,
          departmentName: this.departmentNames[run.departmentId] ?? run.departmentId,
          runs: 0,
          completed: 0,
          failed: 0,
          paused: 0,
          spend: 0,
        });
      }
      const dept = run.departmentId ? deptMap.get(run.departmentId) : null;
      if (dept) {
        dept.runs += 1;
        if (run.status === 'completed') dept.completed += 1;
        else if (run.status === 'failed') dept.failed += 1;
      }

      const spend = getSpendForRun(run.runId).totalSpend;
      if (dept) dept.spend += spend;

      // Blocked items.
      if (run.status === 'failed') {
        blockedItems.push({
          id: `blocked:run:${run.runId}`,
          type: 'run',
          departmentId: run.departmentId,
          runId: run.runId,
          reason: run.resultPayload ? String(run.resultPayload) : 'Run failed.',
        });
      } else if (run.status === 'interrupted') {
        blockedItems.push({
          id: `blocked:run:${run.runId}`,
          type: 'budget',
          departmentId: run.departmentId,
          runId: run.runId,
          reason: 'Run interrupted (crash recovery); resumable.',
        });
      }
    }

    // Pending approvals: unread in-app approval_requested notifications.
    let pendingApprovals = 0;
    if (this.notificationCenter) {
      pendingApprovals = this.notificationCenter.getInApp(true).filter((n) => n.event === 'approval_requested').length;
    }

    const departments = Array.from(deptMap.values()).toSorted((a, b) => b.spend - a.spend);
    const totalRuns = departments.reduce((s, d) => s + d.runs, 0);
    const totalCompleted = departments.reduce((s, d) => s + d.completed, 0);
    const totalFailed = departments.reduce((s, d) => s + d.failed, 0);

    const summary =
      `${totalRuns} run(s) today (${totalCompleted} completed, ${totalFailed} failed) ` +
      `across ${departments.length} department(s); total spend ${totalSpend}; ` +
      `${blockedItems.length} blocked item(s); ${pendingApprovals} pending approval(s).`;

    return {
      date,
      orgId,
      generatedAt: Date.now(),
      totalSpend,
      departments,
      blockedItems,
      pendingApprovals,
      summary,
    };
  }

  /** Render the digest as Markdown. */
  renderMarkdown(digest: TodayDigest): string {
    const lines: string[] = [];
    lines.push(`# Today Digest — ${digest.date}`);
    lines.push(`Org: ${digest.orgId}`);
    lines.push(`Generated: ${new Date(digest.generatedAt).toISOString()}\n`);
    lines.push(`## Summary`);
    lines.push(digest.summary);
    lines.push(`\n## Departments`);
    if (digest.departments.length === 0) lines.push('No department activity today.');
    for (const d of digest.departments) {
      lines.push(
        `- **${d.departmentName}**: ${d.runs} run(s) (${d.completed} done, ${d.failed} failed, ${d.paused} paused), spend ${d.spend}`
      );
    }
    lines.push(`\n## Blocked Items`);
    if (digest.blockedItems.length === 0) lines.push('None.');
    for (const b of digest.blockedItems) {
      lines.push(`- ${b.type} ${b.runId ?? b.id}: ${b.reason}` + (b.departmentId ? ` (${b.departmentId})` : ''));
    }
    lines.push(`\n## Pending Approvals`);
    lines.push(digest.pendingApprovals > 0 ? `${digest.pendingApprovals} approval(s) awaiting action.` : 'None.');
    return lines.join('\n');
  }
}
