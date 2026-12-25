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

const logger = createLogger('connectorRuntime');

export type ConnectorCircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN' | 'AUTH_REQUIRED';

export type ConnectorSourceStatus = 'live' | 'stale' | 'auth_required' | 'error' | 'offline';

export type ConnectorStateRecord = {
  connectorId: string;
  connectorType: string;
  label: string;
  status: string;
  circuitState: ConnectorCircuitState;
  lastSyncedAt: number | null;
  lastError: string | null;
  consecutiveFailures: number;
  cooldownUntil: number | null;
  quotaUsed: number;
  quotaLimit: number | null;
  recordCount: number;
  updatedAt: number;
};

export type CachedSnapshotResult<T = unknown> = {
  data: T | null;
  updatedAt: number | null;
  sourceStatus: ConnectorSourceStatus;
  staleAgeMs: number | null;
  lastError: string | null;
};

export type ConnectorQuotaPolicy = {
  dailyLimit: number;
  /** Soft ceiling ratio for background polling (e.g. 0.80 = 80% of dailyLimit). */
  softCeilingRatio: number;
};

/** Default quota policies for known external connectors. */
export const DEFAULT_CONNECTOR_QUOTA_POLICIES: Record<string, ConnectorQuotaPolicy> = {
  youtube: { dailyLimit: 10_000, softCeilingRatio: 0.8 },
  instagram: { dailyLimit: 200, softCeilingRatio: 0.85 },
  github: { dailyLimit: 5_000, softCeilingRatio: 0.85 },
  google_sheets: { dailyLimit: 3_000, softCeilingRatio: 0.85 },
};

/** Escalating cooldown backoff for 3x 5xx circuit trips: 15m -> 30m -> 60m. */
export const CIRCUIT_BACKOFF_TIERS_MS = [15 * 60 * 1000, 30 * 60 * 1000, 60 * 60 * 1000] as const;
export const CIRCUIT_FAILURE_THRESHOLD = 3;
export const DEFAULT_SNAPSHOT_FRESH_TTL_MS = 60 * 60 * 1000; // 1 hour

export type ConnectorFetchError = Error & {
  httpStatus?: number;
  retryAfter?: string | number | null;
  isOffline?: boolean;
};

export type ExecuteWithCacheOptions<T> = {
  connectorId: string;
  connectorType: string;
  label?: string;
  entityKey: string;
  /** Quota units charged for this call (default 1). */
  quotaCost?: number;
  /** True for background/scheduled polling (enforces soft ceiling e.g. 80%); false for interactive user calls. */
  isBackground?: boolean;
  /** Override daily quota policy for this connector. */
  quotaPolicy?: ConnectorQuotaPolicy;
  /** Freshness TTL in ms before cached data is marked `stale` (default 1h). */
  freshTtlMs?: number;
  /** Optional record count to persist on `connector_state`. */
  getRecordCount?: (data: T) => number;
  now?: number;
};

export type ExecuteWithCacheResult<T> = CachedSnapshotResult<T> & {
  fromCache: boolean;
  circuitState: ConnectorCircuitState;
};

type ConnectorStateRow = {
  connector_id: string;
  connector_type: string;
  label: string;
  status: string;
  circuit_state: string;
  last_synced_at: number | null;
  last_error: string | null;
  consecutive_failures: number;
  cooldown_until: number | null;
  quota_used: number;
  quota_limit: number | null;
  record_count: number;
  updated_at: number;
};

type SnapshotRow = {
  id: string;
  connector_id: string;
  entity_key: string;
  payload: string;
  fetched_at: number;
  expires_at: number | null;
};

function toCircuitEnum(raw: string | null | undefined): ConnectorCircuitState {
  const upper = (raw || 'CLOSED').toUpperCase();
  if (upper === 'OPEN' || upper === 'HALF_OPEN' || upper === 'AUTH_REQUIRED') return upper;
  return 'CLOSED';
}

function toDbCircuit(state: ConnectorCircuitState): string {
  return state.toLowerCase();
}

