/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Org budget guardrails enforced in the main process *before* a model call is
 * made. Per-org, per-department, per-agent, per-run, team-daily, and overnight
 * ($5/night default) budgets with a soft warning at 80% and a hard pause at 100%.
 *
 * Persistence fix (Phase 1B):
 * `costLedgerStore` persists only in browser `localStorage`, which is undefined
 * in Electron's Node main process. This module now reads and writes budgets and
 * spend directly in SQLite (`org_cost_budgets` & `org_cost_spend_ledger` in
 * `aionui.db`) while remaining backward-compatible with `costLedgerStore` for
 * renderer/unit-test callers.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { evaluateBudgetThreshold } from '@/common/costs/budgetEvaluator';
import {
  getBudget,
  getSpendForAgent,
  getSpendForOrg,
  getSpendForRun,
  getSpendForTeam,
  getSpendThisMonthForDepartment,
} from '@/common/costs/costLedgerStore';
import type { BudgetEvaluation, BudgetScopeType } from '@/common/costs/types';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { getDataPath } from '@process/utils';
import { createLogger } from '@/common/utils/logger';

const logger = createLogger('orgBudgetGuard');

/** Default overnight autonomous USD hard-stop ($5/night). */
export const DEFAULT_OVERNIGHT_BUDGET_USD = 5.0;
export const OVERNIGHT_BUDGET_STATE_KEY = 'aionui:org-overnight-budget-usd';

export type ExtendedBudgetScopeType = BudgetScopeType | 'overnight' | 'nightly' | 'org_daily';

type CanonicalBudgetScopeType = 'run' | 'nightly' | 'team_daily' | 'department_monthly' | 'org_daily';

function normalizeBudgetScope(
  scopeType: ExtendedBudgetScopeType,
  scopeId: string
): { scopeType: CanonicalBudgetScopeType; scopeId: string } {
  const trimmedId = scopeId.trim();
  switch (scopeType) {
    case 'overnight':
    case 'nightly':
      return {
        scopeType: 'nightly',
        scopeId: !trimmedId || trimmedId === 'default' ? 'global' : trimmedId,
      };
    case 'org':
    case 'org_daily':
      return {
        scopeType: 'org_daily',
        scopeId: !trimmedId || trimmedId === 'org' ? 'global' : trimmedId,
      };
    case 'agent':
      return {
        scopeType: 'run',
        scopeId: trimmedId.startsWith('agent:') ? trimmedId : `agent:${trimmedId}`,
      };
    case 'run':
    case 'team_daily':
    case 'department_monthly':
      return {
        scopeType,
        scopeId: trimmedId || 'global',
      };
  }
}

export interface OrgBudgetGuardParams {
  /** Run being billed. */
  runId: string;
  /** Agent role making the model call. */
  agentRole: string;
  /** Department owning the run (optional). */
  departmentId?: string;
  /** Team IDs in the department (for department monthly rollup). */
  departmentTeamIds?: string[];
  /** Team id for daily team budget (optional). */
  teamId?: string;
  /** Override budget amounts per scope (for tests / admin overrides). */
  overrides?: Partial<Record<ExtendedBudgetScopeType, number>>;
  /** Enforce the $5/night (or configured) overnight autonomous spend cap. */
  isOvernightRun?: boolean;
  /** Epoch ms marking the start of the active overnight window (defaults to last 14h). */
  overnightWindowStartMs?: number;
  /** Explicit SQLite driver (used by tests or main-process callers with an open handle). */
  db?: ISqliteDriver;
}

export interface OrgBudgetGuardResult {
  allowed: boolean;
  warned: boolean;
  paused: boolean;
  reason: string | null;
  currentSpend: number;
  limit: number;
  ratio: number;
  evaluations: BudgetEvaluation[];
}

export type SqliteSpendEntryInput = {
  id?: string;
  runId: string;
  agentRole: string;
  departmentId?: string | null;
  teamId?: string | null;
  projectId?: string | null;
  provider?: string;
  model?: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  estimatedCostUsd: number;
  isOvernight?: boolean;
  createdAt?: number;
};

let sharedDriver: ISqliteDriver | null = null;
let testDriverOverride: ISqliteDriver | null | undefined = undefined;
const initializedDrivers = new WeakSet<ISqliteDriver>();

