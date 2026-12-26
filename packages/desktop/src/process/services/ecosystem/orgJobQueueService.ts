/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import { Cron } from 'croner';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { computeNextCronRunAt } from '@/common/org/orgCronRules';
import { createLogger } from '@/common/utils/logger';

const logger = createLogger('orgJobQueueService');

export const PAUSE_ALL_STATE_KEY = 'aionui:org-scheduler-pause-all';
export const OVERNIGHT_WINDOW_STATE_KEY = 'aionui:org-overnight-window';
export const DEFAULT_MAX_CONCURRENT_JOBS = 4;
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_WAKE_STAGGER_MS = 15_000;
export const DEFAULT_BACKOFF_SCHEDULE_MS = [60_000, 300_000, 900_000] as const;

export type OrgQueuedJobKind = 'cron' | 'recurring_task' | 'connector_sync' | 'briefing' | 'manual';
export type OrgQueuedJobStatus = 'queued' | 'running' | 'completed' | 'retry_wait' | 'dead_letter' | 'cancelled';

export type OrgQueuedJob = {
  id: string;
  idempotencyKey: string;
  jobKind: OrgQueuedJobKind;
  sourceId: string;
  name: string;
  departmentId: string | null;
  projectId: string | null;
  teamId: string | null;
  targetType: string | null;
  targetId: string | null;
  directive: string;
  timezone: string | null;
  scheduledAt: number;
  status: OrgQueuedJobStatus;
  attempt: number;
  maxAttempts: number;
  nextRetryAt: number | null;
  sideEffectsPossible: boolean;
  lastError: string | null;
  runId: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  updatedAt: number;
};

export type EnqueueOrgJobInput = {
  idempotencyKey: string;
  jobKind: OrgQueuedJobKind;
  sourceId: string;
  name: string;
  directive: string;
  scheduledAt: number;
  departmentId?: string | null;
  projectId?: string | null;
  teamId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  timezone?: string | null;
  maxAttempts?: number;
  sideEffectsPossible?: boolean;
};

export type OrgPauseState = {
  paused: boolean;
  reason: string | null;
  pausedAt: number | null;
  pausedBy: string | null;
};

export type OvernightWindowConfig = {
  enabled: boolean;
  startHour: number;
  startMinute: number;
  endHour: number;
  endMinute: number;
  timezone?: string;
};

export const DEFAULT_OVERNIGHT_WINDOW: OvernightWindowConfig = {
  enabled: true,
  startHour: 23,
  startMinute: 0,
  endHour: 6,
  endMinute: 30,
};

export type JobExecutionOutcome = {
  success: boolean;
  runId?: string;
  error?: string;
  /** True when the underlying engine was temporarily busy (concurrency cap) — requeue without burning retry budget. */
  retryLater?: boolean;
  /** Runtime override if execution evidence indicates side effects may have occurred. */
  sideEffectsPossible?: boolean;
};

export type JobExecutorFn = (job: OrgQueuedJob) => Promise<JobExecutionOutcome>;

export type PowerBlockerAdapter = {
  start: (type: 'prevent-app-suspension' | 'prevent-display-sleep') => number;
  stop: (id: number) => void;
  isStarted: (id: number) => boolean;
};

export type PowerMonitorAdapter = {
  on: (event: 'suspend' | 'resume', listener: () => void) => void;
  removeListener?: (event: 'suspend' | 'resume', listener: () => void) => void;
};

type JobRow = {
  id: string;
  idempotency_key: string;
  source_type: string;
  source_id: string;
  name: string;
  department_id: string | null;
  project_id: string | null;
  team_id: string | null;
  target_type: string | null;
  target_id: string | null;
  directive: string;
  timezone: string | null;
  scheduled_at: number;
  status: string;
  attempt: number;
  max_attempts: number;
  next_attempt_at: number;
  side_effect_possible: number;
  last_error: string | null;
  run_id: string | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  updated_at: number;
};

