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

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  sound: 'default';
  data?: Record<string, unknown>;
}

export function buildExpoPushMessages(
  records: MobilePushTokenRecord[],
  title: string,
  body: string,
  data?: Record<string, unknown>
): ExpoPushMessage[] {
  const safeBody = body.length > 500 ? `${body.slice(0, 497)}...` : body;
  return records
    .filter((r) => isValidExpoPushToken(r.token))
    .map((r) => Object.assign({ to: r.token, title, body: safeBody, sound: `default` as const }, data ? { data } : {}));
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
  async send(title: string, body: string, data?: Record<string, unknown>): Promise<number> {
    try {
      const records = await this.store.load();
      const messages = buildExpoPushMessages(records, title, body, data);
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
}

export const orgMobilePushService = new OrgMobilePushService();
