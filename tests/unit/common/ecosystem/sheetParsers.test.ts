/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  columnIndexToA1,
  normalizeSheetDateKey,
  parseGenericSheetTable,
  parseGymMentorV2Tabs,
  parseHabitFlowTabs,
  parseHabitTrackerSheet,
  serializeHabitCellUpdates,
} from '@/common/ecosystem';

describe('sheetParsers — date & A1 utilities', () => {
  it('normalizes ISO, D-MMM-YYYY, slash, and Sheets serial dates', () => {
    expect(normalizeSheetDateKey('2026-12-25')).toBe('2026-12-25');
    expect(normalizeSheetDateKey('2026-12-25T08:30:00Z')).toBe('2026-12-25');
    expect(normalizeSheetDateKey('1-Jan-2026')).toBe('2026-01-01');
    expect(normalizeSheetDateKey('05-Feb-2027')).toBe('2027-02-05');
    expect(normalizeSheetDateKey('2027/03/09')).toBe('2027-03-09');
    expect(normalizeSheetDateKey('04/15/2027')).toBe('2027-04-15');
    expect(normalizeSheetDateKey(46023)).toBe('2026-01-01');
    expect(normalizeSheetDateKey('')).toBeNull();
    expect(normalizeSheetDateKey('not-a-date')).toBeNull();
  });

  it('converts 0-based column indices to A1 column letters', () => {
    expect(columnIndexToA1(0)).toBe('A');
    expect(columnIndexToA1(6)).toBe('G');
    expect(columnIndexToA1(25)).toBe('Z');
    expect(columnIndexToA1(26)).toBe('AA');
    expect(columnIndexToA1(27)).toBe('AB');
  });
});

describe('sheetParsers — AI Gym Mentor SyncSchemaV2 (7 tabs)', () => {
  it('parses all 7 data tabs, deduplicates by Sync ID, and rolls up daily health patches', () => {
    const parsed = parseGymMentorV2Tabs({
      Workouts_Log: [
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
          '2026-12-24',
          '07:15',
          'Push Day A',
          '50',
          'Bench Press',
          '1',
          'working',
          '80',
          'kg',
          '8',
          '8.5',
          '1.5',
          'TRUE',
          'Clean lockouts',
          'Strong session',
          'w-push-20261224',
          'set-1',
          'bench_press',
          '2026-12-24T08:05:00Z',
        ],
        // Duplicate Set Sync ID with updated weight should overwrite cleanly
        [
          '2026-12-24',
          '07:15',
          'Push Day A',
          '50',
          'Bench Press',
          '1',
          'working',
          '82.5',
          'kg',
          '8',
          '9',
          '1',
          'TRUE',
          'Updated weight',
          'Strong session',
          'w-push-20261224',
          'set-1',
          'bench_press',
          '2026-12-24T08:10:00Z',
        ],
        [
          '2026-12-24',
          '07:15',
          'Push Day A',
          '50',
          'Overhead Press',
          '2',
          'working',
          '50',
          'kg',
          '10',
          '8',
          '2',
          'FALSE',
          '',
          '',
          'w-push-20261224',
          'set-2',
          'ohp',
          '2026-12-24T08:12:00Z',
        ],
      ],
      Cardio_Log: [
        [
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
        [
          '2026-12-24',
          'Zone 2 Incline Walk',
          'Treadmill',
          '20',
          '2.1',
          '195',
          '132',
          '144',
          '120',
          'Post-lift cooldown',
          'cardio-1',
          '2026-12-24T08:40:00Z',
        ],
      ],
      Body_Measurements: [
        [
          'Date',
          'Weight',
          'Body Fat %',
          'Subcutaneous Fat %',
          'Visceral Fat',
          'Height (cm)',
          'Waist',
          'Notes',
          'Measurement Sync ID',
          'Updated At',
        ],
        ['2026-12-24', '74.2', '15.4', '13.1', '5', '178', '81', 'Morning weigh-in', 'bm-1', '2026-12-24T06:30:00Z'],
      ],
      Body_Targets: [
        ['Metric', 'Target Value', 'Unit', 'Target Date', 'Notes', 'Target Sync ID', 'Updated At'],
        ['Body Fat %', '12.5', '%', '2027-06-01', 'Summer cut', 'bt-1', '2026-12-01T00:00:00Z'],
      ],
      Workout_Routines: [
        ['Routine Name', 'Split Day', 'Exercises', 'Notes', 'Template Sync ID', 'Updated At'],
        [
          'Push A',
          'Monday',
          'Bench Press, Overhead Press, Lateral Raises',
          'Hypertrophy',
          'rt-push-a',
          '2026-12-01T00:00:00Z',
        ],
      ],
      Custom_Exercises: [
        ['Exercise Key', 'Exercise Name', 'Muscle Group', 'Equipment', 'Notes', 'Updated At'],
        ['bayesian_curl', 'Bayesian Cable Curl', 'Biceps', 'Cable', 'Full stretch', '2026-12-10T00:00:00Z'],
      ],
      Profile_Settings: [
        ['Key', 'Value'],
        ['preferred_unit', 'kg'],
        ['weekly_goal_sessions', '5'],
      ],
    });

    expect(parsed.warnings).toEqual([]);
    expect(parsed.workouts).toHaveLength(2);
    expect(parsed.workouts.find((w) => w.syncId === 'set-1')?.weight).toBe(82.5);
    expect(parsed.workouts.find((w) => w.syncId === 'set-1')?.isPr).toBe(true);

    expect(parsed.cardio).toHaveLength(1);
    expect(parsed.cardio[0]).toMatchObject({
      kind: 'cardio',
      durationMinutes: 20,
      distanceKm: 2.1,
      calories: 195,
      avgHr: 132,
    });

    expect(parsed.bodyMeasurements).toHaveLength(1);
    expect(parsed.bodyMeasurements[0].weight).toBe(74.2);
    expect(parsed.bodyTargets[0]).toMatchObject({ metric: 'Body Fat %', targetValue: 12.5, targetDate: '2027-06-01' });
    expect(parsed.workoutRoutines[0].exercises).toEqual(['Bench Press', 'Overhead Press', 'Lateral Raises']);
    expect(parsed.customExercises[0]).toMatchObject({ exerciseKey: 'bayesian_curl', muscleGroup: 'Biceps' });
    expect(parsed.profileSettings).toEqual({ preferred_unit: 'kg', weekly_goal_sessions: '5' });

    // 50m strength (deduplicated across 2 sets of same workoutSyncId) + 20m cardio = 70m total!
    expect(parsed.dailyHealthPatches).toHaveLength(1);
    expect(parsed.dailyHealthPatches[0]).toMatchObject({
      dateKey: '2026-12-24',
      exerciseMinutes: 70,
      activeCalories: 195,
    });
  });
});

