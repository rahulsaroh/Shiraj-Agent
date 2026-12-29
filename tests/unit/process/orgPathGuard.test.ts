/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertWithinScope,
  clearRegisteredKnowledgeRoots,
  registerKnowledgeReadOnlyRoot,
} from '@/process/services/org/pathGuard';

describe('pathGuard.assertWithinScope', () => {
  let root: string;
  let subdir: string;
  let siblingOutside: string;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'org-scope-root-'));
    subdir = path.join(root, 'projects', 'app1');
    fs.mkdirSync(subdir, { recursive: true });
    siblingOutside = path.join(path.dirname(root), `${path.basename(root)}-outside`);
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(siblingOutside, { recursive: true, force: true });
    clearRegisteredKnowledgeRoots();
  });

  it('allows the root itself', async () => {
    const res = await assertWithinScope(root, root);
    expect(res.allowed).toBe(true);
  });

  it('allows a child path under the root', async () => {
    const res = await assertWithinScope(subdir, root);
    expect(res.allowed).toBe(true);
    expect(path.normalize(res.resolved)).toContain('app1');
  });

  it('allows a not-yet-existing child path resolved via the nearest existing parent', async () => {
    const future = path.join(root, 'projects', 'app2', 'not-yet-created');
    const res = await assertWithinScope(future, root);
    expect(res.allowed).toBe(true);
  });

  it('blocks a `..` traversal that escapes the root', async () => {
    const escaping = path.join(root, '..', 'outside-secret.txt');
    const res = await assertWithinScope(escaping, root);
    expect(res.allowed).toBe(false);
  });

  it('blocks a sibling directory outside the root', async () => {
    fs.mkdirSync(siblingOutside, { recursive: true });
    const res = await assertWithinScope(siblingOutside, root);
    expect(res.allowed).toBe(false);
  });

  it('blocks a prefix-sharing sibling (root2) even when it shares the root name as a prefix', async () => {
    const prefixSibling = root + '-evil';
    fs.mkdirSync(prefixSibling, { recursive: true });
    try {
      const res = await assertWithinScope(prefixSibling, root);
      expect(res.allowed).toBe(false);
    } finally {
      fs.rmSync(prefixSibling, { recursive: true, force: true });
    }
  });

  it('rejects empty target or root', async () => {
    expect((await assertWithinScope('', root)).allowed).toBe(false);
    expect((await assertWithinScope(root, '')).allowed).toBe(false);
  });

  it('allows a registered read-only knowledge root only when explicitly opted in', async () => {
    const knowledge = fs.mkdtempSync(path.join(os.tmpdir(), 'org-knowledge-'));
    try {
      registerKnowledgeReadOnlyRoot(knowledge);
      const inside = path.join(knowledge, 'repo');
      fs.mkdirSync(inside, { recursive: true });

      // Without opt-in, a knowledge root outside the scope is blocked.
      expect((await assertWithinScope(inside, root)).allowed).toBe(false);
      // With opt-in, it is allowed.
      expect((await assertWithinScope(inside, root, { allowReadOnlyKnowledge: true })).allowed).toBe(true);
    } finally {
      fs.rmSync(knowledge, { recursive: true, force: true });
      clearRegisteredKnowledgeRoots();
    }
  });

  it('rejects paths containing null bytes or control characters', async () => {
    expect((await assertWithinScope(`${subdir}\0.txt`, root)).allowed).toBe(false);
    expect((await assertWithinScope(`${subdir}\nsecret`, root)).allowed).toBe(false);
    expect((await assertWithinScope(subdir, `${root}\0`)).allowed).toBe(false);
  });

  it('blocks symlink/junction escapes pointing outside the root', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'org-scope-escape-'));
    const linkPath = path.join(root, 'escape-link');
    try {
      const linkType = process.platform === 'win32' ? 'junction' : 'dir';
      fs.symlinkSync(outside, linkPath, linkType);
      const res = await assertWithinScope(path.join(linkPath, 'secret.txt'), root);
      expect(res.allowed).toBe(false);
    } finally {
      try {
        fs.rmSync(linkPath, { force: true });
      } catch {}
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  if (process.platform === 'win32') {
    it('blocks NTFS Alternate Data Streams (ADS)', async () => {
      const file = path.join(root, 'notes.txt');
      expect((await assertWithinScope(`${file}:hidden`, root)).allowed).toBe(false);
      expect((await assertWithinScope(`${file}::$DATA`, root)).allowed).toBe(false);
      expect((await assertWithinScope(file, `${root}:stream`)).allowed).toBe(false);
    });

    it('blocks Windows device-prefix paths', async () => {
      const devicePath = `\\\\?\\${path.join(root, 'notes.txt')}`;
      expect((await assertWithinScope(devicePath, root)).allowed).toBe(false);
      expect((await assertWithinScope('\\\\.\\pipe\\test', root)).allowed).toBe(false);
    });

    it('blocks Windows loopback admin share and external UNC paths', async () => {
      expect((await assertWithinScope('\\\\localhost\\c$\\Windows\\System32', root)).allowed).toBe(false);
      expect((await assertWithinScope('\\\\127.0.0.1\\c$\\Windows\\System32', root)).allowed).toBe(false);
      expect((await assertWithinScope('\\\\fileserver\\share\\secret.txt', root)).allowed).toBe(false);
    });

    it('handles Windows case-insensitivity for paths within the root', async () => {
      const mixedCase = subdir.toUpperCase();
      expect((await assertWithinScope(mixedCase, root.toLowerCase())).allowed).toBe(true);
    });
  }
});
