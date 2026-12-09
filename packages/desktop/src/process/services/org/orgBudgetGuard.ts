/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Org budget guardrails enforced in the main process *before* a model call is
 * made. Per-org, per-department and per-agent budgets with a soft warning at
 * 80% and a hard pause at 100%. A paused run is resumable via
 * `raiseBudgetAndResume` (budgetEvaluator).
 *
 * This module is free of DOM/Electron imports so it is unit-testable under
 * Node. It reads spend from the shared cost ledger (`costLedgerStore`).
 */
import { evaluateBudgetThreshold } from '@/common/costs/budgetEvaluator';
import {
  getBudget,
  getSpendForAgent,
  getSpendForOrg,
  getSpendForRun,
  getSpendForTeam,
  getSpendThisMonthForDepartment,
} from '@/common/costs/costLedgerStore';
import type { BudgetEvaluation, BudgetScopeType } from '@/common/costs/types';

export interface OrgBudgetGuardParams {
  /** Run being billed. */
  runId: string;
  /** Agent role making the model call. */
  agentRole: string;
  /** Department owning the run (optional). */
  departmentId?: string;
  /** Team IDs in the department (for department monthly rollup). */
  departmentTeamIds?: string[];
  /** Team id for daily team budget (optional). */
  teamId?: string;
  /** Override budget amounts per scope (for tests / admin overrides). */
  overrides?: Partial<Record<BudgetScopeType, number>>;
}

export interface OrgBudgetGuardResult {
  allowed: boolean;
  warned: boolean;
  paused: boolean;
  reason: string | null;
  currentSpend: number;
  limit: number;
  ratio: number;
  evaluations: BudgetEvaluation[];
}

/** Evaluate every applicable budget scope for a pending model call. */
export function enforceModelCallBudget(params: OrgBudgetGuardParams): OrgBudgetGuardResult {
  const evaluations: BudgetEvaluation[] = [];

  // 1. Org-wide budget
  const orgSpend = getSpendForOrg().totalSpend;
  const orgLimit = params.overrides?.org ?? getOrgBudgetAmount();
  const orgEval = evaluateBudgetThreshold('org', 'org', orgSpend, orgLimit);
  if (orgEval.limit > 0) evaluations.push(orgEval);

  // 2. Agent budget
  const agentSpend = getSpendForAgent(params.agentRole).totalSpend;
  const agentLimit = params.overrides?.agent ?? getAgentBudgetAmount(params.agentRole);
  const agentEval = evaluateBudgetThreshold('agent', params.agentRole, agentSpend, agentLimit);
  if (agentEval.limit > 0) evaluations.push(agentEval);

  // 3. Run budget
  const runEval = evaluateBudgetThreshold(
    'run',
    params.runId,
    getSpendForRun(params.runId).totalSpend,
    params.overrides?.run
  );
  if (runEval.limit > 0) evaluations.push(runEval);

  // 4. Team daily budget
  if (params.teamId) {
    const teamEval = evaluateBudgetThreshold(
      'team_daily',
      params.teamId,
      getSpendForTeam(params.teamId).totalSpend,
      params.overrides?.team_daily
    );
    if (teamEval.limit > 0) evaluations.push(teamEval);
  }

  // 5. Department monthly budget
  if (params.departmentId && params.departmentTeamIds && params.departmentTeamIds.length > 0) {
    const deptEval = evaluateBudgetThreshold(
      'department_monthly',
      params.departmentId,
      getSpendThisMonthForDepartment(params.departmentTeamIds).totalSpend,
      params.overrides?.department_monthly
    );
    if (deptEval.limit > 0) evaluations.push(deptEval);
  }

  const blocked = evaluations.find((e) => !e.allowed);
  const warned = evaluations.some((e) => e.warned) && !blocked;
  const paused = !!blocked;

  let reason: string | null = null;
  if (blocked) {
    reason = `Budget hard pause (${blocked.scopeType}:${blocked.scopeId}) at ${(blocked.ratio * 100).toFixed(0)}% of limit ${blocked.limit}.`;
  } else if (warned) {
    const firstWarn = evaluations.find((e) => e.warned)!;
    reason = `Budget warning (${firstWarn.scopeType}:${firstWarn.scopeId}) at ${(firstWarn.ratio * 100).toFixed(0)}% of limit ${firstWarn.limit}.`;
  }

  // Pick the most severe spend/limit/ratio for the summary (blocked > warned > run).
  const primary = blocked ?? evaluations.find((e) => e.warned) ?? evaluations[0];

  return {
    allowed: !paused,
    warned,
    paused,
    reason,
    currentSpend: primary?.currentSpend ?? 0,
    limit: primary?.limit ?? 0,
    ratio: primary?.ratio ?? 0,
    evaluations,
  };
}

/** Resolve the org budget amount from stored budgets. */
function getOrgBudgetAmount(): number {
  const b = getBudget('org', 'org');
  return b ? b.amount : Infinity;
}

/** Resolve the agent budget amount from stored budgets. */
function getAgentBudgetAmount(agentRole: string): number {
  const b = getBudget('agent', agentRole);
  return b ? b.amount : Infinity;
}

export { evaluateBudgetThreshold };
