/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Mobile (Expo) push notification delivery for organization alerts.
 *
 * Stores Expo push tokens registered by paired mobile devices and sends
 * best-effort pushes via the Expo Push Service when:
 * - an approval is requested (shell/file action awaiting a decision),
 * - an org run completes or fails.
 *
 * Delivery is fire-and-forget: failures (including a missing network or an
 * unregistered device) never block org execution. `DeviceNotRegistered`
 * tickets prune the stale token automatically.
 *
 * The store and fetch function are injectable so the service is unit-testable
 * without SQLite or network access.
 */
import { createLogger } from '@/common/utils/logger';
import { orgStorageService } from './orgStorageService';

const logger = createLogger('orgMobilePush');

export const MOBILE_PUSH_TOKEN_KEY = 'aionui:org-mobile-push-tokens';
const MAX_STORED_TOKENS = 10;
const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const MAX_TOKEN_LENGTH = 512;

export interface MobilePushTokenRecord {
  token: string;
  platform?: string;
  updatedAt: number;
}

export interface MobilePushTokenStore {
  load: () => Promise<MobilePushTokenRecord[]>;
  save: (records: MobilePushTokenRecord[]) => Promise<boolean>;
}

type FetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string }
) => Promise<{
  ok: boolean;
  json: () => Promise<unknown>;
}>;

const defaultStore: MobilePushTokenStore = {
  async load() {
    try {
      const raw = await orgStorageService.loadData(MOBILE_PUSH_TOKEN_KEY, true);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (r): r is MobilePushTokenRecord =>
          typeof r === 'object' && r !== null && typeof (r as MobilePushTokenRecord).token === 'string'
      );
    } catch {
      return [];
    }
  },
  async save(records) {
    return orgStorageService.saveData(MOBILE_PUSH_TOKEN_KEY, JSON.stringify(records), true);
  },
};

/** Validate an Expo push token shape (`ExponentPushToken[...]` / `ExpoPushToken[...]`). */
export function isValidExpoPushToken(token: unknown): token is string {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) return false;
  // Anchored shape check also rejects whitespace/control characters.
  return /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{8,}\]$/u.test(token);
}

export type WatchNotificationCategory = 'morning_briefing' | 'top3_task' | 'approval_alert' | 'workout_reminder';

export type WatchNotificationAction = {
  id: string;
  label: string;
  kind: 'complete_task' | 'log_workout' | 'pause_all' | 'open_app';
  payload?: Record<string, unknown>;
};

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  sound: 'default';
  categoryId?: WatchNotificationCategory;
  data?: Record<string, unknown>;
}

export function buildExpoPushMessages(
  records: MobilePushTokenRecord[],
  title: string,
  body: string,
  data?: Record<string, unknown>,
  categoryId?: WatchNotificationCategory
): ExpoPushMessage[] {
  const safeBody = body.length > 500 ? `${body.slice(0, 497)}...` : body;
  return records
    .filter((r) => isValidExpoPushToken(r.token))
    .map((r) =>
      Object.assign(
        { to: r.token, title, body: safeBody, sound: `default` as const },
        categoryId ? { categoryId } : {},
        data ? { data } : {}
      )
    );
}

