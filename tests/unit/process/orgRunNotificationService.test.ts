import { showNotification } from '@process/bridge/notificationBridge';
import { emitOrgEvent, onOrgEvent } from '@process/services/org/orgEventBus';
import { OrgNotificationCenter } from '@process/services/org/orgNotificationCenter';
import { handleOrgRunNotification, registerOrgRunNotifications } from '@process/services/org/orgRunNotificationService';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@process/bridge/notificationBridge', () => ({ showNotification: vi.fn() }));

describe('org run notifications', () => {
  it('routes a desktop notification to the run inbox', async () => {
    await handleOrgRunNotification({
      type: 'org.runProgress',
      payload: { runId: 'r1', status: 'failed', message: 'private details' },
      timestamp: 0,
      seq: 1,
    });
    expect(showNotification).toHaveBeenCalledWith({ title: 'Org run failed', body: '', run_id: 'r1' });
  });

  it('uses existing notification channels for a failed run', async () => {
    const send = vi.fn().mockResolvedValue(true);
    const center = new OrgNotificationCenter({}, new Map([['desktop', { name: 'desktop', send }]]));
    await handleOrgRunNotification(
      {
        type: 'org.runProgress',
        payload: { runId: 'r1', status: 'failed', message: 'Needs review' },
        timestamp: 0,
        seq: 1,
      },
      center
    );
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ event: 'run_failed', runId: 'r1', body: '' }));
  });

  it('notifies completion without enabling desktop by default', async () => {
    const send = vi.fn().mockResolvedValue(true);
    const center = new OrgNotificationCenter({}, new Map([['desktop', { name: 'desktop', send }]]));
    await handleOrgRunNotification(
      { type: 'org.runProgress', payload: { runId: 'r1', status: 'completed' }, timestamp: 0, seq: 1 },
      center
    );
    expect(center.getInApp()[0].event).toBe('job_completed');
    expect(send).not.toHaveBeenCalled();
  });

  it('ignores progress and malformed approval events', async () => {
    const center = new OrgNotificationCenter();
    await handleOrgRunNotification(
      { type: 'org.runProgress', payload: { runId: 'r1', status: 'running' }, timestamp: 0, seq: 1 },
      center
    );
    await handleOrgRunNotification(
      { type: 'org.approvalRequested', payload: { status: 'waiting' }, timestamp: 0, seq: 2 },
      center
    );
    expect(center.getInApp()).toEqual([]);
  });

  it('does not expose approval descriptions in OS notifications', async () => {
    const send = vi.fn().mockResolvedValue(true);
    const center = new OrgNotificationCenter({}, new Map([['desktop', { name: 'desktop', send }]]));
    await handleOrgRunNotification(
      {
        type: 'org.approvalRequested',
        payload: { runId: 'r1', description: 'delete secret credentials' },
        timestamp: 0,
        seq: 1,
      },
      center
    );
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ body: '', runId: 'r1' }));
  });

  it.each([null, undefined, { runId: '', status: 'failed' }, { runId: 1, status: 'failed' }])(
    'ignores malformed payloads without notifying: %j',
    async (payload) => {
      const send = vi.fn().mockResolvedValue(true);
      const center = new OrgNotificationCenter({}, new Map([['desktop', { name: 'desktop', send }]]));
      await handleOrgRunNotification({ type: 'org.runProgress', payload, timestamp: 0, seq: 1 }, center);
      expect(send).not.toHaveBeenCalled();
    }
  );

  it('subscribes and unsubscribes without affecting other listeners', () => {
    const center = new OrgNotificationCenter();
    const unsubscribe = registerOrgRunNotifications(center);
    const other = vi.fn();
    const unsubscribeOther = onOrgEvent(other);
    emitOrgEvent('org.approvalRequested', { runId: 'r1', requestId: 'a1' });
    expect(other).toHaveBeenCalledOnce();
    unsubscribe();
    unsubscribeOther();
    expect(center.getInApp().at(-1)?.event).toBe('approval_requested');
  });
});