describe('sheetParsers — Habit Tracker dual-layout matrix & 2-way write-back', () => {
  it('auto-detects V2 Row-16 UUID metadata layout and serializes 2-way updates cleanly', () => {
    const uuid1 = '11111111-2222-3333-4444-555555555555';
    const uuid2 = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const v2Rows: string[][] = Array.from({ length: 17 }, () => Array.from({ length: 8 }, () => ''));
    v2Rows[0] = ['Year', 'Month', 'Week', 'Day', 'Date', 'XP Earned', 'Meditation', 'Deep Work'];
    v2Rows[2] = ['', '', '', '', '', '', 'Daily', 'Daily'];
    v2Rows[4] = ['', '', '', '', '', '', 'Mind', 'Career'];
    v2Rows[14] = ['', '', '', '', '', '', uuid1, uuid2]; // Row 15 UUIDs
    v2Rows[15] = ['2026', 'Dec', 'W52', 'Thu', '2026-12-24', '20', 'TRUE', 'FALSE']; // Row 16 data
    v2Rows[16] = ['2026', 'Dec', 'W52', 'Fri', '2026-12-25', '10', 'TRUE', 'TRUE']; // Row 17 data

    const parsed = parseHabitTrackerSheet(v2Rows, {
      tabName: 'Daily Habits',
      externalSheetId: 'sheet-ht-real',
      nowMs: 1700000000000,
    });

    expect(parsed.layout).toBe('v2_metadata_row16');
    expect(parsed.dataStartRowIndex).toBe(15);
    expect(parsed.habits).toHaveLength(2);
    expect(parsed.habits[0]).toMatchObject({ id: uuid1, name: 'Meditation', category: 'Mind', cadence: 'daily' });
    expect(parsed.logs).toHaveLength(4);
    expect(parsed.dateRowMap['2026-12-24']).toBe(16);
    expect(parsed.habitColMap[uuid2]).toBe(7);

    // 2-way write-back: update existing row 16 Col H + append brand new date row 2026-12-26 (never A1000!)
    const writePlan = serializeHabitCellUpdates('Daily Habits', parsed, [
      { habitId: uuid2, dateKey: '2026-12-24', completed: true },
      { habitId: uuid1, dateKey: '2026-12-26', completed: true },
      { habitId: 'missing-habit', dateKey: '2026-12-26', completed: true },
    ]);

    expect(writePlan.batchUpdates).toEqual([{ range: "'Daily Habits'!H16", values: [['TRUE']] }]);
    expect(writePlan.appendRows).toHaveLength(1);
    expect(writePlan.appendRows[0].range).toBe("'Daily Habits'!A:H");
    expect(writePlan.appendRows[0].values[0][4]).toBe('2026-12-26');
    expect(writePlan.appendRows[0].values[0][6]).toBe('TRUE');
    expect(writePlan.appendRows[0].values[0][7]).toBe('FALSE');
    expect(writePlan.unmatchedHabits).toEqual(['missing-habit']);
  });

  it('auto-detects Legacy Row-3 matrix with D-MMM-YYYY dates', () => {
    const legacyMatrix: string[][] = [
      ['Year', 'Month', 'Week', 'Day', 'Date', 'XP Earned', 'Gym', 'Read 20m'],
      ['', '', '', '', 'XP Total', '120', '60', '60'],
      ['2026', 'Jan', 'W1', 'Thu', '1-Jan-2026', '20', 'TRUE', 'TRUE'],
      ['2026', 'Jan', 'W1', 'Fri', '2-Jan-2026', '10', 'FALSE', 'TRUE'],
    ];

    const parsed = parseHabitTrackerSheet(legacyMatrix, { tabName: 'Weekly Habit Tracker' });
    expect(parsed.layout).toBe('legacy_row3');
    expect(parsed.cadence).toBe('weekly');
    expect(parsed.habits).toHaveLength(2);
    expect(parsed.dateRowMap['2026-01-01']).toBe(3);
    expect(parsed.logs.filter((l) => l.completed)).toHaveLength(3);
  });
});

