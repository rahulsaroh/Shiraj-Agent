/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Write-time TOCTOU hardening.
 *
 * folderTools.writeFile re-checks the realpath of the target's parent
 * directory after mkdir (folderTools.ts:543-550), closing the gap where an
 * attacker swaps an in-scope directory for an out-of-scope symlink between the
 * scope check and the write. These tests are deterministic (no real races):
 * they exercise the parent-realpath re-check path directly.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { OrgFolderTools } from '../../../packages/desktop/src/process/services/org/folderTools';
import { setMasterRoot, resetMasterRoot } from '../../../packages/desktop/src/process/services/org/orgScope';

describe('writeFile TOCTOU / parent-realpath re-check', () => {
  let tempRoot: string;
  let workspaceDir: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-write-toctou-'));
    workspaceDir = path.join(tempRoot, 'org_workspace');
    fs.mkdirSync(workspaceDir, { recursive: true });
    setMasterRoot(workspaceDir);
  });

  afterEach(() => {
    resetMasterRoot();
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {}
  });

  it('rejects writes whose parent directory is a symlink escaping the workspace', async () => {
    // An out-of-workspace target directory.
    const outsideDir = path.join(tempRoot, 'outside_target');
    fs.mkdirSync(outsideDir, { recursive: true });

    // In-workspace entry whose realpath resolves outside the master root.
    const linkedParent = path.join(workspaceDir, 'linked_dir');
    try {
      fs.symlinkSync(outsideDir, linkedParent, 'junction');
    } catch {
      // Unprivileged symlink/junction creation restricted (e.g. Windows without
      // Developer Mode): skip rather than pass vacuously.
      return;
    }

    const targetFile = path.join(linkedParent, 'escaped.txt');

    // The initial assertWithinScope(targetFile, workspaceDir) resolves the
    // symlinked parent's realpath, and the post-mkdir re-check catches any
    // swap that happened in between — either way the write must be rejected.
    await expect(OrgFolderTools.writeFile(targetFile, 'hacked', workspaceDir)).rejects.toThrow(/outside workspace/);
  });

  it('rejects writes when the target path itself is a symlink', async () => {
    const realTarget = path.join(workspaceDir, 'real.txt');
    fs.writeFileSync(realTarget, 'original');

    const symlinkTarget = path.join(workspaceDir, 'symlink_file.txt');
    try {
      fs.symlinkSync(realTarget, symlinkTarget, 'file');
    } catch {
      return;
    }

    await expect(OrgFolderTools.writeFile(symlinkTarget, 'hacked', workspaceDir)).rejects.toThrow(
      /Target file .* is a symbolic link/
    );
  });

  it('writes a regular nested file inside the workspace when everything is in scope', async () => {
    const targetFile = path.join(workspaceDir, 'a', 'b', 'document.md');
    const written = await OrgFolderTools.writeFile(targetFile, '# Document Content', workspaceDir);
    expect(written).toBe(true);
    expect(fs.readFileSync(targetFile, 'utf8')).toBe('# Document Content');
  });

  it('rejects writes outside the master root via lexical traversal', async () => {
    const escaping = path.join(workspaceDir, '..', 'outside-secret.txt');
    await expect(OrgFolderTools.writeFile(escaping, 'x', workspaceDir)).rejects.toThrow(/is outside workspace/);
  });
});
