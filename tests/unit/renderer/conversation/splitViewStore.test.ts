/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_SPLIT_PANES,
  canOpenSplitPane,
  clearSplitPanes,
  closeSplitPane,
  getSplitPanes,
  hasSplitPane,
  openSplitPane,
  resetSplitPanesForTest,
} from '@/renderer/pages/conversation/splitViewStore';

afterEach(() => {
  resetSplitPanesForTest();
});

describe('splitViewStore', () => {
  it('opens panes beside the primary chat (max 3 total)', () => {
    expect(MAX_SPLIT_PANES).toBe(3);
    expect(openSplitPane({ conversationId: 'a' })).toBe(true);
    expect(openSplitPane({ conversationId: 'b' })).toBe(true);
    // primary + 2 side panes = 3 chats; a third side pane is rejected.
    expect(openSplitPane({ conversationId: 'c' })).toBe(false);
    expect(canOpenSplitPane()).toBe(false);
    expect(getSplitPanes().map((p) => p.conversationId)).toEqual(['a', 'b']);
  });

  it('rejects duplicates and blank ids', () => {
    expect(openSplitPane({ conversationId: 'a' })).toBe(true);
    expect(openSplitPane({ conversationId: 'a' })).toBe(false);
    expect(openSplitPane({ conversationId: '  ' })).toBe(false);
    expect(hasSplitPane('a')).toBe(true);
    expect(hasSplitPane('missing')).toBe(false);
  });

  it('closes panes and frees a slot', () => {
    openSplitPane({ conversationId: 'a' });
    openSplitPane({ conversationId: 'b' });
    closeSplitPane('a');
    expect(getSplitPanes().map((p) => p.conversationId)).toEqual(['b']);
    expect(openSplitPane({ conversationId: 'c' })).toBe(true);
    clearSplitPanes();
    expect(getSplitPanes()).toEqual([]);
    expect(canOpenSplitPane()).toBe(true);
  });
});
