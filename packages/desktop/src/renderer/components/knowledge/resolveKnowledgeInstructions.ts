/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { knowledgeRepo } from '@/common/adapter/ipcBridge';
import type { KnowledgeAssignment, KnowledgeRepo } from '@/common/types/knowledgeRepo';

export type ResolvedKnowledgeResult = {
  instructions: string;
  repoIds: string[];
};

export type KnowledgeRepoMaps = {
  byMemberId: Record<string, string[]>;
  byProjectId: Record<string, string[]>;
  repoNamesById: Map<string, string>;
};

/**
 * Resolve and merge knowledge repository instructions for a member and/or bound project.
 * Member-assigned repos take priority over project-level repos.
 */
export async function resolveEntityKnowledgeInstructions(params: {
  memberKey?: string;
  /** Additional identity keys (e.g. canonicalAgentId / linkedAssistantId) so teammate attachments stick globally. */
  memberKeys?: string[];
  memberName: string;
  projectId?: string;
  projectRepoIds?: string[];
  conversationId?: string;
  forceFullPlaybook?: boolean;
  strict?: boolean;
}): Promise<ResolvedKnowledgeResult> {
  try {
    const uniqueMemberKeys = Array.from(
      new Set([...(params.memberKey ? [params.memberKey] : []), ...(params.memberKeys || [])].filter(Boolean))
    );
    const [memberAssigns, projectAssign] = await Promise.all([
      Promise.all(uniqueMemberKeys.map((key) => knowledgeRepo.getAssignment(key))),
      params.projectId ? knowledgeRepo.getAssignment(`project:${params.projectId}`) : undefined,
    ]);

    const memberRepoIds = memberAssigns.flatMap((assign) => assign?.repoIds || []);
    const memberHint = memberAssigns.find((assign) => assign?.whenToUseHint)?.whenToUseHint;
    const mergedRepoIds = Array.from(
      new Set([...memberRepoIds, ...(projectAssign?.repoIds || []), ...(params.projectRepoIds || [])])
    ).filter(Boolean);

    if (mergedRepoIds.length === 0) {
      return { instructions: '', repoIds: [] };
    }

    const whenToUseHint = memberHint || projectAssign?.whenToUseHint;
    const inst = await knowledgeRepo.buildInstructions({
      memberKey: uniqueMemberKeys[0] || (params.projectId ? `project:${params.projectId}` : undefined),
      conversationId: params.conversationId,
      memberName: params.memberName,
      repoIds: mergedRepoIds,
      whenToUseHint,
      forceFullPlaybook: params.forceFullPlaybook,
    });

    if (params.strict && !inst?.instructions) {
      const { default: i18n } = await import('@renderer/services/i18n');
      throw new Error(
        i18n.t('team.knowledgeRepos.instructionsUnavailable', {
          name: params.memberName,
          defaultValue: 'Attached knowledge for {{name}} is unavailable. Check repository sync and trust status.',
        })
      );
    }
    return {
      instructions: inst?.instructions || '',
      repoIds: mergedRepoIds,
    };
  } catch (err) {
    if (params.strict) throw err;
    console.warn('[resolveEntityKnowledgeInstructions] Failed to resolve knowledge:', err);
    return { instructions: '', repoIds: [] };
  }
}

/**
 * Load knowledge repo names mapped by org member ID and project ID for Org Directory generation.
 */
export async function loadKnowledgeRepoMaps(): Promise<KnowledgeRepoMaps> {
  const byMemberId: Record<string, string[]> = {};
  const byProjectId: Record<string, string[]> = {};
  const repoNamesById = new Map<string, string>();

  try {
    const [repos, assignments] = await Promise.all([
      knowledgeRepo.list().catch((): KnowledgeRepo[] => []),
      knowledgeRepo.listAssignments().catch((): Record<string, KnowledgeAssignment> => ({})),
    ]);

    for (const r of repos || []) {
      repoNamesById.set(r.id, r.name);
    }

    for (const [key, assign] of Object.entries(assignments || {})) {
      const names = (assign?.repoIds || []).map((id) => repoNamesById.get(id) || id).filter(Boolean);
      if (names.length === 0) continue;
      if (key.startsWith('org:')) {
        byMemberId[key.slice('org:'.length)] = names;
      } else if (key.startsWith('project:')) {
        byProjectId[key.slice('project:'.length)] = names;
      }
    }
  } catch {
    // Best-effort lookup; never block turn execution
  }

  return { byMemberId, byProjectId, repoNamesById };
}

/**
 * Mark active knowledge repos as running during an agent turn so background updates defer safely.
 */
export async function withKnowledgeTaskLock<T>(repoIds: string[], fn: () => Promise<T>): Promise<T> {
  if (!repoIds || repoIds.length === 0) {
    return fn();
  }
  await knowledgeRepo.setTaskRunning({ repoIds, isRunning: true }).catch((): void => undefined);
  try {
    return await fn();
  } finally {
    await knowledgeRepo.setTaskRunning({ repoIds, isRunning: false }).catch((): void => undefined);
  }
}
