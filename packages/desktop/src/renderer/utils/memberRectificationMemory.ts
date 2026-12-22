/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { memberHandbook } from '@/common/adapter/ipcBridge';

const STORAGE_KEY = 'aionui:member-rectification-memory:v1';
const MAX_RULES_PER_MEMBER = 40;
const MAX_RULE_LENGTH = 260;

export type MemberRectificationEntry = {
  rule: string;
  createdAt: number;
};

type RectificationStore = Record<string, MemberRectificationEntry[]>;

const normalizeNameKey = (name?: string): string => {
  const trimmed = (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return trimmed ? `name:${trimmed}` : '';
};

const readStore = (): RectificationStore => {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as RectificationStore) : {};
  } catch {
    return {};
  }
};

const writeStore = (store: RectificationStore): void => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
};

/**
 * Extract explicit `/remember <rule>` or `/learn <rule>` commands from a user message.
 * Natural-language messages are intentionally NOT auto-captured so one-off task
 * instructions (e.g. "instead of X, do Y") never get saved as permanent rules.
 */
export function extractRectifications(message: string): string[] {
  const trimmed = message.trim();
  if (!trimmed) return [];

  const explicitMatch = trimmed.match(/^\/(?:remember|learn)\s+([\s\S]+)$/i);
  if (!explicitMatch) return [];

  const rule = explicitMatch[1].trim().replace(/\s+/g, ' ').slice(0, MAX_RULE_LENGTH);
  return rule.length >= 4 ? [rule] : [];
}

/**
 * Persist learned rectifications for a team/org member (in localStorage for both
 * Web UI & Desktop, plus memberHandbook on Desktop when available).
 * Returns the newly added rules (excluding duplicates already saved).
 */
export function saveMemberRectifications(params: {
  memberKey?: string;
  memberName?: string;
  rules: string[];
}): string[] {
  const { memberKey, memberName, rules } = params;
  if (rules.length === 0) return [];

  const keys = [memberKey?.trim(), normalizeNameKey(memberName)].filter((k): k is string => Boolean(k));
  if (keys.length === 0) return [];

  const store = readStore();
  const now = Date.now();
  const newlyAdded: string[] = [];

  for (const key of keys) {
    const existing = store[key] ?? [];
    const existingLower = new Set(existing.map((e) => e.rule.trim().toLowerCase()));
    const next = [...existing];

    for (const rawRule of rules) {
      const rule = rawRule.trim();
      if (!rule) continue;
      const lower = rule.toLowerCase();
      if (existingLower.has(lower)) continue;
      existingLower.add(lower);
      next.push({ rule, createdAt: now });
      if (!newlyAdded.some((r) => r.toLowerCase() === lower)) {
        newlyAdded.push(rule);
      }
    }

    store[key] = next.slice(-MAX_RULES_PER_MEMBER);
  }

  if (newlyAdded.length > 0) {
    writeStore(store);

    // Best-effort sync to Desktop Member Handbook on disk
    if (memberKey && typeof window !== 'undefined' && window.electronAPI?.memberHandbookRead) {
      void syncRulesToHandbook(memberKey, newlyAdded);
    }
  }

  return newlyAdded;
}

async function syncRulesToHandbook(memberKey: string, newRules: string[]): Promise<void> {
  try {
    const handbook = await memberHandbook.read(memberKey);
    if (!handbook) return;
    const heading = '## Learned Rules & Rectifications';
    const bullets = newRules.map((r) => `- ${r}`).join('\n');
    const existingContent = handbook.content || '';
    const updatedContent = existingContent.includes(heading)
      ? `${existingContent.trimEnd()}\n${bullets}\n`
      : `${existingContent.trimEnd()}\n\n${heading}\n${bullets}\n`;
    await memberHandbook.update({
      memberKey,
      content: updatedContent,
    });
  } catch {
    // Non-fatal in Web UI or if handbook does not exist yet
  }
}

/**
 * Remove a single remembered rule (case-insensitive trimmed match) for a member.
 * Returns true if at least one matching entry was removed.
 */
export function removeMemberRectification(params: {
  memberKey?: string;
  memberName?: string;
  rule: string;
}): boolean {
  const { memberKey, memberName, rule } = params;
  const target = rule.trim().toLowerCase();
  if (!target) return false;

  const keys = [memberKey?.trim(), normalizeNameKey(memberName)].filter((k): k is string => Boolean(k));
  if (keys.length === 0) return false;

  const store = readStore();
  let removed = false;

  for (const key of keys) {
    const existing = store[key];
    if (!existing || existing.length === 0) continue;
    const filtered = existing.filter((entry) => entry.rule.trim().toLowerCase() !== target);
    if (filtered.length !== existing.length) {
      removed = true;
      if (filtered.length === 0) {
        delete store[key];
      } else {
        store[key] = filtered;
      }
    }
  }

  if (removed) {
    writeStore(store);
  }

  return removed;
}

/**
 * Clear all remembered rectifications for a member.
 * Returns the number of entries removed across matching keys.
 */
export function clearMemberRectifications(params: { memberKey?: string; memberName?: string }): number {
  const { memberKey, memberName } = params;
  const keys = [memberKey?.trim(), normalizeNameKey(memberName)].filter((k): k is string => Boolean(k));
  if (keys.length === 0) return 0;

  const store = readStore();
  let removedCount = 0;

  for (const key of keys) {
    const existing = store[key];
    if (existing && existing.length > 0) {
      removedCount += existing.length;
      delete store[key];
    }
  }

  if (removedCount > 0) {
    writeStore(store);
  }

  return removedCount;
}

/**
 * Retrieve all remembered rectifications for a member (merged by memberKey + normalized name).
 */
export function getMemberRectifications(params: { memberKey?: string; memberName?: string }): string[] {
  const { memberKey, memberName } = params;
  const keys = [memberKey?.trim(), normalizeNameKey(memberName)].filter((k): k is string => Boolean(k));
  if (keys.length === 0) return [];

  const store = readStore();
  const seen = new Set<string>();
  const rules: string[] = [];

  for (const key of keys) {
    for (const entry of store[key] ?? []) {
      const lower = entry.rule.trim().toLowerCase();
      if (!lower || seen.has(lower)) continue;
      seen.add(lower);
      rules.push(entry.rule.trim());
    }
  }

  return rules;
}

/**
 * Format saved rectifications as a prompt instruction block to prepend to future turns.
 */
export function formatMemberRectificationBlock(params: { memberKey?: string; memberName?: string }): string {
  const rules = getMemberRectifications(params);
  if (rules.length === 0) return '';
  const label = params.memberName?.trim() || 'this teammate';
  return [
    `[Remembered Corrections & Preferences for ${label} — always follow these without asking again:]`,
    ...rules.map((r) => `- ${r}`),
    '[End of Remembered Corrections]',
  ].join('\n');
}
