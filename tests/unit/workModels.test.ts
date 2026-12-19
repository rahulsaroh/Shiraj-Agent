import { createArtifact } from '@/common/types/run/artifact';
import { createRunPlan, planProgress, validateRunPlanAction } from '@/common/types/run/runPlan';
import { buildWorkProjectInstructions, createWorkProject } from '@/common/types/workProject/workProject';
import { describe, expect, it } from 'vitest';

describe('run plans', () => {
  it('counts completed entries and handles missing plans', () => {
    expect(planProgress(null)).toEqual({ completed: 0, total: 0 });
    expect(planProgress(createRunPlan('r', [{ content: 'done', status: 'completed' }]))).toEqual({
      completed: 1,
      total: 1,
    });
  });

  it('trims revision feedback and rejects blank feedback', () => {
    const plan = createRunPlan('r', []);
    expect(validateRunPlanAction(plan, 'pending', { type: 'request_changes', feedback: ' Revise scope. ' })).toEqual({
      valid: true,
      action: { type: 'request_changes', feedback: 'Revise scope.' },
      approvalStatus: 'changes_requested',
    });
    expect(validateRunPlanAction(plan, 'pending', { type: 'request_changes', feedback: ' ' })).toEqual({
      valid: false,
      reason: 'feedback_required',
    });
  });

  it('validates conversion only after approval, without returning created tasks', () => {
    const plan = createRunPlan('r', [{ content: 'Review requirements', status: 'pending' }]);
    expect(validateRunPlanAction(plan, 'pending', { type: 'convert_to_tasks' })).toEqual({
      valid: false,
      reason: 'not_approved',
    });
    expect(validateRunPlanAction(plan, 'approved', { type: 'convert_to_tasks' })).toEqual({
      valid: true,
      action: { type: 'convert_to_tasks' },
      approvalStatus: 'approved',
    });
  });

  it('rejects empty plans and malformed actions', () => {
    const plan = createRunPlan('r', []);
    expect(validateRunPlanAction(plan, 'pending', { type: 'approve' })).toEqual({ valid: false, reason: 'empty_plan' });
    expect(validateRunPlanAction(plan, 'pending', { type: 'reject', feedback: 1 })).toEqual({
      valid: false,
      reason: 'invalid_action',
    });
  });
});

describe('work projects', () => {
  it('normalizes project inputs and joins instructions', () => {
    const project = createWorkProject({
      id: 'p',
      name: ' Demo ',
      roots: [{ id: 'demo', path: '/demo' }],
      instructions: ['Use tests.', ''],
      backend: 'acp',
      model: null,
      permissionMode: null,
    });
    expect(project.name).toBe('Demo');
    expect(buildWorkProjectInstructions(project)).toBe('Use tests.');
  });

  it('rejects projects without a name or path', () => {
    expect(() =>
      createWorkProject({
        id: 'p',
        name: '',
        roots: [{ id: 'demo', path: '/demo' }],
        backend: 'acp',
        model: null,
        permissionMode: null,
      })
    ).toThrow();
  });
});

describe('artifacts', () => {
  it('keeps file paths and derives names across path formats', () => {
    expect(createArtifact('r', 'a\\b.txt').name).toBe('b.txt');
    expect(createArtifact('r', 'a/b.txt').name).toBe('b.txt');
  });

  it('rejects invalid registration identifiers and mixed locations', async () => {
    const { parseWorkArtifact } = await import('@/common/types/run/artifact');
    const artifact = { id: 'a', runId: 'r', projectId: 'p', kind: 'file', name: 'b.txt', path: 'b.txt', updatedAt: 0 };
    expect(() => parseWorkArtifact({ ...artifact, runId: '../r' })).toThrow();
    expect(() => parseWorkArtifact({ ...artifact, projectId: '' })).toThrow();
    expect(() => parseWorkArtifact({ ...artifact, url: 'https://example.org' })).toThrow();
  });
});
