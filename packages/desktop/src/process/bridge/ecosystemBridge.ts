/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcMain } from 'electron';
import type { CostSummaryQuery, RunRecord, UsageLedgerEntry } from '@/common/costs/types';
import type {
  AutonomyPolicy,
  EcoAppLaunchCheck,
  EcoAppMetricSnapshot,
  EcoAppProduct,
  EcoCompanionDevice,
  EcoContentItem,
  EcoContentStage,
  EcoFreelanceContact,
  EcoFreelanceLead,
  EcoFreelanceLeadStage,
  EcoFreelanceProposal,
  EcoHabit,
  EcoHabitLog,
  EcoHealthDailyLog,
  EcoIpcResult,
  EcoLaunchCheckCategory,
  EcoRoiEntry,
  EcoSheetSyncBinding,
  EcoSocialChannel,
  EcoSocialMetricSnapshot,
  EcoStepsDaily,
  EcoWorkout,
  ExecutionOwner,
  MorningBriefingSnapshot,
  OrgCostBudget,
  OrgJobQueueStatus,
} from '@/common/ecosystem/types';
import type {
  ConnectGoogleWorkspaceInput,
  LegacyOnboardingHint,
  OnboardingResetOptions,
  OnboardingStatePatch,
  SaveConnectorCredentialInput,
} from '@/common/ecosystem/onboardingTypes';
import {
  connectorCredentialVault,
  type ConnectorCredentialRecord,
  type ConnectorCredentialVault,
} from '../services/connectors/connectorCredentialVault';
import {
  connectorRuntime,
  type ConnectorRuntime,
  type ConnectorStateRecord,
} from '../services/connectors/connectorRuntime';
import {
  googleSheetsSyncEngine,
  type GoogleSheetsSyncEngine,
  type StandardSheetTemplateKind,
} from '../services/connectors/googleSheetsSyncEngine';
import type { ISqliteDriver } from '../services/database/drivers/ISqliteDriver';
import { queryCostSummary, recordCostUsageEntry } from '../services/costs';
import {
  ecosystemRepository,
  freelancePipelineService,
  growthTrackerService,
  habitHealthService,
  lifeMetricsSyncService,
  morningBriefingService,
  onboardingService,
  type CloseTheDayInput,
  type DailyCheckinInput,
  type EcosystemRepository,
} from '../services/ecosystem';
import {
  COMPANION_ALLOWED_ACTIONS,
  createAccessGrant,
  createPairingCode,
  revokeAccessGrant,
} from '../services/org/orgAccessControl';
import {
  DEFAULT_OVERNIGHT_BUDGET_USD,
  getOvernightBudgetCap,
  getOvernightSpendUsd,
} from '../services/org/orgBudgetGuard';
import { PAUSE_ALL_STATE_KEY } from '../services/ecosystem/orgJobQueueService';
import {
  connectedAccountService,
  personalDigestService,
  triageIngestService,
  triageRepository,
} from '../services/triage';
import type {
  ConnectFacebookPageInput,
  ConnectHealthAccountInput,
  ConnectImapAccountInput,
  ConnectInstagramAccountInput,
  ConnectOutlookAccountInput,
  PersonalAccountChannel,
  PersonalAccountDomain,
  TriageCategory,
  TriageChannel,
} from '@/common/triage/types';
import {
  disableHttpsServe,
  enableHttpsServe,
  getHttpsServeStatus,
  type TailscaleHttpsServeStatus,
} from '../services/tailscale/tailscaleService';

export type ConnectorStatusOverview = {
  runtimeStates: ConnectorStateRecord[];
  credentials: ConnectorCredentialRecord[];
};

export type QrPairingCodePayload = {
  code: string;
  expiresAt: number;
  grantId: string;
  role: 'companion';
  scopes: string[];
  httpsBaseUrl: string | null;
  qrUri: string;
};

export type LiveSubsystemHealthReport = {
  checkedAt: number;
  overallStatus: 'healthy' | 'degraded' | 'paused';
  sqlite: {
    ok: boolean;
    latencyMs: number;
    error: string | null;
  };
  jobQueue: {
    pausedAll: boolean;
    pauseReason: string | null;
    queued: number;
    running: number;
    retryWait: number;
    deadLetter: number;
    completed: number;
    failed: number;
  };
  budget: {
    overnightSpendUsd: number;
    nightlyCapUsd: number;
    remainingUsd: number;
    utilizationPct: number;
    hardStopped: boolean;
  };
  connectors: {
    total: number;
    healthy: number;
    openCircuits: number;
    authRequired: number;
    states: ConnectorStateRecord[];
  };
  tailscale: {
    installed: boolean;
    running: boolean;
    serveActive: boolean;
    httpsBaseUrl: string | null;
    mobilePwaUrl: string | null;
  };
};

function extractTabNameFromRange(range?: string): string | undefined {
  if (!range?.trim()) return undefined;
  const trimmed = range.trim();
  const bangIdx = trimmed.indexOf('!');
  if (bangIdx < 0) return trimmed.replace(/^'|'$/g, '');
  return trimmed.slice(0, bangIdx).replace(/^'|'$/g, '').replace(/''/g, "'");
}

