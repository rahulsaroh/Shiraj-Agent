/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';
import { ConnectorCredentialVault } from '@process/services/connectors/connectorCredentialVault';
import { CompanionSyncService } from '@process/services/ecosystem/companionSyncService';
import { OrgJobQueueService } from '@process/services/ecosystem/orgJobQueueService';
import {
  executeWatchTelegramCommand,
  isBlockedWatchPublishCallback,
  WATCH_PUBLISH_BLOCK_MESSAGE,
} from '@process/services/org/orgTelegramService';
import {
  buildWatchActionPayload,
  OrgMobilePushService,
  type ExpoPushMessage,
} from '@process/services/org/orgMobilePush';

describe('Tier W1 Universal Smartwatch Actions (Telegram & Expo Push)', () => {
  let db: ISqliteDriver;
  let companionSync: CompanionSyncService;
  let queue: OrgJobQueueService;

  beforeEach(() => {
    db = createInMemoryTestDb();
    companionSync = new CompanionSyncService({
      driver: db,
      vault: new ConnectorCredentialVault({ driver: db }),
    });
    queue = new OrgJobQueueService(db, { powerBlocker: null, powerMonitor: null });
  });

  afterEach(() => {
    queue.dispose();
    db.close();
  });

  it('persists /log habit, mood, steps, workout into SQLite and returns bracket-free /briefing', async () => {
    const mockTasks = [
      { id: 't-1', title: 'Review YouTube Draft (v2)', status: 'planned' as const },
      { id: 't-2', title: 'Ship Gym Mentor Sync', status: 'in_progress' as const },
    ];
    const updateTask = vi.fn(async () => ({}) as never);
    const deps = {
      companionSync,
      taskService: {
        listTasks: vi.fn(async () => ({ tasks: mockTasks as never, total: mockTasks.length, hasMore: false })),
        updateTask,
      },
      pauseAll: async (reason: string, actor?: string) => queue.pauseAll(reason, actor),
      resumeAll: async () => queue.resumeAll(),
      getPauseState: async () => queue.getPauseState(),
    };

    const habitRes = await executeWatchTelegramCommand('/log habit Meditation', 'WatchUser', deps);
    expect(habitRes.handled).toBe(true);
    if (habitRes.handled) expect(habitRes.reply).toContain('Meditation');

    const moodRes = await executeWatchTelegramCommand('/log mood 5 Energized after run', 'WatchUser', deps);
    expect(moodRes.handled).toBe(true);
    if (moodRes.handled) expect(moodRes.reply).toContain('5/5');

    const stepsRes = await executeWatchTelegramCommand('/log steps 9250', 'WatchUser', deps);
    expect(stepsRes.handled).toBe(true);

    const workoutRes = await executeWatchTelegramCommand('/log workout 45 Push Day', 'WatchUser', deps);
    expect(workoutRes.handled).toBe(true);

    // /done completes matching task
    const doneRes = await executeWatchTelegramCommand('/done Gym Mentor', 'WatchUser', deps);
    expect(doneRes.handled).toBe(true);
    expect(updateTask).toHaveBeenCalledWith(
      expect.objectContaining({ id: 't-2', status: 'completed', actorName: 'WatchUser' })
    );

    // /pause and /resume toggle global pauseAll kill switch
    const pauseRes = await executeWatchTelegramCommand('/pause Traveling', 'WatchUser', deps);
    expect(pauseRes.handled).toBe(true);
    expect(queue.getPauseState().paused).toBe(true);

    // /briefing is concise and strictly bracket-free (no (), [], {})
    const briefingRes = await executeWatchTelegramCommand('/briefing', 'WatchUser', deps);
    expect(briefingRes.handled).toBe(true);
    if (briefingRes.handled) {
      expect(briefingRes.reply).toContain('9250 steps');
      expect(briefingRes.reply).toContain('1 workouts');
      expect(briefingRes.reply).toContain('1 of 1 habits done');
      expect(briefingRes.reply).toContain('Automation paused');
      expect(briefingRes.reply).not.toMatch(/[()[\]{}]/);
    }

    const resumeRes = await executeWatchTelegramCommand('/resume', 'WatchUser', deps);
    expect(resumeRes.handled).toBe(true);
    expect(queue.getPauseState().paused).toBe(false);
  });

  it('hard-blocks 1-tap public social/YouTube publishing callbacks from smartwatch/Telegram buttons', () => {
    expect(isBlockedWatchPublishCallback('org:publish:yt-123')).toBe(true);
    expect(isBlockedWatchPublishCallback('publish:approve:ig-456')).toBe(true);
    expect(isBlockedWatchPublishCallback('eco:publish:reel-7')).toBe(true);
    expect(isBlockedWatchPublishCallback('org:task_done:t-1')).toBe(false);
    expect(WATCH_PUBLISH_BLOCK_MESSAGE).toBe('Open PC or Mobile App to review guardrails & approve publishing.');
  });

  it('sends Wear OS / Android actionable Expo Push categories while locking public publish off-wrist', async () => {
    const sentPayloads: ExpoPushMessage[][] = [];
    const pushService = new OrgMobilePushService({
      store: {
        load: async () => [{ token: 'ExponentPushToken[watchTestToken12345]', platform: 'android', updatedAt: 1 }],
        save: async () => true,
      },
      fetchFn: async (_url, init) => {
        sentPayloads.push(JSON.parse(init.body) as ExpoPushMessage[]);
        return { ok: true, json: async () => ({ data: [{ status: 'ok' }] }) };
      },
    });

    await pushService.notifyTop3Task({ id: 'task-99', title: 'Finish Video Script' });
    await pushService.notifyWorkoutReminder({ defaultMinutes: 45, title: 'Pull Day' });
    await pushService.notifyApprovalAlert({
      id: 'pub-1',
      kind: 'youtube_publish',
      title: 'Publish Tech Video #12',
      isPublicPublish: true,
    });

    expect(sentPayloads).toHaveLength(3);

    // Top-3 task carries Complete + Pause All
    const top3Msg = sentPayloads[0][0];
    expect(top3Msg.categoryId).toBe('top3_task');
    expect((top3Msg.data as { actions: Array<{ label: string }> }).actions.map((a) => a.label)).toEqual([
      'Complete',
      'Pause All',
    ]);

    // Workout reminder carries Log 45m
    const workoutMsg = sentPayloads[1][0];
    expect(workoutMsg.categoryId).toBe('workout_reminder');
    expect((workoutMsg.data as { actions: Array<{ label: string }> }).actions[0].label).toBe('Log 45m');

    // Public publish approval alert MUST NOT include an approve button (locked off-wrist)
    const publishMsg = sentPayloads[2][0];
    expect(publishMsg.categoryId).toBe('approval_alert');
    const pubData = publishMsg.data as {
      offWristPublishLocked: boolean;
      actions: Array<{ id: string; label: string }>;
    };
    expect(pubData.offWristPublishLocked).toBe(true);
    expect(pubData.actions.some((a) => /approve|publish/i.test(a.id))).toBe(false);
    expect(pubData.actions[0].label).toBe('Review on PC/Phone');

    // Direct helper check for morning_briefing
    const briefingPayload = buildWatchActionPayload('morning_briefing');
    expect(briefingPayload.category).toBe('morning_briefing');
    expect(briefingPayload.offWristPublishLocked).toBe(true);
  });
});
