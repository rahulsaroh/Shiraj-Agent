/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  applyDashboardCommand,
  createDefaultDashboardLayout,
  reconcileDashboardLayout,
} from '@renderer/pages/organization/dashboards/dashboardEditEngine';
import {
  buildHabitsDashboardSummary,
  compareSocialChannels,
  ingestFreelanceMessages,
  parseGymMentorSheetValues,
  reconcileSyncRecords,
  resolveAllowedAppLaunch,
} from '@renderer/pages/organization/dashboards/phaseAdapters';
import {
  SANITIZED_FREELANCE_FIXTURE,
  SANITIZED_HABITS_FIXTURE,
  SANITIZED_SOCIAL_FIXTURE,
  SANITIZED_SYNC_LOCAL_FIXTURE,
  SANITIZED_SYNC_REMOTE_FIXTURE,
} from '@renderer/pages/organization/dashboards/phaseFixtures';

describe('Phase 2 · Live Gym Sheet parser & Habits summary', () => {
  it('parses canonical SyncSchemaV2 Workouts_Log rows and rejects missing headers', () => {
    const valid = parseGymMentorSheetValues([
      [
        'Date',
        'Start Time',
        'Workout Name',
        'Duration (min)',
        'Exercise Name',
        'Set #',
        'Weight',
        'Unit',
        'Reps',
        'Is PR',
        'Workout Sync ID',
        'Set Sync ID',
      ],
      ['2026-12-22', '07:00', 'Push B', '50', 'Bench Press', '1', '85', 'kg', '6', 'true', 'w-push-b', 's-900'],
    ]);
    expect(valid.error).toBeUndefined();
    expect(valid.rows).toHaveLength(1);
    expect(valid.rows[0].isPr).toBe(true);
    expect(valid.rows[0].weight).toBe(85);

    const invalid = parseGymMentorSheetValues([
      ['ColA', 'ColB'],
      ['1', '2'],
    ]);
    expect(invalid.rows).toHaveLength(0);
    expect(invalid.error).toContain('Missing expected SyncSchemaV2 headers');
  });

  it('derives Habits grid, today ring %, and weekly totals from one source', () => {
    const summary = buildHabitsDashboardSummary(SANITIZED_HABITS_FIXTURE, '2026-12-22');
    expect(summary.rows).toHaveLength(4);
    expect(summary.todayCompleted).toBe(3);
    expect(summary.todayTotal).toBe(4);
    expect(summary.todayPercent).toBe(75);
    expect(summary.weeklyTotals).toHaveLength(7);
  });
});

describe('Phase 3 · Allowlisted app launcher & sync reconciliation', () => {
  it('enforces allowlist, project scope, action validation, and missing-app state', () => {
    const unregistered = resolveAllowedAppLaunch({
      projectId: 'proj-gym',
      projectName: 'Physical & Gym Coaching',
      appId: 'cmd.exe',
      action: 'open',
      source: 'department_head',
    });
    expect(unregistered.ok).toBe(false);
    expect(unregistered.code).toBe('unregistered_app');

    const wrongScope = resolveAllowedAppLaunch({
      projectId: 'proj-habits',
      projectName: 'Habits & Daily OS',
      appId: 'ai_gym_mentor',
      action: 'open',
      source: 'button',
    });
    expect(wrongScope.ok).toBe(false);
    expect(wrongScope.code).toBe('scope_mismatch');

    const missing = resolveAllowedAppLaunch({
      projectId: 'proj-gym',
      projectName: 'Physical & Gym Coaching',
      appId: 'ai_gym_mentor',
      action: 'start_workout',
      source: 'department_head',
    });
    expect(missing.ok).toBe(false);
    expect(missing.code).toBe('missing_app');

    const installed = resolveAllowedAppLaunch(
      {
        projectId: 'proj-gym',
        projectName: 'Physical & Gym Coaching',
        appId: 'ai_gym_mentor',
        action: 'start_workout',
        source: 'button',
      },
      [
        {
          appId: 'ai_gym_mentor',
          displayName: 'Gym Mentor',
          projectKeywords: ['gym'],
          platform: 'windows',
          executableHint: 'ai_gym_mentor.exe',
          installed: true,
          supportedActions: ['open', 'start_workout'],
        },
      ]
    );
    expect(installed.ok).toBe(true);
    expect(installed.code).toBe('launched');
  });

  it('merges non-conflicting records and surfaces concurrent edit conflicts explicitly', () => {
    const result = reconcileSyncRecords(SANITIZED_SYNC_LOCAL_FIXTURE, SANITIZED_SYNC_REMOTE_FIXTURE);
    expect(result.addedFromRemote).toBe(1);
    expect(result.merged).toHaveLength(3);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0].syncId).toBe('w-2026-12-21-upper');
    expect(result.conflicts[0].resolution).toBe('pending');
  });
});

describe('Phase 4 · Social analytics comparison', () => {
  it('compares channels over equal windows without double counting and tracks missing metrics', () => {
    const dup = [...SANITIZED_SOCIAL_FIXTURE, SANITIZED_SOCIAL_FIXTURE[0]];
    const cmp = compareSocialChannels(dup, 30, 'views');
    expect(cmp.totals.channelsCount).toBe(2);
    expect(cmp.ranked[0].channelName).toBe('Dev Builds Lab');
    expect(cmp.ranked[0].rank).toBe(1);

    const partial = compareSocialChannels([{ ...SANITIZED_SOCIAL_FIXTURE[0], watchHours: null }], 30, 'views');
    expect(partial.ranked[0].missingMetrics).toEqual(['watchHours']);
  });
});

describe('Phase 5 · Freelancing inbox deduplication', () => {
  it('does not create duplicate notifications when reprocessing messages', () => {
    const first = ingestFreelanceMessages([], SANITIZED_FREELANCE_FIXTURE);
    const second = ingestFreelanceMessages(first.items, SANITIZED_FREELANCE_FIXTURE);
    expect(first.addedCount).toBe(3);
    expect(second.addedCount).toBe(0);
    expect(second.items).toHaveLength(3);
  });
});

describe('Phase 6 · Structured department-head dashboard editor', () => {
  it('applies authorized layout edits, rejects unauthorized viewers, and reconciles unknown panels', () => {
    const base = createDefaultDashboardLayout('proj-gym', 'personal');
    const unauthorized = applyDashboardCommand(
      base,
      { type: 'set_chart_range', range: '7d' },
      { actor: 'department_head', canEdit: false }
    );
    expect(unauthorized.ok).toBe(false);
    expect(unauthorized.historyEntry.applied).toBe(false);

    const ranged = applyDashboardCommand(
      base,
      { type: 'set_chart_range', range: '7d' },
      { actor: 'department_head', canEdit: true }
    );
    expect(ranged.ok).toBe(true);
    expect(ranged.layout.chartRange).toBe('7d');

    const hidden = applyDashboardCommand(
      ranged.layout,
      { type: 'toggle_section', panelId: 'cost', visible: false },
      { actor: 'user', canEdit: true }
    );
    expect(hidden.layout.hiddenPanels).toContain('cost');

    const reconciled = reconcileDashboardLayout({
      ...hidden.layout,
      panelOrder: ['cost', 'deleted_panel' as never],
    });
    expect(reconciled.panelOrder).toContain('connections');
    expect(reconciled.panelOrder).not.toContain('deleted_panel');
  });
});
