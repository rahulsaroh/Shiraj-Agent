/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LifeOsSyncRecord } from '@/common/lifeos/types';
import {
  AppLauncherService,
  GoogleDriveSyncService,
  LifeOsDigestService,
  LifeOsStore,
  MentorAggregatorService,
  computeRoiSummary,
  reconcileSyncRecords,
} from '@/process/services/lifeos';
import { resolveJarvisCommand } from '@/renderer/pages/jarvis/capabilities';

const tempDirs: string[] = [];

function createTempStore(): LifeOsStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-lifeos-'));
  tempDirs.push(dir);
  return new LifeOsStore(path.join(dir, 'lifeos-store.json'));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('reconcileSyncRecords', () => {
  it('merges disjoint records and bumps higher versions cleanly', () => {
    const local: LifeOsSyncRecord[] = [
      {
        syncId: 'r1',
        appId: 'gym_mentor',
        kind: 'metric',
        updatedAt: '2026-12-21T10:00:00Z',
        source: 'aionui',
        version: 1,
        payload: { steps: 5000 },
      },
    ];
    const remote: LifeOsSyncRecord[] = [
      {
        syncId: 'r1',
        appId: 'gym_mentor',
        kind: 'metric',
        updatedAt: '2026-12-21T11:00:00Z',
        source: 'mobile_app',
        version: 2,
        payload: { steps: 8200 },
      },
      {
        syncId: 'r2',
        appId: 'daily_tasks',
        kind: 'habit_log',
        updatedAt: '2026-12-21T11:00:00Z',
        source: 'mobile_app',
        version: 1,
        payload: { completed: true },
      },
    ];

    const result = reconcileSyncRecords(local, remote, '2026-12-21T12:00:00Z');
    expect(result.conflicts).toHaveLength(0);
    expect(result.merged).toHaveLength(2);
    expect(result.merged.find((r) => r.syncId === 'r1')?.payload).toEqual({ steps: 8200 });
  });

  it('emits an explicit conflict when same version has divergent payloads', () => {
    const local: LifeOsSyncRecord[] = [
      {
        syncId: 'h1',
        appId: 'daily_tasks',
        kind: 'habit_log',
        updatedAt: '2026-12-21T10:00:00Z',
        source: 'aionui',
        version: 1,
        payload: { completed: true },
      },
    ];
    const remote: LifeOsSyncRecord[] = [
      {
        syncId: 'h1',
        appId: 'daily_tasks',
        kind: 'habit_log',
        updatedAt: '2026-12-21T10:05:00Z',
        source: 'mobile_app',
        version: 1,
        payload: { completed: false },
      },
    ];

    const result = reconcileSyncRecords(local, remote, '2026-12-21T12:00:00Z');
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0].resolution).toBe('pending');
    expect(result.merged[0].payload).toEqual({ completed: true });
  });
});

