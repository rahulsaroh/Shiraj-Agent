/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';
import { ConnectorCredentialVault } from '@/process/services/connectors/connectorCredentialVault';
import { ConnectorRuntime } from '@/process/services/connectors/connectorRuntime';
import { GoogleSheetsSyncEngine } from '@/process/services/connectors/googleSheetsSyncEngine';
import { EcosystemRepository } from '@/process/services/ecosystem/ecosystemRepository';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('GoogleSheetsSyncEngine (Phase 2B)', () => {
  let db: ISqliteDriver;
  let repo: EcosystemRepository;
  let runtime: ConnectorRuntime;
  let vault: ConnectorCredentialVault;

  beforeEach(async () => {
    db = createInMemoryTestDb();
    repo = new EcosystemRepository(db);
    runtime = new ConnectorRuntime({ driver: db });
    vault = new ConnectorCredentialVault({ driver: db });
    await vault.setJsonSecret({
      id: 'google_drive:lifeos',
      connectorType: 'google_sheets',
      accountLabel: 'test-user',
      payload: { accessToken: 'test-oauth-token', refreshToken: 'test-refresh' },
    });
  });

  afterEach(() => {
    db.close();
  });

  it('skips spreadsheets.values.batchGet when Drive headRevisionId is unchanged', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const url = String(input);
      if (url.includes('/drive/v3/files/sheet-rev-1')) {
        return jsonResponse({ id: 'sheet-rev-1', headRevisionId: 'rev-42', modifiedTime: '2026-12-25T08:00:00Z' });
      }
      throw new Error(`Unexpected batchGet fetch: ${url}`);
    });

    const engine = new GoogleSheetsSyncEngine({
      repo,
      runtime,
      vault,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const binding = await repo.upsertSheetBinding({
      appId: 'gym_mentor',
      label: 'Gym Mentor Data',
      adapterKind: 'gym_mentor_v2',
      spreadsheetId: 'sheet-rev-1',
      driveFolderId: null,
      sheetTabName: null,
      departmentId: 'dept-life',
      goalId: null,
      columnMapping: {},
      direction: 'pull_only',
      conflictPolicy: 'sheet_wins',
      cadenceMinutes: 30,
      headRevisionId: 'rev-42',
      lastSyncedAt: Date.now() - 60_000,
      lastStatus: 'live',
      lastError: null,
      enabled: true,
    });

    const outcome = await engine.syncBinding(binding);
    expect(outcome.skipped).toBe(true);
    expect(outcome.skipReason).toBe('unchanged_revision');
    expect(outcome.headRevisionId).toBe('rev-42');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('auto-discovers Gym Mentor appProperties and syncs Gym Mentor SyncSchemaV2 tabs idempotently', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const url = String(input);
      if (url.includes('/drive/v3/files?q=')) {
        return jsonResponse({
          files: [
            {
              id: 'gm-sheet-1',
              name: 'Gym Mentor Data',
              headRevisionId: 'rev-100',
              modifiedTime: '2026-12-25T07:00:00Z',
              appProperties: { app: 'ai_gym_mentor', role: 'master_log' },
            },
          ],
        });
      }
      if (url.includes('/drive/v3/files/gm-sheet-1')) {
        return jsonResponse({ id: 'gm-sheet-1', headRevisionId: 'rev-100' });
      }
      if (url.includes('/values:batchGet')) {
        return jsonResponse({
          valueRanges: [
            {
              range: "'Workouts_Log'!A:Z",
              values: [
                [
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
                [
                  '2026-12-25',
                  '07:00',
                  'Push Day',
                  '50',
                  'Bench Press',
                  '1',
                  'working',
                  '85',
                  'kg',
                  '8',
                  '8.5',
                  '1.5',
                  'TRUE',
                  'Felt strong',
                  '',
                  'wk-2026-12-25-push',
                  'set-2026-12-25-bench-1',
                  'bench_press',
                  '2026-12-25T07:50:00Z',
                ],
              ],
            },
            {
              range: "'Cardio_Log'!A:Z",
              values: [
                [
                  'Date',
                  'Name',
                  'Cardio Type',
                  'Duration (min)',
                  'Distance (km)',
                  'Calories',
                  'Avg HR',
                  'Peak HR',
                  'Notes',
                  'Cardio Sync ID',
                  'Updated At',
                ],
                [
                  '2026-12-25',
                  'Incline Walk',
                  'Treadmill',
                  '20',
                  '2.1',
                  '180',
                  '132',
                  '145',
                  '',
                  'cardio-1',
                  '2026-12-25T08:10:00Z',
                ],
              ],
            },
            {
              range: "'Body_Measurements'!A:Z",
              values: [
                ['Date', 'Weight', 'Body Fat %', 'Measurement Sync ID', 'Updated At'],
                ['2026-12-25', '74.5', '14.2', 'bm-1', '2026-12-25T06:30:00Z'],
              ],
            },
          ],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const engine = new GoogleSheetsSyncEngine({
      repo,
      runtime,
      vault,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const discovered = await engine.discoverLifeFolderSheets();
    expect(discovered).toHaveLength(1);
    expect(discovered[0].suggestedAdapterKind).toBe('gym_mentor_v2');

    const binding = await repo.upsertSheetBinding({
      appId: 'gym_mentor',
      label: 'Gym Mentor Data',
      adapterKind: 'gym_mentor_v2',
      spreadsheetId: 'gm-sheet-1',
      driveFolderId: null,
      sheetTabName: null,
      departmentId: 'dept-life',
      goalId: null,
      columnMapping: {},
      direction: 'pull_only',
      conflictPolicy: 'sheet_wins',
      cadenceMinutes: 30,
      headRevisionId: null,
      lastSyncedAt: null,
      lastStatus: 'unconnected',
      lastError: null,
      enabled: true,
    });

    const outcome = await engine.syncBinding(binding);
    expect(outcome.skipped).toBe(false);
    expect(outcome.recordsUpserted).toBe(3); // 1 strength set + 1 cardio + 1 health daily patch

    const workouts = await repo.listWorkouts('2026-12-25', '2026-12-25');
    expect(workouts).toHaveLength(2);
    expect(workouts.find((w) => w.syncId === 'set-2026-12-25-bench-1')?.isPr).toBe(true);

    const health = await repo.getHealthDailyLog('2026-12-25');
    expect(health?.exerciseMinutes).toBe(70); // 50 strength + 20 cardio
  });

  it('supports Habit Tracker dual-layout, non-destructive conflict surfacing, and 2-way write-back without A1000 bug', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];

    // Build a V2 Row-16 matrix with UUID in Row 15 and data starting Row 16
    const v2Matrix: string[][] = Array.from({ length: 17 }, () => Array.from({ length: 8 }, () => ''));
    v2Matrix[0] = ['Year', 'Month', 'Week', 'Day', 'Date', 'XP Earned', 'Meditation', 'Deep Work'];
    v2Matrix[2] = ['', '', '', '', '', '', 'Daily', 'Daily'];
    v2Matrix[4] = ['', '', '', '', '', '', 'Mind', 'Work'];
    v2Matrix[14] = [
      '',
      '',
      '',
      '',
      '',
      '',
      '11111111-2222-3333-4444-555555555555',
      '66666666-7777-8888-9999-aaaaaaaaaaaa',
    ];
    v2Matrix[15] = ['2026', 'Dec', 'W52', 'Fri', '2026-12-25', '10', 'FALSE', 'TRUE'];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined });

      if (url.includes('/drive/v3/files/ht-sheet-1')) {
        return jsonResponse({ id: 'ht-sheet-1', headRevisionId: 'rev-ht-2' });
      }
      if (url.includes('/values:batchGet')) {
        return jsonResponse({ valueRanges: [{ range: "'Daily Habits'!A:ZZ", values: v2Matrix }] });
      }
      if (url.includes('/values:batchUpdate') || url.includes(':append')) {
        return jsonResponse({ ok: true });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const engine = new GoogleSheetsSyncEngine({
      repo,
      runtime,
      vault,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const binding = await repo.upsertSheetBinding({
      appId: 'habit_tracker',
      label: 'HabitTracker.gsheet',
      adapterKind: 'habit_tracker_matrix',
      spreadsheetId: 'ht-sheet-1',
      driveFolderId: 'folder-life',
      sheetTabName: 'Daily Habits',
      departmentId: 'dept-life',
      goalId: null,
      columnMapping: {},
      direction: 'two_way',
      conflictPolicy: 'ask',
      cadenceMinutes: 30,
      headRevisionId: 'rev-ht-1',
      lastSyncedAt: 1_000,
      lastStatus: 'live',
      lastError: null,
      enabled: true,
    });

    // Seed a local PC edit (completed = true) that conflicts with sheet FALSE for Meditation
    await repo.upsertHabit({
      id: '11111111-2222-3333-4444-555555555555',
      departmentId: 'dept-life',
      projectId: null,
      goalId: null,
      appId: 'habit_tracker',
      externalSheetId: 'ht-sheet-1',
      name: 'Meditation',
      category: 'Mind',
      cadence: 'daily',
      targetValue: null,
      targetUnit: null,
      targetPerWeek: 7,
      active: true,
      colorToken: null,
    });
    await repo.upsertHabitLog({
      habitId: '11111111-2222-3333-4444-555555555555',
      dateKey: '2026-12-25',
      completed: true,
      value: 1,
      unit: null,
      notes: 'Logged via Jarvis on PC',
      source: 'aionui',
      updatedAt: 2_000,
    });

    const syncOutcome = await engine.syncBinding(binding, { now: 3_000 });
    expect(syncOutcome.conflictsDetected).toHaveLength(1);
    expect(syncOutcome.conflictsDetected[0].resolution).toBe('pending');

    // Local SQLite value MUST NOT be silently overwritten!
    const localAfterSync = (await repo.listHabitLogs({ habitId: '11111111-2222-3333-4444-555555555555' }))[0];
    expect(localAfterSync.completed).toBe(true);

    // Resolve keeping local + trigger 2-way write-back
    const resolved = await engine.resolveConflict(syncOutcome.conflictsDetected[0].id, 'keep_local', {
      writeBackIfLocal: true,
    });
    expect(resolved?.resolution).toBe('keep_local');

    // Also write back one existing date row + one brand new date row
    const writeRes = await engine.writeBackHabitUpdates({
      binding,
      updates: [
        { habitId: '11111111-2222-3333-4444-555555555555', dateKey: '2026-12-25', completed: true },
        { habitId: '11111111-2222-3333-4444-555555555555', dateKey: '2026-12-26', completed: true },
      ],
    });
    expect(writeRes.updatedCellsCount).toBe(1);
    expect(writeRes.appendedRowsCount).toBe(1);

    const appendCall = calls.find((c) => c.url.includes(':append'));
    expect(appendCall).toBeDefined();
    expect(appendCall?.url).toContain('insertDataOption=INSERT_ROWS');
    expect(appendCall?.url).not.toContain('A1000');
  });

  it('generates standard sheet templates and previews first 5 rows for the 4-Step Wizard', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (url === 'https://sheets.googleapis.com/v4/spreadsheets' && init?.method === 'POST') {
        return jsonResponse({
          spreadsheetId: 'tpl-sheet-99',
          spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/tpl-sheet-99/edit',
        });
      }
      if (url.includes('/values:batchUpdate')) {
        return jsonResponse({ totalUpdatedCells: 9 });
      }
      if (url.includes('/values/') && url.includes('A1%3AZ6')) {
        return jsonResponse({
          values: [
            ['Date', 'Steps', 'Goal Steps', 'Distance (km)', 'Active Minutes', 'Calories'],
            ['2026-12-24', '8900', '8000', '6.4', '45', '320'],
            ['2026-12-25', '10420', '8000', '7.5', '58', '410'],
          ],
        });
      }
      return jsonResponse({ ok: true });
    });

    const engine = new GoogleSheetsSyncEngine({
      repo,
      runtime,
      vault,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const tpl = await engine.createStandardSheetTemplate({
      templateKind: 'daily_activity_v1',
      driveFolderId: 'life-folder-1',
    });
    expect(tpl.spreadsheetId).toBe('tpl-sheet-99');
    expect(tpl.tabNames).toEqual(['Steps_Log']);
    expect(tpl.binding.adapterKind).toBe('generic_table_v1');

    const preview = await engine.previewSheetFirstRows({
      spreadsheetId: 'tpl-sheet-99',
      tabName: 'Steps_Log',
    });
    expect(preview.headers).toContain('Steps');
    expect(preview.sampleRows).toHaveLength(2);
    expect(preview.suggestedColumnMapping.steps).toBe('Steps');
  });
});