/** Build structured Wear OS / Android actionable notification metadata (public publish always locked off-wrist). */
export function buildWatchActionPayload(
  category: WatchNotificationCategory,
  options: {
    taskId?: string;
    approvalId?: string;
    isPublicPublish?: boolean;
    defaultWorkoutMinutes?: number;
    workoutTitle?: string;
  } = {}
): {
  category: WatchNotificationCategory;
  offWristPublishLocked: true;
  actions: WatchNotificationAction[];
} {
  switch (category) {
    case 'morning_briefing':
      return {
        category,
        offWristPublishLocked: true,
        actions: [
          { id: 'open_briefing', label: 'Open Briefing', kind: 'open_app', payload: { route: '/m' } },
          { id: 'pause_all', label: 'Pause All', kind: 'pause_all' },
        ],
      };
    case 'top3_task':
      return {
        category,
        offWristPublishLocked: true,
        actions: [
          {
            id: 'complete_task',
            label: 'Complete',
            kind: 'complete_task',
            payload: options.taskId ? { taskId: options.taskId } : undefined,
          },
          { id: 'pause_all', label: 'Pause All', kind: 'pause_all' },
        ],
      };
    case 'workout_reminder': {
      const minutes = options.defaultWorkoutMinutes ?? 45;
      return {
        category,
        offWristPublishLocked: true,
        actions: [
          {
            id: 'log_workout',
            label: `Log ${minutes}m`,
            kind: 'log_workout',
            payload: { minutes, title: options.workoutTitle ?? 'Workout' },
          },
          { id: 'open_life', label: 'Open Life', kind: 'open_app', payload: { route: '/m/log' } },
        ],
      };
    }
    case 'approval_alert':
      // Public social/YouTube publishing is NEVER 1-tap approvable from smartwatch notifications.
      return {
        category,
        offWristPublishLocked: true,
        actions: [
          {
            id: 'review_on_app',
            label: options.isPublicPublish ? 'Review on PC/Phone' : 'Review Approval',
            kind: 'open_app',
            payload: { route: '/m/approvals', ...(options.approvalId ? { approvalId: options.approvalId } : {}) },
          },
          { id: 'pause_all', label: 'Pause All', kind: 'pause_all' },
        ],
      };
  }
}

export interface OrgMobilePushDeps {
  store?: MobilePushTokenStore;
  fetchFn?: FetchFn;
  now?: () => number;
}

export class OrgMobilePushService {
  private readonly store: MobilePushTokenStore;
  private readonly fetchFn: FetchFn;
  private readonly now: () => number;

  constructor(deps: OrgMobilePushDeps = {}) {
    this.store = deps.store ?? defaultStore;
    this.fetchFn = deps.fetchFn ?? ((url, init) => fetch(url, init) as unknown as ReturnType<FetchFn>);
    this.now = deps.now ?? Date.now;
  }

  /** Register (or refresh) a device push token. Returns false for invalid tokens. */
  async registerToken(token: unknown, platform?: unknown): Promise<boolean> {
    if (!isValidExpoPushToken(token)) return false;
    const records = await this.store.load();
    const existing = records.filter((r) => r.token !== token);
    existing.push({
      token,
      ...(typeof platform === 'string' && platform.length <= 32 ? { platform } : {}),
      updatedAt: this.now(),
    });
    const trimmed = existing.slice(-MAX_STORED_TOKENS);
    return this.store.save(trimmed);
  }

  /** Remove a device push token (device revocation / unpair). */
  async revokeToken(token: unknown): Promise<boolean> {
    if (typeof token !== 'string' || !token) return false;
    const records = await this.store.load();
    const next = records.filter((r) => r.token !== token);
    if (next.length === records.length) return true;
    return this.store.save(next);
  }

  async listTokens(): Promise<MobilePushTokenRecord[]> {
    return this.store.load();
  }

