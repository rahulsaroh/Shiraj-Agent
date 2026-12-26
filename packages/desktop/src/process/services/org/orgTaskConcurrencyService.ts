/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 3: Task Concurrency Service
 * Manages concurrency slots per team using the org_task_concurrency table
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';
import { countRunningInTree, hasTreeCapacity, readTreeConcurrency } from './orgTaskTree';

const logger = createLogger('orgTaskConcurrencyService');

export type ConcurrencySlot = {
  id: string;
  teamId: string;
  slotNumber: number;
  taskId: string | null;
  acquiredAt: number | null;
  releasedAt: number | null;
};

export type ConcurrencyStatus = {
  teamId: string;
  maxConcurrency: number;
  activeCount: number;
  availableSlots: number[];
  occupiedSlots: { slotNumber: number; taskId: string; acquiredAt: number }[];
};

export class OrgTaskConcurrencyService {
  private db: ISqliteDriver;
  private defaultMaxConcurrency = 3;

  constructor(db: ISqliteDriver) {
    this.db = db;
  }

  /**
   * Team slots are not the whole limit: a task also shares a budget with the rest
   * of its tree, which is counted across every team the tree spans.
   */
  getTreeMaxConcurrency(): number {
    return readTreeConcurrency(this.db);
  }

  countRunningInTree(taskId: string): number {
    return countRunningInTree(this.db, taskId);
  }

  hasTreeCapacity(taskId: string): boolean {
    return hasTreeCapacity(this.db, taskId);
  }

  /**
   * Get or set the max concurrency for a team
   */
  getMaxConcurrency(teamId: string): number {
    const row = this.db
      .prepare('SELECT max_concurrency FROM org_task_concurrency WHERE team_id = ? AND slot_number = 0')
      .get(teamId) as { max_concurrency: number } | undefined;
    return row?.max_concurrency ?? this.defaultMaxConcurrency;
  }

  setMaxConcurrency(teamId: string, maxConcurrency: number): void {
    const now = Date.now();
    this.db
      .prepare(`
      INSERT OR REPLACE INTO org_task_concurrency (id, team_id, slot_number, max_concurrency, updated_at)
      VALUES (?, ?, 0, ?, ?)
    `)
      .run(`concurrency-${teamId}-0`, teamId, maxConcurrency, now);
    logger.info(`[OrgTaskConcurrencyService] Set max concurrency for team ${teamId} to ${maxConcurrency}`);
  }

  /**
   * Initialize concurrency slots for a team (called when team is created or max concurrency changes)
   */
  initializeSlots(teamId: string, maxConcurrency?: number): void {
    const max = maxConcurrency ?? this.getMaxConcurrency(teamId);
    const now = Date.now();

    // Set the max concurrency record
    this.db
      .prepare(`
      INSERT OR REPLACE INTO org_task_concurrency (id, team_id, slot_number, max_concurrency, updated_at)
      VALUES (?, ?, 0, ?, ?)
    `)
      .run(`concurrency-${teamId}-0`, teamId, max, now);

    // Create slots 1..max
    for (let i = 1; i <= max; i++) {
      this.db
        .prepare(`
        INSERT OR IGNORE INTO org_task_concurrency (id, team_id, slot_number, max_concurrency, updated_at)
        VALUES (?, ?, ?, ?, ?)
      `)
        .run(`concurrency-${teamId}-${i}`, teamId, i, max, now);
    }
    logger.info(`[OrgTaskConcurrencyService] Initialized ${max} concurrency slots for team ${teamId}`);
  }

  /**
   * Acquire a concurrency slot for a task
   * Returns the slot number if successful, null if no slots available
   */
  acquireSlot(teamId: string, taskId: string): number | null {
    this.initializeSlots(teamId);

    const candidates = this.db
      .prepare(`
      SELECT slot_number FROM org_task_concurrency
      WHERE team_id = ? AND slot_number > 0 AND task_id IS NULL
      ORDER BY slot_number ASC
    `)
      .all(teamId) as Array<{ slot_number: number }>;

    if (candidates.length === 0) {
      logger.warn(`[OrgTaskConcurrencyService] No available concurrency slots for team ${teamId}`);
      return null;
    }

    const now = Date.now();
    for (const candidate of candidates) {
      const claim = this.db
        .prepare(`
        UPDATE org_task_concurrency
        SET task_id = ?, acquired_at = ?, released_at = NULL, updated_at = ?
        WHERE team_id = ? AND slot_number = ? AND task_id IS NULL
      `)
        .run(taskId, now, now, teamId, candidate.slot_number);

      if ((claim.changes ?? 0) !== 1) continue;

      // Also update the org_tasks table with the concurrency slot
      this.db
        .prepare(`
        UPDATE org_tasks SET concurrency_slot = ?, updated_at = ? WHERE id = ?
      `)
        .run(candidate.slot_number, now, taskId);

      logger.info(
        `[OrgTaskConcurrencyService] Task ${taskId} acquired concurrency slot ${candidate.slot_number} for team ${teamId}`
      );
      return candidate.slot_number;
    }

    logger.warn(`[OrgTaskConcurrencyService] No available concurrency slots for team ${teamId}`);
    return null;
  }