/**
 * Collect real live telemetry from SQLite, orgJobQueueService, orgBudgetGuard,
 * ConnectorRuntime, and Tailscale Serve (zero hardcoded DEMO_REPORT strings).
 */
export async function collectLiveSubsystemHealth(deps?: {
  repo?: EcosystemRepository;
  runtime?: ConnectorRuntime;
  getTailscaleStatus?: () => Promise<TailscaleHttpsServeStatus>;
  db?: ISqliteDriver;
}): Promise<LiveSubsystemHealthReport> {
  const checkedAt = Date.now();
  const repo = deps?.repo ?? ecosystemRepository;
  const runtime = deps?.runtime ?? connectorRuntime;
  const fetchTailscale = deps?.getTailscaleStatus ?? getHttpsServeStatus;

  // 1. SQLite probe & latency
  let sqliteOk = false;
  let sqliteLatencyMs = 0;
  let sqliteError: string | null = null;
  let driver: ISqliteDriver | null = deps?.db ?? null;
  const probeStart = performance.now();
  try {
    driver = driver ?? (await repo.getDriver());
    driver.prepare('SELECT 1 AS ok').get();
    sqliteOk = true;
  } catch (err) {
    sqliteError = toErrorMessage(err);
  }
  sqliteLatencyMs = Math.max(0, Math.round((performance.now() - probeStart) * 100) / 100);

  // 2. Job queue counts & pauseAll kill switch
  let pausedAll = false;
  let pauseReason: string | null = null;
  const queueCounts = {
    queued: 0,
    running: 0,
    retryWait: 0,
    deadLetter: 0,
    completed: 0,
    failed: 0,
  };
  if (driver) {
    try {
      const pauseRow = driver.prepare('SELECT value FROM org_state WHERE key = ?').get(PAUSE_ALL_STATE_KEY) as
        | { value: string }
        | undefined;
      if (pauseRow?.value) {
        const parsed = JSON.parse(pauseRow.value) as { paused?: boolean; reason?: string | null };
        pausedAll = Boolean(parsed.paused);
        pauseReason = parsed.reason ?? null;
      }
      if (!pausedAll) {
        pausedAll = await repo.getPauseAll().catch((): boolean => false);
      }
    } catch {
      // org_state optional in minimal fixtures
    }

    try {
      const rows = driver.prepare('SELECT status, COUNT(*) AS cnt FROM org_job_queue GROUP BY status').all() as Array<{
        status: string;
        cnt: number;
      }>;
      for (const r of rows) {
        const n = Number(r.cnt ?? 0);
        if (r.status === 'queued') queueCounts.queued = n;
        else if (r.status === 'running') queueCounts.running = n;
        else if (r.status === 'retry_wait') queueCounts.retryWait = n;
        else if (r.status === 'dead_letter') queueCounts.deadLetter = n;
        else if (r.status === 'completed') queueCounts.completed = n;
        else if (r.status === 'failed') queueCounts.failed = n;
      }
    } catch {
      // org_job_queue optional in minimal fixtures
    }
  }

  // 3. Budget guard: overnight spend vs $5/night cap
  let overnightSpendUsd = 0;
  let nightlyCapUsd = DEFAULT_OVERNIGHT_BUDGET_USD;
  try {
    overnightSpendUsd =
      Math.round(getOvernightSpendUsd(checkedAt - 14 * 60 * 60 * 1000, driver ?? undefined) * 10000) / 10000;
    nightlyCapUsd = getOvernightBudgetCap(driver ?? undefined);
  } catch {
    // Keep defaults if driver unavailable
  }
  const remainingUsd = Math.max(0, Math.round((nightlyCapUsd - overnightSpendUsd) * 10000) / 10000);
  const utilizationPct = nightlyCapUsd > 0 ? Math.min(100, Math.round((overnightSpendUsd / nightlyCapUsd) * 100)) : 0;
  const hardStopped = nightlyCapUsd > 0 && overnightSpendUsd >= nightlyCapUsd;

  // 4. ConnectorRuntime circuit statuses
  let states: ConnectorStateRecord[] = [];
  try {
    states = runtime.listStates();
  } catch {
    states = [];
  }
  const openCircuits = states.filter((s) => s.circuitState === 'OPEN').length;
  const authRequired = states.filter((s) => s.circuitState === 'AUTH_REQUIRED').length;
  const healthyConnectors = states.filter((s) => s.circuitState === 'CLOSED').length;

  // 5. Tailscale HTTPS Serve status
  let tsStatus: TailscaleHttpsServeStatus = {
    installed: false,
    running: false,
    authenticated: false,
    serving: false,
  };
  try {
    tsStatus = await fetchTailscale();
  } catch {
    // Never fail health report if tailscale CLI is missing
  }

  let overallStatus: LiveSubsystemHealthReport['overallStatus'] = 'healthy';
  if (pausedAll || hardStopped) {
    overallStatus = 'paused';
  } else if (!sqliteOk || queueCounts.deadLetter > 0 || openCircuits > 0 || authRequired > 0) {
    overallStatus = 'degraded';
  }

  return {
    checkedAt,
    overallStatus,
    sqlite: {
      ok: sqliteOk,
      latencyMs: sqliteLatencyMs,
      error: sqliteError,
    },
    jobQueue: {
      pausedAll,
      pauseReason,
      ...queueCounts,
    },
    budget: {
      overnightSpendUsd,
      nightlyCapUsd,
      remainingUsd,
      utilizationPct,
      hardStopped,
    },
    connectors: {
      total: states.length,
      healthy: healthyConnectors,
      openCircuits,
      authRequired,
      states,
    },
    tailscale: {
      installed: tsStatus.installed,
      running: tsStatus.running,
      serveActive: tsStatus.serving,
      httpsBaseUrl: tsStatus.httpsBaseUrl ?? null,
      mobilePwaUrl: tsStatus.mobilePwaUrl ?? null,
    },
  };
}

