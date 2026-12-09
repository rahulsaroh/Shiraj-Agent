/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { OrgNotificationCenter } from '@/process/services/org/orgNotificationCenter';
import type { NotificationChannel, NotificationChannelDriver } from '@/process/services/org/orgNotificationCenter';

class MockDriver implements NotificationChannelDriver {
  sent: Array<{ channel: NotificationChannel; payload: Parameters<NotificationChannelDriver['send']>[0] }> = [];
  constructor(
    public readonly name: NotificationChannel,
    public readonly shouldFail = false
  ) {}
  async send(payload: Parameters<NotificationChannelDriver['send']>[0]): Promise<boolean> {
    this.sent.push({ channel: this.name, payload });
    if (this.shouldFail) return false;
    return true;
  }
}

describe('OrgNotificationCenter', () => {
  let center: OrgNotificationCenter;
  let telegram: MockDriver;
  let slack: MockDriver;
  let discord: MockDriver;

  beforeEach(() => {
    telegram = new MockDriver('telegram');
    slack = new MockDriver('slack');
    discord = new MockDriver('discord');
    const drivers = new Map<NotificationChannel, NotificationChannelDriver>([
      ['telegram', telegram],
      ['slack', slack],
      ['discord', discord],
    ]);
    center = new OrgNotificationCenter({}, drivers);
  });

  it('dispatches a failed run to telegram and slack (default opt-in)', async () => {
    const results = await center.notifyRunFailed({
      orgId: 'org-1',
      runId: 'run-1',
      message: 'Directive timed out',
    });
    expect(results.telegram).toBe(true);
    expect(results.slack).toBe(true);
    expect(results['in-app']).toBe(true);
    expect(telegram.sent.length).toBe(1);
    expect(telegram.sent[0].payload.event).toBe('run_failed');
    expect(telegram.sent[0].payload.title).toBe('Org run failed');
    expect(slack.sent.length).toBe(1);
    expect(discord.sent.length).toBe(1); // default opt-in includes discord for run_failed
  });

  it('respects per-event opt-in: disabling telegram drops it', async () => {
    center.updateSettings({
      perEvent: {
        run_failed: { ...center.getSettings().perEvent.run_failed, telegram: false },
      },
    });
    await center.notifyRunFailed({ runId: 'run-1' });
    expect(telegram.sent.length).toBe(0);
    expect(slack.sent.length).toBe(1);
  });

  it('in-app notifications are stored and can be marked read', async () => {
    await center.notifyRunFailed({ runId: 'run-1' });
    const unread = center.getInApp();
    expect(unread.length).toBe(1);
    expect(unread[0].read).toBe(false);
    const marked = center.markRead(unread[0].id);
    expect(marked).toBe(true);
    expect(center.getInApp().length).toBe(0);
  });

  it('driver failure does not throw and reports false', async () => {
    const failing = new MockDriver('slack', true);
    const drivers = new Map<NotificationChannel, NotificationChannelDriver>([['slack', failing]]);
    const c = new OrgNotificationCenter({}, drivers);
    const results = await c.notifyRunFailed({ runId: 'run-1' });
    expect(results.slack).toBe(false);
    expect(c.getInApp().length).toBe(1); // in-app still recorded on c
  });

  it('when notifications are globally disabled, nothing is sent', async () => {
    center.updateSettings({ enabled: false });
    const results = await center.notifyRunFailed({ runId: 'run-1' });
    expect(results.telegram).toBe(false);
    expect(results.slack).toBe(false);
    expect(results['in-app']).toBe(false);
    expect(telegram.sent.length).toBe(0);
    expect(center.getInApp().length).toBe(0);
  });
});
