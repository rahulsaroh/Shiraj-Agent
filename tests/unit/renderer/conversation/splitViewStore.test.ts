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
  fillBlankSplitPane,
  getPinnedPrimaryPane,
  getSplitPanes,
  getSplitSiderScopeOverride,
  hasBlankSplitPane,
  hasSplitPane,
  openBlankSplitPane,
  openSplitPane,
  resetSplitPanesForTest,
  setPinnedPrimaryPane,
  setSplitSiderScopeOverride,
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

  it('opens a blank canvas and fills it on click across Workplace and Organization', () => {
    expect(openBlankSplitPane()).toBe(true);
    expect(hasBlankSplitPane()).toBe(true);
    expect(getSplitPanes()).toHaveLength(1);
    expect(getSplitPanes()[0].status).toBe('empty');

    setSplitSiderScopeOverride('organization');
    expect(getSplitSiderScopeOverride()).toBe('organization');

    expect(fillBlankSplitPane({ scope: 'organization', conversationId: 'org-1', name: 'Engineering' })).toBe(true);
    expect(hasBlankSplitPane()).toBe(false);
    expect(getSplitSiderScopeOverride()).toBeNull();
    expect(getSplitPanes()[0]).toMatchObject({
      status: 'filled',
      scope: 'organization',
      conversationId: 'org-1',
      name: 'Engineering',
    });

    // Opening a second blank pane allows up to 3 total chats (primary + 2 side panes)
    expect(openBlankSplitPane()).toBe(true);
    expect(canOpenSplitPane()).toBe(false);
    expect(openBlankSplitPane()).toBe(false);
  });

  it('prevents duplicating a pinned primary pane and clears pin when all side panes close', () => {
    setPinnedPrimaryPane({ scope: 'workplace', conversationId: 'wp-1', name: 'Current Chat' });
    openBlankSplitPane();

    expect(fillBlankSplitPane({ scope: 'workplace', conversationId: 'wp-1' })).toBe(false);
    expect(fillBlankSplitPane({ scope: 'organization', conversationId: 'org-2' })).toBe(true);

    closeSplitPane('org-2');
    expect(getSplitPanes()).toEqual([]);
    expect(getPinnedPrimaryPane()).toBeNull();
  });
});
