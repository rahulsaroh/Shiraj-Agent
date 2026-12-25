/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';

/**
 * Per-project audit log.
 *
 * Every shell command, file change (with diff) and approval decision is appended as a
 * single JSON line (jsonl) under:
 *   <masterRoot>/.aionui/audit/<projectId>.jsonl
 *
 * Secrets are never written: callers must pass already-sanitized command/file text.
 * The service itself also redacts obvious secret assignments defensively.
 */

export type OrgAuditKind = 'command' | 'file_change' | 'approval' | 'checkpoint' | 'undo';

export interface OrgAuditEntry {
  id: string;
  timestamp: number;
  projectId: string;
  kind: OrgAuditKind;
  /** Short human summary of what happened. */
  summary: string;
  /** Shell command (command kind). */
  command?: string;
  cwd?: string;
  exitCode?: number;
  timedOut?: boolean;
  durationMs?: number;
  /** File change details. */
  filePath?: string;
  /** Unified-ish diff text for file changes. */
  diff?: string;
  /** Approval decision. */
  decision?: 'allow' | 'ask' | 'deny' | 'approved' | 'rejected';
  reason?: string;
  /** Free-form extra metadata (must not contain secrets). */
  meta?: Record<string, unknown>;
}

export const MAX_AUDIT_LOG_BYTES = 32 * 1024 * 1024; // 32 MB rotation cap per project
export const MAX_AUDIT_GENERATIONS = 3; // Keep <projectId>.1.jsonl, .2.jsonl, .3.jsonl

function auditDir(masterRoot: string): string {
  return path.join(masterRoot, '.aionui', 'audit');
}

function logFile(masterRoot: string, projectId: string): string {
  const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'unknown';
  return path.join(auditDir(masterRoot), `${safeId}.jsonl`);
}

function rotatedLogFile(baseFile: string, generation: number): string {
  return baseFile.replace(/\.jsonl$/i, `.${generation}.jsonl`);
}

/** Return the ordered rotated audit file paths (.1.jsonl .. .3.jsonl) for a project. */
export function getRotatedAuditLogPaths(masterRoot: string, projectId: string): string[] {
  const base = logFile(masterRoot, projectId);
  return Array.from({ length: MAX_AUDIT_GENERATIONS }, (_, idx) => rotatedLogFile(base, idx + 1));
}

/**
 * Rotate `<projectId>.jsonl` into 3 generations (`.1.jsonl` -> `.2.jsonl` -> `.3.jsonl`)
 * when its size reaches or exceeds `maxLogBytes`, instead of truncating history to empty.
 */
export function rotateAuditLogIfNeeded(file: string, maxLogBytes = MAX_AUDIT_LOG_BYTES): boolean {
  try {
    if (!fs.existsSync(file)) return false;
    const stat = fs.statSync(file);
    if (stat.size < maxLogBytes) return false;

    const oldest = rotatedLogFile(file, MAX_AUDIT_GENERATIONS);
    if (fs.existsSync(oldest)) {
      fs.rmSync(oldest, { force: true });
    }
    for (let gen = MAX_AUDIT_GENERATIONS - 1; gen >= 1; gen--) {
      const src = rotatedLogFile(file, gen);
      const dst = rotatedLogFile(file, gen + 1);
      if (fs.existsSync(src)) {
        fs.renameSync(src, dst);
      }
    }
    fs.renameSync(file, rotatedLogFile(file, 1));
    return true;
  } catch {
    return false;
  }
}

/** Defensive secret redaction for any string that may be persisted. */
export function redactSecrets(text: string): string {
  if (!text) return text;
  return (
    text
      // KEY=value / TOKEN: value / password=... style assignments
      .replace(
        /((?:api[_-]?key|secret|token|password|passwd|pwd|credential|access[_-]?key)\s*[:=]\s*)(\S+)/gi,
        (_m, p1: string) => `${p1}[REDACTED]`
      )
      // Bearer tokens
      .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
  );
}

