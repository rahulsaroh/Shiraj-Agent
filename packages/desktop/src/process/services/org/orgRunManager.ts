/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Durable org run state and directive log.
 *
 * Owns the `org_run_state` and `org_directives` tables in SQLite (main process).
 * Provides idempotent run starts, run-state transitions, and crash recovery
 * (in-flight runs detected on restart are marked `interrupted` and resumable).
 *
 * All access goes through a single lazily-initialized BetterSqlite3 connection to
 * `aionui.db`, consistent with `OrgStorageService`.
 */
import path from 'node:path';
import { getDataPath } from '@process/utils';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { createLogger } from '@/common/utils/logger';
const logger = createLogger('orgRunManager');

export type OrgRunStatus = 'running' | 'interrupted' | 'completed' | 'failed' | 'cancelled' | 'queued';
export type OrgDirectiveStatus = 'planned' | 'in_progress' | 'completed' | 'blocked' | 'failed' | 'cancelled';

export interface OrgDirectiveRow {
  directiveId: string;
  fromNodeId: string;
  toNodeId: string;
  directive: string;
  depth: number;
  priority?: string;
  status: OrgDirectiveStatus;
  createdAt: number;
  completedAt?: number;
  parentDirectiveId?: string;
  /** R2 (migration v41): full execution target for durable resume. */
  targetType?: string;
  targetId?: string;
  backendConversationId?: string;
  filesJson?: string;
  systemPrompt?: string;
}

export interface OrgRunRow {
  runId: string;
  directiveId: string;
  directive: string;
  status: OrgRunStatus;
  targetNodeId?: string;
  projectId?: string;
  departmentId?: string;
  teamId?: string;
  depth: number;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  resultPayload?: unknown;
  idempotencyKey: string;
  recovered: number;
}

const DB_PATH = path.join(getDataPath(), 'aionui.db');

export class OrgRunManager {
  private driver: ISqliteDriver | null = null;

  constructor(customDriver?: ISqliteDriver) {
    if (customDriver) {
      this.driver = customDriver;
    }
  }

  private async getDriver(): Promise<ISqliteDriver> {
    if (this.driver) return this.driver;
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { BetterSqlite3Driver } = await import('@process/services/database/drivers/BetterSqlite3Driver');
    const { initSchema } = await import('@process/services/database/schema');
    this.driver = new BetterSqlite3Driver(DB_PATH);
    initSchema(this.driver);
    return this.driver;
  }

  private static instance: OrgRunManager | null = null;

  public static getInstance(): OrgRunManager {
    if (!OrgRunManager.instance) {
      OrgRunManager.instance = new OrgRunManager();
    }
    return OrgRunManager.instance;
  }

