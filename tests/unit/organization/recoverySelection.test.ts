import { describe, expect, it } from 'vitest';
import {
  allRecoveryPaths,
  defaultRecoverySelection,
  filterSelectedEntries,
  toggleRecoveryPath,
} from '../../../packages/desktop/src/renderer/pages/organization/utils/recoverySelection';

const entries = [
  { path: 'src/conflict.ts', conflict: true, currentDigest: 'cur-1' },
  { path: 'src/unchanged.ts', conflict: false, currentDigest: 'cur-2' },
  { path: 'src/new.ts', conflict: false, currentDigest: null },
];

describe('recoverySelection', () => {
  it('defaults to selected except unchanged files', () => {
    expect([...defaultRecoverySelection(entries)]).toEqual(['src/conflict.ts', 'src/new.ts']);
  });

  it('filters entries to selection in plan order', () => {
    expect(filterSelectedEntries(entries, new Set(['src/new.ts'])).map((e) => e.path)).toEqual(['src/new.ts']);
    expect(filterSelectedEntries(entries, new Set())).toEqual([]);
  });

  it('toggles a path without mutating input', () => {
    const before = new Set(['a']);
    expect([...toggleRecoveryPath(before, 'b')]).toEqual(['a', 'b']);
    expect([...toggleRecoveryPath(before, 'a')]).toEqual([]);
    expect([...before]).toEqual(['a']);
  });

  it('select-all covers every path', () => {
    expect([...allRecoveryPaths(entries)]).toEqual(entries.map((e) => e.path));
  });
});
