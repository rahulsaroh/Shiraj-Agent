/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 9: durable records for selective sharing, stored in the existing
 * org_state key-value persistence under 'aionui:org-share-records' (any
 * 'aionui:org-' key is already whitelisted, so no SQLite migration is needed).
 * Records are member-scoped and only ever hold rule text, skill names and
 * version numbers — never grants, chat history or credentials.
 */
import { randomUUID } from 'node:crypto';
import type { OrgStorageService } from './orgStorageService';
import type { SelectiveShareRuleRevision } from './orgSelectiveShare';

export const SHARE_RECORDS_STORAGE_KEY = 'aionui:org-share-records';

/** Minimal key-value surface of orgStorageService needed by these helpers. */
export type ShareRecordStore = Pick<OrgStorageService, 'saveData' | 'loadData'>;

/** One applied selective import, with the snapshots a rollback needs. */
export type SelectiveShareImportRecord = {
  id: string;
  at: number;
  sourceMemberId: string;
  /** Exact source rule version selected for import (null when only skills were imported). */
  sourceRuleVersion: number | null;
  /** Rule-history version appended on the hire by the import; null when no rule was imported. */
  importedRuleVersion: number | null;
  importedSkills: string[];
  /** Hire rule version active before the import; null when the hire had no rule yet. */
  previousActiveRuleVersion: number | null;
  previousRuleText: string | null;
  /** Full hire skill snapshot before the import (skills are not versioned). */
  previousSkills: string[];
  rolledBackAt: number | null;
};

/** Member-scoped share state: the baseline captured at hiring plus import history. */
export type SelectiveShareMemberRecord = {
  memberId: string;
  sourceMemberId: string;
  capturedAt: number;
  /** Null when the hire predates baseline capture (legacy) or was not hired from a source. */
  baseline: { rule: SelectiveShareRuleRevision | null; skills: string[] } | null;
  imports: SelectiveShareImportRecord[];
};

export type SelectiveShareRecords = Record<string, SelectiveShareMemberRecord>;

export type SelectiveShareImportInput = {
  at: number;
  sourceMemberId: string;
  sourceRuleVersion: number | null;
  importedRuleVersion: number | null;
  importedSkills: string[];
  previousActiveRuleVersion: number | null;
  previousRuleText: string | null;
  previousSkills: string[];
};

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

const toNullableNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function sanitizeRuleRevision(value: unknown): SelectiveShareRuleRevision | null {
  if (typeof value !== 'object' || value === null) return null;
  const revision = value as Record<string, unknown>;
  const version = toNullableNumber(revision.version);
  const ruleText = typeof revision.ruleText === 'string' ? revision.ruleText : null;
  return version === null || ruleText === null ? null : { version, ruleText };
}

function sanitizeImportRecord(value: unknown): SelectiveShareImportRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id : '';
  const sourceMemberId = typeof record.sourceMemberId === 'string' ? record.sourceMemberId : '';
  if (!id || !sourceMemberId) return null;
  return {
    id,
    at: toNullableNumber(record.at) ?? 0,
    sourceMemberId,
    sourceRuleVersion: toNullableNumber(record.sourceRuleVersion),
    importedRuleVersion: toNullableNumber(record.importedRuleVersion),
    importedSkills: isStringArray(record.importedSkills) ? [...record.importedSkills] : [],
    previousActiveRuleVersion: toNullableNumber(record.previousActiveRuleVersion),
    previousRuleText: typeof record.previousRuleText === 'string' ? record.previousRuleText : null,
    previousSkills: isStringArray(record.previousSkills) ? [...record.previousSkills] : [],
    rolledBackAt: toNullableNumber(record.rolledBackAt),
  };
}

function sanitizeMemberRecord(value: unknown): SelectiveShareMemberRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const memberId = typeof record.memberId === 'string' ? record.memberId : '';
  const sourceMemberId = typeof record.sourceMemberId === 'string' ? record.sourceMemberId : '';
  if (!memberId || !sourceMemberId) return null;
  const imports = Array.isArray(record.imports)
    ? record.imports.map(sanitizeImportRecord).filter((entry): entry is SelectiveShareImportRecord => entry !== null)
    : [];
  const rawBaseline =
    typeof record.baseline === 'object' && record.baseline !== null
      ? (record.baseline as Record<string, unknown>)
      : null;
  const baseline = rawBaseline
    ? {
        rule: sanitizeRuleRevision(rawBaseline.rule),
        skills: isStringArray(rawBaseline.skills) ? [...rawBaseline.skills] : [],
      }
    : null;
  return { memberId, sourceMemberId, capturedAt: toNullableNumber(record.capturedAt) ?? 0, baseline, imports };
}

