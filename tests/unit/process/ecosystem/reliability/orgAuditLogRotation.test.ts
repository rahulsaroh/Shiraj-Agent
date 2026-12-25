/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  appendAuditEntry,
  getAuditLogPath,
  getRotatedAuditLogPaths,
  MAX_AUDIT_GENERATIONS,
  readAuditLog,
} from '@process/services/org/orgAuditLog';

describe('orgAuditLog 3-generation rotation', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-audit-rot-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('rotates oversized logs into .1.jsonl, .2.jsonl, .3.jsonl without wiping history', () => {
    const projectId = 'proj-alpha';
    const maxLogBytes = 120; // tiny threshold to force multiple rotations

    // Write 5 entries that each exceed 120 bytes -> forces 4 rotations
    for (let i = 1; i <= 5; i++) {
      const ok = appendAuditEntry(
        root,
        {
          id: `e-${i}`,
          timestamp: 1000 + i,
          projectId,
          kind: 'command',
          summary: `Entry number ${i} with enough padding to cross the rotation threshold cleanly`,
          command: `echo step-${i}`,
        },
        { maxLogBytes }
      );
      expect(ok).toBe(true);
    }

    const activeFile = getAuditLogPath(root, projectId);
    const [gen1, gen2, gen3] = getRotatedAuditLogPaths(root, projectId);

    expect(MAX_AUDIT_GENERATIONS).toBe(3);
    expect(fs.existsSync(activeFile)).toBe(true);
    expect(fs.existsSync(gen1)).toBe(true);
    expect(fs.existsSync(gen2)).toBe(true);
    expect(fs.existsSync(gen3)).toBe(true);

    // Active file holds newest entry (e-5); generations hold e-4, e-3, e-2; e-1 aged out cleanly
    const activeEntries = readAuditLog(root, projectId);
    expect(activeEntries).toHaveLength(1);
    expect(activeEntries[0].id).toBe('e-5');

    expect(fs.readFileSync(gen1, 'utf8')).toContain('"id":"e-4"');
    expect(fs.readFileSync(gen2, 'utf8')).toContain('"id":"e-3"');
    expect(fs.readFileSync(gen3, 'utf8')).toContain('"id":"e-2"');
  });
});
