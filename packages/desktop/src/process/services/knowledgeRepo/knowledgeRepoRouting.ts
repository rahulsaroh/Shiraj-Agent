/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { KnowledgeRepo } from '@/common/types/knowledgeRepo';

/**
 * Extracts normalized lookup aliases for a KnowledgeRepo so natural-language
 * directives like "use your superpowers" or "use obra/superpowers" resolve cleanly.
 */
export function getKnowledgeRepoAliases(repo: KnowledgeRepo): string[] {
  const aliases = new Set<string>();
  const add = (raw?: string) => {
    const trimmed = (raw || '').trim().toLowerCase();
    if (trimmed.length >= 3) {
      aliases.add(trimmed);
    }
    const spaced = trimmed
      .replace(/[-_/]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (spaced.length >= 3) {
      aliases.add(spaced);
    }
  };

  add(repo.id);
  add(repo.name);

  // Extract owner/repo and bare repo slug from gitUrl
  const cleanedUrl = (repo.gitUrl || '')
    .trim()
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  const ghMatch = cleanedUrl.match(/github\.com[/:]([^/]+)\/([^/]+)$/i);
  if (ghMatch) {
    const [, owner, repoSlug] = ghMatch;
    add(`${owner}/${repoSlug}`);
    add(repoSlug);
  } else {
    const lastSegment = cleanedUrl.split('/').pop();
    if (lastSegment) add(lastSegment);
  }

  // Also include the last segment of repo.name if it's "owner/repo"
  if (repo.name.includes('/')) {
    const parts = repo.name.split('/').filter(Boolean);
    const tail = parts[parts.length - 1];
    if (tail) add(tail);
  }

  return Array.from(aliases);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Matches trusted Knowledge Repositories explicitly referenced in a user directive.
 * Uses word-boundary matching to avoid false positives on unrelated text.
 */
export function matchKnowledgeReposFromDirective(directive: string, repos: KnowledgeRepo[]): KnowledgeRepo[] {
  const text = (directive || '').trim().toLowerCase();
  if (!text) return [];

  const matched: KnowledgeRepo[] = [];
  for (const repo of repos) {
    if (repo.trustStatus !== 'trusted') continue;
    const aliases = getKnowledgeRepoAliases(repo);
    const isHit = aliases.some((alias) => {
      if (alias.length < 3) return false;
      const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(alias)}([^a-z0-9]|$)`, 'i');
      return pattern.test(text);
    });
    if (isHit) {
      matched.push(repo);
    }
  }
  return matched;
}

/**
 * Resolves a single trusted KnowledgeRepo by exact id, exact name, owner/repo,
 * or normalized alias match (for the on-demand `load_knowledge_repo` tool).
 */
export function findTrustedKnowledgeRepo(query: string, repos: KnowledgeRepo[]): KnowledgeRepo | undefined {
  const normalized = (query || '').trim().toLowerCase();
  if (!normalized) return undefined;

  const trusted = repos.filter((r) => r.trustStatus === 'trusted');

  // 1. Exact id or exact name match
  const exact = trusted.find((r) => r.id.toLowerCase() === normalized || r.name.toLowerCase() === normalized);
  if (exact) return exact;

  // 2. Alias match (e.g. "superpowers" -> "obra/superpowers")
  const aliasMatch = trusted.find((r) => getKnowledgeRepoAliases(r).includes(normalized));
  if (aliasMatch) return aliasMatch;

  // 3. Partial substring match on name or gitUrl (only for queries >= 3 chars)
  if (normalized.length >= 3) {
    return trusted.find(
      (r) => r.name.toLowerCase().includes(normalized) || r.gitUrl.toLowerCase().includes(normalized)
    );
  }

  return undefined;
}

/**
 * Builds a compact catalog hint of trusted Knowledge Repositories available
 * for on-demand activation across any org tier (Root CEO, Dept/Project/Team heads).
 */
export function buildDynamicKnowledgeCatalogHint(repos: KnowledgeRepo[], alreadyLoadedIds: Set<string>): string {
  const trusted = repos.filter((r) => r.trustStatus === 'trusted' && !alreadyLoadedIds.has(r.id));
  if (trusted.length === 0) {
    return '';
  }

  const lines: string[] = [
    '[Org Knowledge Repository Registry (On-Demand)]',
    'The following trusted GitHub repositories are registered in the organization library and can be activated on demand without duplicating them across agents:',
  ];

  for (const repo of trusted.slice(0, 20)) {
    const ruleCount = repo.manifest?.alwaysOnRules?.length ?? 0;
    const skillCount = repo.manifest?.onDemandSkills?.length ?? 0;
    const summaryPart = repo.manifest?.summary ? ` — ${repo.manifest.summary.slice(0, 120)}` : '';
    lines.push(`- ${repo.name} (id: ${repo.id}, ${ruleCount} rules, ${skillCount} skills)${summaryPart}`);
  }

  lines.push(
    'When the user asks to "use <repo-name>" (e.g. "use your superpowers") or follow a specific GitHub repo, call `load_knowledge_repo` with the repo name or id and apply its rules/skills within AionUi\'s org hierarchy and approval boundaries.'
  );

  return lines.join('\n');
}
