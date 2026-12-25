/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OrgStorageBundle } from '@/types/organization';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';
import { ConnectorCredentialVault } from '@process/services/connectors/connectorCredentialVault';
import { CompanionSyncService } from '@process/services/ecosystem/companionSyncService';
import {
  clearOrgAccessControlMemoryStore,
  createAccessGrant,
  createCompanionPairingCode,
} from '@process/services/org/orgAccessControl';
import { startOrgRemoteServer, type OrgRemoteServerHandle } from '@process/services/org/orgRemoteServer';
import { setMasterRoot } from '@process/services/org/orgScope';

describe('Companion Sync Protocol v1 & least-privilege security', () => {
  let db: ISqliteDriver;
  let tempRoot: string;
  let projectDir: string;
  let server: OrgRemoteServerHandle | null = null;
  let companionSync: CompanionSyncService;
  let vault: ConnectorCredentialVault;

  beforeEach(async () => {
    clearOrgAccessControlMemoryStore();
    db = createInMemoryTestDb();
    vault = new ConnectorCredentialVault({ driver: db });
    companionSync = new CompanionSyncService({ driver: db, vault });

    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-companion-sec-'));
    projectDir = path.join(tempRoot, 'app-dev', 'gym');
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'secret.txt'), 'private-workspace-file', 'utf8');
    await setMasterRoot(tempRoot);

    const bundle: OrgStorageBundle = {
      hierarchy: {
        rootCeo: { id: 'ceo', name: 'Root CEO', role: 'ceo' } as OrgStorageBundle['hierarchy']['rootCeo'],
        lastUpdated: Date.now(),
        departments: [
          {
            id: 'dept-dev',
            name: 'App Development',
            workspacePath: path.join(tempRoot, 'app-dev'),
            teams: [],
          } as OrgStorageBundle['hierarchy']['departments'][number],
        ],
      },
      projects: [
        {
          id: 'proj-gym',
          name: 'Gym Mentor',
          departmentId: 'dept-dev',
          workspacePath: projectDir,
        } as OrgStorageBundle['projects'][number],
      ],
      members: [],
      cronJobs: [],
      conversations: [],
    };

    server = await startOrgRemoteServer({
      getBundle: async () => bundle,
      getMasterRoot: async () => tempRoot,
      companionSyncService: companionSync,
    });
  });

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = null;
    }
    clearOrgAccessControlMemoryStore();
    db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('pairs a companion device, ingests events idempotently, and hard-blocks /fs/*, /shell, and /publish/approve with 403', async () => {
    const grant = await createAccessGrant({
      name: 'Pixel Watch + Phone',
      role: 'companion',
    });
    const { code, expiresAt } = await createCompanionPairingCode(grant.id);
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(5 * 60 * 1000 + 500);

    // 1. Exchange 5-min single-use pairing code
    const pairRes = await fetch(`${server!.url}/api/org-remote/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, deviceName: 'Pixel 9 Pro', appId: 'gym_mentor', deviceId: 'dev-pixel-1' }),
    });
    expect(pairRes.status).toBe(200);
    const pairJson = (await pairRes.json()) as { sessionToken: string; device?: { deviceId: string } };
    expect(pairJson.sessionToken).toBeTruthy();
    expect(pairJson.device?.deviceId).toBe('dev-pixel-1');

    // Pairing code is single-use
    const replayPair = await fetch(`${server!.url}/api/org-remote/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, deviceName: 'Attacker' }),
    });
    expect(replayPair.status).toBe(401);

    const authHeaders = {
      authorization: `Bearer ${pairJson.sessionToken}`,
      'content-type': 'application/json',
    };

    // 2. Companion health check
    const healthRes = await fetch(`${server!.url}/api/org-remote/companion/v1/health`);
    expect(healthRes.status).toBe(200);

    // 3. Companion single-event & batch sync ingestion with idempotent duplicate event_id dedupe
    const today = new Date().toISOString().slice(0, 10);
    const eventPayload = {
      deviceId: 'dev-pixel-1',
      appId: 'step_count',
      events: [
        {
          eventId: 'ev-step-001',
          entityType: 'steps',
          entityId: `steps:${today}`,
          sourceDevice: 'watch',
          payload: { date: today, steps: 8420, activeMinutes: 42, distanceKm: 6.1, calories: 340 },
        },
        {
          eventId: 'ev-workout-001',
          entityType: 'workout_set',
          entityId: 'set-bench-1',
          sourceDevice: 'phone',
          payload: {
            date: today,
            workoutName: 'Push Day',
            exerciseName: 'Bench Press',
            setNumber: 1,
            weightKg: 70,
            reps: 8,
          },
        },
        {
          eventId: 'ev-habit-001',
          entityType: 'habit_log',
          sourceDevice: 'phone',
          payload: { date: today, habitId: 'meditation', habitName: 'Meditation', completed: true },
        },
        {
          eventId: 'ev-mood-001',
          entityType: 'mood_log',
          sourceDevice: 'phone',
          payload: { date: today, moodScore: 4, energyScore: 80, emoji: '⚡', note: 'Focused morning' },
        },
      ],
    };

    const syncRes1 = await fetch(`${server!.url}/api/org-remote/companion/v1/sync`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(eventPayload),
    });
    expect(syncRes1.status).toBe(200);
    const syncJson1 = (await syncRes1.json()) as {
      ok: boolean;
      ackedEventIds: string[];
      dedupedEventIds: string[];
    };
    expect(syncJson1.ok).toBe(true);
    expect(syncJson1.ackedEventIds).toEqual(['ev-step-001', 'ev-workout-001', 'ev-habit-001', 'ev-mood-001']);
    expect(syncJson1.dedupedEventIds).toEqual([]);

    // Replaying identical eventIds via /events deduplicates cleanly with zero double writes
    const replayEventsRes = await fetch(`${server!.url}/api/org-remote/companion/v1/events`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(eventPayload),
    });
    expect(replayEventsRes.status).toBe(200);
    const replayEventsJson = (await replayEventsRes.json()) as {
      ackedEventIds: string[];
      dedupedEventIds: string[];
    };
    expect(replayEventsJson.ackedEventIds).toEqual([]);
    expect(replayEventsJson.dedupedEventIds).toEqual(['ev-step-001', 'ev-workout-001', 'ev-habit-001', 'ev-mood-001']);

    // 4. Briefing summary reflects ingested watch/phone data
    const briefingRes = await fetch(`${server!.url}/api/org-remote/companion/v1/briefing/summary?date=${today}`, {
      headers: authHeaders,
    });
    expect(briefingRes.status).toBe(200);
    const briefingJson = (await briefingRes.json()) as {
      summary: {
        stepsToday: number;
        workoutsToday: number;
        habitsCompletedToday: number;
        latestMoodScore: number;
        latestEnergyScore: number;
      };
    };
    expect(briefingJson.summary.stepsToday).toBe(8420);
    expect(briefingJson.summary.workoutsToday).toBe(1);
    expect(briefingJson.summary.habitsCompletedToday).toBe(1);
    expect(briefingJson.summary.latestMoodScore).toBe(4);
    expect(briefingJson.summary.latestEnergyScore).toBe(80);

    // 5. HARD SECURITY BOUNDARIES: companion token MUST receive 403 Forbidden on /fs/*, /shell, /publish/approve, /bundle
    const fsReadRes = await fetch(`${server!.url}/api/org-remote/fs/read`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ projectId: 'proj-gym', relativePath: 'secret.txt' }),
    });
    expect(fsReadRes.status).toBe(403);

    const fsWriteRes = await fetch(`${server!.url}/api/org-remote/fs/write`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ projectId: 'proj-gym', relativePath: 'pwn.txt', content: 'nope' }),
    });
    expect(fsWriteRes.status).toBe(403);

    const shellRes = await fetch(`${server!.url}/api/org-remote/shell`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ projectId: 'proj-gym', command: 'whoami' }),
    });
    expect(shellRes.status).toBe(403);

    const publishApproveRes = await fetch(`${server!.url}/api/org-remote/publish/approve`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ idempotencyKey: 'pub-key-123' }),
    });
    expect(publishApproveRes.status).toBe(403);

    const bundleRes = await fetch(`${server!.url}/api/org-remote/bundle`, { headers: authHeaders });
    expect(bundleRes.status).toBe(403);
  });
});
