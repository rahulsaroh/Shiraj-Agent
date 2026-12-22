/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseRunDirectiveParams, resolvePlanMilestonesByTeam } from '@/process/bridge/orgExecutionBridge';
import { getTeamScopingManager } from '@/process/services/teamwork/scopingManager';
import { orgTaskService } from '@/process/services/org/orgTaskService';

const valid = { fromNodeId: 'root-ceo', toNodeId: 'ceo', directive: 'flip 2', idempotencyKey: 'key' };

it('keeps backend file tags and restores legacy uploads without forwarding arbitrary fields', () => {
  const files = [
    { kind: 'upload', path: 'image-1(4).png' },
    { kind: 'local', path: 'C:/note.txt' },
    { kind: 'project', pe_id: 'p', relative_path: 'src/app.ts' },
  ];
  expect(
    parseRunDirectiveParams({
      ...valid,
      files: [...files, { path: 'old.png', extra: true }, { kind: 'unknown', path: 'bad' }],
    })?.files
  ).toEqual([...files, { kind: 'upload', path: 'old.png' }]);
});

describe('runDirective historyFallback validation', () => {
  it('accepts and bounds a transcript independently of directive length', () => {
    expect(parseRunDirectiveParams({ ...valid, historyFallback: 'x'.repeat(24_001) })?.historyFallback).toHaveLength(
      24_000
    );
    expect(parseRunDirectiveParams({ ...valid, historyFallback: 42 })?.historyFallback).toBeUndefined();
    expect(parseRunDirectiveParams({ ...valid, directive: 'x'.repeat(10_001) })).toBeNull();
  });
});

describe('resolvePlanMilestonesByTeam', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('returns milestone titles only when scoping plan is approved and falls back to durable milestone tasks', async () => {
    const getStateSpy = vi.spyOn(getTeamScopingManager(), 'getState').mockImplementation((teamId: string) => {
      if (teamId === 'team-approved') {
        return {
          teamId,
          userRequest: 'Build',
          workspace: '/tmp',
          status: 'executing',
          questions: [],
          answers: {},
          updatedAt: 1,
          plan: {
            specMarkdown: '',
            milestones: [
              { id: 'm1', title: 'Milestone 1: Scope', criteria: [], status: 'in_progress' },
              { id: 'm2', title: 'Milestone 2: Ship', criteria: [], status: 'pending' },
            ],
          },
        };
      }
      if (teamId === 'team-pending') {
        return {
          teamId,
          userRequest: 'Draft',
          workspace: '/tmp',
          status: 'awaiting_plan_approval',
          questions: [],
          answers: {},
          updatedAt: 1,
          plan: {
            specMarkdown: '',
            milestones: [{ id: 'm1', title: 'Unapproved Draft', criteria: [], status: 'pending' }],
          },
        };
      }
      return undefined;
    });

    const listTasksSpy = vi.spyOn(orgTaskService, 'listTasks').mockResolvedValue({
      tasks: [
        {
          id: 'team-db:m:m1:s:s1',
          title: 'Subtask should be excluded',
          teamId: 'team-db',
          milestoneId: 'm1',
          priority: 'normal',
          status: 'in_progress',
          dependsOnTaskIds: [],
          deliverables: [],
          createdAt: 1,
          updatedAt: 1,
          completionHistoryKnown: true,
        },
        {
          id: 'team-db:m:m1',
          title: 'Milestone 1: Persisted',
          teamId: 'team-db',
          milestoneId: 'm1',
          priority: 'normal',
          status: 'planned',
          dependsOnTaskIds: [],
          deliverables: [],
          createdAt: 2,
          updatedAt: 2,
          completionHistoryKnown: true,
        },
      ],
      total: 2,
      hasMore: false,
    });

    const result = await resolvePlanMilestonesByTeam(['team-approved', 'team-pending', 'team-db']);
    expect(getStateSpy).toHaveBeenCalledTimes(3);
    expect(listTasksSpy).toHaveBeenCalledTimes(1);
    expect(result.get('team-approved')).toEqual(['Milestone 1: Scope', 'Milestone 2: Ship']);
    expect(result.has('team-pending')).toBe(false);
    expect(result.get('team-db')).toEqual(['Milestone 1: Persisted']);
  });
});