/** Reads all share records; malformed entries are dropped rather than failing the caller. */
export async function loadSelectiveShareRecords(store: ShareRecordStore): Promise<SelectiveShareRecords> {
  const raw = await store.loadData(SHARE_RECORDS_STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const records: SelectiveShareRecords = {};
    for (const [memberId, value] of Object.entries(parsed as Record<string, unknown>)) {
      const record = sanitizeMemberRecord(value);
      if (record) records[memberId] = record;
    }
    return records;
  } catch {
    return {};
  }
}

async function saveSelectiveShareRecords(store: ShareRecordStore, records: SelectiveShareRecords): Promise<void> {
  await store.saveData(SHARE_RECORDS_STORAGE_KEY, JSON.stringify(records));
}

export async function getSelectiveShareRecord(
  store: ShareRecordStore,
  memberId: string
): Promise<SelectiveShareMemberRecord | null> {
  const records = await loadSelectiveShareRecords(store);
  return records[memberId] ?? null;
}

/** Records the baseline (source rule at the hired version + skills) for a newly hired member. */
export async function recordHireBaseline(
  store: ShareRecordStore,
  input: {
    memberId: string;
    sourceMemberId: string;
    rule: SelectiveShareRuleRevision | null;
    skills: string[];
    at: number;
  }
): Promise<SelectiveShareMemberRecord> {
  const records = await loadSelectiveShareRecords(store);
  const existing = records[input.memberId];
  const record: SelectiveShareMemberRecord = {
    memberId: input.memberId,
    sourceMemberId: input.sourceMemberId,
    capturedAt: input.at,
    baseline: {
      rule: input.rule ? { version: input.rule.version, ruleText: input.rule.ruleText } : null,
      skills: [...input.skills],
    },
    imports: existing?.imports ?? [],
  };
  records[input.memberId] = record;
  await saveSelectiveShareRecords(store, records);
  return record;
}

/** Appends an import record; creates the member record first when the hire predates baseline capture. */
export async function appendSelectiveShareImport(
  store: ShareRecordStore,
  memberId: string,
  input: SelectiveShareImportInput
): Promise<SelectiveShareImportRecord> {
  const records = await loadSelectiveShareRecords(store);
  const existing = records[memberId];
  const record: SelectiveShareImportRecord = {
    id: `import-${randomUUID()}`,
    at: input.at,
    sourceMemberId: input.sourceMemberId,
    sourceRuleVersion: input.sourceRuleVersion,
    importedRuleVersion: input.importedRuleVersion,
    importedSkills: [...input.importedSkills],
    previousActiveRuleVersion: input.previousActiveRuleVersion,
    previousRuleText: input.previousRuleText,
    previousSkills: [...input.previousSkills],
    rolledBackAt: null,
  };
  records[memberId] = {
    memberId,
    sourceMemberId: existing?.sourceMemberId ?? input.sourceMemberId,
    capturedAt: existing?.capturedAt ?? input.at,
    baseline: existing?.baseline ?? null,
    imports: [...(existing?.imports ?? []), record],
  };
  await saveSelectiveShareRecords(store, records);
  return record;
}

/** Marks one import as rolled back so it is skipped by later default rollbacks. */
export async function markSelectiveShareImportRolledBack(
  store: ShareRecordStore,
  memberId: string,
  importId: string,
  at: number
): Promise<boolean> {
  const records = await loadSelectiveShareRecords(store);
  const record = records[memberId];
  if (!record) return false;
  let changed = false;
  const imports = record.imports.map((entry) => {
    if (entry.id !== importId || entry.rolledBackAt !== null) return entry;
    changed = true;
    return { ...entry, rolledBackAt: at };
  });
  if (!changed) return false;
  records[memberId] = { ...record, imports };
  await saveSelectiveShareRecords(store, records);
  return true;
}