export async function listConnectorStatusesOverview(deps?: {
  runtime?: ConnectorRuntime;
  vault?: ConnectorCredentialVault;
}): Promise<ConnectorStatusOverview> {
  const runtime = deps?.runtime ?? connectorRuntime;
  const vault = deps?.vault ?? connectorCredentialVault;
  const [runtimeStates, credentials] = await Promise.all([
    Promise.resolve().then(() => {
      try {
        return runtime.listStates();
      } catch {
        return [] as ConnectorStateRecord[];
      }
    }),
    vault.listMetadata().catch((): ConnectorCredentialRecord[] => []),
  ]);
  return { runtimeStates, credentials };
}

export async function syncGoogleSheetBindingById(
  bindingId: string,
  deps?: { repo?: EcosystemRepository; engine?: GoogleSheetsSyncEngine }
) {
  const repo = deps?.repo ?? ecosystemRepository;
  const engine = deps?.engine ?? googleSheetsSyncEngine;
  const bindings = await repo.listSheetBindings();
  const binding = bindings.find((b) => b.id === bindingId);
  if (!binding) {
    throw new Error(`Sheet sync binding not found: ${bindingId}`);
  }
  return engine.syncBinding(binding, { force: true });
}

let registered = false;

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function wrap<T>(fn: () => Promise<T>): Promise<EcoIpcResult<T>> {
  try {
    return { success: true, data: await fn() };
  } catch (error) {
    return { success: false, error: toErrorMessage(error) };
  }
}

