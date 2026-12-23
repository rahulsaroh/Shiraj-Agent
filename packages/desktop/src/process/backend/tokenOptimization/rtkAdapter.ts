/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { RtkGainSnapshot, RtkStatus } from '@/common/costs/optimization';

const execFileAsync = promisify(execFile);

const STATUS_CACHE_TTL_MS = 60_000;
let cachedStatus: RtkStatus | null = null;

/**
 * Supported base commands and subcommands where RTK (Rust Token Killer)
 * provides reliable, lossless-enough compact filtering without altering exit codes.
 */
const RTK_SUPPORTED_PATTERNS: readonly RegExp[] = [
  /^git\s+(?:status|diff|log|branch|show|stash|tag|fetch|pull|push|add|commit|ls-files)\b/i,
  /^(?:npm|pnpm|yarn|bun)\s+(?:test|run\s+test|run\s+lint|run\s+build|run\s+typecheck|install|ci|ls|outdated)\b/i,
  /^(?:npx|bunx|pnpx)\s+(?:vitest|jest|tsc|eslint|oxlint|playwright|prettier)\b/i,
  /^(?:vitest|jest|pytest|tsc|eslint|oxlint|ruff|mypy|flake8|golangci-lint)\b/i,
  /^cargo\s+(?:test|build|check|clippy|fmt)\b/i,
  /^go\s+(?:test|build|vet)\b/i,
  /^docker\s+(?:ps|logs|images|compose\s+ps|compose\s+logs)\b/i,
  /^kubectl\s+(?:get|logs|describe|pods)\b/i,
  /^(?:rg|grep|find|ls|tree)\b/i,
];

/**
 * Shell metacharacters / compound constructs where naively prefixing `rtk `
 * could break redirection, pipelines, subshells, or chained commands.
 */
