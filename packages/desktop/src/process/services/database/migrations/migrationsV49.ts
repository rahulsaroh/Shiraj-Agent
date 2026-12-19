/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 3: durable per-turn token usage for Organization runs.
 *
 * A budget can only be enforced against numbers that were recorded, so the
 * counters a turn reports have to outlive the process that saw them. The row is
 * keyed by (run, turn): a completion frame that is replayed — after a reconnect,
 * a restart, or a duplicate delivery — updates nothing, because the turn was
 * already counted once.
 */

import type { ISqliteDriver } from '../drivers/ISqliteDriver';
import type { IMigration } from '../migrations';

export const MIGRATIONS_V49: IMigration[] = [
  {
    version: 49,
    name: 'Phase 3: per-turn token usage for Organization runs',
    up: (db: ISqliteDriver): void => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS org_run_token_usage (
          run_id TEXT NOT NULL,
          turn_id TEXT NOT NULL,
          input_tokens INTEGER NOT NULL DEFAULT 0,
          output_tokens INTEGER NOT NULL DEFAULT 0,
          cached_read_tokens INTEGER NOT NULL DEFAULT 0,
          cached_write_tokens INTEGER NOT NULL DEFAULT 0,
          cached_tokens INTEGER NOT NULL DEFAULT 0,
          thought_tokens INTEGER NOT NULL DEFAULT 0,
          recorded_at INTEGER NOT NULL,
          PRIMARY KEY (run_id, turn_id)
        )
      `);
    },
    down: (db: ISqliteDriver): void => {
      db.exec('DROP TABLE IF EXISTS org_run_token_usage');
    },
  },
];