function rowToJob(row: JobRow): OrgQueuedJob {
  const status = row.status as OrgQueuedJobStatus;
  return {
    id: row.id,
    idempotencyKey: row.idempotency_key,
    jobKind: row.source_type as OrgQueuedJobKind,
    sourceId: row.source_id,
    name: row.name,
    departmentId: row.department_id,
    projectId: row.project_id,
    teamId: row.team_id,
    targetType: row.target_type ?? null,
    targetId: row.target_id ?? null,
    directive: row.directive,
    timezone: row.timezone,
    scheduledAt: Number(row.scheduled_at),
    status,
    attempt: Number(row.attempt),
    maxAttempts: Number(row.max_attempts),
    nextRetryAt: status === 'retry_wait' ? Number(row.next_attempt_at) : null,
    sideEffectsPossible: Boolean(row.side_effect_possible),
    lastError: row.last_error,
    runId: row.run_id,
    createdAt: Number(row.created_at),
    startedAt: row.started_at == null ? null : Number(row.started_at),
    finishedAt: row.finished_at == null ? null : Number(row.finished_at),
    updatedAt: Number(row.updated_at),
  };
}

/**
 * Compute next run timestamp using `croner` with explicit IANA timezone support,
 * falling back to `computeNextCronRunAt` if timezone or expression is unsupported.
 */
export function computeNextRunAtWithTimezone(
  cronExpression: string,
  fromMs: number = Date.now(),
  timezone?: string | null
): number | undefined {
  try {
    const job = new Cron(cronExpression, {
      paused: true,
      ...(timezone?.trim() ? { timezone: timezone.trim() } : {}),
    });
    const next = job.nextRun(new Date(fromMs));
    job.stop();
    if (next) return next.getTime();
  } catch {
    // Fall back to local parser below
  }
  return computeNextCronRunAt(cronExpression, fromMs);
}

/** Check whether `nowMs` falls inside the configured overnight autonomy window (supports cross-midnight e.g. 23:00–06:30). */
export function isWithinOvernightWindow(
  nowMs: number = Date.now(),
  config: OvernightWindowConfig = DEFAULT_OVERNIGHT_WINDOW
): boolean {
  if (!config.enabled) return false;
  let hour: number;
  let minute: number;
  if (config.timezone?.trim()) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: config.timezone.trim(),
        hour: 'numeric',
        minute: 'numeric',
        hour12: false,
      }).formatToParts(new Date(nowMs));
      hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
      minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
    } catch {
      const d = new Date(nowMs);
      hour = d.getHours();
      minute = d.getMinutes();
    }
  } else {
    const d = new Date(nowMs);
    hour = d.getHours();
    minute = d.getMinutes();
  }

  const currentMins = hour * 60 + minute;
  const startMins = config.startHour * 60 + config.startMinute;
  const endMins = config.endHour * 60 + config.endMinute;

  if (startMins <= endMins) {
    return currentMins >= startMins && currentMins < endMins;
  }
  // Crosses midnight (e.g., 23:00 -> 06:30)
  return currentMins >= startMins || currentMins < endMins;
}

function loadElectronPowerAdapters(): { blocker: PowerBlockerAdapter | null; monitor: PowerMonitorAdapter | null } {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as {
      powerSaveBlocker?: PowerBlockerAdapter;
      powerMonitor?: PowerMonitorAdapter;
    };
    return {
      blocker: electron?.powerSaveBlocker ?? null,
      monitor: electron?.powerMonitor ?? null,
    };
  } catch {
    return { blocker: null, monitor: null };
  }
}

export type OrgJobQueueOptions = {
  maxConcurrency?: number;
  backoffScheduleMs?: readonly number[];
  wakeStaggerMs?: number;
  jitterRatio?: number;
  overnightWindow?: OvernightWindowConfig;
  powerBlocker?: PowerBlockerAdapter | null;
  powerMonitor?: PowerMonitorAdapter | null;
  onWake?: (wakeAt: number) => void;
};

/**
 * Durable SQLite-backed non-blocking job queue for Organization Mode overnight
 * and scheduled automation.
 */