export function registerEcosystemBridge(): void {
  if (registered) return;
  registered = true;

  // Start automatic project `life_metrics.json` watcher + periodic rescan (non-blocking)
  lifeMetricsSyncService.startWatching();

  // Overview
  ipcMain.handle('ecosystem:getOverview', (_event, dateKey?: string) =>
    wrap(() => ecosystemRepository.getOverviewSnapshot(dateKey))
  );

  // Habits & Logs
  ipcMain.handle('ecosystem:listHabits', (_event, includeInactive?: boolean) =>
    wrap(() => ecosystemRepository.listHabits(Boolean(includeInactive)))
  );
  ipcMain.handle(
    'ecosystem:upsertHabit',
    (_event, input: Omit<EcoHabit, 'createdAt' | 'updatedAt'> & { createdAt?: number; updatedAt?: number }) =>
      wrap(() => ecosystemRepository.upsertHabit(input))
  );
  ipcMain.handle('ecosystem:deleteHabit', (_event, id: string) => wrap(() => ecosystemRepository.deleteHabit(id)));
  ipcMain.handle(
    'ecosystem:listHabitLogs',
    (_event, filter?: { habitId?: string; fromDate?: string; toDate?: string }) =>
      wrap(() => ecosystemRepository.listHabitLogs(filter))
  );
  ipcMain.handle(
    'ecosystem:upsertHabitLog',
    (
      _event,
      input: Omit<EcoHabitLog, 'id' | 'syncId' | 'updatedAt'> & { id?: string; syncId?: string; updatedAt?: number }
    ) => wrap(() => ecosystemRepository.upsertHabitLog(input))
  );

  // Health, Workouts & Steps
  ipcMain.handle('ecosystem:getHealthDailyLog', (_event, dateKey: string) =>
    wrap(() => ecosystemRepository.getHealthDailyLog(dateKey))
  );
  ipcMain.handle('ecosystem:listHealthDailyLogs', (_event, params?: { fromDate?: string; toDate?: string }) =>
    wrap(() => ecosystemRepository.listHealthDailyLogs(params?.fromDate, params?.toDate))
  );
  ipcMain.handle('ecosystem:upsertHealthDailyLog', (_event, input: Partial<EcoHealthDailyLog> & { dateKey: string }) =>
    wrap(() => ecosystemRepository.upsertHealthDailyLog(input))
  );
  ipcMain.handle('ecosystem:listWorkouts', (_event, params?: { fromDate?: string; toDate?: string; limit?: number }) =>
    wrap(() => ecosystemRepository.listWorkouts(params?.fromDate, params?.toDate, params?.limit))
  );
  ipcMain.handle(
    'ecosystem:upsertWorkout',
    (_event, input: Omit<EcoWorkout, 'id' | 'updatedAt'> & { id?: string; updatedAt?: number }) =>
      wrap(() => ecosystemRepository.upsertWorkout(input))
  );
  ipcMain.handle('ecosystem:getStepsDaily', (_event, dateKey: string) =>
    wrap(() => ecosystemRepository.getStepsDaily(dateKey))
  );
  ipcMain.handle('ecosystem:listStepsDaily', (_event, params?: { fromDate?: string; toDate?: string }) =>
    wrap(() => ecosystemRepository.listStepsDaily(params?.fromDate, params?.toDate))
  );
  ipcMain.handle(
    'ecosystem:upsertStepsDaily',
    (_event, input: Omit<EcoStepsDaily, 'syncId' | 'updatedAt'> & { syncId?: string; updatedAt?: number }) =>
      wrap(() => ecosystemRepository.upsertStepsDaily(input))
  );

  // Social Channels, Metrics & Content Pipeline
  ipcMain.handle('ecosystem:listSocialChannels', () => wrap(() => ecosystemRepository.listSocialChannels()));
  ipcMain.handle(
    'ecosystem:upsertSocialChannel',
    (_event, input: Omit<EcoSocialChannel, 'createdAt' | 'updatedAt'> & { createdAt?: number; updatedAt?: number }) =>
      wrap(() => ecosystemRepository.upsertSocialChannel(input))
  );
  ipcMain.handle('ecosystem:listSocialMetrics', (_event, params?: { channelId?: string; windowDays?: number }) =>
    wrap(() => ecosystemRepository.listSocialMetrics(params?.channelId, params?.windowDays))
  );
  ipcMain.handle(
    'ecosystem:upsertSocialMetric',
    (_event, input: Omit<EcoSocialMetricSnapshot, 'id' | 'recordedAt'> & { id?: string; recordedAt?: number }) =>
      wrap(() => ecosystemRepository.upsertSocialMetric(input))
  );
  ipcMain.handle('ecosystem:listContentItems', (_event, stage?: EcoContentStage) =>
    wrap(() => ecosystemRepository.listContentItems(stage))
  );
  ipcMain.handle(
    'ecosystem:upsertContentItem',
    (_event, input: Omit<EcoContentItem, 'updatedAt'> & { updatedAt?: number }) =>
      wrap(() => ecosystemRepository.upsertContentItem(input))
  );

  // Apps, Metrics & Launch Checks
  ipcMain.handle('ecosystem:listAppProducts', () => wrap(() => ecosystemRepository.listAppProducts()));
  ipcMain.handle(
    'ecosystem:upsertAppProduct',
    (_event, input: Omit<EcoAppProduct, 'id' | 'updatedAt'> & { id?: string; updatedAt?: number }) =>
      wrap(() => ecosystemRepository.upsertAppProduct(input))
  );
  ipcMain.handle('ecosystem:deleteAppProduct', (_event, appIdOrId: string) =>
    wrap(() => ecosystemRepository.deleteAppProduct(appIdOrId))
  );
  ipcMain.handle('ecosystem:listAppMetrics', (_event, productId: string) =>
    wrap(() => ecosystemRepository.listAppMetrics(productId))
  );
  ipcMain.handle(
    'ecosystem:upsertAppMetric',
    (_event, input: Omit<EcoAppMetricSnapshot, 'id' | 'recordedAt'> & { id?: string; recordedAt?: number }) =>
      wrap(() => ecosystemRepository.upsertAppMetric(input))
  );
  ipcMain.handle('ecosystem:listAppLaunchChecks', (_event, productId: string) =>
    wrap(() => ecosystemRepository.listAppLaunchChecks(productId))
  );
  ipcMain.handle(
    'ecosystem:upsertAppLaunchCheck',
    (_event, input: Omit<EcoAppLaunchCheck, 'id' | 'updatedAt'> & { id?: string; updatedAt?: number }) =>
      wrap(() => ecosystemRepository.upsertAppLaunchCheck(input))
  );

  // Freelance Contacts, Leads & Proposals
  ipcMain.handle('ecosystem:listFreelanceContacts', () => wrap(() => ecosystemRepository.listFreelanceContacts()));
  ipcMain.handle(
    'ecosystem:upsertFreelanceContact',
    (
      _event,
      input: Omit<EcoFreelanceContact, 'id' | 'createdAt' | 'updatedAt'> & {
        id?: string;
        createdAt?: number;
        updatedAt?: number;
      }
    ) => wrap(() => ecosystemRepository.upsertFreelanceContact(input))
  );
  ipcMain.handle('ecosystem:listFreelanceLeads', (_event, stage?: EcoFreelanceLeadStage) =>
    wrap(() => ecosystemRepository.listFreelanceLeads(stage))
  );
  ipcMain.handle(
    'ecosystem:upsertFreelanceLead',
    (_event, input: Omit<EcoFreelanceLead, 'id' | 'updatedAt'> & { id?: string; updatedAt?: number }) =>
      wrap(() => ecosystemRepository.upsertFreelanceLead(input))
  );
  ipcMain.handle('ecosystem:listFreelanceProposals', (_event, leadId?: string) =>
    wrap(() => ecosystemRepository.listFreelanceProposals(leadId))
  );
  ipcMain.handle(
    'ecosystem:upsertFreelanceProposal',
    (_event, input: Omit<EcoFreelanceProposal, 'id' | 'updatedAt'> & { id?: string; updatedAt?: number }) =>
      wrap(() => ecosystemRepository.upsertFreelanceProposal(input))
  );

  // ROI & Budgets
  ipcMain.handle('ecosystem:listRoiEntries', () => wrap(() => ecosystemRepository.listRoiEntries()));
  ipcMain.handle(
    'ecosystem:addRoiEntry',
    (_event, input: Omit<EcoRoiEntry, 'id' | 'createdAt'> & { id?: string; createdAt?: number }) =>
      wrap(() => ecosystemRepository.addRoiEntry(input))
  );
  ipcMain.handle('ecosystem:getBudgets', () => wrap(() => ecosystemRepository.getBudgets()));
  ipcMain.handle(
    'ecosystem:upsertBudget',
    (
      _event,
      input: Omit<OrgCostBudget, 'id' | 'createdAt' | 'updatedAt'> & {
        id?: string;
        createdAt?: number;
        updatedAt?: number;
      }
    ) => wrap(() => ecosystemRepository.upsertBudget(input))
  );
  ipcMain.handle('ecosystem:getDailySpendUsd', () => wrap(() => ecosystemRepository.getDailySpendUsd()));

  // Sheet Sync Bindings & Companion Devices
  ipcMain.handle('ecosystem:listSheetBindings', () => wrap(() => ecosystemRepository.listSheetBindings()));
  ipcMain.handle(
    'ecosystem:upsertSheetBinding',
    (
      _event,
      input: Omit<EcoSheetSyncBinding, 'id' | 'createdAt' | 'updatedAt'> & {
        id?: string;
        createdAt?: number;
        updatedAt?: number;
      }
    ) => wrap(() => ecosystemRepository.upsertSheetBinding(input))
  );
  ipcMain.handle('ecosystem:deleteSheetBinding', (_event, id: string) =>
    wrap(() => ecosystemRepository.deleteSheetBinding(id))
  );
  ipcMain.handle('ecosystem:listCompanionDevices', (_event, includeRevoked?: boolean) =>
    wrap(() => ecosystemRepository.listCompanionDevices(Boolean(includeRevoked)))
  );
  ipcMain.handle(
    'ecosystem:upsertCompanionDevice',
    (
      _event,
      input: Omit<EcoCompanionDevice, 'id' | 'createdAt' | 'updatedAt'> & {
        id?: string;
        createdAt?: number;
        updatedAt?: number;
      }
    ) => wrap(() => ecosystemRepository.upsertCompanionDevice(input))
  );
  ipcMain.handle('ecosystem:revokeCompanionDevice', (_event, deviceId: string) =>
    wrap(async () => {
      const revoked = await ecosystemRepository.revokeCompanionDevice(deviceId);
      await revokeAccessGrant(deviceId).catch((): boolean => false);
      return revoked;
    })
  );
  ipcMain.handle('ecosystem:listCompanionEvents', (_event, limit?: number) =>
    wrap(() => ecosystemRepository.listCompanionEvents(limit))
  );
  ipcMain.handle('ecosystem:listConnectorStates', () => wrap(() => ecosystemRepository.listConnectorStates()));

  // Job Queue & Pause-All
  ipcMain.handle('ecosystem:listJobQueue', (_event, params?: { status?: OrgJobQueueStatus; limit?: number }) =>
    wrap(() => ecosystemRepository.listJobQueue(params?.status, params?.limit))
  );
  ipcMain.handle(
    'ecosystem:runJobNow',
    (
      _event,
      params: {
        jobId?: string;
        sourceId?: string;
        name: string;
        directive: string;
        departmentId?: string | null;
        projectId?: string | null;
        teamId?: string | null;
      }
    ) =>
      wrap(async () => {
        const now = Date.now();
        if (params.jobId) {
          const updated = await ecosystemRepository.updateJobStatus(params.jobId, {
            status: 'queued',
            nextAttemptAt: now,
            lastError: null,
          });
          if (updated) {
            const jobs = await ecosystemRepository.listJobQueue(undefined, 200);
            const found = jobs.find((j) => j.id === params.jobId);
            if (found) return found;
          }
        }
        const enqueued = await ecosystemRepository.enqueueJob({
          idempotencyKey: `manual:${params.sourceId || params.name}:${now}`,
          sourceType: 'manual',
          sourceId: params.sourceId || params.name,
          name: params.name,
          departmentId: params.departmentId ?? null,
          projectId: params.projectId ?? null,
          teamId: params.teamId ?? null,
          directive: params.directive,
          timezone: null,
          category: 'autonomous_safe',
          autonomyPolicy: 'approval_required',
          status: 'queued',
          maxAttempts: 1,
          sideEffectPossible: false,
          scheduledAt: now,
          nextAttemptAt: now,
          startedAt: null,
          finishedAt: null,
          runId: null,
          lastError: null,
        });
        return enqueued.job;
      })
  );
  ipcMain.handle('ecosystem:getPauseAll', () => wrap(() => ecosystemRepository.getPauseAll()));
  ipcMain.handle('ecosystem:setPauseAll', (_event, paused: boolean) =>
    wrap(() => ecosystemRepository.setPauseAll(Boolean(paused)))
  );

  // Morning Briefing, Energy & Close the Day
  ipcMain.handle('ecosystem:getMorningBriefing', (_event, params?: { dateKey?: string; kind?: 'morning' | 'night' }) =>
    wrap(() => ecosystemRepository.getMorningBriefing(params?.dateKey, params?.kind))
  );
  ipcMain.handle(
    'ecosystem:refreshMorningBriefing',
    (_event, params?: { dateKey?: string; kind?: 'morning' | 'night'; energyPct?: number | null }) =>
      wrap(async (): Promise<MorningBriefingSnapshot> => {
        const built = await morningBriefingService.buildMorningBriefing(params);
        return built.snapshot;
      })
  );
  ipcMain.handle(
    'ecosystem:buildMorningBriefing',
    (_event, params?: { dateKey?: string; kind?: 'morning' | 'night'; energyPct?: number | null }) =>
      wrap(() => morningBriefingService.buildMorningBriefing(params))
  );
  ipcMain.handle('ecosystem:setMorningEnergy', (_event, params: { energyPercent: number; dateKey?: string }) =>
    wrap(() => morningBriefingService.setMorningEnergy(params.energyPercent, { dateKey: params.dateKey }))
  );
  ipcMain.handle('ecosystem:closeTheDay', (_event, input?: CloseTheDayInput) =>
    wrap(() => morningBriefingService.closeTheDay(input))
  );

  // Habits, Health, Readiness & Weekly Mentor Letter
  ipcMain.handle('ecosystem:listMountainHabits', (_event, referenceDateKey?: string) =>
    wrap(() => habitHealthService.listMountainHabits(referenceDateKey))
  );
  ipcMain.handle(
    'ecosystem:logHabitCompletion',
    (
      _event,
      input: {
        habitId: string;
        dateKey?: string;
        completed: boolean;
        value?: number | null;
        unit?: string | null;
        notes?: string | null;
        source?: string;
      }
    ) => wrap(() => habitHealthService.logHabitCompletion(input))
  );
  ipcMain.handle('ecosystem:recordDailyCheckin', (_event, input: DailyCheckinInput) =>
    wrap(() => habitHealthService.recordDailyCheckin(input))
  );
  ipcMain.handle('ecosystem:getLifeHealthDashboard', (_event, referenceDateKey?: string) =>
    wrap(() => habitHealthService.getLifeHealthDashboard(referenceDateKey))
  );
  ipcMain.handle('ecosystem:getWeeklyMentorLetter', (_event, referenceDateKey?: string) =>
    wrap(() => habitHealthService.buildWeeklyMentorLetterContext(referenceDateKey))
  );

  // Growth Tracker (Social, Apps, Local Git, ROI Waterfall)
  ipcMain.handle(
    'ecosystem:getSocialGrowthSummary',
    (_event, params?: { windowDays?: number; monthlyTargetVideos?: number; referenceDateKey?: string }) =>
      wrap(() => growthTrackerService.getSocialGrowthSummary(params))
  );
  ipcMain.handle(
    'ecosystem:setChannelAutonomyPolicy',
    (_event, params: { channelId: string; policy: AutonomyPolicy; verifiedAccount?: boolean }) =>
      wrap(() =>
        growthTrackerService.setChannelAutonomyPolicy(params.channelId, params.policy, {
          verifiedAccount: params.verifiedAccount,
        })
      )
  );
  ipcMain.handle('ecosystem:syncLifeMetricsFiles', () => wrap(() => lifeMetricsSyncService.syncAll()));
  ipcMain.handle('ecosystem:getAppDevSummaries', (_event, productId?: string) =>
    wrap(() => growthTrackerService.getAppDevSummaries(productId))
  );
  ipcMain.handle(
    'ecosystem:recordLaunchCheck',
    (
      _event,
      input: {
        id?: string;
        productId: string;
        category: EcoLaunchCheckCategory;
        label: string;
        weight?: number;
        completed: boolean;
        evidenceUrl?: string | null;
      }
    ) => wrap(() => growthTrackerService.recordLaunchCheck(input))
  );
  ipcMain.handle('ecosystem:readLocalGitRepoSummary', (_event, params: { repoPath: string; limit?: number }) =>
    wrap(() => growthTrackerService.readLocalGitRepoSummary(params.repoPath, params.limit))
  );
  ipcMain.handle(
    'ecosystem:getRoiAnalytics',
    (_event, params?: { windowDays?: number; months?: 3 | 6 | 12; referenceDateKey?: string }) =>
      wrap(() => growthTrackerService.getRoiAnalytics(params))
  );

  // Freelance Green-Zone Pipeline
  ipcMain.handle('ecosystem:getFreelancePipelineSummary', () =>
    wrap(() => freelancePipelineService.getPipelineSummary())
  );
  ipcMain.handle(
    'ecosystem:draftFreelanceProposal',
    (
      _event,
      input: {
        leadId: string;
        bidAmount?: number | null;
        currency?: string;
        highlights?: string[];
        customPitch?: string;
        draftedBy?: ExecutionOwner;
      }
    ) => wrap(() => freelancePipelineService.draftProposal(input))
  );
  ipcMain.handle('ecosystem:markProposalCopied', (_event, proposalId: string) =>
    wrap(() => freelancePipelineService.markProposalCopied(proposalId))
  );
  ipcMain.handle(
    'ecosystem:markProposalSubmittedByHuman',
    (_event, params: { proposalId: string; confirmedByHuman: boolean }) =>
      wrap(() =>
        freelancePipelineService.markProposalSubmittedByHuman(params.proposalId, {
          confirmedByHuman: params.confirmedByHuman,
          actorKind: 'human',
        })
      )
  );

  // Connectors, Google Sheets, Tailscale HTTPS, QR Pairing & Live Subsystem Health
  ipcMain.handle('ecosystem:listConnectorStatuses', () => wrap(() => listConnectorStatusesOverview()));
  ipcMain.handle('ecosystem:syncGoogleSheetBinding', (_event, bindingId: string) =>
    wrap(() => syncGoogleSheetBindingById(bindingId))
  );
  ipcMain.handle('ecosystem:previewSheetRows', (_event, params: { spreadsheetId: string; range?: string }) =>
    wrap(() =>
      googleSheetsSyncEngine.previewSheetFirstRows({
        spreadsheetId: params.spreadsheetId,
        tabName: extractTabNameFromRange(params.range),
      })
    )
  );
  ipcMain.handle(
    'ecosystem:createSheetTemplate',
    (_event, params: { templateKind: StandardSheetTemplateKind; folderId?: string | null; title?: string }) =>
      wrap(() =>
        googleSheetsSyncEngine.createStandardSheetTemplate({
          templateKind: params.templateKind,
          driveFolderId: params.folderId ?? null,
          title: params.title,
        })
      )
  );
  ipcMain.handle('ecosystem:getTailscaleHttpsStatus', () => wrap(() => getHttpsServeStatus()));
  ipcMain.handle('ecosystem:enableTailscaleHttps', (_event, localPort?: number) =>
    wrap(() => enableHttpsServe(localPort ?? 25808))
  );
  ipcMain.handle('ecosystem:disableTailscaleHttps', () => wrap(() => disableHttpsServe()));
  ipcMain.handle('ecosystem:createQrPairingCode', (_event, params?: { scopes?: string[]; deviceName?: string }) =>
    wrap(async (): Promise<QrPairingCodePayload> => {
      const scopes =
        Array.isArray(params?.scopes) && params.scopes.length > 0 ? params.scopes : [...COMPANION_ALLOWED_ACTIONS];
      const grant = await createAccessGrant({
        name: params?.deviceName?.trim() || 'Companion Device',
        role: 'companion',
        allowedDepartmentIds: [],
        allowedProjectIds: [],
      });
      const pairing = await createPairingCode(grant.id, 5 * 60 * 1000);
      const ts = await getHttpsServeStatus().catch((): TailscaleHttpsServeStatus | null => null);
      const httpsBaseUrl = ts?.httpsBaseUrl ?? null;
      const targetUrl = httpsBaseUrl ?? 'http://127.0.0.1:25808';
      const qrUri = `aionui-companion://v1?url=${encodeURIComponent(targetUrl)}&code=${encodeURIComponent(pairing.code)}`;
      return {
        code: pairing.code,
        expiresAt: pairing.expiresAt,
        grantId: grant.id,
        role: 'companion',
        scopes,
        httpsBaseUrl,
        qrUri,
      };
    })
  );
  ipcMain.handle('ecosystem:getLiveSubsystemHealth', () => wrap(() => collectLiveSubsystemHealth()));
  ipcMain.handle('ecosystem:listCostLedgerEntries', (_event, limit?: number) =>
    wrap(() => ecosystemRepository.listCostLedgerEntries(limit))
  );
  ipcMain.handle('ecosystem:listCostRuns', (_event, limit?: number) =>
    wrap(() => ecosystemRepository.listCostRuns(limit))
  );
  ipcMain.handle(
    'ecosystem:listOrgTasks',
    (_event, params?: { horizon?: 'today' | 'week' | 'month' | 'year_2027' | 'all'; limit?: number }) =>
      wrap(() => ecosystemRepository.listOrgTasksByHorizon(params?.horizon, params?.limit))
  );
  ipcMain.handle('ecosystem:getEntityNameMaps', () => wrap(() => ecosystemRepository.getEntityNameMaps()));

  // First-Launch Onboarding v2 & Write-Only Connector Credentials
  ipcMain.handle('ecosystem:getOnboardingState', (_event, legacyHint?: LegacyOnboardingHint | null) =>
    wrap(() => onboardingService.getOnboardingState(legacyHint))
  );
  ipcMain.handle('ecosystem:saveOnboardingState', (_event, patch: OnboardingStatePatch) =>
    wrap(() => onboardingService.saveOnboardingState(patch))
  );
  ipcMain.handle('ecosystem:resetOnboardingState', (_event, options?: OnboardingResetOptions) =>
    wrap(() => onboardingService.resetOnboardingState(options))
  );
  ipcMain.handle('ecosystem:saveConnectorCredential', (_event, input: SaveConnectorCredentialInput) =>
    wrap(() => onboardingService.saveConnectorCredential(input))
  );
  ipcMain.handle('ecosystem:deleteConnectorCredential', (_event, id: string) =>
    wrap(() => onboardingService.deleteConnectorCredential(id))
  );
  ipcMain.handle('ecosystem:connectGoogleWorkspace', (_event, input: ConnectGoogleWorkspaceInput) =>
    wrap(() => onboardingService.connectGoogleWorkspace(input))
  );

  // Personal Data Layer & Daily Triage Digest (Phase 2+3 read/sync APIs — zero secrets exposed)
  ipcMain.handle('ecosystem:getDailyPersonalDigest', (_event, dateKey?: string) =>
    wrap(() => personalDigestService.getCachedDailyDigest(dateKey))
  );
  ipcMain.handle('ecosystem:refreshDailyPersonalDigest', (_event, dateKey?: string) =>
    wrap(() => personalDigestService.buildAndSaveDailyDigest({ dateKey, runClassifier: true }))
  );
  ipcMain.handle(
    'ecosystem:listConnectedAccounts',
    (
      _event,
      filter?: {
        domain?: PersonalAccountDomain;
        channel?: PersonalAccountChannel;
        enabledOnly?: boolean;
      }
    ) => wrap(() => triageRepository.listConnectedAccounts(filter))
  );
  ipcMain.handle(
    'ecosystem:listInboxEvents',
    (
      _event,
      filter?: {
        accountId?: string;
        channel?: TriageChannel;
        dateKey?: string;
        category?: TriageCategory;
        unreadOnly?: boolean;
        limit?: number;
      }
    ) => wrap(() => triageRepository.listInboxEvents(filter))
  );
  ipcMain.handle(
    'ecosystem:recordInboxFeedback',
    (_event, params: { eventId: string; category: Exclude<TriageCategory, 'pending'> }) =>
      wrap(() => triageRepository.recordUserTriageFeedback(params.eventId, params.category))
  );
  ipcMain.handle('ecosystem:syncConnectedAccount', (_event, accountId: string) =>
    wrap(() => triageIngestService.syncAccount(accountId, { isBackground: false }))
  );
  ipcMain.handle('ecosystem:setConnectedAccountEnabled', (_event, params: { accountId: string; enabled: boolean }) =>
    wrap(() => connectedAccountService.setAccountEnabled(params.accountId, params.enabled))
  );
  ipcMain.handle('ecosystem:removeConnectedAccount', (_event, accountId: string) =>
    wrap(() => connectedAccountService.removeConnectedAccount(accountId))
  );
  ipcMain.handle('ecosystem:connectImapAccount', (_event, input: ConnectImapAccountInput) =>
    wrap(() => connectedAccountService.connectImapAccount(input))
  );
  ipcMain.handle('ecosystem:connectOutlookAccount', (_event, input?: ConnectOutlookAccountInput) =>
    wrap(() => connectedAccountService.connectOutlookAccount(input))
  );
  ipcMain.handle('ecosystem:connectFacebookPageAccount', (_event, input: ConnectFacebookPageInput) =>
    wrap(() => connectedAccountService.connectFacebookPageAccount(input))
  );
  ipcMain.handle('ecosystem:connectInstagramAccount', (_event, input: ConnectInstagramAccountInput) =>
    wrap(() => connectedAccountService.connectInstagramAccount(input))
  );
  ipcMain.handle('ecosystem:connectHealthAccount', (_event, input: ConnectHealthAccountInput) =>
    wrap(() => connectedAccountService.connectHealthAccount(input))
  );

  // Scoped Cost & Token Usage Queries (arbitrary [startMs, endMs] range + 'organization' | 'workplace' | 'all')
  ipcMain.handle('costs:querySummary', (_event, query?: CostSummaryQuery) => wrap(() => queryCostSummary(query)));
  ipcMain.handle('costs:recordUsage', (_event, payload: { entry: UsageLedgerEntry; run?: Partial<RunRecord> }) =>
    wrap(() => recordCostUsageEntry(payload.entry, payload.run))
  );
}
