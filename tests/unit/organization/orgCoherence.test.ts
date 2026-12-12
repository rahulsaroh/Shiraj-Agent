/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { findDuplicateNames } from '@/renderer/pages/organization/utils/orgCoherence';

describe('findDuplicateNames', () => {
  it('detects case-insensitive duplicates (Youtube / youtube)', () => {
    const dupes = findDuplicateNames(['Youtube', 'youtube', 'Engineering']);
    expect(dupes.has('youtube')).toBe(true);
    expect(dupes.has('engineering')).toBe(false);
    expect(dupes.size).toBe(1);
  });

  it('detects "Weekly tech news" vs "weekly tech news"', () => {
    const dupes = findDuplicateNames(['Weekly tech news', 'weekly tech news', 'Design']);
    expect(dupes.has('weekly tech news')).toBe(true);
  });

  it('returns empty set when all names are unique', () => {
    expect(findDuplicateNames(['A', 'B', 'C']).size).toBe(0);
    expect(findDuplicateNames([]).size).toBe(0);
  });

  it('ignores blank/whitespace names and trims', () => {
    expect(findDuplicateNames(['  ', 'X', ' x ']).has('x')).toBe(true);
  });

  it('handles triple occurrences as one dupe entry', () => {
    const dupes = findDuplicateNames(['Sales', 'sales', 'SALES', 'Ops']);
    expect(dupes.size).toBe(1);
    expect(dupes.has('sales')).toBe(true);
  });
});