  /**
   * Release a concurrency slot for a task
   */
  releaseSlot(teamId: string, taskId: string): boolean {
    const slot = this.db
      .prepare(`
      SELECT slot_number FROM org_task_concurrency
      WHERE team_id = ? AND task_id = ?
    `)
      .get(teamId, taskId) as { slot_number: number } | undefined;

    if (!slot) {
      return false;
    }

    const now = Date.now();
    this.db
      .prepare(`
      UPDATE org_task_concurrency
      SET task_id = NULL, released_at = ?, updated_at = ?
      WHERE team_id = ? AND slot_number = ?
    `)
      .run(now, now, teamId, slot.slot_number);

    // Clear the concurrency slot in org_tasks
    this.db
      .prepare(`
      UPDATE org_tasks SET concurrency_slot = NULL, updated_at = ? WHERE id = ?
    `)
      .run(now, taskId);

    logger.info(
      `[OrgTaskConcurrencyService] Task ${taskId} released concurrency slot ${slot.slot_number} for team ${teamId}`
    );
    return true;
  }

  /**
   * Get concurrency status for a team
   */
  getStatus(teamId: string): ConcurrencyStatus {
    this.initializeSlots(teamId);

    const rows = this.db
      .prepare(`
      SELECT slot_number, task_id, acquired_at, max_concurrency
      FROM org_task_concurrency
      WHERE team_id = ?
      ORDER BY slot_number ASC
    `)
      .all(teamId) as {
      slot_number: number;
      task_id: string | null;
      acquired_at: number | null;
      max_concurrency: number;
    }[];

    const maxConcurrency = rows[0]?.max_concurrency ?? this.defaultMaxConcurrency;
    const occupiedSlots: ConcurrencyStatus['occupiedSlots'] = [];
    const availableSlots: number[] = [];

    for (const row of rows) {
      if (row.slot_number === 0) continue; // Skip the max_concurrency record
      if (row.task_id) {
        occupiedSlots.push({ slotNumber: row.slot_number, taskId: row.task_id, acquiredAt: row.acquired_at ?? 0 });
      } else {
        availableSlots.push(row.slot_number);
      }
    }

    return {
      teamId,
      maxConcurrency,
      activeCount: occupiedSlots.length,
      availableSlots,
      occupiedSlots,
    };
  }

  /**
   * Check if a team has available concurrency slots
   */
  hasAvailableSlot(teamId: string): boolean {
    const status = this.getStatus(teamId);
    return status.availableSlots.length > 0;
  }

  /**
   * Get the task currently occupying a slot
   */
  getTaskInSlot(teamId: string, slotNumber: number): string | null {
    const row = this.db
      .prepare(`
      SELECT task_id FROM org_task_concurrency
      WHERE team_id = ? AND slot_number = ?
    `)
      .get(teamId, slotNumber) as { task_id: string } | undefined;
    return row?.task_id ?? null;
  }

  /**
   * Force release a slot (for admin/cleanup)
   */
  forceReleaseSlot(teamId: string, slotNumber: number): boolean {
    const now = Date.now();
    const result = this.db
      .prepare(`
      UPDATE org_task_concurrency
      SET task_id = NULL, released_at = ?, updated_at = ?
      WHERE team_id = ? AND slot_number = ? AND task_id IS NOT NULL
    `)
      .run(now, now, teamId, slotNumber);

    return result.changes > 0;
  }

  /**
   * Clean up stale slots (tasks that no longer exist)
   */
  cleanupStaleSlots(teamId: string): number {
    const slots = this.db
      .prepare(`
      SELECT slot_number, task_id FROM org_task_concurrency
      WHERE team_id = ? AND slot_number > 0 AND task_id IS NOT NULL
    `)
      .all(teamId) as { slot_number: number; task_id: string }[];

    let cleaned = 0;
    for (const slot of slots) {
      const task = this.db.prepare('SELECT id FROM org_tasks WHERE id = ?').get(slot.task_id);
      if (!task) {
        this.forceReleaseSlot(teamId, slot.slot_number);
        cleaned++;
      }
    }
    return cleaned;
  }
}