export class OrgJobQueueService {
  private readonly db: ISqliteDriver;
  private readonly maxConcurrency: number;
  private readonly backoffScheduleMs: readonly number[];
  private readonly wakeStaggerMs: number;
  private readonly jitterRatio: number;
  private overnightWindow: OvernightWindowConfig;
  private readonly powerBlocker: PowerBlockerAdapter | null;
  private readonly powerMonitor: PowerMonitorAdapter | null;
  private readonly activeWorkers = new Map<string, Promise<void>>();
  private powerBlockerId: number | null = null;
  private wakeStaggerActiveUntil = 0;
  private nextStaggeredDispatchAt = 0;
  private suspendListener: (() => void) | null = null;
  private resumeListener: (() => void) | null = null;

  constructor(db: ISqliteDriver, options: OrgJobQueueOptions = {}) {
    this.db = db;
    this.maxConcurrency = Math.max(1, options.maxConcurrency ?? DEFAULT_MAX_CONCURRENT_JOBS);
    this.backoffScheduleMs = options.backoffScheduleMs ?? DEFAULT_BACKOFF_SCHEDULE_MS;
    this.wakeStaggerMs = Math.max(0, options.wakeStaggerMs ?? DEFAULT_WAKE_STAGGER_MS);
    this.jitterRatio = Math.min(0.5, Math.max(0, options.jitterRatio ?? 0.1));
    this.overnightWindow = options.overnightWindow ?? DEFAULT_OVERNIGHT_WINDOW;

    const defaults = loadElectronPowerAdapters();
    this.powerBlocker = options.powerBlocker !== undefined ? options.powerBlocker : defaults.blocker;
    this.powerMonitor = options.powerMonitor !== undefined ? options.powerMonitor : defaults.monitor;

    this.ensureSchema();
    this.loadOvernightWindowConfig();
    if (options.onWake || this.powerMonitor) {
      this.attachPowerMonitor(options.onWake);
    }
  }

