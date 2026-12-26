/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { aggregateCostSummary, validateCostRange } from '@/common/costs/costAggregation';
import type {
  CostModeClassificationContext,
  CostSummaryQuery,
  CostSummaryResult,
  CostUsageMode,
  RunRecord,
  RunStatus,
  RunTrigger,
  UsageLedgerEntry,
} from '@/common/costs/types';
import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { orgStorageService } from '@process/services/org/orgStorageService';

const logger = createLogger('costQueryService');

const initializedDrivers = new WeakSet<ISqliteDriver>();

const OPTIONAL_USAGE_LEDGER_COLUMNS: ReadonlyArray<{ name: string; ddl: string }> = [
  { name: 'mode', ddl: 'ALTER TABLE usage_ledger ADD COLUMN mode TEXT' },
  { name: 'turn_id', ddl: 'ALTER TABLE usage_ledger ADD COLUMN turn_id TEXT' },
  { name: 'chat_id', ddl: 'ALTER TABLE usage_ledger ADD COLUMN chat_id TEXT' },
  { name: 'chat_title', ddl: 'ALTER TABLE usage_ledger ADD COLUMN chat_title TEXT' },
  { name: 'department_id', ddl: 'ALTER TABLE usage_ledger ADD COLUMN department_id TEXT' },
  { name: 'project_id', ddl: 'ALTER TABLE usage_ledger ADD COLUMN project_id TEXT' },
  { name: 'team_id', ddl: 'ALTER TABLE usage_ledger ADD COLUMN team_id TEXT' },
  { name: 'cached_read_tokens', ddl: 'ALTER TABLE usage_ledger ADD COLUMN cached_read_tokens INTEGER' },
  { name: 'cached_write_tokens', ddl: 'ALTER TABLE usage_ledger ADD COLUMN cached_write_tokens INTEGER' },
  { name: 'thought_tokens', ddl: 'ALTER TABLE usage_ledger ADD COLUMN thought_tokens INTEGER' },
];

function tableExists(db: ISqliteDriver, tableName: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1").get(tableName));
}

function getColumnNames(db: ISqliteDriver, tableName: string): Set<string> {
  if (!tableExists(db, tableName)) return new Set();
  const rows = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  return new Set(rows.map((row) => row.name));
}