function utcDateKey(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

/** Parse HTTP `Retry-After` header (seconds integer OR HTTP-date string) into milliseconds. */
export function parseRetryAfterMs(retryAfter: string | number | null | undefined, now = Date.now()): number | null {
  if (retryAfter === null || retryAfter === undefined) return null;
  if (typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.round(retryAfter * 1000);
  }
  const str = String(retryAfter).trim();
  if (!str) return null;
  if (/^\d+$/.test(str)) {
    const secs = Number(str);
    return secs > 0 ? secs * 1000 : null;
  }
  const parsedDate = Date.parse(str);
  if (Number.isFinite(parsedDate) && parsedDate > now) {
    return parsedDate - now;
  }
  return null;
}

/** Create a typed connector error with HTTP status / Retry-After metadata. */
export function createConnectorHttpError(
  message: string,
  opts: { httpStatus?: number; retryAfter?: string | number | null; isOffline?: boolean }
): ConnectorFetchError {
  const err = new Error(message) as ConnectorFetchError;
  err.httpStatus = opts.httpStatus;
  err.retryAfter = opts.retryAfter;
  err.isOffline = opts.isOffline;
  return err;
}

/**
 * Shared main-process ConnectorRuntime providing:
 * - SQLite-backed per-connector circuit breakers (`CLOSED -> AUTH_REQUIRED | OPEN -> HALF_OPEN -> CLOSED`)
 * - Daily quota guardrails (e.g., YouTube 80% soft ceiling on 10,000 units/day)
 * - Stale-while-revalidate snapshot cache that NEVER blocks on network and NEVER overwrites valid cached data with zeros on error.
 */
export class ConnectorRuntime {
  private static instance: ConnectorRuntime | null = null;
  private driver: ISqliteDriver | null = null;
  private schemaReady = false;
  private readonly quotaPolicies = new Map<string, ConnectorQuotaPolicy>(
    Object.entries(DEFAULT_CONNECTOR_QUOTA_POLICIES)
  );
  private readonly openEscalationCount = new Map<string, number>();

  constructor(options?: { driver?: ISqliteDriver; quotaPolicies?: Record<string, ConnectorQuotaPolicy> }) {
    if (options?.driver) this.driver = options.driver;
    if (options?.quotaPolicies) {
      for (const [k, v] of Object.entries(options.quotaPolicies)) {
        this.quotaPolicies.set(k, v);
      }
    }
  }

  public static getInstance(): ConnectorRuntime {
    if (!ConnectorRuntime.instance) {
      ConnectorRuntime.instance = new ConnectorRuntime();
    }
    return ConnectorRuntime.instance;
  }

  private getDriver(): ISqliteDriver {
    if (this.driver) {
      this.ensureBootstrapTables(this.driver);
      return this.driver;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { BetterSqlite3Driver } = require('@process/services/database/drivers/BetterSqlite3Driver') as {
      BetterSqlite3Driver: new (dbPath: string) => ISqliteDriver;
    };
    this.driver = new BetterSqlite3Driver(path.join(getDataPath(), 'aionui.db'));
    this.ensureBootstrapTables(this.driver);
    return this.driver;
  }

  /** Bootstrap tables matching `migrationsV50.ts` schema character-for-character. */
  private ensureBootstrapTables(db: ISqliteDriver): void {
    if (this.schemaReady) return;
    db.exec(`
      CREATE TABLE IF NOT EXISTS connector_state (
        connector_id TEXT PRIMARY KEY,
        connector_type TEXT NOT NULL,
        label TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'unconnected',
        circuit_state TEXT NOT NULL DEFAULT 'closed',
        last_synced_at INTEGER,
        last_error TEXT,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        cooldown_until INTEGER,
        quota_used INTEGER NOT NULL DEFAULT 0,
        quota_limit INTEGER,
        record_count INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_connector_state_type ON connector_state(connector_type);
      CREATE TABLE IF NOT EXISTS connector_snapshots (
        id TEXT PRIMARY KEY,
        connector_id TEXT NOT NULL,
        entity_key TEXT NOT NULL,
        payload TEXT NOT NULL,
        fetched_at INTEGER NOT NULL,
        expires_at INTEGER,
        UNIQUE(connector_id, entity_key)
      );
      CREATE INDEX IF NOT EXISTS idx_connector_snapshots_connector
        ON connector_snapshots(connector_id, fetched_at DESC);
    `);
    this.schemaReady = true;
  }

  public setQuotaPolicy(connectorType: string, policy: ConnectorQuotaPolicy): void {
    this.quotaPolicies.set(connectorType, policy);
  }

  public getQuotaPolicy(connectorType: string, override?: ConnectorQuotaPolicy): ConnectorQuotaPolicy | undefined {
    return override ?? this.quotaPolicies.get(connectorType);
  }

  private ensureStateRow(
    connectorId: string,
    connectorType: string,
    label: string,
    quotaLimit: number | null,
    now: number
  ): ConnectorStateRecord {
    const db = this.getDriver();
    const existing = db.prepare('SELECT * FROM connector_state WHERE connector_id = ?').get(connectorId) as
      | ConnectorStateRow
      | undefined;

    if (!existing) {
      db.prepare(
        `INSERT INTO connector_state
         (connector_id, connector_type, label, status, circuit_state, last_synced_at, last_error,
          consecutive_failures, cooldown_until, quota_used, quota_limit, record_count, updated_at)
         VALUES (?, ?, ?, 'live', 'closed', NULL, NULL, 0, NULL, 0, ?, 0, ?)`
      ).run(connectorId, connectorType, label, quotaLimit, now);
      return this.getState(connectorId)!;
    }

    // Reset daily quota counter automatically on UTC day rollover.
    if (existing.quota_used > 0 && utcDateKey(Number(existing.updated_at)) !== utcDateKey(now)) {
      db.prepare('UPDATE connector_state SET quota_used = 0, updated_at = ? WHERE connector_id = ?').run(
        now,
        connectorId
      );
    }

    if (quotaLimit !== null && existing.quota_limit !== quotaLimit) {
      db.prepare('UPDATE connector_state SET quota_limit = ?, updated_at = ? WHERE connector_id = ?').run(
        quotaLimit,
        now,
        connectorId
      );
    }

    return this.getState(connectorId)!;
  }

  public getState(connectorId: string): ConnectorStateRecord | null {
    const db = this.getDriver();
    const row = db.prepare('SELECT * FROM connector_state WHERE connector_id = ?').get(connectorId) as
      | ConnectorStateRow
      | undefined;
    if (!row) return null;
    return {
      connectorId: row.connector_id,
      connectorType: row.connector_type,
      label: row.label,
      status: row.status,
      circuitState: toCircuitEnum(row.circuit_state),
      lastSyncedAt: row.last_synced_at == null ? null : Number(row.last_synced_at),
      lastError: row.last_error,
      consecutiveFailures: Number(row.consecutive_failures),
      cooldownUntil: row.cooldown_until == null ? null : Number(row.cooldown_until),
      quotaUsed: Number(row.quota_used),
      quotaLimit: row.quota_limit == null ? null : Number(row.quota_limit),
      recordCount: Number(row.record_count),
      updatedAt: Number(row.updated_at),
    };
  }

  public listStates(): ConnectorStateRecord[] {
    const db = this.getDriver();
    const rows = db.prepare('SELECT * FROM connector_state ORDER BY updated_at DESC').all() as ConnectorStateRow[];
    return rows.map((row) => ({
      connectorId: row.connector_id,
      connectorType: row.connector_type,
      label: row.label,
      status: row.status,
      circuitState: toCircuitEnum(row.circuit_state),
      lastSyncedAt: row.last_synced_at == null ? null : Number(row.last_synced_at),
      lastError: row.last_error,
      consecutiveFailures: Number(row.consecutive_failures),
      cooldownUntil: row.cooldown_until == null ? null : Number(row.cooldown_until),
      quotaUsed: Number(row.quota_used),
      quotaLimit: row.quota_limit == null ? null : Number(row.quota_limit),
      recordCount: Number(row.record_count),
      updatedAt: Number(row.updated_at),
    }));
  }

  /** Clear `AUTH_REQUIRED` or `OPEN` state after user completes OAuth re-authentication. */
  public markReauthenticated(connectorId: string, now = Date.now()): void {
    const db = this.getDriver();
    this.openEscalationCount.delete(connectorId);
    db.prepare(
      `UPDATE connector_state
       SET circuit_state = 'closed', status = 'live', consecutive_failures = 0,
           cooldown_until = NULL, last_error = NULL, updated_at = ?
       WHERE connector_id = ?`
    ).run(now, connectorId);
  }

  /** Check whether a call is currently permitted by the circuit breaker & daily quota guardrail. */
  public canCall(
    connectorId: string,
    opts?: {
      connectorType?: string;
      quotaCost?: number;
      isBackground?: boolean;
      quotaPolicy?: ConnectorQuotaPolicy;
      now?: number;
    }
  ): { allowed: boolean; circuitState: ConnectorCircuitState; reason?: string } {
    const now = opts?.now ?? Date.now();
    const state = this.getState(connectorId);
    if (!state) {
      return { allowed: true, circuitState: 'CLOSED' };
    }

    if (state.circuitState === 'AUTH_REQUIRED') {
      return {
        allowed: false,
        circuitState: 'AUTH_REQUIRED',
        reason: state.lastError || 'Re-authentication required (HTTP 401/403).',
      };
    }

    let effectiveCircuit = state.circuitState;
    if (state.circuitState === 'OPEN') {
      if (state.cooldownUntil !== null && now < state.cooldownUntil) {
        return {
          allowed: false,
          circuitState: 'OPEN',
          reason: `Circuit OPEN until ${new Date(state.cooldownUntil).toISOString()}`,
        };
      }
      // Cooldown elapsed -> transition OPEN -> HALF_OPEN for a single probe call
      effectiveCircuit = 'HALF_OPEN';
      this.getDriver()
        .prepare("UPDATE connector_state SET circuit_state = 'half_open', updated_at = ? WHERE connector_id = ?")
        .run(now, connectorId);
    }

    // Check daily quota ceiling
    const policy = this.getQuotaPolicy(opts?.connectorType ?? state.connectorType, opts?.quotaPolicy);
    const dailyLimit = policy?.dailyLimit ?? state.quotaLimit;
    if (dailyLimit !== null && dailyLimit > 0) {
      const cost = Math.max(0, opts?.quotaCost ?? 1);
      const isBackground = opts?.isBackground !== false;
      const ratio = isBackground ? (policy?.softCeilingRatio ?? 0.8) : 1.0;
      const ceiling = Math.floor(dailyLimit * ratio);
      const effectiveUsed = utcDateKey(state.updatedAt) === utcDateKey(now) ? state.quotaUsed : 0;
      if (effectiveUsed + cost > ceiling) {
        return {
          allowed: false,
          circuitState: effectiveCircuit,
          reason: `Daily quota guardrail reached (${effectiveUsed}/${ceiling} of ${dailyLimit} units).`,
        };
      }
    }

    return { allowed: true, circuitState: effectiveCircuit };
  }

  /** Record a successful fetch and update cached snapshot atomically. */
  public recordSuccess<T>(params: {
    connectorId: string;
    connectorType: string;
    label?: string;
    entityKey: string;
    data: T;
    quotaCost?: number;
    quotaLimit?: number | null;
    recordCount?: number;
    freshTtlMs?: number;
    now?: number;
  }): void {
    const now = params.now ?? Date.now();
    const db = this.getDriver();
    const label = params.label ?? params.connectorId;
    const state = this.ensureStateRow(params.connectorId, params.connectorType, label, params.quotaLimit ?? null, now);
    const nextQuota = state.quotaUsed + Math.max(0, params.quotaCost ?? 1);
    const expiresAt = now + (params.freshTtlMs ?? DEFAULT_SNAPSHOT_FRESH_TTL_MS);

    this.openEscalationCount.delete(params.connectorId);

    db.prepare(
      `INSERT INTO connector_snapshots (id, connector_id, entity_key, payload, fetched_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(connector_id, entity_key) DO UPDATE SET
         payload = excluded.payload,
         fetched_at = excluded.fetched_at,
         expires_at = excluded.expires_at`
    ).run(
      `snap_${crypto.randomUUID().slice(0, 12)}`,
      params.connectorId,
      params.entityKey,
      JSON.stringify(params.data),
      now,
      expiresAt
    );

    db.prepare(
      `UPDATE connector_state
       SET status = 'live', circuit_state = 'closed', last_synced_at = ?, last_error = NULL,
           consecutive_failures = 0, cooldown_until = NULL, quota_used = ?,
           record_count = COALESCE(?, record_count), updated_at = ?
       WHERE connector_id = ?`
    ).run(now, nextQuota, params.recordCount ?? null, now, params.connectorId);
  }

  /** Record a connector failure, driving the circuit breaker WITHOUT touching existing cached snapshots. */
  public recordFailure(params: {
    connectorId: string;
    connectorType: string;
    label?: string;
    error: unknown;
    quotaCost?: number;
    quotaLimit?: number | null;
    now?: number;
  }): ConnectorStateRecord {
    const now = params.now ?? Date.now();
    const db = this.getDriver();
    const state = this.ensureStateRow(
      params.connectorId,
      params.connectorType,
      params.label ?? params.connectorId,
      params.quotaLimit ?? null,
      now
    );

    const errObj = params.error as Partial<ConnectorFetchError> | undefined;
    const httpStatus = typeof errObj?.httpStatus === 'number' ? errObj.httpStatus : undefined;
    const isOffline = Boolean(errObj?.isOffline);
    const message = params.error instanceof Error ? params.error.message : String(params.error);
    const nextQuota = state.quotaUsed + Math.max(0, params.quotaCost ?? 0);

    let nextCircuit: ConnectorCircuitState = state.circuitState;
    let nextStatus = isOffline ? 'offline' : 'error';
    let nextFailures = state.consecutiveFailures + 1;
    let cooldownUntil: number | null = state.cooldownUntil;

    if (httpStatus === 401 || httpStatus === 403) {
      nextCircuit = 'AUTH_REQUIRED';
      nextStatus = 'auth_required';
      cooldownUntil = null;
    } else if (httpStatus === 429) {
      nextCircuit = 'OPEN';
      nextStatus = 'stale';
      const retryMs = parseRetryAfterMs(errObj?.retryAfter, now) ?? CIRCUIT_BACKOFF_TIERS_MS[0];
      cooldownUntil = now + retryMs;
    } else if (state.circuitState === 'HALF_OPEN' || nextFailures >= CIRCUIT_FAILURE_THRESHOLD) {
      // Escalate cooldown: 15m -> 30m -> 60m
      const prevTier = this.openEscalationCount.get(params.connectorId) ?? 0;
      const backoffMs = CIRCUIT_BACKOFF_TIERS_MS[Math.min(prevTier, CIRCUIT_BACKOFF_TIERS_MS.length - 1)];
      this.openEscalationCount.set(params.connectorId, prevTier + 1);
      nextCircuit = 'OPEN';
      nextStatus = isOffline ? 'offline' : 'error';
      cooldownUntil = now + backoffMs;
    }

    db.prepare(
      `UPDATE connector_state
       SET status = ?, circuit_state = ?, last_error = ?, consecutive_failures = ?,
           cooldown_until = ?, quota_used = ?, updated_at = ?
       WHERE connector_id = ?`
    ).run(
      nextStatus,
      toDbCircuit(nextCircuit),
      message,
      nextFailures,
      cooldownUntil,
      nextQuota,
      now,
      params.connectorId
    );

    logger.warn(
      `[ConnectorRuntime] ${params.connectorId} failed (status=${httpStatus ?? 'net'}): circuit=${nextCircuit}, failures=${nextFailures}`
    );
    return this.getState(params.connectorId)!;
  }

  /**
   * Non-blocking stale-while-revalidate snapshot reader.
   * NEVER performs network I/O and NEVER returns synthetic zeros when a cached snapshot exists.
   */
  public getCachedSnapshot<T = unknown>(
    connectorId: string,
    entityKey: string,
    now: number = Date.now()
  ): CachedSnapshotResult<T> {
    const db = this.getDriver();
    const state = this.getState(connectorId);
    const snap = db
      .prepare('SELECT * FROM connector_snapshots WHERE connector_id = ? AND entity_key = ?')
      .get(connectorId, entityKey) as SnapshotRow | undefined;

    let data: T | null = null;
    let updatedAt: number | null = null;
    let staleAgeMs: number | null = null;
    let isExpired = false;

    if (snap) {
      try {
        data = JSON.parse(snap.payload) as T;
      } catch {
        data = null;
      }
      updatedAt = Number(snap.fetched_at);
      staleAgeMs = Math.max(0, now - updatedAt);
      isExpired = snap.expires_at !== null && now > Number(snap.expires_at);
    }

    let sourceStatus: ConnectorSourceStatus = 'offline';
    if (state?.circuitState === 'AUTH_REQUIRED' || state?.status === 'auth_required') {
      sourceStatus = 'auth_required';
    } else if (state?.status === 'offline') {
      sourceStatus = 'offline';
    } else if (state?.circuitState === 'OPEN' || state?.status === 'error') {
      sourceStatus = data !== null ? 'stale' : 'error';
    } else if (data !== null) {
      sourceStatus = isExpired ? 'stale' : 'live';
    } else {
      sourceStatus = state?.lastError ? 'error' : 'offline';
    }

    return {
      data,
      updatedAt,
      sourceStatus,
      staleAgeMs,
      lastError: state?.lastError ?? null,
    };
  }

  /**
   * Execute an external connector fetch guarded by circuit breaker + quota guardrail.
   * On blocked circuit, quota ceiling, or fetch failure, returns the preserved cached snapshot
   * with accurate `sourceStatus` and NEVER overwrites valid cached metrics with zeros.
   */
  public async executeWithCache<T>(
    options: ExecuteWithCacheOptions<T>,
    fetcher: () => Promise<T>
  ): Promise<ExecuteWithCacheResult<T>> {
    const now = options.now ?? Date.now();
    const policy = this.getQuotaPolicy(options.connectorType, options.quotaPolicy);
    this.ensureStateRow(
      options.connectorId,
      options.connectorType,
      options.label ?? options.connectorId,
      policy?.dailyLimit ?? null,
      now
    );

    const gate = this.canCall(options.connectorId, {
      connectorType: options.connectorType,
      quotaCost: options.quotaCost,
      isBackground: options.isBackground,
      quotaPolicy: policy,
      now,
    });

    if (!gate.allowed) {
      const cached = this.getCachedSnapshot<T>(options.connectorId, options.entityKey, now);
      return {
        ...cached,
        sourceStatus:
          gate.circuitState === 'AUTH_REQUIRED'
            ? 'auth_required'
            : cached.data !== null
              ? 'stale'
              : cached.sourceStatus,
        lastError: gate.reason ?? cached.lastError,
        fromCache: true,
        circuitState: gate.circuitState,
      };
    }

    try {
      const fresh = await fetcher();
      const recordCount = options.getRecordCount ? options.getRecordCount(fresh) : undefined;
      this.recordSuccess({
        connectorId: options.connectorId,
        connectorType: options.connectorType,
        label: options.label,
        entityKey: options.entityKey,
        data: fresh,
        quotaCost: options.quotaCost,
        quotaLimit: policy?.dailyLimit ?? null,
        recordCount,
        freshTtlMs: options.freshTtlMs,
        now,
      });
      return {
        data: fresh,
        updatedAt: now,
        sourceStatus: 'live',
        staleAgeMs: 0,
        lastError: null,
        fromCache: false,
        circuitState: 'CLOSED',
      };
    } catch (err) {
      const updatedState = this.recordFailure({
        connectorId: options.connectorId,
        connectorType: options.connectorType,
        label: options.label,
        error: err,
        quotaCost: options.quotaCost ?? 1,
        quotaLimit: policy?.dailyLimit ?? null,
        now,
      });
      const cached = this.getCachedSnapshot<T>(options.connectorId, options.entityKey, now);
      return {
        ...cached,
        fromCache: true,
        circuitState: updatedState.circuitState,
      };
    }
  }
}

export const connectorRuntime = ConnectorRuntime.getInstance();
