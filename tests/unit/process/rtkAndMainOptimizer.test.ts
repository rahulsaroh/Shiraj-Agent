/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  _setCachedRtkStatusForTests,
  isRtkEligibleCommand,
  mainTokenOptimizer,
  rewriteCommandForRtk,
} from '@process/backend/tokenOptimization';

describe('RTK command eligibility and rewriting', () => {
  beforeEach(() => {
    _setCachedRtkStatusForTests({
      available: true,
      version: 'rtk 0.48.0',
      binaryPath: 'rtk',
      checkedAt: Date.now(),
    });
  });

  it('rewrites supported single shell commands when RTK is enabled and available', () => {
    const gitStatus = rewriteCommandForRtk('git status', { enabled: true });
    const bunTest = rewriteCommandForRtk('bun run test', { enabled: true });
    expect(gitStatus.rewritten).toBe(true);
    expect(gitStatus.command).toBe('rtk git status');
    expect(bunTest.rewritten).toBe(true);
    expect(bunTest.command).toBe('rtk bun run test');
  });

  it('refuses to rewrite compound pipes, already-rtk commands, or unsupported commands', () => {
    expect(isRtkEligibleCommand('rtk git status')).toEqual({ eligible: false, reason: 'already_rtk' });
    expect(isRtkEligibleCommand('git status | grep modified')).toEqual({
      eligible: false,
      reason: 'compound_shell_syntax',
    });
    expect(isRtkEligibleCommand('python custom_script.py')).toEqual({
      eligible: false,
      reason: 'unsupported_command',
    });
  });

  it('falls back to raw command when RTK is unavailable or disabled', () => {
    _setCachedRtkStatusForTests({
      available: false,
      version: null,
      binaryPath: null,
      checkedAt: Date.now(),
    });
    const unavailable = rewriteCommandForRtk('git diff', { enabled: true });
    const disabled = rewriteCommandForRtk('git diff', { enabled: false });
    expect(unavailable.rewritten).toBe(false);
    expect(unavailable.command).toBe('git diff');
    expect(disabled.rewritten).toBe(false);
  });
});

describe('MainTokenOptimizer pre-context pipeline', () => {
  beforeEach(() => {
    mainTokenOptimizer.resetForTests();
  });

  it('limits verbose shell stdout and emits a smart_limit optimization event', () => {
    const events: string[] = [];
    const unsub = mainTokenOptimizer.subscribeEvents((evt) => events.push(evt.strategy));
    const hugeStdout = Array.from({ length: 500 }, (_, i) => `output line ${i}: ${'k'.repeat(50)}`).join('\n');

    const res = mainTokenOptimizer.optimizeShellOutput({
      stdout: hugeStdout,
      stderr: '',
      exitCode: 0,
      command: 'npm run build',
      scope: 'organization',
      runId: 'run-1',
    });
    unsub();

    expect(res.truncated).toBe(true);
    expect(res.estimatedTokensSaved).toBeGreaterThan(500);
    expect(events).toContain('smart_limit');
  });

  it('deduplicates repeated identical tool payloads for the same session', () => {
    const bigTree = Array.from({ length: 100 }, (_, i) => `src/module-${i}/index.ts`).join('\n');
    const first = mainTokenOptimizer.optimizeToolPayload({
      toolName: 'scan_folder',
      args: { path: '/workspace' },
      result: bigTree,
      sessionKey: 'org-run-42',
    });
    const second = mainTokenOptimizer.optimizeToolPayload({
      toolName: 'scan_folder',
      args: { path: '/workspace' },
      result: bigTree,
      sessionKey: 'org-run-42',
    });

    expect(first.optimized).toBe(false);
    expect(second.optimized).toBe(true);
    expect(typeof second.result).toBe('string');
    expect(String(second.result)).toContain('[Token Optimization: Identical scan_folder result');
  });

  it('bypasses all optimization when master toggle is OFF', () => {
    mainTokenOptimizer.setSettings({ enabled: false });
    const hugeStdout = 'x'.repeat(30_000);
    const res = mainTokenOptimizer.optimizeShellOutput({
      stdout: hugeStdout,
      stderr: '',
      exitCode: 0,
      command: 'cat huge.log',
    });
    expect(res.truncated).toBe(false);
    expect(res.stdout).toBe(hugeStdout);
  });
});
