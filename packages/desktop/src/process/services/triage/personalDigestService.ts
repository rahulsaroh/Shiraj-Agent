/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { buildAccountDailyRollup, composeDailyPersonalDigest } from '@/common/triage/triageDigestRules';
import type { EcoAccountDailyRollup, EcoDailyPersonalDigest, PersonalDigestHealthSummary } from '@/common/triage/types';
import { EcosystemRepository } from '../ecosystem/ecosystemRepository';
import type { OrgNotificationCenter } from '../org/orgNotificationCenter';
import { orgRunNotificationCenter } from '../org/orgRunNotificationService';
import { TriageClassifierService } from './triageClassifierService';
import { TriageRepository } from './triageRepository';

const RAW_INBOX_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function todayDateKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/**
 * Unified Personal Digest Builder (Phase 3).
 *
 * - Runs optional 2-stage classification on pending inbox events.
 * - Aggregates per-account daily rollups (`eco_account_daily_rollups`) across ALL enabled
 *   connected accounts (Mail, IG/FB API, AND `web_notification_mirror` Social Browser accounts).
 * - Fuses health/steps/habits from `EcosystemRepository` into `eco_daily_personal_digest`.
 * - Dispatches idempotent daily notification to `OrgNotificationCenter` once per day.
 */
export class PersonalDigestService {
  private static instance: PersonalDigestService | null = null;
  private readonly triageRepo: TriageRepository;
  private readonly ecoRepo: EcosystemRepository;
  private readonly classifier: TriageClassifierService;
  private readonly notificationCenter?: OrgNotificationCenter;

  constructor(options?: {
    triageRepo?: TriageRepository;
    ecoRepo?: EcosystemRepository;
    classifier?: TriageClassifierService;
    notificationCenter?: OrgNotificationCenter | null;
  }) {
    this.triageRepo = options?.triageRepo ?? TriageRepository.getInstance();
    this.ecoRepo = options?.ecoRepo ?? EcosystemRepository.getInstance();
    this.classifier = options?.classifier ?? TriageClassifierService.getInstance();
    this.notificationCenter =
      options?.notificationCenter === undefined ? orgRunNotificationCenter : (options.notificationCenter ?? undefined);
  }

  public static getInstance(): PersonalDigestService {
    if (!PersonalDigestService.instance) {
      PersonalDigestService.instance = new PersonalDigestService();
    }
    return PersonalDigestService.instance;
  }

  public async getCachedDailyDigest(dateKey: string = todayDateKey()): Promise<EcoDailyPersonalDigest | null> {
    return this.triageRepo.getDailyPersonalDigest(dateKey);
  }