export function sanitizeAuditEntry(entry: OrgAuditEntry): OrgAuditEntry {
  const clean: OrgAuditEntry = { ...entry };
  if (clean.summary) clean.summary = redactSecrets(clean.summary);
  if (clean.command) clean.command = redactSecrets(clean.command);
  if (clean.diff) clean.diff = redactSecrets(clean.diff);
  if (clean.reason) clean.reason = redactSecrets(clean.reason);
  return clean;
}

/**
 * Append a single audit entry to the project's jsonl log.
 * Fails closed silently if the master root is unavailable (audit must never break execution,
 * but callers can check the returned boolean).
 */
export function appendAuditEntry(
  masterRoot: string | null,
  entry: OrgAuditEntry,
  options?: { maxLogBytes?: number }
): boolean {
  if (!masterRoot) return false;
  try {
    const dir = auditDir(masterRoot);
    fs.mkdirSync(dir, { recursive: true });
    const file = logFile(masterRoot, entry.projectId);
    const full: OrgAuditEntry = sanitizeAuditEntry({
      ...entry,
      id: entry.id || crypto.randomUUID(),
      timestamp: entry.timestamp || Date.now(),
    });
    // Rotate into 3 generational archives (.1.jsonl, .2.jsonl, .3.jsonl) if oversized.
    rotateAuditLogIfNeeded(file, options?.maxLogBytes ?? MAX_AUDIT_LOG_BYTES);
    fs.appendFileSync(file, JSON.stringify(full) + '\n', 'utf8');
    return true;
  } catch (err) {
    console.warn('[orgAuditLog] Failed to append audit entry:', err instanceof Error ? err.message : String(err));
    return false;
  }
}

function readAuditFile(file: string): OrgAuditEntry[] {
  if (!fs.existsSync(file)) return [];
  const content = fs.readFileSync(file, 'utf8');
  const entries: OrgAuditEntry[] = [];
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed) as OrgAuditEntry);
    } catch {
      // skip malformed line
    }
  }
  return entries;
}

/** Read all audit entries for a project (oldest first). Returns [] on any error. */
export function readAuditLog(masterRoot: string | null, projectId: string): OrgAuditEntry[] {
  if (!masterRoot) return [];
  try {
    return readAuditFile(logFile(masterRoot, projectId));
  } catch {
    return [];
  }
}

/** Read approval audit entries across all project JSONL files (newest first). */
export function readApprovalAuditLogs(masterRoot: string | null, limit = 500): OrgAuditEntry[] {
  if (!masterRoot) return [];
  try {
    const dir = auditDir(masterRoot);
    if (!fs.existsSync(dir)) return [];
    const byRequestId = new Map<string, OrgAuditEntry>();
    const standalone: OrgAuditEntry[] = [];
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.jsonl')) continue;
      for (const entry of readAuditFile(path.join(dir, file))) {
        if (entry.kind !== 'approval') continue;
        const requestId = typeof entry.meta?.requestId === 'string' ? entry.meta.requestId : '';
        if (!requestId) {
          standalone.push(entry);
          continue;
        }
        const existing = byRequestId.get(requestId);
        // Prefer the mirrored inbox entry (carries channel) over the raw broker-only entry.
        if (!existing || typeof entry.meta?.channel === 'string') {
          byRequestId.set(requestId, entry);
        }
      }
    }
    return [...standalone, ...byRequestId.values()].toSorted((a, b) => b.timestamp - a.timestamp).slice(0, limit);
  } catch {
    return [];
  }
}

/** Convenience: resolve the audit log file path for a project (used by the viewer/export). */
export function getAuditLogPath(masterRoot: string, projectId: string): string {
  return logFile(masterRoot, projectId);
}

/** For testing/reset: no persistent state is kept, provided for symmetry. */
export function _resetAuditLog(): void {
  // no-op: audit log is file-backed
}

/** Default temp dir helper (exported for tests that need an isolated root). */
export function defaultAuditTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-audit-'));
}
