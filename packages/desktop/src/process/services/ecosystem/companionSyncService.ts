/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import path from 'node:path';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { getDataPath } from '@process/utils';
import { createLogger } from '@/common/utils/logger';
import { connectorCredentialVault, type ConnectorCredentialVault } from '../connectors/connectorCredentialVault';
import { PAUSE_ALL_STATE_KEY } from './orgJobQueueService';

const logger = createLogger('companionSyncService');

export type CompanionEntityType =
  | 'steps'
  | 'health_metric'
  | 'workout'
  | 'workout_set'
  | 'habit_log'
  | 'mood_log'
  | 'health_daily'
  | 'task_complete'
  | 'task_create'
  | 'jarvis_note';

export type CompanionEventInput = {
  eventId: string;
  entityType: CompanionEntityType;
  entityId?: string;
  op?: 'upsert' | 'delete';
  sourceDevice?: 'phone' | 'watch' | 'pc' | 'shortcut';
  updatedAt?: string | number;
  payload: Record<string, unknown>;
};

export type CompanionSyncBatchRequest = {
  deviceId: string;
  appId: string;
  schemaVersion?: number;
  sinceCursor?: string | null;
  events: CompanionEventInput[];
};

export type CompanionIngestResult = {
  ackedEventIds: string[];
  dedupedEventIds: string[];
  rejectedEvents: Array<{ eventId: string; reason: string }>;
};

export type CompanionSyncBatchResponse = CompanionIngestResult & {
  ok: true;
  nextCursor: string;
  serverDelta: {
    habitsToday: Array<{ habitId: string; habitName: string; completed: boolean }>;
    pendingTasks: Array<{ id: string; title: string; status: string; priority: string }>;
    pausedAll: boolean;
  };
};

export type CompanionDeviceRecord = {
  deviceId: string;
  grantId: string;
  appId: string;
  deviceName: string;
  transport: string;
  scopes: string[];
  tokenVaultId: string | null;
  pairedAt: number;
  lastSeenAt: number;
  revokedAt: number | null;
};

export type CompanionBriefingSummary = {
  date: string;
  generatedAt: string;
  stepsToday: number;
  stepsGoal: number;
  workoutsToday: number;
  habitsCompletedToday: number;
  habitsTrackedToday: number;
  latestMoodScore: number | null;
  latestEnergyScore: number | null;
  pendingTaskCount: number;
  pausedAll: boolean;
};

