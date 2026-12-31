/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildPwaManifest,
  buildPwaServiceWorkerScript,
  startStaticServer,
  type StaticServerHandle,
} from '../../../../packages/web-host/src/static-server';
import { collectLiveSubsystemHealth, listConnectorStatusesOverview } from '@/process/bridge/ecosystemBridge';
import { ConnectorCredentialVault } from '@/process/services/connectors/connectorCredentialVault';
import { ConnectorRuntime } from '@/process/services/connectors/connectorRuntime';
import { HealthSyncConnector } from '@/process/services/connectors/healthSyncConnector';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';
import { CompanionSyncService } from '@/process/services/ecosystem/companionSyncService';
import { EcosystemRepository } from '@/process/services/ecosystem/ecosystemRepository';
import {
  clearOrgAccessControlMemoryStore,
  createAccessGrant,
  createPairingCode,
  redeemPairingCode,
} from '@/process/services/org/orgAccessControl';
import { recordSqliteSpend, setBudgetGuardDriverForTests } from '@/process/services/org/orgBudgetGuard';
import { startOrgRemoteServer, type OrgRemoteServerHandle } from '@/process/services/org/orgRemoteServer';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';

async function startDummyBackend(): Promise<{ port: number; close: () => Promise<void> }> {
  const srv = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const port = (srv.address() as AddressInfo).port;
  return {
    port,
    close: () => new Promise<void>((resolve) => srv.close(() => resolve())),
  };
}