describe('GoogleDriveSyncService', () => {
  it('queues offline writes, resolves conflicts, and syncs to Drive', async () => {
    const store = createTempStore();
    const sync = new GoogleDriveSyncService(store);
    sync.setDriveFolderId('folder-123');
    sync.setAccessToken('tok-test');

    sync.queueRecordWrite({
      syncId: 'h1',
      appId: 'daily_tasks',
      kind: 'habit_log',
      updatedAt: '2026-12-21T10:00:00Z',
      source: 'aionui',
      version: 1,
      payload: { completed: true },
    });

    expect(sync.getSyncState().queuedWrites).toBe(1);

    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.includes('/drive/v3/files?q=')) {
        return new Response(JSON.stringify({ files: [{ id: 'file-1', name: 'aionui-lifeos-sync.json' }] }), {
          status: 200,
        });
      }
      if (target.includes('alt=media')) {
        return new Response(
          JSON.stringify({
            records: [
              {
                syncId: 'h1',
                appId: 'daily_tasks',
                kind: 'habit_log',
                updatedAt: '2026-12-21T10:02:00Z',
                source: 'mobile_app',
                version: 1,
                payload: { completed: false },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (init?.method === 'PATCH') {
        return new Response(JSON.stringify({ id: 'file-1' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const result = await sync.syncWithDrive(mockFetch);
    expect(result.conflicts).toHaveLength(1);
    expect(result.pushedCount).toBe(1);
    expect(sync.getSyncState().queuedWrites).toBe(0);

    const resolved = sync.resolveConflict('h1', 'keep_remote');
    expect(resolved?.resolution).toBe('keep_remote');
    expect(store.getData().syncRecords.find((r) => r.syncId === 'h1')?.payload).toEqual({ completed: false });
    expect(store.getData().syncRecords.find((r) => r.syncId === 'h1')?.version).toBe(2);
  });
});

describe('AppLauncherService', () => {
  it('launches allowlisted Windows exe, URI scheme, or embedded web tab', async () => {
    const store = createTempStore();
    const spawnExe = vi.fn();
    const openExternal = vi.fn(async () => undefined);

    const launcher = new AppLauncherService(store, {
      fileExists: (p) => p.endsWith('gym_mentor.exe'),
      spawnExe,
      openExternal,
    });

    launcher.registerApp({
      appId: 'gym_mentor',
      name: 'Gym Mentor',
      platforms: ['windows', 'android'],
      windowsExePath: 'C:\\Apps\\gym_mentor.exe',
      uriScheme: 'gymmentor://',
      webUrl: 'https://gym-mentor.local',
      allowedActions: ['open', 'start_workout'],
      updatedAt: '2026-12-22T00:00:00Z',
    });

    const exeRes = await launcher.launch({ appId: 'gym_mentor', action: 'start_workout', mode: 'windows_app' });
    expect(exeRes.ok).toBe(true);
    expect(exeRes.launchedVia).toBe('windows_exe');
    expect(spawnExe).toHaveBeenCalledWith('C:\\Apps\\gym_mentor.exe', ['--action=start_workout']);

    const uriRes = await launcher.launch({ appId: 'gym_mentor', action: 'start_workout', mode: 'uri_scheme' });
    expect(uriRes.ok).toBe(true);
    expect(uriRes.launchedVia).toBe('uri_scheme');
    expect(openExternal).toHaveBeenCalledWith('gymmentor://start_workout');

    const denied = await launcher.launch({ appId: 'gym_mentor', action: 'delete_all' });
    expect(denied.ok).toBe(false);
    expect(denied.message).toContain('not allowlisted');
  });
});

describe('LifeOsDigestService & MentorAggregatorService', () => {
  it('generates morning briefing, night check-ins, logs habits, and aggregates mentor snapshot', () => {
    const store = createTempStore();
    const sync = new GoogleDriveSyncService(store);
    const digest = new LifeOsDigestService(store, sync);
    const mentor = new MentorAggregatorService(store);

    store.upsertApp({
      appId: 'gym_mentor',
      name: 'Gym Mentor',
      platforms: ['windows', 'android'],
      allowedActions: ['open'],
      updatedAt: '2026-12-22T00:00:00Z',
    });
    store.upsertHabit({ habitId: 'gym', name: 'Workout', appId: 'gym_mentor', cadence: 'daily', active: true });
    store.upsertHabit({ habitId: 'read', name: 'Read 20 pages', cadence: 'daily', active: true });

    digest.recordMetric({
      appId: 'gym_mentor',
      date: '2026-12-21',
      label: 'Steps',
      value: 9400,
      unit: 'steps',
      source: 'mobile_app',
      updatedAt: '2026-12-21T23:00:00Z',
    });
    digest.logHabit({ habitId: 'gym', date: '2026-12-22', completed: true });

    const morning = digest.buildMorningBriefing('2026-12-22');
    expect(morning.spokenSummary).toContain('9400 steps');

    const nightCheckIns = digest.buildGoodNightCheckIns('2026-12-22');
    expect(nightCheckIns.find((c) => c.habitId === 'gym')?.completed).toBe(true);
    expect(nightCheckIns.find((c) => c.habitId === 'read')?.completed).toBe(false);

    // Night logging queues a Drive write for two-way sync
    expect(sync.getSyncState().queuedWrites).toBe(2);

    store.setDepartments([
      { id: 'd1', name: 'Apps', kind: 'apps', projectCount: 2, activeProjects: ['Gym Mentor'], status: 'active' },
      { id: 'd2', name: 'YouTube', kind: 'youtube', projectCount: 3, activeProjects: ['Tech Brief'], status: 'active' },
      { id: 'd3', name: 'Social', kind: 'social', projectCount: 4, activeProjects: ['X', 'IG'], status: 'active' },
    ]);
    store.upsertOkr({
      id: 'okr-1',
      quarter: '2027-Q1',
      title: 'Ship 3 apps',
      metric: 'apps',
      current: 1,
      target: 4,
      updatedAt: '2026-12-22T00:00:00Z',
    });
    store.addRoiEntry({
      id: 'roi-1',
      projectId: 'gym_mentor',
      label: 'Subscriptions',
      kind: 'revenue',
      amount: 500,
      currency: 'USD',
      date: '2026-12-22',
    });
    store.addRoiEntry({
      id: 'roi-2',
      projectId: 'gym_mentor',
      label: 'AI tokens',
      kind: 'cost',
      amount: 120,
      currency: 'USD',
      date: '2026-12-22',
    });

    const roi = computeRoiSummary(store);
    expect(roi.netProfit).toBe(380);

    const snapshot = mentor.getSnapshot('2026-12-22');
    expect(snapshot.totalDepartments).toBe(3);
    expect(snapshot.totalYoutubeChannels).toBe(3);
    expect(snapshot.totalSocialAccounts).toBe(4);
    expect(snapshot.habitCompletionTodayPct).toBe(50);
    expect(snapshot.avgOkrProgressPct).toBe(25);
    expect(snapshot.netRoi).toBe(380);
  });
});

describe('Jarvis LifeOS intents', () => {
  it('resolves morning, night, habit logging, app launch, and mentor commands', () => {
    expect(resolveJarvisCommand('Hey good morning')).toEqual({ kind: 'goodMorningRoutine' });
    expect(resolveJarvisCommand("Let's start the good night routine")).toEqual({ kind: 'goodNightRoutine' });
    expect(resolveJarvisCommand('Log Workout as done')).toEqual({
      kind: 'logHabit',
      habitName: 'Workout',
      completed: true,
    });
    expect(resolveJarvisCommand('Launch Gym Mentor and start workout')).toEqual({
      kind: 'launchApp',
      appName: 'Gym Mentor',
      action: 'start_workout',
    });
    expect(resolveJarvisCommand('How many YouTube channels am I working on?')).toEqual({
      kind: 'mentorOverview',
    });
  });
});
