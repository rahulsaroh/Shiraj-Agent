/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import type {
  AutonomyPolicy,
  ConnectorCircuitState,
  ConnectorHealthStatus,
  ConnectorStatusSummary,
  EcoAppLaunchCheck,
  EcoAppMetricSnapshot,
  EcoAppProduct,
  EcoAppProductKind,
  EcoAppProductStatus,
  EcoCompanionDevice,
  EcoCompanionEvent,
  EcoContentFormat,
  EcoContentItem,
  EcoContentStage,
  EcoFreelanceContact,
  EcoFreelanceLead,
  EcoFreelanceLeadStage,
  EcoFreelancePlatform,
  EcoFreelanceProposal,
  EcoFreelanceProposalStatus,
  EcoHabit,
  EcoHabitCadence,
  EcoHabitLog,
  EcoHealthDailyLog,
  EcoLaunchCheckCategory,
  EcoOverviewSnapshot,
  EcoRoiEntry,
  EcoSheetAdapterKind,
  EcoSheetConflictPolicy,
  EcoSheetSyncBinding,
  EcoSheetSyncDirection,
  EcoSocialChannel,
  EcoSocialMetricSnapshot,
  EcoSocialPlatform,
  EcoStepsDaily,
  EcoWorkout,
  ExecutionOwner,
  MorningBriefingSnapshot,
  OrgCostBudget,
  OrgCostBudgetScope,
  OrgCostLedgerEntry,
  OrgJobQueueCategory,
  OrgJobQueueItem,
  OrgJobQueueStatus,
  OvernightClockSegment,
} from '@/common/ecosystem/types';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { MIGRATIONS_V50 } from '@process/services/database/migrations/migrationsV50';
import { MIGRATIONS_V51 } from '@process/services/database/migrations/migrationsV51';
import { MIGRATIONS_V52 } from '@process/services/database/migrations/migrationsV52';
import { orgStorageService } from '@process/services/org/orgStorageService';

const PAUSE_ALL_STATE_KEY = 'aionui:org-pause-all';

function todayDateKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class EcosystemRepository {
  private static instance: EcosystemRepository | null = null;
  private customDriver: ISqliteDriver | null = null;
  private initializedDrivers = new WeakSet<ISqliteDriver>();

  constructor(driver?: ISqliteDriver) {
    if (driver) {
      this.customDriver = driver;
    }
  }

  static getInstance(): EcosystemRepository {
    if (!EcosystemRepository.instance) {
      EcosystemRepository.instance = new EcosystemRepository();
    }
    return EcosystemRepository.instance;
  }

  static setInstance(instance: EcosystemRepository | null): void {
    EcosystemRepository.instance = instance;
  }

  async getDriver(): Promise<ISqliteDriver> {
    const db = this.customDriver ?? (await orgStorageService.getDriver());
    this.ensureSchema(db);
    return db;
  }

  ensureSchema(db: ISqliteDriver): void {
    if (this.initializedDrivers.has(db)) return;
    const fkWasOn = Number(db.pragma('foreign_keys', { simple: true }) ?? 0) !== 0;
    if (fkWasOn) {
      db.pragma('foreign_keys = OFF');
    }
    try {
      db.transaction(() => {
        for (const m of MIGRATIONS_V50) m.up(db);
        for (const m of MIGRATIONS_V51) m.up(db);
        for (const m of MIGRATIONS_V52) m.up(db);
        const socialCols = db.prepare('PRAGMA table_info(eco_social_metric_snapshots)').all() as Array<{
          name: string;
        }>;
        if (socialCols.length > 0 && !socialCols.some((c) => c.name === 'unreplied_comments')) {
          db.exec('ALTER TABLE eco_social_metric_snapshots ADD COLUMN unreplied_comments INTEGER');
        }
        const fkViolations = db.pragma('foreign_key_check') as unknown[];
        if (fkViolations.length > 0) {
          throw new Error(`[EcosystemRepository] Foreign key check failed (${fkViolations.length} violation(s)).`);
        }
      })();
      this.initializedDrivers.add(db);
    } finally {
      if (fkWasOn) {
        db.pragma('foreign_keys = ON');
      }
    }
  }

  // ─── Habits & Habit Logs ───────────────────────────────────────────────────

  async listHabits(includeInactive = false): Promise<EcoHabit[]> {
    const db = await this.getDriver();
    const sql = includeInactive
      ? 'SELECT * FROM eco_habits ORDER BY category ASC, name ASC'
      : 'SELECT * FROM eco_habits WHERE active = 1 ORDER BY category ASC, name ASC';
    const rows = db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map(mapHabitRow);
  }

  async findHabitByNameOrId(query: string): Promise<EcoHabit | null> {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return null;
    const habits = await this.listHabits(true);
    return (
      habits.find((h) => h.id.toLowerCase() === trimmed) ??
      habits.find((h) => h.name.toLowerCase() === trimmed) ??
      habits.find((h) => h.name.toLowerCase().includes(trimmed)) ??
      null
    );
  }

  async upsertHabit(
    input: Omit<EcoHabit, 'createdAt' | 'updatedAt'> & { createdAt?: number; updatedAt?: number }
  ): Promise<EcoHabit> {
    const db = await this.getDriver();
    const now = Date.now();
    const record: EcoHabit = {
      ...input,
      id: input.id || `habit-${crypto.randomUUID()}`,
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };
    db.prepare(
      `INSERT INTO eco_habits (
         id, department_id, project_id, goal_id, app_id, external_sheet_id,
         name, category, cadence, target_value, target_unit, target_per_week,
         active, color_token, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         department_id = excluded.department_id,
         project_id = excluded.project_id,
         goal_id = excluded.goal_id,
         app_id = excluded.app_id,
         external_sheet_id = excluded.external_sheet_id,
         name = excluded.name,
         category = excluded.category,
         cadence = excluded.cadence,
         target_value = excluded.target_value,
         target_unit = excluded.target_unit,
         target_per_week = excluded.target_per_week,
         active = excluded.active,
         color_token = excluded.color_token,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.departmentId,
      record.projectId,
      record.goalId,
      record.appId,
      record.externalSheetId,
      record.name,
      record.category,
      record.cadence,
      record.targetValue,
      record.targetUnit,
      record.targetPerWeek,
      record.active ? 1 : 0,
      record.colorToken,
      record.createdAt,
      record.updatedAt
    );
    return record;
  }

  async deleteHabit(id: string): Promise<boolean> {
    const db = await this.getDriver();
    const res = db.prepare('DELETE FROM eco_habits WHERE id = ?').run(id);
    return res.changes > 0;
  }

  async listHabitLogs(filter?: { habitId?: string; fromDate?: string; toDate?: string }): Promise<EcoHabitLog[]> {
    const db = await this.getDriver();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.habitId) {
      clauses.push('habit_id = ?');
      params.push(filter.habitId);
    }
    if (filter?.fromDate) {
      clauses.push('date_key >= ?');
      params.push(filter.fromDate);
    }
    if (filter?.toDate) {
      clauses.push('date_key <= ?');
      params.push(filter.toDate);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db.prepare(`SELECT * FROM eco_habit_logs ${where} ORDER BY date_key DESC`).all(...params) as Array<
      Record<string, unknown>
    >;
    return rows.map(mapHabitLogRow);
  }

  async upsertHabitLog(
    input: Omit<EcoHabitLog, 'id' | 'syncId' | 'updatedAt'> & { id?: string; syncId?: string; updatedAt?: number }
  ): Promise<EcoHabitLog> {
    const db = await this.getDriver();
    const now = Date.now();
    const syncId = input.syncId || `habit:${input.habitId}:${input.dateKey}`;
    const record: EcoHabitLog = {
      ...input,
      id: input.id || `hlog-${crypto.randomUUID()}`,
      syncId,
      updatedAt: input.updatedAt ?? now,
    };
    db.prepare(
      `INSERT INTO eco_habit_logs (id, habit_id, date_key, completed, value, unit, notes, source, sync_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(habit_id, date_key) DO UPDATE SET
         completed = excluded.completed,
         value = excluded.value,
         unit = excluded.unit,
         notes = excluded.notes,
         source = excluded.source,
         sync_id = excluded.sync_id,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.habitId,
      record.dateKey,
      record.completed ? 1 : 0,
      record.value,
      record.unit,
      record.notes,
      record.source,
      record.syncId,
      record.updatedAt
    );
    return record;
  }

  // ─── Health Daily Logs, Workouts & Steps ───────────────────────────────────

  async getHealthDailyLog(dateKey: string): Promise<EcoHealthDailyLog | null> {
    const db = await this.getDriver();
    const row = db.prepare('SELECT * FROM eco_health_daily_logs WHERE date_key = ?').get(dateKey) as
      | Record<string, unknown>
      | undefined;
    return row ? mapHealthRow(row) : null;
  }

  async listHealthDailyLogs(fromDate?: string, toDate?: string): Promise<EcoHealthDailyLog[]> {
    const db = await this.getDriver();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (fromDate) {
      clauses.push('date_key >= ?');
      params.push(fromDate);
    }
    if (toDate) {
      clauses.push('date_key <= ?');
      params.push(toDate);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM eco_health_daily_logs ${where} ORDER BY date_key DESC`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map(mapHealthRow);
  }

  async upsertHealthDailyLog(input: Partial<EcoHealthDailyLog> & { dateKey: string }): Promise<EcoHealthDailyLog> {
    const db = await this.getDriver();
    const existing = await this.getHealthDailyLog(input.dateKey);
    const now = Date.now();
    const record: EcoHealthDailyLog = {
      dateKey: input.dateKey,
      exerciseMinutes: input.exerciseMinutes ?? existing?.exerciseMinutes ?? 0,
      steps: input.steps ?? existing?.steps ?? 0,
      activeCalories: input.activeCalories ?? existing?.activeCalories ?? 0,
      sleepHours: input.sleepHours !== undefined ? input.sleepHours : (existing?.sleepHours ?? null),
      restingHr: input.restingHr !== undefined ? input.restingHr : (existing?.restingHr ?? null),
      hrvMs: input.hrvMs !== undefined ? input.hrvMs : (existing?.hrvMs ?? null),
      weightKg: input.weightKg !== undefined ? input.weightKg : (existing?.weightKg ?? null),
      bodyFatPct: input.bodyFatPct !== undefined ? input.bodyFatPct : (existing?.bodyFatPct ?? null),
      waterGlasses: input.waterGlasses ?? existing?.waterGlasses ?? 0,
      moodScore: input.moodScore !== undefined ? input.moodScore : (existing?.moodScore ?? null),
      energyScore: input.energyScore !== undefined ? input.energyScore : (existing?.energyScore ?? null),
      stressScore: input.stressScore !== undefined ? input.stressScore : (existing?.stressScore ?? null),
      emotionTags: input.emotionTags ?? existing?.emotionTags ?? [],
      journalNote: input.journalNote !== undefined ? input.journalNote : (existing?.journalNote ?? null),
      source: input.source ?? existing?.source ?? 'aionui',
      syncId: input.syncId ?? existing?.syncId ?? `health:${input.dateKey}`,
      updatedAt: input.updatedAt ?? now,
    };
    db.prepare(
      `INSERT INTO eco_health_daily_logs (
         date_key, exercise_minutes, steps, active_calories, sleep_hours,
         resting_hr, hrv_ms, weight_kg, body_fat_pct, water_glasses,
         mood_score, energy_score, stress_score, emotion_tags, journal_note,
         source, sync_id, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(date_key) DO UPDATE SET
         exercise_minutes = excluded.exercise_minutes,
         steps = excluded.steps,
         active_calories = excluded.active_calories,
         sleep_hours = excluded.sleep_hours,
         resting_hr = excluded.resting_hr,
         hrv_ms = excluded.hrv_ms,
         weight_kg = excluded.weight_kg,
         body_fat_pct = excluded.body_fat_pct,
         water_glasses = excluded.water_glasses,
         mood_score = excluded.mood_score,
         energy_score = excluded.energy_score,
         stress_score = excluded.stress_score,
         emotion_tags = excluded.emotion_tags,
         journal_note = excluded.journal_note,
         source = excluded.source,
         sync_id = excluded.sync_id,
         updated_at = excluded.updated_at`
    ).run(
      record.dateKey,
      record.exerciseMinutes,
      record.steps,
      record.activeCalories,
      record.sleepHours,
      record.restingHr ?? null,
      record.hrvMs ?? null,
      record.weightKg ?? null,
      record.bodyFatPct ?? null,
      record.waterGlasses,
      record.moodScore,
      record.energyScore,
      record.stressScore,
      JSON.stringify(record.emotionTags),
      record.journalNote,
      record.source,
      record.syncId,
      record.updatedAt
    );
    return record;
  }

  async listWorkouts(fromDate?: string, toDate?: string, limit = 200): Promise<EcoWorkout[]> {
    const db = await this.getDriver();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (fromDate) {
      clauses.push('date_key >= ?');
      params.push(fromDate);
    }
    if (toDate) {
      clauses.push('date_key <= ?');
      params.push(toDate);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(limit);
    const rows = db
      .prepare(`SELECT * FROM eco_workouts ${where} ORDER BY date_key DESC, updated_at DESC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map(mapWorkoutRow);
  }

  async upsertWorkout(
    input: Omit<EcoWorkout, 'id' | 'updatedAt'> & { id?: string; updatedAt?: number }
  ): Promise<EcoWorkout> {
    const db = await this.getDriver();
    const now = Date.now();
    const record: EcoWorkout = {
      ...input,
      id: input.id || `wrk-${crypto.randomUUID()}`,
      updatedAt: input.updatedAt ?? now,
    };
    db.prepare(
      `INSERT INTO eco_workouts (
         id, sync_id, workout_sync_id, date_key, start_time, workout_name, kind,
         duration_minutes, exercise_name, set_number, set_type, weight, unit,
         reps, rpe, rir, is_pr, distance_km, calories, avg_hr, peak_hr,
         notes, source, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sync_id) DO UPDATE SET
         workout_sync_id = excluded.workout_sync_id,
         date_key = excluded.date_key,
         start_time = excluded.start_time,
         workout_name = excluded.workout_name,
         kind = excluded.kind,
         duration_minutes = excluded.duration_minutes,
         exercise_name = excluded.exercise_name,
         set_number = excluded.set_number,
         set_type = excluded.set_type,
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
      record.id,
      record.syncId,
      record.workoutSyncId,
      record.dateKey,
      record.startTime,
      record.workoutName,
      record.kind,
      record.durationMinutes,
      record.exerciseName,
      record.setNumber,
      record.setType,
      record.weight,
      record.unit,
      record.reps,
      record.rpe,
      record.rir,
      record.isPr ? 1 : 0,
      record.distanceKm,
      record.calories,
      record.avgHr,
      record.peakHr,
      record.notes,
      record.source,
      record.updatedAt
    );
    return record;
  }

  async getStepsDaily(dateKey: string): Promise<EcoStepsDaily | null> {
    const db = await this.getDriver();
    const row = db.prepare('SELECT * FROM eco_steps_daily WHERE date_key = ?').get(dateKey) as
      | Record<string, unknown>
      | undefined;
    return row ? mapStepsRow(row) : null;
  }

  async listStepsDaily(fromDate?: string, toDate?: string): Promise<EcoStepsDaily[]> {
    const db = await this.getDriver();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (fromDate) {
      clauses.push('date_key >= ?');
      params.push(fromDate);
    }
    if (toDate) {
      clauses.push('date_key <= ?');
      params.push(toDate);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db.prepare(`SELECT * FROM eco_steps_daily ${where} ORDER BY date_key DESC`).all(...params) as Array<
      Record<string, unknown>
    >;
    return rows.map(mapStepsRow);
  }

  async upsertStepsDaily(
    input: Omit<EcoStepsDaily, 'syncId' | 'updatedAt'> & { syncId?: string; updatedAt?: number }
  ): Promise<EcoStepsDaily> {
    const db = await this.getDriver();
    const now = Date.now();
    const record: EcoStepsDaily = {
      ...input,
      syncId: input.syncId || `steps:${input.dateKey}`,
      updatedAt: input.updatedAt ?? now,
    };
    db.prepare(
      `INSERT INTO eco_steps_daily (
         date_key, steps, goal_steps, distance_km, active_minutes, calories,
         hourly_steps, source_device, sync_id, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(date_key) DO UPDATE SET
         steps = excluded.steps,
         goal_steps = excluded.goal_steps,
         distance_km = excluded.distance_km,
         active_minutes = excluded.active_minutes,
         calories = excluded.calories,
         hourly_steps = excluded.hourly_steps,
         source_device = excluded.source_device,
         sync_id = excluded.sync_id,
         updated_at = excluded.updated_at`
    ).run(
      record.dateKey,
      record.steps,
      record.goalSteps,
      record.distanceKm,
      record.activeMinutes,
      record.calories,
      JSON.stringify(record.hourlySteps),
      record.sourceDevice,
      record.syncId,
      record.updatedAt
    );
    return record;
  }

  // ─── Social Channels, Metrics & Content Pipeline ───────────────────────────

  async listSocialChannels(): Promise<EcoSocialChannel[]> {
    const db = await this.getDriver();
    const rows = db.prepare('SELECT * FROM eco_social_channels ORDER BY platform ASC, display_name ASC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map(mapSocialChannelRow);
  }

  async upsertSocialChannel(
    input: Omit<EcoSocialChannel, 'createdAt' | 'updatedAt'> & { createdAt?: number; updatedAt?: number }
  ): Promise<EcoSocialChannel> {
    const db = await this.getDriver();
    const now = Date.now();
    const record: EcoSocialChannel = {
      ...input,
      id: input.id || `sch-${crypto.randomUUID()}`,
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };
    db.prepare(
      `INSERT INTO eco_social_channels (
         id, department_id, project_id, platform, account_id, handle, display_name,
         status, autonomy_policy, last_synced_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         department_id = excluded.department_id,
         project_id = excluded.project_id,
         platform = excluded.platform,
         account_id = excluded.account_id,
         handle = excluded.handle,
         display_name = excluded.display_name,
         status = excluded.status,
         autonomy_policy = excluded.autonomy_policy,
         last_synced_at = excluded.last_synced_at,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.departmentId,
      record.projectId,
      record.platform,
      record.accountId,
      record.handle,
      record.displayName,
      record.status,
      record.autonomyPolicy,
      record.lastSyncedAt,
      record.createdAt,
      record.updatedAt
    );
    return record;
  }

  async listSocialMetrics(channelId?: string, windowDays?: number): Promise<EcoSocialMetricSnapshot[]> {
    const db = await this.getDriver();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (channelId) {
      clauses.push('channel_id = ?');
      params.push(channelId);
    }
    if (windowDays !== undefined) {
      clauses.push('window_days = ?');
      params.push(windowDays);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM eco_social_metric_snapshots ${where} ORDER BY date_key DESC`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map(mapSocialMetricRow);
  }

  async upsertSocialMetric(
    input: Omit<EcoSocialMetricSnapshot, 'id' | 'recordedAt'> & { id?: string; recordedAt?: number }
  ): Promise<EcoSocialMetricSnapshot> {
    const db = await this.getDriver();
    const now = Date.now();
    const record: EcoSocialMetricSnapshot = {
      ...input,
      unrepliedComments: input.unrepliedComments ?? null,
      id: input.id || `sm-${crypto.randomUUID()}`,
      recordedAt: input.recordedAt ?? now,
    };
    db.prepare(
      `INSERT INTO eco_social_metric_snapshots (
         id, channel_id, date_key, window_days, videos_posted, views, watch_hours,
         likes, comments, unreplied_comments, shares, subscribers_total, subscriber_delta, velocity_score,
         top_content_title, top_content_views, analytics_as_of, recorded_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(channel_id, date_key, window_days) DO UPDATE SET
         videos_posted = excluded.videos_posted,
         views = excluded.views,
         watch_hours = excluded.watch_hours,
         likes = excluded.likes,
         comments = excluded.comments,
         unreplied_comments = excluded.unreplied_comments,
         shares = excluded.shares,
         subscribers_total = excluded.subscribers_total,
         subscriber_delta = excluded.subscriber_delta,
         velocity_score = excluded.velocity_score,
         top_content_title = excluded.top_content_title,
         top_content_views = excluded.top_content_views,
         analytics_as_of = excluded.analytics_as_of,
         recorded_at = excluded.recorded_at`
    ).run(
      record.id,
      record.channelId,
      record.dateKey,
      record.windowDays,
      record.videosPosted,
      record.views,
      record.watchHours,
      record.likes,
      record.comments,
      record.unrepliedComments ?? null,
      record.shares,
      record.subscribersTotal,
      record.subscriberDelta,
      record.velocityScore,
      record.topContentTitle,
      record.topContentViews,
      record.analyticsAsOf,
      record.recordedAt
    );
    return record;
  }

  async listContentItems(stage?: EcoContentStage): Promise<EcoContentItem[]> {
    const db = await this.getDriver();
    const sql = stage
      ? 'SELECT * FROM eco_content_items WHERE stage = ? ORDER BY updated_at DESC'
      : 'SELECT * FROM eco_content_items ORDER BY updated_at DESC';
    const rows = (stage ? db.prepare(sql).all(stage) : db.prepare(sql).all()) as Array<Record<string, unknown>>;
    return rows.map(mapContentItemRow);
  }

  async upsertContentItem(input: Omit<EcoContentItem, 'updatedAt'> & { updatedAt?: number }): Promise<EcoContentItem> {
    const db = await this.getDriver();
    const record: EcoContentItem = {
      ...input,
      id: input.id || `cnt-${crypto.randomUUID()}`,
      updatedAt: input.updatedAt ?? Date.now(),
    };
    db.prepare(
      `INSERT INTO eco_content_items (
         id, channel_id, channel_name, project_id, platform, format, title, stage,
         script_path, artifact_path, scheduled_at, published_at, publish_record_id,
         post_url, views, comments, auto_generated, autonomy_policy, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         channel_id = excluded.channel_id,
         channel_name = excluded.channel_name,
         project_id = excluded.project_id,
         platform = excluded.platform,
         format = excluded.format,
         title = excluded.title,
         stage = excluded.stage,
         script_path = excluded.script_path,
         artifact_path = excluded.artifact_path,
         scheduled_at = excluded.scheduled_at,
         published_at = excluded.published_at,
         publish_record_id = excluded.publish_record_id,
         post_url = excluded.post_url,
         views = excluded.views,
         comments = excluded.comments,
         auto_generated = excluded.auto_generated,
         autonomy_policy = excluded.autonomy_policy,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.channelId,
      record.channelName,
      record.projectId,
      record.platform,
      record.format,
      record.title,
      record.stage,
      record.scriptPath,
      record.artifactPath,
      record.scheduledAt,
      record.publishedAt,
      record.publishRecordId,
      record.postUrl,
      record.views,
      record.comments,
      record.autoGenerated ? 1 : 0,
      record.autonomyPolicy,
      record.updatedAt
    );
    return record;
  }

  // ─── App & Website Products, Metrics & Launch Checks ───────────────────────

  async listAppProducts(): Promise<EcoAppProduct[]> {
    const db = await this.getDriver();
    const rows = db.prepare('SELECT * FROM eco_app_products ORDER BY is_featured_active DESC, name ASC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map(mapAppProductRow);
  }

  async upsertAppProduct(
    input: Omit<EcoAppProduct, 'id' | 'updatedAt'> & { id?: string; updatedAt?: number }
  ): Promise<EcoAppProduct> {
    const db = await this.getDriver();
    const record: EcoAppProduct = {
      ...input,
      id: input.id || `app-${input.appId}`,
      updatedAt: input.updatedAt ?? Date.now(),
    };
    db.prepare(
      `INSERT INTO eco_app_products (
         id, project_id, department_id, app_id, name, kind, platforms, status,
         active_version, is_featured_active, exe_path, uri_scheme, web_url,
         repo_url, drive_folder_id, spreadsheet_id, allowed_actions, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(app_id) DO UPDATE SET
         project_id = excluded.project_id,
         department_id = excluded.department_id,
         name = excluded.name,
         kind = excluded.kind,
         platforms = excluded.platforms,
         status = excluded.status,
         active_version = excluded.active_version,
         is_featured_active = excluded.is_featured_active,
         exe_path = excluded.exe_path,
         uri_scheme = excluded.uri_scheme,
         web_url = excluded.web_url,
         repo_url = excluded.repo_url,
         drive_folder_id = excluded.drive_folder_id,
         spreadsheet_id = excluded.spreadsheet_id,
         allowed_actions = excluded.allowed_actions,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.projectId,
      record.departmentId,
      record.appId,
      record.name,
      record.kind,
      JSON.stringify(record.platforms),
      record.status,
      record.activeVersion,
      record.isFeaturedActive ? 1 : 0,
      record.exePath,
      record.uriScheme,
      record.webUrl,
      record.repoUrl,
      record.driveFolderId,
      record.spreadsheetId,
      JSON.stringify(record.allowedActions),
      record.updatedAt
    );
    return record;
  }

  async deleteAppProduct(appIdOrId: string): Promise<boolean> {
    const db = await this.getDriver();
    const res = db.prepare('DELETE FROM eco_app_products WHERE id = ? OR app_id = ?').run(appIdOrId, appIdOrId);
    return res.changes > 0;
  }

  async listAppMetrics(productId: string): Promise<EcoAppMetricSnapshot[]> {
    const db = await this.getDriver();
    const rows = db
      .prepare('SELECT * FROM eco_app_metric_snapshots WHERE product_id = ? ORDER BY date_key DESC')
      .all(productId) as Array<Record<string, unknown>>;
    return rows.map(mapAppMetricRow);
  }

  async upsertAppMetric(
    input: Omit<EcoAppMetricSnapshot, 'id' | 'recordedAt'> & { id?: string; recordedAt?: number }
  ): Promise<EcoAppMetricSnapshot> {
    const db = await this.getDriver();
    const record: EcoAppMetricSnapshot = {
      ...input,
      id: input.id || `am-${crypto.randomUUID()}`,
      recordedAt: input.recordedAt ?? Date.now(),
    };
    db.prepare(
      `INSERT INTO eco_app_metric_snapshots (
         id, product_id, date_key, downloads_total, downloads_delta,
         active_users, features_added_count, bugs_open_count, revenue_usd, recorded_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(product_id, date_key) DO UPDATE SET
         downloads_total = excluded.downloads_total,
         downloads_delta = excluded.downloads_delta,
         active_users = excluded.active_users,
         features_added_count = excluded.features_added_count,
         bugs_open_count = excluded.bugs_open_count,
         revenue_usd = excluded.revenue_usd,
         recorded_at = excluded.recorded_at`
    ).run(
      record.id,
      record.productId,
      record.dateKey,
      record.downloadsTotal,
      record.downloadsDelta,
      record.activeUsers,
      record.featuresAddedCount,
      record.bugsOpenCount,
      record.revenueUsd,
      record.recordedAt
    );
    return record;
  }

  async listAppLaunchChecks(productId: string): Promise<EcoAppLaunchCheck[]> {
    const db = await this.getDriver();
    const rows = db
      .prepare('SELECT * FROM eco_app_launch_checks WHERE product_id = ? ORDER BY category ASC, label ASC')
      .all(productId) as Array<Record<string, unknown>>;
    return rows.map(mapLaunchCheckRow);
  }

  async upsertAppLaunchCheck(
    input: Omit<EcoAppLaunchCheck, 'id' | 'updatedAt'> & { id?: string; updatedAt?: number }
  ): Promise<EcoAppLaunchCheck> {
    const db = await this.getDriver();
    const record: EcoAppLaunchCheck = {
      ...input,
      id: input.id || `chk-${crypto.randomUUID()}`,
      updatedAt: input.updatedAt ?? Date.now(),
    };
    db.prepare(
      `INSERT INTO eco_app_launch_checks (id, product_id, category, label, weight, completed, evidence_url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         category = excluded.category,
         label = excluded.label,
         weight = excluded.weight,
         completed = excluded.completed,
         evidence_url = excluded.evidence_url,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.productId,
      record.category,
      record.label,
      record.weight,
      record.completed ? 1 : 0,
      record.evidenceUrl,
      record.updatedAt
    );
    return record;
  }

  // ─── Freelance Contacts, Leads & Proposals ─────────────────────────────────

  async listFreelanceContacts(): Promise<EcoFreelanceContact[]> {
    const db = await this.getDriver();
    const rows = db.prepare('SELECT * FROM eco_freelance_contacts ORDER BY name ASC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map(mapFreelanceContactRow);
  }

  async upsertFreelanceContact(
    input: Omit<EcoFreelanceContact, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      createdAt?: number;
      updatedAt?: number;
    }
  ): Promise<EcoFreelanceContact> {
    const db = await this.getDriver();
    const now = Date.now();
    const record: EcoFreelanceContact = {
      ...input,
      id: input.id || `fc-${crypto.randomUUID()}`,
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };
    db.prepare(
      `INSERT INTO eco_freelance_contacts (
         id, name, company, platform, profile_url, email, tags, notes, last_contact_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         company = excluded.company,
         platform = excluded.platform,
         profile_url = excluded.profile_url,
         email = excluded.email,
         tags = excluded.tags,
         notes = excluded.notes,
         last_contact_at = excluded.last_contact_at,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.name,
      record.company,
      record.platform,
      record.profileUrl,
      record.email,
      JSON.stringify(record.tags),
      record.notes,
      record.lastContactAt,
      record.createdAt,
      record.updatedAt
    );
    return record;
  }

  async listFreelanceLeads(stage?: EcoFreelanceLeadStage): Promise<EcoFreelanceLead[]> {
    const db = await this.getDriver();
    const sql = stage
      ? 'SELECT * FROM eco_freelance_leads WHERE stage = ? ORDER BY updated_at DESC'
      : 'SELECT * FROM eco_freelance_leads ORDER BY updated_at DESC';
    const rows = (stage ? db.prepare(sql).all(stage) : db.prepare(sql).all()) as Array<Record<string, unknown>>;
    return rows.map(mapFreelanceLeadRow);
  }

  async upsertFreelanceLead(
    input: Omit<EcoFreelanceLead, 'id' | 'updatedAt'> & { id?: string; updatedAt?: number }
  ): Promise<EcoFreelanceLead> {
    const db = await this.getDriver();
    const record: EcoFreelanceLead = {
      ...input,
      id: input.id || `fl-${crypto.randomUUID()}`,
      updatedAt: input.updatedAt ?? Date.now(),
    };
    db.prepare(
      `INSERT INTO eco_freelance_leads (
         id, contact_id, project_id, platform, title, budget_min, budget_max,
         currency, stage, match_score, source_url, unread_messages_count,
         next_followup_at, dedupe_key, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         contact_id = excluded.contact_id,
         project_id = excluded.project_id,
         platform = excluded.platform,
         title = excluded.title,
         budget_min = excluded.budget_min,
         budget_max = excluded.budget_max,
         currency = excluded.currency,
         stage = excluded.stage,
         match_score = excluded.match_score,
         source_url = excluded.source_url,
         unread_messages_count = excluded.unread_messages_count,
         next_followup_at = excluded.next_followup_at,
         dedupe_key = excluded.dedupe_key,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.contactId,
      record.projectId,
      record.platform,
      record.title,
      record.budgetMin,
      record.budgetMax,
      record.currency,
      record.stage,
      record.matchScore,
      record.sourceUrl,
      record.unreadMessagesCount,
      record.nextFollowupAt,
      record.dedupeKey,
      record.updatedAt
    );
    return record;
  }

  async listFreelanceProposals(leadId?: string): Promise<EcoFreelanceProposal[]> {
    const db = await this.getDriver();
    const sql = leadId
      ? 'SELECT * FROM eco_freelance_proposals WHERE lead_id = ? ORDER BY version DESC'
      : 'SELECT * FROM eco_freelance_proposals ORDER BY updated_at DESC';
    const rows = (leadId ? db.prepare(sql).all(leadId) : db.prepare(sql).all()) as Array<Record<string, unknown>>;
    return rows.map(mapFreelanceProposalRow);
  }

  async upsertFreelanceProposal(
    input: Omit<EcoFreelanceProposal, 'id' | 'updatedAt'> & { id?: string; updatedAt?: number }
  ): Promise<EcoFreelanceProposal> {
    const db = await this.getDriver();
    const record: EcoFreelanceProposal = {
      ...input,
      id: input.id || `fp-${crypto.randomUUID()}`,
      updatedAt: input.updatedAt ?? Date.now(),
    };
    db.prepare(
      `INSERT INTO eco_freelance_proposals (
         id, lead_id, version, bid_amount, currency, cover_letter_md,
         drafted_by, status, submitted_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         version = excluded.version,
         bid_amount = excluded.bid_amount,
         currency = excluded.currency,
         cover_letter_md = excluded.cover_letter_md,
         drafted_by = excluded.drafted_by,
         status = excluded.status,
         submitted_at = excluded.submitted_at,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.leadId,
      record.version,
      record.bidAmount,
      record.currency,
      record.coverLetterMd,
      record.draftedBy,
      record.status,
      record.submittedAt,
      record.updatedAt
    );
    return record;
  }

  // ─── ROI Ledger ────────────────────────────────────────────────────────────

  async listRoiEntries(): Promise<EcoRoiEntry[]> {
    const db = await this.getDriver();
    const rows = db.prepare('SELECT * FROM eco_roi_entries ORDER BY date_key DESC, created_at DESC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map(mapRoiRow);
  }

  async addRoiEntry(
    input: Omit<EcoRoiEntry, 'id' | 'createdAt'> & { id?: string; createdAt?: number }
  ): Promise<EcoRoiEntry> {
    const db = await this.getDriver();
    const record: EcoRoiEntry = {
      ...input,
      id: input.id || `roi-${crypto.randomUUID()}`,
      createdAt: input.createdAt ?? Date.now(),
    };
    db.prepare(
      `INSERT INTO eco_roi_entries (id, department_id, project_id, label, kind, amount, currency, date_key, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         department_id = excluded.department_id,
         project_id = excluded.project_id,
         label = excluded.label,
         kind = excluded.kind,
         amount = excluded.amount,
         currency = excluded.currency,
         date_key = excluded.date_key,
         notes = excluded.notes`
    ).run(
      record.id,
      record.departmentId,
      record.projectId,
      record.label,
      record.kind,
      record.amount,
      record.currency,
      record.dateKey,
      record.notes,
      record.createdAt
    );
    return record;
  }

  // ─── Sheet Sync Bindings & Companion Devices / Events ──────────────────────

  async listSheetBindings(): Promise<EcoSheetSyncBinding[]> {
    const db = await this.getDriver();
    const rows = db.prepare('SELECT * FROM eco_sheet_sync_bindings ORDER BY label ASC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map(mapSheetBindingRow);
  }

  async upsertSheetBinding(
    input: Omit<EcoSheetSyncBinding, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      createdAt?: number;
      updatedAt?: number;
    }
  ): Promise<EcoSheetSyncBinding> {
    const db = await this.getDriver();
    const now = Date.now();
    const record: EcoSheetSyncBinding = {
      ...input,
      id: input.id || `sb-${crypto.randomUUID()}`,
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };
    db.prepare(
      `INSERT INTO eco_sheet_sync_bindings (
         id, app_id, label, adapter_kind, spreadsheet_id, drive_folder_id, sheet_tab_name,
         department_id, goal_id, column_mapping, direction, conflict_policy, cadence_minutes,
         head_revision_id, last_synced_at, last_status, last_error, enabled, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         app_id = excluded.app_id,
         label = excluded.label,
         adapter_kind = excluded.adapter_kind,
         spreadsheet_id = excluded.spreadsheet_id,
         drive_folder_id = excluded.drive_folder_id,
         sheet_tab_name = excluded.sheet_tab_name,
         department_id = excluded.department_id,
         goal_id = excluded.goal_id,
         column_mapping = excluded.column_mapping,
         direction = excluded.direction,
         conflict_policy = excluded.conflict_policy,
         cadence_minutes = excluded.cadence_minutes,
         head_revision_id = excluded.head_revision_id,
         last_synced_at = excluded.last_synced_at,
         last_status = excluded.last_status,
         last_error = excluded.last_error,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.appId,
      record.label,
      record.adapterKind,
      record.spreadsheetId,
      record.driveFolderId,
      record.sheetTabName,
      record.departmentId,
      record.goalId,
      JSON.stringify(record.columnMapping),
      record.direction,
      record.conflictPolicy,
      record.cadenceMinutes,
      record.headRevisionId,
      record.lastSyncedAt,
      record.lastStatus,
      record.lastError,
      record.enabled ? 1 : 0,
      record.createdAt,
      record.updatedAt
    );
    return record;
  }

  async deleteSheetBinding(id: string): Promise<boolean> {
    const db = await this.getDriver();
    return db.prepare('DELETE FROM eco_sheet_sync_bindings WHERE id = ?').run(id).changes > 0;
  }

  async listCompanionDevices(includeRevoked = false): Promise<EcoCompanionDevice[]> {
    const db = await this.getDriver();
    const sql = includeRevoked
      ? 'SELECT * FROM eco_companion_devices ORDER BY updated_at DESC'
      : 'SELECT * FROM eco_companion_devices WHERE revoked_at IS NULL ORDER BY updated_at DESC';
    const rows = db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map(mapCompanionDeviceRow);
  }

  async upsertCompanionDevice(
    input: Omit<EcoCompanionDevice, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      createdAt?: number;
      updatedAt?: number;
    }
  ): Promise<EcoCompanionDevice> {
    const db = await this.getDriver();
    const now = Date.now();
    const record: EcoCompanionDevice = {
      ...input,
      id: input.id || `dev-${crypto.randomUUID()}`,
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };
    db.prepare(
      `INSERT INTO eco_companion_devices (
         id, device_id, app_id, name, platform, transport, scopes,
         token_hash, last_seen_at, revoked_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         app_id = excluded.app_id,
         name = excluded.name,
         platform = excluded.platform,
         transport = excluded.transport,
         scopes = excluded.scopes,
         token_hash = COALESCE(excluded.token_hash, eco_companion_devices.token_hash),
         last_seen_at = excluded.last_seen_at,
         revoked_at = excluded.revoked_at,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.deviceId,
      record.appId,
      record.name,
      record.platform,
      record.transport,
      JSON.stringify(record.scopes),
      record.tokenHash,
      record.lastSeenAt,
      record.revokedAt,
      record.createdAt,
      record.updatedAt
    );
    return record;
  }

  async revokeCompanionDevice(deviceId: string): Promise<boolean> {
    const db = await this.getDriver();
    const now = Date.now();
    const res = db
      .prepare('UPDATE eco_companion_devices SET revoked_at = ?, updated_at = ? WHERE device_id = ? OR id = ?')
      .run(now, now, deviceId, deviceId);
    return res.changes > 0;
  }

  async recordCompanionEvent(
    event: Omit<EcoCompanionEvent, 'receivedAt' | 'processedAt'> & { receivedAt?: number; processedAt?: number | null }
  ): Promise<{ inserted: boolean; event: EcoCompanionEvent }> {
    const db = await this.getDriver();
    const record: EcoCompanionEvent = {
      ...event,
      receivedAt: event.receivedAt ?? Date.now(),
      processedAt: event.processedAt ?? null,
    };
    const res = db
      .prepare(
        `INSERT OR IGNORE INTO eco_companion_events (
           event_id, device_id, app_id, entity_type, entity_id, op,
           source_device, payload, received_at, processed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.eventId,
        record.deviceId,
        record.appId,
        record.entityType,
        record.entityId,
        record.op,
        record.sourceDevice,
        JSON.stringify(record.payload),
        record.receivedAt,
        record.processedAt
      );
    return { inserted: res.changes > 0, event: record };
  }

  async listCompanionEvents(limit = 100): Promise<EcoCompanionEvent[]> {
    const db = await this.getDriver();
    const rows = db.prepare('SELECT * FROM eco_companion_events ORDER BY received_at DESC LIMIT ?').all(limit) as Array<
      Record<string, unknown>
    >;
    return rows.map(mapCompanionEventRow);
  }

  // ─── Durable Job Queue & Pause-All Control ─────────────────────────────────

  async listJobQueue(status?: OrgJobQueueStatus, limit = 200): Promise<OrgJobQueueItem[]> {
    const db = await this.getDriver();
    const rows = (
      status
        ? db
            .prepare('SELECT * FROM org_job_queue WHERE status = ? ORDER BY scheduled_at DESC LIMIT ?')
            .all(status, limit)
        : db.prepare('SELECT * FROM org_job_queue ORDER BY scheduled_at DESC LIMIT ?').all(limit)
    ) as Array<Record<string, unknown>>;
    return rows.map(mapJobQueueRow);
  }

  async enqueueJob(
    input: Omit<OrgJobQueueItem, 'id' | 'attempt' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      attempt?: number;
      createdAt?: number;
      updatedAt?: number;
    }
  ): Promise<{ inserted: boolean; job: OrgJobQueueItem }> {
    const db = await this.getDriver();
    const now = Date.now();
    const record: OrgJobQueueItem = {
      ...input,
      id: input.id || `job-${crypto.randomUUID()}`,
      attempt: input.attempt ?? 0,
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };
    const res = db
      .prepare(
        `INSERT OR IGNORE INTO org_job_queue (
           id, idempotency_key, source_type, source_id, name, department_id, project_id, team_id,
           directive, timezone, category, autonomy_policy, status, attempt, max_attempts,
           side_effect_possible, scheduled_at, next_attempt_at, started_at, finished_at,
           run_id, last_error, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.idempotencyKey,
        record.sourceType,
        record.sourceId,
        record.name,
        record.departmentId,
        record.projectId,
        record.teamId,
        record.directive,
        record.timezone,
        record.category,
        record.autonomyPolicy,
        record.status,
        record.attempt,
        record.maxAttempts,
        record.sideEffectPossible ? 1 : 0,
        record.scheduledAt,
        record.nextAttemptAt,
        record.startedAt,
        record.finishedAt,
        record.runId,
        record.lastError,
        record.createdAt,
        record.updatedAt
      );
    return { inserted: res.changes > 0, job: record };
  }

  async updateJobStatus(
    id: string,
    patch: Partial<
      Pick<OrgJobQueueItem, 'status' | 'attempt' | 'nextAttemptAt' | 'startedAt' | 'finishedAt' | 'runId' | 'lastError'>
    >
  ): Promise<boolean> {
    const db = await this.getDriver();
    const fields: string[] = ['updated_at = ?'];
    const params: unknown[] = [Date.now()];
    if (patch.status !== undefined) {
      fields.push('status = ?');
      params.push(patch.status);
    }
    if (patch.attempt !== undefined) {
      fields.push('attempt = ?');
      params.push(patch.attempt);
    }
    if (patch.nextAttemptAt !== undefined) {
      fields.push('next_attempt_at = ?');
      params.push(patch.nextAttemptAt);
    }
    if (patch.startedAt !== undefined) {
      fields.push('started_at = ?');
      params.push(patch.startedAt);
    }
    if (patch.finishedAt !== undefined) {
      fields.push('finished_at = ?');
      params.push(patch.finishedAt);
    }
    if (patch.runId !== undefined) {
      fields.push('run_id = ?');
      params.push(patch.runId);
    }
    if (patch.lastError !== undefined) {
      fields.push('last_error = ?');
      params.push(patch.lastError);
    }
    params.push(id);
    const res = db.prepare(`UPDATE org_job_queue SET ${fields.join(', ')} WHERE id = ?`).run(...params);
    return res.changes > 0;
  }

  async getPauseAll(): Promise<boolean> {
    const db = await this.getDriver();
    const row = db.prepare('SELECT value FROM org_state WHERE key = ?').get(PAUSE_ALL_STATE_KEY) as
      | { value: string }
      | undefined;
    return row?.value === 'true';
  }

  async setPauseAll(paused: boolean): Promise<boolean> {
    const db = await this.getDriver();
    const now = Date.now();
    db.prepare(
      `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(PAUSE_ALL_STATE_KEY, paused ? 'true' : 'false', now);
    return paused;
  }

  // ─── Connector States & Snapshots ──────────────────────────────────────────

  async listConnectorStates(): Promise<ConnectorStatusSummary[]> {
    const db = await this.getDriver();
    const rows = db.prepare('SELECT * FROM connector_state ORDER BY label ASC').all() as Array<Record<string, unknown>>;
    return rows.map(mapConnectorStateRow);
  }

  async upsertConnectorState(
    input: Omit<ConnectorStatusSummary, 'updatedAt'> & { updatedAt?: number }
  ): Promise<ConnectorStatusSummary> {
    const db = await this.getDriver();
    const record: ConnectorStatusSummary = {
      ...input,
      updatedAt: input.updatedAt ?? Date.now(),
    };
    db.prepare(
      `INSERT INTO connector_state (
         connector_id, connector_type, label, status, circuit_state, last_synced_at,
         last_error, consecutive_failures, cooldown_until, quota_used, quota_limit,
         record_count, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(connector_id) DO UPDATE SET
         connector_type = excluded.connector_type,
         label = excluded.label,
         status = excluded.status,
         circuit_state = excluded.circuit_state,
         last_synced_at = excluded.last_synced_at,
         last_error = excluded.last_error,
         consecutive_failures = excluded.consecutive_failures,
         cooldown_until = excluded.cooldown_until,
         quota_used = excluded.quota_used,
         quota_limit = excluded.quota_limit,
         record_count = excluded.record_count,
         updated_at = excluded.updated_at`
    ).run(
      record.connectorId,
      record.connectorType,
      record.label,
      record.status,
      record.circuitState,
      record.lastSyncedAt,
      record.lastError,
      record.consecutiveFailures,
      record.cooldownUntil,
      record.quotaUsed,
      record.quotaLimit,
      record.recordCount,
      record.updatedAt
    );
    return record;
  }

  async upsertConnectorSnapshot(params: {
    connectorId: string;
    entityKey: string;
    payload: Record<string, unknown>;
    fetchedAt?: number;
    expiresAt?: number | null;
  }): Promise<void> {
    const db = await this.getDriver();
    const now = params.fetchedAt ?? Date.now();
    db.prepare(
      `INSERT INTO connector_snapshots (id, connector_id, entity_key, payload, fetched_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(connector_id, entity_key) DO UPDATE SET
         payload = excluded.payload,
         fetched_at = excluded.fetched_at,
         expires_at = excluded.expires_at`
    ).run(
      `csnap-${crypto.randomUUID()}`,
      params.connectorId,
      params.entityKey,
      JSON.stringify(params.payload),
      now,
      params.expiresAt ?? null
    );
  }

  async getConnectorSnapshot<T = Record<string, unknown>>(
    connectorId: string,
    entityKey: string
  ): Promise<{ payload: T; fetchedAt: number; expiresAt: number | null } | null> {
    const db = await this.getDriver();
    const row = db
      .prepare(
        'SELECT payload, fetched_at, expires_at FROM connector_snapshots WHERE connector_id = ? AND entity_key = ?'
      )
      .get(connectorId, entityKey) as { payload: string; fetched_at: number; expires_at: number | null } | undefined;
    if (!row) return null;
    return {
      payload: parseJson<T>(row.payload, {} as T),
      fetchedAt: row.fetched_at,
      expiresAt: row.expires_at,
    };
  }

  // ─── SQLite Cost Budgets & Ledger Queries ──────────────────────────────────

  async getBudgets(): Promise<OrgCostBudget[]> {
    const db = await this.getDriver();
    const rows = db.prepare('SELECT * FROM org_cost_budgets ORDER BY scope_type ASC, scope_id ASC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map(mapBudgetRow);
  }

  async upsertBudget(
    input: Omit<OrgCostBudget, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      createdAt?: number;
      updatedAt?: number;
    }
  ): Promise<OrgCostBudget> {
    const db = await this.getDriver();
    const now = Date.now();
    const record: OrgCostBudget = {
      ...input,
      id: input.id || `budget-${input.scopeType}-${input.scopeId}`,
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };
    db.prepare(
      `INSERT INTO org_cost_budgets (id, scope_type, scope_id, amount_usd, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(scope_type, scope_id) DO UPDATE SET
         amount_usd = excluded.amount_usd,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.scopeType,
      record.scopeId,
      record.amountUsd,
      record.enabled ? 1 : 0,
      record.createdAt,
      record.updatedAt
    );
    return record;
  }

  async recordCostEntry(
    input: Omit<OrgCostLedgerEntry, 'id' | 'createdAt'> & { id?: string; createdAt?: number }
  ): Promise<OrgCostLedgerEntry> {
    const db = await this.getDriver();
    const now = input.createdAt ?? Date.now();
    const record: OrgCostLedgerEntry = {
      ...input,
      id: input.id || `cost-${crypto.randomUUID()}`,
      createdAt: now,
    };
    // Ensure parent run exists to satisfy usage_ledger FK on runs(id)
    db.prepare(
      `INSERT OR IGNORE INTO runs (id, project_id, team_id, trigger, started_at, ended_at, status)
       VALUES (?, NULL, NULL, 'manual', ?, NULL, 'running')`
    ).run(record.runId, now);

    db.prepare(
      `INSERT INTO usage_ledger (id, run_id, agent_role, provider, model, input_tokens, output_tokens, estimated_cost, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      record.id,
      record.runId,
      record.agentRole,
      record.provider,
      record.model,
      record.inputTokens,
      record.outputTokens,
      record.estimatedCostUsd,
      record.createdAt
    );
    return record;
  }

  async getSpendSinceUsd(sinceMs: number): Promise<number> {
    const db = await this.getDriver();
    const row = db
      .prepare('SELECT COALESCE(SUM(estimated_cost), 0) AS total FROM usage_ledger WHERE created_at >= ?')
      .get(sinceMs) as { total: number } | undefined;
    return Number(row?.total ?? 0);
  }

  async getDailySpendUsd(now = Date.now()): Promise<number> {
    const d = new Date(now);
    const startOfDay = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
    return this.getSpendSinceUsd(startOfDay);
  }

  async listCostLedgerEntries(limit = 500): Promise<OrgCostLedgerEntry[]> {
    const db = await this.getDriver();
    const hasTable = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'usage_ledger' LIMIT 1").get()
    );
    if (!hasTable) return [];
    const rows = db
      .prepare('SELECT * FROM usage_ledger ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(2000, limit))) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      runId: String(row.run_id),
      agentRole: String(row.agent_role ?? 'agent'),
      provider: String(row.provider ?? 'unknown'),
      model: String(row.model ?? 'unknown'),
      inputTokens: row.input_tokens != null ? Number(row.input_tokens) : null,
      outputTokens: row.output_tokens != null ? Number(row.output_tokens) : null,
      estimatedCostUsd: row.estimated_cost != null ? Number(row.estimated_cost) : null,
      createdAt: Number(row.created_at ?? 0),
    }));
  }

  async listCostRuns(limit = 200): Promise<
    Array<{
      id: string;
      projectId: string | null;
      teamId: string | null;
      trigger: string;
      startedAt: number;
      endedAt: number | null;
      status: string;
    }>
  > {
    const db = await this.getDriver();
    const hasTable = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'runs' LIMIT 1").get()
    );
    if (!hasTable) return [];
    const rows = db
      .prepare('SELECT * FROM runs ORDER BY started_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(1000, limit))) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      projectId: row.project_id ? String(row.project_id) : null,
      teamId: row.team_id ? String(row.team_id) : null,
      trigger: String(row.trigger ?? 'manual'),
      startedAt: Number(row.started_at ?? 0),
      endedAt: row.ended_at != null ? Number(row.ended_at) : null,
      status: String(row.status ?? 'completed'),
    }));
  }

  async listOrgTasksByHorizon(
    horizon?: 'today' | 'week' | 'month' | 'year_2027' | 'all',
    limit = 200
  ): Promise<
    Array<{
      id: string;
      title: string;
      status: string;
      priority: string;
      executionOwner: ExecutionOwner;
      horizon: 'today' | 'week' | 'month' | 'year_2027';
      departmentId: string | null;
      estimatedMinutes: number | null;
      timeBlockStart: string | null;
    }>
  > {
    const db = await this.getDriver();
    const hasTable = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'org_tasks' LIMIT 1").get()
    );
    if (!hasTable) return [];
    const safeLimit = Math.max(1, Math.min(500, limit));
    const rows =
      !horizon || horizon === 'all'
        ? (db
            .prepare("SELECT * FROM org_tasks WHERE status NOT IN ('cancelled') ORDER BY updated_at DESC LIMIT ?")
            .all(safeLimit) as Array<Record<string, unknown>>)
        : (db
            .prepare(
              "SELECT * FROM org_tasks WHERE status NOT IN ('cancelled') AND (horizon = ? OR (? = 'today' AND horizon IS NULL)) ORDER BY updated_at DESC LIMIT ?"
            )
            .all(horizon, horizon, safeLimit) as Array<Record<string, unknown>>);

    return rows.map((row) => {
      const rawBlock = row.time_block_start;
      const timeBlockStart =
        typeof rawBlock === 'number' && Number.isFinite(rawBlock)
          ? new Date(rawBlock).toISOString().slice(11, 16)
          : typeof rawBlock === 'string'
            ? rawBlock
            : null;
      return {
        id: String(row.id),
        title: String(row.title ?? 'Task'),
        status: String(row.status ?? 'todo'),
        priority: String(row.priority ?? 'medium'),
        executionOwner: (row.execution_owner as ExecutionOwner | null) ?? 'ai',
        horizon: (row.horizon as 'today' | 'week' | 'month' | 'year_2027' | null) ?? 'today',
        departmentId: row.department_id ? String(row.department_id) : null,
        estimatedMinutes: row.estimated_minutes != null ? Number(row.estimated_minutes) : null,
        timeBlockStart,
      };
    });
  }

  async getEntityNameMaps(): Promise<{
    departments: Record<string, string>;
    goals: Record<string, string>;
  }> {
    const db = await this.getDriver();
    const departments: Record<string, string> = {};
    const goals: Record<string, string> = {};

    const hasDepts = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'org_departments' LIMIT 1").get()
    );
    if (hasDepts) {
      const rows = db.prepare('SELECT id, name FROM org_departments').all() as Array<{ id: string; name: string }>;
      for (const r of rows) {
        if (r.id && r.name) departments[r.id] = r.name;
      }
    }

    const hasGoals = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'org_goals' LIMIT 1").get()
    );
    if (hasGoals) {
      const rows = db.prepare('SELECT id, name FROM org_goals').all() as Array<{ id: string; name: string }>;
      for (const r of rows) {
        if (r.id && r.name) goals[r.id] = r.name;
      }
    }

    return { departments, goals };
  }

  // ─── Morning Briefings & Overview Snapshot ─────────────────────────────────

  async getMorningBriefing(
    dateKey = todayDateKey(),
    kind: 'morning' | 'night' = 'morning'
  ): Promise<MorningBriefingSnapshot | null> {
    const db = await this.getDriver();
    const row = db.prepare('SELECT * FROM eco_morning_briefings WHERE date_key = ? AND kind = ?').get(dateKey, kind) as
      | Record<string, unknown>
      | undefined;
    return row ? mapBriefingRow(row) : null;
  }

  async upsertMorningBriefing(
    input: Omit<MorningBriefingSnapshot, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      createdAt?: number;
      updatedAt?: number;
    }
  ): Promise<MorningBriefingSnapshot> {
    const db = await this.getDriver();
    const now = Date.now();
    const record: MorningBriefingSnapshot = {
      ...input,
      id: input.id || `brief-${input.kind}-${input.dateKey}`,
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };
    db.prepare(
      `INSERT INTO eco_morning_briefings (
         id, date_key, kind, sleep_window_start, sleep_window_end,
         verdict_headline, verdict_subtext, auto_actions_count, waiting_approvals_count,
         alerts_count, overnight_spend_usd, nightly_budget_usd, clock_segments,
         ai_plan_task_ids, human_plan_task_ids, morning_energy_pct,
         yesterday_gym_minutes, yesterday_steps, yesterday_habits_completed,
         yesterday_habits_total, yesterday_mood_score, spoken_summary,
         acknowledged_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(date_key, kind) DO UPDATE SET
         sleep_window_start = excluded.sleep_window_start,
         sleep_window_end = excluded.sleep_window_end,
         verdict_headline = excluded.verdict_headline,
         verdict_subtext = excluded.verdict_subtext,
         auto_actions_count = excluded.auto_actions_count,
         waiting_approvals_count = excluded.waiting_approvals_count,
         alerts_count = excluded.alerts_count,
         overnight_spend_usd = excluded.overnight_spend_usd,
         nightly_budget_usd = excluded.nightly_budget_usd,
         clock_segments = excluded.clock_segments,
         ai_plan_task_ids = excluded.ai_plan_task_ids,
         human_plan_task_ids = excluded.human_plan_task_ids,
         morning_energy_pct = excluded.morning_energy_pct,
         yesterday_gym_minutes = excluded.yesterday_gym_minutes,
         yesterday_steps = excluded.yesterday_steps,
         yesterday_habits_completed = excluded.yesterday_habits_completed,
         yesterday_habits_total = excluded.yesterday_habits_total,
         yesterday_mood_score = excluded.yesterday_mood_score,
         spoken_summary = excluded.spoken_summary,
         acknowledged_at = excluded.acknowledged_at,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.dateKey,
      record.kind,
      record.sleepWindowStart,
      record.sleepWindowEnd,
      record.verdictHeadline,
      record.verdictSubtext,
      record.autoActionsCount,
      record.waitingApprovalsCount,
      record.alertsCount,
      record.overnightSpendUsd,
      record.nightlyBudgetUsd,
      JSON.stringify(record.clockSegments),
      JSON.stringify(record.aiPlanTaskIds),
      JSON.stringify(record.humanPlanTaskIds),
      record.morningEnergyPct,
      record.yesterdayGymMinutes,
      record.yesterdaySteps,
      record.yesterdayHabitsCompleted,
      record.yesterdayHabitsTotal,
      record.yesterdayMoodScore,
      record.spokenSummary,
      record.acknowledgedAt,
      record.createdAt,
      record.updatedAt
    );
    return record;
  }

  async getOverviewSnapshot(dateKey = todayDateKey()): Promise<EcoOverviewSnapshot> {
    const db = await this.getDriver();
    const now = Date.now();
    const sevenDaysAgo = new Date(now - 7 * 86400000).toISOString().slice(0, 10);

    const scalar = (sql: string, ...args: unknown[]): number => {
      const row = db.prepare(sql).get(...args) as { c?: number } | undefined;
      return Number(row?.c ?? 0);
    };

    const budgets = await this.getBudgets();
    const nightly = budgets.find((b) => b.scopeType === 'nightly' && b.scopeId === 'global' && b.enabled);
    const stepsRow = await this.getStepsDaily(dateKey);

    return {
      generatedAt: now,
      dateKey,
      pauseAll: await this.getPauseAll(),
      habitsCount: scalar('SELECT COUNT(*) AS c FROM eco_habits WHERE active = 1'),
      habitsCompletedToday: scalar(
        'SELECT COUNT(*) AS c FROM eco_habit_logs WHERE date_key = ? AND completed = 1',
        dateKey
      ),
      stepsToday: stepsRow?.steps ?? 0,
      workoutsCount7d: scalar(
        'SELECT COUNT(DISTINCT workout_sync_id) AS c FROM eco_workouts WHERE date_key >= ?',
        sevenDaysAgo
      ),
      socialChannelsCount: scalar('SELECT COUNT(*) AS c FROM eco_social_channels'),
      contentItemsCount: scalar('SELECT COUNT(*) AS c FROM eco_content_items'),
      appProductsCount: scalar('SELECT COUNT(*) AS c FROM eco_app_products'),
      freelanceLeadsActiveCount: scalar(
        "SELECT COUNT(*) AS c FROM eco_freelance_leads WHERE stage NOT IN ('won', 'lost')"
      ),
      freelanceDraftProposalsCount: scalar("SELECT COUNT(*) AS c FROM eco_freelance_proposals WHERE status = 'draft'"),
      sheetBindingsCount: scalar('SELECT COUNT(*) AS c FROM eco_sheet_sync_bindings WHERE enabled = 1'),
      companionDevicesCount: scalar('SELECT COUNT(*) AS c FROM eco_companion_devices WHERE revoked_at IS NULL'),
      queuedJobsCount: scalar(
        "SELECT COUNT(*) AS c FROM org_job_queue WHERE status IN ('queued', 'running', 'retry_wait')"
      ),
      deadLetterJobsCount: scalar("SELECT COUNT(*) AS c FROM org_job_queue WHERE status = 'dead_letter'"),
      dailySpendUsd: await this.getDailySpendUsd(now),
      nightlyBudgetUsd: nightly?.amountUsd ?? 5.0,
      connectors: await this.listConnectorStates(),
    };
  }
}

// ─── Row Mappers ─────────────────────────────────────────────────────────────

function mapHabitRow(r: Record<string, unknown>): EcoHabit {
  return {
    id: String(r.id),
    departmentId: (r.department_id as string | null) ?? null,
    projectId: (r.project_id as string | null) ?? null,
    goalId: (r.goal_id as string | null) ?? null,
    appId: (r.app_id as string | null) ?? null,
    externalSheetId: (r.external_sheet_id as string | null) ?? null,
    name: String(r.name),
    category: String(r.category),
    cadence: (r.cadence as EcoHabitCadence) || 'daily',
    targetValue: r.target_value != null ? Number(r.target_value) : null,
    targetUnit: (r.target_unit as string | null) ?? null,
    targetPerWeek: Number(r.target_per_week ?? 7),
    active: Boolean(r.active),
    colorToken: (r.color_token as string | null) ?? null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapHabitLogRow(r: Record<string, unknown>): EcoHabitLog {
  return {
    id: String(r.id),
    habitId: String(r.habit_id),
    dateKey: String(r.date_key),
    completed: Boolean(r.completed),
    value: r.value != null ? Number(r.value) : null,
    unit: (r.unit as string | null) ?? null,
    notes: (r.notes as string | null) ?? null,
    source: String(r.source),
    syncId: String(r.sync_id),
    updatedAt: Number(r.updated_at),
  };
}

function mapHealthRow(r: Record<string, unknown>): EcoHealthDailyLog {
  return {
    dateKey: String(r.date_key),
    exerciseMinutes: Number(r.exercise_minutes ?? 0),
    steps: Number(r.steps ?? 0),
    activeCalories: Number(r.active_calories ?? 0),
    sleepHours: r.sleep_hours != null ? Number(r.sleep_hours) : null,
    restingHr: r.resting_hr != null ? Number(r.resting_hr) : null,
    hrvMs: r.hrv_ms != null ? Number(r.hrv_ms) : null,
    weightKg: r.weight_kg != null ? Number(r.weight_kg) : null,
    bodyFatPct: r.body_fat_pct != null ? Number(r.body_fat_pct) : null,
    waterGlasses: Number(r.water_glasses ?? 0),
    moodScore: r.mood_score != null ? Number(r.mood_score) : null,
    energyScore: r.energy_score != null ? Number(r.energy_score) : null,
    stressScore: r.stress_score != null ? Number(r.stress_score) : null,
    emotionTags: parseJson<string[]>(r.emotion_tags as string, []),
    journalNote: (r.journal_note as string | null) ?? null,
    source: String(r.source),
    syncId: String(r.sync_id),
    updatedAt: Number(r.updated_at),
  };
}

function mapWorkoutRow(r: Record<string, unknown>): EcoWorkout {
  return {
    id: String(r.id),
    syncId: String(r.sync_id),
    workoutSyncId: String(r.workout_sync_id),
    dateKey: String(r.date_key),
    startTime: (r.start_time as string | null) ?? null,
    workoutName: String(r.workout_name),
    kind: (r.kind as EcoWorkout['kind']) || 'strength',
    durationMinutes: Number(r.duration_minutes ?? 0),
    exerciseName: (r.exercise_name as string | null) ?? null,
    setNumber: r.set_number != null ? Number(r.set_number) : null,
    setType: (r.set_type as string | null) ?? null,
    weight: r.weight != null ? Number(r.weight) : null,
    unit: r.unit === 'lbs' ? 'lbs' : 'kg',
    reps: r.reps != null ? Number(r.reps) : null,
    rpe: r.rpe != null ? Number(r.rpe) : null,
    rir: r.rir != null ? Number(r.rir) : null,
    isPr: Boolean(r.is_pr),
    distanceKm: r.distance_km != null ? Number(r.distance_km) : null,
    calories: r.calories != null ? Number(r.calories) : null,
    avgHr: r.avg_hr != null ? Number(r.avg_hr) : null,
    peakHr: r.peak_hr != null ? Number(r.peak_hr) : null,
    notes: (r.notes as string | null) ?? null,
    source: String(r.source),
    updatedAt: Number(r.updated_at),
  };
}

function mapStepsRow(r: Record<string, unknown>): EcoStepsDaily {
  return {
    dateKey: String(r.date_key),
    steps: Number(r.steps ?? 0),
    goalSteps: Number(r.goal_steps ?? 8000),
    distanceKm: Number(r.distance_km ?? 0),
    activeMinutes: Number(r.active_minutes ?? 0),
    calories: Number(r.calories ?? 0),
    hourlySteps: parseJson<number[]>(r.hourly_steps as string, []),
    sourceDevice: String(r.source_device),
    syncId: String(r.sync_id),
    updatedAt: Number(r.updated_at),
  };
}

function mapSocialChannelRow(r: Record<string, unknown>): EcoSocialChannel {
  return {
    id: String(r.id),
    departmentId: (r.department_id as string | null) ?? null,
    projectId: (r.project_id as string | null) ?? null,
    platform: r.platform as EcoSocialPlatform,
    accountId: String(r.account_id),
    handle: (r.handle as string | null) ?? null,
    displayName: String(r.display_name),
    status: r.status as ConnectorHealthStatus,
    autonomyPolicy: r.autonomy_policy as AutonomyPolicy,
    lastSyncedAt: r.last_synced_at != null ? Number(r.last_synced_at) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapSocialMetricRow(r: Record<string, unknown>): EcoSocialMetricSnapshot {
  return {
    id: String(r.id),
    channelId: String(r.channel_id),
    dateKey: String(r.date_key),
    windowDays: Number(r.window_days),
    videosPosted: Number(r.videos_posted ?? 0),
    views: Number(r.views ?? 0),
    watchHours: Number(r.watch_hours ?? 0),
    likes: Number(r.likes ?? 0),
    comments: Number(r.comments ?? 0),
    unrepliedComments: r.unreplied_comments != null ? Number(r.unreplied_comments) : null,
    shares: Number(r.shares ?? 0),
    subscribersTotal: Number(r.subscribers_total ?? 0),
    subscriberDelta: Number(r.subscriber_delta ?? 0),
    velocityScore: Number(r.velocity_score ?? 0),
    topContentTitle: (r.top_content_title as string | null) ?? null,
    topContentViews: r.top_content_views != null ? Number(r.top_content_views) : null,
    analyticsAsOf: (r.analytics_as_of as string | null) ?? null,
    recordedAt: Number(r.recorded_at),
  };
}

function mapContentItemRow(r: Record<string, unknown>): EcoContentItem {
  return {
    id: String(r.id),
    channelId: (r.channel_id as string | null) ?? null,
    channelName: String(r.channel_name),
    projectId: (r.project_id as string | null) ?? null,
    platform: r.platform as EcoSocialPlatform,
    format: r.format as EcoContentFormat,
    title: String(r.title),
    stage: r.stage as EcoContentStage,
    scriptPath: (r.script_path as string | null) ?? null,
    artifactPath: (r.artifact_path as string | null) ?? null,
    scheduledAt: r.scheduled_at != null ? Number(r.scheduled_at) : null,
    publishedAt: r.published_at != null ? Number(r.published_at) : null,
    publishRecordId: (r.publish_record_id as string | null) ?? null,
    postUrl: (r.post_url as string | null) ?? null,
    views: Number(r.views ?? 0),
    comments: Number(r.comments ?? 0),
    autoGenerated: Boolean(r.auto_generated),
    autonomyPolicy: r.autonomy_policy as AutonomyPolicy,
    updatedAt: Number(r.updated_at),
  };
}

function mapAppProductRow(r: Record<string, unknown>): EcoAppProduct {
  return {
    id: String(r.id),
    projectId: (r.project_id as string | null) ?? null,
    departmentId: (r.department_id as string | null) ?? null,
    appId: String(r.app_id),
    name: String(r.name),
    kind: r.kind as EcoAppProductKind,
    platforms: parseJson<string[]>(r.platforms as string, []),
    status: r.status as EcoAppProductStatus,
    activeVersion: (r.active_version as string | null) ?? null,
    isFeaturedActive: Boolean(r.is_featured_active),
    exePath: (r.exe_path as string | null) ?? null,
    uriScheme: (r.uri_scheme as string | null) ?? null,
    webUrl: (r.web_url as string | null) ?? null,
    repoUrl: (r.repo_url as string | null) ?? null,
    driveFolderId: (r.drive_folder_id as string | null) ?? null,
    spreadsheetId: (r.spreadsheet_id as string | null) ?? null,
    allowedActions: parseJson<string[]>(r.allowed_actions as string, []),
    updatedAt: Number(r.updated_at),
  };
}

function mapAppMetricRow(r: Record<string, unknown>): EcoAppMetricSnapshot {
  return {
    id: String(r.id),
    productId: String(r.product_id),
    dateKey: String(r.date_key),
    downloadsTotal: Number(r.downloads_total ?? 0),
    downloadsDelta: Number(r.downloads_delta ?? 0),
    activeUsers: Number(r.active_users ?? 0),
    featuresAddedCount: Number(r.features_added_count ?? 0),
    bugsOpenCount: Number(r.bugs_open_count ?? 0),
    revenueUsd: Number(r.revenue_usd ?? 0),
    recordedAt: Number(r.recorded_at),
  };
}

function mapLaunchCheckRow(r: Record<string, unknown>): EcoAppLaunchCheck {
  return {
    id: String(r.id),
    productId: String(r.product_id),
    category: r.category as EcoLaunchCheckCategory,
    label: String(r.label),
    weight: Number(r.weight ?? 10),
    completed: Boolean(r.completed),
    evidenceUrl: (r.evidence_url as string | null) ?? null,
    updatedAt: Number(r.updated_at),
  };
}

function mapFreelanceContactRow(r: Record<string, unknown>): EcoFreelanceContact {
  return {
    id: String(r.id),
    name: String(r.name),
    company: (r.company as string | null) ?? null,
    platform: r.platform as EcoFreelancePlatform,
    profileUrl: (r.profile_url as string | null) ?? null,
    email: (r.email as string | null) ?? null,
    tags: parseJson<string[]>(r.tags as string, []),
    notes: (r.notes as string | null) ?? null,
    lastContactAt: r.last_contact_at != null ? Number(r.last_contact_at) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapFreelanceLeadRow(r: Record<string, unknown>): EcoFreelanceLead {
  return {
    id: String(r.id),
    contactId: (r.contact_id as string | null) ?? null,
    projectId: (r.project_id as string | null) ?? null,
    platform: r.platform as EcoFreelancePlatform,
    title: String(r.title),
    budgetMin: r.budget_min != null ? Number(r.budget_min) : null,
    budgetMax: r.budget_max != null ? Number(r.budget_max) : null,
    currency: String(r.currency || 'USD'),
    stage: r.stage as EcoFreelanceLeadStage,
    matchScore: r.match_score != null ? Number(r.match_score) : null,
    sourceUrl: (r.source_url as string | null) ?? null,
    unreadMessagesCount: Number(r.unread_messages_count ?? 0),
    nextFollowupAt: r.next_followup_at != null ? Number(r.next_followup_at) : null,
    dedupeKey: (r.dedupe_key as string | null) ?? null,
    updatedAt: Number(r.updated_at),
  };
}

function mapFreelanceProposalRow(r: Record<string, unknown>): EcoFreelanceProposal {
  return {
    id: String(r.id),
    leadId: String(r.lead_id),
    version: Number(r.version ?? 1),
    bidAmount: r.bid_amount != null ? Number(r.bid_amount) : null,
    currency: String(r.currency || 'USD'),
    coverLetterMd: String(r.cover_letter_md ?? ''),
    draftedBy: (r.drafted_by as ExecutionOwner) || 'ai',
    status: r.status as EcoFreelanceProposalStatus,
    submittedAt: r.submitted_at != null ? Number(r.submitted_at) : null,
    updatedAt: Number(r.updated_at),
  };
}

function mapRoiRow(r: Record<string, unknown>): EcoRoiEntry {
  return {
    id: String(r.id),
    departmentId: (r.department_id as string | null) ?? null,
    projectId: (r.project_id as string | null) ?? null,
    label: String(r.label),
    kind: r.kind === 'revenue' ? 'revenue' : 'cost',
    amount: Number(r.amount),
    currency: String(r.currency || 'USD'),
    dateKey: String(r.date_key),
    notes: (r.notes as string | null) ?? null,
    createdAt: Number(r.created_at),
  };
}

function mapSheetBindingRow(r: Record<string, unknown>): EcoSheetSyncBinding {
  return {
    id: String(r.id),
    appId: String(r.app_id),
    label: String(r.label),
    adapterKind: r.adapter_kind as EcoSheetAdapterKind,
    spreadsheetId: String(r.spreadsheet_id),
    driveFolderId: (r.drive_folder_id as string | null) ?? null,
    sheetTabName: (r.sheet_tab_name as string | null) ?? null,
    departmentId: (r.department_id as string | null) ?? null,
    goalId: (r.goal_id as string | null) ?? null,
    columnMapping: parseJson<Record<string, string>>(r.column_mapping as string, {}),
    direction: r.direction as EcoSheetSyncDirection,
    conflictPolicy: r.conflict_policy as EcoSheetConflictPolicy,
    cadenceMinutes: Number(r.cadence_minutes ?? 30),
    headRevisionId: (r.head_revision_id as string | null) ?? null,
    lastSyncedAt: r.last_synced_at != null ? Number(r.last_synced_at) : null,
    lastStatus: r.last_status as ConnectorHealthStatus,
    lastError: (r.last_error as string | null) ?? null,
    enabled: Boolean(r.enabled),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapCompanionDeviceRow(r: Record<string, unknown>): EcoCompanionDevice {
  return {
    id: String(r.id),
    deviceId: String(r.device_id),
    appId: String(r.app_id),
    name: String(r.name),
    platform: r.platform as EcoCompanionDevice['platform'],
    transport: r.transport as EcoCompanionDevice['transport'],
    scopes: parseJson<string[]>(r.scopes as string, []),
    tokenHash: (r.token_hash as string | null) ?? null,
    lastSeenAt: r.last_seen_at != null ? Number(r.last_seen_at) : null,
    revokedAt: r.revoked_at != null ? Number(r.revoked_at) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapCompanionEventRow(r: Record<string, unknown>): EcoCompanionEvent {
  return {
    eventId: String(r.event_id),
    deviceId: String(r.device_id),
    appId: String(r.app_id),
    entityType: r.entity_type as EcoCompanionEvent['entityType'],
    entityId: String(r.entity_id),
    op: r.op === 'delete' ? 'delete' : 'upsert',
    sourceDevice: String(r.source_device),
    payload: parseJson<Record<string, unknown>>(r.payload as string, {}),
    receivedAt: Number(r.received_at),
    processedAt: r.processed_at != null ? Number(r.processed_at) : null,
  };
}

function mapJobQueueRow(r: Record<string, unknown>): OrgJobQueueItem {
  return {
    id: String(r.id),
    idempotencyKey: String(r.idempotency_key),
    sourceType: r.source_type as OrgJobQueueItem['sourceType'],
    sourceId: String(r.source_id),
    name: String(r.name),
    departmentId: (r.department_id as string | null) ?? null,
    projectId: (r.project_id as string | null) ?? null,
    teamId: (r.team_id as string | null) ?? null,
    directive: String(r.directive),
    timezone: (r.timezone as string | null) ?? null,
    category: r.category as OrgJobQueueCategory,
    autonomyPolicy: r.autonomy_policy as AutonomyPolicy,
    status: r.status as OrgJobQueueStatus,
    attempt: Number(r.attempt ?? 0),
    maxAttempts: Number(r.max_attempts ?? 3),
    sideEffectPossible: Boolean(r.side_effect_possible),
    scheduledAt: Number(r.scheduled_at),
    nextAttemptAt: Number(r.next_attempt_at),
    startedAt: r.started_at != null ? Number(r.started_at) : null,
    finishedAt: r.finished_at != null ? Number(r.finished_at) : null,
    runId: (r.run_id as string | null) ?? null,
    lastError: (r.last_error as string | null) ?? null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapConnectorStateRow(r: Record<string, unknown>): ConnectorStatusSummary {
  return {
    connectorId: String(r.connector_id),
    connectorType: String(r.connector_type),
    label: String(r.label),
    status: r.status as ConnectorHealthStatus,
    circuitState: r.circuit_state as ConnectorCircuitState,
    lastSyncedAt: r.last_synced_at != null ? Number(r.last_synced_at) : null,
    lastError: (r.last_error as string | null) ?? null,
    consecutiveFailures: Number(r.consecutive_failures ?? 0),
    cooldownUntil: r.cooldown_until != null ? Number(r.cooldown_until) : null,
    quotaUsed: Number(r.quota_used ?? 0),
    quotaLimit: r.quota_limit != null ? Number(r.quota_limit) : null,
    recordCount: Number(r.record_count ?? 0),
    updatedAt: Number(r.updated_at),
  };
}

function mapBudgetRow(r: Record<string, unknown>): OrgCostBudget {
  return {
    id: String(r.id),
    scopeType: r.scope_type as OrgCostBudgetScope,
    scopeId: String(r.scope_id),
    amountUsd: Number(r.amount_usd),
    enabled: Boolean(r.enabled),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapBriefingRow(r: Record<string, unknown>): MorningBriefingSnapshot {
  return {
    id: String(r.id),
    dateKey: String(r.date_key),
    kind: r.kind === 'night' ? 'night' : 'morning',
    sleepWindowStart: Number(r.sleep_window_start),
    sleepWindowEnd: Number(r.sleep_window_end),
    verdictHeadline: String(r.verdict_headline),
    verdictSubtext: String(r.verdict_subtext ?? ''),
    autoActionsCount: Number(r.auto_actions_count ?? 0),
    waitingApprovalsCount: Number(r.waiting_approvals_count ?? 0),
    alertsCount: Number(r.alerts_count ?? 0),
    overnightSpendUsd: Number(r.overnight_spend_usd ?? 0),
    nightlyBudgetUsd: Number(r.nightly_budget_usd ?? 5.0),
    clockSegments: parseJson<OvernightClockSegment[]>(r.clock_segments as string, []),
    aiPlanTaskIds: parseJson<string[]>(r.ai_plan_task_ids as string, []),
    humanPlanTaskIds: parseJson<string[]>(r.human_plan_task_ids as string, []),
    morningEnergyPct: r.morning_energy_pct != null ? Number(r.morning_energy_pct) : null,
    yesterdayGymMinutes: Number(r.yesterday_gym_minutes ?? 0),
    yesterdaySteps: Number(r.yesterday_steps ?? 0),
    yesterdayHabitsCompleted: Number(r.yesterday_habits_completed ?? 0),
    yesterdayHabitsTotal: Number(r.yesterday_habits_total ?? 0),
    yesterdayMoodScore: r.yesterday_mood_score != null ? Number(r.yesterday_mood_score) : null,
    spokenSummary: String(r.spoken_summary ?? ''),
    acknowledgedAt: r.acknowledged_at != null ? Number(r.acknowledged_at) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

export const ecosystemRepository = EcosystemRepository.getInstance();
