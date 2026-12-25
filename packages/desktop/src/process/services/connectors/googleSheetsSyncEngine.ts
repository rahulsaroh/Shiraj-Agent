/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import {
  parseGenericSheetTable,
  parseGymMentorV2Tabs,
  parseHabitFlowTabs,
  parseHabitTrackerSheet,
  serializeHabitCellUpdates,
  type GenericTableTargetKind,
  type GymMentorTabName,
  type HabitCellWriteRequest,
  type HabitFlowTabName,
  type HabitTrackerParseResult,
} from '@/common/ecosystem/sheetParsers';
import type { EcoSheetAdapterKind, EcoSheetSyncBinding } from '@/common/ecosystem/types';
import { createLogger } from '@/common/utils/logger';
import { EcosystemRepository } from '../ecosystem/ecosystemRepository';
import { connectorCredentialVault, type ConnectorCredentialVault } from './connectorCredentialVault';
import { connectorRuntime, createConnectorHttpError, type ConnectorRuntime } from './connectorRuntime';

const logger = createLogger('googleSheetsSyncEngine');

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

const GOOGLE_VAULT_IDS = ['google_drive:lifeos', 'google_sheets:default'] as const;
const SHEET_CONFLICTS_STATE_KEY = 'eco:sheet-sync-conflicts';

const GYM_MENTOR_TABS: GymMentorTabName[] = [
  'Workouts_Log',
  'Cardio_Log',
  'Body_Measurements',
  'Body_Targets',
  'Workout_Routines',
  'Custom_Exercises',
  'Profile_Settings',
];

const HABIT_FLOW_TABS: HabitFlowTabName[] = ['Daily', 'Weekly', 'Monthly', 'Quarterly', 'Yearly', 'Mood_Log'];

export type GoogleOAuthSecretPayload = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  accountLabel?: string;
};

export type DiscoveredDriveSheet = {
  spreadsheetId: string;
  name: string;
  modifiedTime: string | null;
  headRevisionId: string | null;
  suggestedAdapterKind: EcoSheetAdapterKind;
  suggestedAppId: string;
  appProperties: Record<string, string>;
};

export type SheetSyncConflict = {
  id: string;
  bindingId: string;
  entityType: 'habit_log' | 'workout' | 'health_daily' | 'steps';
  syncId: string;
  label: string;
  localValue: Record<string, unknown>;
  remoteValue: Record<string, unknown>;
  detectedAt: number;
  resolution: 'pending' | 'keep_local' | 'keep_remote';
};

export type SheetSyncOutcome = {
  bindingId: string;
  spreadsheetId: string;
  adapterKind: EcoSheetAdapterKind;
  skipped: boolean;
  skipReason?: 'unchanged_revision' | 'disabled' | 'circuit_blocked';
  headRevisionId: string | null;
  recordsUpserted: number;
  conflictsDetected: SheetSyncConflict[];
  warnings: string[];
  syncedAt: number;
};

export type StandardSheetTemplateKind = 'workouts_v2' | 'habits_v1' | 'daily_activity_v1' | 'mobile_tasks_v1';

export type CreatedSheetTemplateResult = {
  spreadsheetId: string;
  title: string;
  templateKind: StandardSheetTemplateKind;
  tabNames: string[];
  headers: Record<string, string[]>;
  url: string;
  binding: EcoSheetSyncBinding;
};

export type SheetPreviewResult = {
  spreadsheetId: string;
  tabName: string;
  headers: string[];
  sampleRows: string[][];
  suggestedAdapterKind: EcoSheetAdapterKind;
  suggestedColumnMapping: Record<string, string>;
};

export type SheetWriteBackResult = {
  bindingId: string;
  spreadsheetId: string;
  updatedCellsCount: number;
  appendedRowsCount: number;
  unmatchedHabits: string[];
};

export type StandardTemplateDefinition = {
  defaultTitle: string;
  adapterKind: EcoSheetAdapterKind;
  appId: string;
  tabs: Array<{ title: string; headers: string[] }>;
};