  /** Create a directive row. Idempotent by directiveId (INSERT OR IGNORE). */
  public async createDirective(input: {
    directiveId: string;
    fromNodeId: string;
    toNodeId: string;
    directive: string;
    depth?: number;
    priority?: string;
    parentDirectiveId?: string;
    targetType?: string;
    targetId?: string;
    backendConversationId?: string;
    filesJson?: string;
    systemPrompt?: string;
  }): Promise<boolean> {
    const db = await this.getDriver();
    const now = Date.now();
    try {
      db.prepare(
        `INSERT OR IGNORE INTO org_directives
         (directive_id, from_node_id, to_node_id, directive, depth, priority, status, created_at, parent_directive_id,
          target_type, target_id, backend_conversation_id, files_json, system_prompt)
         VALUES (?, ?, ?, ?, ?, ?, 'planned', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        input.directiveId,
        input.fromNodeId,
        input.toNodeId,
        input.directive,
        input.depth ?? 0,
        input.priority ?? null,
        now,
        input.parentDirectiveId ?? null,
        input.targetType ?? null,
        input.targetId ?? null,
        input.backendConversationId ?? null,
        input.filesJson ?? null,
        input.systemPrompt ?? null
      );
      return true;
    } catch (err) {
      logger.error('[orgRunManager] createDirective failed:', err);
      return false;
    }
  }

  /**
   * Start a run. Returns null if the idempotency key already exists (duplicate
   * delivery — do not duplicate work). Otherwise inserts a `running` run row.
   */
  public async startRun(input: {
    runId: string;
    directiveId: string;
    directive: string;
    targetNodeId?: string;
    projectId?: string;
    departmentId?: string;
    teamId?: string;
    depth?: number;
    idempotencyKey: string;
  }): Promise<OrgRunRow | null> {
    const db = await this.getDriver();
    const now = Date.now();
    try {
      const existing = db
        .prepare('SELECT run_id FROM org_run_state WHERE idempotency_key = ?')
        .get(input.idempotencyKey) as { run_id: string } | undefined;
      if (existing) {
        const row = await this.getRun(existing.run_id);
        return row ?? null;
      }
      db.prepare(
        `INSERT INTO org_run_state
         (run_id, directive_id, directive, status, target_node_id, project_id, department_id, team_id,
          depth, started_at, updated_at, result_payload, idempotency_key, recovered)
         VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0)`
      ).run(
        input.runId,
        input.directiveId,
        input.directive,
        input.targetNodeId ?? null,
        input.projectId ?? null,
        input.departmentId ?? null,
        input.teamId ?? null,
        input.depth ?? 0,
        now,
        now,
        input.idempotencyKey
      );
      return this.getRun(input.runId);
    } catch (err) {
      logger.error('[orgRunManager] startRun failed:', err);
      return null;
    }
  }

  private toOrgRunRow(row: Record<string, unknown>): OrgRunRow {
    let resultPayload: unknown = undefined;
    if (row.result_payload) {
      try {
        resultPayload = JSON.parse(row.result_payload as string);
      } catch {
        resultPayload = row.result_payload;
      }
    }
    return {
      runId: row.run_id as string,
      directiveId: row.directive_id as string,
      directive: row.directive as string,
      status: row.status as OrgRunStatus,
      targetNodeId: (row.target_node_id as string) ?? undefined,
      projectId: (row.project_id as string) ?? undefined,
      departmentId: (row.department_id as string) ?? undefined,
      teamId: (row.team_id as string) ?? undefined,
      depth: Number(row.depth),
      startedAt: Number(row.started_at),
      updatedAt: Number(row.updated_at),
      completedAt: row.completed_at == null ? undefined : Number(row.completed_at),
      resultPayload,
      idempotencyKey: row.idempotency_key as string,
      recovered: Number(row.recovered),
    };
  }

  private toOrgDirectiveRow(row: Record<string, unknown>): OrgDirectiveRow {
    return {
      directiveId: row.directive_id as string,
      fromNodeId: row.from_node_id as string,
      toNodeId: row.to_node_id as string,
      directive: row.directive as string,
      depth: Number(row.depth),
      priority: (row.priority as string) ?? undefined,
      status: row.status as OrgDirectiveStatus,
      createdAt: Number(row.created_at),
      completedAt: row.completed_at == null ? undefined : Number(row.completed_at),
      parentDirectiveId: (row.parent_directive_id as string) ?? undefined,
      targetType: (row.target_type as string) ?? undefined,
      targetId: (row.target_id as string) ?? undefined,
      backendConversationId: (row.backend_conversation_id as string) ?? undefined,
      filesJson: (row.files_json as string) ?? undefined,
      systemPrompt: (row.system_prompt as string) ?? undefined,
    };
  }

  public async getRun(runId: string): Promise<OrgRunRow | null> {
    const db = await this.getDriver();
    try {
      const row = db.prepare('SELECT * FROM org_run_state WHERE run_id = ?').get(runId) as
        | Record<string, unknown>
        | undefined;
      return row ? this.toOrgRunRow(row) : null;
    } catch (err) {
      logger.error('[orgRunManager] getRun failed:', err);
      return null;
    }
  }

  /** Get the run row belonging to a directive id. */
  public async getRunByDirectiveId(directiveId: string): Promise<OrgRunRow | null> {
    const db = await this.getDriver();
    try {
      const row = db
        .prepare('SELECT * FROM org_run_state WHERE directive_id = ? ORDER BY started_at DESC LIMIT 1')
        .get(directiveId) as Record<string, unknown> | undefined;
      return row ? this.toOrgRunRow(row) : null;
    } catch (err) {
      logger.error('[orgRunManager] getRunByDirectiveId failed:', err);
      return null;
    }
  }

  /** List recent runs, prioritizing interrupted and failed runs. */
  public async listRuns(): Promise<OrgRunRow[]> {
    const db = await this.getDriver();
    const rows = db
      .prepare(`SELECT * FROM org_run_state
      ORDER BY CASE WHEN status IN ('interrupted', 'failed') THEN 0 ELSE 1 END,
      updated_at DESC, run_id LIMIT 100`)
      .all() as Record<string, unknown>[];
    return rows.map((row) => this.toOrgRunRow(row));
  }

  /** Parent directive id per directive (delegation tree links for the read model). */
  public async listDirectiveParents(): Promise<Map<string, string>> {
    const db = await this.getDriver();
    try {
      const rows = db
        .prepare('SELECT directive_id, parent_directive_id FROM org_directives WHERE parent_directive_id IS NOT NULL')
        .all() as Array<Record<string, unknown>>;
      return new Map(rows.map((row) => [row.directive_id as string, row.parent_directive_id as string]));
    } catch (err) {
      logger.error('[orgRunManager] listDirectiveParents failed:', err);
      return new Map();
    }
  }

  public async listRunningRuns(): Promise<OrgRunRow[]> {
    const db = await this.getDriver();
    try {
      const rows = db.prepare("SELECT * FROM org_run_state WHERE status = 'running'").all() as Record<
        string,
        unknown
      >[];
      return rows.map((row) => this.toOrgRunRow(row));
    } catch (err) {
      logger.error('[orgRunManager] listRunningRuns failed:', err);
      return [];
    }
  }

  /** List runs in a given status (e.g. 'interrupted' for crash recovery). */
  public async listRunsByStatus(status: OrgRunStatus): Promise<OrgRunRow[]> {
    const db = await this.getDriver();
    try {
      const rows = db.prepare('SELECT * FROM org_run_state WHERE status = ?').all(status) as Record<string, unknown>[];
      return rows.map((row) => this.toOrgRunRow(row));
    } catch (err) {
      logger.error('[orgRunManager] listRunsByStatus failed:', err);
      return [];
    }
  }

  /** Mark all `running` runs as `interrupted` (crash recovery). Returns count. */
  public async markRunningInterrupted(): Promise<number> {
    const db = await this.getDriver();
    const now = Date.now();
    try {
      const stmt = db.prepare(
        `UPDATE org_run_state SET status = 'interrupted', updated_at = ?, recovered = 1
         WHERE status = 'running'`
      );
      const info = stmt.run(now);
      return info.changes ?? 0;
    } catch (err) {
      logger.error('[orgRunManager] markRunningInterrupted failed:', err);
      return 0;
    }
  }

  public async updateRun(
    runId: string,
    patch: Partial<
      Pick<
        OrgRunRow,
        'status' | 'resultPayload' | 'completedAt' | 'depth' | 'targetNodeId' | 'projectId' | 'departmentId' | 'teamId'
      >
    >
  ): Promise<boolean> {
    const db = await this.getDriver();
    const now = Date.now();
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.resultPayload !== undefined) {
      sets.push('result_payload = ?');
      params.push(patch.resultPayload);
    }
    if (patch.completedAt !== undefined) {
      sets.push('completed_at = ?');
      params.push(patch.completedAt);
    }
    if (patch.depth !== undefined) {
      sets.push('depth = ?');
      params.push(patch.depth);
    }
    if (patch.targetNodeId !== undefined) {
      sets.push('target_node_id = ?');
      params.push(patch.targetNodeId);
    }
    if (patch.projectId !== undefined) {
      sets.push('project_id = ?');
      params.push(patch.projectId);
    }
    if (patch.departmentId !== undefined) {
      sets.push('department_id = ?');
      params.push(patch.departmentId);
    }
    if (patch.teamId !== undefined) {
      sets.push('team_id = ?');
      params.push(patch.teamId);
    }
    if (sets.length === 0) return true;
    sets.push('updated_at = ?');
    params.push(now, runId);
    try {
      db.prepare(`UPDATE org_run_state SET ${sets.join(', ')} WHERE run_id = ?`).run(...params);
      return true;
    } catch (err) {
      logger.error('[orgRunManager] updateRun failed:', err);
      return false;
    }
  }

  /** Complete a run with a final status and optional result payload. */
  public async completeRun(runId: string, status: OrgRunStatus, resultPayload?: unknown): Promise<boolean> {
    const payload = resultPayload ? JSON.stringify(resultPayload) : undefined;
    return this.updateRun(runId, {
      status,
      resultPayload: payload,
      completedAt: Date.now(),
    });
  }

  public async getDirective(directiveId: string): Promise<OrgDirectiveRow | null> {
    const db = await this.getDriver();
    try {
      const row = db.prepare('SELECT * FROM org_directives WHERE directive_id = ?').get(directiveId) as
        | Record<string, unknown>
        | undefined;
      return row ? this.toOrgDirectiveRow(row) : null;
    } catch (err) {
      logger.error('[orgRunManager] getDirective failed:', err);
      return null;
    }
  }

  public async updateDirectiveStatus(directiveId: string, status: OrgDirectiveStatus): Promise<boolean> {
    const db = await this.getDriver();
    const now = Date.now();
    try {
      db.prepare(`UPDATE org_directives SET status = ?, completed_at = ?, updated_at = ? WHERE directive_id = ?`).run(
        status,
        status === 'completed' || status === 'failed' || status === 'cancelled' ? now : null,
        now,
        directiveId
      );
      return true;
    } catch (err) {
      logger.error('[orgRunManager] updateDirectiveStatus failed:', err);
      return false;
    }
  }

  public async listDirectives(limit = 100): Promise<OrgDirectiveRow[]> {
    const db = await this.getDriver();
    try {
      const rows = db.prepare('SELECT * FROM org_directives ORDER BY created_at DESC LIMIT ?').all(limit) as Record<
        string,
        unknown
      >[];
      return rows.map((row) => this.toOrgDirectiveRow(row));
    } catch (err) {
      logger.error('[orgRunManager] listDirectives failed:', err);
      return [];
    }
  }

  public async pruneCompletedRuns(olderThanMs: number): Promise<number> {
    const db = await this.getDriver();
    const cutoff = Date.now() - olderThanMs;
    try {
      const stmt = db.prepare(
        `DELETE FROM org_run_state WHERE status IN ('completed','failed','cancelled') AND completed_at IS NOT NULL AND completed_at < ?`
      );
      const info = stmt.run(cutoff);
      return info.changes ?? 0;
    } catch (err) {
      logger.error('[orgRunManager] pruneCompletedRuns failed:', err);
      return 0;
    }
  }
}

export const orgRunManager = OrgRunManager.getInstance();
