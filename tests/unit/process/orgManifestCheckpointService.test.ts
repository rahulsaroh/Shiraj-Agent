/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createManifestCheckpoint,
  planManifestRestore,
  restoreManifestCheckpoint,
} from '@process/services/org/orgManifestCheckpointService';

const STORE = '.aionui-checkpoints';
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

let sandbox: string;
let root: string;
const file = (relative: string) => path.join(root, relative);

beforeEach(async () => {
  sandbox = await mkdtemp(path.join(await realpath(os.tmpdir()), 'org-manifest-'));
  root = path.join(sandbox, 'project');
  await mkdir(root);
  await writeFile(file('a.txt'), 'before a');
  await writeFile(file('b.txt'), 'before b');
});

afterEach(async () => {
  await rm(sandbox, { recursive: true, force: true });
});

async function capture(paths = ['a.txt', 'b.txt']) {
  const result = await createManifestCheckpoint(root, paths, { runId: 'run-1' });
  if (!result.success) throw new Error(result.error);
  return result;
}

describe('manifest restore preview locations', () => {
  it('locates the first changed line in the current text file', async () => {
    await writeFile(file('a.txt'), 'same\r\nold\r\nlast');
    const { checkpointId } = await capture(['a.txt']);
    await writeFile(file('a.txt'), 'same\r\nnew\r\nlast');

    const [entry] = await planManifestRestore(root, checkpointId, ['a.txt']);
    expect(entry).toMatchObject({ conflict: true, conflictLine: 2 });
  });

  it('omits locations for binary and missing files and deletions beyond the current file', async () => {
    await writeFile(file('a.txt'), 'same\nremoved');
    await writeFile(file('binary'), Buffer.from([0, 1]));
    const { checkpointId } = await capture(['a.txt', 'b.txt', 'binary']);
    await writeFile(file('a.txt'), 'same\n');
    await writeFile(file('binary'), Buffer.from([0, 2]));
    await rm(file('b.txt'));

    const entries = await planManifestRestore(root, checkpointId, ['a.txt', 'b.txt', 'binary']);
    expect(entries.map(({ conflict, conflictLine }) => [conflict, conflictLine])).toEqual([
      [true, undefined],
      [true, undefined],
      [true, undefined],
    ]);
  });
});

describe('manifest checkpoint capture', () => {
  it('persists file sizes, hashes and a manifest digest', async () => {
    const { checkpointId, manifest } = await capture(['a.txt']);
    const stored: unknown = JSON.parse(await readFile(file(`${STORE}/${checkpointId}/manifest.json`), 'utf8'));
    expect(stored).toEqual(manifest);
    expect(manifest.files).toEqual([{ path: 'a.txt', size: 8, sha256: digest('before a'), mode: expect.any(Number) }]);
    expect(manifest.digest).toMatch(/^[a-f0-9]{64}$/);
  });

  it.each([
    '../a.txt',
    'a.txt\0',
    '/a.txt',
    'a.txt:stream',
    '.git/config',
    'node_modules/x',
    `${STORE}/x`,
    '.env.local',
    'secrets.json',
  ])('rejects an unsafe or excluded path: %j', async (relative) => {
    expect(await createManifestCheckpoint(root, [relative])).toMatchObject({
      success: false,
      error: 'Invalid or excluded checkpoint path',
    });
  });

  it('rejects a missing project root', async () => {
    expect(await createManifestCheckpoint(file('missing'), ['a.txt'])).toMatchObject({ success: false });
  });
});

describe('manifest checkpoint restore', () => {
  it('restores only selected paths using approved current digests', async () => {
    const { checkpointId } = await capture();
    await writeFile(file('a.txt'), 'after a');
    await writeFile(file('b.txt'), 'after b');
    await writeFile(file('unknown.txt'), 'keep');
    expect(
      await restoreManifestCheckpoint(root, checkpointId, ['a.txt'], {
        expectedCurrentDigests: { 'a.txt': digest('after a') },
      })
    ).toEqual({ success: true, restoredPaths: ['a.txt'] });
    expect(await Promise.all(['a.txt', 'b.txt', 'unknown.txt'].map((name) => readFile(file(name), 'utf8')))).toEqual([
      'before a',
      'after b',
      'keep',
    ]);
  });

  it('rejects edited files by default and with a stale digest; allows explicit force', async () => {
    const { checkpointId } = await capture();
    await writeFile(file('a.txt'), 'after a');
    for (const options of [{}, { expectedCurrentDigests: { 'a.txt': digest('stale') } }]) {
      expect(await restoreManifestCheckpoint(root, checkpointId, ['a.txt'], options)).toMatchObject({
        success: false,
        error: 'Current file digest mismatch',
        restoredPaths: [],
      });
    }
    expect(await restoreManifestCheckpoint(root, checkpointId, ['a.txt'], { force: true })).toMatchObject({
      success: true,
    });
  });

  it('rejects a corrupt selected blob before replacing any target', async () => {
    const { checkpointId } = await capture();
    await writeFile(file('a.txt'), 'after a');
    await writeFile(file(`${STORE}/${checkpointId}/1.blob`), 'bad blob');
    expect(await restoreManifestCheckpoint(root, checkpointId, ['a.txt', 'b.txt'], { force: true })).toMatchObject({
      success: false,
      error: 'Checkpoint blob integrity mismatch',
      restoredPaths: [],
    });
    expect(await readFile(file('a.txt'), 'utf8')).toBe('after a');
  });

  it('rejects a modified manifest', async () => {
    const { checkpointId, manifest } = await capture();
    await writeFile(
      file(`${STORE}/${checkpointId}/manifest.json`),
      JSON.stringify({ ...manifest, metadata: { runId: 'other' } })
    );
    expect(await restoreManifestCheckpoint(root, checkpointId, ['a.txt'], { force: true })).toMatchObject({
      success: false,
      error: 'Checkpoint manifest digest mismatch',
    });
  });

  it('rejects nonmanifest and missing target paths even with force', async () => {
    const { checkpointId } = await capture(['a.txt']);
    expect(await restoreManifestCheckpoint(root, checkpointId, ['b.txt'], { force: true })).toMatchObject({
      success: false,
    });
    await rm(file('a.txt'));
    expect(await restoreManifestCheckpoint(root, checkpointId, ['a.txt'], { force: true })).toMatchObject({
      success: false,
    });
  });

  it('rejects a directory junction or symlink to an external target', async () => {
    const outside = path.join(sandbox, 'outside');
    await mkdir(outside);
    await writeFile(path.join(outside, 'a.txt'), 'outside');
    await mkdir(file('nested'));
    await writeFile(file('nested/a.txt'), 'inside');
    const { checkpointId } = await capture(['nested/a.txt']);
    await rm(file('nested'), { recursive: true });
    await symlink(outside, file('nested'), 'junction');
    expect(await restoreManifestCheckpoint(root, checkpointId, ['nested/a.txt'], { force: true })).toMatchObject({
      success: false,
    });
    expect(await readFile(path.join(outside, 'a.txt'), 'utf8')).toBe('outside');
  });
});
