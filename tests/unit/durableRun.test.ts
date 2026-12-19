import {
  buildRunTree,
  isRunActionable,
  isRunActive,
  mapOrgRunStatus,
  projectOrgRun,
  projectConversationRun,
  type ConversationRunLike,
  sortRunsForInbox,
  type DurableRun,
} from '@/common/types/run/durableRun';
import { describe, expect, it } from 'vitest';

const baseRow = {
  runId: 'run-1',
  directiveId: 'dir-1',
  directive: 'Ship the feature',
  status: 'running',
  projectId: 'proj-1',
  startedAt: 1000,
  updatedAt: 2000,
  recovered: 0,
};

describe('mapOrgRunStatus', () => {
  it('maps known org statuses to the shared union', () => {
    expect(mapOrgRunStatus('running')).toBe('running');
    expect(mapOrgRunStatus('queued')).toBe('queued');
    expect(mapOrgRunStatus('completed')).toBe('completed');
    expect(mapOrgRunStatus('failed')).toBe('failed');
    expect(mapOrgRunStatus('cancelled')).toBe('cancelled');
    expect(mapOrgRunStatus('interrupted')).toBe('interrupted');
  });

  it('fails closed on unknown status', () => {
    expect(mapOrgRunStatus('something_new')).toBe('interrupted');
    expect(mapOrgRunStatus('')).toBe('interrupted');
  });
});

describe('projectOrgRun', () => {
  it('projects org row into durable run read model', () => {
    const run = projectOrgRun(baseRow);
    expect(run.runId).toBe('run-1');
    expect(run.source).toBe('org');
    expect(run.label).toBe('Ship the feature');
    expect(run.parentId).toBe('proj-1');
    expect(run.completedAt).toBeNull();
    expect(run.recovered).toBe(false);
  });

  it('prefers projectId, then teamId, then departmentId for parent', () => {
    expect(projectOrgRun({ ...baseRow, projectId: undefined, teamId: 't1' }).parentId).toBe('t1');
    expect(projectOrgRun({ ...baseRow, projectId: undefined, teamId: undefined, departmentId: 'd1' }).parentId).toBe(
      'd1'
    );
    expect(
      projectOrgRun({ ...baseRow, projectId: undefined, teamId: undefined, departmentId: undefined }).parentId
    ).toBeNull();
  });

  it('marks recovered runs from the recovered flag', () => {
    expect(projectOrgRun({ ...baseRow, recovered: 1 }).recovered).toBe(true);
  });

  it('projects pendingPermission and planSummary only when populated', () => {
    const withDetails = projectOrgRun({
      ...baseRow,
      depth: 1,
      targetNodeId: 'member-1',
      parentDirectiveId: 'dir-0',
      pendingPermission: { tool: ' bash ', description: ' Run tests ' },
      planSummary: [' Milestone 1: Scope ', '', 'Milestone 2: Build'],
    });
    expect(withDetails.depth).toBe(1);
    expect(withDetails.targetNodeId).toBe('member-1');
    expect(withDetails.parentRunId).toBe('run-dir-0');
    expect(withDetails.pendingPermission).toEqual({ tool: 'bash', description: 'Run tests' });
    expect(withDetails.planSummary).toEqual(['Milestone 1: Scope', 'Milestone 2: Build']);

    const blankDetails = projectOrgRun({
      ...baseRow,
      pendingPermission: { tool: '  ', description: '' },
      planSummary: [' ', ''],
    });
    expect(blankDetails.pendingPermission).toBeUndefined();
    expect(blankDetails.planSummary).toBeUndefined();
  });
});

