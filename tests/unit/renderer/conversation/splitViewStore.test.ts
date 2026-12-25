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
    // Filling a blank pane keeps the chosen sidebar scope intact so only the sidebar mode changes.
    expect(getSplitSiderScopeOverride()).toBe('organization');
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

  it('keeps sidebar mode override when closing a pane and supports mixed Workplace + Organization panes', () => {
    setSplitSiderScopeOverride('organization');
    expect(openSplitPane({ scope: 'workplace', conversationId: 'wp-1', name: 'Workplace Chat' })).toBe(true);
    expect(openSplitPane({ scope: 'organization', conversationId: 'org-1', name: 'Org Chat' })).toBe(true);
    expect(getSplitPanes().map((p) => `${p.scope}:${p.conversationId}`)).toEqual([
      'workplace:wp-1',
      'organization:org-1',
    ]);

    closeSplitPane('wp-1');
    expect(getSplitSiderScopeOverride()).toBe('organization');
    expect(getSplitPanes().map((p) => `${p.scope}:${p.conversationId}`)).toEqual(['organization:org-1']);

    // Can replace the closed pane with another chat from either mode
    expect(openSplitPane({ scope: 'workplace', conversationId: 'wp-2', name: 'Another Workplace Chat' })).toBe(true);
    expect(getSplitPanes().map((p) => `${p.scope}:${p.conversationId}`)).toEqual([
      'organization:org-1',
      'workplace:wp-2',
    ]);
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