const UNSAFE_SHELL_CONSTRUCT = /[|;&<>`$\r\n]|\$\(|&&|\|\|/;

export type RtkRewriteResult = {
  command: string;
  rewritten: boolean;
  originalCommand: string;
  reason?: string;
};

/** Resolve candidate RTK binary paths (PATH first, then standard ~/.local/bin). */
function getCandidateBinaries(): string[] {
  const isWin = process.platform === 'win32';
  const exeName = isWin ? 'rtk.exe' : 'rtk';
  const candidates = [exeName];
  const home = os.homedir();
  if (home) {
    const localBin = path.join(home, '.local', 'bin', exeName);
    if (fs.existsSync(localBin)) {
      candidates.push(localBin);
    }
    const cargoBin = path.join(home, '.cargo', 'bin', exeName);
    if (fs.existsSync(cargoBin)) {
      candidates.push(cargoBin);
    }
  }
  return candidates;
}

async function probeCandidateBinary(bin: string): Promise<RtkStatus | null> {
  try {
    const { stdout: versionOut } = await execFileAsync(bin, ['--version'], {
      timeout: 3_000,
      windowsHide: true,
    });
    const versionLine = versionOut.trim().split(/\r?\n/)[0] ?? '';
    if (!/^rtk\s+/i.test(versionLine)) return null;

    const { stdout: gainOut } = await execFileAsync(bin, ['gain'], {
      timeout: 3_000,
      windowsHide: true,
    });
    return {
      available: true,
      version: versionLine,
      binaryPath: bin,
      checkedAt: Date.now(),
      gainSummary: gainOut.trim().slice(0, 600) || null,
    };
  } catch {
    return null;
  }
}

/**
 * Probe whether RTK (Rust Token Killer) is installed and working.
 * Verifies `rtk --version` and checks `rtk gain` to avoid name collisions with unrelated binaries.
 */
export async function detectRtkStatus(options?: { forceRefresh?: boolean }): Promise<RtkStatus> {
  if (!options?.forceRefresh && cachedStatus && Date.now() - cachedStatus.checkedAt < STATUS_CACHE_TTL_MS) {
    return cachedStatus;
  }

  const results = await Promise.all(getCandidateBinaries().map((bin) => probeCandidateBinary(bin)));
  const found = results.find((status): status is RtkStatus => status !== null);
  if (found) {
    cachedStatus = found;
    return cachedStatus;
  }

  cachedStatus = {
    available: false,
    version: null,
    binaryPath: null,
    checkedAt: Date.now(),
    gainSummary: null,
  };
  return cachedStatus;
}

/** Synchronous read of the last cached RTK status (never blocks the event loop). */
export function getCachedRtkStatus(): RtkStatus | null {
  return cachedStatus;
}

/** Test-only helper to inject or clear cached RTK status. */
export function _setCachedRtkStatusForTests(status: RtkStatus | null): void {
  cachedStatus = status;
}

/**
 * Determine whether a shell command can be safely rewritten to run through RTK.
 */
export function isRtkEligibleCommand(command: string): { eligible: boolean; reason?: string } {
  const trimmed = command.trim();
  if (!trimmed) return { eligible: false, reason: 'empty' };
  if (/^rtk(?:\.exe)?\b/i.test(trimmed)) return { eligible: false, reason: 'already_rtk' };
  if (UNSAFE_SHELL_CONSTRUCT.test(trimmed)) return { eligible: false, reason: 'compound_shell_syntax' };

  for (const pattern of RTK_SUPPORTED_PATTERNS) {
    if (pattern.test(trimmed)) {
      return { eligible: true };
    }
  }
  return { eligible: false, reason: 'unsupported_command' };
}

/**
 * Rewrite an eligible shell command to execute through RTK when enabled and available.
 */
export function rewriteCommandForRtk(
  command: string,
  options: { enabled: boolean; rtkStatus?: RtkStatus | null }
): RtkRewriteResult {
  const trimmed = command.trim();
  if (!options.enabled) {
    return { command, rewritten: false, originalCommand: command, reason: 'disabled' };
  }
  const status = options.rtkStatus ?? cachedStatus;
  if (!status?.available) {
    return { command, rewritten: false, originalCommand: command, reason: 'rtk_unavailable' };
  }
  const check = isRtkEligibleCommand(trimmed);
  if (!check.eligible) {
    return { command, rewritten: false, originalCommand: command, reason: check.reason };
  }

  const bin =
    status.binaryPath && status.binaryPath.includes(' ') ? `"${status.binaryPath}"` : status.binaryPath || 'rtk';
  const rewrittenCmd = `${bin} ${trimmed}`;
  return {
    command: rewrittenCmd,
    rewritten: true,
    originalCommand: command,
  };
}

function parseScaledNumber(numStr: string, suffix?: string): number {
  const value = Number.parseFloat(numStr.replace(/,/g, ''));
  if (!Number.isFinite(value) || value < 0) return 0;
  switch (suffix?.toUpperCase()) {
    case 'K':
      return Math.round(value * 1_000);
    case 'M':
      return Math.round(value * 1_000_000);
    case 'B':
      return Math.round(value * 1_000_000_000);
    default:
      return Math.round(value);
  }
}

/**
 * Parse `rtk gain --format json` output (with safe plain-text fallback for older RTK releases).
 * Returns null if the output does not look like valid RTK gain telemetry.
 */
export function parseRtkGainOutput(raw: string): RtkGainSnapshot | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const parsed = JSON.parse(trimmed) as { summary?: Record<string, unknown> };
    const summary = parsed?.summary;
    if (summary && typeof summary === 'object') {
      const totalCommands = Number(summary.total_commands ?? 0);
      const totalInputTokens = Number(summary.total_input ?? 0);
      const totalOutputTokens = Number(summary.total_output ?? 0);
      const totalSavedTokens = Number(summary.total_saved ?? 0);
      if (
        Number.isFinite(totalCommands) &&
        Number.isFinite(totalInputTokens) &&
        Number.isFinite(totalOutputTokens) &&
        Number.isFinite(totalSavedTokens)
      ) {
        return {
          totalCommands: Math.max(0, Math.floor(totalCommands)),
          totalInputTokens: Math.max(0, Math.floor(totalInputTokens)),
          totalOutputTokens: Math.max(0, Math.floor(totalOutputTokens)),
          totalSavedTokens: Math.max(0, Math.floor(totalSavedTokens)),
        };
      }
    }
  } catch {
    // Fall through to plain-text parsing
  }

  const commandsMatch = trimmed.match(/Total commands:\s*([\d,]+)/i);
  const savedMatch = trimmed.match(/Tokens saved:\s*([\d.,]+)\s*([KMB])?/i);
  if (!commandsMatch || !savedMatch) return null;

  const inputMatch = trimmed.match(/Input tokens:\s*([\d.,]+)\s*([KMB])?/i);
  const outputMatch = trimmed.match(/Output tokens:\s*([\d.,]+)\s*([KMB])?/i);
  return {
    totalCommands: parseScaledNumber(commandsMatch[1]),
    totalInputTokens: inputMatch ? parseScaledNumber(inputMatch[1], inputMatch[2]) : 0,
    totalOutputTokens: outputMatch ? parseScaledNumber(outputMatch[1], outputMatch[2]) : 0,
    totalSavedTokens: parseScaledNumber(savedMatch[1], savedMatch[2]),
  };
}

/**
 * Fetch the current cumulative RTK gain snapshot without ever throwing or blocking
 * if `rtk` is missing, busy, or returns unsupported flags.
 */
export async function fetchRtkGainSnapshot(binaryPath?: string): Promise<RtkGainSnapshot | null> {
  const bin = binaryPath || cachedStatus?.binaryPath;
  if (!bin) {
    const status = await detectRtkStatus().catch((): null => null);
    if (!status?.available || !status.binaryPath) return null;
    return fetchRtkGainSnapshot(status.binaryPath);
  }

  try {
    const { stdout } = await execFileAsync(bin, ['gain', '--format', 'json'], {
      timeout: 3_000,
      windowsHide: true,
    });
    const parsed = parseRtkGainOutput(stdout);
    if (parsed) return parsed;
  } catch {
    // Older RTK versions may not support --format json; fall back to plain `rtk gain`
  }

  try {
    const { stdout } = await execFileAsync(bin, ['gain'], {
      timeout: 3_000,
      windowsHide: true,
    });
    return parseRtkGainOutput(stdout);
  } catch {
    return null;
  }
}
