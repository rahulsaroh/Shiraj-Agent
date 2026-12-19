/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ISqliteDriver } from './drivers/ISqliteDriver';
import { createLogger } from '@/common/utils/logger';
const logger = createLogger('schema');

/**
 * Initialize the current legacy DB baseline for newly-created Electron DBs.
 *
 * `CREATE TABLE IF NOT EXISTS` does not repair existing tables. Keep
 * `repairLegacyHandoffSchema()` as the handoff contract enforcement path.
 */
export function initSchema(db: ISqliteDriver): void {
  // Enable foreign keys
  db.pragma('foreign_keys = ON');
  // Wait up to 5 seconds when the database is locked by another connection
  // instead of failing immediately (prevents "database is locked" errors
  // when multiple processes or startup tasks access the database concurrently)
  db.pragma('busy_timeout = 5000');
  // Enable Write-Ahead Logging for better performance
  try {
    db.pragma('journal_mode = WAL');
  } catch (error) {
    console.warn('[Database] Failed to enable WAL mode, using default journal mode:', error);
    // Continue with default journal mode if WAL fails
  }

  // Users table (账户系统)
  db.exec(`CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    email TEXT UNIQUE,
    password_hash TEXT NOT NULL,
    avatar_path TEXT,
    jwt_secret TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_login INTEGER
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)');

  // Conversations table (会话表 - 存储TChatConversation)
  db.exec(`CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    extra TEXT NOT NULL DEFAULT '{}',
    model TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'running', 'finished')),
    source TEXT,
    channel_chat_id TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    pinned_at INTEGER,
    mode TEXT NOT NULL DEFAULT 'workplace' CHECK(mode IN ('workplace', 'organization')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_conversations_user_id ON conversations(user_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_conversations_updated_at ON conversations(updated_at)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_conversations_type ON conversations(type)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_conversations_user_updated ON conversations(user_id, updated_at DESC)');
  try {
    db.exec('CREATE INDEX IF NOT EXISTS idx_conversations_mode ON conversations(mode)');
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_conversations_user_mode_updated ON conversations(user_id, mode, updated_at DESC)'
    );
  } catch {
    // Column mode will be added by migration v34
  }

  // Messages table (消息表 - 存储TMessage)
  db.exec(`CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    msg_id TEXT,
    type TEXT NOT NULL,
    content TEXT NOT NULL,
    position TEXT CHECK(position IN ('left', 'right', 'center', 'pop')),
    status TEXT CHECK(status IN ('finish', 'pending', 'error', 'work')),
    created_at INTEGER NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_messages_conversation_id ON messages(conversation_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_messages_type ON messages(type)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_messages_msg_id ON messages(msg_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON messages(conversation_id, created_at)');

  // Teams table (团队模式)
  db.exec(`CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    workspace TEXT NOT NULL,
    workspace_mode TEXT NOT NULL DEFAULT 'shared',
    agents TEXT NOT NULL DEFAULT '[]',
    lead_agent_id TEXT,
    session_mode TEXT,
    agents_version TEXT NOT NULL DEFAULT '1.0.0',
    parent_id TEXT NULL,
    department_role TEXT NULL,
    description TEXT NULL,
    mode TEXT NOT NULL DEFAULT 'workplace' CHECK(mode IN ('workplace', 'organization')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_teams_user_id ON teams(user_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_teams_parent_id ON teams(parent_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_teams_updated_at ON teams(updated_at)');
  try {
    db.exec('CREATE INDEX IF NOT EXISTS idx_teams_mode ON teams(mode)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_teams_user_mode_updated ON teams(user_id, mode, updated_at DESC)');
  } catch {
    // Column mode will be added by migration v34
  }

  // Mailbox table (团队消息邮箱)
  db.exec(`CREATE TABLE IF NOT EXISTS mailbox (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL,
    to_agent_id TEXT NOT NULL,
    from_agent_id TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'message',
    content TEXT NOT NULL,
    summary TEXT,
    read INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_mailbox_to ON mailbox(team_id, to_agent_id, read)');

  // Team tasks table (团队任务)
  db.exec(`CREATE TABLE IF NOT EXISTS team_tasks (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL,
    subject TEXT NOT NULL,
    description TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    owner TEXT,
    blocked_by TEXT NOT NULL DEFAULT '[]',
    blocks TEXT NOT NULL DEFAULT '[]',
    metadata TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_team ON team_tasks(team_id, status)');

  // Autonomy profiles (自主性配置)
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

  // Remembered rules (记住的审批规则)
  db.exec(`CREATE TABLE IF NOT EXISTS remembered_rules (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    tool TEXT NOT NULL,
    pattern TEXT NOT NULL,
    action_type TEXT,
    created_at INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_remembered_rules_project ON remembered_rules(project_id)');

  // Headless gates (无头任务闸门)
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

  // Approval audit logs (审批审计日志)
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

  // Pipeline runs (流水线运行记录)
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

  // Pipeline steps (流水线步骤)
  db.exec(`CREATE TABLE IF NOT EXISTS pipeline_steps (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES pipeline_runs(id) ON DELETE CASCADE,
    step_index INTEGER NOT NULL,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    inputs TEXT,
    artifact_paths TEXT,
    content_hash TEXT,
    side_effect_free INTEGER DEFAULT 0,
    error TEXT,
    started_at INTEGER,
    completed_at INTEGER,
    updated_at INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_pipeline_steps_run ON pipeline_steps(run_id, step_index)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_pipeline_steps_status ON pipeline_steps(status)');

  // Idempotent publish records (幂等发布记录)
  db.exec(`CREATE TABLE IF NOT EXISTS publish_records (
    id TEXT PRIMARY KEY,
    idempotency_key TEXT UNIQUE NOT NULL,
    legacy_idempotency_key TEXT,
    project_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    preview_binding_hash TEXT,
    status TEXT NOT NULL DEFAULT 'published',
    post_id TEXT,
    url TEXT,
    metadata TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_publish_records_key ON publish_records(idempotency_key)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_publish_records_legacy_key ON publish_records(legacy_idempotency_key)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_publish_records_project ON publish_records(project_id)');

  // Runs table (执行记录)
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

  // Usage ledger table (LLM调用账单记录)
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

  // Budgets table (预算配置)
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

  // Browser Profile Assignments (浏览器配置文件与项目/团队绑定)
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

  // Browser Audit Logs (浏览器操作审计日志与截图)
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

  // Organization members table (global pool)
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

  // Organization departments table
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

  // Organization projects table (references memberIds via JSON string member_ids)
  db.exec(`CREATE TABLE IF NOT EXISTS org_projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    department_id TEXT NOT NULL,
    workspace_path TEXT,
    member_ids TEXT,
    team_ids TEXT,
    goal TEXT,
    description TEXT,
    status TEXT,
    context TEXT,
    mode TEXT NOT NULL DEFAULT 'organization' CHECK(mode IN ('workplace', 'organization')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_org_projects_dept ON org_projects(department_id)');
  try {
    db.exec('CREATE INDEX IF NOT EXISTS idx_org_projects_mode ON org_projects(mode)');
  } catch {
    // If table already existed without mode column, migration v34 will add the column and index
  }

  // Organization state key-value table
  db.exec(`CREATE TABLE IF NOT EXISTS org_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`);

  // Organization goals table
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

  // Organization milestones table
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

  // Organization authoritative tasks table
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
    backend_status TEXT,
    correlation_id TEXT,
    priority TEXT NOT NULL DEFAULT 'normal',
    status TEXT NOT NULL DEFAULT 'planned',
    blocker_reason TEXT,
    cancel_reason TEXT,
    due_date TEXT,
    due_at INTEGER,
    recurrence TEXT,
    recurrence_parent_id TEXT,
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
    updated_by TEXT,
    routing_contract TEXT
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

  // Organization append-only task event history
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

  // Organization durable directive log (one row per CEO/dept/project directive)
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
    parent_directive_id TEXT,
    target_type TEXT,
    target_id TEXT,
    backend_conversation_id TEXT,
    files_json TEXT,
    system_prompt TEXT
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_org_directives_status ON org_directives(status)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_org_directives_created ON org_directives(created_at DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_org_directives_parent ON org_directives(parent_directive_id)');

  // Organization run state (in-flight / resumable runs)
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

  logger.info('[Database] Schema initialized successfully');
}

/**
 * Get database version for migration tracking
 * Uses SQLite's built-in user_version pragma
 */
export function getDatabaseVersion(db: ISqliteDriver): number {
  try {
    const result = db.pragma('user_version', { simple: true }) as number;
    return result;
  } catch {
    return 0;
  }
}

/**
 * Set database version
 * Uses SQLite's built-in user_version pragma
 */
export function setDatabaseVersion(db: ISqliteDriver, version: number): void {
  db.pragma(`user_version = ${version}`);
}

/**
 * Current database schema version
 * Update this when adding new migrations in migrations.ts.
 * Must equal the highest version in ALL_MIGRATIONS, otherwise
 * runLegacyDatabaseMigrations() stops short and silently skips the tail.
 */
export const CURRENT_DB_VERSION = 49;
