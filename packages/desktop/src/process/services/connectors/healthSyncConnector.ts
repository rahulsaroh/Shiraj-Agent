/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import type { EcoHealthDailyLog, EcoStepsDaily, EcoWorkout } from '@/common/ecosystem/types';
import { createLogger } from '@/common/utils/logger';
import { EcosystemRepository } from '../ecosystem/ecosystemRepository';
import { connectorCredentialVault, type ConnectorCredentialVault } from './connectorCredentialVault';
import { connectorRuntime, createConnectorHttpError, type ConnectorRuntime } from './connectorRuntime';

const logger = createLogger('healthSyncConnector');

// ─── Android Health Connect / Step Count Types ──────────────────────────────

export type HealthConnectPayload = {
  dateKey?: string;
  sourceDevice?: string;
  steps?: number;
  goalSteps?: number;
  distanceKm?: number;
  activeMinutes?: number;
  calories?: number;
  hourlySteps?: number[];
  sleepHours?: number | null;
  restingHr?: number | null;
  hrvMs?: number | null;
  weightKg?: number | null;
  bodyFatPct?: number | null;
  moodScore?: number | null;
  energyScore?: number | null;
  stressScore?: number | null;
  emotionTags?: string[];
  journalNote?: string | null;
  workouts?: Array<{
    syncId?: string;
    workoutName: string;
    kind?: EcoWorkout['kind'];
    durationMinutes: number;
    calories?: number | null;
    distanceKm?: number | null;
    avgHr?: number | null;
    peakHr?: number | null;
    notes?: string | null;
  }>;
};

// ─── AI Gym Mentor `watch_connectivity` Message Contract ────────────────────

export type GymMentorWatchMessage =
  | {
      type: 'hr_update';
      bpm: number;
      timestamp?: number;
      workoutSyncId?: string;
      deviceName?: string;
    }
  | {
      type: 'standalone_workout_dump';
      workoutSyncId: string;
      dateKey?: string;
      workoutName: string;
      kind?: EcoWorkout['kind'];
      durationMinutes: number;
      avgHr?: number | null;
      peakHr?: number | null;
      calories?: number | null;
      sets?: Array<{
        syncId?: string;
        exerciseName: string;
        setNumber: number;
        weight?: number | null;
        unit?: 'kg' | 'lbs';
        reps?: number | null;
        rir?: number | null;
        isPr?: boolean;
      }>;
      notes?: string | null;
      deviceName?: string;
    }
  | {
      type: 'active_plan_sync';
      requestedBy?: string;
      dateKey?: string;
    };

export type ActivePlanSyncPayload = {
  type: 'active_plan_sync';
  generatedAt: number;
  dateKey: string;
  targetWorkoutName: string;
  recentExercises: Array<{
    exerciseName: string;
    lastWeight: number | null;
    unit: 'kg' | 'lbs';
    lastReps: number | null;
  }>;
  dailyStepGoal: number;
  pendingHabitsCount: number;
};

export type WatchMessageResult =
  | { type: 'hr_update'; bpm: number; recordedAt: number }
  | { type: 'standalone_workout_dump'; workoutsUpserted: number; workoutSyncId: string }
  | { type: 'active_plan_sync'; plan: ActivePlanSyncPayload };

// ─── Wear OS 3-Tile JSON Formatter ──────────────────────────────────────────

export type WearOsTilesPayload = {
  schemaVersion: 1;
  dateKey: string;
  generatedAt: number;
  tiles: {
    dailyScoreStepsRing: {
      tileId: 'daily_score_steps_ring';
      title: string;
      dailyScore: number;
      steps: number;
      goalSteps: number;
      stepsPct: number;
      exerciseMinutes: number;
      habitsCompleted: number;
      habitsTotal: number;
      moodScore: number | null;
    };
    top3Tasks: {
      tileId: 'top3_tasks';
      title: string;
      items: Array<{
        id: string;
        title: string;
        priority: string;
        status: string;
        quickCompleteSupported: true;
      }>;
      totalPendingCount: number;
    };
    quickExerciseJarvis: {
      tileId: 'quick_exercise_jarvis';
      title: string;
      pausedAll: boolean;
      offWristPublishLocked: true;
      sttEndpoint: '/api/stt/stream';
      quickActions: Array<{
        id: string;
        label: string;
        entityType: 'workout' | 'habit_log' | 'jarvis_note' | 'control';
        presetPayload: Record<string, unknown>;
      }>;
    };
  };
};

function todayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * Health, Steps, Wearable & Wear OS Connector:
 * - Unifies Android Health Connect / `Step count` companion sync payloads
 * - Ingests AI Gym Mentor `watch_connectivity` messages (`hr_update`, `standalone_workout_dump`, `active_plan_sync`)
 * - Formats compact Wear OS 3-Tile JSON (`Daily Score + Steps Ring`, `Top-3 Tasks`, `Quick Exercise / Jarvis Voice`)
 * - Optional Fitbit / Oura OAuth daily sync guarded by `ConnectorRuntime`
 * - Safe single-file Drive vault snapshot fallback (no recursive globbing on `G:\My Drive`)
 */
export class HealthSyncConnector {
  private static instance: HealthSyncConnector | null = null;
  private readonly repo: EcosystemRepository;
  private readonly runtime: ConnectorRuntime;
  private readonly vault: ConnectorCredentialVault;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: {
    repo?: EcosystemRepository;
    runtime?: ConnectorRuntime;
    vault?: ConnectorCredentialVault;
    fetchImpl?: typeof fetch;
  }) {
    this.repo = options?.repo ?? EcosystemRepository.getInstance();
    this.runtime = options?.runtime ?? connectorRuntime;
    this.vault = options?.vault ?? connectorCredentialVault;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  public static getInstance(): HealthSyncConnector {
    if (!HealthSyncConnector.instance) {
      HealthSyncConnector.instance = new HealthSyncConnector();
    }
    return HealthSyncConnector.instance;
  }

  /**
   * Ingest Android Health Connect / `Step count` companion payloads into
   * `eco_steps_daily`, `eco_health_daily_logs`, and `eco_workouts`.
   */
  public async ingestHealthConnectBatch(
    payload: HealthConnectPayload,
    now = Date.now()
  ): Promise<{ steps: EcoStepsDaily | null; healthLog: EcoHealthDailyLog; workoutsUpserted: number }> {
    const dateKey = payload.dateKey?.trim().slice(0, 10) || todayKey(now);
    const sourceDevice = payload.sourceDevice?.trim() || 'android_health_connect';
    let stepsRecord: EcoStepsDaily | null = null;

    if (typeof payload.steps === 'number' && Number.isFinite(payload.steps)) {
      const existing = await this.repo.getStepsDaily(dateKey);
      stepsRecord = await this.repo.upsertStepsDaily({
        dateKey,
        steps: Math.max(existing?.steps ?? 0, Math.round(payload.steps)),
        goalSteps: Math.max(100, Math.round(payload.goalSteps ?? existing?.goalSteps ?? 8000)),
        distanceKm: Math.max(existing?.distanceKm ?? 0, payload.distanceKm ?? 0),
        activeMinutes: Math.max(existing?.activeMinutes ?? 0, Math.round(payload.activeMinutes ?? 0)),
        calories: Math.max(existing?.calories ?? 0, Math.round(payload.calories ?? 0)),
        hourlySteps: payload.hourlySteps ?? existing?.hourlySteps ?? [],
        sourceDevice,
        syncId: `steps:${sourceDevice}:${dateKey}`,
        updatedAt: now,
      });
    }

    let workoutsUpserted = 0;
    let extraWorkoutMinutes = 0;
    for (const w of payload.workouts ?? []) {
      const syncId =
        w.syncId?.trim() || `hc_workout:${dateKey}:${w.workoutName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      await this.repo.upsertWorkout({
        syncId,
        workoutSyncId: syncId,
        dateKey,
        startTime: null,
        workoutName: w.workoutName,
        kind: w.kind ?? 'cardio',
        durationMinutes: Math.max(0, w.durationMinutes),
        exerciseName: w.workoutName,
        setNumber: null,
        setType: null,
        weight: null,
        unit: 'kg',
        reps: null,
        rpe: null,
        rir: null,
        isPr: false,
        distanceKm: w.distanceKm ?? null,
        calories: w.calories ?? null,
        avgHr: w.avgHr ?? null,
        peakHr: w.peakHr ?? null,
        notes: w.notes ?? null,
        source: sourceDevice,
        updatedAt: now,
      });
      workoutsUpserted += 1;
      extraWorkoutMinutes += Math.max(0, w.durationMinutes);
    }

    const existingHealth = await this.repo.getHealthDailyLog(dateKey);
    const healthLog = await this.repo.upsertHealthDailyLog({
      dateKey,
      steps: stepsRecord?.steps ?? existingHealth?.steps ?? 0,
      exerciseMinutes: Math.max(
        existingHealth?.exerciseMinutes ?? 0,
        Math.round(payload.activeMinutes ?? 0),
        Math.round(extraWorkoutMinutes)
      ),
      activeCalories: Math.max(existingHealth?.activeCalories ?? 0, Math.round(payload.calories ?? 0)),
      sleepHours: payload.sleepHours !== undefined ? payload.sleepHours : (existingHealth?.sleepHours ?? null),
      restingHr: payload.restingHr !== undefined ? payload.restingHr : (existingHealth?.restingHr ?? null),
      hrvMs: payload.hrvMs !== undefined ? payload.hrvMs : (existingHealth?.hrvMs ?? null),
      weightKg: payload.weightKg !== undefined ? payload.weightKg : (existingHealth?.weightKg ?? null),
      bodyFatPct: payload.bodyFatPct !== undefined ? payload.bodyFatPct : (existingHealth?.bodyFatPct ?? null),
      moodScore: payload.moodScore !== undefined ? payload.moodScore : (existingHealth?.moodScore ?? null),
      energyScore: payload.energyScore !== undefined ? payload.energyScore : (existingHealth?.energyScore ?? null),
      stressScore: payload.stressScore !== undefined ? payload.stressScore : (existingHealth?.stressScore ?? null),
      emotionTags: payload.emotionTags ?? existingHealth?.emotionTags ?? [],
      journalNote: payload.journalNote !== undefined ? payload.journalNote : (existingHealth?.journalNote ?? null),
      source: sourceDevice,
      syncId: existingHealth?.syncId ?? `health:${dateKey}`,
      updatedAt: now,
    });

    return { steps: stepsRecord, healthLog, workoutsUpserted };
  }

  /**
   * Handle AI Gym Mentor `watch_connectivity` payloads:
   * - `hr_update`: caches live heart rate telemetry in `ConnectorRuntime` snapshot
   * - `standalone_workout_dump`: upserts offline watch sets/workout into `eco_workouts` + `eco_health_daily_logs`
   * - `active_plan_sync`: builds compact outbound workout plan payload to send back to Wear OS / watchOS
   */
  public async ingestGymMentorWatchMessage(
    message: GymMentorWatchMessage,
    now = Date.now()
  ): Promise<WatchMessageResult> {
    if (message.type === 'hr_update') {
      const recordedAt = message.timestamp ?? now;
      this.runtime.recordSuccess({
        connectorId: 'wearos:gym_mentor',
        connectorType: 'wearos',
        label: message.deviceName ?? 'Wear OS Watch',
        entityKey: 'latest_hr',
        data: {
          bpm: Math.round(message.bpm),
          workoutSyncId: message.workoutSyncId ?? null,
          recordedAt,
        },
        quotaCost: 0,
        now: recordedAt,
      });
      return { type: 'hr_update', bpm: Math.round(message.bpm), recordedAt };
    }

    if (message.type === 'standalone_workout_dump') {
      const dateKey = message.dateKey?.trim().slice(0, 10) || todayKey(now);
      const source = `watch_connectivity:${message.deviceName ?? 'wearos'}`;
      let workoutsUpserted = 0;

      if (message.sets && message.sets.length > 0) {
        for (const set of message.sets) {
          const syncId =
            set.syncId?.trim() ||
            `${message.workoutSyncId}:${set.exerciseName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}:${set.setNumber}`;
          await this.repo.upsertWorkout({
            syncId,
            workoutSyncId: message.workoutSyncId,
            dateKey,
            startTime: null,
            workoutName: message.workoutName,
            kind: message.kind ?? 'strength',
            durationMinutes: Math.max(0, message.durationMinutes),
            exerciseName: set.exerciseName,
            setNumber: set.setNumber,
            setType: 'working',
            weight: set.weight ?? null,
            unit: set.unit ?? 'kg',
            reps: set.reps ?? null,
            rpe: null,
            rir: set.rir ?? null,
            isPr: Boolean(set.isPr),
            distanceKm: null,
            calories: message.calories ?? null,
            avgHr: message.avgHr ?? null,
            peakHr: message.peakHr ?? null,
            notes: message.notes ?? null,
            source,
            updatedAt: now,
          });
          workoutsUpserted += 1;
        }
      } else {
        await this.repo.upsertWorkout({
          syncId: message.workoutSyncId,
          workoutSyncId: message.workoutSyncId,
          dateKey,
          startTime: null,
          workoutName: message.workoutName,
          kind: message.kind ?? 'cardio',
          durationMinutes: Math.max(0, message.durationMinutes),
          exerciseName: message.workoutName,
          setNumber: null,
          setType: null,
          weight: null,
          unit: 'kg',
          reps: null,
          rpe: null,
          rir: null,
          isPr: false,
          distanceKm: null,
          calories: message.calories ?? null,
          avgHr: message.avgHr ?? null,
          peakHr: message.peakHr ?? null,
          notes: message.notes ?? null,
          source,
          updatedAt: now,
        });
        workoutsUpserted = 1;
      }

      const existingHealth = await this.repo.getHealthDailyLog(dateKey);
      await this.repo.upsertHealthDailyLog({
        dateKey,
        exerciseMinutes: Math.max(existingHealth?.exerciseMinutes ?? 0, Math.round(message.durationMinutes)),
        activeCalories: Math.max(existingHealth?.activeCalories ?? 0, Math.round(message.calories ?? 0)),
        source,
        updatedAt: now,
      });

      return {
        type: 'standalone_workout_dump',
        workoutsUpserted,
        workoutSyncId: message.workoutSyncId,
      };
    }

    // active_plan_sync
    const dateKey = message.dateKey?.trim().slice(0, 10) || todayKey(now);
    const recentWorkouts = await this.repo.listWorkouts(undefined, undefined, 25);
    const seenExercises = new Map<
      string,
      { exerciseName: string; lastWeight: number | null; unit: 'kg' | 'lbs'; lastReps: number | null }
    >();
    for (const w of recentWorkouts) {
      if (!w.exerciseName || seenExercises.has(w.exerciseName)) continue;
      seenExercises.set(w.exerciseName, {
        exerciseName: w.exerciseName,
        lastWeight: w.weight,
        unit: w.unit,
        lastReps: w.reps,
      });
      if (seenExercises.size >= 8) break;
    }

    const stepsRow = await this.repo.getStepsDaily(dateKey);
    const habits = await this.repo.listHabits(false);
    const todayLogs = await this.repo.listHabitLogs({ fromDate: dateKey, toDate: dateKey });
    const completedIds = new Set(todayLogs.filter((l) => l.completed).map((l) => l.habitId));

    const plan: ActivePlanSyncPayload = {
      type: 'active_plan_sync',
      generatedAt: now,
      dateKey,
      targetWorkoutName: recentWorkouts[0]?.workoutName ?? 'Daily Strength & Mobility',
      recentExercises: Array.from(seenExercises.values()),
      dailyStepGoal: stepsRow?.goalSteps ?? 8000,
      pendingHabitsCount: habits.filter((h) => !completedIds.has(h.id)).length,
    };

    return { type: 'active_plan_sync', plan };
  }

  /**
   * Builds the compact 3-Tile JSON payload for Wear OS:
   * 1. `Daily Score + Steps Ring`
   * 2. `Top-3 Tasks`
   * 3. `Quick Exercise / Jarvis Voice` (with `offWristPublishLocked: true`)
   */
  public async buildWearOsTilesPayload(dateKey: string = todayKey(), now = Date.now()): Promise<WearOsTilesPayload> {
    const [stepsRow, healthRow, habits, todayLogs] = await Promise.all([
      this.repo.getStepsDaily(dateKey),
      this.repo.getHealthDailyLog(dateKey),
      this.repo.listHabits(false),
      this.repo.listHabitLogs({ fromDate: dateKey, toDate: dateKey }),
    ]);

    const steps = stepsRow?.steps ?? healthRow?.steps ?? 0;
    const goalSteps = Math.max(1, stepsRow?.goalSteps ?? 8000);
    const stepsPct = Math.min(100, Math.round((steps / goalSteps) * 100));
    const exerciseMinutes = Math.round(healthRow?.exerciseMinutes ?? stepsRow?.activeMinutes ?? 0);
    const habitsTotal = habits.length;
    const habitsCompleted = todayLogs.filter((l) => l.completed).length;
    const habitPct = habitsTotal > 0 ? Math.min(100, Math.round((habitsCompleted / habitsTotal) * 100)) : 0;
    const workoutPct = Math.min(100, Math.round((exerciseMinutes / 45) * 100));
    const dailyScore = Math.round(stepsPct * 0.4 + habitPct * 0.4 + workoutPct * 0.2);

    let topTasks: Array<{ id: string; title: string; priority: string; status: string }> = [];
    let totalPendingCount = 0;
    let pausedAll = false;
    try {
      const db = await this.repo.getDriver();
      topTasks = db
        .prepare(
          `SELECT id, title, priority, status FROM org_tasks
           WHERE status IN ('planned', 'in_progress', 'ready_for_review')
           ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, updated_at DESC
           LIMIT 3`
        )
        .all() as Array<{ id: string; title: string; priority: string; status: string }>;

      const cntRow = db
        .prepare("SELECT COUNT(*) AS cnt FROM org_tasks WHERE status IN ('planned', 'in_progress', 'ready_for_review')")
        .get() as { cnt: number } | undefined;
      totalPendingCount = Number(cntRow?.cnt ?? topTasks.length);
      pausedAll = await this.repo.getPauseAll();
    } catch {
      // Minimal test SQLite fixture may not have org_tasks/org_state
    }

    return {
      schemaVersion: 1,
      dateKey,
      generatedAt: now,
      tiles: {
        dailyScoreStepsRing: {
          tileId: 'daily_score_steps_ring',
          title: 'Daily Score + Steps Ring',
          dailyScore,
          steps,
          goalSteps,
          stepsPct,
          exerciseMinutes,
          habitsCompleted,
          habitsTotal,
          moodScore: healthRow?.moodScore ?? null,
        },
        top3Tasks: {
          tileId: 'top3_tasks',
          title: 'Top-3 Tasks',
          items: topTasks.map((t) => ({
            ...t,
            quickCompleteSupported: true,
          })),
          totalPendingCount,
        },
        quickExerciseJarvis: {
          tileId: 'quick_exercise_jarvis',
          title: 'Quick Exercise / Jarvis Voice',
          pausedAll,
          offWristPublishLocked: true,
          sttEndpoint: '/api/stt/stream',
          quickActions: [
            {
              id: 'log_workout_30',
              label: 'Log 30m Workout',
              entityType: 'workout',
              presetPayload: { workoutName: 'Watch Workout', durationMin: 30 },
            },
            {
              id: 'log_workout_45',
              label: 'Log 45m Gym',
              entityType: 'workout',
              presetPayload: { workoutName: 'Gym Session', durationMin: 45 },
            },
            {
              id: 'ask_jarvis_voice',
              label: 'Jarvis Voice',
              entityType: 'jarvis_note',
              presetPayload: { mode: 'voice_ptt' },
            },
          ],
        },
      },
    };
  }

  private async fetchJson<T>(url: string, accessToken: string): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      });
    } catch (err) {
      throw createConnectorHttpError(err instanceof Error ? err.message : String(err), { isOffline: true });
    }
    if (!res.ok) {
      const body = await res.text().catch((): string => '');
      throw createConnectorHttpError(`Health API error ${res.status}: ${body.slice(0, 200)}`, {
        httpStatus: res.status,
        retryAfter: res.headers?.get?.('retry-after') ?? null,
      });
    }
    return (await res.json()) as T;
  }

  /** Optional Fitbit OAuth daily summary sync (steps, active minutes, calories). */
  public async syncFitbitDailySummary(options?: { dateKey?: string; accessToken?: string; now?: number }): Promise<{
    healthLog: EcoHealthDailyLog | null;
    sourceStatus: string;
    fromCache: boolean;
    lastError: string | null;
  }> {
    const now = options?.now ?? Date.now();
    const dateKey = options?.dateKey ?? todayKey(now);

    const exec = await this.runtime.executeWithCache<EcoHealthDailyLog>(
      {
        connectorId: 'fitbit:default',
        connectorType: 'fitbit',
        label: 'Fitbit Health',
        entityKey: `daily:${dateKey}`,
        quotaCost: 1,
        now,
      },
      async () => {
        const token = options?.accessToken ?? (await this.vault.getCredential('fitbit:default'))?.secret ?? '';
        if (!token) throw createConnectorHttpError('Fitbit OAuth token missing.', { httpStatus: 401 });

        const data = await this.fetchJson<{
          summary?: {
            steps?: number;
            fairlyActiveMinutes?: number;
            veryActiveMinutes?: number;
            activityCalories?: number;
          };
        }>(`https://api.fitbit.com/1/user/-/activities/date/${encodeURIComponent(dateKey)}.json`, token);

        const steps = Number(data.summary?.steps ?? 0) || 0;
        const activeMinutes =
          (Number(data.summary?.fairlyActiveMinutes ?? 0) || 0) + (Number(data.summary?.veryActiveMinutes ?? 0) || 0);
        const calories = Number(data.summary?.activityCalories ?? 0) || 0;

        const { healthLog } = await this.ingestHealthConnectBatch(
          {
            dateKey,
            sourceDevice: 'fitbit',
            steps,
            activeMinutes,
            calories,
          },
          now
        );
        return healthLog;
      }
    );

    return {
      healthLog: exec.data,
      sourceStatus: exec.sourceStatus,
      fromCache: exec.fromCache,
      lastError: exec.lastError,
    };
  }

  /** Optional Oura Ring OAuth daily readiness & sleep sync. */
  public async syncOuraDailyReadiness(options?: { dateKey?: string; accessToken?: string; now?: number }): Promise<{
    healthLog: EcoHealthDailyLog | null;
    sourceStatus: string;
    fromCache: boolean;
    lastError: string | null;
  }> {
    const now = options?.now ?? Date.now();
    const dateKey = options?.dateKey ?? todayKey(now);

    const exec = await this.runtime.executeWithCache<EcoHealthDailyLog>(
      {
        connectorId: 'oura:default',
        connectorType: 'oura',
        label: 'Oura Ring',
        entityKey: `readiness:${dateKey}`,
        quotaCost: 1,
        now,
      },
      async () => {
        const token = options?.accessToken ?? (await this.vault.getCredential('oura:default'))?.secret ?? '';
        if (!token) throw createConnectorHttpError('Oura OAuth token missing.', { httpStatus: 401 });

        const data = await this.fetchJson<{
          data?: Array<{ score?: number; day?: string }>;
        }>(
          `https://api.ouraring.com/v2/usercollection/daily_readiness?start_date=${encodeURIComponent(dateKey)}&end_date=${encodeURIComponent(dateKey)}`,
          token
        );

        const readinessScore = Number(data.data?.[0]?.score ?? 0) || 0;
        const energyScore = readinessScore > 0 ? Math.max(1, Math.min(5, Math.round(readinessScore / 20))) : null;

        const { healthLog } = await this.ingestHealthConnectBatch(
          {
            dateKey,
            sourceDevice: 'oura',
            energyScore,
          },
          now
        );
        return healthLog;
      }
    );

    return {
      healthLog: exec.data,
      sourceStatus: exec.sourceStatus,
      fromCache: exec.fromCache,
      lastError: exec.lastError,
    };
  }

  /**
   * Drive/Local vault single-file snapshot fallback (e.g. `Mentor_Hub/vault/<app>/snapshot.json`).
   * Reads ONLY the explicit file path provided — never runs recursive directory traversals on cloud mounts.
   */
  public async importDriveSnapshotFallback(
    snapshotFilePath: string,
    now = Date.now()
  ): Promise<{ imported: boolean; healthLog: EcoHealthDailyLog | null }> {
    if (!snapshotFilePath.trim() || !fs.existsSync(snapshotFilePath)) {
      return { imported: false, healthLog: null };
    }
    try {
      const raw = fs.readFileSync(snapshotFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as HealthConnectPayload;
      const { healthLog } = await this.ingestHealthConnectBatch(
        {
          ...parsed,
          sourceDevice: parsed.sourceDevice ?? 'drive_snapshot_fallback',
        },
        now
      );
      return { imported: true, healthLog };
    } catch (err) {
      logger.warn(`[HealthSyncConnector] Snapshot fallback import failed for ${snapshotFilePath}:`, err);
      return { imported: false, healthLog: null };
    }
  }
}

export const healthSyncConnector = HealthSyncConnector.getInstance();