export const STANDARD_SHEET_TEMPLATES: Record<StandardSheetTemplateKind, StandardTemplateDefinition> = {
  workouts_v2: {
    defaultTitle: 'Gym Mentor Data (2027 Standard)',
    adapterKind: 'gym_mentor_v2',
    appId: 'gym_mentor',
    tabs: [
      {
        title: 'Workouts_Log',
        headers: [
          'Date',
          'Start Time',
          'Workout Name',
          'Duration (min)',
          'Exercise Name',
          'Set #',
          'Set Type',
          'Weight',
          'Unit',
          'Reps',
          'RPE',
          'RIR',
          'Is PR',
          'Set Notes',
          'Workout Notes',
          'Workout Sync ID',
          'Set Sync ID',
          'Exercise Key',
          'Updated At',
        ],
      },
      {
        title: 'Cardio_Log',
        headers: [
          'Date',
          'Name',
          'Cardio Type',
          'Duration (min)',
          'Distance (km)',
          'Calories',
          'Avg HR',
          'Peak HR',
          'Elevation (m)',
          'Notes',
          'Cardio Sync ID',
          'Updated At',
        ],
      },
      {
        title: 'Body_Measurements',
        headers: [
          'Date',
          'Weight',
          'Body Fat %',
          'Subcutaneous Fat %',
          'Visceral Fat',
          'Height (cm)',
          'Neck',
          'Chest',
          'Shoulders',
          'Waist',
          'Navel Waist',
          'Hips',
          'Notes',
          'Measurement Sync ID',
          'Updated At',
        ],
      },
    ],
  },
  habits_v1: {
    defaultTitle: '2027 Habit Tracker',
    adapterKind: 'habit_tracker_matrix',
    appId: 'habit_tracker',
    tabs: [
      {
        title: 'Daily Habits',
        headers: ['Year', 'Month', 'Week', 'Day', 'Date', 'XP Earned', 'Morning Workout', 'Meditation', 'Deep Work'],
      },
      {
        title: 'Mood_Log',
        headers: ['Date', 'Mood', 'Emoji', 'Note', 'Activities'],
      },
    ],
  },
  daily_activity_v1: {
    defaultTitle: '2027 Daily Activity & Steps',
    adapterKind: 'generic_table_v1',
    appId: 'step_count',
    tabs: [
      {
        title: 'Steps_Log',
        headers: [
          'Date',
          'Steps',
          'Goal Steps',
          'Distance (km)',
          'Active Minutes',
          'Calories',
          'Source',
          'Sync ID',
          'Updated At',
        ],
      },
    ],
  },
  mobile_tasks_v1: {
    defaultTitle: '2027 Mobile Tasks Inbox',
    adapterKind: 'generic_table_v1',
    appId: 'mobile_tasks',
    tabs: [
      {
        title: 'Tasks',
        headers: ['Date', 'Title', 'Status', 'Owner', 'Notes', 'Sync ID', 'Updated At'],
      },
    ],
  },
};

function escapeA1Tab(tabName: string): string {
  return `'${tabName.replace(/'/g, "''")}'`;
}

function inferAdapterFromHeaders(
  headers: string[],
  tabName: string
): {
  adapterKind: EcoSheetAdapterKind;
  columnMapping: Record<string, string>;
} {
  const lower = headers.map((h) => h.trim().toLowerCase());
  const has = (needle: string): boolean => lower.includes(needle);

  if (has('set sync id') || (has('workout name') && has('exercise name'))) {
    return { adapterKind: 'gym_mentor_v2', columnMapping: {} };
  }
  if (has('xp earned') && lower[4] === 'date') {
    const isFlow = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'].includes(tabName.trim().toLowerCase());
    return { adapterKind: isFlow ? 'habit_flow' : 'habit_tracker_matrix', columnMapping: {} };
  }

  const columnMapping: Record<string, string> = {};
  const assign = (field: string, aliases: string[]): void => {
    for (const alias of aliases) {
      const idx = lower.indexOf(alias);
      if (idx >= 0) {
        columnMapping[field] = headers[idx];
        return;
      }
    }
  };
  assign('date', ['date', 'day']);
  assign('steps', ['steps', 'step count']);
  assign('goalSteps', ['goal steps', 'goal']);
  assign('distanceKm', ['distance (km)', 'distance']);
  assign('activeMinutes', ['active minutes', 'active min']);
  assign('calories', ['calories', 'kcal']);
  assign('workoutName', ['workout name', 'workout']);
  assign('exerciseName', ['exercise name', 'exercise']);
  assign('habitName', ['habit', 'habit name']);
  assign('completed', ['completed', 'done', 'status']);
  assign('taskTitle', ['title', 'task', 'task title']);
  assign('status', ['status']);
  assign('owner', ['owner']);
  assign('syncId', ['sync id', 'id']);
  assign('updatedAt', ['updated at']);
  assign('notes', ['notes', 'note']);

  return { adapterKind: 'generic_table_v1', columnMapping };
}

/**
 * Phase 2B Flagship: Unified Google Sheets & Drive Life-Folder Sync Engine.
 *
 * Supports:
 * - Auto-discovery of AI Gym Mentor (`appProperties`), Habit Tracker, Habit Flow, and custom Life folder sheets
 * - Quota-safe Drive `headRevisionId` / `modifiedTime` pre-check before `values.batchGet`
 * - Deterministic `sync_id` deduplication into SQLite (`eco_workouts`, `eco_habits`, `eco_habit_logs`, `eco_health_daily_logs`, `eco_steps_daily`, `org_tasks`)
 * - 2-way write-back via `values:batchUpdate` and safe `values:append` (never overwriting `A1000`)
 * - Non-destructive conflict surfacing (`keep_local` / `keep_remote`)
 * - 1-click Standard Sheet Template Generator + 4-Step Wizard First-5-Rows Preview
 */
export class GoogleSheetsSyncEngine {
  private static instance: GoogleSheetsSyncEngine | null = null;
  private readonly repo: EcosystemRepository;
  private readonly runtime: ConnectorRuntime;
  private readonly vault: ConnectorCredentialVault;
  private readonly fetchImpl: typeof fetch;
  private readonly lastHabitMatrixCache = new Map<string, HabitTrackerParseResult>();