  public async buildAndSaveDailyDigest(options?: {
    dateKey?: string;
    runClassifier?: boolean;
    notifyIfFirstPush?: boolean;
    pruneOldEvents?: boolean;
    nowMs?: number;
  }): Promise<EcoDailyPersonalDigest> {
    const nowMs = options?.nowMs ?? Date.now();
    const dateKey = options?.dateKey?.trim().slice(0, 10) || todayDateKey(nowMs);
    let triageCostUsd = 0;

    if (options?.runClassifier !== false) {
      const clsRes = await this.classifier.classifyPendingEvents({ dateKey, nowMs });
      triageCostUsd = clsRes.estimatedCostUsd;
    }

    const [accounts, dayEvents, outboxItems, healthLog, stepsRow, habits, habitLogs, existingDigest] =
      await Promise.all([
        this.triageRepo.listConnectedAccounts({ enabledOnly: true }),
        this.triageRepo.listInboxEvents({ dateKey, limit: 1000 }),
        this.triageRepo.listReplyOutbox({ limit: 500 }),
        this.ecoRepo.getHealthDailyLog(dateKey),
        this.ecoRepo.getStepsDaily(dateKey),
        this.ecoRepo.listHabits(false),
        this.ecoRepo.listHabitLogs({ fromDate: dateKey, toDate: dateKey }),
        this.triageRepo.getDailyPersonalDigest(dateKey),
      ]);

    const eventsByAccount = new Map<string, typeof dayEvents>();
    for (const ev of dayEvents) {
      const list = eventsByAccount.get(ev.accountId) ?? [];
      list.push(ev);
      eventsByAccount.set(ev.accountId, list);
    }

    const dateFilteredOutbox = outboxItems.filter((ob) => {
      if (ob.status === 'pending_approval') return true;
      const refTs = ob.sentAt ?? ob.updatedAt ?? ob.createdAt;
      return todayDateKey(refTs) === dateKey;
    });

    const rollups: EcoAccountDailyRollup[] = [];
    for (const acct of accounts) {
      if (acct.domain === 'health') continue;
      const acctEvents = eventsByAccount.get(acct.id) ?? [];
      const rollup = buildAccountDailyRollup({
        dateKey,
        account: acct,
        events: acctEvents,
        outboxItems: dateFilteredOutbox,
        nowMs,
      });
      await this.triageRepo.upsertAccountDailyRollup(rollup);
      rollups.push(rollup);
    }

    const steps = stepsRow?.steps ?? healthLog?.steps ?? 0;
    const stepsGoal = stepsRow?.goalSteps ?? 8000;
    const exerciseMinutes = Math.round(healthLog?.exerciseMinutes ?? stepsRow?.activeMinutes ?? 0);
    const habitsCompleted = habitLogs.filter((l) => l.completed).length;
    const habitsTotal = habits.length;
    const hasHealthData = Boolean(healthLog || stepsRow || habitsCompleted > 0);
    const readinessScore = hasHealthData
      ? Math.min(
          100,
          Math.round(
            Math.min(100, (steps / Math.max(1, stepsGoal)) * 100) * 0.4 +
              (habitsTotal > 0 ? (habitsCompleted / habitsTotal) * 100 : 70) * 0.3 +
              Math.min(100, (exerciseMinutes / 45) * 100) * 0.3
          )
        )
      : null;

    const healthSnapshot: PersonalDigestHealthSummary = {
      steps,
      stepsGoal,
      exerciseMinutes,
      sleepHours: healthLog?.sleepHours ?? null,
      restingHr: healthLog?.restingHr ?? null,
      hrvMs: healthLog?.hrvMs ?? null,
      weightKg: healthLog?.weightKg ?? null,
      readinessScore,
      habitsCompleted,
      habitsTotal,
      moodScore: healthLog?.moodScore ?? null,
      sourceStatus: hasHealthData ? 'live' : 'unconnected',
    };

    const shouldNotify = Boolean(
      options?.notifyIfFirstPush && this.notificationCenter && !existingDigest?.digestPushedAt
    );

    const digest = composeDailyPersonalDigest({
      dateKey,
      healthSnapshot,
      rollups,
      triageCostUsd: (existingDigest?.triageCostUsd ?? 0) + triageCostUsd,
      digestPushedAt: shouldNotify ? nowMs : (existingDigest?.digestPushedAt ?? null),
      nowMs,
    });

    await this.triageRepo.upsertDailyPersonalDigest(digest);

    if (shouldNotify && this.notificationCenter) {
      await this.notificationCenter.notify(
        'triage_digest_ready',
        `Daily Personal Digest — ${dateKey}`,
        digest.spokenBriefingSummary
      );
      const totalUrgent =
        digest.mailSummary.urgentCount + digest.messagingSummary.urgentCount + digest.socialDigest.urgentCount;
      if (totalUrgent > 0) {
        await this.notificationCenter.notify(
          'triage_urgent_message',
          `${totalUrgent} urgent message(s) need attention`,
          digest.spokenBriefingSummary
        );
      }
    }

    if (options?.pruneOldEvents) {
      await this.triageRepo.pruneOldInboxEvents(nowMs - RAW_INBOX_RETENTION_MS);
    }

    return digest;
  }
}

export const personalDigestService = PersonalDigestService.getInstance();
