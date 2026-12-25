/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCostLedgerForTesting } from '@/common/costs/costLedgerStore';
import type { LifeOsStoreData } from '@/common/lifeos/types';
import type { OrgStorageBundle } from '@/types/organization';
import { ConnectorCredentialVault } from '@process/services/connectors/connectorCredentialVault';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { runMigrations } from '@process/services/database/migrations';
import { CURRENT_DB_VERSION } from '@process/services/database/schema';
import { CompanionSyncService } from '@process/services/ecosystem/companionSyncService';
import { OrgJobQueueService } from '@process/services/ecosystem/orgJobQueueService';
import {
  EcosystemRepository,
  FreelancePipelineService,
  GrowthTrackerService,
  MorningBriefingService,
} from '@process/services/ecosystem';
import {
  LIFEOS_MIGRATION_MARKER_KEY,
  migrateLifeOsJsonToSqlite,
} from '@process/services/ecosystem/lifeOsMigrationService';
import {
  clearOrgAccessControlMemoryStore,
  createAccessGrant,
  createCompanionPairingCode,
} from '@process/services/org/orgAccessControl';
import {
  DEFAULT_OVERNIGHT_BUDGET_USD,
  enforceModelCallBudget,
  getOvernightBudgetCap,
  getOvernightSpendUsd,
  recordSqliteSpend,
  setBudgetGuardDriverForTests,
  setOvernightBudgetCap,
  setSqliteBudget,
} from '@process/services/org/orgBudgetGuard';
import { startOrgRemoteServer, type OrgRemoteServerHandle } from '@process/services/org/orgRemoteServer';
import { setMasterRoot } from '@process/services/org/orgScope';
import { executeOrgStateTool } from '@process/services/org/orgStateToolExecutor';
import { createInMemoryTestDb } from '../../unit/pipeline/testDbHelper';

function createMigratedDb(): ISqliteDriver {
  const db = createInMemoryTestDb();
  runMigrations(db, 49, CURRENT_DB_VERSION);
  return db;
}

