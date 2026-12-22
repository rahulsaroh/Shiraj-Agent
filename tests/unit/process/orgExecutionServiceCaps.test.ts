/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process Organization turn runaway limits (Phase R2): the tool-call
 * cap is enforced in main on distinct tool-call frames, and brokered
 * permission decisions resolve exactly the pending request they target.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ORG_AGENT_TIMEOUT_SECONDS,
  OrgTurnFrameTracker,
  _resetOrgDirectivePermissionsForTests,
  computeOrgInactivityLimitMs,
  parseOrgAgentTimeoutSeconds,
  readAutoApproveMode,
  resolveOrgDirectivePermission,
} from '@/process/services/org/orgExecutionService';
import { ORG_RUNAWAY_CAPS } from '@/process/services/org/orgExecutionEngine';
import { orgStorageService } from '@/process/services/org/orgStorageService';

afterEach(() => {
  vi.restoreAllMocks();
  _resetOrgDirectivePermissionsForTests();
});

describe('OrgTurnFrameTracker tool-call cap', () => {
  it('counts distinct tool-call msg_ids and exceeds only above the cap', () => {
    const tracker = new OrgTurnFrameTracker();
    for (let i = 1; i <= ORG_RUNAWAY_CAPS.MAX_TOOL_CALLS_PER_TURN; i += 1) {
      expect(tracker.note({ type: 'acp_tool_call', msg_id: `msg-${i}` })).toBe(false);
    }
    expect(tracker.toolCallCount).toBe(ORG_RUNAWAY_CAPS.MAX_TOOL_CALLS_PER_TURN);
    expect(tracker.exceeded).toBe(false);

    expect(tracker.note({ type: 'acp_tool_call', msg_id: `msg-${ORG_RUNAWAY_CAPS.MAX_TOOL_CALLS_PER_TURN + 1}` })).toBe(
      true
    );
    expect(tracker.exceeded).toBe(true);
  });

  it('does not double-count repeated frames for the same tool call', () => {
    const tracker = new OrgTurnFrameTracker(2);
    tracker.note({ type: 'tool_group', msg_id: 'call-1' });
    tracker.note({ type: 'tool_group', msg_id: 'call-1' });
    tracker.note({ type: 'tool_call', msg_id: 'call-1' });
    expect(tracker.toolCallCount).toBe(1);
    expect(tracker.exceeded).toBe(false);
  });

  it('ignores non-tool frames', () => {
    const tracker = new OrgTurnFrameTracker(1);
    tracker.note({ type: 'text', msg_id: 'a' });
    tracker.note({ type: 'content', msg_id: 'b' });
    tracker.note({ type: 'finish', msg_id: 'c' });
    tracker.note({ msg_id: 'd' });
    expect(tracker.toolCallCount).toBe(0);
    expect(tracker.exceeded).toBe(false);
  });

  it('counts frames without msg_id individually', () => {
    const tracker = new OrgTurnFrameTracker(2);
    tracker.note({ type: 'acp_tool_call' });
    tracker.note({ type: 'acp_tool_call' });
    expect(tracker.toolCallCount).toBe(2);
    expect(tracker.note({ type: 'acp_tool_call' })).toBe(true);
  });
});

describe('Organization auto-approval persistence', () => {
  it('honors the JSON-serialized all mode saved by the renderer', async () => {
    vi.spyOn(orgStorageService, 'loadData').mockResolvedValue(JSON.stringify('all'));

    await expect(readAutoApproveMode()).resolves.toBe('all');
  });

  it.each([
    ['legacy all', 'all', 'all'],
    ['legacy read-only', 'read_only', 'read_only'],
    ['plan', 'plan', 'plan'],
    ['json plan', JSON.stringify('plan'), 'plan'],
    ['json yolo', JSON.stringify('yolo'), 'yolo'],
    ['legacy boolean true', 'true', 'yolo'],
    ['off', JSON.stringify('off'), 'none'],
    ['invalid JSON', '{invalid', 'none'],
  ] as const)('reads %s without enabling unintended approvals', async (_name, stored, expected) => {
    vi.spyOn(orgStorageService, 'loadData').mockResolvedValue(stored);

    await expect(readAutoApproveMode()).resolves.toBe(expected);
  });

  it('falls back to manual approval when storage fails', async () => {
    vi.spyOn(orgStorageService, 'loadData').mockRejectedValue(new Error('storage unavailable'));

    await expect(readAutoApproveMode()).resolves.toBe('none');
  });
});

describe('resolveOrgDirectivePermission', () => {
  it('returns false for unknown or already-resolved requests', () => {
    expect(resolveOrgDirectivePermission('no-such-request', { allowed: true })).toBe(false);
  });
});

describe('Organization agent inactivity timeout parsing and limits', () => {
  it('honors 0 (disabled) instead of falling back to default timeout', () => {
    expect(parseOrgAgentTimeoutSeconds(0)).toBe(0);
    expect(parseOrgAgentTimeoutSeconds('0')).toBe(0);
    expect(parseOrgAgentTimeoutSeconds(JSON.stringify(0))).toBe(0);
    expect(computeOrgInactivityLimitMs(0, false)).toBeNull();
    expect(computeOrgInactivityLimitMs(0, true)).toBeNull();
  });

  it('defaults missing or invalid settings to 300s and preserves timeouts larger than 120s before content', () => {
    expect(parseOrgAgentTimeoutSeconds(null)).toBe(DEFAULT_ORG_AGENT_TIMEOUT_SECONDS);
    expect(parseOrgAgentTimeoutSeconds(undefined)).toBe(DEFAULT_ORG_AGENT_TIMEOUT_SECONDS);
    expect(parseOrgAgentTimeoutSeconds('')).toBe(DEFAULT_ORG_AGENT_TIMEOUT_SECONDS);
    expect(computeOrgInactivityLimitMs(300, false)).toBe(300_000);
    expect(computeOrgInactivityLimitMs(60, false)).toBe(120_000);
    expect(computeOrgInactivityLimitMs(60, true)).toBe(60_000);
  });
});
