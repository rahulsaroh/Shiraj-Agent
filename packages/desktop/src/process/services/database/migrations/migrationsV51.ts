/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 1A (v51): 2027 Ecosystem domain tables + Mobile Custom Apps,
 * Google Sheets sync bindings, Companion devices/events, Steps & Workouts.
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../drivers/ISqliteDriver';
import type { IMigration } from '../migrations';

const logger = createLogger('migrationsV51');

export const migration_v51: IMigration = {
  version: 51,
  name: 'Phase 1A: 2027 Ecosystem domain, mobile companion & Google Sheets sync tables',
  up: (db: ISqliteDriver): void => {
    // ─── Mobile / Google Sheets / Smartwatch Sync Tables ─────────────────────
    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_sheet_sync_bindings (
        id TEXT PRIMARY KEY,
        app_id TEXT NOT NULL,
        label TEXT NOT NULL,
        adapter_kind TEXT NOT NULL CHECK(adapter_kind IN ('gym_mentor_v2', 'habit_tracker_matrix', 'habit_flow', 'generic_table_v1')),
        spreadsheet_id TEXT NOT NULL,
        drive_folder_id TEXT,
        sheet_tab_name TEXT,
        department_id TEXT,
        goal_id TEXT,
        column_mapping TEXT NOT NULL DEFAULT '{}',
        direction TEXT NOT NULL DEFAULT 'pull_only' CHECK(direction IN ('pull_only', 'two_way')),
        conflict_policy TEXT NOT NULL DEFAULT 'ask' CHECK(conflict_policy IN ('ask', 'sheet_wins', 'pc_wins')),
        cadence_minutes INTEGER NOT NULL DEFAULT 30,
        head_revision_id TEXT,
        last_synced_at INTEGER,
        last_status TEXT NOT NULL DEFAULT 'unconnected',
        last_error TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_sheet_bindings_app ON eco_sheet_sync_bindings(app_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_sheet_bindings_sheet ON eco_sheet_sync_bindings(spreadsheet_id)');

    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_companion_devices (
        id TEXT PRIMARY KEY,
        device_id TEXT UNIQUE NOT NULL,
        app_id TEXT NOT NULL,
        name TEXT NOT NULL,
        platform TEXT NOT NULL DEFAULT 'android',
        transport TEXT NOT NULL DEFAULT 'tailscale',
        scopes TEXT NOT NULL DEFAULT '[]',
        token_hash TEXT,
        last_seen_at INTEGER,
        revoked_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_companion_devices_app ON eco_companion_devices(app_id)');

    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_companion_events (
        event_id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        app_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        op TEXT NOT NULL DEFAULT 'upsert',
        source_device TEXT NOT NULL,
        payload TEXT NOT NULL DEFAULT '{}',
        received_at INTEGER NOT NULL,
        processed_at INTEGER
      )
    `);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_eco_companion_events_entity ON eco_companion_events(entity_type, entity_id)'
    );
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_companion_events_received ON eco_companion_events(received_at DESC)');

    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_steps_daily (
        date_key TEXT PRIMARY KEY,
        steps INTEGER NOT NULL DEFAULT 0,
        goal_steps INTEGER NOT NULL DEFAULT 8000,
        distance_km REAL NOT NULL DEFAULT 0,
        active_minutes INTEGER NOT NULL DEFAULT 0,
        calories REAL NOT NULL DEFAULT 0,
        hourly_steps TEXT NOT NULL DEFAULT '[]',
        source_device TEXT NOT NULL DEFAULT 'phone',
        sync_id TEXT UNIQUE NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);

    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_workouts (
        id TEXT PRIMARY KEY,
        sync_id TEXT UNIQUE NOT NULL,
        workout_sync_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        start_time TEXT,
        workout_name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'strength',
        duration_minutes REAL NOT NULL DEFAULT 0,
        exercise_name TEXT,
        set_number INTEGER,
        set_type TEXT,
        weight REAL,
        unit TEXT NOT NULL DEFAULT 'kg',
        reps INTEGER,
        rpe REAL,
        rir REAL,
        is_pr INTEGER NOT NULL DEFAULT 0,
        distance_km REAL,
        calories REAL,
        avg_hr REAL,
        peak_hr REAL,
        notes TEXT,
        source TEXT NOT NULL DEFAULT 'aionui',
        updated_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_workouts_date ON eco_workouts(date_key DESC)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_workouts_session ON eco_workouts(workout_sync_id)');

    // ─── Morning Briefings ───────────────────────────────────────────────────
    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_morning_briefings (
        id TEXT PRIMARY KEY,
        date_key TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'morning' CHECK(kind IN ('morning', 'night')),
        sleep_window_start INTEGER NOT NULL,
        sleep_window_end INTEGER NOT NULL,
        verdict_headline TEXT NOT NULL,
        verdict_subtext TEXT NOT NULL DEFAULT '',
        auto_actions_count INTEGER NOT NULL DEFAULT 0,
        waiting_approvals_count INTEGER NOT NULL DEFAULT 0,
        alerts_count INTEGER NOT NULL DEFAULT 0,
        overnight_spend_usd REAL NOT NULL DEFAULT 0,
        nightly_budget_usd REAL NOT NULL DEFAULT 5.0,
        clock_segments TEXT NOT NULL DEFAULT '[]',
        ai_plan_task_ids TEXT NOT NULL DEFAULT '[]',
        human_plan_task_ids TEXT NOT NULL DEFAULT '[]',
        morning_energy_pct INTEGER,
        yesterday_gym_minutes REAL NOT NULL DEFAULT 0,
        yesterday_steps INTEGER NOT NULL DEFAULT 0,
        yesterday_habits_completed INTEGER NOT NULL DEFAULT 0,
        yesterday_habits_total INTEGER NOT NULL DEFAULT 0,
        yesterday_mood_score INTEGER,
        spoken_summary TEXT NOT NULL DEFAULT '',
        acknowledged_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(date_key, kind)
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_briefings_date ON eco_morning_briefings(date_key DESC)');

    // ─── Habits & Health Daily Logs ──────────────────────────────────────────
    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_habits (
        id TEXT PRIMARY KEY,
        department_id TEXT,
        project_id TEXT,
        goal_id TEXT,
        app_id TEXT,
        external_sheet_id TEXT,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Life',
        cadence TEXT NOT NULL DEFAULT 'daily',
        target_value REAL,
        target_unit TEXT,
        target_per_week INTEGER NOT NULL DEFAULT 7,
        active INTEGER NOT NULL DEFAULT 1,
        color_token TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_habits_active ON eco_habits(active, category)');

    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_habit_logs (
        id TEXT PRIMARY KEY,
        habit_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        completed INTEGER NOT NULL DEFAULT 0,
        value REAL,
        unit TEXT,
        notes TEXT,
        source TEXT NOT NULL DEFAULT 'aionui',
        sync_id TEXT UNIQUE NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(habit_id, date_key),
        FOREIGN KEY (habit_id) REFERENCES eco_habits(id) ON DELETE CASCADE
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_habit_logs_date ON eco_habit_logs(date_key DESC)');

    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_health_daily_logs (
        date_key TEXT PRIMARY KEY,
        exercise_minutes REAL NOT NULL DEFAULT 0,
        steps INTEGER NOT NULL DEFAULT 0,
        active_calories REAL NOT NULL DEFAULT 0,
        sleep_hours REAL,
        water_glasses INTEGER NOT NULL DEFAULT 0,
        mood_score INTEGER,
        energy_score INTEGER,
        stress_score INTEGER,
        emotion_tags TEXT NOT NULL DEFAULT '[]',
        journal_note TEXT,
        source TEXT NOT NULL DEFAULT 'aionui',
        sync_id TEXT UNIQUE NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);

    // ─── Social & YouTube Multi-Channel Growth ───────────────────────────────
    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_social_channels (
        id TEXT PRIMARY KEY,
        department_id TEXT,
        project_id TEXT,
        platform TEXT NOT NULL CHECK(platform IN ('youtube', 'instagram', 'x', 'linkedin')),
        account_id TEXT NOT NULL,
        handle TEXT,
        display_name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'unconnected',
        autonomy_policy TEXT NOT NULL DEFAULT 'approval_required',
        last_synced_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_social_channels_platform ON eco_social_channels(platform)');

    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_social_metric_snapshots (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        window_days INTEGER NOT NULL DEFAULT 30,
        videos_posted INTEGER NOT NULL DEFAULT 0,
        views INTEGER NOT NULL DEFAULT 0,
        watch_hours REAL NOT NULL DEFAULT 0,
        likes INTEGER NOT NULL DEFAULT 0,
        comments INTEGER NOT NULL DEFAULT 0,
        shares INTEGER NOT NULL DEFAULT 0,
        subscribers_total INTEGER NOT NULL DEFAULT 0,
        subscriber_delta INTEGER NOT NULL DEFAULT 0,
        velocity_score REAL NOT NULL DEFAULT 0,
        top_content_title TEXT,
        top_content_views INTEGER,
        analytics_as_of TEXT,
        recorded_at INTEGER NOT NULL,
        UNIQUE(channel_id, date_key, window_days),
        FOREIGN KEY (channel_id) REFERENCES eco_social_channels(id) ON DELETE CASCADE
      )
    `);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_eco_social_metrics_channel ON eco_social_metric_snapshots(channel_id, date_key DESC)'
    );

    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_content_items (
        id TEXT PRIMARY KEY,
        channel_id TEXT,
        channel_name TEXT NOT NULL,
        project_id TEXT,
        platform TEXT NOT NULL DEFAULT 'youtube',
        format TEXT NOT NULL DEFAULT 'long_video',
        title TEXT NOT NULL,
        stage TEXT NOT NULL DEFAULT 'idea',
        script_path TEXT,
        artifact_path TEXT,
        scheduled_at INTEGER,
        published_at INTEGER,
        publish_record_id TEXT,
        post_url TEXT,
        views INTEGER NOT NULL DEFAULT 0,
        comments INTEGER NOT NULL DEFAULT 0,
        auto_generated INTEGER NOT NULL DEFAULT 0,
        autonomy_policy TEXT NOT NULL DEFAULT 'approval_required',
        updated_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_content_stage ON eco_content_items(stage, scheduled_at)');

    // ─── App & Website Development Tracker ───────────────────────────────────
    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_app_products (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        department_id TEXT,
        app_id TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'mobile_app',
        platforms TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'building',
        active_version TEXT,
        is_featured_active INTEGER NOT NULL DEFAULT 0,
        exe_path TEXT,
        uri_scheme TEXT,
        web_url TEXT,
        repo_url TEXT,
        drive_folder_id TEXT,
        spreadsheet_id TEXT,
        allowed_actions TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_app_products_status ON eco_app_products(status)');

    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_app_metric_snapshots (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        downloads_total INTEGER NOT NULL DEFAULT 0,
        downloads_delta INTEGER NOT NULL DEFAULT 0,
        active_users INTEGER NOT NULL DEFAULT 0,
        features_added_count INTEGER NOT NULL DEFAULT 0,
        bugs_open_count INTEGER NOT NULL DEFAULT 0,
        revenue_usd REAL NOT NULL DEFAULT 0,
        recorded_at INTEGER NOT NULL,
        UNIQUE(product_id, date_key),
        FOREIGN KEY (product_id) REFERENCES eco_app_products(id) ON DELETE CASCADE
      )
    `);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_eco_app_metrics_product ON eco_app_metric_snapshots(product_id, date_key DESC)'
    );

    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_app_launch_checks (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL,
        category TEXT NOT NULL,
        label TEXT NOT NULL,
        weight INTEGER NOT NULL DEFAULT 10,
        completed INTEGER NOT NULL DEFAULT 0,
        evidence_url TEXT,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (product_id) REFERENCES eco_app_products(id) ON DELETE CASCADE
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_app_checks_product ON eco_app_launch_checks(product_id)');

    // ─── Freelance Green-Zone CRM ────────────────────────────────────────────
    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_freelance_contacts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        company TEXT,
        platform TEXT NOT NULL,
        profile_url TEXT,
        email TEXT,
        tags TEXT NOT NULL DEFAULT '[]',
        notes TEXT,
        last_contact_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);

    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_freelance_leads (
        id TEXT PRIMARY KEY,
        contact_id TEXT,
        project_id TEXT,
        platform TEXT NOT NULL,
        title TEXT NOT NULL,
        budget_min REAL,
        budget_max REAL,
        currency TEXT NOT NULL DEFAULT 'USD',
        stage TEXT NOT NULL DEFAULT 'lead',
        match_score INTEGER,
        source_url TEXT,
        unread_messages_count INTEGER NOT NULL DEFAULT 0,
        next_followup_at INTEGER,
        dedupe_key TEXT,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (contact_id) REFERENCES eco_freelance_contacts(id) ON DELETE SET NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_freelance_leads_stage ON eco_freelance_leads(stage, updated_at DESC)');
    db.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_eco_freelance_leads_dedupe ON eco_freelance_leads(dedupe_key) WHERE dedupe_key IS NOT NULL'
    );

    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_freelance_proposals (
        id TEXT PRIMARY KEY,
        lead_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        bid_amount REAL,
        currency TEXT NOT NULL DEFAULT 'USD',
        cover_letter_md TEXT NOT NULL DEFAULT '',
        drafted_by TEXT NOT NULL DEFAULT 'ai',
        status TEXT NOT NULL DEFAULT 'draft',
        submitted_at INTEGER,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (lead_id) REFERENCES eco_freelance_leads(id) ON DELETE CASCADE
      )
    `);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_eco_freelance_proposals_lead ON eco_freelance_proposals(lead_id, version DESC)'
    );

    // ─── ROI Ledger ──────────────────────────────────────────────────────────
    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_roi_entries (
        id TEXT PRIMARY KEY,
        department_id TEXT,
        project_id TEXT,
        label TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('revenue', 'cost')),
        amount REAL NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        date_key TEXT NOT NULL,
        notes TEXT,
        created_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_eco_roi_date ON eco_roi_entries(date_key DESC)');

    logger.info('[Migration v51] Applied 2027 Ecosystem domain, mobile companion & Sheets tables');
  },
  down: (db: ISqliteDriver): void => {
    const tables = [
      'eco_roi_entries',
      'eco_freelance_proposals',
      'eco_freelance_leads',
      'eco_freelance_contacts',
      'eco_app_launch_checks',
      'eco_app_metric_snapshots',
      'eco_app_products',
      'eco_content_items',
      'eco_social_metric_snapshots',
      'eco_social_channels',
      'eco_health_daily_logs',
      'eco_habit_logs',
      'eco_habits',
      'eco_morning_briefings',
      'eco_workouts',
      'eco_steps_daily',
      'eco_companion_events',
      'eco_companion_devices',
      'eco_sheet_sync_bindings',
    ];
    for (const t of tables) {
      db.exec(`DROP TABLE IF EXISTS ${t}`);
    }
  },
};

export const MIGRATIONS_V51: IMigration[] = [migration_v51];
