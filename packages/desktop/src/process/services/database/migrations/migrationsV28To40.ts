/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from 'crypto';
import { createLogger } from '@/common/utils/logger';
import type { IMigration } from '../migrations';

const logger = createLogger('migrations');

const migration_v28: IMigration = {
  version: 28,
  name: 'Add autonomy_profiles, remembered_rules, headless_gates, and approval_audit_logs tables',
  up: (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS autonomy_profiles (
      id TEXT PRIMARY KEY,
      scope_type TEXT NOT NULL,
      scope_id TEXT NOT NULL,
      profile TEXT NOT NULL DEFAULT 'ask',
      max_tool_calls_per_run INTEGER DEFAULT 50,
      allowlisted_commands TEXT DEFAULT '[]',
      allowlisted_domains TEXT DEFAULT '[]',
      timeout_hours INTEGER DEFAULT 12,
      updated_at INTEGER NOT NULL,
      UNIQUE(scope_type, scope_id)
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_autonomy_profiles_scope ON autonomy_profiles(scope_type, scope_id)');

    db.exec(`CREATE TABLE IF NOT EXISTS remembered_rules (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      tool TEXT NOT NULL,
      pattern TEXT NOT NULL,
      action_type TEXT,
      created_at INTEGER NOT NULL
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_remembered_rules_project ON remembered_rules(project_id)');

    db.exec(`CREATE TABLE IF NOT EXISTS headless_gates (
      id TEXT PRIMARY KEY,
      job_id TEXT,
      conversation_id TEXT NOT NULL,
      call_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'waiting_for_approval',
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      resolved_at INTEGER
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_headless_gates_status ON headless_gates(status)');

    db.exec(`CREATE TABLE IF NOT EXISTS approval_audit_logs (
      id TEXT PRIMARY KEY,
      confirmation_id TEXT,
      conversation_id TEXT,
      project_id TEXT,
      team_id TEXT,
      action TEXT,
      action_type TEXT,
      decision TEXT NOT NULL,
      decision_by TEXT NOT NULL,
      channel TEXT NOT NULL,
      details TEXT,
      created_at INTEGER NOT NULL
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_approval_audit_logs_created ON approval_audit_logs(created_at DESC)');
    logger.info('[Migration v28] Added autonomy tables (profiles, rules, gates, audit logs)');
  },
  down: (db) => {
    db.exec('DROP TABLE IF EXISTS approval_audit_logs');
    db.exec('DROP TABLE IF EXISTS headless_gates');
    db.exec('DROP TABLE IF EXISTS remembered_rules');
    db.exec('DROP TABLE IF EXISTS autonomy_profiles');
    logger.info('[Migration v28] Rolled back autonomy tables');
  },
};

/**
 * Migration v28 -> v29: Add pipeline runs, steps, and idempotent publish records
 */
const migration_v29: IMigration = {
  version: 29,
  name: 'Add pipeline runs, steps, and publish records',
  up: (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS pipeline_runs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      manifest_path TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_pipeline_runs_project ON pipeline_runs(project_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_pipeline_runs_status ON pipeline_runs(status)');

    db.exec(`CREATE TABLE IF NOT EXISTS pipeline_steps (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES pipeline_runs(id) ON DELETE CASCADE,
      step_index INTEGER NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      inputs TEXT,
      artifact_paths TEXT,
      content_hash TEXT,
      error TEXT,
      started_at INTEGER,
      completed_at INTEGER,
      updated_at INTEGER NOT NULL
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_pipeline_steps_run ON pipeline_steps(run_id, step_index)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_pipeline_steps_status ON pipeline_steps(status)');

    db.exec(`CREATE TABLE IF NOT EXISTS publish_records (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT UNIQUE NOT NULL,
      project_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'published',
      post_id TEXT,
      url TEXT,
      metadata TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_publish_records_key ON publish_records(idempotency_key)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_publish_records_project ON publish_records(project_id)');
    logger.info('[Migration v29] Added pipeline runs, steps, and publish records');
  },
  down: (db) => {
    db.exec('DROP TABLE IF EXISTS publish_records');
    db.exec('DROP TABLE IF EXISTS pipeline_steps');
    db.exec('DROP TABLE IF EXISTS pipeline_runs');
    logger.info('[Migration v29] Rolled back pipeline and publish records tables');
  },
};

/**
 * Migration v29 -> v30: Add runs, usage_ledger, and budgets tables
 */
const migration_v30: IMigration = {
  version: 30,
  name: 'Add runs, usage_ledger, and budgets tables',
  up: (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      team_id TEXT,
      trigger TEXT NOT NULL CHECK(trigger IN ('manual', 'cron', 'channel')),
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      status TEXT NOT NULL CHECK(status IN ('running', 'completed', 'failed', 'paused', 'waiting'))
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_runs_project_id ON runs(project_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_runs_team_id ON runs(team_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(status)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_runs_started_at ON runs(started_at DESC)');

    db.exec(`CREATE TABLE IF NOT EXISTS usage_ledger (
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
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_usage_ledger_run_id ON usage_ledger(run_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_usage_ledger_model ON usage_ledger(model)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_usage_ledger_created_at ON usage_ledger(created_at DESC)');

    db.exec(`CREATE TABLE IF NOT EXISTS budgets (
      id TEXT PRIMARY KEY,
      scope_type TEXT NOT NULL CHECK(scope_type IN ('run', 'team_daily', 'department_monthly')),
      scope_id TEXT NOT NULL,
      amount REAL NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(scope_type, scope_id)
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_budgets_scope ON budgets(scope_type, scope_id)');
    logger.info('[Migration v30] Added runs, usage_ledger, and budgets tables');
  },
  down: (db) => {
    db.exec('DROP TABLE IF EXISTS budgets');
    db.exec('DROP TABLE IF EXISTS usage_ledger');
    db.exec('DROP TABLE IF EXISTS runs');
    logger.info('[Migration v30] Rolled back runs, usage_ledger, and budgets tables');
  },
};

/**
 * Migration v30 -> v31: Add browser_profile_assignments and browser_audit_logs tables
 */
const migration_v31: IMigration = {
  version: 31,
  name: 'Add browser_profile_assignments and browser_audit_logs tables',
  up: (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS browser_profile_assignments (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      scope_type TEXT NOT NULL,
      scope_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(profile_id, scope_type, scope_id)
    )`);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_browser_profile_assignments_scope ON browser_profile_assignments(scope_type, scope_id)'
    );
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_browser_profile_assignments_profile ON browser_profile_assignments(profile_id)'
    );

    db.exec(`CREATE TABLE IF NOT EXISTS browser_audit_logs (
      id TEXT PRIMARY KEY,
      run_id TEXT,
      agent_id TEXT,
      profile_id TEXT NOT NULL,
      url TEXT NOT NULL,
      action TEXT NOT NULL,
      target_summary TEXT,
      sensitive INTEGER DEFAULT 0,
      approved INTEGER DEFAULT 1,
      screenshot_before TEXT,
      screenshot_after TEXT,
      timestamp INTEGER NOT NULL,
      status TEXT NOT NULL,
      error TEXT
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_browser_audit_logs_timestamp ON browser_audit_logs(timestamp DESC)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_browser_audit_logs_profile ON browser_audit_logs(profile_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_browser_audit_logs_run ON browser_audit_logs(run_id)');
    logger.info('[Migration v31] Added browser profile assignments and audit logs tables');
  },
  down: (db) => {
    db.exec('DROP TABLE IF EXISTS browser_audit_logs');
    db.exec('DROP TABLE IF EXISTS browser_profile_assignments');
    logger.info('[Migration v31] Rolled back browser profile assignments and audit logs tables');
  },
};

/**
 * Migration v31 -> v32: Add publish state machine, legacy idempotency dual-lookup, preview binding hash, and step side-effect-free flag
 */
const migration_v32: IMigration = {
  version: 32,
  name: 'Add publish state machine, legacy idempotency dual-lookup, and step side-effect-free flag',
  up: (db) => {
    // 1. Back up existing publish_records table before migrating
    db.exec('CREATE TABLE IF NOT EXISTS publish_records_backup_v29 AS SELECT * FROM publish_records');

    // 2. Add columns to publish_records
    try {
      db.exec('ALTER TABLE publish_records ADD COLUMN legacy_idempotency_key TEXT');
    } catch {
      // Column may already exist
    }
    try {
      db.exec('ALTER TABLE publish_records ADD COLUMN preview_binding_hash TEXT');
    } catch {
      // Column may already exist
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_publish_records_legacy_key ON publish_records(legacy_idempotency_key)');

    // 3. Add side_effect_free to pipeline_steps
    try {
      db.exec('ALTER TABLE pipeline_steps ADD COLUMN side_effect_free INTEGER DEFAULT 0');
    } catch {
      // Column may already exist
    }

    // 4. Re-key existing publish_records with normalized JSON serialization and preserve legacy_idempotency_key
    try {
      const rows = db
        .prepare('SELECT id, project_id, platform, content_hash, idempotency_key FROM publish_records')
        .all() as Array<{
        id: string;
        project_id: string;
        platform: string;
        content_hash: string;
        idempotency_key: string;
      }>;

      for (const row of rows) {
        const rawJson = JSON.stringify([
          row.project_id.trim(),
          row.platform.toLowerCase().trim(),
          row.content_hash.trim(),
        ]);
        const newKey = createHash('sha256').update(rawJson).digest('hex');
        db.prepare('UPDATE publish_records SET legacy_idempotency_key = ?, idempotency_key = ? WHERE id = ?').run(
          row.idempotency_key,
          newKey,
          row.id
        );
      }
    } catch (e) {
      console.warn('[Migration v32] Warning while re-keying publish records:', e);
    }

    // 5. On startup/migration: mark any rows stuck in 'publishing' as 'unknown'
    const now = Date.now();
    try {
      db.prepare("UPDATE publish_records SET status = 'unknown', updated_at = ? WHERE status = 'publishing'").run(now);
    } catch {}

    logger.info('[Migration v32] Upgraded publish records with dual-lookup and recovery');
  },
  down: (db) => {
    try {
      db.exec('DROP TABLE IF EXISTS publish_records_backup_v29');
    } catch {}
    logger.info('[Migration v32] Rolled back v32');
  },
};

/**
 * Migration v32 -> v33: Add organization tables (org_members, org_departments, org_projects, org_state)
 */
const migration_v33: IMigration = {
  version: 33,
  name: 'Create organization tables (members, departments, projects, state)',
  up: (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS org_members (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      system_prompt TEXT,
      model TEXT,
      skills TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_members_role ON org_members(role)');

    db.exec(`CREATE TABLE IF NOT EXISTS org_departments (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      workspace_path TEXT,
      head_agent_id TEXT,
      parent_department_id TEXT,
      description TEXT,
      icon TEXT,
      color TEXT,
      order_index INTEGER,
      status TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);

    db.exec(`CREATE TABLE IF NOT EXISTS org_projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      department_id TEXT NOT NULL,
      workspace_path TEXT,
      member_ids TEXT,
      goal TEXT,
      description TEXT,
      status TEXT,
      context TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_projects_dept ON org_projects(department_id)');

    db.exec(`CREATE TABLE IF NOT EXISTS org_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`);

    logger.info('[Migration v33] Created org_members, org_departments, org_projects, org_state');
  },
  down: (db) => {
    db.exec('DROP TABLE IF EXISTS org_projects');
    db.exec('DROP TABLE IF EXISTS org_departments');
    db.exec('DROP TABLE IF EXISTS org_members');
    db.exec('DROP TABLE IF EXISTS org_state');
    logger.info('[Migration v33] Rolled back v33');
  },
};

/**
 * Migration v33 -> v34: Add mode column to conversations, teams, and org_projects tables
 * for strict mode isolation between 'workplace' and 'organization' modes
 */
const migration_v34: IMigration = {
  version: 34,
  name: 'Add mode column for workplace/organization isolation',
  up: (db) => {
    // Add mode column to conversations table
    const convColumns = new Set((db.pragma('table_info(conversations)') as Array<{ name: string }>).map((c) => c.name));
    if (!convColumns.has('mode')) {
      db.exec(
        "ALTER TABLE conversations ADD COLUMN mode TEXT NOT NULL DEFAULT 'workplace' CHECK(mode IN ('workplace', 'organization'))"
      );
      logger.info('[Migration v34] Added mode column to conversations table');
    }
    // Add indexes for conversations mode
    db.exec('CREATE INDEX IF NOT EXISTS idx_conversations_mode ON conversations(mode)');
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_conversations_user_mode_updated ON conversations(user_id, mode, updated_at DESC)'
    );

    // Add mode column to teams table
    const teamColumns = new Set((db.pragma('table_info(teams)') as Array<{ name: string }>).map((c) => c.name));
    if (!teamColumns.has('mode')) {
      db.exec(
        "ALTER TABLE teams ADD COLUMN mode TEXT NOT NULL DEFAULT 'workplace' CHECK(mode IN ('workplace', 'organization'))"
      );
      logger.info('[Migration v34] Added mode column to teams table');
    }
    // Add indexes for teams mode
    db.exec('CREATE INDEX IF NOT EXISTS idx_teams_mode ON teams(mode)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_teams_user_mode_updated ON teams(user_id, mode, updated_at DESC)');

    // Add mode column to org_projects table
    const orgProjColumns = new Set(
      (db.pragma('table_info(org_projects)') as Array<{ name: string }>).map((c) => c.name)
    );
    if (!orgProjColumns.has('mode')) {
      db.exec(
        "ALTER TABLE org_projects ADD COLUMN mode TEXT NOT NULL DEFAULT 'organization' CHECK(mode IN ('workplace', 'organization'))"
      );
      logger.info('[Migration v34] Added mode column to org_projects table');
    }
    // Add index for org_projects mode
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_projects_mode ON org_projects(mode)');

    logger.info('[Migration v34] Added mode columns and indexes for workplace/organization isolation');
  },
  down: (db) => {
    // SQLite doesn't support DROP COLUMN easily - recreate tables without mode column
    // For rollback, we'd need to recreate tables which is complex, so we skip for safety
    console.warn('[Migration v34] Rollback skipped: Cannot safely drop mode columns');
  },
};

/**
 * Migration v34 -> v35: Add team_ids column to org_projects table
 */
const migration_v35: IMigration = {
  version: 35,
  name: 'Add team_ids column to org_projects table',
  up: (db) => {
    const orgProjColumns = new Set(
      (db.pragma('table_info(org_projects)') as Array<{ name: string }>).map((c) => c.name)
    );
    if (!orgProjColumns.has('team_ids')) {
      db.exec('ALTER TABLE org_projects ADD COLUMN team_ids TEXT');
      logger.info('[Migration v35] Added team_ids column to org_projects table');
    }
  },
  down: (_db) => {
    console.warn('[Migration v35] Rollback skipped: Cannot safely drop team_ids column');
  },
};

/**
 * Migration v35 -> v36: Add Organization Command Center tables (org_goals, org_milestones, org_tasks, org_task_events)
 */
const migration_v36: IMigration = {
  version: 36,
  name: 'Add Organization Command Center tables (goals, milestones, tasks, task events)',
  up: (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS org_goals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      outcome TEXT,
      target_date TEXT,
      department_id TEXT,
      owner_member_id TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      linked_project_ids TEXT NOT NULL DEFAULT '[]',
      linked_task_ids TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_goals_dept ON org_goals(department_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_goals_status ON org_goals(status)');

    db.exec(`CREATE TABLE IF NOT EXISTS org_milestones (
      id TEXT PRIMARY KEY,
      goal_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      target_date TEXT,
      completed INTEGER NOT NULL DEFAULT 0,
      completed_at INTEGER,
      order_index INTEGER NOT NULL DEFAULT 0,
      linked_project_ids TEXT NOT NULL DEFAULT '[]',
      linked_task_ids TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (goal_id) REFERENCES org_goals(id) ON DELETE CASCADE
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_milestones_goal ON org_milestones(goal_id, order_index)');

    db.exec(`CREATE TABLE IF NOT EXISTS org_tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT,
      department_id TEXT,
      project_id TEXT,
      goal_id TEXT,
      milestone_id TEXT,
      team_id TEXT,
      owner_member_id TEXT,
      owner_name TEXT,
      conversation_id TEXT,
      backend_team_id TEXT,
      backend_task_id TEXT,
      backend_slot_id TEXT,
      priority TEXT NOT NULL DEFAULT 'normal',
      status TEXT NOT NULL DEFAULT 'planned',
      blocker_reason TEXT,
      cancel_reason TEXT,
      due_date TEXT,
      due_at INTEGER,
      scheduled_start_at INTEGER,
      scheduled_for_today INTEGER NOT NULL DEFAULT 0,
      depends_on_task_ids TEXT NOT NULL DEFAULT '[]',
      deliverables TEXT NOT NULL DEFAULT '[]',
      acceptance_criteria TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      started_at INTEGER,
      review_requested_at INTEGER,
      completed_at INTEGER,
      completion_history_known INTEGER NOT NULL DEFAULT 1,
      created_by TEXT,
      updated_by TEXT
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_tasks_status ON org_tasks(status)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_tasks_project ON org_tasks(project_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_tasks_dept ON org_tasks(department_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_tasks_owner ON org_tasks(owner_member_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_tasks_due ON org_tasks(due_at)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_tasks_completed ON org_tasks(completed_at)');
    db.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_org_tasks_backend ON org_tasks(backend_team_id, backend_task_id) WHERE backend_team_id IS NOT NULL AND backend_task_id IS NOT NULL'
    );

    db.exec(`CREATE TABLE IF NOT EXISTS org_task_events (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      type TEXT NOT NULL,
      actor_id TEXT,
      actor_name TEXT,
      actor_kind TEXT NOT NULL DEFAULT 'user',
      from_status TEXT,
      to_status TEXT,
      payload TEXT,
      timestamp INTEGER NOT NULL,
      FOREIGN KEY (task_id) REFERENCES org_tasks(id) ON DELETE CASCADE
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_task_events_task ON org_task_events(task_id, timestamp DESC)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_task_events_type_ts ON org_task_events(type, timestamp DESC)');
  },
  down: (db) => {
    db.exec('DROP TABLE IF EXISTS org_task_events');
    db.exec('DROP TABLE IF EXISTS org_tasks');
    db.exec('DROP TABLE IF EXISTS org_milestones');
    db.exec('DROP TABLE IF EXISTS org_goals');
  },
};

/**
 * Migration v36 -> v37: Add recurrence and recurrence_parent_id columns to org_tasks
 */
const migration_v37: IMigration = {
  version: 37,
  name: 'Add recurrence columns to org_tasks',
  up: (db) => {
    const cols = new Set((db.pragma('table_info(org_tasks)') as Array<{ name: string }>).map((c) => c.name));
    if (!cols.has('recurrence')) {
      db.exec('ALTER TABLE org_tasks ADD COLUMN recurrence TEXT');
    }
    if (!cols.has('recurrence_parent_id')) {
      db.exec('ALTER TABLE org_tasks ADD COLUMN recurrence_parent_id TEXT');
    }
  },
  down: (_db) => {
    console.warn('[Migration v37] Rollback skipped: Cannot safely drop recurrence columns');
  },
};

/**
 * Migration v37 -> v38: Add backend_status column to org_tasks
 */
const migration_v38: IMigration = {
  version: 38,
  name: 'Add backend_status column to org_tasks',
  up: (db) => {
    const cols = new Set((db.pragma('table_info(org_tasks)') as Array<{ name: string }>).map((c) => c.name));
    if (!cols.has('backend_status')) {
      db.exec('ALTER TABLE org_tasks ADD COLUMN backend_status TEXT');
    }
  },
  down: (_db) => {
    console.warn('[Migration v38] Rollback skipped: Cannot safely drop backend_status column');
  },
};

/**
 * Migration v38 -> v39: Add correlation_id column to org_tasks
 */
const migration_v39: IMigration = {
  version: 39,
  name: 'Add correlation_id column to org_tasks',
  up: (db) => {
    const cols = new Set((db.pragma('table_info(org_tasks)') as Array<{ name: string }>).map((c) => c.name));
    if (!cols.has('correlation_id')) {
      db.exec('ALTER TABLE org_tasks ADD COLUMN correlation_id TEXT');
    }
  },
  down: (_db) => {
    console.warn('[Migration v39] Rollback skipped: Cannot safely drop correlation_id column');
  },
};

/**
 * Migration v39 -> v40: Add org_run_state and org_directives tables for
 * main-process-owned org execution, resumability and idempotency (Phase 2).
 */
const migration_v40: IMigration = {
  version: 40,
  name: 'Add org_run_state and org_directives tables',
  up: (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS org_directives (
      directive_id TEXT PRIMARY KEY,
      from_node_id TEXT NOT NULL,
      to_node_id TEXT NOT NULL,
      directive TEXT NOT NULL,
      depth INTEGER NOT NULL DEFAULT 0,
      priority TEXT,
      status TEXT NOT NULL DEFAULT 'planned',
      created_at INTEGER NOT NULL,
      updated_at INTEGER,
      completed_at INTEGER,
      parent_directive_id TEXT
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_directives_status ON org_directives(status)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_directives_created ON org_directives(created_at DESC)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_directives_parent ON org_directives(parent_directive_id)');

    db.exec(`CREATE TABLE IF NOT EXISTS org_run_state (
      run_id TEXT PRIMARY KEY,
      directive_id TEXT NOT NULL,
      directive TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('running','interrupted','completed','failed','cancelled')),
      target_node_id TEXT,
      project_id TEXT,
      department_id TEXT,
      team_id TEXT,
      depth INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      completed_at INTEGER,
      result_payload TEXT,
      idempotency_key TEXT UNIQUE NOT NULL,
      recovered INTEGER NOT NULL DEFAULT 0
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_run_state_status ON org_run_state(status)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_run_state_directive ON org_run_state(directive_id)');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_org_run_state_idempotency ON org_run_state(idempotency_key)');
    logger.info('[Migration v40] Added org_directives and org_run_state tables');
  },
  down: (_db) => {
    console.warn('[Migration v40] Rollback skipped: Cannot safely drop org run tables');
  },
};

export const MIGRATIONS_V28_TO_40: IMigration[] = [
  migration_v28,
  migration_v29,
  migration_v30,
  migration_v31,
  migration_v32,
  migration_v33,
  migration_v34,
  migration_v35,
  migration_v36,
  migration_v37,
  migration_v38,
  migration_v39,
  migration_v40,
];