describe('Phase 4B/6-Backend: Mobile PWA Host, Wear OS Endpoints & Live Subsystem Health', () => {
  let db: ISqliteDriver;
  let repo: EcosystemRepository;
  let runtime: ConnectorRuntime;
  let vault: ConnectorCredentialVault;
  let staticHandle: StaticServerHandle | null = null;
  let remoteHandle: OrgRemoteServerHandle | null = null;
  let stopBackend: (() => Promise<void>) | null = null;
  let staticDir = '';

  beforeEach(async () => {
    clearOrgAccessControlMemoryStore();
    db = createInMemoryTestDb();
    setBudgetGuardDriverForTests(db);
    repo = new EcosystemRepository(db);
    runtime = new ConnectorRuntime({ driver: db });
    vault = new ConnectorCredentialVault({ driver: db });
    staticDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aion-pwa-host-'));
    await fs.writeFile(path.join(staticDir, 'index.html'), '<!doctype html><title>AionUi SPA</title>');
  });

  afterEach(async () => {
    setBudgetGuardDriverForTests(undefined);
    if (staticHandle) {
      await staticHandle.stop();
      staticHandle = null;
    }
    if (remoteHandle) {
      await remoteHandle.stop();
      remoteHandle = null;
    }
    if (stopBackend) {
      await stopBackend();
      stopBackend = null;
    }
    db.close();
    if (staticDir) {
      await fs.rm(staticDir, { recursive: true, force: true });
    }
  });

  it('serves installable /manifest.webmanifest (full WebUI), /m/manifest.webmanifest (companion), /m/sw.js (no API/auth caching), /m/icon.svg, and /m/* SPA routes', async () => {
    const manifestObj = buildPwaManifest();
    expect(manifestObj.name).toBe('AionUi 2027 Companion');
    expect(manifestObj.short_name).toBe('AionUi 2027');
    expect(manifestObj.start_url).toBe('/m');
    expect(manifestObj.display).toBe('standalone');

    const swText = buildPwaServiceWorkerScript();
    expect(swText).toContain("url.pathname.startsWith('/api/')");
    expect(swText).toContain("url.pathname === '/qr-login'");
    expect(swText).toContain("url.pathname === '/qr-login/'");
    expect(swText).toContain("req.headers.has('authorization')");

    const backend = await startDummyBackend();
    stopBackend = backend.close;
    staticHandle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });

    const webuiManifestRes = await fetch(`${staticHandle.localUrl}/manifest.webmanifest`);
    expect(webuiManifestRes.status).toBe(200);
    expect(webuiManifestRes.headers.get('content-type')).toContain('application/manifest+json');
    const servedWebuiManifest = (await webuiManifestRes.json()) as {
      name: string;
      start_url: string;
      display: string;
      icons: Array<{ src: string; sizes: string; type: string }>;
    };
    expect(servedWebuiManifest.name).toBe('Shiraj Agent');
    expect(servedWebuiManifest.start_url).toBe('/');
    expect(servedWebuiManifest.display).toBe('standalone');
    expect(servedWebuiManifest.icons.some((i) => i.src === '/pwa/icon-192.png' && i.type === 'image/png')).toBe(true);
    expect(servedWebuiManifest.icons.some((i) => i.src === '/pwa/icon-512.png' && i.type === 'image/png')).toBe(true);

    const manifestRes = await fetch(`${staticHandle.localUrl}/m/manifest.webmanifest`);
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get('content-type')).toContain('application/manifest+json');
    const servedManifest = (await manifestRes.json()) as { name: string; start_url: string };
    expect(servedManifest.name).toBe('AionUi 2027 Companion');
    expect(servedManifest.start_url).toBe('/m');

    const swRes = await fetch(`${staticHandle.localUrl}/m/sw.js`);
    expect(swRes.status).toBe(200);
    expect(swRes.headers.get('content-type')).toContain('application/javascript');
    expect(swRes.headers.get('service-worker-allowed')).toBe('/');
    expect(await swRes.text()).toContain('aionui-2027-companion-shell-v2');

    const iconRes = await fetch(`${staticHandle.localUrl}/m/icon.svg`);
    expect(iconRes.status).toBe(200);
    expect(iconRes.headers.get('content-type')).toContain('image/svg+xml');

    const mRootRes = await fetch(`${staticHandle.localUrl}/m`);
    expect(mRootRes.status).toBe(200);
    expect(await mRootRes.text()).toContain('<title>AionUi SPA</title>');

    const mSubRes = await fetch(`${staticHandle.localUrl}/m/briefing`);
    expect(mSubRes.status).toBe(200);
    expect(await mSubRes.text()).toContain('<title>AionUi SPA</title>');
  });

  it('mounts Wear OS /watch/tiles and /watch/connectivity protected by companion token (401 without token, 200 with token)', async () => {
    const companionSync = new CompanionSyncService({ driver: db, vault });
    const healthSync = new HealthSyncConnector({ repo, runtime, vault });
    await healthSync.ingestHealthConnectBatch({
      dateKey: '2026-12-25',
      steps: 8500,
      goalSteps: 10000,
      activeMinutes: 40,
    });

    remoteHandle = await startOrgRemoteServer({
      port: 0,
      companionSyncService: companionSync,
      healthSyncConnector: healthSync,
    });

    // Unauthenticated requests MUST fail closed with 401
    const unauthTiles = await fetch(`${remoteHandle.url}/api/org-remote/companion/v1/watch/tiles?date=2026-12-25`);
    expect(unauthTiles.status).toBe(401);

    const unauthConn = await fetch(`${remoteHandle.url}/api/org-remote/companion/v1/watch/connectivity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'hr_update', bpm: 140 }),
    });
    expect(unauthConn.status).toBe(401);

    // Pair a least-privilege companion token
    const grant = await createAccessGrant({
      name: 'Pixel Watch 3',
      role: 'companion',
      allowedDepartmentIds: [],
      allowedProjectIds: [],
    });
    const { code } = await createPairingCode(grant.id);
    const redeemed = await redeemPairingCode(code, 'Pixel Watch 3');
    expect(redeemed).not.toBeNull();
    const token = redeemed!.sessionToken;

    // GET /watch/tiles returns 3 Wear OS tiles with offWristPublishLocked: true
    const tilesRes = await fetch(`${remoteHandle.url}/api/org-remote/companion/v1/watch/tiles?date=2026-12-25`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(tilesRes.status).toBe(200);
    const tilesJson = (await tilesRes.json()) as {
      ok: boolean;
      tiles: {
        dailyScoreStepsRing: { steps: number; stepsPct: number };
        top3Tasks: { tileId: string };
        quickExerciseJarvis: { offWristPublishLocked: boolean };
      };
    };
    expect(tilesJson.ok).toBe(true);
    expect(tilesJson.tiles.dailyScoreStepsRing.steps).toBe(8500);
    expect(tilesJson.tiles.dailyScoreStepsRing.stepsPct).toBe(85);
    expect(tilesJson.tiles.top3Tasks.tileId).toBe('top3_tasks');
    expect(tilesJson.tiles.quickExerciseJarvis.offWristPublishLocked).toBe(true);

    // POST /watch/connectivity handles hr_update, standalone_workout_dump, and active_plan_sync
    const hrRes = await fetch(`${remoteHandle.url}/api/org-remote/companion/v1/watch/connectivity`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'hr_update', bpm: 152, deviceName: 'Pixel Watch 3' }),
    });
    expect(hrRes.status).toBe(200);
    expect(((await hrRes.json()) as { result: { bpm: number } }).result.bpm).toBe(152);

    const dumpRes = await fetch(`${remoteHandle.url}/api/org-remote/companion/v1/watch/connectivity`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'standalone_workout_dump',
        workoutSyncId: 'watch-dump-42',
        dateKey: '2026-12-25',
        workoutName: 'Leg Day',
        durationMinutes: 50,
        sets: [{ exerciseName: 'Back Squat', setNumber: 1, weight: 100, reps: 5, isPr: true }],
      }),
    });
    expect(dumpRes.status).toBe(200);
    const dumpJson = (await dumpRes.json()) as { ok: boolean; result: { workoutsUpserted: number } };
    expect(dumpJson.ok).toBe(true);
    expect(dumpJson.result.workoutsUpserted).toBe(1);

    const planRes = await fetch(`${remoteHandle.url}/api/org-remote/companion/v1/watch/connectivity`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'active_plan_sync', dateKey: '2026-12-25' }),
    });
    expect(planRes.status).toBe(200);
    const planJson = (await planRes.json()) as { ok: boolean; result: { plan: { dailyStepGoal: number } } };
    expect(planJson.result.plan.dailyStepGoal).toBe(10000);
  });

  it('collectLiveSubsystemHealth returns real structured telemetry (SQLite, queue, $5/night budget, circuits, Tailscale) with no demo strings', async () => {
    await repo.enqueueJob({
      idempotencyKey: 'job-health-1',
      sourceType: 'cron',
      sourceId: 'cron-1',
      name: 'Overnight Digest',
      departmentId: null,
      projectId: null,
      teamId: null,
      directive: 'Build digest',
      timezone: 'UTC',
      category: 'autonomous_safe',
      autonomyPolicy: 'approval_required',
      status: 'queued',
      maxAttempts: 3,
      sideEffectPossible: false,
      scheduledAt: Date.now(),
      nextAttemptAt: Date.now(),
      startedAt: null,
      finishedAt: null,
      runId: null,
      lastError: null,
    });

    recordSqliteSpend(
      {
        runId: 'overnight-run-1',
        agentRole: 'youtube_agent',
        estimatedCostUsd: 1.25,
        isOvernight: true,
      },
      db
    );

    runtime.recordSuccess({
      connectorId: 'youtube:main',
      connectorType: 'youtube',
      label: 'Main YouTube',
      entityKey: 'metrics',
      data: { views: 1000 },
    });

    await vault.setCredential({
      id: 'youtube:main',
      connectorType: 'youtube',
      accountLabel: 'Main YouTube',
      secret: 'super-secret-oauth-token',
    });

    const health = await collectLiveSubsystemHealth({
      repo,
      runtime,
      db,
      getTailscaleStatus: async () => ({
        installed: true,
        running: true,
        authenticated: true,
        serving: true,
        dnsName: 'shiraj-pc.tail123.ts.net',
        localPort: 25808,
        httpsBaseUrl: 'https://shiraj-pc.tail123.ts.net',
        mobilePwaUrl: 'https://shiraj-pc.tail123.ts.net/m',
        companionApiBaseUrl: 'https://shiraj-pc.tail123.ts.net/api/org-remote/companion/v1',
        sttStreamUrl: 'wss://shiraj-pc.tail123.ts.net/api/stt/stream',
      }),
    });

    expect(health.overallStatus).toBe('healthy');
    expect(health.sqlite.ok).toBe(true);
    expect(health.sqlite.latencyMs).toBeGreaterThanOrEqual(0);
    expect(health.jobQueue.queued).toBe(1);
    expect(health.jobQueue.pausedAll).toBe(false);
    expect(health.budget.overnightSpendUsd).toBe(1.25);
    expect(health.budget.nightlyCapUsd).toBe(5);
    expect(health.budget.remainingUsd).toBe(3.75);
    expect(health.budget.utilizationPct).toBe(25);
    expect(health.connectors.total).toBe(1);
    expect(health.connectors.healthy).toBe(1);
    expect(health.tailscale.serveActive).toBe(true);
    expect(health.tailscale.mobilePwaUrl).toBe('https://shiraj-pc.tail123.ts.net/m');

    // Ensure zero demo placeholders leaked into serialized output
    const serialized = JSON.stringify(health);
    expect(serialized).not.toContain('DEMO_REPORT');

    // Verify listConnectorStatusesOverview merges runtime states & metadata without exposing secret strings
    const overview = await listConnectorStatusesOverview({ runtime, vault });
    expect(overview.runtimeStates).toHaveLength(1);
    expect(overview.credentials).toHaveLength(1);
    expect(JSON.stringify(overview)).not.toContain('super-secret-oauth-token');
  });
});
