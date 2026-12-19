/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { KnowledgeRepo } from '@/common/types/knowledgeRepo';
import {
  buildDynamicKnowledgeCatalogHint,
  findTrustedKnowledgeRepo,
  getKnowledgeRepoAliases,
  matchKnowledgeReposFromDirective,
} from '@process/services/knowledgeRepo/knowledgeRepoRouting';

function makeRepo(overrides: Partial<KnowledgeRepo> = {}): KnowledgeRepo {
  return {
    id: 'repo-superpowers',
    name: 'obra/superpowers',
    gitUrl: 'https://github.com/obra/superpowers.git',
    ref: 'main',
    cachePath: '/tmp/knowledge-repos/repo-superpowers',
    syncStatus: 'ready',
    updatePolicy: 'auto',
    trustStatus: 'trusted',
    manifest: {
      alwaysOnRules: [],
      onDemandSkills: [],
      setupFiles: [],
      summary: 'Disciplined SDLC skills framework',
      estimatedTokens: 1200,
    },
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('knowledgeRepoRouting', () => {
  it('extracts owner/repo and bare slug aliases', () => {
    const aliases = getKnowledgeRepoAliases(makeRepo());
    expect(aliases).toContain('obra/superpowers');
    expect(aliases).toContain('superpowers');
    expect(aliases).toContain('repo-superpowers');
  });

  it('matches trusted repos mentioned naturally in directives', () => {
    const superpowers = makeRepo();
    const untrusted = makeRepo({
      id: 'repo-secret',
      name: 'org/untrusted-kit',
      gitUrl: 'https://github.com/org/untrusted-kit.git',
      trustStatus: 'untrusted',
    });

    expect(
      matchKnowledgeReposFromDirective('Use your superpowers and design the rollout plan', [superpowers, untrusted])
    ).toEqual([superpowers]);

    expect(matchKnowledgeReposFromDirective('Apply untrusted-kit here', [superpowers, untrusted])).toEqual([]);

    expect(matchKnowledgeReposFromDirective('Check quarterly budget numbers', [superpowers, untrusted])).toEqual([]);
  });

  it('resolves trusted repos by alias, name, or id via findTrustedKnowledgeRepo', () => {
    const superpowers = makeRepo();
    const designKit = makeRepo({
      id: 'repo-design',
      name: 'acme/design-tokens',
      gitUrl: 'https://github.com/acme/design-tokens.git',
    });

    expect(findTrustedKnowledgeRepo('superpowers', [superpowers, designKit])?.id).toBe('repo-superpowers');
    expect(findTrustedKnowledgeRepo('acme/design-tokens', [superpowers, designKit])?.id).toBe('repo-design');
    expect(findTrustedKnowledgeRepo('repo-design', [superpowers, designKit])?.id).toBe('repo-design');
    expect(findTrustedKnowledgeRepo('nonexistent', [superpowers, designKit])).toBeUndefined();
  });

  it('builds a compact catalog hint excluding already-loaded repos', () => {
    const superpowers = makeRepo();
    const designKit = makeRepo({
      id: 'repo-design',
      name: 'acme/design-tokens',
      gitUrl: 'https://github.com/acme/design-tokens.git',
    });

    const hint = buildDynamicKnowledgeCatalogHint([superpowers, designKit], new Set(['repo-superpowers']));
    expect(hint).toContain('acme/design-tokens');
    expect(hint).not.toContain('obra/superpowers');
    expect(hint).toContain('load_knowledge_repo');

    const emptyHint = buildDynamicKnowledgeCatalogHint(
      [superpowers, designKit],
      new Set(['repo-superpowers', 'repo-design'])
    );
    expect(emptyHint).toBe('');
  });
});
