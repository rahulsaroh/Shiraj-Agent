/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';
import { ConnectorCredentialVault } from '@/process/services/connectors/connectorCredentialVault';
import { ConnectorRuntime } from '@/process/services/connectors/connectorRuntime';
import { DevAnalyticsConnector } from '@/process/services/connectors/devAnalyticsConnector';
import {
  FREELANCE_AUTO_BID_FORBIDDEN,
  FREELANCE_COMPLIANCE_ZONE,
  FreelanceConnector,
} from '@/process/services/connectors/freelanceConnector';
import { HealthSyncConnector } from '@/process/services/connectors/healthSyncConnector';
import { INSTAGRAM_DAILY_POST_CAP, InstagramConnector } from '@/process/services/connectors/instagramConnector';
import { YouTubeConnector } from '@/process/services/connectors/youtubeConnector';
import { EcosystemRepository } from '@/process/services/ecosystem/ecosystemRepository';
import {
  createPlatformPublisherRouter,
  listRegisteredPublishPlatforms,
  PipelineRepository,
  PublishService,
} from '@/process/services/pipeline';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Phase 6 External Connectors, PublishService Adapters & Wear OS Sync', () => {
  let db: ISqliteDriver;
  let repo: EcosystemRepository;
  let runtime: ConnectorRuntime;
  let vault: ConnectorCredentialVault;

  beforeEach(() => {
    db = createInMemoryTestDb();
    repo = new EcosystemRepository(db);
    runtime = new ConnectorRuntime({ driver: db });
    vault = new ConnectorCredentialVault({ driver: db });
  });

  afterEach(() => {
    db.close();
  });

  describe('YouTube Connector & YouTubeDraftPublisher', () => {
    it('batches videos.list, stamps analyticsAsOfDate, enforces 80% quota ceiling, and defaults uploads to private draft', async () => {
      const uploadedBodies: Array<Record<string, unknown>> = [];
      const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        if (url.includes('/youtube/v3/channels')) {
          return jsonResponse({
            items: [
              {
                statistics: { subscriberCount: '12400', viewCount: '500000' },
                contentDetails: { relatedPlaylists: { uploads: 'UU_TEST_1' } },
              },
            ],
          });
        }
        if (url.includes('/youtube/v3/playlistItems')) {
          return jsonResponse({
            items: [
              { contentDetails: { videoId: 'vid-1', videoPublishedAt: '2026-12-20T10:00:00Z' } },
              { contentDetails: { videoId: 'vid-2', videoPublishedAt: '2026-12-22T10:00:00Z' } },
            ],
          });
        }
        if (url.includes('/youtube/v3/videos')) {
          if (init?.method === 'POST') {
            uploadedBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
            return jsonResponse({ id: 'yt-vid-99', status: { privacyStatus: 'private' } });
          }
          return jsonResponse({
            items: [
              {
                snippet: { title: '2027 AI OS Tour' },
                statistics: { viewCount: '4200', likeCount: '310', commentCount: '44' },
              },
              {
                snippet: { title: 'Gym Sync Demo' },
                statistics: { viewCount: '1800', likeCount: '120', commentCount: '15' },
              },
            ],
          });
        }
        if (url.includes('youtubeanalytics.googleapis.com/v2/reports')) {
          return jsonResponse({ rows: [[6500, 12000, 430, 59, 88, 240, 15]] });
        }
        throw new Error(`Unexpected YouTube URL: ${url}`);
      });

      const yt = new YouTubeConnector({
        repo,
        runtime,
        vault,
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      await yt.saveOAuthTokens('UC_TECH_1', { accessToken: 'yt-token-1' });
      const channel = await repo.upsertSocialChannel({
        id: 'ch-yt-1',
        departmentId: 'dept-yt',
        projectId: null,
        platform: 'youtube',
        accountId: 'UC_TECH_1',
        handle: '@techbuilder',
        displayName: 'Tech Builder',
        status: 'live',
        autonomyPolicy: 'approval_required',
        lastSyncedAt: null,
      });

      const now = Date.parse('2026-12-25T12:00:00Z');
      const syncRes = await yt.syncChannelMetrics(channel, { now });
      expect(syncRes.sourceStatus).toBe('live');
      expect(syncRes.analyticsAsOfDate).toBe('2026-12-23'); // 48h reporting lag stamp
      expect(syncRes.snapshot?.views).toBe(6500);
      expect(syncRes.snapshot?.watchHours).toBe(200);
      expect(syncRes.snapshot?.videosPosted).toBe(2);

      // Push YouTube background quota to 80% soft ceiling (8,000 / 10,000) -> next background poll serves cache
      runtime.recordSuccess({
        connectorId: 'youtube:UC_TECH_1',
        connectorType: 'youtube',
        entityKey: 'quota_probe',
        data: {},
        quotaCost: 7996,
        quotaLimit: 10_000,
        now,
      });
      const blockedRes = await yt.syncChannelMetrics(channel, { isBackground: true, now });
      expect(blockedRes.fromCache).toBe(true);
      expect(blockedRes.lastError).toContain('Daily quota guardrail');

      // Reset quota for publisher verification
      runtime.recordSuccess({
        connectorId: 'youtube:UC_TECH_2',
        connectorType: 'youtube',
        entityKey: 'init',
        data: {},
        quotaCost: 0,
        quotaLimit: 10_000,
        now,
      });
      await yt.saveOAuthTokens('UC_TECH_2', { accessToken: 'yt-token-2' });

      // Default approval_required forces privacyStatus='private' even if payload asked for 'public'
      const draftPublisher = yt.createDraftPublisher({
        accountId: 'UC_TECH_2',
        autonomy: {
          autonomyPolicy: 'approval_required',
          channelVerified: false,
          checkBudget: () => ({ allowed: true }),
        },
      });
      const draftRes = await draftPublisher({
        projectId: 'proj-yt',
        platform: 'youtube',
        payload: { title: 'Overnight Video', privacyStatus: 'public' },
      });
      expect(draftRes.postId).toBe('yt-vid-99');
      expect((uploadedBodies[0].status as { privacyStatus: string }).privacyStatus).toBe('private');

      // Graduated autonomy (auto_after_verified + verified channel) permits 'public'
      const autoPublisher = yt.createDraftPublisher({
        accountId: 'UC_TECH_2',
        autonomy: {
          autonomyPolicy: 'auto_after_verified',
          channelVerified: true,
          checkBudget: () => ({ allowed: true }),
        },
      });
      await autoPublisher({
        projectId: 'proj-yt',
        platform: 'youtube',
        payload: { title: 'Verified Auto Video', privacyStatus: 'public' },
      });
      expect((uploadedBodies[1].status as { privacyStatus: string }).privacyStatus).toBe('public');
    });

    it('registers youtube and instagram in the default PublishService platform router', () => {
      const platforms = listRegisteredPublishPlatforms();
      expect(platforms).toContain('youtube');
      expect(platforms).toContain('instagram');

      const pipeRepo = new PipelineRepository(db);
      const publishService = new PublishService(pipeRepo, createPlatformPublisherRouter());
      expect(publishService.isApprovalRequired('proj-1', 'youtube')).toBe(true);
      expect(publishService.isApprovalRequired('proj-1', 'instagram')).toBe(true);
    });
  });

  describe('Instagram Connector & InstagramGraphPublisher', () => {
    it('auto-refreshes 60-day token at day 45, uses unified views metric, and enforces 50 posts/24h cap', async () => {
      const now = Date.parse('2026-12-25T12:00:00Z');
      const dayMs = 24 * 60 * 60 * 1000;
      let refreshCalled = false;

      const fetchMock = vi.fn(async (input: string | URL | Request): Promise<Response> => {
        const url = String(input);
        if (url.includes('/refresh_access_token')) {
          refreshCalled = true;
          return jsonResponse({ access_token: 'ig-token-renewed', expires_in: 60 * 86_400 });
        }
        if (url.includes('/media?fields=')) {
          return jsonResponse({
            data: [
              {
                id: 'm1',
                caption: 'Morning AI setup reel',
                like_count: 420,
                comments_count: 35,
                timestamp: '2026-12-24T09:00:00Z',
                insights: {
                  data: [
                    { name: 'views', values: [{ value: 9800 }] },
                    { name: 'shares', values: [{ value: 64 }] },
                  ],
                },
              },
            ],
          });
        }
        if (url.includes('fields=followers_count')) {
          return jsonResponse({ followers_count: 5300, media_count: 42 });
        }
        if (url.endsWith('/media')) {
          return jsonResponse({ id: 'container-1' });
        }
        if (url.endsWith('/media_publish')) {
          return jsonResponse({ id: 'ig-post-77' });
        }
        throw new Error(`Unexpected IG URL: ${url}`);
      });

      const ig = new InstagramConnector({
        repo,
        runtime,
        vault,
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      // Seed a token that is 46 days old (14 days remaining -> triggers auto-refresh)
      await ig.saveOAuthTokens('ig_biz_1', {
        accessToken: 'ig-token-old',
        issuedAt: now - 46 * dayMs,
        expiresAt: now + 14 * dayMs,
      });

      const ch = await repo.upsertSocialChannel({
        id: 'ch-ig-1',
        departmentId: 'dept-social',
        projectId: null,
        platform: 'instagram',
        accountId: 'ig_biz_1',
        handle: '@shiraj.ai',
        displayName: 'Shiraj AI',
        status: 'live',
        autonomyPolicy: 'approval_required',
        lastSyncedAt: null,
      });

      const syncRes = await ig.syncAccountMetrics(ch, { now });
      expect(refreshCalled).toBe(true);
      expect(syncRes.tokenRefreshed).toBe(true);
      expect(syncRes.snapshot?.views).toBe(9800);
      expect(syncRes.snapshot?.subscribersTotal).toBe(5300);

      // Verify unapproved publisher is blocked unless force=true or auto_after_verified+verified
      const lockedPublisher = ig.createGraphPublisher({
        accountId: 'ig_biz_1',
        autonomy: {
          autonomyPolicy: 'approval_required',
          accountVerified: false,
          checkBudget: () => ({ allowed: true }),
        },
      });
      await expect(
        lockedPublisher({
          projectId: 'proj-ig',
          platform: 'instagram',
          payload: { title: 'Reel', videoUrl: 'https://cdn.example.com/reel.mp4' },
        })
      ).rejects.toThrow(/human approval/i);

      // Approved / verified 2-step container publish succeeds
      const verifiedPublisher = ig.createGraphPublisher({
        accountId: 'ig_biz_1',
        autonomy: {
          autonomyPolicy: 'auto_after_verified',
          accountVerified: true,
          checkBudget: () => ({ allowed: true }),
        },
      });
      const pubRes = await verifiedPublisher({
        projectId: 'proj-ig',
        platform: 'instagram',
        payload: { title: 'Reel', videoUrl: 'https://cdn.example.com/reel.mp4' },
      });
      expect(pubRes.postId).toBe('ig-post-77');
      expect(pubRes.metadata?.creationId).toBe('container-1');

      // Enforce 50 posts/24h rolling cap
      for (let i = 1; i < INSTAGRAM_DAILY_POST_CAP; i++) {
        ig.recordLocalPublishTimestamp('ig_biz_1');
      }
      await expect(
        verifiedPublisher({
          projectId: 'proj-ig',
          platform: 'instagram',
          payload: { title: '51st Reel', videoUrl: 'https://cdn.example.com/reel51.mp4' },
        })
      ).rejects.toThrow(/50\/50/);
    });
  });

  describe('DevAnalyticsConnector (CSV, GitHub, Plausible)', () => {
    it('imports Play/App Store CSV and syncs GitHub REST activity into eco_app_metric_snapshots', async () => {
      const fetchMock = vi.fn(async (input: string | URL | Request): Promise<Response> => {
        const url = String(input);
        if (url.endsWith('/repos/shiraj/gym-mentor')) {
          return jsonResponse({ open_issues_count: 4 });
        }
        if (url.includes('/commits?')) {
          return jsonResponse([
            { commit: { message: 'feat(watch): add Wear OS tile' } },
            { commit: { message: 'feat(sheets): SyncSchemaV2 cardio' } },
            { commit: { message: 'chore: bump deps' } },
          ]);
        }
        throw new Error(`Unexpected GitHub URL: ${url}`);
      });

      const dev = new DevAnalyticsConnector({
        repo,
        runtime,
        vault,
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      const product = await repo.upsertAppProduct({
        appId: 'gym_mentor',
        projectId: null,
        departmentId: 'dept-apps',
        name: 'AI Gym Mentor',
        kind: 'mobile_app',
        platforms: ['android'],
        status: 'active',
        activeVersion: '2.1.0',
        isFeaturedActive: true,
        exePath: null,
        uriScheme: null,
        webUrl: null,
        repoUrl: 'https://github.com/shiraj/gym-mentor',
        driveFolderId: null,
        spreadsheetId: null,
        allowedActions: [],
      });

      const csv = [
        'Date,Daily Device Installs,Active Device Installs,Revenue',
        '2026-12-24,120,890,$45.50',
        '2026-12-25,180,940,$62.00',
      ].join('\n');

      const csvRes = await dev.importStoreAnalyticsCsv({
        productId: product.id,
        csvContent: csv,
        store: 'google_play',
      });
      expect(csvRes.rowsImported).toBe(2);
      expect(csvRes.latestSnapshot?.downloadsTotal).toBe(300);
      expect(csvRes.latestSnapshot?.activeUsers).toBe(940);
      expect(csvRes.latestSnapshot?.revenueUsd).toBe(62);

      const ghRes = await dev.syncGitHubRepoActivity({
        productId: product.id,
        owner: 'shiraj',
        repo: 'gym-mentor',
      });
      expect(ghRes.snapshot?.featuresAddedCount).toBe(2);
      expect(ghRes.snapshot?.bugsOpenCount).toBe(4);
      // Preserves existing store download totals when GitHub sync runs!
      expect(ghRes.snapshot?.downloadsTotal).toBe(300);
    });
  });

  describe('FreelanceConnector (Strict Green-Zone Compliance)', () => {
    it('ingests Freelancer API + job alert emails deduplicated and strictly forbids auto-submission', async () => {
      expect(FREELANCE_COMPLIANCE_ZONE).toBe('green_zone_only');
      expect(FREELANCE_AUTO_BID_FORBIDDEN).toBe(true);

      const fetchMock = vi.fn(
        async (): Promise<Response> =>
          jsonResponse({
            result: {
              projects: [
                {
                  id: 991122,
                  title: 'Flutter Wear OS Health App',
                  preview_description: 'Need Flutter + TypeScript + Health Connect expert',
                  seo_url: 'flutter/wear-os-health-app',
                  budget: { minimum: 1000, maximum: 2500 },
                  currency: { code: 'USD' },
                },
              ],
            },
          })
      );

      const fl = new FreelanceConnector({
        repo,
        runtime,
        vault,
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      // Zero unattended auto-submit allowed
      await expect(fl.fetchFreelancerApiLeads({ query: 'flutter', autoSubmit: true })).rejects.toThrow(
        /Green-Zone Compliance Violation/i
      );

      const apiRes = await fl.fetchFreelancerApiLeads({
        query: 'flutter',
        skills: ['flutter', 'typescript', 'health connect'],
      });
      expect(apiRes.autoSubmitEnabled).toBe(false);
      expect(apiRes.ingestedLeads).toHaveLength(1);

      // Re-running deduplicates cleanly
      const apiRes2 = await fl.fetchFreelancerApiLeads({ query: 'flutter' });
      expect(apiRes2.ingestedLeads).toHaveLength(0);
      expect(apiRes2.dedupedCount).toBe(1);

      // Upwork email alert parser
      const emailRes = await fl.ingestJobAlertEmails({
        emails: [
          {
            id: 'mail-1',
            from: 'donotreply@upwork.com',
            subject: 'New Job Alert: Build Electron + React Dashboard',
            bodyText: 'Budget: $1,200 - $3,000. Apply here: https://www.upwork.com/jobs/~01abcdef',
          },
        ],
        skills: ['electron', 'react'],
      });
      expect(emailRes.ingestedLeads).toHaveLength(1);
      expect(emailRes.ingestedLeads[0].platform).toBe('upwork');
      expect(emailRes.ingestedLeads[0].budgetMin).toBe(1200);
      expect(emailRes.ingestedLeads[0].budgetMax).toBe(3000);

      // Human-in-the-loop draft only (status='draft', submittedAt=null, requiresManualSubmission=true)
      const handoff = await fl.createHumanReviewProposalDraft({
        leadId: emailRes.ingestedLeads[0].id,
        coverLetterMd: 'Hi! I build production Electron + React systems.',
        bidAmount: 2200,
      });
      expect(handoff.requiresManualSubmission).toBe(true);
      expect(handoff.proposal.status).toBe('draft');
      expect(handoff.proposal.submittedAt).toBeNull();
      expect(handoff.openJobUrl).toBe('https://www.upwork.com/jobs/~01abcdef');

      await expect(
        fl.createHumanReviewProposalDraft({
          leadId: emailRes.ingestedLeads[0].id,
          coverLetterMd: 'Auto bid attempt',
          autoSubmit: true,
        })
      ).rejects.toThrow(/Green-Zone Compliance Violation/i);
    });
  });

  describe('HealthSyncConnector & Wear OS watch_connectivity + 3-Tile JSON', () => {
    it('handles Health Connect, Gym Mentor watch_connectivity, Wear OS 3-Tile JSON, and Drive snapshot fallback', async () => {
      const health = new HealthSyncConnector({ repo, runtime, vault });

      // 1. Health Connect steps + sleep ingestion
      await health.ingestHealthConnectBatch({
        dateKey: '2026-12-25',
        sourceDevice: 'step_count_android',
        steps: 9200,
        goalSteps: 10000,
        distanceKm: 6.8,
        activeMinutes: 46,
        calories: 390,
        sleepHours: 7.5,
        moodScore: 4,
      });

      // 2. Gym Mentor watch_connectivity: hr_update + standalone_workout_dump + active_plan_sync
      const hrRes = await health.ingestGymMentorWatchMessage({
        type: 'hr_update',
        bpm: 148,
        workoutSyncId: 'watch-wk-1',
        deviceName: 'Pixel Watch 3',
      });
      expect(hrRes.type).toBe('hr_update');
      const hrSnap = runtime.getCachedSnapshot<{ bpm: number }>('wearos:gym_mentor', 'latest_hr');
      expect(hrSnap.data?.bpm).toBe(148);

      const dumpRes = await health.ingestGymMentorWatchMessage({
        type: 'standalone_workout_dump',
        workoutSyncId: 'watch-wk-1',
        dateKey: '2026-12-25',
        workoutName: 'Pull Day Watch',
        durationMinutes: 55,
        avgHr: 136,
        peakHr: 162,
        sets: [
          { exerciseName: 'Pull-Ups', setNumber: 1, weight: 0, reps: 12, isPr: true },
          { exerciseName: 'Barbell Row', setNumber: 1, weight: 70, reps: 10 },
        ],
      });
      expect(dumpRes.type).toBe('standalone_workout_dump');
      if (dumpRes.type === 'standalone_workout_dump') {
        expect(dumpRes.workoutsUpserted).toBe(2);
      }

      const planRes = await health.ingestGymMentorWatchMessage({
        type: 'active_plan_sync',
        dateKey: '2026-12-25',
      });
      expect(planRes.type).toBe('active_plan_sync');
      if (planRes.type === 'active_plan_sync') {
        expect(planRes.plan.recentExercises.length).toBeGreaterThanOrEqual(2);
        expect(planRes.plan.dailyStepGoal).toBe(10000);
      }

      // 3. Wear OS 3-Tile JSON Formatter
      const tiles = await health.buildWearOsTilesPayload('2026-12-25');
      expect(tiles.schemaVersion).toBe(1);
      expect(tiles.tiles.dailyScoreStepsRing.steps).toBe(9200);
      expect(tiles.tiles.dailyScoreStepsRing.stepsPct).toBe(92);
      expect(tiles.tiles.dailyScoreStepsRing.exerciseMinutes).toBe(55);
      expect(tiles.tiles.top3Tasks.tileId).toBe('top3_tasks');
      expect(tiles.tiles.quickExerciseJarvis.offWristPublishLocked).toBe(true);
      expect(tiles.tiles.quickExerciseJarvis.sttEndpoint).toBe('/api/stt/stream');

      // 4. Single-file Drive snapshot fallback
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-snap-'));
      const snapFile = path.join(tmpDir, 'snapshot.json');
      try {
        fs.writeFileSync(snapFile, JSON.stringify({ dateKey: '2026-12-25', steps: 10500, activeMinutes: 60 }), 'utf-8');
        const fb = await health.importDriveSnapshotFallback(snapFile);
        expect(fb.imported).toBe(true);
        expect(fb.healthLog?.steps).toBe(10500);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });
});
