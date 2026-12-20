/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { clearCostLedgerForTesting, recordUsage, setBudget } from '@/common/costs/costLedgerStore';
import { enforceModelCallBudget } from '@/process/services/org/orgBudgetGuard';
import {
  clearConversationContextHashes,
  extractTokenUsageFromFrame,
  filterUnchangedContextBlocks,
} from '@/process/services/org/orgTokenBudget';
import { buildHistoryFallback } from '@/renderer/pages/organization/utils/agentTurn';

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

describe('Org token usage extraction and context deduplication', () => {
  beforeEach(() => {
    clearConversationContextHashes();
  });

  it('extracts ACP acp_context_usage frames with breakdown, context limit, and cost', () => {
    const extracted = extractTokenUsageFromFrame({
      type: 'acp_context_usage',
      data: {
        used: 12500,
        size: 200000,
        cost: { amount: 0.042, currency: 'USD' },
        _meta: {
          input_tokens: 9000,
          output_tokens: 1500,
          cached_read_tokens: 2000,
        },
      },
    });
    expect(extracted).toEqual({
      contextLimit: 200000,
      usage: {
        total_tokens: 12500,
        context_tokens: 12500,
        cost: { amount: 0.042, currency: 'USD' },
        breakdown: {
          input_tokens: 9000,
          output_tokens: 1500,
          cached_read_tokens: 2000,
        },
      },
    });
  });

  it('extracts Aionrs finish frames with token counters', () => {
    const extracted = extractTokenUsageFromFrame({
      type: 'finish',
      data: {
        usage: {
          total_tokens: 3400,
          prompt_tokens: 2600,
          completion_tokens: 800,
        },
      },
    });
    expect(extracted).toEqual({
      usage: {
        total_tokens: 3400,
        breakdown: {
          input_tokens: 2600,
          output_tokens: 800,
        },
      },
    });
  });

  it('returns null when a frame carries no usage metrics', () => {
    expect(extractTokenUsageFromFrame({ type: 'finish', data: {} })).toBeNull();
  });

  it('deduplicates unchanged context blocks on warm sessions and re-injects only changed blocks', () => {
    const dirV1 = '# Organization Directory\n- Department Engineering (dept-1) — folder: /repo';
    const ctxV1 = '[Org Agent Context]\nRole: Team Lead (Alex)\nWorkspace: /repo';
    const delegation = 'For a request with multiple independent project subtasks...';

    // Turn 1 (new conversation): sends everything, 0 saved.
    const turn1 = filterUnchangedContextBlocks({
      conversationId: 'conv-1',
      createdNewConversation: true,
      blocks: { directory: dirV1, sessionContext: ctxV1, delegation },
    });
    expect(turn1.directory).toBe(dirV1);
    expect(turn1.sessionContext).toBe(ctxV1);
    expect(turn1.delegation).toBe(delegation);
    expect(turn1.tokensSaved).toBe(0);

    // Turn 2 (warm session, nothing changed): skips all repeated blocks and counts savings.
    const turn2 = filterUnchangedContextBlocks({
      conversationId: 'conv-1',
      createdNewConversation: false,
      blocks: { directory: dirV1, sessionContext: ctxV1, delegation },
    });
    expect(turn2.directory).toBe('');
    expect(turn2.sessionContext).toBe('');
    expect(turn2.delegation).toBe('');
    expect(turn2.tokensSaved).toBeGreaterThan(0);

    // Turn 3 (warm session, directory changed): re-injects only the updated directory.
    const dirV2 = `${dirV1}\n  - Project Billing (proj-2)`;
    const turn3 = filterUnchangedContextBlocks({
      conversationId: 'conv-1',
      createdNewConversation: false,
      blocks: { directory: dirV2, sessionContext: ctxV1, delegation },
    });
    expect(turn3.directory).toBe(dirV2);
    expect(turn3.sessionContext).toBe('');
    expect(turn3.delegation).toBe('');
    expect(turn3.tokensSaved).toBeGreaterThan(0);
  });

  it('starts buildHistoryFallback from the most recent compaction summary', () => {
    const fallback = buildHistoryFallback(
      [
        { id: 'm1', sender: 'User', role: 'user', content: 'Old pre-compaction request', timestamp: 1 },
        { id: 'm2', sender: 'CEO', role: 'assistant', content: 'Old long response', timestamp: 2 },
        {
          id: 'm3',
          sender: 'CEO',
          role: 'assistant',
          content: 'Key decisions: shipped v2 API.',
          timestamp: 3,
          isCompactionSummary: true,
        },
        { id: 'm4', sender: 'User', role: 'user', content: 'Follow-up after compact', timestamp: 4 },
        { id: 'm5', sender: 'User', role: 'user', content: 'Current message', timestamp: 5 },
      ],
      'CEO',
      'm5'
    );
    expect(fallback).not.toContain('Old pre-compaction request');
    expect(fallback).toContain('[Compacted conversation summary]');
    expect(fallback).toContain('Key decisions: shipped v2 API.');
    expect(fallback).toContain('Follow-up after compact');
  });
});