describe('Phase 1-3 Ecosystem Backend Integration & Security Contracts', () => {
  // ─── 1. Lossless Migration v50-v51 + LifeOS JSON Import ────────────────────
  describe('1. Lossless Migration v50-v51 & Idempotent LifeOS JSON Import', () => {
    let db: ISqliteDriver;
    let repo: EcosystemRepository;
    let tmpDir: string;
    let jsonPath: string;

    beforeEach(() => {
      db = createMigratedDb();
      repo = new EcosystemRepository(db);
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-eco-int-mig-'));
      jsonPath = path.join(tmpDir, 'lifeos-store.json');
    });

    afterEach(() => {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('imports legacy lifeos-store.json losslessly, preserves JSON backup, and skips duplicates on second run', async () => {
      const legacyPayload: LifeOsStoreData = {
        version: 1,
        apps: [
          {
            appId: 'ai_gym_mentor',
            name: 'AI Gym Mentor',
            platforms: ['android', 'windows'],
            uriScheme: 'gymmentor://',
            allowedActions: ['open', 'start_workout'],
            updatedAt: '2026-12-20T10:00:00Z',
          },
          {
            appId: 'portfolio_web',
            name: 'Portfolio Site',
            platforms: ['web'],
            webUrl: 'https://example.dev',
            allowedActions: ['open'],
            updatedAt: '2026-12-21T10:00:00Z',
          },
        ],
        habits: [
          { habitId: 'h-gym', name: 'Gym Workout', cadence: 'daily', targetLabel: '45 min', active: true },
          { habitId: 'h-read', name: 'Read 10 Pages', cadence: 'weekdays', targetLabel: '10 pages', active: true },
        ],
        habitLogs: [
          {
            syncId: 'sync-h-gym-2026-12-24',
            habitId: 'h-gym',
            date: '2026-12-24',
            completed: true,
            value: 50,
            unit: 'min',
            source: 'aionui',
            updatedAt: '2026-12-24T19:00:00Z',
          },
        ],
        metrics: [
          {
            appId: 'step_count',
            date: '2026-12-24',
            label: 'Daily Steps',
            value: 9250,
            unit: 'steps',
            source: 'mobile_app',
            updatedAt: '2026-12-24T22:00:00Z',
          },
          {
            appId: 'ai_gym_mentor',
            date: '2026-12-24',
            label: 'Exercise Minutes',
            value: 50,
            unit: 'min',
            source: 'mobile_app',
            updatedAt: '2026-12-24T20:00:00Z',
          },
          {
            appId: 'sleep_tracker',
            date: '2026-12-24',
            label: 'Sleep Hours',
            value: 7.5,
            unit: 'hours',
            source: 'mobile_app',
            updatedAt: '2026-12-24T07:00:00Z',
          },
        ],
        syncRecords: [],
        conflicts: [],
        offlineQueue: [],
        departments: [],
        okrs: [
          {
            id: 'okr-2027-yt',
            quarter: '2027-Q1',
            departmentId: 'dept-youtube',
            title: 'Ship 24 YouTube Deep-Dives',
            metric: 'videos',
            current: 4,
            target: 24,
            unit: 'videos',
            updatedAt: '2026-12-24T12:00:00Z',
          },
        ],
        contentPipeline: [
          {
            id: 'content-yt-1',
            channelName: 'Main Tech Channel',
            title: 'Building a 2027 Life OS',
            stage: 'script',
            scheduledDate: '2027-01-10',
            views: 0,
            updatedAt: '2026-12-24T12:00:00Z',
          },
        ],
        roiLedger: [
          {
            id: 'roi-client-1',
            departmentId: 'dept-freelance',
            label: 'Upwork Flutter Milestone',
            kind: 'revenue',
            amount: 1800,
            currency: 'USD',
            date: '2026-12-22',
          },
        ],
      };

      const rawJson = JSON.stringify(legacyPayload, null, 2);
      fs.writeFileSync(jsonPath, rawJson, 'utf-8');

      // First migration pass
      const first = await migrateLifeOsJsonToSqlite({ repository: repo, jsonFilePath: jsonPath });
      expect(first.migrated).toBe(true);
      expect(first.skipped).toBe(false);
      expect(first.counts).toEqual({
        apps: 2,
        habits: 2,
        habitLogs: 1,
        metrics: 3,
        okrs: 1,
        contentItems: 1,
        roiEntries: 1,
      });

      // Second migration pass must be strictly idempotent
      const second = await migrateLifeOsJsonToSqlite({ repository: repo, jsonFilePath: jsonPath });
      expect(second.migrated).toBe(false);
      expect(second.skipped).toBe(true);
      expect(second.reason).toBe('already_migrated');

      // Zero duplicates in SQLite tables
      expect(await repo.listAppProducts()).toHaveLength(2);
      expect(await repo.listHabits(true)).toHaveLength(2);
      expect(await repo.listHabitLogs()).toHaveLength(1);
      expect((await repo.getStepsDaily('2026-12-24'))?.steps).toBe(9250);
      expect((await repo.getHealthDailyLog('2026-12-24'))?.exerciseMinutes).toBe(50);
      expect((await repo.getHealthDailyLog('2026-12-24'))?.sleepHours).toBe(7.5);
      expect(await repo.listContentItems()).toHaveLength(1);
      expect(await repo.listRoiEntries()).toHaveLength(1);

      // Original JSON backup remains untouched on disk
      expect(fs.existsSync(jsonPath)).toBe(true);
      expect(fs.readFileSync(jsonPath, 'utf-8')).toBe(rawJson);

      const markerRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get(LIFEOS_MIGRATION_MARKER_KEY);
      expect(markerRow).toBeTruthy();
    });

    it('fails safely without throwing when legacy JSON is corrupted', async () => {
      fs.writeFileSync(jsonPath, '{ broken json !!!', 'utf-8');
      const res = await migrateLifeOsJsonToSqlite({ repository: repo, jsonFilePath: jsonPath });
      expect(res.migrated).toBe(false);
      expect(res.skipped).toBe(true);
      expect(res.reason).toBe('invalid_json');
    });
  });

  // ─── 2. SQLite orgBudgetGuard Process-Boundary Enforcement ─────────────────
  describe('2. SQLite orgBudgetGuard Enforcement on Migrated v50-v51 Schema (No localStorage)', () => {
    let db: ISqliteDriver;

    beforeEach(() => {
      clearCostLedgerForTesting();
      db = createMigratedDb();
      setBudgetGuardDriverForTests(db);
    });

    afterEach(() => {
      setBudgetGuardDriverForTests(undefined);
      db.close();
    });

    it('enforces the default $5/night cap in Node main without localStorage on a v50-migrated DB', () => {
      expect(typeof globalThis.localStorage).toBe('undefined');
      expect(getOvernightBudgetCap(db)).toBe(DEFAULT_OVERNIGHT_BUDGET_USD);

      const now = Date.now();
      const windowStart = now - 8 * 60 * 60 * 1000;

      // $4.30 overnight spend -> soft warning (>=80%) but still allowed
      recordSqliteSpend(
        {
          runId: 'run-overnight-1',
          agentRole: 'youtube-script-agent',
          departmentId: 'dept-youtube',
          estimatedCostUsd: 4.3,
          isOvernight: true,
          createdAt: now - 3600_000,
        },
        db
      );

      const warned = enforceModelCallBudget({
        runId: 'run-overnight-2',
        agentRole: 'youtube-script-agent',
        departmentId: 'dept-youtube',
        isOvernightRun: true,
        overnightWindowStartMs: windowStart,
        db,
      });
      expect(warned.allowed).toBe(true);
      expect(warned.warned).toBe(true);

      // +$0.90 -> $5.20 total -> hard-blocked at >=100% of $5/night cap
      recordSqliteSpend(
        {
          runId: 'run-overnight-2',
          agentRole: 'youtube-script-agent',
          departmentId: 'dept-youtube',
          estimatedCostUsd: 0.9,
          isOvernight: true,
          createdAt: now - 10_000,
        },
        db
      );

      const blocked = enforceModelCallBudget({
        runId: 'run-overnight-3',
        agentRole: 'youtube-script-agent',
        departmentId: 'dept-youtube',
        isOvernightRun: true,
        overnightWindowStartMs: windowStart,
        db,
      });
      expect(blocked.allowed).toBe(false);
      expect(blocked.paused).toBe(true);
      expect(blocked.currentSpend).toBeCloseTo(5.2, 4);
    });

    it('persists custom overnight and org budget caps in SQLite org_cost_budgets and resumes when raised', () => {
      const now = Date.now();
      const windowStart = now - 4 * 60 * 60 * 1000;

      expect(setSqliteBudget('org', 'org', 2.0, db)).toBe(true);
      recordSqliteSpend(
        {
          runId: 'run-org-cap-1',
          agentRole: 'app-dev-agent',
          estimatedCostUsd: 2.5,
          isOvernight: true,
          createdAt: now - 1000,
        },
        db
      );

      const orgBlocked = enforceModelCallBudget({
        runId: 'run-org-cap-2',
        agentRole: 'app-dev-agent',
        db,
      });
      expect(orgBlocked.allowed).toBe(false);
      expect(orgBlocked.paused).toBe(true);

      expect(setOvernightBudgetCap(12.0, db)).toBe(true);
      expect(getOvernightBudgetCap(db)).toBe(12.0);
      expect(setSqliteBudget('org', 'org', 20.0, db)).toBe(true);

      const resumed = enforceModelCallBudget({
        runId: 'run-org-cap-3',
        agentRole: 'app-dev-agent',
        isOvernightRun: true,
        overnightWindowStartMs: windowStart,
        db,
      });
      expect(resumed.allowed).toBe(true);
      expect(resumed.paused).toBe(false);
    });

    it('unifies overnight spend visibility between orgBudgetGuard and EcosystemRepository / MorningBriefingService via usage_ledger without double-counting', async () => {
      const repo = new EcosystemRepository(db);
      const briefingService = new MorningBriefingService(repo);
      const nowMs = Date.parse('2026-12-25T07:00:00Z');
      const overnightTs = Date.parse('2026-12-25T01:30:00Z');
      const windowStart = nowMs - 14 * 60 * 60 * 1000;

      // Write spend from orgBudgetGuard AND from EcosystemRepository into the same migrated DB
      recordSqliteSpend(
        {
          id: 'spend-unified-1',
          runId: 'run-unified-1',
          agentRole: 'youtube-agent',
          estimatedCostUsd: 1.75,
          isOvernight: true,
          createdAt: overnightTs,
        },
        db
      );
      await repo.recordCostEntry({
        id: 'spend-unified-2',
        runId: 'run-unified-2',
        agentRole: 'planner-agent',
        provider: 'google',
        model: 'gemini-2.5-pro',
        inputTokens: 4000,
        outputTokens: 1200,
        estimatedCostUsd: 1.25,
        createdAt: overnightTs + 60_000,
      });

      expect(getOvernightSpendUsd(windowStart, db)).toBeCloseTo(3.0, 4);
      const briefing = await briefingService.buildMorningBriefing({ nowMs, dateKey: '2026-12-25' });
      expect(briefing.snapshot.overnightSpendUsd).toBeCloseTo(3.0, 4);
    });

    it('runs OrgJobQueueService against canonical v50 org_job_queue and synchronizes pauseAll with EcosystemRepository', async () => {
      const repo = new EcosystemRepository(db);
      const queue = new OrgJobQueueService(db, { powerBlocker: null, powerMonitor: null });
      const now = Date.now();

      try {
        const enqueued = queue.enqueue(
          {
            idempotencyKey: 'v50-queue-check-1',
            jobKind: 'cron',
            sourceId: 'cron-nightly-digest',
            name: 'Nightly YouTube Analytics Pull',
            directive: 'Sync YouTube analytics snapshot',
            scheduledAt: now - 1000,
            departmentId: 'dept-youtube',
            targetType: 'department_head',
            targetId: 'dept-youtube',
          },
          now
        );
        expect(enqueued.inserted).toBe(true);

        const repoJobs = await repo.listJobQueue();
        expect(repoJobs.some((j) => j.id === enqueued.job.id)).toBe(true);

        queue.pauseAll('Operator pause check', 'qa', now);
        expect(await repo.getPauseAll()).toBe(true);

        queue.resumeAll(now + 1000);
        expect(await repo.getPauseAll()).toBe(false);

        const dispatched = queue.dispatchReady(async () => ({ success: true, runId: 'run-q-1' }), now + 2000);
        expect(dispatched).toEqual([enqueued.job.id]);
        await queue.waitForActiveWorkers();
        expect(queue.getJob(enqueued.job.id)?.status).toBe('completed');
      } finally {
        queue.dispose();
      }
    });
  });

  // ─── 3. Companion Sync Protocol v1 & Role Security ─────────────────────────
  describe('3. Companion Sync Protocol v1 & Least-Privilege Role Security (Migrated DB)', () => {
    let db: ISqliteDriver;
    let repo: EcosystemRepository;
    let vault: ConnectorCredentialVault;
    let companionSync: CompanionSyncService;
    let server: OrgRemoteServerHandle | null = null;
    let tempRoot: string;
    let projectDir: string;

    beforeEach(async () => {
      clearOrgAccessControlMemoryStore();
      db = createMigratedDb();
      repo = new EcosystemRepository(db);
      vault = new ConnectorCredentialVault({ driver: db });
      companionSync = new CompanionSyncService({ driver: db, vault });

      tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-eco-int-comp-'));
      projectDir = path.join(tempRoot, 'apps', 'gym-mentor');
      fs.mkdirSync(projectDir, { recursive: true });
      fs.writeFileSync(path.join(projectDir, 'secrets.env'), 'TOP_SECRET=1', 'utf8');
      await setMasterRoot(tempRoot);

      const bundle: OrgStorageBundle = {
        hierarchy: {
          rootCeo: { id: 'ceo', name: 'Root CEO', role: 'ceo' } as OrgStorageBundle['hierarchy']['rootCeo'],
          lastUpdated: Date.now(),
          departments: [
            {
              id: 'dept-apps',
              name: 'App Development',
              workspacePath: path.join(tempRoot, 'apps'),
              teams: [],
            } as OrgStorageBundle['hierarchy']['departments'][number],
          ],
        },
        projects: [
          {
            id: 'proj-gym-mentor',
            name: 'AI Gym Mentor',
            departmentId: 'dept-apps',
            workspacePath: projectDir,
          } as OrgStorageBundle['projects'][number],
        ],
        members: [],
        cronJobs: [],
        conversations: [],
      };

      server = await startOrgRemoteServer({
        getBundle: async () => bundle,
        getMasterRoot: async () => tempRoot,
        companionSyncService: companionSync,
      });
    });

    afterEach(async () => {
      if (server) {
        await server.stop();
        server = null;
      }
      clearOrgAccessControlMemoryStore();
      db.close();
      if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
    });

    async function pairCompanionToken(): Promise<{ token: string; device?: unknown }> {
      const grant = await createAccessGrant({ name: 'Android Companion', role: 'companion' });
      const { code } = await createCompanionPairingCode(grant.id);
      const pairRes = await fetch(`${server!.url}/api/org-remote/pair`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code,
          deviceName: 'Pixel 9 Pro',
          appId: 'ai_gym_mentor',
          deviceId: 'dev-android-01',
        }),
      });
      expect(pairRes.status).toBe(200);
      const json = (await pairRes.json()) as { sessionToken: string; device?: unknown };
      return { token: json.sessionToken, device: json.device };
    }

    it('ingests events via /sync & /events, deduplicates event_ids, and projects steps/workouts/habits/mood into v51 SQLite tables', async () => {
      // Seed habit row so FK eco_habit_logs.habit_id -> eco_habits.id is satisfied
      await repo.upsertHabit({
        id: 'habit-meditate',
        departmentId: 'dept-life',
        projectId: null,
        goalId: null,
        appId: 'habit_tracker',
        externalSheetId: null,
        name: 'Morning Meditation',
        category: 'Mind',
        cadence: 'daily',
        targetValue: 15,
        targetUnit: 'min',
        targetPerWeek: 7,
        active: true,
        colorToken: null,
      });

      const { token, device } = await pairCompanionToken();
      expect(device).toBeTruthy();

      const authHeaders = {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      };
      const dateKey = '2026-12-24';

      const batchPayload = {
        deviceId: 'dev-android-01',
        appId: 'ai_gym_mentor',
        events: [
          {
            eventId: 'evt-steps-101',
            entityType: 'steps',
            entityId: `steps:${dateKey}`,
            sourceDevice: 'watch',
            payload: { date: dateKey, steps: 9640, activeMinutes: 52, distanceKm: 7.2, calories: 410 },
          },
          {
            eventId: 'evt-workout-101',
            entityType: 'workout_set',
            entityId: 'set-pull-1',
            sourceDevice: 'phone',
            payload: {
              date: dateKey,
              workoutName: 'Pull Day',
              exerciseName: 'Weighted Pull-Ups',
              setNumber: 1,
              weightKg: 15,
              reps: 8,
              durationMin: 48,
            },
          },
          {
            eventId: 'evt-habit-101',
            entityType: 'habit_log',
            sourceDevice: 'phone',
            payload: { date: dateKey, habitId: 'habit-meditate', habitName: 'Morning Meditation', completed: true },
          },
          {
            eventId: 'evt-mood-101',
            entityType: 'mood_log',
            sourceDevice: 'phone',
            payload: { date: dateKey, moodScore: 5, energyScore: 85, note: 'High focus session' },
          },
        ],
      };

      // POST /sync
      const syncRes = await fetch(`${server!.url}/api/org-remote/companion/v1/sync`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(batchPayload),
      });
      expect(syncRes.status).toBe(200);
      const syncJson = (await syncRes.json()) as {
        ok: boolean;
        ackedEventIds: string[];
        dedupedEventIds: string[];
        rejectedEvents: unknown[];
      };
      expect(syncJson.ok).toBe(true);
      expect(syncJson.rejectedEvents).toEqual([]);
      expect(syncJson.ackedEventIds).toEqual(['evt-steps-101', 'evt-workout-101', 'evt-habit-101', 'evt-mood-101']);

      // Replay identical events via POST /events -> must deduplicate cleanly
      const eventsRes = await fetch(`${server!.url}/api/org-remote/companion/v1/events`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(batchPayload),
      });
      expect(eventsRes.status).toBe(200);
      const eventsJson = (await eventsRes.json()) as {
        ackedEventIds: string[];
        dedupedEventIds: string[];
      };
      expect(eventsJson.ackedEventIds).toEqual([]);
      expect(eventsJson.dedupedEventIds).toEqual(['evt-steps-101', 'evt-workout-101', 'evt-habit-101', 'evt-mood-101']);

      // Verify data landed in unified v51 SQLite tables readable by EcosystemRepository
      expect((await repo.getStepsDaily(dateKey))?.steps).toBe(9640);
      expect(await repo.listWorkouts(dateKey, dateKey)).toHaveLength(1);
      expect(await repo.listHabitLogs({ fromDate: dateKey, toDate: dateKey })).toHaveLength(1);
      expect((await repo.getHealthDailyLog(dateKey))?.moodScore).toBe(5);
    });

    it('hard-blocks companion tokens with HTTP 403 on /fs/*, /shell, and /publish/approve', async () => {
      const { token } = await pairCompanionToken();
      const authHeaders = {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      };

      const forbiddenCalls: Array<[string, Record<string, unknown>]> = [
        ['/api/org-remote/fs/scan', { projectId: 'proj-gym-mentor', relativePath: '.' }],
        ['/api/org-remote/fs/list-dir', { projectId: 'proj-gym-mentor', relativePath: '.' }],
        ['/api/org-remote/fs/read', { projectId: 'proj-gym-mentor', relativePath: 'secrets.env' }],
        ['/api/org-remote/fs/write', { projectId: 'proj-gym-mentor', relativePath: 'evil.txt', content: 'x' }],
        ['/api/org-remote/shell', { projectId: 'proj-gym-mentor', command: 'echo pwned' }],
        ['/api/org-remote/publish/approve', { idempotencyKey: 'pub-approve-key-1' }],
      ];

      const responses = await Promise.all(
        forbiddenCalls.map(async ([route, payload]) => {
          const res = await fetch(`${server!.url}${route}`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify(payload),
          });
          return { route, status: res.status };
        })
      );

      for (const { route, status } of responses) {
        expect(status, `Expected HTTP 403 for companion token on ${route}`).toBe(403);
      }
    });

    it('persists paired companion credentials into v50 connector_credentials table via ConnectorCredentialVault', async () => {
      const saved = await vault.setCredential({
        id: 'companion:dev-vault-check',
        connectorType: 'companion_device',
        accountLabel: 'Pixel Watch (gym_mentor)',
        secret: 'ephemeral-session-token-123',
        scopes: ['telemetry:write', 'briefing:read'],
      });
      expect(saved.id).toBe('companion:dev-vault-check');
      expect(saved.hasSecret).toBe(true);
    });
  });

  // ─── 4. End-to-End Morning Briefing Fusion (<100ms Offline-First) ──────────
  describe('4. End-to-End Morning Briefing Fusion (<100ms, Offline-First, Bracket-Free TTS)', () => {
    let db: ISqliteDriver;
    let repo: EcosystemRepository;
    let briefingService: MorningBriefingService;
    let companionSync: CompanionSyncService;

    beforeEach(() => {
      db = createMigratedDb();
      repo = new EcosystemRepository(db);
      briefingService = new MorningBriefingService(repo);
      companionSync = new CompanionSyncService({
        driver: db,
        vault: new ConnectorCredentialVault({ driver: db }),
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
      db.close();
    });

    it('fuses overnight runs, dead-letter job, pending publish approval, and Companion mobile telemetry in <100ms with zero network calls and bracket-free TTS', async () => {
      const nowMs = Date.parse('2026-12-25T07:30:00Z');
      const overnightTs = Date.parse('2026-12-25T02:15:00Z');
      const yesterdayKey = '2026-12-24';

      // 1. Seed completed overnight run + dead-letter failed job
      await repo.enqueueJob({
        idempotencyKey: 'int-job-yt-1',
        sourceType: 'cron',
        sourceId: 'cron-yt-pipeline',
        name: 'YouTube Video Pipeline (Channel A)',
        departmentId: 'dept-youtube',
        projectId: 'proj-yt',
        teamId: null,
        directive: 'Draft script and thumbnail brief',
        timezone: 'Asia/Kolkata',
        category: 'autonomous_safe',
        autonomyPolicy: 'approval_required',
        status: 'completed',
        maxAttempts: 3,
        sideEffectPossible: false,
        scheduledAt: overnightTs,
        nextAttemptAt: overnightTs,
        startedAt: overnightTs,
        finishedAt: overnightTs + 12 * 60_000,
        runId: 'run-yt-night-1',
        lastError: null,
      });

      await repo.enqueueJob({
        idempotencyKey: 'int-job-dead-1',
        sourceType: 'cron',
        sourceId: 'cron-ig-sync',
        name: 'Instagram Insights Sync [Retry Exhausted]',
        departmentId: 'dept-social',
        projectId: 'proj-ig',
        teamId: null,
        directive: 'Fetch Instagram engagement metrics',
        timezone: 'Asia/Kolkata',
        category: 'autonomous_safe',
        autonomyPolicy: 'approval_required',
        status: 'dead_letter',
        maxAttempts: 3,
        sideEffectPossible: false,
        scheduledAt: overnightTs + 20 * 60_000,
        nextAttemptAt: overnightTs + 25 * 60_000,
        startedAt: overnightTs + 20 * 60_000,
        finishedAt: overnightTs + 22 * 60_000,
        runId: 'run-ig-dead-1',
        lastError: 'Instagram token expired (HTTP 401)',
      });

      // 2. Seed pending publish approval
      db.prepare(
        `INSERT INTO publish_records
           (id, idempotency_key, project_id, platform, content_hash, status, preview_binding_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'pub-ig-carousel-1',
        'idem-ig-carousel-1',
        'proj-ig',
        'instagram',
        'sha256:carousel-body',
        'awaiting_approval',
        'sha256:carousel-preview',
        overnightTs + 45 * 60_000,
        overnightTs + 45 * 60_000
      );

      // 3. Seed habit + ingest yesterday's mobile telemetry via CompanionSyncService
      await repo.upsertHabit({
        id: 'h-mobility',
        departmentId: 'dept-life',
        projectId: null,
        goalId: null,
        appId: 'habit_tracker',
        externalSheetId: null,
        name: 'Evening Mobility',
        category: 'Health',
        cadence: 'daily',
        targetValue: 15,
        targetUnit: 'min',
        targetPerWeek: 7,
        active: true,
        colorToken: null,
      });

      const ingest = await companionSync.ingestEvents({
        deviceId: 'dev-pixel-fusion',
        appId: 'ai_gym_mentor',
        events: [
          {
            eventId: 'fusion-steps-1',
            entityType: 'steps',
            entityId: `steps:${yesterdayKey}`,
            sourceDevice: 'watch',
            payload: { date: yesterdayKey, steps: 10250, activeMinutes: 60 },
          },
          {
            eventId: 'fusion-workout-1',
            entityType: 'workout_set',
            entityId: 'fusion-set-1',
            sourceDevice: 'phone',
            payload: {
              date: yesterdayKey,
              workoutName: 'Leg Day',
              exerciseName: 'Back Squat',
              setNumber: 1,
              weightKg: 100,
              reps: 5,
              durationMin: 60,
            },
          },
          {
            eventId: 'fusion-habit-1',
            entityType: 'habit_log',
            sourceDevice: 'phone',
            payload: { date: yesterdayKey, habitId: 'h-mobility', habitName: 'Evening Mobility', completed: true },
          },
          {
            eventId: 'fusion-mood-1',
            entityType: 'mood_log',
            sourceDevice: 'phone',
            payload: { date: yesterdayKey, moodScore: 4, energyScore: 80, note: 'Strong leg session' },
          },
        ],
      });
      expect(ingest.rejectedEvents).toEqual([]);
      expect(ingest.ackedEventIds).toHaveLength(4);

      // 4. Assert zero network calls during Morning Briefing build
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
        throw new Error('Morning briefing must remain strictly offline-first with zero network calls');
      });

      const payload = await briefingService.buildMorningBriefing({
        nowMs,
        dateKey: '2026-12-25',
        kind: 'morning',
      });

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(payload.buildDurationMs).toBeLessThan(100);

      // Kestrel Radial Clock segments & approval/alert counts
      expect(payload.clockGeometry.arcs.length).toBeGreaterThanOrEqual(3);
      expect(payload.snapshot.autoActionsCount).toBe(1);
      expect(payload.snapshot.alertsCount).toBe(1);
      expect(payload.waitingForYou.some((w) => w.kind === 'dead_letter_job')).toBe(true);
      expect(payload.waitingForYou.some((w) => w.kind === 'publish_record')).toBe(true);

      // Companion mobile data fused into Morning Briefing
      expect(payload.snapshot.yesterdaySteps).toBe(10250);
      expect(payload.snapshot.yesterdayGymMinutes).toBe(60);
      expect(payload.snapshot.yesterdayHabitsCompleted).toBe(1);
      expect(payload.snapshot.yesterdayMoodScore).toBe(4);

      // Strict Voice/TTS rule: NO parentheses (), square brackets [], or curly braces {}
      expect(payload.snapshot.spokenSummary.length).toBeGreaterThan(20);
      expect(payload.snapshot.spokenSummary).not.toMatch(/[()[\]{}]/);
    });
  });

  // ─── 5. Graduated Social Autonomy & Freelance Green Zone ───────────────────
  describe('5. Graduated Social Autonomy & Freelance Green Zone Enforcement', () => {
    let db: ISqliteDriver;
    let repo: EcosystemRepository;
    let growthTracker: GrowthTrackerService;
    let freelance: FreelancePipelineService;

    beforeEach(() => {
      db = createMigratedDb();
      repo = new EcosystemRepository(db);
      growthTracker = new GrowthTrackerService(repo);
      freelance = new FreelancePipelineService(repo);
    });

    afterEach(() => {
      db.close();
    });

    it('blocks auto_after_verified on unverified/offline social channels and allows it only once live + verified', async () => {
      await repo.upsertSocialChannel({
        id: 'ch-ig-main',
        departmentId: 'dept-social',
        projectId: null,
        platform: 'instagram',
        accountId: 'ig-acct-99',
        handle: '@shirajbuilds',
        displayName: 'Shiraj Builds IG',
        status: 'unconnected',
        autonomyPolicy: 'approval_required',
        lastSyncedAt: null,
      });

      // Unconnected + unverified -> blocked
      await expect(
        growthTracker.setChannelAutonomyPolicy('ch-ig-main', 'auto_after_verified', { verifiedAccount: false })
      ).rejects.toThrow(/verification/i);

      // Unconnected even with verifiedAccount:true -> still blocked because status !== 'live'
      await expect(
        growthTracker.setChannelAutonomyPolicy('ch-ig-main', 'auto_after_verified', { verifiedAccount: true })
      ).rejects.toThrow(/verification/i);

      // Unverified channel attempting to jump straight to published without publishRecordId is downgraded to scheduled
      const guardedItem = await growthTracker.upsertContentItemWithPolicy({
        id: 'cnt-ig-guarded',
        channelId: 'ch-ig-main',
        channelName: 'Shiraj Builds IG',
        projectId: null,
        platform: 'instagram',
        format: 'reel',
        title: 'AI Morning Routine Reel',
        stage: 'published',
        scriptPath: null,
        artifactPath: null,
        scheduledAt: Date.now() + 3600_000,
        publishedAt: null,
        publishRecordId: null,
        postUrl: null,
        views: 0,
        comments: 0,
        autoGenerated: true,
      });
      expect(guardedItem.stage).toBe('scheduled');
      expect(guardedItem.autonomyPolicy).toBe('approval_required');

      // Once live + verified -> graduation succeeds
      await repo.upsertSocialChannel({
        id: 'ch-ig-main',
        departmentId: 'dept-social',
        projectId: null,
        platform: 'instagram',
        accountId: 'ig-acct-99',
        handle: '@shirajbuilds',
        displayName: 'Shiraj Builds IG',
        status: 'live',
        autonomyPolicy: 'approval_required',
        lastSyncedAt: Date.now(),
      });

      const graduated = await growthTracker.setChannelAutonomyPolicy('ch-ig-main', 'auto_after_verified', {
        verifiedAccount: true,
      });
      expect(graduated.autonomyPolicy).toBe('auto_after_verified');
    });

    it('strictly blocks AI/system/unconfirmed freelance proposal submissions while allowing human-confirmed submit', async () => {
      const lead = await freelance.upsertLeadWithScore({
        id: 'lead-upwork-gz-1',
        contactId: null,
        projectId: null,
        platform: 'upwork',
        title: 'Senior TypeScript + Electron AI Desktop Engineer',
        budgetMin: 1200,
        budgetMax: 2400,
        currency: 'USD',
        stage: 'lead',
        sourceUrl: 'https://www.upwork.com/jobs/gz-1',
        unreadMessagesCount: 0,
        nextFollowupAt: null,
        dedupeKey: 'upwork:gz-1',
      });

      const drafted = await freelance.draftProposal({
        leadId: lead.id,
        bidAmount: 1800,
        highlights: ['Shipped production Electron + SQLite agentic workspaces'],
      });
      expect(drafted.workflowStatus).toBe('draft');
      expect(drafted.proposal.status).toBe('draft');

      // AI actor MUST be rejected
      await expect(
        freelance.markProposalSubmittedByHuman(drafted.proposal.id, {
          confirmedByHuman: true,
          actorKind: 'ai',
        })
      ).rejects.toThrow(/Green-Zone compliance/i);

      // System actor MUST be rejected
      await expect(
        freelance.markProposalSubmittedByHuman(drafted.proposal.id, {
          confirmedByHuman: true,
          actorKind: 'system',
        })
      ).rejects.toThrow(/Green-Zone compliance/i);

      // Unconfirmed human attempt MUST be rejected
      await expect(
        freelance.markProposalSubmittedByHuman(drafted.proposal.id, {
          confirmedByHuman: false,
          actorKind: 'human',
        })
      ).rejects.toThrow(/Green-Zone compliance/i);

      // Explicit human confirmation succeeds
      const copied = await freelance.markProposalCopied(drafted.proposal.id);
      expect(copied.workflowStatus).toBe('copied');

      const submitted = await freelance.markProposalSubmittedByHuman(drafted.proposal.id, {
        confirmedByHuman: true,
        actorKind: 'human',
      });
      expect(submitted.workflowStatus).toBe('submitted_by_human');
      expect(submitted.proposal.status).toBe('submitted');
    });
  });

  // ─── 6. Root CEO Mentor Tools via orgStateToolExecutor ─────────────────────
  describe('6. Root CEO Mentor Tools via orgStateToolExecutor', () => {
    let db: ISqliteDriver;
    let repo: EcosystemRepository;
    let freelance: FreelancePipelineService;

    beforeEach(() => {
      db = createMigratedDb();
      repo = new EcosystemRepository(db);
      EcosystemRepository.setInstance(repo);
      freelance = new FreelancePipelineService(repo);
    });

    afterEach(() => {
      EcosystemRepository.setInstance(null);
      db.close();
    });

    it('executes get_morning_briefing, get_ecosystem_snapshot, log_life_checkin, draft_freelance_proposal, and generate_weekly_mentor_letter with structured outputs', async () => {
      await repo.upsertHabit({
        id: 'h-focus',
        departmentId: 'dept-life',
        projectId: null,
        goalId: null,
        appId: 'habit_tracker',
        externalSheetId: null,
        name: 'Deep Work Block',
        category: 'Mind',
        cadence: 'daily',
        targetValue: 90,
        targetUnit: 'min',
        targetPerWeek: 6,
        active: true,
        colorToken: null,
      });

      await repo.upsertAppProduct({
        id: 'app-habit-flow',
        projectId: null,
        departmentId: 'dept-apps',
        appId: 'habit_flow',
        name: 'Habit Flow',
        kind: 'mobile_app',
        platforms: ['android'],
        status: 'beta',
        activeVersion: '1.4.0',
        isFeaturedActive: true,
        exePath: null,
        uriScheme: null,
        webUrl: null,
        repoUrl: null,
        driveFolderId: null,
        spreadsheetId: null,
        allowedActions: ['open'],
      });

      await freelance.upsertLeadWithScore({
        id: 'lead-mentor-tool-1',
        contactId: null,
        projectId: null,
        platform: 'upwork',
        title: 'React + AI Analytics Dashboard Consultant',
        budgetMin: 1000,
        budgetMax: 1600,
        currency: 'USD',
        stage: 'qualified',
        sourceUrl: 'https://www.upwork.com/jobs/mentor-1',
        unreadMessagesCount: 1,
        nextFollowupAt: null,
        dedupeKey: 'upwork:mentor-1',
      });

      // 1. log_life_checkin
      const checkin = (await executeOrgStateTool('log_life_checkin', {
        dateKey: '2026-12-25',
        moodScore: 5,
        energyScore: 4,
        sleepHours: 7.6,
        waterGlasses: 8,
        exerciseMinutes: 45,
        steps: 8900,
        emotionTags: ['focused', 'grateful'],
        habitId: 'h-focus',
        habitCompleted: true,
      })) as {
        health: { moodScore: number; steps: number };
        readiness: { score: number };
        habitResult: { log: { completed: boolean } } | null;
      };
      expect(checkin.health.moodScore).toBe(5);
      expect(checkin.readiness.score).toBeGreaterThanOrEqual(70);
      expect(checkin.habitResult?.log.completed).toBe(true);

      // 2. draft_freelance_proposal
      const proposal = (await executeOrgStateTool('draft_freelance_proposal', {
        leadId: 'lead-mentor-tool-1',
        bidAmount: 1400,
      })) as {
        workflowStatus: string;
        greenZoneNotice: string;
        proposal: { status: string; leadId: string };
      };
      expect(proposal.workflowStatus).toBe('draft');
      expect(proposal.proposal.status).toBe('draft');
      expect(proposal.greenZoneNotice).toContain('Green-Zone');

      // 3. get_morning_briefing
      const briefing = (await executeOrgStateTool('get_morning_briefing', {
        dateKey: '2026-12-25',
        energyPct: 80,
      })) as {
        snapshot: { dateKey: string; spokenSummary: string; morningEnergyPct: number | null };
        clockGeometry: { arcs: unknown[] };
        buildDurationMs: number;
      };
      expect(briefing.snapshot.dateKey).toBe('2026-12-25');
      expect(briefing.snapshot.morningEnergyPct).toBe(80);
      expect(briefing.snapshot.spokenSummary).not.toMatch(/[()[\]{}]/);

      // 4. get_ecosystem_snapshot
      const snapshot = (await executeOrgStateTool('get_ecosystem_snapshot', {
        dateKey: '2026-12-25',
      })) as {
        overview: { dateKey: string };
        apps: Array<{ id: string; readinessScore: number }>;
        freelance: { totalLeads: number; draftProposalsCount: number };
        health: { habitsCount: number; readiness: { score: number } };
      };
      expect(snapshot.overview.dateKey).toBe('2026-12-25');
      expect(snapshot.apps.some((a) => a.id === 'app-habit-flow')).toBe(true);
      expect(snapshot.freelance.totalLeads).toBe(1);
      expect(snapshot.freelance.draftProposalsCount).toBe(1);
      expect(snapshot.health.habitsCount).toBe(1);

      // 5. generate_weekly_mentor_letter
      const letter = (await executeOrgStateTool('generate_weekly_mentor_letter', {
        referenceDateKey: '2026-12-25',
      })) as {
        headline: string;
        letterMarkdown: string;
        balanceWheel: { slices: unknown[] };
        recommendedNextWeekActions: string[];
      };
      expect(letter.letterMarkdown).toContain('# Weekly Mentor Letter');
      expect(letter.balanceWheel.slices).toHaveLength(5);
      expect(letter.recommendedNextWeekActions.length).toBeGreaterThan(0);
    });

    it('rejects draft_freelance_proposal when leadId is missing or unknown', async () => {
      await expect(executeOrgStateTool('draft_freelance_proposal', {})).rejects.toThrow(/leadId/i);
      await expect(executeOrgStateTool('draft_freelance_proposal', { leadId: 'lead-does-not-exist' })).rejects.toThrow(
        /not found/i
      );
    });
  });
});
