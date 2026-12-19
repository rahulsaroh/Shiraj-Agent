/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type RecoveryPlanEntryLike = {
  path: string;
  conflict: boolean;
  currentDigest: string | null;
};

/** Parse, validate, and clamp a 1-based editor line number for an entry. */
export function clampRestoreLine(entry: {
  conflict: boolean;
  currentDigest: string | null;
  conflictLine?: number;
}): number | undefined {
  if (!entry.conflict || entry.currentDigest === null || entry.conflictLine === undefined) return undefined;
  return Number.isFinite(entry.conflictLine) && entry.conflictLine >= 1 ? Math.floor(entry.conflictLine) : 1;
}

/**
 * Initial per-file selection for the restore preview: every file selected
 * except unchanged ones (`conflict === false`, present digest matches
 * checkpoint). Brand-new files (null digest) stay selected.
 */
export function defaultRecoverySelection(entries: RecoveryPlanEntryLike[]): Set<string> {
  const selected = new Set<string>();
  for (const entry of entries) {
    if (entry.conflict || entry.currentDigest === null) selected.add(entry.path);
  }
  return selected;
}

/** Subset of plan entries covered by a selection, in plan order. */
export function filterSelectedEntries<T extends RecoveryPlanEntryLike>(
  entries: T[],
  selected: ReadonlySet<string>
): T[] {
  return entries.filter((entry) => selected.has(entry.path));
}

export function toggleRecoveryPath(selected: ReadonlySet<string>, path: string): Set<string> {
  const next = new Set(selected);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  return next;
}

export function allRecoveryPaths(entries: RecoveryPlanEntryLike[]): Set<string> {
  return new Set(entries.map((entry) => entry.path));
}
