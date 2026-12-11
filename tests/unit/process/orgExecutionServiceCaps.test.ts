/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process Organization turn runaway limits (Phase R2): the tool-call
 * cap is enforced in main on distinct tool-call frames, and brokered
 * permission decisions resolve exactly the pending request they target.
 */

import { afterEach, describe, expect, it } from 'vitest';
import {
  OrgTurnFrameTracker,
  _resetOrgDirectivePermissionsForTests,
  resolveOrgDirectivePermission,
} from '@/process/services/org/orgExecutionService';
import { ORG_RUNAWAY_CAPS } from '@/process/services/org/orgExecutionEngine';

afterEach(() => {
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

describe('resolveOrgDirectivePermission', () => {
  it('returns false for unknown or already-resolved requests', () => {
    expect(resolveOrgDirectivePermission('no-such-request', { allowed: true })).toBe(false);
  });
});
