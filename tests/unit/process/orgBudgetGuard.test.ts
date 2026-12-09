/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { clearCostLedgerForTesting, recordUsage, setBudget } from '@/common/costs/costLedgerStore';
import { enforceModelCallBudget } from '@/process/services/org/orgBudgetGuard';

describe('Org budget guardrails (before model call)', () => {
  beforeEach(() => {
    clearCostLedgerForTesting();
  });

  it('allows a model call when no budget is set', () => {
    const result = enforceModelCallBudget({
      runId: 'run_1',
      agentRole: 'developer',
    });
    expect(result.allowed).toBe(true);
    expect(result.paused).toBe(false);
    expect(result.reason).toBeNull();
  });

  it('warns at 80% but still allows the model call', () => {
    setBudget('agent', 'developer', 100);
    setBudget('org', 'org', 1000);
    recordUsage({
      run_id: 'run_1',
      agent_role: 'developer',
      provider: 'anthropic',
      model: 'claude-3-5-sonnet',
      input_tokens: 100_000,
      output_tokens: 13_333,
      estimated_cost: 80,
    });

    const result = enforceModelCallBudget({
      runId: 'run_1',
      agentRole: 'developer',
    });
    expect(result.allowed).toBe(true);
    expect(result.warned).toBe(true);
    expect(result.paused).toBe(false);
    expect(result.reason).toContain('Budget warning');
  });

  it('hard-pauses and blocks the next model call at 100%', () => {
    setBudget('agent', 'developer', 100);
    recordUsage({
      run_id: 'run_1',
      agent_role: 'developer',
      provider: 'anthropic',
      model: 'claude-3-5-sonnet',
      input_tokens: 100_000,
      output_tokens: 13_333,
      estimated_cost: 100,
    });

    const result = enforceModelCallBudget({
      runId: 'run_1',
      agentRole: 'developer',
    });
    expect(result.allowed).toBe(false);
    expect(result.paused).toBe(true);
    expect(result.reason).toContain('Budget hard pause');
    expect(result.reason).toContain('agent:developer');
  });

  it('blocks based on org-wide budget even when agent budget is fine', () => {
    setBudget('org', 'org', 50);
    setBudget('agent', 'developer', 1000);
    recordUsage({
      run_id: 'run_1',
      agent_role: 'developer',
      provider: 'anthropic',
      model: 'claude-3-5-sonnet',
      input_tokens: 100_000,
      output_tokens: 13_333,
      estimated_cost: 50,
    });

    const result = enforceModelCallBudget({
      runId: 'run_1',
      agentRole: 'developer',
    });
    expect(result.allowed).toBe(false);
    expect(result.paused).toBe(true);
    expect(result.reason).toContain('org:org');
  });

  it('is resumable after raising the budget', () => {
    setBudget('agent', 'developer', 100);
    recordUsage({
      run_id: 'run_1',
      agent_role: 'developer',
      provider: 'anthropic',
      model: 'claude-3-5-sonnet',
      input_tokens: 100_000,
      output_tokens: 13_333,
      estimated_cost: 100,
    });

    let result = enforceModelCallBudget({
      runId: 'run_1',
      agentRole: 'developer',
    });
    expect(result.paused).toBe(true);

    // Raise the agent budget and re-evaluate.
    setBudget('agent', 'developer', 500);
    result = enforceModelCallBudget({
      runId: 'run_1',
      agentRole: 'developer',
    });
    expect(result.allowed).toBe(true);
    expect(result.paused).toBe(false);
  });
});