  /**
   * Send a push to every registered device. Best-effort: logs and swallows
   * all errors, prunes tokens Expo reports as `DeviceNotRegistered`.
   * Returns the number of devices successfully notified.
   */
  async send(
    title: string,
    body: string,
    data?: Record<string, unknown>,
    categoryId?: WatchNotificationCategory
  ): Promise<number> {
    try {
      const records = await this.store.load();
      const messages = buildExpoPushMessages(records, title, body, data, categoryId);
      if (messages.length === 0) return 0;

      const response = await this.fetchFn(EXPO_PUSH_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(messages),
      });
      if (!response.ok) {
        logger.warn('[orgMobilePush] Expo push request failed with status %s', String(response.ok));
        return 0;
      }

      const payload = (await response.json()) as {
        data?: Array<{ status?: string; message?: string; details?: { error?: string } }>;
      };
      const tickets = Array.isArray(payload?.data) ? payload.data : [];
      const deadIndexes = new Set<number>();
      tickets.forEach((ticket, index) => {
        if (ticket?.status === 'error' && ticket?.details?.error === 'DeviceNotRegistered') {
          deadIndexes.add(index);
        }
      });
      if (deadIndexes.size > 0) {
        const remaining = records.filter((_, i) => !deadIndexes.has(i));
        await this.store.save(remaining).catch(() => false);
        logger.info('[orgMobilePush] Pruned %d unregistered push token(s)', deadIndexes.size);
      }
      return messages.length - deadIndexes.size;
    } catch (err) {
      logger.warn('[orgMobilePush] Failed to send Expo push:', err);
      return 0;
    }
  }

  /** Approval-request push (kind + project context, no secrets beyond the reason). */
  async notifyApprovalRequest(info: {
    projectId: string;
    kind: string;
    reason: string;
    requestId: string;
  }): Promise<number> {
    return this.send(
      'Approval Requested',
      `${info.kind} approval needed for project ${info.projectId}: ${info.reason}`,
      {
        type: 'approval_request',
        projectId: info.projectId,
        kind: info.kind,
        requestId: info.requestId,
      }
    );
  }

  async notifyTaskFailed(directiveId: string, message: string): Promise<number> {
    return this.send('Task Failed', message || directiveId, { type: 'task_failed', directiveId });
  }

  async notifyTaskCompleted(message: string): Promise<number> {
    return this.send('Task Completed', message, { type: 'task_completed' });
  }

  /** Send a Wear OS / Android actionable Morning Briefing notification. */
  async notifyMorningBriefing(summaryText: string): Promise<number> {
    const watchData = buildWatchActionPayload('morning_briefing');
    return this.send(
      'Good Morning Briefing',
      summaryText,
      { type: 'morning_briefing', ...watchData },
      'morning_briefing'
    );
  }

  /** Send an actionable Top-3 Task notification with 1-tap Complete & Pause All actions. */
  async notifyTop3Task(task: { id: string; title: string }): Promise<number> {
    const watchData = buildWatchActionPayload('top3_task', { taskId: task.id });
    return this.send('Top 3 Focus', task.title, { type: 'top3_task', taskId: task.id, ...watchData }, 'top3_task');
  }

  /** Send an actionable Workout Reminder with 1-tap Log 45m action. */
  async notifyWorkoutReminder(opts?: { defaultMinutes?: number; title?: string }): Promise<number> {
    const minutes = opts?.defaultMinutes ?? 45;
    const title = opts?.title ?? 'Workout';
    const watchData = buildWatchActionPayload('workout_reminder', {
      defaultWorkoutMinutes: minutes,
      workoutTitle: title,
    });
    return this.send(
      'Workout Reminder',
      `Ready for your ${minutes}m ${title}?`,
      { type: 'workout_reminder', ...watchData },
      'workout_reminder'
    );
  }

  /** Send an Approval Alert — public publish approvals remain locked off-wrist (`Review on PC/Phone` only). */
  async notifyApprovalAlert(info: {
    id: string;
    kind: string;
    title: string;
    isPublicPublish?: boolean;
  }): Promise<number> {
    const watchData = buildWatchActionPayload('approval_alert', {
      approvalId: info.id,
      isPublicPublish: info.isPublicPublish,
    });
    const body = info.isPublicPublish
      ? `${info.title} — Open PC or Mobile App to review guardrails & approve publishing.`
      : `${info.title} awaits your review.`;
    return this.send(
      'Approval Needed',
      body,
      { type: 'approval_alert', approvalId: info.id, kind: info.kind, ...watchData },
      'approval_alert'
    );
  }
}

export const orgMobilePushService = new OrgMobilePushService();
