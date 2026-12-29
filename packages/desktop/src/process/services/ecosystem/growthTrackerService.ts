/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  buildAutomationRoiWaterfall,
  buildProfitVsHatchedCostSeries,
  calculateLaunchReadinessScore,
  calculatePaceVelocityGauge,
  type AutomationRoiWaterfall,
  type LaunchReadinessReport,
  type PaceVelocityGaugeMetrics,
  type ProfitCostMonthPoint,
} from '@/common/ecosystem';
import type {
  AutonomyPolicy,
  EcoAppLaunchCheck,
  EcoAppMetricSnapshot,
  EcoAppProduct,
  EcoContentItem,
  EcoContentStage,
  EcoLaunchCheckCategory,
  EcoSocialChannel,
  EcoSocialMetricSnapshot,
} from '@/common/ecosystem/types';
import { EcosystemRepository } from './ecosystemRepository';

const execFileAsync = promisify(execFile);

export type SocialDailyDelta = {
  baselineDateKey: string | null;
  viewsDelta: number | null;
  subscribersDelta: number | null;
  commentsDelta: number | null;
  unrepliedCommentsDelta: number | null;
};

export type SocialChannelSummary = {
  channel: EcoSocialChannel;
  latestSnapshot: EcoSocialMetricSnapshot | null;
  previousSnapshot: EcoSocialMetricSnapshot | null;
  dailyDelta: SocialDailyDelta;
  scheduledCount: number;
  publishedCount: number;
  paceGauge: PaceVelocityGaugeMetrics;
};

export type SocialGrowthSummaryPayload = {
  channels: SocialChannelSummary[];
  combinedPaceGauge: PaceVelocityGaugeMetrics;
  totalViews: number;
  totalSubscribers: number;
  totalVideosPosted: number;
  totalComments: number;
  totalUnrepliedComments: number | null;
  dailyDelta: SocialDailyDelta;
  contentItems: EcoContentItem[];
};

export type AppProductReadinessSummary = {
  product: EcoAppProduct;
  latestMetrics: EcoAppMetricSnapshot | null;
  readiness: LaunchReadinessReport;
  checks: EcoAppLaunchCheck[];
};

export type LocalGitCommitEntry = {
  sha: string;
  date: string;
  author: string;
  subject: string;
};

export type LocalGitRepoSummary = {
  available: boolean;
  repoPath: string;
  branch: string | null;
  isClean: boolean;
  dirtyCount: number;
  recentCommits: LocalGitCommitEntry[];
  reason?: string;
};

export type RoiAnalyticsPayload = {
  waterfall: AutomationRoiWaterfall;
  monthlySeries: ProfitCostMonthPoint[];
  dailySpendUsd: number;
  nightlyBudgetUsd: number;
};

function todayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export class GrowthTrackerService {
  private readonly customRepo?: EcosystemRepository;

  constructor(repo?: EcosystemRepository) {
    this.customRepo = repo;
  }

  private get repo(): EcosystemRepository {
    return this.customRepo ?? EcosystemRepository.getInstance();
  }

  // ─── YouTube & Instagram Growth + Graduated AutonomyPolicy ─────────────────

  async getSocialGrowthSummary(
    options: { windowDays?: number; monthlyTargetVideos?: number; referenceDateKey?: string } = {}
  ): Promise<SocialGrowthSummaryPayload> {
    const windowDays = Math.max(1, options.windowDays ?? 30);
    const monthlyTargetVideos = Math.max(1, options.monthlyTargetVideos ?? 12);
    const refDate = options.referenceDateKey ?? todayDateKey();
    const dayOfMonth = Math.max(1, Math.min(windowDays, Number(refDate.slice(8, 10)) || 15));

    const [channels, metrics, contentItems] = await Promise.all([
      this.repo.listSocialChannels(),
      this.repo.listSocialMetrics(undefined, windowDays),
      this.repo.listContentItems(),
    ]);

    const latestByChannel = new Map<string, EcoSocialMetricSnapshot>();
    const previousByChannel = new Map<string, EcoSocialMetricSnapshot>();
    for (const snap of metrics) {
      const latest = latestByChannel.get(snap.channelId);
      if (!latest) {
        latestByChannel.set(snap.channelId, snap);
      } else if (!previousByChannel.has(snap.channelId) && snap.dateKey !== latest.dateKey) {
        previousByChannel.set(snap.channelId, snap);
      }
    }

    let totalViews = 0;
    let totalSubscribers = 0;
    let totalVideosPosted = 0;
    let totalComments = 0;
    let unrepliedSum = 0;
    let hasUnrepliedData = false;

    let aggViewsDelta = 0;
    let hasViewsDelta = false;
    let aggSubsDelta = 0;
    let hasSubsDelta = false;
    let aggCommentsDelta = 0;
    let hasCommentsDelta = false;
    let aggUnrepliedDelta = 0;
    let hasUnrepliedDelta = false;
    let aggBaselineDateKey: string | null = null;

    const channelSummaries: SocialChannelSummary[] = channels.map((channel) => {
      const latestSnapshot = latestByChannel.get(channel.id) ?? null;
      const previousSnapshot = previousByChannel.get(channel.id) ?? null;
      const channelContent = contentItems.filter((c) => c.channelId === channel.id);
      const scheduledCount = channelContent.filter((c) => c.stage === 'scheduled').length;
      const publishedCount = channelContent.filter((c) => c.stage === 'published').length;
      const videosPosted = Math.max(latestSnapshot?.videosPosted ?? 0, publishedCount);

      totalViews += latestSnapshot?.views ?? 0;
      totalSubscribers += latestSnapshot?.subscribersTotal ?? 0;
      totalVideosPosted += videosPosted;
      totalComments += latestSnapshot?.comments ?? 0;
      if (latestSnapshot?.unrepliedComments != null) {
        unrepliedSum += latestSnapshot.unrepliedComments;
        hasUnrepliedData = true;
      }

      const viewsDelta = latestSnapshot && previousSnapshot ? latestSnapshot.views - previousSnapshot.views : null;
      const subscribersDelta =
        latestSnapshot && previousSnapshot
          ? latestSnapshot.subscribersTotal - previousSnapshot.subscribersTotal
          : latestSnapshot
            ? latestSnapshot.subscriberDelta
            : null;
      const commentsDelta =
        latestSnapshot && previousSnapshot ? latestSnapshot.comments - previousSnapshot.comments : null;
      const unrepliedCommentsDelta =
        latestSnapshot?.unrepliedComments != null && previousSnapshot?.unrepliedComments != null
          ? latestSnapshot.unrepliedComments - previousSnapshot.unrepliedComments
          : null;

      if (viewsDelta !== null) {
        aggViewsDelta += viewsDelta;
        hasViewsDelta = true;
      }
      if (subscribersDelta !== null) {
        aggSubsDelta += subscribersDelta;
        hasSubsDelta = true;
      }
      if (commentsDelta !== null) {
        aggCommentsDelta += commentsDelta;
        hasCommentsDelta = true;
      }
      if (unrepliedCommentsDelta !== null) {
        aggUnrepliedDelta += unrepliedCommentsDelta;
        hasUnrepliedDelta = true;
      }
      if (previousSnapshot?.dateKey && (!aggBaselineDateKey || previousSnapshot.dateKey > aggBaselineDateKey)) {
        aggBaselineDateKey = previousSnapshot.dateKey;
      }

      const paceGauge = calculatePaceVelocityGauge({
        current: videosPosted,
        target: monthlyTargetVideos,
        elapsedDays: dayOfMonth,
        totalDays: windowDays,
      });

      return {
        channel,
        latestSnapshot,
        previousSnapshot,
        dailyDelta: {
          baselineDateKey: previousSnapshot?.dateKey ?? null,
          viewsDelta,
          subscribersDelta,
          commentsDelta,
          unrepliedCommentsDelta,
        },
        scheduledCount,
        publishedCount,
        paceGauge,
      };
    });

    const combinedTarget = Math.max(monthlyTargetVideos, channels.length * monthlyTargetVideos);
    const combinedPaceGauge = calculatePaceVelocityGauge({
      current: totalVideosPosted,
      target: combinedTarget,
      elapsedDays: dayOfMonth,
      totalDays: windowDays,
    });

    return {
      channels: channelSummaries,
      combinedPaceGauge,
      totalViews,
      totalSubscribers,
      totalVideosPosted,
      totalComments,
      totalUnrepliedComments: hasUnrepliedData ? unrepliedSum : null,
      dailyDelta: {
        baselineDateKey: aggBaselineDateKey,
        viewsDelta: hasViewsDelta ? aggViewsDelta : null,
        subscribersDelta: hasSubsDelta ? aggSubsDelta : null,
        commentsDelta: hasCommentsDelta ? aggCommentsDelta : null,
        unrepliedCommentsDelta: hasUnrepliedDelta ? aggUnrepliedDelta : null,
      },
      contentItems,
    };
  }

  /**
   * Transitions a social channel's autonomy policy.
   * Defaults to `approval_required` initially; graduating to `auto_after_verified` requires
   * explicit account verification (`verifiedAccount === true` and `status === 'live'`).
   */
  async setChannelAutonomyPolicy(
    channelId: string,
    policy: AutonomyPolicy,
    options: { verifiedAccount?: boolean } = {}
  ): Promise<EcoSocialChannel> {
    const channels = await this.repo.listSocialChannels();
    const channel = channels.find((c) => c.id === channelId);
    if (!channel) {
      throw new Error(`Social channel "${channelId}" not found.`);
    }

    if (policy === 'auto_after_verified') {
      const isVerified = Boolean(options.verifiedAccount) && channel.status === 'live';
      if (!isVerified) {
        throw new Error(
          `Cannot enable auto_after_verified on "${channel.displayName}" until the channel is live and account verification is confirmed.`
        );
      }
    }

    return this.repo.upsertSocialChannel({
      ...channel,
      autonomyPolicy: policy,
      updatedAt: Date.now(),
    });
  }

  /**
   * Upserts a content pipeline item while enforcing its parent channel's AutonomyPolicy.
   */
  async upsertContentItemWithPolicy(
    input: Omit<EcoContentItem, 'updatedAt' | 'autonomyPolicy'> & {
      autonomyPolicy?: AutonomyPolicy;
      updatedAt?: number;
    }
  ): Promise<EcoContentItem> {
    let effectivePolicy: AutonomyPolicy = input.autonomyPolicy ?? 'approval_required';
    if (input.channelId) {
      const channels = await this.repo.listSocialChannels();
      const ch = channels.find((c) => c.id === input.channelId);
      if (ch) {
        effectivePolicy = ch.autonomyPolicy;
      }
    }

    // Never allow unverified auto-publish if stage is jumped straight to published without a publishRecordId
    const safeStage: EcoContentStage =
      input.stage === 'published' && effectivePolicy === 'approval_required' && !input.publishRecordId
        ? 'scheduled'
        : input.stage;

    return this.repo.upsertContentItem({
      ...input,
      stage: safeStage,
      autonomyPolicy: effectivePolicy,
      updatedAt: input.updatedAt ?? Date.now(),
    });
  }

  // ─── App & Website Dev Tracker + Launch-Readiness Rubric + Safe Git Reader ─

  async getAppDevSummaries(productId?: string): Promise<AppProductReadinessSummary[]> {
    const products = await this.repo.listAppProducts();
    const filtered = productId ? products.filter((p) => p.id === productId || p.appId === productId) : products;

    const results: AppProductReadinessSummary[] = [];
    for (const product of filtered) {
      const [metrics, checks] = await Promise.all([
        this.repo.listAppMetrics(product.id),
        this.repo.listAppLaunchChecks(product.id),
      ]);
      results.push({
        product,
        latestMetrics: metrics[0] ?? null,
        readiness: calculateLaunchReadinessScore(checks),
        checks,
      });
    }
    return results;
  }

  async recordLaunchCheck(input: {
    id?: string;
    productId: string;
    category: EcoLaunchCheckCategory;
    label: string;
    weight?: number;
    completed: boolean;
    evidenceUrl?: string | null;
  }): Promise<{ check: EcoAppLaunchCheck; readiness: LaunchReadinessReport }> {
    const check = await this.repo.upsertAppLaunchCheck({
      id:
        input.id ?? `lc-${input.productId}-${input.category}-${input.label.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      productId: input.productId,
      category: input.category,
      label: input.label,
      weight: Math.max(1, input.weight ?? 1),
      completed: input.completed,
      evidenceUrl: input.evidenceUrl ?? null,
    });
    const allChecks = await this.repo.listAppLaunchChecks(input.productId);
    return {
      check,
      readiness: calculateLaunchReadinessScore(allChecks),
    };
  }

  /**
   * Safe read-only local Git repository inspector (no shell execution, 5s timeout).
   * Used by App & Website Dev tracker to display recent features/commits and branch health.
   */
  async readLocalGitRepoSummary(repoPath: string, limit = 10): Promise<LocalGitRepoSummary> {
    const resolved = path.resolve(repoPath);
    if (!fs.existsSync(resolved) || !fs.existsSync(path.join(resolved, '.git'))) {
      return {
        available: false,
        repoPath: resolved,
        branch: null,
        isClean: true,
        dirtyCount: 0,
        recentCommits: [],
        reason: 'Directory does not exist or is not a Git repository.',
      };
    }

    const safeLimit = Math.max(1, Math.min(25, Math.round(limit)));
    try {
      const [branchOut, statusOut, logOut] = await Promise.all([
        execFileAsync('git', ['-C', resolved, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 5000 }),
        execFileAsync('git', ['-C', resolved, 'status', '--porcelain'], { timeout: 5000 }),
        execFileAsync(
          'git',
          ['-C', resolved, 'log', `-n`, String(safeLimit), '--pretty=format:%h%x1f%ad%x1f%an%x1f%s', '--date=short'],
          { timeout: 5000 }
        ),
      ]);

      const branch = branchOut.stdout.trim() || null;
      const dirtyLines = statusOut.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const recentCommits: LocalGitCommitEntry[] = logOut.stdout
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          const [sha = '', date = '', author = '', subject = ''] = line.split('\x1f');
          return { sha, date, author, subject };
        });

      return {
        available: true,
        repoPath: resolved,
        branch,
        isClean: dirtyLines.length === 0,
        dirtyCount: dirtyLines.length,
        recentCommits,
      };
    } catch (err) {
      return {
        available: false,
        repoPath: resolved,
        branch: null,
        isClean: true,
        dirtyCount: 0,
        recentCommits: [],
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // ─── 30-Day Automation ROI Waterfall & Solid Profit vs. Hatched Cost ───────

  async getRoiAnalytics(
    options: { windowDays?: number; months?: 3 | 6 | 12; referenceDateKey?: string } = {}
  ): Promise<RoiAnalyticsPayload> {
    const windowDays = options.windowDays ?? 30;
    const months = options.months ?? 6;
    const referenceDateKey = options.referenceDateKey ?? todayDateKey();

    const [roiEntries, dailySpendUsd, budgets] = await Promise.all([
      this.repo.listRoiEntries(),
      this.repo.getDailySpendUsd(),
      this.repo.getBudgets(),
    ]);

    const nightlyBudgetUsd = budgets.find((b) => b.scopeType === 'nightly' && b.enabled)?.amountUsd ?? 5.0;

    // Query SQLite usage_ledger grouped by date and month
    const db = await this.repo.getDriver();
    const aiCostEntries: Array<{ dateKey: string; costUsd: number }> = [];
    const aiCostByMonth: Record<string, number> = {};

    const hasUsageTable = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'usage_ledger' LIMIT 1").get()
    );
    if (hasUsageTable) {
      const rows = db
        .prepare(
          `SELECT created_at, estimated_cost
           FROM usage_ledger
           WHERE estimated_cost IS NOT NULL AND estimated_cost > 0
           ORDER BY created_at DESC
           LIMIT 2000`
        )
        .all() as Array<{ created_at: number; estimated_cost: number }>;

      const byDate = new Map<string, number>();
      for (const row of rows) {
        const dk = new Date(Number(row.created_at)).toISOString().slice(0, 10);
        const mk = dk.slice(0, 7);
        const cost = Number(row.estimated_cost) || 0;
        byDate.set(dk, (byDate.get(dk) ?? 0) + cost);
        aiCostByMonth[mk] = Number(((aiCostByMonth[mk] ?? 0) + cost).toFixed(4));
      }
      for (const [dateKey, costUsd] of byDate.entries()) {
        aiCostEntries.push({ dateKey, costUsd: Number(costUsd.toFixed(4)) });
      }
    }

    const waterfall = buildAutomationRoiWaterfall(roiEntries, aiCostEntries, {
      windowDays,
      referenceDateKey,
    });
    const monthlySeries = buildProfitVsHatchedCostSeries(roiEntries, aiCostByMonth, {
      months,
      referenceDateKey,
    });

    return {
      waterfall,
      monthlySeries,
      dailySpendUsd,
      nightlyBudgetUsd,
    };
  }
}

export const growthTrackerService = new GrowthTrackerService();