function ensureCostLedgerSchema(db: ISqliteDriver): void {
  if (initializedDrivers.has(db)) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      team_id TEXT,
      trigger TEXT NOT NULL CHECK(trigger IN ('manual', 'cron', 'channel')),
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      status TEXT NOT NULL CHECK(status IN ('running', 'completed', 'failed', 'paused', 'waiting'))
    );
    CREATE TABLE IF NOT EXISTS usage_ledger (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      agent_role TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      estimated_cost REAL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_usage_ledger_created_at ON usage_ledger(created_at DESC);
  `);

  const existingCols = getColumnNames(db, 'usage_ledger');
  for (const col of OPTIONAL_USAGE_LEDGER_COLUMNS) {
    if (!existingCols.has(col.name)) {
      try {
        db.exec(col.ddl);
      } catch (err) {
        logger.warn(`[costQueryService] Failed to add optional column usage_ledger.${col.name}:`, err);
      }
    }
  }

  try {
    db.exec('CREATE INDEX IF NOT EXISTS idx_usage_ledger_mode_created ON usage_ledger(mode, created_at DESC)');
  } catch {
    // Non-fatal index creation
  }

  initializedDrivers.add(db);
}

function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toStringOrUndefined(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function toCostUsageMode(value: unknown): CostUsageMode | undefined {
  if (value === 'organization' || value === 'workplace') return value;
  return undefined;
}

function buildRangeWhereClause(
  column: string,
  startMs: number | null,
  endMs: number | null
): { clause: string; params: number[] } {
  const conditions: string[] = [];
  const params: number[] = [];
  if (startMs !== null) {
    conditions.push(`${column} >= ?`);
    params.push(startMs);
  }
  if (endMs !== null) {
    conditions.push(`${column} <= ?`);
    params.push(endMs);
  }
  return {
    clause: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params,
  };
}

function chunkIds(ids: readonly string[], chunkSize = 400): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    chunks.push(ids.slice(i, i + chunkSize));
  }
  return chunks;
}

function loadRelationalModeContext(
  db: ISqliteDriver,
  entries: readonly UsageLedgerEntry[],
  runs: readonly RunRecord[]
): CostModeClassificationContext {
  const orgConversationIds = new Set<string>();
  const workplaceConversationIds = new Set<string>();
  const orgTeamIds = new Set<string>();
  const workplaceTeamIds = new Set<string>();
  const orgProjectIds = new Set<string>();

  const candidateChatIds = new Set<string>();
  const candidateTeamIds = new Set<string>();
  const candidateProjectIds = new Set<string>();

  for (const entry of entries) {
    if (entry.chat_id) candidateChatIds.add(entry.chat_id);
    if (entry.run_id) candidateChatIds.add(entry.run_id);
    if (entry.team_id) candidateTeamIds.add(entry.team_id);
    if (entry.project_id) candidateProjectIds.add(entry.project_id);
  }
  for (const run of runs) {
    if (run.id) candidateChatIds.add(run.id);
    if (run.chat_id) candidateChatIds.add(run.chat_id);
    if (run.team_id) candidateTeamIds.add(run.team_id);
    if (run.project_id) candidateProjectIds.add(run.project_id);
  }

  // 1. conversations.mode
  const convCols = getColumnNames(db, 'conversations');
  if (convCols.has('id') && convCols.has('mode') && candidateChatIds.size > 0) {
    for (const batch of chunkIds(Array.from(candidateChatIds))) {
      const placeholders = batch.map(() => '?').join(', ');
      const rows = db
        .prepare(`SELECT id, mode FROM conversations WHERE id IN (${placeholders})`)
        .all(...batch) as Array<{ id: string; mode: string }>;
      for (const row of rows) {
        if (row.mode === 'organization') orgConversationIds.add(row.id);
        else if (row.mode === 'workplace') workplaceConversationIds.add(row.id);
      }
    }
  }

  // 2. teams.mode
  const teamCols = getColumnNames(db, 'teams');
  if (teamCols.has('id') && teamCols.has('mode') && candidateTeamIds.size > 0) {
    for (const batch of chunkIds(Array.from(candidateTeamIds))) {
      const placeholders = batch.map(() => '?').join(', ');
      const rows = db.prepare(`SELECT id, mode FROM teams WHERE id IN (${placeholders})`).all(...batch) as Array<{
        id: string;
        mode: string;
      }>;
      for (const row of rows) {
        if (row.mode === 'organization') orgTeamIds.add(row.id);
        else if (row.mode === 'workplace') workplaceTeamIds.add(row.id);
      }
    }
  }

  // 3. org_projects.mode
  const projectCols = getColumnNames(db, 'org_projects');
  if (projectCols.has('id') && candidateProjectIds.size > 0) {
    const selectMode = projectCols.has('mode') ? 'id, mode' : "id, 'organization' AS mode";
    for (const batch of chunkIds(Array.from(candidateProjectIds))) {
      const placeholders = batch.map(() => '?').join(', ');
      const rows = db
        .prepare(`SELECT ${selectMode} FROM org_projects WHERE id IN (${placeholders})`)
        .all(...batch) as Array<{ id: string; mode: string }>;
      for (const row of rows) {
        if (row.mode !== 'workplace') orgProjectIds.add(row.id);
      }
    }
  }

  // 4. org_state saved org conversations JSON (fallback for OrgChatView sessions not in `conversations` table)
  if (tableExists(db, 'org_state')) {
    try {
      const stateRows = db
        .prepare("SELECT value FROM org_state WHERE key IN ('aionui:org-conversations', 'conversations')")
        .all() as Array<{ value: string }>;
      for (const stateRow of stateRows) {
        const parsed = JSON.parse(stateRow.value) as unknown;
        if (!Array.isArray(parsed)) continue;
        for (const item of parsed) {
          if (item && typeof item === 'object') {
            const rec = item as Record<string, unknown>;
            if (typeof rec.id === 'string' && rec.id) orgConversationIds.add(rec.id);
            if (typeof rec.backendConversationId === 'string' && rec.backendConversationId) {
              orgConversationIds.add(rec.backendConversationId);
            }
          }
        }
      }
    } catch {
      // Ignore malformed JSON in org_state
    }
  }

  return {
    orgConversationIds,
    workplaceConversationIds,
    orgTeamIds,
    workplaceTeamIds,
    orgProjectIds,
    // Legacy SQLite `usage_ledger` rows written directly by org/ecosystem services without an explicit mode or
    // matching `conversations` row belong to Organization mode.
    defaultMode: 'organization',
  };
}

function mapUsageLedgerRow(row: Record<string, unknown>): UsageLedgerEntry {
  return {
    id: String(row.id ?? ''),
    run_id: String(row.run_id ?? ''),
    turn_id: toStringOrUndefined(row.turn_id),
    chat_id: toStringOrUndefined(row.chat_id),
    chat_title: toStringOrUndefined(row.chat_title),
    department_id: toStringOrUndefined(row.department_id),
    project_id: toStringOrUndefined(row.project_id),
    team_id: toStringOrUndefined(row.team_id),
    mode: toCostUsageMode(row.mode),
    agent_role: String(row.agent_role ?? 'agent'),
    provider: String(row.provider ?? 'unknown'),
    model: String(row.model ?? 'unknown'),
    input_tokens: toNumberOrNull(row.input_tokens),
    output_tokens: toNumberOrNull(row.output_tokens),
    cached_read_tokens: toNumberOrNull(row.cached_read_tokens),
    cached_write_tokens: toNumberOrNull(row.cached_write_tokens),
    thought_tokens: toNumberOrNull(row.thought_tokens),
    estimated_cost: toNumberOrNull(row.estimated_cost),
    created_at: Number(row.created_at ?? 0),
  };
}

function mapOrgSpendLedgerRow(row: Record<string, unknown>): UsageLedgerEntry {
  return {
    id: String(row.id ?? ''),
    run_id: String(row.run_id ?? ''),
    department_id: toStringOrUndefined(row.department_id),
    project_id: toStringOrUndefined(row.project_id),
    team_id: toStringOrUndefined(row.team_id),
    mode: 'organization',
    agent_role: String(row.agent_role ?? 'agent'),
    provider: String(row.provider ?? 'unknown'),
    model: String(row.model ?? 'unknown'),
    input_tokens: toNumberOrNull(row.input_tokens),
    output_tokens: toNumberOrNull(row.output_tokens),
    estimated_cost: toNumberOrNull(row.estimated_cost),
    created_at: Number(row.created_at ?? 0),
  };
}

async function resolveDriver(explicitDb?: ISqliteDriver): Promise<ISqliteDriver> {
  const db = explicitDb ?? (await orgStorageService.getDriver());
  ensureCostLedgerSchema(db);
  return db;
}

/**
 * Queries SQLite cost & token usage across `usage_ledger` and `org_cost_spend_ledger`
 * for an arbitrary `[startMs, endMs]` timestamp range and `scope`
 * (`'organization' | 'workplace' | 'all'`), returning aggregated totals, per-mode
 * breakdown (`byMode`), per-model breakdown (`byModel`), and matching entries/runs.
 */
export async function queryCostSummary(
  query: CostSummaryQuery = {},
  explicitDb?: ISqliteDriver
): Promise<CostSummaryResult> {
  const validation = validateCostRange(query.startMs, query.endMs);
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const { startMs, endMs } = validation;

  const db = await resolveDriver(explicitDb);
  const { clause, params } = buildRangeWhereClause('created_at', startMs, endMs);

  const entries: UsageLedgerEntry[] = [];

  if (tableExists(db, 'usage_ledger')) {
    const rows = db.prepare(`SELECT * FROM usage_ledger ${clause} ORDER BY created_at DESC`).all(...params) as Array<
      Record<string, unknown>
    >;
    for (const row of rows) {
      const mapped = mapUsageLedgerRow(row);
      if (mapped.id) entries.push(mapped);
    }
  }

  if (tableExists(db, 'org_cost_spend_ledger')) {
    const rows = db
      .prepare(`SELECT * FROM org_cost_spend_ledger ${clause} ORDER BY created_at DESC`)
      .all(...params) as Array<Record<string, unknown>>;
    for (const row of rows) {
      const mapped = mapOrgSpendLedgerRow(row);
      if (mapped.id) entries.push(mapped);
    }
  }

  const runIds = Array.from(new Set(entries.map((entry) => entry.run_id).filter(Boolean)));
  const runs: RunRecord[] = [];
  if (tableExists(db, 'runs') && runIds.length > 0) {
    for (const batch of chunkIds(runIds)) {
      const placeholders = batch.map(() => '?').join(', ');
      const rows = db.prepare(`SELECT * FROM runs WHERE id IN (${placeholders})`).all(...batch) as Array<
        Record<string, unknown>
      >;
      for (const row of rows) {
        const triggerRaw = String(row.trigger ?? 'manual');
        const trigger: RunTrigger = triggerRaw === 'cron' || triggerRaw === 'channel' ? triggerRaw : 'manual';
        const statusRaw = String(row.status ?? 'completed');
        const status: RunStatus =
          statusRaw === 'running' ||
          statusRaw === 'completed' ||
          statusRaw === 'failed' ||
          statusRaw === 'paused' ||
          statusRaw === 'waiting'
            ? statusRaw
            : 'completed';
        runs.push({
          id: String(row.id ?? ''),
          project_id: toStringOrUndefined(row.project_id),
          team_id: toStringOrUndefined(row.team_id),
          trigger,
          started_at: Number(row.started_at ?? 0),
          ended_at: toNumberOrNull(row.ended_at) ?? undefined,
          status,
        });
      }
    }
  }

  const modeContext = loadRelationalModeContext(db, entries, runs);
  return aggregateCostSummary(entries, runs, { ...query, startMs, endMs }, modeContext);
}

/**
 * Durably persists a usage ledger entry (and ensures its parent `runs` record)
 * into SQLite `usage_ledger` with full token breakdown and mode attribution.
 */
export async function recordCostUsageEntry(
  entry: UsageLedgerEntry,
  run?: Partial<RunRecord>,
  explicitDb?: ISqliteDriver
): Promise<UsageLedgerEntry> {
  if (!entry || typeof entry.id !== 'string' || !entry.id.trim()) {
    throw new Error('UsageLedgerEntry.id is required');
  }
  if (typeof entry.run_id !== 'string' || !entry.run_id.trim()) {
    throw new Error('UsageLedgerEntry.run_id is required');
  }
  if (!Number.isFinite(entry.created_at)) {
    throw new Error('UsageLedgerEntry.created_at must be a finite epoch timestamp');
  }

  const db = await resolveDriver(explicitDb);
  const trigger: RunTrigger = run?.trigger === 'cron' || run?.trigger === 'channel' ? run.trigger : 'manual';
  const status: RunStatus =
    run?.status === 'running' ||
    run?.status === 'completed' ||
    run?.status === 'failed' ||
    run?.status === 'paused' ||
    run?.status === 'waiting'
      ? run.status
      : 'running';

  db.prepare(
    `INSERT OR IGNORE INTO runs (id, project_id, team_id, trigger, started_at, ended_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.run_id,
    entry.project_id ?? run?.project_id ?? null,
    entry.team_id ?? run?.team_id ?? null,
    trigger,
    run?.started_at ?? entry.created_at,
    run?.ended_at ?? null,
    status
  );

  db.prepare(
    `INSERT OR REPLACE INTO usage_ledger (
       id, run_id, agent_role, provider, model,
       input_tokens, output_tokens, cached_read_tokens, cached_write_tokens, thought_tokens,
       estimated_cost, created_at, mode, turn_id, chat_id, chat_title, department_id, project_id, team_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id,
    entry.run_id,
    entry.agent_role || 'assistant',
    entry.provider || 'unknown',
    entry.model || 'default',
    entry.input_tokens,
    entry.output_tokens,
    entry.cached_read_tokens ?? null,
    entry.cached_write_tokens ?? null,
    entry.thought_tokens ?? null,
    entry.estimated_cost,
    entry.created_at,
    entry.mode ?? run?.mode ?? null,
    entry.turn_id ?? null,
    entry.chat_id ?? run?.chat_id ?? null,
    entry.chat_title ?? run?.chat_title ?? null,
    entry.department_id ?? run?.department_id ?? null,
    entry.project_id ?? run?.project_id ?? null,
    entry.team_id ?? run?.team_id ?? null
  );

  return entry;
}
