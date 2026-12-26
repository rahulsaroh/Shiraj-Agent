/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Org notification center.
 *
 * Dispatches org events (approvals, failures, budget alerts, job completion,
 * mentions) to delivery channels: in-app store, desktop notification, and the
 * existing remote channels (Telegram/Slack/Discord via pluggable drivers).
 * Per-event opt-in settings control which channels receive each event type.
 *
 * Drivers are injectable so the center is unit-testable under Node with mock
 * channels; no DOM/Electron imports here.
 */
export type NotificationChannel = 'in-app' | 'desktop' | 'telegram' | 'slack' | 'discord';

export type NotificationEvent =
  | 'approval_requested'
  | 'run_failed'
  | 'budget_alert'
  | 'job_completed'
  | 'mention'
  | 'triage_digest_ready'
  | 'triage_urgent_message'
  | 'triage_approval_needed'
  | 'triage_auth_expired';

export interface NotificationPayload {
  id: string;
  event: NotificationEvent;
  title: string;
  body: string;
  timestamp: number;
  orgId?: string;
  departmentId?: string;
  projectId?: string;
  runId?: string;
  read: boolean;
}

export interface NotificationChannelDriver {
  readonly name: NotificationChannel;
  send(payload: NotificationPayload): Promise<boolean>;
}

export interface PerEventChannelSettings {
  [key: string]: boolean;
}

export interface NotificationSettings {
  enabled: boolean;
  /** event -> channel -> enabled */
  perEvent: Record<NotificationEvent, PerEventChannelSettings>;
}

const DEFAULT_SETTINGS: NotificationSettings = {
  enabled: true,
  perEvent: {
    approval_requested: { 'in-app': true, desktop: true, telegram: true, slack: false, discord: false },
    run_failed: { 'in-app': true, desktop: true, telegram: true, slack: true, discord: true },
    budget_alert: { 'in-app': true, desktop: true, telegram: true, slack: true, discord: false },
    job_completed: { 'in-app': true, desktop: false, telegram: false, slack: false, discord: false },
    mention: { 'in-app': true, desktop: true, telegram: true, slack: true, discord: true },
    triage_digest_ready: { 'in-app': true, desktop: true, telegram: true, slack: false, discord: false },
    triage_urgent_message: { 'in-app': true, desktop: true, telegram: true, slack: false, discord: false },
    triage_approval_needed: { 'in-app': true, desktop: true, telegram: true, slack: false, discord: false },
    triage_auth_expired: { 'in-app': true, desktop: true, telegram: false, slack: false, discord: false },
  },
};

function createId(): string {
  return `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export class OrgNotificationCenter {
  private readonly settings: NotificationSettings;
  private readonly drivers: Map<NotificationChannel, NotificationChannelDriver>;
  private readonly inApp: NotificationPayload[] = [];

  constructor(
    settings: Partial<NotificationSettings> = {},
    drivers: Map<NotificationChannel, NotificationChannelDriver> = new Map()
  ) {
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...settings,
      perEvent: { ...DEFAULT_SETTINGS.perEvent, ...settings.perEvent },
    };
    this.drivers = drivers;
  }

  /** Current notification settings. */
  getSettings(): NotificationSettings {
    return this.settings;
  }

  /** Update settings (merge). */
  updateSettings(patch: Partial<NotificationSettings>): void {
    this.settings.enabled = patch.enabled ?? this.settings.enabled;
    if (patch.perEvent) {
      for (const [event, channels] of Object.entries(patch.perEvent)) {
        this.settings.perEvent[event as NotificationEvent] = {
          ...this.settings.perEvent[event as NotificationEvent],
          ...channels,
        };
      }
    }
  }

  /** All unread in-app notifications (newest first). */
  getInApp(unreadOnly = true): NotificationPayload[] {
    const list = [...this.inApp].toSorted((a, b) => b.timestamp - a.timestamp);
    return unreadOnly ? list.filter((n) => !n.read) : list;
  }

  /** Mark an in-app notification as read. */
  markRead(id: string): boolean {
    const n = this.inApp.find((x) => x.id === id);
    if (!n) return false;
    n.read = true;
    return true;
  }

  /** Dispatch an event to all enabled channels. Returns per-channel results. */
  async notify(
    event: NotificationEvent,
    title: string,
    body: string,
    opts: {
      orgId?: string;
      departmentId?: string;
      projectId?: string;
      runId?: string;
    } = {}
  ): Promise<Record<NotificationChannel, boolean>> {
    const results: Record<NotificationChannel, boolean> = {
      'in-app': false,
      desktop: false,
      telegram: false,
      slack: false,
      discord: false,
    };

    if (!this.settings.enabled) return results;

    const channels = this.settings.perEvent[event];
    const payload: NotificationPayload = {
      id: createId(),
      event,
      title,
      body,
      timestamp: Date.now(),
      ...opts,
      read: false,
    };

    // In-app channel: store locally.
    if (channels['in-app']) {
      this.inApp.push(payload);
      results['in-app'] = true;
    }

    // Remote channels: dispatch via drivers.
    for (const channel of ['desktop', 'telegram', 'slack', 'discord'] as const) {
      if (!channels[channel]) continue;
      const driver = this.drivers.get(channel);
      if (!driver) continue;
      try {
        results[channel] = await driver.send(payload);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error(`[OrgNotificationCenter] ${channel} driver failed:`, err);
        results[channel] = false;
      }
    }

    return results;
  }

  /** Convenience: notify a failed run. */
  async notifyRunFailed(opts: {
    orgId?: string;
    departmentId?: string;
    projectId?: string;
    runId?: string;
    message?: string;
  }): Promise<Record<NotificationChannel, boolean>> {
    return this.notify('run_failed', 'Org run failed', opts.message ?? 'An org run failed.', {
      orgId: opts.orgId,
      departmentId: opts.departmentId,
      projectId: opts.projectId,
      runId: opts.runId,
    });
  }

  /** Convenience: notify a budget alert. */
  async notifyBudgetAlert(opts: {
    orgId?: string;
    departmentId?: string;
    projectId?: string;
    runId?: string;
    message?: string;
  }): Promise<Record<NotificationChannel, boolean>> {
    return this.notify('budget_alert', 'Org budget alert', opts.message ?? 'An org budget threshold was reached.', {
      orgId: opts.orgId,
      departmentId: opts.departmentId,
      projectId: opts.projectId,
      runId: opts.runId,
    });
  }
}
