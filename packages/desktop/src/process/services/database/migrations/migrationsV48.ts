/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 3: reconcile the org operational-control tables with the services that own them.
 *
 * V43 created `org_task_cancellations` without the `status`/`result` columns and
 * `org_task_concurrency` as one row per team. The services are the other way
 * round: `orgTaskCancellationService` writes `status`/`result` on every request,
 * and `orgTaskConcurrencyService` addresses one row per (team, slot_number).
 * On a V43 database both services fail on every call, so no operational
 * control (cancellation request, slot acquisition) ever persisted.
 *
 * This migration upgrades the existing rows instead of recreating the tables:
 * a team's configured `max_concurrent`, its counter of in-flight work, and the
 * task currently holding each slot all survive. The V43 table is renamed to
 * `org_task_concurrency_v43` and left in place as the archive of what the
 * counters were, so nothing is dropped.
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../drivers/ISqliteDriver';
import type { IMigration } from '../migrations';

const logger = createLogger('migrationsV48');

const LEGACY_CONCURRENCY_TABLE = 'org_task_concurrency_v43';
/** Recorded on requests that were already processed before status was tracked. */
const LEGACY_PROCESSED_RESULT = 'Reconciled from legacy record; outcome not recorded';

function tableColumns(db: ISqliteDriver, table: string): Set<string> {
  const columns = new Set<string>();
  db.prepare(`PRAGMA table_info(${table})`)
    .all()
    .forEach((row: { name: string }) => columns.add(row.name));
  return columns;
}

function tableExists(db: ISqliteDriver, table: string): boolean {
  return !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table);
}

function addCancellationOutcomeColumns(db: ISqliteDriver): void {
  if (!tableExists(db, 'org_task_cancellations')) return;

  const columns = tableColumns(db, 'org_task_cancellations');
  if (!columns.has('status')) {
    db.exec(`ALTER TABLE org_task_cancellations ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'`);
  }
  if (!columns.has('result')) {
    db.exec('ALTER TABLE org_task_cancellations ADD COLUMN result TEXT');
  }

  // Rows with a processed_at were handled before status existed. Leaving them
  // 'pending' would make hasPendingCancellation() report live work forever, so
  // they are closed out as resolved, with the unknown outcome stated plainly.
  const backfilled = db
    .prepare(
      `UPDATE org_task_cancellations
       SET status = 'completed', result = COALESCE(result, ?)
       WHERE processed_at IS NOT NULL AND status = 'pending'`
    )
    .run(LEGACY_PROCESSED_RESULT);

  db.exec('CREATE INDEX IF NOT EXISTS idx_org_task_cancellations_state ON org_task_cancellations(status)');
  logger.info(
    `[Migration v48] Cancellation outcomes ready; closed ${backfilled?.changes ?? 0} legacy processed row(s)`
  );
}

function createPerSlotConcurrencyTable(db: ISqliteDriver): void {
  db.exec(`CREATE TABLE IF NOT EXISTS org_task_concurrency (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES org_teams(id) ON DELETE CASCADE,
    slot_number INTEGER NOT NULL,
    max_concurrency INTEGER NOT NULL DEFAULT 3,
    task_id TEXT,
    acquired_at INTEGER,
    released_at INTEGER,
    updated_at INTEGER NOT NULL
  )`);
  // The service addresses a slot by (team_id, slot_number); duplicates would make
  // its updates touch an arbitrary row of that slot.
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_org_task_concurrency_team_slot ON org_task_concurrency(team_id, slot_number)'
  );
}

function reconcileConcurrencySlots(db: ISqliteDriver): void {
  if (!tableExists(db, 'org_task_concurrency')) {
    createPerSlotConcurrencyTable(db);
    logger.info('[Migration v48] Created per-slot concurrency table (no legacy rows)');
    return;
  }

  if (tableColumns(db, 'org_task_concurrency').has('slot_number')) {
    logger.info('[Migration v48] Concurrency table already per-slot; nothing to reconcile');
    return;
  }

  db.exec(`ALTER TABLE org_task_concurrency RENAME TO ${LEGACY_CONCURRENCY_TABLE}`);
  createPerSlotConcurrencyTable(db);

  const legacyTeams = db
    .prepare(`SELECT team_id, max_concurrent, active_slots, updated_at FROM ${LEGACY_CONCURRENCY_TABLE}`)
    .all() as Array<{ team_id: string; max_concurrent: number; active_slots: number; updated_at: number }>;

  const insertSlot = db.prepare(
    `INSERT OR IGNORE INTO org_task_concurrency (id, team_id, slot_number, max_concurrency, updated_at)
     VALUES (?, ?, ?, ?, ?)`
  );
  const occupySlot = db.prepare(
    `UPDATE org_task_concurrency SET task_id = ?, acquired_at = ?
     WHERE team_id = ? AND slot_number = ?`
  );

  let restored = 0;
  for (const team of legacyTeams) {
    // Configuration row: slot 0 is where getMaxConcurrency()/setMaxConcurrency() look.
    insertSlot.run(`concurrency-${team.team_id}-0`, team.team_id, 0, team.max_concurrent, team.updated_at);

    // Wider of the configured limit and the recorded count of in-flight work, so no
    // already-running task loses the slot it is counted under.
    const slotCount = Math.max(team.max_concurrent, team.active_slots, 0);
    for (let slotNumber = 1; slotNumber <= slotCount; slotNumber++) {
      insertSlot.run(
        `concurrency-${team.team_id}-${slotNumber}`,
        team.team_id,
        slotNumber,
        team.max_concurrent,
        team.updated_at
      );
    }

    // Slot occupancy lives in org_tasks (team_id + concurrency_slot); restore it so a
    // task that is mid-run still owns its slot after the upgrade.
    const running = db
      .prepare(
        `SELECT id, concurrency_slot, run_started_at FROM org_tasks
         WHERE team_id = ? AND run_state = 'running' AND concurrency_slot IS NOT NULL`
      )
      .all(team.team_id) as Array<{ id: string; concurrency_slot: number; run_started_at: number | null }>;
    for (const task of running) {
      if (task.concurrency_slot < 1 || task.concurrency_slot > slotCount) continue;
      occupySlot.run(task.id, task.run_started_at ?? team.updated_at, team.team_id, task.concurrency_slot);
      restored++;
    }
  }

  logger.info(
    `[Migration v48] Rebuilt concurrency slots for ${legacyTeams.length} team(s); restored ${restored} in-flight slot(s). Legacy rows kept in ${LEGACY_CONCURRENCY_TABLE}`
  );
}

export const migration_v48: IMigration = {
  version: 48,
  name: 'Phase 3: cancellation outcome columns + per-slot concurrency schema',
  up: (db: ISqliteDriver) => {
    addCancellationOutcomeColumns(db);
    reconcileConcurrencySlots(db);
  },
  down: (_db: ISqliteDriver) => {
    logger.warn(
      '[Migration v48] Rollback skipped: additive columns and the archived legacy table are safe to leave in place'
    );
  },
};

export const MIGRATIONS_V48: IMigration[] = [migration_v48];
