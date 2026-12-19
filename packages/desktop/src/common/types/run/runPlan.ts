import type { PlanUpdate } from '@/common/types/platform/acpTypes';

export type RunPlanEntry = PlanUpdate['update']['entries'][number];
export type RunPlan = { runId: string; updatedAt: number; entries: RunPlanEntry[] };

export function createRunPlan(runId: string, entries: RunPlanEntry[], updatedAt = Date.now()): RunPlan {
  return { runId, updatedAt, entries };
}

export function planProgress(plan: RunPlan | null | undefined): { completed: number; total: number } {
  const entries = plan?.entries ?? [];
  return { completed: entries.filter(({ status }) => status === 'completed').length, total: entries.length };
}

export type RunPlanApprovalStatus = 'pending' | 'approved' | 'changes_requested' | 'rejected';
export type RunPlanAction =
  | { type: 'approve' }
  | { type: 'request_changes'; feedback: string }
  | { type: 'reject'; feedback?: string }
  | { type: 'convert_to_tasks' };
export type RunPlanActionResult =
  | { valid: true; action: RunPlanAction; approvalStatus: RunPlanApprovalStatus }
  | {
      valid: false;
      reason: 'invalid_action' | 'feedback_required' | 'empty_plan' | 'already_decided' | 'not_approved';
    };

/** Validate and normalize a plan action. The result describes approval state only, not backend execution. */
export function validateRunPlanAction(
  plan: RunPlan,
  status: RunPlanApprovalStatus,
  input: unknown
): RunPlanActionResult {
  if (!input || typeof input !== 'object' || !('type' in input)) return { valid: false, reason: 'invalid_action' };
  const feedback = 'feedback' in input ? input.feedback : undefined;
  if (feedback !== undefined && typeof feedback !== 'string') return { valid: false, reason: 'invalid_action' };
  const normalized = typeof feedback === 'string' ? feedback.trim() : undefined;
  switch (input.type) {
    case 'convert_to_tasks':
      if (status !== 'approved') return { valid: false, reason: 'not_approved' };
      if (!plan.entries.some(({ content }) => content.trim())) return { valid: false, reason: 'empty_plan' };
      return { valid: true, action: { type: 'convert_to_tasks' }, approvalStatus: status };
    case 'approve':
    case 'request_changes':
    case 'reject':
      if (status !== 'pending') return { valid: false, reason: 'already_decided' };
      if (input.type === 'request_changes') {
        if (!normalized) return { valid: false, reason: 'feedback_required' };
        return {
          valid: true,
          action: { type: 'request_changes', feedback: normalized },
          approvalStatus: 'changes_requested',
        };
      }
      if (input.type === 'reject') {
        return {
          valid: true,
          action: normalized ? { type: 'reject', feedback: normalized } : { type: 'reject' },
          approvalStatus: 'rejected',
        };
      }
      if (!plan.entries.some(({ content }) => content.trim())) return { valid: false, reason: 'empty_plan' };
      return { valid: true, action: { type: 'approve' }, approvalStatus: 'approved' };
    default:
      return { valid: false, reason: 'invalid_action' };
  }
}