function todayIsoDate(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function parseTimestampMs(raw: string | number | undefined, fallback = Date.now()): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function numOrDefault(val: unknown, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function nullableNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

/**
 * Companion Sync Protocol v1 backend service.
 *
 * Handles idempotent event ingestion from custom mobile apps (Gym Mentor,
 * Habit Tracker, Habit Flow, Step count, Medicine Tracker), Wear OS tiles,
 * and Apple Watch Shortcuts into unified SQLite `eco_*` tables.
 */
export class CompanionSyncService {
  private static instance: CompanionSyncService | null = null;
  private driver: ISqliteDriver | null = null;
  private readonly vault: ConnectorCredentialVault;
  private schemaReady = false;

  constructor(options?: { driver?: ISqliteDriver; vault?: ConnectorCredentialVault }) {
    if (options?.driver) this.driver = options.driver;
    this.vault = options?.vault ?? connectorCredentialVault;
  }

  public static getInstance(): CompanionSyncService {
    if (!CompanionSyncService.instance) {
      CompanionSyncService.instance = new CompanionSyncService();
    }
    return CompanionSyncService.instance;
  }

  private async getDriver(): Promise<ISqliteDriver> {
    if (this.driver) {
      this.ensureBootstrapTables(this.driver);
      return this.driver;
    }
    const { BetterSqlite3Driver } = await import('@process/services/database/drivers/BetterSqlite3Driver');
    this.driver = new BetterSqlite3Driver(path.join(getDataPath(), 'aionui.db'));
    this.ensureBootstrapTables(this.driver);
    return this.driver;
  }

  /** Bootstrap canonical `migrationsV51.ts` tables character-for-character when running on minimal test DBs. */
  private ensureBootstrapTables(db: ISqliteDriver): void {
    if (this.schemaReady) return;
    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_companion_devices (
        id TEXT PRIMARY KEY,
        device_id TEXT UNIQUE NOT NULL,
        app_id TEXT NOT NULL,
        name TEXT NOT NULL,
        platform TEXT NOT NULL DEFAULT 'android',
        transport TEXT NOT NULL DEFAULT 'tailscale',
        scopes TEXT NOT NULL DEFAULT '[]',
        token_hash TEXT,
        last_seen_at INTEGER,
        revoked_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_eco_companion_devices_app ON eco_companion_devices(app_id);

      CREATE TABLE IF NOT EXISTS eco_companion_events (
        event_id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        app_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        op TEXT NOT NULL DEFAULT 'upsert',
        source_device TEXT NOT NULL,
        payload TEXT NOT NULL DEFAULT '{}',
        received_at INTEGER NOT NULL,
        processed_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_eco_companion_events_entity ON eco_companion_events(entity_type, entity_id);
      CREATE INDEX IF NOT EXISTS idx_eco_companion_events_received ON eco_companion_events(received_at DESC);

      CREATE TABLE IF NOT EXISTS eco_steps_daily (
        date_key TEXT PRIMARY KEY,
        steps INTEGER NOT NULL DEFAULT 0,
        goal_steps INTEGER NOT NULL DEFAULT 8000,
        distance_km REAL NOT NULL DEFAULT 0,
        active_minutes INTEGER NOT NULL DEFAULT 0,
        calories REAL NOT NULL DEFAULT 0,
        hourly_steps TEXT NOT NULL DEFAULT '[]',
        source_device TEXT NOT NULL DEFAULT 'phone',
        sync_id TEXT UNIQUE NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS eco_workouts (
        id TEXT PRIMARY KEY,
        sync_id TEXT UNIQUE NOT NULL,
        workout_sync_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        start_time TEXT,
        workout_name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'strength',
        duration_minutes REAL NOT NULL DEFAULT 0,
        exercise_name TEXT,
        set_number INTEGER,
        set_type TEXT,
        weight REAL,
        unit TEXT NOT NULL DEFAULT 'kg',
        reps INTEGER,
        rpe REAL,
        rir REAL,
        is_pr INTEGER NOT NULL DEFAULT 0,
        distance_km REAL,
        calories REAL,
        avg_hr REAL,
        peak_hr REAL,
        notes TEXT,
        source TEXT NOT NULL DEFAULT 'aionui',
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_eco_workouts_date ON eco_workouts(date_key DESC);
      CREATE INDEX IF NOT EXISTS idx_eco_workouts_session ON eco_workouts(workout_sync_id);

      CREATE TABLE IF NOT EXISTS eco_habits (
        id TEXT PRIMARY KEY,
        department_id TEXT,
        project_id TEXT,
        goal_id TEXT,
        app_id TEXT,
        external_sheet_id TEXT,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Life',
        cadence TEXT NOT NULL DEFAULT 'daily',
        target_value REAL,
        target_unit TEXT,
        target_per_week INTEGER NOT NULL DEFAULT 7,
        active INTEGER NOT NULL DEFAULT 1,
        color_token TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_eco_habits_active ON eco_habits(active, category);

      CREATE TABLE IF NOT EXISTS eco_habit_logs (
        id TEXT PRIMARY KEY,
        habit_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        completed INTEGER NOT NULL DEFAULT 0,
        value REAL,
        unit TEXT,
        notes TEXT,
        source TEXT NOT NULL DEFAULT 'aionui',
        sync_id TEXT UNIQUE NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(habit_id, date_key),
        FOREIGN KEY (habit_id) REFERENCES eco_habits(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_eco_habit_logs_date ON eco_habit_logs(date_key DESC);

      CREATE TABLE IF NOT EXISTS eco_health_daily_logs (
        date_key TEXT PRIMARY KEY,
        exercise_minutes REAL NOT NULL DEFAULT 0,
        steps INTEGER NOT NULL DEFAULT 0,
        active_calories REAL NOT NULL DEFAULT 0,
        sleep_hours REAL,
        water_glasses INTEGER NOT NULL DEFAULT 0,
        mood_score INTEGER,
        energy_score INTEGER,
        stress_score INTEGER,
        emotion_tags TEXT NOT NULL DEFAULT '[]',
        journal_note TEXT,
        source TEXT NOT NULL DEFAULT 'aionui',
        sync_id TEXT UNIQUE NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    this.schemaReady = true;
  }

  /** Register a paired companion device in SQLite (canonical v51 schema) + store encrypted token in vault. */
  public async registerPairedDevice(input: {
    deviceId?: string;
    grantId: string;
    appId?: string;
    deviceName?: string;
    platform?: string;
    transport?: string;
    scopes: readonly string[];
    sessionToken: string;
  }): Promise<CompanionDeviceRecord> {
    const db = await this.getDriver();
    const now = Date.now();
    const deviceId = input.deviceId?.trim() || `dev_${now}_${crypto.randomUUID().slice(0, 8)}`;
    const appId = input.appId?.trim() || 'companion';
    const deviceName = input.deviceName?.trim() || 'Companion Device';
    const platform = input.platform?.trim() || 'android';
    const transport = input.transport?.trim() || 'tailscale_https';
    const tokenVaultId = `companion:${deviceId}`;
    const tokenHash = crypto.createHash('sha256').update(input.sessionToken).digest('hex');

    await this.vault.setCredential({
      id: tokenVaultId,
      connectorType: 'companion_device',
      accountLabel: `${deviceName} (${appId})`,
      secret: input.sessionToken,
      scopes: [...input.scopes],
    });

    db.prepare(
      `INSERT INTO eco_companion_devices
       (id, device_id, app_id, name, platform, transport, scopes, token_hash, last_seen_at, revoked_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         app_id = excluded.app_id,
         name = excluded.name,
         platform = excluded.platform,
         transport = excluded.transport,
         scopes = excluded.scopes,
         token_hash = excluded.token_hash,
         last_seen_at = excluded.last_seen_at,
         revoked_at = NULL,
         updated_at = excluded.updated_at`
    ).run(
      input.grantId,
      deviceId,
      appId,
      deviceName,
      platform,
      transport,
      JSON.stringify(input.scopes),
      tokenHash,
      now,
      now,
      now
    );

    return {
      deviceId,
      grantId: input.grantId,
      appId,
      deviceName,
      transport,
      scopes: [...input.scopes],
      tokenVaultId,
      pairedAt: now,
      lastSeenAt: now,
      revokedAt: null,
    };
  }

  public async listDevices(): Promise<CompanionDeviceRecord[]> {
    const db = await this.getDriver();
    const rows = db.prepare('SELECT * FROM eco_companion_devices ORDER BY last_seen_at DESC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => {
      const deviceId = String(r.device_id);
      return {
        deviceId,
        grantId: String(r.id),
        appId: String(r.app_id),
        deviceName: String(r.name),
        transport: String(r.transport),
        scopes: (() => {
          try {
            const parsed = JSON.parse(String(r.scopes || '[]')) as unknown;
            return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : [];
          } catch {
            return [];
          }
        })(),
        tokenVaultId: `companion:${deviceId}`,
        pairedAt: Number(r.created_at),
        lastSeenAt: Number(r.last_seen_at ?? r.updated_at),
        revokedAt: r.revoked_at == null ? null : Number(r.revoked_at),
      };
    });
  }

  /** Idempotent event ingestion keyed by `event_id` (`eco_companion_events`, canonical v51 schema). */
  public async ingestEvents(input: {
    deviceId: string;
    appId: string;
    events: CompanionEventInput[];
  }): Promise<CompanionIngestResult> {
    const db = await this.getDriver();
    const now = Date.now();
    const ackedEventIds: string[] = [];
    const dedupedEventIds: string[] = [];
    const rejectedEvents: Array<{ eventId: string; reason: string }> = [];

    for (const ev of input.events) {
      const eventId = typeof ev?.eventId === 'string' ? ev.eventId.trim() : '';
      if (!eventId) {
        rejectedEvents.push({ eventId: '', reason: 'Missing eventId' });
        continue;
      }
      if (!ev.entityType || !ev.payload || typeof ev.payload !== 'object') {
        rejectedEvents.push({ eventId, reason: 'Missing entityType or payload object' });
        continue;
      }

      const entityId = (ev.entityId || eventId).trim();
      const op = ev.op === 'delete' ? 'delete' : 'upsert';
      const sourceDevice = ev.sourceDevice || 'phone';

      const insertRes = db
        .prepare(
          `INSERT OR IGNORE INTO eco_companion_events
           (event_id, device_id, app_id, entity_type, entity_id, op, source_device, payload, received_at, processed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .run(
          eventId,
          input.deviceId,
          input.appId,
          ev.entityType,
          entityId,
          op,
          sourceDevice,
          JSON.stringify(ev.payload),
          now
        );

      if ((insertRes.changes ?? 0) === 0) {
        dedupedEventIds.push(eventId);
        continue;
      }

      try {
        this.applyEventToDomainTable(db, input.appId, ev, entityId, now);
        db.prepare('UPDATE eco_companion_events SET processed_at = ? WHERE event_id = ?').run(now, eventId);
        ackedEventIds.push(eventId);
      } catch (err) {
        // Roll back dedupe marker if domain projection fails so caller can retry cleanly.
        db.prepare('DELETE FROM eco_companion_events WHERE event_id = ?').run(eventId);
        rejectedEvents.push({
          eventId,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    db.prepare('UPDATE eco_companion_devices SET last_seen_at = ?, updated_at = ? WHERE device_id = ?').run(
      now,
      now,
      input.deviceId
    );
    return { ackedEventIds, dedupedEventIds, rejectedEvents };
  }

  private resolveOrCreateHabitId(
    db: ISqliteDriver,
    appId: string,
    requestedId: string,
    habitName: string,
    now: number
  ): string {
    if (requestedId) {
      const byId = db.prepare('SELECT id FROM eco_habits WHERE id = ?').get(requestedId) as { id: string } | undefined;
      if (byId) return byId.id;
    }
    if (habitName) {
      const byName = db.prepare('SELECT id FROM eco_habits WHERE LOWER(name) = LOWER(?)').get(habitName) as
        | { id: string }
        | undefined;
      if (byName) return byName.id;
    }
    const habitId =
      requestedId ||
      habitName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') ||
      `habit_${crypto.randomUUID().slice(0, 8)}`;

    db.prepare(
      `INSERT OR IGNORE INTO eco_habits
       (id, department_id, project_id, goal_id, app_id, external_sheet_id, name, category, cadence,
        target_value, target_unit, target_per_week, active, color_token, created_at, updated_at)
       VALUES (?, NULL, NULL, NULL, ?, NULL, ?, 'Life', 'daily', NULL, NULL, 7, 1, NULL, ?, ?)`
    ).run(habitId, appId, habitName || habitId, now, now);
    return habitId;
  }

  private applyEventToDomainTable(
    db: ISqliteDriver,
    appId: string,
    ev: CompanionEventInput,
    entityId: string,
    now: number
  ): void {
    const p = ev.payload;
    const updatedAt = parseTimestampMs(ev.updatedAt, now);
    const dateKey =
      typeof p.dateKey === 'string' && p.dateKey.trim()
        ? p.dateKey.trim().slice(0, 10)
        : typeof p.date === 'string' && p.date.trim()
          ? p.date.trim().slice(0, 10)
          : todayIsoDate(updatedAt);
    const source = `${appId}:${ev.sourceDevice || 'phone'}`;

    switch (ev.entityType) {
      case 'steps':
      case 'health_metric': {
        const steps = Math.max(0, Math.round(numOrDefault(p.steps, 0)));
        const activeMinutes = Math.max(0, Math.round(numOrDefault(p.activeMinutes ?? p.active_minutes, 0)));
        const distanceKm = Math.max(0, numOrDefault(p.distanceKm ?? p.distance_km ?? p.distance, 0));
        const calories = Math.max(0, numOrDefault(p.calories, 0));
        const goalSteps = Math.max(100, Math.round(numOrDefault(p.goalSteps ?? p.goal_steps, 10000)));
        const hourlySteps = Array.isArray(p.hourlySteps) ? JSON.stringify(p.hourlySteps) : '[]';
        const syncId = `steps:${dateKey}`;
        db.prepare(
          `INSERT INTO eco_steps_daily
           (date_key, steps, goal_steps, distance_km, active_minutes, calories, hourly_steps, source_device, sync_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(date_key) DO UPDATE SET
             steps = MAX(eco_steps_daily.steps, excluded.steps),
             goal_steps = excluded.goal_steps,
             distance_km = MAX(eco_steps_daily.distance_km, excluded.distance_km),
             active_minutes = MAX(eco_steps_daily.active_minutes, excluded.active_minutes),
             calories = MAX(eco_steps_daily.calories, excluded.calories),
             hourly_steps = CASE WHEN excluded.hourly_steps != '[]' THEN excluded.hourly_steps ELSE eco_steps_daily.hourly_steps END,
             source_device = excluded.source_device,
             updated_at = excluded.updated_at`
        ).run(dateKey, steps, goalSteps, distanceKm, activeMinutes, calories, hourlySteps, source, syncId, updatedAt);
        return;
      }

      case 'workout':
      case 'workout_set': {
        const syncId = typeof p.syncId === 'string' && p.syncId.trim() ? p.syncId.trim() : entityId;
        const workoutName = String(p.workoutName ?? p.workout_name ?? p.name ?? 'Workout').trim();
        const workoutSyncId =
          typeof p.workoutSyncId === 'string' && p.workoutSyncId.trim()
            ? p.workoutSyncId.trim()
            : typeof p.workout_sync_id === 'string' && p.workout_sync_id.trim()
              ? p.workout_sync_id.trim()
              : `${workoutName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}:${dateKey}`;
        const exerciseName = String(p.exerciseName ?? p.exercise_name ?? p.exercise ?? workoutName).trim();
        const kind = typeof p.kind === 'string' && p.kind.trim() ? p.kind.trim() : 'strength';
        const setNumber = Math.max(1, Math.round(numOrDefault(p.setNumber ?? p.set_number, 1)));
        const weight = nullableNum(p.weightKg ?? p.weight_kg ?? p.weight);
        const unit = p.unit === 'lbs' ? 'lbs' : 'kg';
        const reps = nullableNum(p.reps);
        const durationMinutes = Math.max(
          0,
          numOrDefault(p.durationMinutes ?? p.duration_minutes ?? p.durationMin ?? p.duration_min ?? p.duration, 0)
        );
        const rpe = nullableNum(p.rpe);
        const rir = nullableNum(p.rir);
        const isPr = p.isPr === true || p.is_pr === true || p.isPr === 1 ? 1 : 0;
        const distanceKm = nullableNum(p.distanceKm ?? p.distance_km);
        const calories = nullableNum(p.calories);
        const avgHr = nullableNum(p.avgHr ?? p.avg_hr);
        const peakHr = nullableNum(p.peakHr ?? p.peak_hr);
        const notes = typeof p.notes === 'string' ? p.notes : null;
        const id = `wrk:${syncId}`;

        db.prepare(
          `INSERT INTO eco_workouts
           (id, sync_id, workout_sync_id, date_key, start_time, workout_name, kind, duration_minutes,
            exercise_name, set_number, set_type, weight, unit, reps, rpe, rir, is_pr,
            distance_km, calories, avg_hr, peak_hr, notes, source, updated_at)
           VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(sync_id) DO UPDATE SET
             workout_sync_id = excluded.workout_sync_id,
             date_key = excluded.date_key,
             workout_name = excluded.workout_name,
             kind = excluded.kind,
             duration_minutes = excluded.duration_minutes,
             exercise_name = excluded.exercise_name,
             set_number = excluded.set_number,
             weight = excluded.weight,
             unit = excluded.unit,
             reps = excluded.reps,
             rpe = excluded.rpe,
             rir = excluded.rir,
             is_pr = excluded.is_pr,
             distance_km = excluded.distance_km,
             calories = excluded.calories,
             avg_hr = excluded.avg_hr,
             peak_hr = excluded.peak_hr,
             notes = excluded.notes,
             source = excluded.source,
             updated_at = excluded.updated_at`
        ).run(
          id,
          syncId,
          workoutSyncId,
          dateKey,
          workoutName,
          kind,
          durationMinutes,
          exerciseName,
          setNumber,
          weight,
          unit,
          reps !== null ? Math.round(reps) : null,
          rpe,
          rir,
          isPr,
          distanceKm,
          calories,
          avgHr,
          peakHr,
          notes,
          source,
          updatedAt
        );
        return;
      }

      case 'habit_log': {
        const habitName = String(p.habitName ?? p.habit_name ?? p.name ?? '').trim();
        const requestedHabitId = String(p.habitId ?? p.habit_id ?? '').trim();
        const habitId = this.resolveOrCreateHabitId(db, appId, requestedHabitId, habitName, updatedAt);
        const syncId = `habit:${habitId}:${dateKey}`;
        const logId = `hlog:${habitId}:${dateKey}`;
        const completed = p.completed !== false ? 1 : 0;
        const value = nullableNum(p.value);
        const unit = typeof p.unit === 'string' ? p.unit : null;
        const notes = typeof p.notes === 'string' ? p.notes : null;

        db.prepare(
          `INSERT INTO eco_habit_logs
           (id, habit_id, date_key, completed, value, unit, notes, source, sync_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(habit_id, date_key) DO UPDATE SET
             completed = excluded.completed,
             value = excluded.value,
             unit = excluded.unit,
             notes = excluded.notes,
             source = excluded.source,
             sync_id = excluded.sync_id,
             updated_at = excluded.updated_at`
        ).run(logId, habitId, dateKey, completed, value, unit, notes, source, syncId, updatedAt);
        return;
      }

      case 'mood_log':
      case 'health_daily': {
        const exerciseMinutes = nullableNum(p.exerciseMinutes ?? p.exercise_minutes);
        const steps = nullableNum(p.steps);
        const activeCalories = nullableNum(p.activeCalories ?? p.active_calories ?? p.calories);
        const sleepHours = nullableNum(p.sleepHours ?? p.sleep_hours);
        const hydrationMl = nullableNum(p.hydrationMl ?? p.hydration_ml);
        const rawWaterGlasses = nullableNum(p.waterGlasses ?? p.water_glasses);
        const waterGlasses =
          rawWaterGlasses !== null
            ? Math.max(0, Math.round(rawWaterGlasses))
            : hydrationMl !== null
              ? Math.max(0, Math.round(hydrationMl / 250))
              : null;
        const energyScore = nullableNum(p.energyScore ?? p.energy_score ?? p.energy);
        const moodScore = nullableNum(p.moodScore ?? p.mood_score ?? p.mood);
        const stressScore = nullableNum(p.stressScore ?? p.stress_score ?? p.stress);
        const emotionsInput = Array.isArray(p.emotionTags)
          ? p.emotionTags
          : Array.isArray(p.emotions)
            ? p.emotions
            : null;
        const emotionTags = emotionsInput ? JSON.stringify(emotionsInput.map(String)) : null;
        const journalNote =
          typeof p.note === 'string' ? p.note : typeof p.journalNote === 'string' ? p.journalNote : null;
        const syncId = `health:${dateKey}`;

        db.prepare(
          `INSERT INTO eco_health_daily_logs
           (date_key, exercise_minutes, steps, active_calories, sleep_hours, water_glasses,
            mood_score, energy_score, stress_score, emotion_tags, journal_note, source, sync_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(date_key) DO UPDATE SET
             exercise_minutes = MAX(eco_health_daily_logs.exercise_minutes, excluded.exercise_minutes),
             steps = MAX(eco_health_daily_logs.steps, excluded.steps),
             active_calories = MAX(eco_health_daily_logs.active_calories, excluded.active_calories),
             sleep_hours = COALESCE(excluded.sleep_hours, eco_health_daily_logs.sleep_hours),
             water_glasses = MAX(eco_health_daily_logs.water_glasses, excluded.water_glasses),
             mood_score = COALESCE(excluded.mood_score, eco_health_daily_logs.mood_score),
             energy_score = COALESCE(excluded.energy_score, eco_health_daily_logs.energy_score),
             stress_score = COALESCE(excluded.stress_score, eco_health_daily_logs.stress_score),
             emotion_tags = CASE WHEN ? IS NOT NULL THEN excluded.emotion_tags ELSE eco_health_daily_logs.emotion_tags END,
             journal_note = COALESCE(excluded.journal_note, eco_health_daily_logs.journal_note),
             source = excluded.source,
             updated_at = excluded.updated_at`
        ).run(
          dateKey,
          exerciseMinutes ?? 0,
          steps !== null ? Math.round(steps) : 0,
          activeCalories ?? 0,
          sleepHours,
          waterGlasses ?? 0,
          moodScore !== null ? Math.round(moodScore) : null,
          energyScore !== null ? Math.round(energyScore) : null,
          stressScore !== null ? Math.round(stressScore) : null,
          emotionTags ?? '[]',
          journalNote,
          source,
          syncId,
          updatedAt,
          emotionTags
        );
        return;
      }

      case 'task_complete': {
        const taskId = String(p.taskId ?? p.task_id ?? entityId).trim();
        if (!taskId) return;
        try {
          db.prepare(`UPDATE org_tasks SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?`).run(
            updatedAt,
            updatedAt,
            taskId
          );
        } catch (err) {
          logger.warn('[CompanionSyncService] org_tasks table unavailable for task_complete:', err);
        }
        return;
      }

      case 'task_create': {
        const title = String(p.title ?? '').trim();
        if (!title) throw new Error('task_create requires a title');
        const taskId = String(p.taskId ?? p.task_id ?? `task-comp-${crypto.randomUUID().slice(0, 8)}`);
        try {
          db.prepare(
            `INSERT OR IGNORE INTO org_tasks
             (id, title, description, priority, status, due_date, scheduled_for_today,
              depends_on_task_ids, deliverables, created_at, updated_at, completion_history_known)
             VALUES (?, ?, ?, ?, 'planned', ?, ?, '[]', '[]', ?, ?, 1)`
          ).run(
            taskId,
            title,
            typeof p.description === 'string' ? p.description : null,
            typeof p.priority === 'string' ? p.priority : 'normal',
            typeof p.dueDate === 'string' ? p.dueDate : dateKey,
            p.scheduledForToday ? 1 : 0,
            updatedAt,
            updatedAt
          );
        } catch (err) {
          logger.warn('[CompanionSyncService] org_tasks table unavailable for task_create:', err);
        }
        return;
      }

      case 'jarvis_note': {
        // Recorded durably in eco_companion_events for Jarvis/Morning Briefing pickup.
        return;
      }
    }
  }

  private readPauseAllFlag(db: ISqliteDriver): boolean {
    try {
      const row = db.prepare('SELECT value FROM org_state WHERE key = ?').get(PAUSE_ALL_STATE_KEY) as
        | { value: string }
        | undefined;
      if (row?.value) {
        const parsed = JSON.parse(row.value) as { paused?: boolean };
        if (parsed.paused) return true;
      }
      const ecoRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-pause-all') as
        | { value: string }
        | undefined;
      if (ecoRow?.value === '1' || ecoRow?.value === 'true') return true;
      return false;
    } catch {
      return false;
    }
  }

  /** Full batch sync: ingests incoming events and returns server delta for mobile/watch clients. */
  public async syncBatch(request: CompanionSyncBatchRequest): Promise<CompanionSyncBatchResponse> {
    const ingest = await this.ingestEvents({
      deviceId: request.deviceId,
      appId: request.appId,
      events: Array.isArray(request.events) ? request.events : [],
    });

    const db = await this.getDriver();
    const today = todayIsoDate();

    const habitRows = db
      .prepare(
        `SELECT hl.habit_id, COALESCE(h.name, hl.habit_id) AS habit_name, hl.completed
         FROM eco_habit_logs hl
         LEFT JOIN eco_habits h ON h.id = hl.habit_id
         WHERE hl.date_key = ?
         ORDER BY habit_name ASC`
      )
      .all(today) as Array<{ habit_id: string; habit_name: string; completed: number }>;

    let pendingTasks: Array<{ id: string; title: string; status: string; priority: string }> = [];
    try {
      pendingTasks = db
        .prepare(
          `SELECT id, title, status, priority FROM org_tasks
           WHERE status IN ('planned', 'in_progress', 'ready_for_review')
           ORDER BY updated_at DESC LIMIT 20`
        )
        .all() as Array<{ id: string; title: string; status: string; priority: string }>;
    } catch {
      // org_tasks may not exist in minimal unit-test SQLite fixtures
    }

    return {
      ok: true,
      ...ingest,
      nextCursor: new Date().toISOString(),
      serverDelta: {
        habitsToday: habitRows.map((h) => ({
          habitId: h.habit_id,
          habitName: h.habit_name,
          completed: Boolean(h.completed),
        })),
        pendingTasks,
        pausedAll: this.readPauseAllFlag(db),
      },
    };
  }

  /** Fast `<10ms` summary payload for mobile widgets & smartwatch tiles. */
  public async getBriefingSummary(date: string = todayIsoDate()): Promise<CompanionBriefingSummary> {
    const db = await this.getDriver();

    const stepRow = db.prepare('SELECT steps, goal_steps FROM eco_steps_daily WHERE date_key = ?').get(date) as
      | { steps: number; goal_steps: number }
      | undefined;

    const workoutRow = db
      .prepare('SELECT COUNT(DISTINCT workout_sync_id) AS cnt FROM eco_workouts WHERE date_key = ?')
      .get(date) as { cnt: number } | undefined;

    const habitRow = db
      .prepare(
        `SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN completed = 1 THEN 1 ELSE 0 END), 0) AS done
         FROM eco_habit_logs WHERE date_key = ?`
      )
      .get(date) as { total: number; done: number } | undefined;

    const healthRow = db
      .prepare('SELECT mood_score, energy_score FROM eco_health_daily_logs WHERE date_key = ?')
      .get(date) as { mood_score: number | null; energy_score: number | null } | undefined;

    let pendingTaskCount = 0;
    try {
      const taskRow = db
        .prepare("SELECT COUNT(*) AS cnt FROM org_tasks WHERE status IN ('planned', 'in_progress')")
        .get() as { cnt: number } | undefined;
      pendingTaskCount = Number(taskRow?.cnt ?? 0);
    } catch {
      pendingTaskCount = 0;
    }

    return {
      date,
      generatedAt: new Date().toISOString(),
      stepsToday: Number(stepRow?.steps ?? 0),
      stepsGoal: Number(stepRow?.goal_steps ?? 10000),
      workoutsToday: Number(workoutRow?.cnt ?? 0),
      habitsCompletedToday: Number(habitRow?.done ?? 0),
      habitsTrackedToday: Number(habitRow?.total ?? 0),
      latestMoodScore: healthRow?.mood_score ?? null,
      latestEnergyScore: healthRow?.energy_score ?? null,
      pendingTaskCount,
      pausedAll: this.readPauseAllFlag(db),
    };
  }
}

export const companionSyncService = CompanionSyncService.getInstance();