/** Inject a SQLite driver for unit tests (pass `null` to disable auto-opening `aionui.db`, `undefined` to restore). */
export function setBudgetGuardDriverForTests(driver: ISqliteDriver | null | undefined): void {
  testDriverOverride = driver;
}

function tableExists(db: ISqliteDriver, tableName: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1").get(tableName));
}

function ensureBudgetTables(db: ISqliteDriver): void {
  if (initializedDrivers.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS org_cost_budgets (
      id TEXT PRIMARY KEY,
      scope_type TEXT NOT NULL CHECK(scope_type IN ('run', 'nightly', 'team_daily', 'department_monthly', 'org_daily')),
      scope_id TEXT NOT NULL,
      amount_usd REAL NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(scope_type, scope_id)
    );
    CREATE INDEX IF NOT EXISTS idx_org_cost_budgets_scope ON org_cost_budgets(scope_type, scope_id);
    CREATE TABLE IF NOT EXISTS org_cost_spend_ledger (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      agent_role TEXT NOT NULL,
      department_id TEXT,
      team_id TEXT,
      project_id TEXT,
      provider TEXT,
      model TEXT,
      input_tokens INTEGER,
      output_tokens INTEGER,
      estimated_cost REAL NOT NULL DEFAULT 0,
      is_overnight INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_org_cost_spend_created ON org_cost_spend_ledger(created_at);
    CREATE INDEX IF NOT EXISTS idx_org_cost_spend_run ON org_cost_spend_ledger(run_id);
    CREATE INDEX IF NOT EXISTS idx_org_cost_spend_agent ON org_cost_spend_ledger(agent_role);
    CREATE TABLE IF NOT EXISTS usage_ledger (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      agent_role TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      estimated_cost REAL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS org_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  const now = Date.now();
  db.prepare(
    `INSERT OR IGNORE INTO org_cost_budgets (id, scope_type, scope_id, amount_usd, enabled, created_at, updated_at)
     VALUES (?, 'nightly', 'global', ?, 1, ?, ?)`
  ).run('budget-nightly-default', DEFAULT_OVERNIGHT_BUDGET_USD, now, now);
  initializedDrivers.add(db);
}

function resolveBudgetDriver(explicit?: ISqliteDriver): ISqliteDriver | null {
  if (explicit) {
    ensureBudgetTables(explicit);
    return explicit;
  }
  if (testDriverOverride !== undefined) {
    if (testDriverOverride) ensureBudgetTables(testDriverOverride);
    return testDriverOverride;
  }
  if ((process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') && !process.versions?.electron) {
    return null;
  }
  if (sharedDriver) {
    ensureBudgetTables(sharedDriver);
    return sharedDriver;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { BetterSqlite3Driver } = require('@process/services/database/drivers/BetterSqlite3Driver') as {
      BetterSqlite3Driver: new (dbPath: string) => ISqliteDriver;
    };
    sharedDriver = new BetterSqlite3Driver(path.join(getDataPath(), 'aionui.db'));
    ensureBudgetTables(sharedDriver);
    return sharedDriver;
  } catch (err) {
    logger.warn('[orgBudgetGuard] Could not open SQLite budget driver:', err);
    return null;
  }
}

/** Persist or update a USD budget cap in SQLite (`org_cost_budgets`, canonical v50 schema). */
export function setSqliteBudget(
  scopeType: ExtendedBudgetScopeType,
  scopeId: string,
  amountUsd: number,
  db?: ISqliteDriver
): boolean {
  const driver = resolveBudgetDriver(db);
  if (!driver || !Number.isFinite(amountUsd) || amountUsd < 0) return false;
  const canonical = normalizeBudgetScope(scopeType, scopeId);
  const now = Date.now();
  const id = `budget:${canonical.scopeType}:${canonical.scopeId}`;
  driver
    .prepare(
      `INSERT INTO org_cost_budgets (id, scope_type, scope_id, amount_usd, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT(scope_type, scope_id) DO UPDATE SET
         amount_usd = excluded.amount_usd,
         enabled = 1,
         updated_at = excluded.updated_at`
    )
    .run(id, canonical.scopeType, canonical.scopeId, amountUsd, now, now);
  if (canonical.scopeType === 'nightly' && canonical.scopeId === 'global') {
    driver
      .prepare(
        `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(OVERNIGHT_BUDGET_STATE_KEY, String(amountUsd), now);
  }
  return true;
}

/** Read a USD budget cap from SQLite (`org_cost_budgets`, canonical v50 schema). Returns `null` if unset. */
export function getSqliteBudget(
  scopeType: ExtendedBudgetScopeType,
  scopeId: string,
  db?: ISqliteDriver
): number | null {
  const driver = resolveBudgetDriver(db);
  if (!driver) return null;
  const canonical = normalizeBudgetScope(scopeType, scopeId);
  const row = driver
    .prepare('SELECT amount_usd FROM org_cost_budgets WHERE scope_type = ? AND scope_id = ? AND enabled = 1')
    .get(canonical.scopeType, canonical.scopeId) as { amount_usd: number } | undefined;
  if (row && Number.isFinite(Number(row.amount_usd)) && Number(row.amount_usd) >= 0) {
    return Number(row.amount_usd);
  }
  return null;
}

/** Read the configured overnight USD hard-stop cap (defaults to $5.00/night). */
export function getOvernightBudgetCap(db?: ISqliteDriver): number {
  const fromBudgetTable = getSqliteBudget('nightly', 'global', db);
  if (fromBudgetTable !== null && fromBudgetTable > 0) return fromBudgetTable;

  const driver = resolveBudgetDriver(db);
  if (driver) {
    try {
      const row = driver.prepare('SELECT value FROM org_state WHERE key = ?').get(OVERNIGHT_BUDGET_STATE_KEY) as
        | { value: string }
        | undefined;
      const parsed = Number(row?.value);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    } catch {
      // Ignore if org_state unavailable
    }
  }
  return DEFAULT_OVERNIGHT_BUDGET_USD;
}

/** Configure the overnight autonomous USD cap (persisted in SQLite). */
export function setOvernightBudgetCap(amountUsd: number, db?: ISqliteDriver): boolean {
  return setSqliteBudget('nightly', 'global', amountUsd, db);
}

/** Record a model call's USD spend durably into SQLite (`org_cost_spend_ledger` + canonical `usage_ledger`). */
export function recordSqliteSpend(entry: SqliteSpendEntryInput, db?: ISqliteDriver): boolean {
  const driver = resolveBudgetDriver(db);
  if (!driver) return false;
  const cost = Number(entry.estimatedCostUsd);
  if (!Number.isFinite(cost) || cost < 0) return false;
  const id = entry.id ?? `spend_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = entry.createdAt ?? Date.now();
  const provider = entry.provider ?? 'unknown';
  const model = entry.model ?? 'unknown';

  driver
    .prepare(
      `INSERT OR REPLACE INTO org_cost_spend_ledger
       (id, run_id, agent_role, department_id, team_id, project_id, provider, model,
        input_tokens, output_tokens, estimated_cost, is_overnight, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      entry.runId,
      entry.agentRole,
      entry.departmentId ?? null,
      entry.teamId ?? null,
      entry.projectId ?? null,
      provider,
      model,
      entry.inputTokens ?? null,
      entry.outputTokens ?? null,
      cost,
      entry.isOvernight ? 1 : 0,
      createdAt
    );

  // Mirror into canonical `usage_ledger` so EcosystemRepository / MorningBriefingService / ROI views stay unified.
  try {
    if (tableExists(driver, 'runs')) {
      driver
        .prepare(
          `INSERT OR IGNORE INTO runs (id, project_id, team_id, trigger, started_at, ended_at, status)
           VALUES (?, ?, ?, 'manual', ?, NULL, 'running')`
        )
        .run(entry.runId, entry.projectId ?? null, entry.teamId ?? null, createdAt);
    }
    driver
      .prepare(
        `INSERT OR REPLACE INTO usage_ledger
         (id, run_id, agent_role, provider, model, input_tokens, output_tokens, estimated_cost, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        entry.runId,
        entry.agentRole,
        provider,
        model,
        entry.inputTokens ?? null,
        entry.outputTokens ?? null,
        cost,
        createdAt
      );
  } catch (err) {
    logger.warn('[orgBudgetGuard] Could not mirror spend entry to usage_ledger:', err);
  }
  return true;
}

function querySqliteSpend(sql: string, params: unknown[], db: ISqliteDriver | null): number {
  if (!db) return 0;
  try {
    const row = db.prepare(sql).get(...params) as { total: number } | undefined;
    const total = Number(row?.total ?? 0);
    return Number.isFinite(total) ? total : 0;
  } catch {
    return 0;
  }
}

/**
 * Sum overnight USD spend since `sinceMs` (defaults to last 14 hours) across both
 * `org_cost_spend_ledger` (overnight-tagged rows) and canonical `usage_ledger`
 * (deduplicated by row `id` so EcosystemRepository.recordCostEntry entries also count).
 */
export function getOvernightSpendUsd(sinceMs: number = Date.now() - 14 * 60 * 60 * 1000, db?: ISqliteDriver): number {
  const driver = resolveBudgetDriver(db);
  const fromSpendLedger = querySqliteSpend(
    'SELECT COALESCE(SUM(estimated_cost), 0) AS total FROM org_cost_spend_ledger WHERE is_overnight = 1 AND created_at >= ?',
    [sinceMs],
    driver
  );
  const fromUsageLedgerOnly = querySqliteSpend(
    `SELECT COALESCE(SUM(estimated_cost), 0) AS total FROM usage_ledger
     WHERE created_at >= ? AND id NOT IN (SELECT id FROM org_cost_spend_ledger)`,
    [sinceMs],
    driver
  );
  return fromSpendLedger + fromUsageLedgerOnly;
}

function startOfMonthMs(now = Date.now()): number {
  const d = new Date(now);
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function startOfDayMs(now = Date.now()): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Evaluate every applicable budget scope for a pending model call (SQLite-backed in main). */
export function enforceModelCallBudget(params: OrgBudgetGuardParams): OrgBudgetGuardResult {
  const db = resolveBudgetDriver(params.db);
  const evaluations: BudgetEvaluation[] = [];

  // 1. Org-wide budget (unified across org_cost_spend_ledger + usage_ledger)
  const orgSpend = Math.max(
    getSpendForOrg().totalSpend,
    querySqliteSpend('SELECT COALESCE(SUM(estimated_cost), 0) AS total FROM org_cost_spend_ledger', [], db) +
      querySqliteSpend(
        'SELECT COALESCE(SUM(estimated_cost), 0) AS total FROM usage_ledger WHERE id NOT IN (SELECT id FROM org_cost_spend_ledger)',
        [],
        db
      )
  );
  const orgLimit =
    params.overrides?.org ??
    params.overrides?.org_daily ??
    getSqliteBudget('org_daily', 'global', db ?? undefined) ??
    getOrgBudgetAmount();
  const orgEval = evaluateBudgetThreshold('org', 'org', orgSpend, orgLimit);
  if (orgEval.limit > 0) evaluations.push(orgEval);

  // 2. Agent budget
  const agentSpend = Math.max(
    getSpendForAgent(params.agentRole).totalSpend,
    querySqliteSpend(
      'SELECT COALESCE(SUM(estimated_cost), 0) AS total FROM org_cost_spend_ledger WHERE agent_role = ?',
      [params.agentRole],
      db
    ) +
      querySqliteSpend(
        'SELECT COALESCE(SUM(estimated_cost), 0) AS total FROM usage_ledger WHERE agent_role = ? AND id NOT IN (SELECT id FROM org_cost_spend_ledger)',
        [params.agentRole],
        db
      )
  );
  const agentLimit =
    params.overrides?.agent ??
    getSqliteBudget('agent', params.agentRole, db ?? undefined) ??
    getAgentBudgetAmount(params.agentRole);
  const agentEval = evaluateBudgetThreshold('agent', params.agentRole, agentSpend, agentLimit);
  if (agentEval.limit > 0) evaluations.push(agentEval);

  // 3. Run budget
  const runSpend = Math.max(
    getSpendForRun(params.runId).totalSpend,
    querySqliteSpend(
      'SELECT COALESCE(SUM(estimated_cost), 0) AS total FROM org_cost_spend_ledger WHERE run_id = ?',
      [params.runId],
      db
    ) +
      querySqliteSpend(
        'SELECT COALESCE(SUM(estimated_cost), 0) AS total FROM usage_ledger WHERE run_id = ? AND id NOT IN (SELECT id FROM org_cost_spend_ledger)',
        [params.runId],
        db
      )
  );
  const runLimit = params.overrides?.run ?? getSqliteBudget('run', params.runId, db ?? undefined) ?? undefined;
  const runEval = evaluateBudgetThreshold('run', params.runId, runSpend, runLimit);
  if (runEval.limit > 0) evaluations.push(runEval);

  // 4. Team daily budget
  if (params.teamId) {
    const teamSpend = Math.max(
      getSpendForTeam(params.teamId).totalSpend,
      querySqliteSpend(
        'SELECT COALESCE(SUM(estimated_cost), 0) AS total FROM org_cost_spend_ledger WHERE team_id = ? AND created_at >= ?',
        [params.teamId, startOfDayMs()],
        db
      )
    );
    const teamLimit =
      params.overrides?.team_daily ?? getSqliteBudget('team_daily', params.teamId, db ?? undefined) ?? undefined;
    const teamEval = evaluateBudgetThreshold('team_daily', params.teamId, teamSpend, teamLimit);
    if (teamEval.limit > 0) evaluations.push(teamEval);
  }

  // 5. Department monthly budget
  if (params.departmentId) {
    const rendererDeptSpend =
      params.departmentTeamIds && params.departmentTeamIds.length > 0
        ? getSpendThisMonthForDepartment(params.departmentTeamIds).totalSpend
        : 0;
    const sqliteDeptSpend = querySqliteSpend(
      'SELECT COALESCE(SUM(estimated_cost), 0) AS total FROM org_cost_spend_ledger WHERE department_id = ? AND created_at >= ?',
      [params.departmentId, startOfMonthMs()],
      db
    );
    const deptSpend = Math.max(rendererDeptSpend, sqliteDeptSpend);
    const deptLimit =
      params.overrides?.department_monthly ??
      getSqliteBudget('department_monthly', params.departmentId, db ?? undefined) ??
      undefined;
    const deptEval = evaluateBudgetThreshold('department_monthly', params.departmentId, deptSpend, deptLimit);
    if (deptEval.limit > 0) evaluations.push(deptEval);
  }

  // 6. Overnight autonomous cap ($5/night default, persisted in SQLite)
  if (
    params.isOvernightRun ||
    params.overnightWindowStartMs !== undefined ||
    params.overrides?.overnight !== undefined ||
    params.overrides?.nightly !== undefined
  ) {
    const windowStart = params.overnightWindowStartMs ?? Date.now() - 14 * 60 * 60 * 1000;
    const overnightSpend = getOvernightSpendUsd(windowStart, db ?? undefined);
    const overnightLimit =
      params.overrides?.overnight ?? params.overrides?.nightly ?? getOvernightBudgetCap(db ?? undefined);
    const overnightEval = evaluateBudgetThreshold('org', 'overnight', overnightSpend, overnightLimit);
    if (overnightEval.limit > 0) evaluations.push(overnightEval);
  }

  const blocked = evaluations.find((e) => !e.allowed);
  const warned = evaluations.some((e) => e.warned) && !blocked;
  const paused = !!blocked;

  let reason: string | null = null;
  if (blocked) {
    reason = `Budget hard pause (${blocked.scopeType}:${blocked.scopeId}) at ${(blocked.ratio * 100).toFixed(0)}% of limit ${blocked.limit}.`;
  } else if (warned) {
    const firstWarn = evaluations.find((e) => e.warned)!;
    reason = `Budget warning (${firstWarn.scopeType}:${firstWarn.scopeId}) at ${(firstWarn.ratio * 100).toFixed(0)}% of limit ${firstWarn.limit}.`;
  }

  const primary = blocked ?? evaluations.find((e) => e.warned) ?? evaluations[0];

  return {
    allowed: !paused,
    warned,
    paused,
    reason,
    currentSpend: primary?.currentSpend ?? 0,
    limit: primary?.limit ?? 0,
    ratio: primary?.ratio ?? 0,
    evaluations,
  };
}

/** Resolve the org budget amount from stored budgets (renderer fallback). */
function getOrgBudgetAmount(): number {
  const b = getBudget('org', 'org');
  return b ? b.amount : Infinity;
}

/** Resolve the agent budget amount from stored budgets (renderer fallback). */
function getAgentBudgetAmount(agentRole: string): number {
  const b = getBudget('agent', agentRole);
  return b ? b.amount : Infinity;
}

export { evaluateBudgetThreshold };