  /** Aligns with canonical `migrationsV50.ts` `org_job_queue` schema (+ additive `target_type`/`target_id`). */
  private ensureSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS org_job_queue (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT UNIQUE NOT NULL,
        source_type TEXT NOT NULL CHECK(source_type IN ('cron', 'recurring_task', 'connector_sync', 'briefing', 'manual')),
        source_id TEXT NOT NULL,
        name TEXT NOT NULL,
        department_id TEXT,
        project_id TEXT,
        team_id TEXT,
        directive TEXT NOT NULL,
        timezone TEXT,
        category TEXT NOT NULL DEFAULT 'autonomous_safe' CHECK(category IN ('autonomous_safe', 'approval_required')),
        autonomy_policy TEXT NOT NULL DEFAULT 'approval_required' CHECK(autonomy_policy IN ('approval_required', 'auto_after_verified')),
        status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'running', 'retry_wait', 'completed', 'failed', 'dead_letter', 'cancelled')),
        attempt INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        side_effect_possible INTEGER NOT NULL DEFAULT 0,
        scheduled_at INTEGER NOT NULL,
        next_attempt_at INTEGER NOT NULL,
        started_at INTEGER,
        finished_at INTEGER,
        run_id TEXT,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_org_job_queue_status_next ON org_job_queue(status, next_attempt_at);
      CREATE INDEX IF NOT EXISTS idx_org_job_queue_source ON org_job_queue(source_type, source_id);
      CREATE INDEX IF NOT EXISTS idx_org_job_queue_scheduled ON org_job_queue(scheduled_at DESC);
      CREATE TABLE IF NOT EXISTS org_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    const cols = new Set(
      (this.db.prepare('PRAGMA table_info(org_job_queue)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!cols.has('target_type')) {
      this.db.exec('ALTER TABLE org_job_queue ADD COLUMN target_type TEXT');
    }
    if (!cols.has('target_id')) {
      this.db.exec('ALTER TABLE org_job_queue ADD COLUMN target_id TEXT');
    }
  }

  private loadOvernightWindowConfig(): void {
    try {
      const row = this.db.prepare('SELECT value FROM org_state WHERE key = ?').get(OVERNIGHT_WINDOW_STATE_KEY) as
        | { value: string }
        | undefined;
      if (row?.value) {
        const parsed = JSON.parse(row.value) as Partial<OvernightWindowConfig>;
        this.overnightWindow = {
          ...this.overnightWindow,
          ...parsed,
        };
      }
    } catch {
      // Keep default overnight window
    }
  }

  public setOvernightWindow(config: OvernightWindowConfig): void {
    this.overnightWindow = config;
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(OVERNIGHT_WINDOW_STATE_KEY, JSON.stringify(config), now);
  }

  public getOvernightWindow(): OvernightWindowConfig {
    return { ...this.overnightWindow };
  }

  /** Global kill switch persisted in SQLite `org_state`. Immediately halts new dispatches. */
  public pauseAll(reason: string, actor = 'user', now: number = Date.now()): OrgPauseState {
    const state: OrgPauseState = {
      paused: true,
      reason: reason.trim() || 'Paused by operator',
      pausedAt: now,
      pausedBy: actor,
    };
    this.db
      .prepare(
        `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(PAUSE_ALL_STATE_KEY, JSON.stringify(state), now);
    this.db
      .prepare(
        `INSERT INTO org_state (key, value, updated_at) VALUES ('aionui:org-pause-all', 'true', ?)
         ON CONFLICT(key) DO UPDATE SET value = 'true', updated_at = excluded.updated_at`
      )
      .run(now);
    this.releasePowerSaveBlocker();
    return state;
  }

  public resumeAll(now: number = Date.now()): OrgPauseState {
    const state: OrgPauseState = {
      paused: false,
      reason: null,
      pausedAt: null,
      pausedBy: null,
    };
    this.db
      .prepare(
        `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(PAUSE_ALL_STATE_KEY, JSON.stringify(state), now);
    this.db
      .prepare(
        `INSERT INTO org_state (key, value, updated_at) VALUES ('aionui:org-pause-all', 'false', ?)
         ON CONFLICT(key) DO UPDATE SET value = 'false', updated_at = excluded.updated_at`
      )
      .run(now);
    return state;
  }

  public getPauseState(): OrgPauseState {
    try {
      const row = this.db.prepare('SELECT value FROM org_state WHERE key = ?').get(PAUSE_ALL_STATE_KEY) as
        | { value: string }
        | undefined;
      if (row?.value) {
        const parsed = JSON.parse(row.value) as Partial<OrgPauseState>;
        if (parsed.paused) {
          return {
            paused: true,
            reason: typeof parsed.reason === 'string' ? parsed.reason : null,
            pausedAt: typeof parsed.pausedAt === 'number' ? parsed.pausedAt : null,
            pausedBy: typeof parsed.pausedBy === 'string' ? parsed.pausedBy : null,
          };
        }
      }
      const ecoRow = this.db.prepare("SELECT value FROM org_state WHERE key = 'aionui:org-pause-all'").get() as
        | { value: string }
        | undefined;
      if (ecoRow?.value === 'true') {
        return { paused: true, reason: 'Paused via Organization Pause All', pausedAt: null, pausedBy: 'user' };
      }
    } catch {
      // Fall through to default unpaused state
    }
    return { paused: false, reason: null, pausedAt: null, pausedBy: null };
  }

  /** Fast idempotent enqueue (`<5ms`). Duplicate `idempotencyKey` returns the existing row. */
  public enqueue(input: EnqueueOrgJobInput, now: number = Date.now()): { job: OrgQueuedJob; inserted: boolean } {
    const existing = this.db
      .prepare('SELECT * FROM org_job_queue WHERE idempotency_key = ?')
      .get(input.idempotencyKey) as JobRow | undefined;
    if (existing) {
      return { job: rowToJob(existing), inserted: false };
    }

    const id = `job_${now}_${crypto.randomUUID().slice(0, 8)}`;
    const maxAttempts = Math.max(1, input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
    const sideEffects = input.sideEffectsPossible ? 1 : 0;
    const category = input.sideEffectsPossible ? 'approval_required' : 'autonomous_safe';

    this.db
      .prepare(
        `INSERT INTO org_job_queue (
          id, idempotency_key, source_type, source_id, name,
          department_id, project_id, team_id, target_type, target_id,
          directive, timezone, category, autonomy_policy, status, attempt, max_attempts,
          side_effect_possible, scheduled_at, next_attempt_at, started_at, finished_at,
          run_id, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approval_required', 'queued', 0, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)`
      )
      .run(
        id,
        input.idempotencyKey,
        input.jobKind,
        input.sourceId,
        input.name,
        input.departmentId ?? null,
        input.projectId ?? null,
        input.teamId ?? null,
        input.targetType ?? null,
        input.targetId ?? null,
        input.directive,
        input.timezone ?? null,
        category,
        maxAttempts,
        sideEffects,
        input.scheduledAt,
        input.scheduledAt,
        now,
        now
      );

    const created = this.getJob(id)!;
    this.syncPowerSaveBlocker(now);
    return { job: created, inserted: true };
  }

  public getJob(id: string): OrgQueuedJob | null {
    const row = this.db.prepare('SELECT * FROM org_job_queue WHERE id = ?').get(id) as JobRow | undefined;
    return row ? rowToJob(row) : null;
  }

  public listJobs(filter?: { statuses?: OrgQueuedJobStatus[]; limit?: number }): OrgQueuedJob[] {
    const limit = filter?.limit ?? 100;
    if (filter?.statuses?.length) {
      const placeholders = filter.statuses.map(() => '?').join(',');
      const rows = this.db
        .prepare(`SELECT * FROM org_job_queue WHERE status IN (${placeholders}) ORDER BY scheduled_at ASC LIMIT ?`)
        .all(...filter.statuses, limit) as JobRow[];
      return rows.map(rowToJob);
    }
    const rows = this.db.prepare('SELECT * FROM org_job_queue ORDER BY created_at DESC LIMIT ?').all(limit) as JobRow[];
    return rows.map(rowToJob);
  }

  public getDeadLetters(limit = 50): OrgQueuedJob[] {
    return this.listJobs({ statuses: ['dead_letter'], limit });
  }

  public getActiveWorkerCount(): number {
    return this.activeWorkers.size;
  }

  /** Recover orphaned `running` queue rows after an unexpected restart. */
  public recoverStuckRunningJobs(now: number = Date.now()): number {
    const rows = this.db.prepare("SELECT * FROM org_job_queue WHERE status = 'running'").all() as JobRow[];
    let recovered = 0;
    for (const row of rows) {
      if (this.activeWorkers.has(row.id)) continue;
      if (row.side_effect_possible) {
        this.db
          .prepare(
            `UPDATE org_job_queue
             SET status = 'dead_letter', last_error = ?, finished_at = ?, updated_at = ?
             WHERE id = ? AND status = 'running'`
          )
          .run('Interrupted mid-execution with possible side effects; manual review required.', now, now, row.id);
      } else {
        this.db
          .prepare(
            `UPDATE org_job_queue
             SET status = 'retry_wait', next_attempt_at = ?, last_error = ?, updated_at = ?
             WHERE id = ? AND status = 'running'`
          )
          .run(now, 'Interrupted on process restart; requeued automatically.', now, row.id);
      }
      recovered += 1;
    }
    return recovered;
  }

  /**
   * Phase 2: Non-blocking dispatch of ready jobs up to `maxConcurrency`.
   * Returns immediately with the IDs of newly started workers while workers execute concurrently.
   */
  public dispatchReady(executor: JobExecutorFn, now: number = Date.now()): string[] {
    if (this.getPauseState().paused) {
      this.releasePowerSaveBlocker();
      return [];
    }

    const availableSlots = this.maxConcurrency - this.activeWorkers.size;
    if (availableSlots <= 0) {
      this.syncPowerSaveBlocker(now);
      return [];
    }

    // Stagger post-wake missed runs (15s spacing) so resume does not stampede.
    const inWakeStagger = this.wakeStaggerMs > 0 && now < this.wakeStaggerActiveUntil;
    if (inWakeStagger && now < this.nextStaggeredDispatchAt) {
      this.syncPowerSaveBlocker(now);
      return [];
    }
    const dispatchLimit = inWakeStagger ? 1 : availableSlots;

    const candidates = this.db
      .prepare(
        `SELECT * FROM org_job_queue
         WHERE (status = 'queued' AND scheduled_at <= ?)
            OR (status = 'retry_wait' AND next_attempt_at <= ?)
         ORDER BY scheduled_at ASC, created_at ASC
         LIMIT ?`
      )
      .all(now, now, dispatchLimit) as JobRow[];

    const dispatchedIds: string[] = [];
    for (const row of candidates) {
      const claim = this.db
        .prepare(
          `UPDATE org_job_queue
           SET status = 'running', attempt = attempt + 1, started_at = ?, updated_at = ?
           WHERE id = ? AND status IN ('queued', 'retry_wait')`
        )
        .run(now, now, row.id);
      if ((claim.changes ?? 0) === 0) continue;

      const claimed = this.getJob(row.id);
      if (!claimed) continue;

      dispatchedIds.push(claimed.id);
      const workerPromise = this.runWorker(claimed, executor).finally(() => {
        this.activeWorkers.delete(claimed.id);
        this.syncPowerSaveBlocker(Date.now());
      });
      this.activeWorkers.set(claimed.id, workerPromise);

      if (inWakeStagger) {
        this.nextStaggeredDispatchAt = now + this.wakeStaggerMs;
        break;
      }
    }

    this.syncPowerSaveBlocker(now);
    return dispatchedIds;
  }

  private computeBackoffMs(attempt: number): number {
    const idx = Math.min(Math.max(0, attempt - 1), this.backoffScheduleMs.length - 1);
    const base = this.backoffScheduleMs[idx] ?? 60_000;
    if (this.jitterRatio <= 0) return base;
    const jitter = Math.round(base * this.jitterRatio * Math.random());
    return base + jitter;
  }

  private async runWorker(job: OrgQueuedJob, executor: JobExecutorFn): Promise<void> {
    let outcome: JobExecutionOutcome;
    try {
      outcome = await executor(job);
    } catch (err) {
      outcome = {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const finishedAt = Date.now();
    if (outcome.success) {
      this.db
        .prepare(
          `UPDATE org_job_queue
           SET status = 'completed', run_id = COALESCE(?, run_id), last_error = NULL,
               finished_at = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(outcome.runId ?? null, finishedAt, finishedAt, job.id);
      return;
    }

    const errorMessage = outcome.error || 'Job execution failed';
    if (outcome.retryLater) {
      // Engine concurrency cap reached — do not count as a failed attempt, retry shortly.
      const nextRetryAt = finishedAt + Math.min(15_000, this.backoffScheduleMs[0] ?? 15_000);
      this.db
        .prepare(
          `UPDATE org_job_queue
           SET status = 'retry_wait', attempt = MAX(0, attempt - 1), next_attempt_at = ?,
               last_error = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(nextRetryAt, errorMessage, finishedAt, job.id);
      return;
    }

    const sideEffectsPossible = outcome.sideEffectsPossible ?? job.sideEffectsPossible;
    const canRetry = !sideEffectsPossible && job.attempt < job.maxAttempts;

    if (canRetry) {
      const delayMs = this.computeBackoffMs(job.attempt);
      const nextRetryAt = finishedAt + delayMs;
      this.db
        .prepare(
          `UPDATE org_job_queue
           SET status = 'retry_wait', next_attempt_at = ?, last_error = ?,
               run_id = COALESCE(?, run_id), updated_at = ?
           WHERE id = ?`
        )
        .run(nextRetryAt, errorMessage, outcome.runId ?? null, finishedAt, job.id);
      logger.warn(
        `[OrgJobQueueService] Job ${job.id} failed (attempt ${job.attempt}/${job.maxAttempts}); retrying in ${delayMs}ms`
      );
    } else {
      const reason = sideEffectsPossible
        ? `${errorMessage} (0 auto-retries: side effects possible)`
        : `${errorMessage} (exhausted ${job.attempt}/${job.maxAttempts} attempts)`;
      this.db
        .prepare(
          `UPDATE org_job_queue
           SET status = 'dead_letter', side_effect_possible = ?, last_error = ?,
               run_id = COALESCE(?, run_id), finished_at = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(sideEffectsPossible ? 1 : 0, reason, outcome.runId ?? null, finishedAt, finishedAt, job.id);
      logger.warn(`[OrgJobQueueService] Job ${job.id} moved to dead_letter: ${reason}`);
    }
  }

  /** Wait until all currently dispatched workers have settled (used in tests and graceful shutdown). */
  public async waitForActiveWorkers(): Promise<void> {
    await Promise.allSettled(Array.from(this.activeWorkers.values()));
  }

  private hasPendingOrRunningWork(): boolean {
    if (this.activeWorkers.size > 0) return true;
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM org_job_queue WHERE status IN ('queued', 'running', 'retry_wait')")
      .get() as { count: number } | undefined;
    return Number(row?.count ?? 0) > 0;
  }

  /** Acquire powerSaveBlocker ONLY during overnight window while jobs are queued/running; release otherwise. */
  public syncPowerSaveBlocker(now: number = Date.now()): boolean {
    if (!this.powerBlocker) return false;
    const shouldHold =
      !this.getPauseState().paused &&
      isWithinOvernightWindow(now, this.overnightWindow) &&
      this.hasPendingOrRunningWork();

    if (shouldHold) {
      if (this.powerBlockerId === null || !this.powerBlocker.isStarted(this.powerBlockerId)) {
        this.powerBlockerId = this.powerBlocker.start('prevent-app-suspension');
        logger.info(`[OrgJobQueueService] Acquired overnight powerSaveBlocker (id=${this.powerBlockerId})`);
      }
      return true;
    }

    this.releasePowerSaveBlocker();
    return false;
  }

  public releasePowerSaveBlocker(): void {
    if (this.powerBlocker && this.powerBlockerId !== null) {
      try {
        if (this.powerBlocker.isStarted(this.powerBlockerId)) {
          this.powerBlocker.stop(this.powerBlockerId);
        }
      } catch {
        // Ignore platform errors on shutdown
      }
      this.powerBlockerId = null;
    }
  }

  public isPowerSaveBlockerActive(): boolean {
    return this.powerBlockerId !== null && Boolean(this.powerBlocker?.isStarted(this.powerBlockerId));
  }

  public handlePowerSuspend(): void {
    logger.info('[OrgJobQueueService] System suspending; releasing powerSaveBlocker');
    this.releasePowerSaveBlocker();
  }

  public handlePowerResume(now: number = Date.now()): void {
    const pendingCount = this.listJobs({ statuses: ['queued', 'retry_wait'], limit: 100 }).length;
    if (pendingCount > 0 && this.wakeStaggerMs > 0) {
      // Stagger missed/queued runs by wakeStaggerMs (15s) per job on resume.
      this.wakeStaggerActiveUntil = now + pendingCount * this.wakeStaggerMs + this.wakeStaggerMs;
      this.nextStaggeredDispatchAt = now;
      logger.info(
        `[OrgJobQueueService] System resumed with ${pendingCount} queued job(s); staggering dispatches every ${this.wakeStaggerMs}ms`
      );
    }
    this.syncPowerSaveBlocker(now);
  }

  private attachPowerMonitor(onWake?: (wakeAt: number) => void): void {
    if (!this.powerMonitor) return;
    this.suspendListener = () => this.handlePowerSuspend();
    this.resumeListener = () => {
      const wakeAt = Date.now();
      this.handlePowerResume(wakeAt);
      onWake?.(wakeAt);
    };
    this.powerMonitor.on('suspend', this.suspendListener);
    this.powerMonitor.on('resume', this.resumeListener);
  }

  public dispose(): void {
    if (this.powerMonitor?.removeListener) {
      if (this.suspendListener) this.powerMonitor.removeListener('suspend', this.suspendListener);
      if (this.resumeListener) this.powerMonitor.removeListener('resume', this.resumeListener);
    }
    this.releasePowerSaveBlocker();
  }
}