describe('buildRunTree', () => {
  it('nests child runs under matching parents and promotes orphans to roots', () => {
    const root = projectOrgRun({
      ...baseRow,
      runId: 'run-dir-0',
      directiveId: 'dir-0',
      depth: 0,
      planSummary: ['Milestone 1: Scope', 'Milestone 2: Ship'],
    });
    const child = projectOrgRun({
      ...baseRow,
      runId: 'run-dir-1',
      directiveId: 'dir-1',
      parentDirectiveId: 'dir-0',
      depth: 1,
      pendingPermission: { tool: 'bash', description: 'npm test' },
    });
    const orphan = projectOrgRun({
      ...baseRow,
      runId: 'run-dir-2',
      directiveId: 'dir-2',
      parentDirectiveId: 'missing-parent',
      depth: 1,
    });
    const selfParent = projectOrgRun({
      ...baseRow,
      runId: 'run-dir-3',
      directiveId: 'dir-3',
      parentDirectiveId: 'dir-3',
    });

    const tree = buildRunTree([root, child, orphan, selfParent]);
    expect(tree).toHaveLength(3);
    expect(tree[0].run.runId).toBe('run-dir-0');
    expect(tree[0].level).toBe(0);
    expect(tree[0].run.planSummary).toEqual(['Milestone 1: Scope', 'Milestone 2: Ship']);
    expect(tree[0].children).toHaveLength(1);
    expect(tree[0].children[0].level).toBe(1);
    expect(tree[0].children[0].run.pendingPermission).toEqual({ tool: 'bash', description: 'npm test' });
    expect(tree[1].run.runId).toBe('run-dir-2');
    expect(tree[1].level).toBe(0);
    expect(tree[2].run.runId).toBe('run-dir-3');
    expect(tree[2].level).toBe(0);
  });
});

describe('projectConversationRun', () => {
  const baseConversation: ConversationRunLike = {
    id: 'c1',
    name: 'Fix bug',
    created_at: 100,
    modified_at: 200,
    status: 'pending',
  };

  it('surfaces an active runtime even when its stored status is stale', () => {
    const run = projectConversationRun({
      ...baseConversation,
      status: 'finished',
      runtime: {
        state: 'running',
        is_processing: true,
        can_send_message: false,
        has_task: true,
        pending_confirmations: 0,
        turn_id: 't1',
      },
    });
    expect(run).toMatchObject({ status: 'running', turnId: 't1', completedAt: null });
  });

  it('does not show stale stored running status when the live runtime is idle', () => {
    expect(
      projectConversationRun({
        ...baseConversation,
        status: 'running',
        runtime: {
          state: 'idle',
          is_processing: false,
          can_send_message: true,
          has_task: false,
          pending_confirmations: 0,
          turn_id: null,
        },
      })
    ).toBeNull();
  });

  it('surfaces pending confirmations before processing status', () => {
    const run = projectConversationRun({
      ...baseConversation,
      runtime: {
        state: 'waiting_confirmation',
        is_processing: true,
        can_send_message: false,
        has_task: true,
        pending_confirmations: 1,
        turn_id: 't1',
      },
    });
    expect(run?.status).toBe('waiting');
  });

  it('does not treat pending conversations as interrupted runs', () => {
    expect(projectConversationRun(baseConversation)).toBeNull();
  });
});
describe('isRunActionable / isRunActive', () => {
  const mk = (status: DurableRun['status']): DurableRun => ({
    runId: 'r',
    source: 'org',
    status,
    label: 'x',
    parentId: null,
    startedAt: 0,
    updatedAt: 0,
    completedAt: null,
    recovered: false,
  });

  it('flags waiting/interrupted/failed as actionable', () => {
    expect(isRunActionable(mk('waiting'))).toBe(true);
    expect(isRunActionable(mk('interrupted'))).toBe(true);
    expect(isRunActionable(mk('failed'))).toBe(true);
    expect(isRunActionable(mk('completed'))).toBe(false);
  });

  it('flags running/queued as active', () => {
    expect(isRunActive(mk('running'))).toBe(true);
    expect(isRunActive(mk('queued'))).toBe(true);
    expect(isRunActive(mk('completed'))).toBe(false);
  });
});

describe('sortRunsForInbox', () => {
  const mk = (status: DurableRun['status'], updatedAt: number): DurableRun => ({
    runId: `r-${updatedAt}`,
    source: 'org',
    status,
    label: 'x',
    parentId: null,
    startedAt: 0,
    updatedAt,
    completedAt: null,
    recovered: false,
  });

  it('surfaces actionable runs above older completed runs', () => {
    const sorted = sortRunsForInbox([mk('completed', 9000), mk('failed', 1000)]);
    expect(sorted[0].status).toBe('failed');
  });

  it('sorts by updatedAt descending within the same group', () => {
    const sorted = sortRunsForInbox([mk('running', 1000), mk('running', 5000)]);
    expect(sorted.map((r) => r.updatedAt)).toEqual([5000, 1000]);
  });
});
