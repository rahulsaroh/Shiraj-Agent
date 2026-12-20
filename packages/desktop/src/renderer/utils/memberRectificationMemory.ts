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

const RECTIFICATION_PATTERNS: RegExp[] = [
  /(?:^|[.!?\n]\s*)(?:no,?\s+(?:actually|that's wrong|don't|do not|use|it should be)|wrong,?\s+|not like that,?\s+|instead of\s+[^.!?\n]+,?\s+)([^.!?\n]+[.!?]?)/gi,
  /(?:^|[.!?\n]\s*)(?:always|never|make sure to|remember to|remember that|from now on|next time|stop doing|please always|please never|please use|do not|don't|prefer)\s+([^.!?\n]+[.!?]?)/gi,
  /(?:^|[.!?\n]\s*)(?:rule|convention|correction|rectification|preference|note to self):\s*([^.!?\n]+[.!?]?)/gi,
];

/**
 * Extract explicit or natural-language rectifications/corrections/preferences from a user message.
 */
export function extractRectifications(message: string): string[] {
  const trimmed = message.trim();
  if (!trimmed) return [];

  // Explicit `/remember <rule>` or `/learn <rule>` command
  const explicitMatch = trimmed.match(/^\/(?:remember|learn)\s+([\s\S]+)$/i);
  if (explicitMatch) {
    const rule = explicitMatch[1].trim().replace(/\s+/g, ' ').slice(0, MAX_RULE_LENGTH);
    return rule.length >= 4 ? [rule] : [];
  }

  // Skip other slash commands
  if (trimmed.startsWith('/')) return [];

  const found: string[] = [];
  const seen = new Set<string>();

  for (const pattern of RECTIFICATION_PATTERNS) {
    pattern.lastIndex = 0;
    let match = pattern.exec(trimmed);
    while (match !== null) {
      const candidate = match[0]
        .replace(/^[.!?\n]+\s*/, '')
        .trim()
        .replace(/\s+/g, ' ');
      if (candidate.length >= 12 && candidate.length <= MAX_RULE_LENGTH) {
        const key = candidate.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          found.push(candidate);
        }
      }
      match = pattern.exec(trimmed);
    }
  }

  return found;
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
