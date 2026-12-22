/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type ModelCapacityTier = 'low' | 'medium' | 'high';

export type ModelCapacityOptionLike = {
  value: string;
  label?: string;
};

export type ModelCapacityRecommendation = {
  tier: ModelCapacityTier;
  label: string;
  reason: string;
  suggestedModels: string[];
};

const LOW_CAPACITY_KEYWORDS: string[] = [
  'monitor',
  'progress',
  'tracker',
  'scout',
  'research',
  'summary',
  'summarizer',
  'scribe',
  'documenter',
  'docs',
  'writer',
  'notes',
  'clerk',
  'intake',
  'triage',
  'qa',
  'tester',
  'checklist',
  'seo',
  'marketing',
  'formatter',
  'butler',
  'coordinator',
  'scheduler',
  'data entry',
  'qc',
];

const HIGH_CAPACITY_KEYWORDS: string[] = [
  'architect',
  'principal',
  'staff',
  'tech lead',
  'lead engineer',
  'ceo',
  'cto',
  'vp',
  'security',
  'cryptograph',
  'compiler',
  'kernel',
  'core runtime',
  'migration',
  'strategist',
  'planner',
  'database reviewer',
  'incident response',
];

const LOW_MODEL_PATTERNS = [
  /\blow\b/,
  /\bmini\b/,
  /\blite\b/,
  /\bflash\b/,
  /\bhaiku\b/,
  /\bnano\b/,
  /\bsmall\b/,
  /\bfast\b/,
  /\bcompact\b/,
];
const MEDIUM_MODEL_PATTERNS = [/\bmedium\b/, /\bbalanced\b/, /\bsonnet\b/, /\bpro\b/];
const HIGH_MODEL_PATTERNS = [/\bxhigh\b/, /\bhigh\b/, /\bopus\b/, /\bultra\b/, /\breasoning\b/, /\bmax\b/, /\bdeep\b/];

function matchesAnyKeyword(haystack: string, keywords: string[]): boolean {
  const words = ' ' + haystack.replace(/[^a-z0-9]+/g, ' ') + ' ';
  return keywords.some((kw) => words.includes(' ' + kw + ' '));
}

function pickSuggestedModels(tier: ModelCapacityTier, availableModels: ModelCapacityOptionLike[] = []): string[] {
  if (availableModels.length === 0) return [];
  const preferredPatterns =
    tier === 'low' ? LOW_MODEL_PATTERNS : tier === 'high' ? HIGH_MODEL_PATTERNS : MEDIUM_MODEL_PATTERNS;

  const scored = availableModels
    .map((option) => {
      const text = `${option.value} ${option.label ?? ''}`.toLowerCase();
      const explicit = text.match(/\b(xhigh|high|medium|low)\b/)?.[1];
      const matched = explicit
        ? (explicit === 'xhigh' ? 'high' : explicit) === tier
        : preferredPatterns.some((pattern) => pattern.test(text));
      return {
        label: (option.label || option.value).trim(),
        matched,
      };
    })
    .filter((entry) => entry.matched && entry.label.length > 0);

  const unique: string[] = [];
  for (const entry of scored) {
    if (!unique.includes(entry.label)) {
      unique.push(entry.label);
    }
    if (unique.length >= 3) break;
  }
  return unique;
}

/**
 * Recommends a cost-effective model capacity tier (low / medium / high) for a teammate
 * based on their name, role label, and leadership status.
 */
export function recommendModelCapacity(params: {
  name: string;
  roleLabel?: string;
  isLeader?: boolean;
  task?: string;
  failedValidation?: boolean;
  availableModels?: ModelCapacityOptionLike[];
}): ModelCapacityRecommendation {
  const { name, roleLabel, isLeader = false, availableModels = [] } = params;
  const combined = `${name} ${roleLabel ?? ''}`.toLowerCase();

  let tier: ModelCapacityTier;
  let label: string;
  let reason: string;

  if (
    params.failedValidation ||
    matchesAnyKeyword(combined + ' ' + (params.task ?? '').toLowerCase(), [
      ...HIGH_CAPACITY_KEYWORDS,
      'production',
      'rollback',
      'data loss',
      'failed validation',
      'failed checks',
      'critical',
    ])
  ) {
    tier = 'high';
    label = 'High';
    reason = 'Architecture, security, migration, or executive planning benefits from deeper reasoning capacity.';
  } else if (
    !isLeader &&
    !matchesAnyKeyword(combined, ['lead', 'leader', 'devops', 'reviewer', 'engineer manager']) &&
    matchesAnyKeyword(combined, LOW_CAPACITY_KEYWORDS)
  ) {
    tier = 'low';
    label = 'Low';
    reason = 'Monitoring, QA checks, triage, research, or documentation can run on a faster, lower-cost model.';
  } else if (isLeader) {
    tier = 'medium';
    label = 'Medium';
    reason = 'Team coordination and task routing work well on a balanced mid-tier model without high-tier cost.';
  } else {
    tier = 'medium';
    label = 'Medium';
    reason = 'General engineering and implementation tasks are best handled by a balanced mid-tier model.';
  }

  return {
    tier,
    label,
    reason,
    suggestedModels: pickSuggestedModels(tier, availableModels),
  };
}

/**
 * Maps a model capacity tier to an Arco Tag color name.
 */
export function getCapacityTierColor(tier: ModelCapacityTier): 'green' | 'arcoblue' | 'purple' {
  if (tier === 'low') return 'green';
  if (tier === 'high') return 'purple';
  return 'arcoblue';
}