  constructor(options?: {
    repo?: EcosystemRepository;
    runtime?: ConnectorRuntime;
    vault?: ConnectorCredentialVault;
    fetchImpl?: typeof fetch;
  }) {
    this.repo = options?.repo ?? EcosystemRepository.getInstance();
    this.runtime = options?.runtime ?? connectorRuntime;
    this.vault = options?.vault ?? connectorCredentialVault;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  public static getInstance(): GoogleSheetsSyncEngine {
    if (!GoogleSheetsSyncEngine.instance) {
      GoogleSheetsSyncEngine.instance = new GoogleSheetsSyncEngine();
    }
    return GoogleSheetsSyncEngine.instance;
  }

  /** Resolve OAuth access token from ConnectorCredentialVault (shared with GoogleDriveSyncService). */
  public async getAccessToken(explicitToken?: string): Promise<string> {
    if (explicitToken?.trim()) return explicitToken.trim();
    for (const vaultId of GOOGLE_VAULT_IDS) {
      const payload = await this.vault.getJsonSecret<GoogleOAuthSecretPayload>(vaultId);
      if (payload?.accessToken?.trim()) {
        return payload.accessToken.trim();
      }
      const raw = await this.vault.getCredential(vaultId);
      if (raw?.secret && !raw.secret.trim().startsWith('{')) {
        return raw.secret.trim();
      }
    }
    throw createConnectorHttpError('Google OAuth token not configured in ConnectorCredentialVault.', {
      httpStatus: 401,
    });
  }

  /** Persist Google OAuth tokens into ConnectorCredentialVault. */
  public async saveOAuthTokens(tokens: GoogleOAuthSecretPayload): Promise<void> {
    await this.vault.setJsonSecret({
      id: GOOGLE_VAULT_IDS[0],
      connectorType: 'google_sheets',
      accountLabel: tokens.accountLabel ?? 'lifeos',
      scopes: ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/spreadsheets'],
      expiresAt: tokens.expiresAt ?? null,
      payload: tokens,
    });
  }

  private async fetchJson<T>(
    url: string,
    accessToken: string,
    init?: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> }
  ): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        ...init,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          ...init?.headers,
        },
      });
    } catch (err) {
      throw createConnectorHttpError(err instanceof Error ? err.message : String(err), { isOffline: true });
    }

    if (!res.ok) {
      const bodyText = await res.text().catch((): string => '');
      throw createConnectorHttpError(`Google API error ${res.status}: ${bodyText.slice(0, 240)}`, {
        httpStatus: res.status,
        retryAfter: res.headers?.get?.('retry-after') ?? null,
      });
    }

    return (await res.json()) as T;
  }

  /**
   * Auto-discovers Gym Mentor (`appProperties`), Habit Tracker, Habit Flow, and
   * user spreadsheets inside the configured Google Drive Life folder.
   */
  public async discoverLifeFolderSheets(options?: {
    driveFolderId?: string;
    accessToken?: string;
  }): Promise<DiscoveredDriveSheet[]> {
    const token = await this.getAccessToken(options?.accessToken);
    const discovered = new Map<string, DiscoveredDriveSheet>();

    const fields = 'files(id,name,modifiedTime,headRevisionId,appProperties,mimeType)';

    // 1. Discover Gym Mentor via drive.file appProperties
    const gymQuery = encodeURIComponent(
      `appProperties has { key='app' and value='ai_gym_mentor' } and appProperties has { key='role' and value='master_log' } and trashed = false`
    );
    const gymRes = await this.fetchJson<{
      files?: Array<{
        id: string;
        name: string;
        modifiedTime?: string;
        headRevisionId?: string;
        appProperties?: Record<string, string>;
      }>;
    }>(`${DRIVE_API_BASE}/files?q=${gymQuery}&fields=${encodeURIComponent(fields)}`, token);

    for (const f of gymRes.files ?? []) {
      discovered.set(f.id, {
        spreadsheetId: f.id,
        name: f.name,
        modifiedTime: f.modifiedTime ?? null,
        headRevisionId: f.headRevisionId ?? null,
        suggestedAdapterKind: 'gym_mentor_v2',
        suggestedAppId: 'gym_mentor',
        appProperties: f.appProperties ?? {},
      });
    }

    // 2. Discover spreadsheets inside optional Drive folder (Life folder)
    if (options?.driveFolderId) {
      const folderQuery = encodeURIComponent(
        `'${options.driveFolderId}' in parents and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`
      );
      const folderRes = await this.fetchJson<{
        files?: Array<{
          id: string;
          name: string;
          modifiedTime?: string;
          headRevisionId?: string;
          appProperties?: Record<string, string>;
        }>;
      }>(`${DRIVE_API_BASE}/files?q=${folderQuery}&fields=${encodeURIComponent(fields)}`, token);

      for (const f of folderRes.files ?? []) {
        if (discovered.has(f.id)) continue;
        const lower = f.name.toLowerCase();
        let suggestedAdapterKind: EcoSheetAdapterKind = 'generic_table_v1';
        let suggestedAppId = lower.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'custom_sheet';
        if (lower.includes('gym mentor')) {
          suggestedAdapterKind = 'gym_mentor_v2';
          suggestedAppId = 'gym_mentor';
        } else if (lower.includes('habit flow') || lower.includes('habitflow')) {
          suggestedAdapterKind = 'habit_flow';
          suggestedAppId = 'habit_flow';
        } else if (lower.includes('habit')) {
          suggestedAdapterKind = 'habit_tracker_matrix';
          suggestedAppId = 'habit_tracker';
        }
        discovered.set(f.id, {
          spreadsheetId: f.id,
          name: f.name,
          modifiedTime: f.modifiedTime ?? null,
          headRevisionId: f.headRevisionId ?? null,
          suggestedAdapterKind,
          suggestedAppId,
          appProperties: f.appProperties ?? {},
        });
      }
    }

    return Array.from(discovered.values());
  }

  /**
   * 4-Step Sheet Mapping Wizard helper: reads header + first 5 data rows (`A1:Z6`)
   * and returns auto-inferred adapter kind + column mapping suggestions.
   */
  public async previewSheetFirstRows(params: {
    spreadsheetId: string;
    tabName?: string;
    accessToken?: string;
  }): Promise<SheetPreviewResult> {
    const token = await this.getAccessToken(params.accessToken);
    let tabName = params.tabName?.trim() || '';

    if (!tabName) {
      const meta = await this.fetchJson<{ sheets?: Array<{ properties?: { title?: string } }> }>(
        `${SHEETS_API_BASE}/${encodeURIComponent(params.spreadsheetId)}?fields=sheets.properties.title`,
        token
      );
      tabName = meta.sheets?.[0]?.properties?.title || 'Sheet1';
    }

    const range = encodeURIComponent(`${escapeA1Tab(tabName)}!A1:Z6`);
    const valuesRes = await this.fetchJson<{ values?: string[][] }>(
      `${SHEETS_API_BASE}/${encodeURIComponent(params.spreadsheetId)}/values/${range}`,
      token
    );
    const rows = valuesRes.values ?? [];
    const headers = rows[0] ?? [];
    const sampleRows = rows.slice(1, 6);
    const inferred = inferAdapterFromHeaders(headers, tabName);

    return {
      spreadsheetId: params.spreadsheetId,
      tabName,
      headers,
      sampleRows,
      suggestedAdapterKind: inferred.adapterKind,
      suggestedColumnMapping: inferred.columnMapping,
    };
  }

  /**
   * 1-Click Standard Sheet Template Generator: creates a clean Google Sheet with
   * canonical headers (`workouts_v2`, `habits_v1`, `daily_activity_v1`, `mobile_tasks_v1`)
   * and binds it in `eco_sheet_sync_bindings`.
   */
  public async createStandardSheetTemplate(params: {
    templateKind: StandardSheetTemplateKind;
    title?: string;
    driveFolderId?: string | null;
    departmentId?: string | null;
    accessToken?: string;
  }): Promise<CreatedSheetTemplateResult> {
    const def = STANDARD_SHEET_TEMPLATES[params.templateKind];
    const token = await this.getAccessToken(params.accessToken);
    const title = params.title?.trim() || def.defaultTitle;

    const created = await this.fetchJson<{ spreadsheetId: string; spreadsheetUrl?: string }>(SHEETS_API_BASE, token, {
      method: 'POST',
      body: JSON.stringify({
        properties: { title },
        sheets: def.tabs.map((t) => ({ properties: { title: t.title } })),
      }),
    });

    const spreadsheetId = created.spreadsheetId;

    // Write canonical header rows via values:batchUpdate
    await this.fetchJson<unknown>(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, token, {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: def.tabs.map((t) => ({
          range: `${escapeA1Tab(t.title)}!A1`,
          values: [t.headers],
        })),
      }),
    });

    // Move into target Life Drive folder if specified
    if (params.driveFolderId) {
      await this.fetchJson<unknown>(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(spreadsheetId)}?addParents=${encodeURIComponent(params.driveFolderId)}`,
        token,
        { method: 'PATCH', body: JSON.stringify({}) }
      ).catch((err: unknown): null => {
        logger.warn('[GoogleSheetsSyncEngine] Optional move to Drive folder failed:', err);
        return null;
      });
    }

    const headers: Record<string, string[]> = {};
    for (const t of def.tabs) headers[t.title] = t.headers;

    const binding = await this.repo.upsertSheetBinding({
      appId: def.appId,
      label: title,
      adapterKind: def.adapterKind,
      spreadsheetId,
      driveFolderId: params.driveFolderId ?? null,
      sheetTabName: def.tabs[0]?.title ?? null,
      departmentId: params.departmentId ?? null,
      goalId: null,
      columnMapping:
        params.templateKind === 'daily_activity_v1'
          ? {
              date: 'Date',
              steps: 'Steps',
              goalSteps: 'Goal Steps',
              distanceKm: 'Distance (km)',
              activeMinutes: 'Active Minutes',
              calories: 'Calories',
              sourceDevice: 'Source',
              syncId: 'Sync ID',
              updatedAt: 'Updated At',
            }
          : params.templateKind === 'mobile_tasks_v1'
            ? {
                date: 'Date',
                taskTitle: 'Title',
                status: 'Status',
                owner: 'Owner',
                notes: 'Notes',
                syncId: 'Sync ID',
                updatedAt: 'Updated At',
              }
            : {},
      direction: params.templateKind === 'habits_v1' ? 'two_way' : 'pull_only',
      conflictPolicy: 'ask',
      cadenceMinutes: 30,
      headRevisionId: null,
      lastSyncedAt: null,
      lastStatus: 'live',
      lastError: null,
      enabled: true,
    });

    return {
      spreadsheetId,
      title,
      templateKind: params.templateKind,
      tabNames: def.tabs.map((t) => t.title),
      headers,
      url: created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
      binding,
    };
  }

  /**
   * Sync a single `EcoSheetSyncBinding` with quota-safe `headRevisionId` pre-check,
   * circuit breaker enforcement, deterministic `sync_id` upserts, and non-destructive conflict surfacing.
   */
  public async syncBinding(
    binding: EcoSheetSyncBinding,
    options?: { force?: boolean; accessToken?: string; now?: number }
  ): Promise<SheetSyncOutcome> {
    const now = options?.now ?? Date.now();
    if (!binding.enabled && !options?.force) {
      return {
        bindingId: binding.id,
        spreadsheetId: binding.spreadsheetId,
        adapterKind: binding.adapterKind,
        skipped: true,
        skipReason: 'disabled',
        headRevisionId: binding.headRevisionId,
        recordsUpserted: 0,
        conflictsDetected: [],
        warnings: [],
        syncedAt: now,
      };
    }

    const connectorId = `google_sheets:${binding.id}`;
    const gate = this.runtime.canCall(connectorId, {
      connectorType: 'google_sheets',
      quotaCost: 2,
      isBackground: !options?.force,
      now,
    });

    if (!gate.allowed) {
      return {
        bindingId: binding.id,
        spreadsheetId: binding.spreadsheetId,
        adapterKind: binding.adapterKind,
        skipped: true,
        skipReason: 'circuit_blocked',
        headRevisionId: binding.headRevisionId,
        recordsUpserted: 0,
        conflictsDetected: [],
        warnings: [gate.reason ?? 'Circuit breaker open'],
        syncedAt: now,
      };
    }

    try {
      const token = await this.getAccessToken(options?.accessToken);

      // 1. Quota-safe Drive headRevisionId / modifiedTime pre-check
      const meta = await this.fetchJson<{ id: string; headRevisionId?: string; modifiedTime?: string }>(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(binding.spreadsheetId)}?fields=id,headRevisionId,modifiedTime`,
        token
      );
      const revisionMarker = meta.headRevisionId || meta.modifiedTime || null;
      if (!options?.force && revisionMarker && binding.headRevisionId === revisionMarker) {
        await this.repo.upsertSheetBinding({
          ...binding,
          lastSyncedAt: now,
          lastStatus: 'live',
          lastError: null,
        });
        this.runtime.recordSuccess({
          connectorId,
          connectorType: 'google_sheets',
          label: binding.label,
          entityKey: 'revision_check',
          data: { revisionMarker, skipped: true },
          quotaCost: 1,
          now,
        });
        return {
          bindingId: binding.id,
          spreadsheetId: binding.spreadsheetId,
          adapterKind: binding.adapterKind,
          skipped: true,
          skipReason: 'unchanged_revision',
          headRevisionId: revisionMarker,
          recordsUpserted: 0,
          conflictsDetected: [],
          warnings: [],
          syncedAt: now,
        };
      }

      // 2. Fetch required ranges in a single batchGet
      const ranges = this.buildRangesForBinding(binding);
      const rangeQuery = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
      const batch = await this.fetchJson<{
        valueRanges?: Array<{ range?: string; values?: string[][] }>;
      }>(`${SHEETS_API_BASE}/${encodeURIComponent(binding.spreadsheetId)}/values:batchGet?${rangeQuery}`, token);

      const rangeList = batch.valueRanges ?? [];
      const { recordsUpserted, conflictsDetected, warnings } = await this.applyBindingPayload(
        binding,
        ranges,
        rangeList,
        now
      );

      if (conflictsDetected.length > 0) {
        await this.appendConflicts(conflictsDetected);
      }

      await this.repo.upsertSheetBinding({
        ...binding,
        headRevisionId: revisionMarker,
        lastSyncedAt: now,
        lastStatus: 'live',
        lastError: null,
      });

      this.runtime.recordSuccess({
        connectorId,
        connectorType: 'google_sheets',
        label: binding.label,
        entityKey: 'sync_summary',
        data: { revisionMarker, recordsUpserted, conflictsCount: conflictsDetected.length },
        quotaCost: 2,
        recordCount: recordsUpserted,
        now,
      });

      return {
        bindingId: binding.id,
        spreadsheetId: binding.spreadsheetId,
        adapterKind: binding.adapterKind,
        skipped: false,
        headRevisionId: revisionMarker,
        recordsUpserted,
        conflictsDetected,
        warnings,
        syncedAt: now,
      };
    } catch (err) {
      const state = this.runtime.recordFailure({
        connectorId,
        connectorType: 'google_sheets',
        label: binding.label,
        error: err,
        quotaCost: 1,
        now,
      });
      const message = err instanceof Error ? err.message : String(err);
      await this.repo.upsertSheetBinding({
        ...binding,
        lastStatus: state.circuitState === 'AUTH_REQUIRED' ? 'auth_required' : 'degraded',
        lastError: message,
      });
      throw err;
    }
  }

  private buildRangesForBinding(binding: EcoSheetSyncBinding): string[] {
    switch (binding.adapterKind) {
      case 'gym_mentor_v2':
        return GYM_MENTOR_TABS.map((t) => `${escapeA1Tab(t)}!A:Z`);
      case 'habit_flow':
        return HABIT_FLOW_TABS.map((t) => `${escapeA1Tab(t)}!A:ZZ`);
      case 'habit_tracker_matrix': {
        const tab = binding.sheetTabName?.trim() || 'Daily Habits';
        return [`${escapeA1Tab(tab)}!A:ZZ`];
      }
      case 'generic_table_v1': {
        const tab = binding.sheetTabName?.trim() || 'Sheet1';
        return [`${escapeA1Tab(tab)}!A:Z`];
      }
    }
  }

  private async applyBindingPayload(
    binding: EcoSheetSyncBinding,
    requestedRanges: string[],
    valueRanges: Array<{ range?: string; values?: string[][] }>,
    now: number
  ): Promise<{ recordsUpserted: number; conflictsDetected: SheetSyncConflict[]; warnings: string[] }> {
    let recordsUpserted = 0;
    const conflictsDetected: SheetSyncConflict[] = [];
    const warnings: string[] = [];

    if (binding.adapterKind === 'gym_mentor_v2') {
      const tabs: Partial<Record<GymMentorTabName, string[][]>> = {};
      GYM_MENTOR_TABS.forEach((tabName, idx) => {
        const vals = valueRanges[idx]?.values;
        if (vals && vals.length > 0) tabs[tabName] = vals;
      });
      const parsed = parseGymMentorV2Tabs(tabs, `sheet:${binding.appId}`);
      warnings.push(...parsed.warnings);

      for (const workout of [...parsed.workouts, ...parsed.cardio]) {
        await this.repo.upsertWorkout(workout);
        recordsUpserted += 1;
      }
      for (const patch of parsed.dailyHealthPatches) {
        await this.repo.upsertHealthDailyLog(patch);
        recordsUpserted += 1;
      }
      this.runtime.recordSuccess({
        connectorId: `google_sheets:${binding.id}`,
        connectorType: 'google_sheets',
        label: binding.label,
        entityKey: 'gym_mentor_aux',
        data: {
          bodyMeasurements: parsed.bodyMeasurements,
          bodyTargets: parsed.bodyTargets,
          workoutRoutines: parsed.workoutRoutines,
          customExercises: parsed.customExercises,
          profileSettings: parsed.profileSettings,
        },
        quotaCost: 0,
        now,
      });
      return { recordsUpserted, conflictsDetected, warnings };
    }

    if (binding.adapterKind === 'habit_tracker_matrix') {
      const tabName = binding.sheetTabName?.trim() || 'Daily Habits';
      const matrix = valueRanges[0]?.values ?? [];
      const parsed = parseHabitTrackerSheet(matrix, {
        tabName,
        externalSheetId: binding.spreadsheetId,
        departmentId: binding.departmentId,
        appId: binding.appId,
        source: `sheet:${binding.appId}`,
        nowMs: now,
      });
      this.lastHabitMatrixCache.set(binding.id, parsed);

      for (const habit of parsed.habits) {
        await this.repo.upsertHabit(habit);
        recordsUpserted += 1;
      }

      const existingLogs = await this.repo.listHabitLogs();
      const existingByKey = new Map<string, (typeof existingLogs)[number]>();
      for (const log of existingLogs) {
        existingByKey.set(`${log.habitId}:${log.dateKey}`, log);
      }

      for (const remoteLog of parsed.logs) {
        const local = existingByKey.get(`${remoteLog.habitId}:${remoteLog.dateKey}`);
        const localModifiedSinceLastSync =
          local !== undefined &&
          local.source !== remoteLog.source &&
          local.completed !== remoteLog.completed &&
          (binding.lastSyncedAt === null || local.updatedAt >= binding.lastSyncedAt);

        if (localModifiedSinceLastSync && binding.conflictPolicy === 'ask') {
          conflictsDetected.push({
            id: `conf_${crypto.randomUUID().slice(0, 10)}`,
            bindingId: binding.id,
            entityType: 'habit_log',
            syncId: remoteLog.syncId,
            label: `${remoteLog.habitId} (${remoteLog.dateKey})`,
            localValue: {
              habitId: local.habitId,
              dateKey: local.dateKey,
              completed: local.completed,
              source: local.source,
              updatedAt: local.updatedAt,
            },
            remoteValue: {
              habitId: remoteLog.habitId,
              dateKey: remoteLog.dateKey,
              completed: remoteLog.completed,
              source: remoteLog.source,
              updatedAt: remoteLog.updatedAt,
            },
            detectedAt: now,
            resolution: 'pending',
          });
          continue;
        }
        if (localModifiedSinceLastSync && binding.conflictPolicy === 'pc_wins') {
          continue;
        }

        await this.repo.upsertHabitLog(remoteLog);
        recordsUpserted += 1;
      }
      return { recordsUpserted, conflictsDetected, warnings };
    }

    if (binding.adapterKind === 'habit_flow') {
      const tabs: Partial<Record<HabitFlowTabName, string[][]>> = {};
      HABIT_FLOW_TABS.forEach((tabName, idx) => {
        const vals = valueRanges[idx]?.values;
        if (vals && vals.length > 0) tabs[tabName] = vals;
      });
      const parsed = parseHabitFlowTabs(tabs, {
        externalSheetId: binding.spreadsheetId,
        departmentId: binding.departmentId,
        source: `sheet:${binding.appId}`,
        nowMs: now,
      });

      for (const habit of parsed.habits) {
        await this.repo.upsertHabit(habit);
        recordsUpserted += 1;
      }
      for (const log of parsed.logs) {
        await this.repo.upsertHabitLog(log);
        recordsUpserted += 1;
      }
      for (const mood of parsed.moodLogs) {
        await this.repo.upsertHealthDailyLog(mood);
        recordsUpserted += 1;
      }
      return { recordsUpserted, conflictsDetected, warnings };
    }

    // generic_table_v1
    const matrix = valueRanges[0]?.values ?? [];
    const targetKind = binding.columnMapping.__targetKind as GenericTableTargetKind | undefined;
    const parsed = parseGenericSheetTable(matrix, binding, {
      targetKind,
      source: `sheet:${binding.appId}`,
      nowMs: now,
    });

    for (const step of parsed.steps) {
      await this.repo.upsertStepsDaily(step);
      recordsUpserted += 1;
    }
    for (const workout of parsed.workouts) {
      await this.repo.upsertWorkout(workout);
      recordsUpserted += 1;
    }
    for (const hlog of parsed.habitLogs) {
      await this.repo.upsertHabitLog(hlog);
      recordsUpserted += 1;
    }
    if (parsed.tasks.length > 0) {
      const db = await this.repo.getDriver();
      for (const task of parsed.tasks) {
        try {
          db.prepare(
            `INSERT OR IGNORE INTO org_tasks
             (id, title, description, priority, status, due_date, scheduled_for_today,
              depends_on_task_ids, deliverables, created_at, updated_at, completion_history_known)
             VALUES (?, ?, ?, 'normal', ?, ?, 0, '[]', '[]', ?, ?, 1)`
          ).run(task.syncId, task.title, task.notes, task.status, task.dateKey || null, now, now);
          recordsUpserted += 1;
        } catch {
          warnings.push(`Skipped task "${task.title}" because org_tasks table is unavailable.`);
        }
      }
    }
    if (parsed.metrics.length > 0) {
      this.runtime.recordSuccess({
        connectorId: `google_sheets:${binding.id}`,
        connectorType: 'google_sheets',
        label: binding.label,
        entityKey: requestedRanges[0] ?? 'generic_metrics',
        data: parsed.metrics,
        quotaCost: 0,
        now,
      });
      recordsUpserted += parsed.metrics.length;
    }

    return { recordsUpserted, conflictsDetected, warnings };
  }

  /**
   * 2-Way Write-Back for Habit Tracker / Habit Flow sheets.
   * Uses `values:batchUpdate` for existing date rows and safe `values:append`
   * (`insertDataOption=INSERT_ROWS`) for new date rows — NEVER touching hardcoded `A1000`.
   */
  public async writeBackHabitUpdates(params: {
    binding: EcoSheetSyncBinding;
    updates: HabitCellWriteRequest[];
    parsedMatrix?: HabitTrackerParseResult;
    accessToken?: string;
  }): Promise<SheetWriteBackResult> {
    if (params.binding.direction !== 'two_way') {
      throw new Error(`Sheet binding "${params.binding.label}" is configured as pull_only.`);
    }

    const token = await this.getAccessToken(params.accessToken);
    const tabName = params.binding.sheetTabName?.trim() || 'Daily Habits';
    let parsed = params.parsedMatrix ?? this.lastHabitMatrixCache.get(params.binding.id);

    if (!parsed) {
      const range = encodeURIComponent(`${escapeA1Tab(tabName)}!A:ZZ`);
      const res = await this.fetchJson<{ values?: string[][] }>(
        `${SHEETS_API_BASE}/${encodeURIComponent(params.binding.spreadsheetId)}/values/${range}`,
        token
      );
      parsed = parseHabitTrackerSheet(res.values ?? [], {
        tabName,
        externalSheetId: params.binding.spreadsheetId,
        appId: params.binding.appId,
      });
      this.lastHabitMatrixCache.set(params.binding.id, parsed);
    }

    const plan = serializeHabitCellUpdates(tabName, parsed, params.updates);

    if (plan.batchUpdates.length > 0) {
      await this.fetchJson<unknown>(
        `${SHEETS_API_BASE}/${encodeURIComponent(params.binding.spreadsheetId)}/values:batchUpdate`,
        token,
        {
          method: 'POST',
          body: JSON.stringify({
            valueInputOption: 'USER_ENTERED',
            data: plan.batchUpdates,
          }),
        }
      );
    }

    for (const appendReq of plan.appendRows) {
      await this.fetchJson<unknown>(
        `${SHEETS_API_BASE}/${encodeURIComponent(params.binding.spreadsheetId)}/values/${encodeURIComponent(appendReq.range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
        token,
        {
          method: 'POST',
          body: JSON.stringify({ values: appendReq.values }),
        }
      );
    }

    return {
      bindingId: params.binding.id,
      spreadsheetId: params.binding.spreadsheetId,
      updatedCellsCount: plan.batchUpdates.length,
      appendedRowsCount: plan.appendRows.length,
      unmatchedHabits: plan.unmatchedHabits,
    };
  }

  /** Safe row append helper for generic tables (`insertDataOption=INSERT_ROWS`). */
  public async appendRowsSafely(params: {
    spreadsheetId: string;
    tabName: string;
    rows: string[][];
    accessToken?: string;
  }): Promise<{ appendedRows: number }> {
    if (params.rows.length === 0) return { appendedRows: 0 };
    const token = await this.getAccessToken(params.accessToken);
    const range = `${escapeA1Tab(params.tabName)}!A:Z`;
    await this.fetchJson<unknown>(
      `${SHEETS_API_BASE}/${encodeURIComponent(params.spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ values: params.rows }),
      }
    );
    return { appendedRows: params.rows.length };
  }

  /** Sync all enabled sheet bindings sequentially (quota-safe). */
  public async syncAllEnabled(options?: { force?: boolean; accessToken?: string }): Promise<SheetSyncOutcome[]> {
    const bindings = await this.repo.listSheetBindings();
    const results: SheetSyncOutcome[] = [];
    for (const binding of bindings) {
      if (!binding.enabled && !options?.force) continue;
      try {
        results.push(await this.syncBinding(binding, options));
      } catch (err) {
        results.push({
          bindingId: binding.id,
          spreadsheetId: binding.spreadsheetId,
          adapterKind: binding.adapterKind,
          skipped: true,
          skipReason: 'circuit_blocked',
          headRevisionId: binding.headRevisionId,
          recordsUpserted: 0,
          conflictsDetected: [],
          warnings: [err instanceof Error ? err.message : String(err)],
          syncedAt: Date.now(),
        });
      }
    }
    return results;
  }

  // ─── Non-Destructive Conflict Queue (`keep_local` / `keep_remote`) ──────────

  private async ensureOrgStateTable(): Promise<void> {
    const db = await this.repo.getDriver();
    db.exec(`
      CREATE TABLE IF NOT EXISTS org_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  public async listConflicts(bindingId?: string): Promise<SheetSyncConflict[]> {
    await this.ensureOrgStateTable();
    const db = await this.repo.getDriver();
    const row = db.prepare('SELECT value FROM org_state WHERE key = ?').get(SHEET_CONFLICTS_STATE_KEY) as
      | { value: string }
      | undefined;
    if (!row?.value) return [];
    try {
      const parsed = JSON.parse(row.value) as SheetSyncConflict[];
      const all = Array.isArray(parsed) ? parsed : [];
      return bindingId ? all.filter((c) => c.bindingId === bindingId) : all;
    } catch {
      return [];
    }
  }

  private async saveConflicts(conflicts: SheetSyncConflict[]): Promise<void> {
    await this.ensureOrgStateTable();
    const db = await this.repo.getDriver();
    const now = Date.now();
    db.prepare(
      `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(SHEET_CONFLICTS_STATE_KEY, JSON.stringify(conflicts), now);
  }

  private async appendConflicts(newConflicts: SheetSyncConflict[]): Promise<void> {
    const existing = await this.listConflicts();
    const byKey = new Map<string, SheetSyncConflict>();
    for (const c of existing) byKey.set(`${c.bindingId}:${c.syncId}`, c);
    for (const c of newConflicts) byKey.set(`${c.bindingId}:${c.syncId}`, c);
    await this.saveConflicts(Array.from(byKey.values()));
  }

  /**
   * Resolve a pending conflict without silent data loss:
   * - `keep_remote`: applies the remote sheet value into SQLite.
   * - `keep_local`: preserves SQLite and optionally writes back to Google Sheet when `two_way`.
   */
  public async resolveConflict(
    conflictId: string,
    resolution: 'keep_local' | 'keep_remote',
    options?: { writeBackIfLocal?: boolean; accessToken?: string }
  ): Promise<SheetSyncConflict | null> {
    const conflicts = await this.listConflicts();
    const target = conflicts.find((c) => c.id === conflictId);
    if (!target) return null;

    if (resolution === 'keep_remote' && target.entityType === 'habit_log') {
      const rv = target.remoteValue;
      await this.repo.upsertHabitLog({
        habitId: String(rv.habitId),
        dateKey: String(rv.dateKey),
        completed: Boolean(rv.completed),
        value: rv.completed ? 1 : 0,
        unit: null,
        notes: null,
        source: String(rv.source ?? 'sheet_resolved'),
        syncId: target.syncId,
        updatedAt: Date.now(),
      });
    } else if (resolution === 'keep_local' && target.entityType === 'habit_log' && options?.writeBackIfLocal) {
      const bindings = await this.repo.listSheetBindings();
      const binding = bindings.find((b) => b.id === target.bindingId);
      if (binding && binding.direction === 'two_way') {
        const lv = target.localValue;
        await this.writeBackHabitUpdates({
          binding,
          updates: [
            {
              habitId: String(lv.habitId),
              dateKey: String(lv.dateKey),
              completed: Boolean(lv.completed),
            },
          ],
          accessToken: options.accessToken,
        });
      }
    }

    target.resolution = resolution;
    await this.saveConflicts(conflicts);
    return target;
  }
}

export const googleSheetsSyncEngine = GoogleSheetsSyncEngine.getInstance();
