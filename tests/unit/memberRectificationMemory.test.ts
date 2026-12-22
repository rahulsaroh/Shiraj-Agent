/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearMemberRectifications,
  extractRectifications,
  formatMemberRectificationBlock,
  getMemberRectifications,
  removeMemberRectification,
  saveMemberRectifications,
} from '../../packages/desktop/src/renderer/utils/memberRectificationMemory';

describe('memberRectificationMemory', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
      },
      configurable: true,
    });
  });

  it('extracts explicit /remember and /learn rules', () => {
    expect(extractRectifications('/remember Always export videos at 60fps in MP4 format')).toEqual([
      'Always export videos at 60fps in MP4 format',
    ]);
    expect(extractRectifications('/learn Never overwrite raw footage files')).toEqual([
      'Never overwrite raw footage files',
    ]);
  });

  it('does not auto-capture natural-language instructions or unrelated slash commands', () => {
    expect(
      extractRectifications(
        'No, actually use Remotion instead of After Effects. Always keep intro clips under 5 seconds.'
      )
    ).toEqual([]);
    expect(extractRectifications('instead of cowork, add antigravity assistants.')).toEqual([]);
    expect(extractRectifications('/clear')).toEqual([]);
    expect(extractRectifications('What is the status of phase 1?')).toEqual([]);
  });

  it('removes a single rule or clears all remembered rules for a member', () => {
    saveMemberRectifications({
      memberKey: 'org:member-2',
      memberName: 'Antigravity',
      rules: ['instead of cowork, add antigravity assistants.', 'Always run tests before merging'],
    });

    expect(
      removeMemberRectification({
        memberKey: 'org:member-2',
        memberName: 'Antigravity',
        rule: 'Instead of cowork, add antigravity assistants.',
      })
    ).toBe(true);
    expect(getMemberRectifications({ memberKey: 'org:member-2', memberName: 'Antigravity' })).toEqual([
      'Always run tests before merging',
    ]);

    const removedCount = clearMemberRectifications({ memberKey: 'org:member-2', memberName: 'Antigravity' });
    expect(removedCount).toBeGreaterThan(0);
    expect(getMemberRectifications({ memberKey: 'org:member-2', memberName: 'Antigravity' })).toEqual([]);
    expect(formatMemberRectificationBlock({ memberName: 'Antigravity' })).toBe('');
  });

  it('saves, deduplicates, retrieves by memberKey or name, and formats prompt block', () => {
    const added1 = saveMemberRectifications({
      memberKey: 'org:member-1',
      memberName: 'Pipeline Engineer',
      rules: ['Always use uvx for Python MCP tools'],
    });
    expect(added1).toEqual(['Always use uvx for Python MCP tools']);

    // Duplicate rule is not added again
    const added2 = saveMemberRectifications({
      memberKey: 'org:member-1',
      memberName: 'Pipeline Engineer',
      rules: ['always use uvx for python mcp tools'],
    });
    expect(added2).toEqual([]);

    // Retrievable even by memberName alone (e.g. after team recreation)
    const recalled = getMemberRectifications({ memberName: 'Pipeline Engineer' });
    expect(recalled).toEqual(['Always use uvx for Python MCP tools']);

    const block = formatMemberRectificationBlock({ memberName: 'Pipeline Engineer' });
    expect(block).toContain('Remembered Corrections & Preferences for Pipeline Engineer');
    expect(block).toContain('- Always use uvx for Python MCP tools');
  });
});
