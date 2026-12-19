/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 4/9: Durable coaching rule history per org member.
 * Provides history append, list, and rollback operations.
 * Isolated module to avoid conflicts with orgStorageService.ts.
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';

const logger = createLogger('orgRuleHistoryService');

export interface RuleHistoryEntry {
  id: string;
  memberId: string;
  version: number;
  ruleText: string;
  source: 'hiring' | 'chat_correction' | 'promotion' | 'manual' | 'import';
  promotedFrom: string | null;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
}

/**
 * Raw SQLite row. The table stores snake_case columns; every read path must map
 * through mapRuleRow() instead of spreading the row, otherwise the returned object
 * silently lacks the camelCase fields callers rely on (ruleText, memberId, ...).
 */
type RawRuleRow = {
  id: string;
  member_id: string;
  version: number;
  rule_text: string;
  source: RuleHistoryEntry['source'];
  promoted_from: string | null;
  is_active: number;
  created_at: number;
  updated_at: number;
};

function mapRuleRow(row: RawRuleRow): RuleHistoryEntry {
  return {
    id: row.id,
    memberId: row.member_id,
    version: row.version,
    ruleText: row.rule_text,
    source: row.source,
    promotedFrom: row.promoted_from ?? null,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface AppendRuleHistoryParams {
  memberId: string;
  ruleText: string;
  source: RuleHistoryEntry['source'];
  promotedFrom?: string;
}

export interface RollbackParams {
  memberId: string;
  targetVersion: number;
}

/**
 * Creates a new rule history service instance.
 * Uses the same driver as orgStorageService for shared transaction context.
 */
export function createOrgRuleHistoryService(driver: ISqliteDriver) {
  /**
   * Appends a new rule version to history and marks it active.
   * Deactivates previous active rule for the member.
   */
  async function appendRuleHistory(params: AppendRuleHistoryParams): Promise<RuleHistoryEntry> {
    const now = Date.now();
    const id = crypto.randomUUID();

    // Start transaction
    driver.beginTransaction();
    try {
      // Deactivate previous active rule
      driver
        .prepare(
          `UPDATE org_member_rule_history SET is_active = 0, updated_at = ? WHERE member_id = ? AND is_active = 1`
        )
        .run(now, params.memberId);

      // Get next version number
      const maxVersion = driver
        .prepare(`SELECT MAX(version) as max_version FROM org_member_rule_history WHERE member_id = ?`)
        .get(params.memberId) as { max_version: number | null };

      const nextVersion = (maxVersion?.max_version ?? 0) + 1;

      // Insert new history entry
      driver
        .prepare(
          `INSERT INTO org_member_rule_history (id, member_id, version, rule_text, source, promoted_from, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(id, params.memberId, nextVersion, params.ruleText, params.source, params.promotedFrom ?? null, now, now);

      // Also update the member's system_prompt to reflect the new rule
      driver
        .prepare(`UPDATE org_members SET system_prompt = ?, updated_at = ? WHERE id = ?`)
        .run(params.ruleText, now, params.memberId);

      driver.commitTransaction();

      logger.info('[orgRuleHistoryService] Appended rule history', {
        memberId: params.memberId,
        version: nextVersion,
        source: params.source,
      });

      return {
        id,
        memberId: params.memberId,
        version: nextVersion,
        ruleText: params.ruleText,
        source: params.source,
        promotedFrom: params.promotedFrom ?? null,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
    } catch (e) {
      driver.rollbackTransaction();
      throw e;
    }
  }

  /**
   * Lists all rule history entries for a member, newest first.
   */
  async function listRuleHistory(memberId: string): Promise<RuleHistoryEntry[]> {
    const rows = driver
      .prepare(
        `SELECT id, member_id, version, rule_text, source, promoted_from, is_active, created_at, updated_at
       FROM org_member_rule_history
       WHERE member_id = ?
       ORDER BY version DESC`
      )
      .all(memberId) as RawRuleRow[];

    return rows.map(mapRuleRow);
  }

  /**
   * Gets the currently active rule for a member.
   */
  async function getActiveRule(memberId: string): Promise<RuleHistoryEntry | null> {
    const row = driver
      .prepare(
        `SELECT id, member_id, version, rule_text, source, promoted_from, is_active, created_at, updated_at
       FROM org_member_rule_history
       WHERE member_id = ? AND is_active = 1
       ORDER BY created_at DESC
       LIMIT 1`
      )
      .get(memberId) as RawRuleRow | null;

    if (!row) return null;

    return mapRuleRow(row);
  }

  /**
   * Rolls back to a specific version.
   * Marks target version as active, deactivates current active.
   * Returns the restored rule entry.
   */
  async function rollbackToVersion(params: RollbackParams): Promise<RuleHistoryEntry> {
    const now = Date.now();

    driver.beginTransaction();
    try {
      // Get target version entry
      const target = driver
        .prepare(
          `SELECT id, member_id, version, rule_text, source, promoted_from, is_active, created_at, updated_at
         FROM org_member_rule_history
         WHERE member_id = ? AND version = ?`
        )
        .get(params.memberId, params.targetVersion) as RawRuleRow | null;

      if (!target) {
        throw new Error(`Rule history version ${params.targetVersion} not found for member ${params.memberId}`);
      }

      // Deactivate current active rule
      driver
        .prepare(
          `UPDATE org_member_rule_history SET is_active = 0, updated_at = ? WHERE member_id = ? AND is_active = 1`
        )
        .run(now, params.memberId);

      // Activate target version. promoted_from records where a rule came from and
      // must survive a rollback; overwriting it here destroyed the provenance.
      driver
        .prepare(`UPDATE org_member_rule_history SET is_active = 1, updated_at = ? WHERE member_id = ? AND version = ?`)
        .run(now, params.memberId, params.targetVersion);

      // Update member's system_prompt
      driver
        .prepare(`UPDATE org_members SET system_prompt = ?, updated_at = ? WHERE id = ?`)
        .run(target.rule_text, now, params.memberId);

      driver.commitTransaction();

      logger.info('[orgRuleHistoryService] Rolled back rule history', {
        memberId: params.memberId,
        targetVersion: params.targetVersion,
      });

      return mapRuleRow({ ...target, is_active: 1, updated_at: now });
    } catch (e) {
      driver.rollbackTransaction();
      throw e;
    }
  }

  /**
   * Gets the latest version number for a member.
   */
  async function getLatestVersion(memberId: string): Promise<number> {
    const row = driver
      .prepare(`SELECT MAX(version) as max_version FROM org_member_rule_history WHERE member_id = ?`)
      .get(memberId) as { max_version: number | null };

    return row?.max_version ?? 0;
  }

  /**
   * Deactivates every rule revision for a member and clears the stored rule text.
   * Used when an import rollback must remove a rule that was the member's first,
   * so there is no earlier version to restore.
   */
  async function clearActiveRule(memberId: string): Promise<boolean> {
    const now = Date.now();

    driver.beginTransaction();
    try {
      driver
        .prepare(
          `UPDATE org_member_rule_history SET is_active = 0, updated_at = ? WHERE member_id = ? AND is_active = 1`
        )
        .run(now, memberId);

      driver.prepare(`UPDATE org_members SET system_prompt = '', updated_at = ? WHERE id = ?`).run(now, memberId);

      driver.commitTransaction();

      logger.info('[orgRuleHistoryService] Cleared active rule', { memberId });

      return true;
    } catch (e) {
      driver.rollbackTransaction();
      throw e;
    }
  }

  return {
    appendRuleHistory,
    listRuleHistory,
    getActiveRule,
    rollbackToVersion,
    getLatestVersion,
    clearActiveRule,
  };
}

export type OrgRuleHistoryService = ReturnType<typeof createOrgRuleHistoryService>;