describe('sheetParsers — Habit Flow (frequency tabs + Mood_Log)', () => {
  it('parses habits and Mood_Log entries with normalized mood scores & tags', () => {
    const parsed = parseHabitFlowTabs({
      Daily: [
        ['Year', 'Month', 'Week', 'Day', 'Date', 'XP Earned', 'Hydrate 3L', 'Stretch'],
        ['2026', 'Dec', 'W52', 'Thu', '2026-12-24', '20', 'TRUE', 'FALSE'],
      ],
      Mood_Log: [
        ['Date', 'Mood', 'Emoji', 'Note', 'Activities'],
        ['2026-12-24', 'Great', '🔥', 'Shipped Phase 1 cleanly', 'Coding, Gym, Family'],
        ['2026-12-25', '4', '😊', 'Calm morning', 'Walking; Reading'],
      ],
    });

    expect(parsed.habits).toHaveLength(2);
    expect(parsed.logs).toHaveLength(2);
    expect(parsed.moodLogs).toHaveLength(2);
    expect(parsed.moodLogs[0]).toMatchObject({
      dateKey: '2026-12-24',
      moodScore: 5,
      journalNote: 'Shipped Phase 1 cleanly',
      emotionTags: ['🔥', 'Coding', 'Gym', 'Family'],
    });
    expect(parsed.moodLogs[1]).toMatchObject({
      dateKey: '2026-12-25',
      moodScore: 4,
      emotionTags: ['😊', 'Walking', 'Reading'],
    });
  });
});

describe('sheetParsers — generic_table_v1 column mapper', () => {
  it('parses custom steps and tasks sheets using columnMapping', () => {
    const stepsParsed = parseGenericSheetTable(
      [
        ['Day', 'Total Steps', 'KM', 'Active Min', 'Kcal', 'Goal'],
        ['2026-12-24', '9,450', '6.8', '52', '410', '10000'],
      ],
      {
        appId: 'step_count',
        departmentId: 'dept-life',
        columnMapping: {
          date: 'Day',
          steps: 'Total Steps',
          distanceKm: 'KM',
          activeMinutes: 'Active Min',
          calories: 'Kcal',
          goalSteps: 'Goal',
        },
      }
    );

    expect(stepsParsed.targetKind).toBe('steps');
    expect(stepsParsed.steps).toHaveLength(1);
    expect(stepsParsed.steps[0]).toMatchObject({
      dateKey: '2026-12-24',
      steps: 9450,
      goalSteps: 10000,
      distanceKm: 6.8,
      activeMinutes: 52,
      calories: 410,
    });

    const tasksParsed = parseGenericSheetTable(
      [
        ['Date', 'Task Name', 'Stage', 'Who'],
        ['2027-01-05', 'Record YouTube launch demo', 'todo', 'human'],
      ],
      {
        appId: 'yearplanner',
        departmentId: 'dept-yt',
        columnMapping: {
          date: 'Date',
          taskTitle: 'Task Name',
          status: 'Stage',
          owner: 'Who',
        },
      }
    );

    expect(tasksParsed.targetKind).toBe('tasks');
    expect(tasksParsed.tasks[0]).toMatchObject({
      dateKey: '2027-01-05',
      title: 'Record YouTube launch demo',
      owner: 'human',
      departmentId: 'dept-yt',
    });
  });
});
