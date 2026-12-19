/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OrgRecoveryRestorePlanEntry } from '@/common/types/run/recovery';
import { isUtf8 } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, lstat, mkdir, open, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const CHECKPOINT_DIR = '.aionui-checkpoints';
const MAX_FILES = 1024;
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const DIGEST = /^[a-f0-9]{64}$/;
const ID = /^org-manifest-[a-f0-9-]{36}$/;

export type OrgManifestCheckpointMetadata = { title?: string; workProjectId?: string; runId?: string };

type Entry = { path: string; size: number; sha256: string; mode: number };
export type OrgManifestCheckpoint = {
  version: 1;
  checkpointId: string;
  metadata: OrgManifestCheckpointMetadata;
  files: Entry[];
  digest: string;
};

type RestoreOptions = {
  /** Digests of the edited files the caller has reviewed and approved overwriting. */
  expectedCurrentDigests?: Readonly<Record<string, string>>;
  /** Explicit caller-confirmed override of the digest guard, not of any path or integrity checks. */
  force?: boolean;
};

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function validatePath(value: string): void {
  if (typeof value !== 'string' || value.length > 512) throw new Error('Invalid checkpoint path');
  for (const part of value.split('/')) {
    const name = part.toLowerCase();
    if (
      !name ||
      /[\\:<>"|?*]/.test(name) ||
      Array.from(name).some((character) => character.charCodeAt(0) < 32) ||
      /[. ]$/.test(name) ||
      /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/.test(name) ||
      [
        '.git',
        'node_modules',
        CHECKPOINT_DIR,
        '.ssh',
        '.aws',
        '.gnupg',
        '.npmrc',
        '.netrc',
        '.pypirc',
        '.docker',
      ].includes(name) ||
      /^(?:\.env(?:\.|$)|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.|$))|(?:^|[._-])(?:credentials?|secrets?)(?:[._-]|$)|\.(?:pem|key|pfx|p12|jks|kdbx)$/i.test(
        name
      )
    ) {
      throw new Error('Invalid or excluded checkpoint path');
    }
  }
}

function validateSelection(files: readonly string[]): void {
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES) {
    throw new Error('Invalid checkpoint selection size');
  }
  const seen = new Set<string>();
  for (const file of files) {
    validatePath(file);
    const key = file.toLowerCase();
    if (seen.has(key)) throw new Error('Duplicate checkpoint path');
    seen.add(key);
  }
}

async function checkedPath(absolute: string, kind: 'directory' | 'file') {
  const { root } = path.parse(absolute);
  let cursor = root;
  for (const part of path.relative(root, absolute).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part);
    const info = await lstat(cursor);
    if (info.isSymbolicLink() || (cursor !== absolute && !info.isDirectory())) {
      throw new Error('Unsafe checkpoint filesystem path');
    }
  }
  const info = await lstat(absolute);
  if (
    (kind === 'directory' ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) ||
    info.isSymbolicLink() ||
    path.relative(absolute, await realpath(absolute)) !== ''
  ) {
    throw new Error('Unsafe checkpoint filesystem path');
  }
  return info;
}

async function projectRoot(projectFolder: string): Promise<string> {
  if (
    typeof projectFolder !== 'string' ||
    !path.isAbsolute(projectFolder) ||
    projectFolder.includes('\0') ||
    projectFolder.split(/[\\/]/).includes('..') ||
    /^(?:\\\\[?.]\\|\/\/)/.test(projectFolder)
  ) {
    throw new Error('Invalid project root');
  }
  const root = path.resolve(projectFolder);
  if (root === path.parse(root).root) throw new Error('Project root cannot be a filesystem root');
  await checkedPath(root, 'directory');
  return root;
}

async function readBounded(file: string, limit: number) {
  const info = await checkedPath(file, 'file');
  if (info.size > limit) throw new Error('Checkpoint size limit exceeded');
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.ino !== info.ino ||
      opened.dev !== info.dev ||
      opened.size !== info.size
    ) {
      throw new Error('Checkpoint file changed while opening');
    }
    const data = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (offset !== info.size || after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs) {
      throw new Error('Checkpoint file changed while reading');
    }
    return { data: data.subarray(0, offset), mode: info.mode & 0o777 };
  } finally {
    await handle.close();
  }
}

function validateMetadata(metadata: OrgManifestCheckpointMetadata): OrgManifestCheckpointMetadata {
  const { title, workProjectId, runId } = metadata;
  for (const value of [title, workProjectId, runId]) {
    if (value !== undefined && (typeof value !== 'string' || value.length > 256 || value.includes('\0'))) {
      throw new Error('Invalid checkpoint metadata');
    }
  }
  return { title, workProjectId, runId };
}

/**
 * Capture only explicitly approved, non-secret files under one caller-authorized project root.
 * Common credential paths are blocked; names alone cannot detect secrets embedded in approved files
 * or metadata. The caller must vet both. Storage is local plaintext; use a private project directory.
 */
export async function createManifestCheckpoint(
  projectFolder: string,
  selectedPaths: readonly string[],
  metadata: OrgManifestCheckpointMetadata = {}
): Promise<
  { success: true; checkpointId: string; manifest: OrgManifestCheckpoint } | { success: false; error: string }
> {
  try {
    const root = await projectRoot(projectFolder);
    validateSelection(selectedPaths);
    const safeMetadata = validateMetadata(metadata);
    const files: Entry[] = [];
    const blobs: Buffer[] = [];
    let total = 0;
    for (const relative of [...selectedPaths].toSorted()) {
      const { data, mode } = await readBounded(path.join(root, relative), MAX_BYTES - total);
      total += data.length;
      files.push({ path: relative, size: data.length, sha256: sha256(data), mode });
      blobs.push(data);
    }
    const checkpointId = `org-manifest-${randomUUID()}`;
    const body = { version: 1 as const, checkpointId, metadata: safeMetadata, files };
    const manifest = { ...body, digest: sha256(JSON.stringify(body)) };
    const json = JSON.stringify(manifest);
    if (Buffer.byteLength(json) > MAX_MANIFEST_BYTES) throw new Error('Checkpoint manifest too large');
    const store = path.join(root, CHECKPOINT_DIR);
    await mkdir(store, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    await checkedPath(store, 'directory');
    const checkpoint = path.join(store, checkpointId);
    await mkdir(checkpoint, { mode: 0o700 });
    for (const [index, blob] of blobs.entries()) {
      await checkedPath(checkpoint, 'directory');
      await writeFile(path.join(checkpoint, `${index}.blob`), blob, { flag: 'wx', mode: 0o600 });
    }
    await checkedPath(checkpoint, 'directory');
    await writeFile(path.join(checkpoint, 'manifest.json'), json, { flag: 'wx', mode: 0o600 });
    return { success: true, checkpointId, manifest };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function loadManifest(checkpoint: string, checkpointId: string): Promise<OrgManifestCheckpoint> {
  const { data } = await readBounded(path.join(checkpoint, 'manifest.json'), MAX_MANIFEST_BYTES);
  const stored = JSON.parse(data.toString('utf8')) as OrgManifestCheckpoint;
  if (
    stored.version !== 1 ||
    stored.checkpointId !== checkpointId ||
    !Array.isArray(stored.files) ||
    stored.files.length > MAX_FILES
  ) {
    throw new Error('Invalid checkpoint manifest');
  }
  let total = 0;
  const files = stored.files.map(({ path: relative, size, sha256: hash, mode }) => {
    total += size;
    if (
      !Number.isSafeInteger(size) ||
      size < 0 ||
      total > MAX_BYTES ||
      typeof hash !== 'string' ||
      !DIGEST.test(hash) ||
      !Number.isInteger(mode) ||
      mode < 0 ||
      mode > 0o777
    ) {
      throw new Error('Invalid checkpoint manifest entry');
    }
    return { path: relative, size, sha256: hash, mode };
  });
  validateSelection(files.map((entry) => entry.path));
  const body = { version: 1 as const, checkpointId, metadata: validateMetadata(stored.metadata), files };
  if (sha256(JSON.stringify(body)) !== stored.digest) throw new Error('Checkpoint manifest digest mismatch');
  return { ...body, digest: stored.digest };
}

/**
 * Restore exact selected manifest paths. Missing targets fail closed, even with force. By default
 * current content must match the checkpoint; pass approved current digests or explicitly confirm force.
 * All selected files are preflighted before writes; replacement is atomic per file, not as a batch.
 * Hashes detect corruption, not tampering by someone with write access to checkpoint storage.
 * Node's pathname APIs cannot pin ancestor directories across operations: callers must exclude concurrent
 * filesystem mutation (including other restores) and must not use attacker-writable project/storage trees.
 */
export async function restoreManifestCheckpoint(
  projectFolder: string,
  checkpointId: string,
  selectedPaths: readonly string[],
  options: RestoreOptions = {}
): Promise<{ success: true; restoredPaths: string[] } | { success: false; error: string; restoredPaths: string[] }> {
  const restoredPaths: string[] = [];
  try {
    const root = await projectRoot(projectFolder);
    if (typeof checkpointId !== 'string' || !ID.test(checkpointId)) throw new Error('Invalid checkpoint ID');
    validateSelection(selectedPaths);
    const checkpoint = path.join(root, CHECKPOINT_DIR, checkpointId);
    const manifest = await loadManifest(checkpoint, checkpointId);
    const byPath = new Map(manifest.files.map((entry, index) => [entry.path, { entry, index }]));
    const force = options.force === true;
    const plan = [];
    for (const relative of selectedPaths) {
      const selected = byPath.get(relative);
      if (!selected) throw new Error('Selected path is not in checkpoint');
      const { entry, index } = selected;
      const { data } = await readBounded(path.join(checkpoint, `${index}.blob`), entry.size);
      if (data.length !== entry.size || sha256(data) !== entry.sha256)
        throw new Error('Checkpoint blob integrity mismatch');
      const target = path.join(root, relative);
      const digests = options.expectedCurrentDigests;
      const expected = digests && Object.hasOwn(digests, relative) ? digests[relative] : entry.sha256;
      if (typeof expected !== 'string' || !DIGEST.test(expected)) throw new Error('Invalid expected current digest');
      const current = await readBounded(target, MAX_BYTES);
      const currentDigest = sha256(current.data);
      if (!force && currentDigest !== expected) throw new Error('Current file digest mismatch');
      plan.push({ entry, target, data, currentDigest });
    }
    const staged: Array<{
      entry: (typeof plan)[number]['entry'];
      target: (typeof plan)[number]['target'];
      currentDigest: (typeof plan)[number]['currentDigest'];
      temp: string;
    }> = [];
    try {
      for (const { entry, target, data, currentDigest } of plan) {
        const parent = path.dirname(target);
        await checkedPath(parent, 'directory');
        const temp = path.join(parent, `.aionui-restore-${randomUUID()}.tmp`);
        const handle = await open(temp, 'wx', 0o600);
        try {
          await handle.writeFile(data);
        } finally {
          await handle.close();
        }
        await checkedPath(temp, 'file');
        await chmod(temp, entry.mode);
        const current = await readBounded(target, MAX_BYTES);
        if (sha256(current.data) !== currentDigest) throw new Error('Current file changed during restore');
        staged.push({ entry, target, currentDigest, temp });
      }
    } catch (error) {
      await Promise.allSettled(
        staged.map(({ temp }) =>
          checkedPath(temp, 'file')
            .then(() => unlink(temp))
            .catch((): undefined => undefined)
        )
      );
      throw error;
    }
    try {
      for (const { entry, target, currentDigest, temp } of staged) {
        const current = await readBounded(target, MAX_BYTES);
        if (sha256(current.data) !== currentDigest) throw new Error('Current file changed during restore');
        await rename(temp, target);
        restoredPaths.push(entry.path);
      }
    } catch (error) {
      await Promise.allSettled(
        staged
          .filter(({ entry }) => !restoredPaths.includes(entry.path))
          .map(({ temp }) =>
            checkedPath(temp, 'file')
              .then(() => unlink(temp))
              .catch((): undefined => undefined)
          )
      );
      throw error;
    }
    return { success: true, restoredPaths };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error), restoredPaths };
  }
}

function findConflictLine(checkpoint: Buffer, current: Buffer): number | undefined {
  if (checkpoint.includes(0) || current.includes(0) || !isUtf8(checkpoint) || !isUtf8(current)) return undefined;

  let line = 1;
  for (let offset = 0; offset < current.length; offset++) {
    const byte = current[offset];
    if (byte !== checkpoint[offset]) return line;
    if (byte === 10 || (byte === 13 && current[offset + 1] !== 10)) line++;
  }
  // A deletion at EOF has a current location only if it shortened an existing line.
  const lastByte = current.at(-1);
  return lastByte !== undefined && lastByte !== 10 && lastByte !== 13 ? line : undefined;
}

/**
 * Preview a restore without writing: validate the checkpoint and selection,
 * then report each file's current vs checkpoint digest. Files whose current
 * content differs from the checkpoint are flagged as conflicts.
 */
export async function planManifestRestore(
  projectFolder: string,
  checkpointId: string,
  selectedPaths: readonly string[]
): Promise<OrgRecoveryRestorePlanEntry[]> {
  const root = await projectRoot(projectFolder);
  if (typeof checkpointId !== 'string' || !ID.test(checkpointId)) throw new Error('Invalid checkpoint ID');
  validateSelection(selectedPaths);
  const checkpoint = path.join(root, CHECKPOINT_DIR, checkpointId);
  const manifest = await loadManifest(checkpoint, checkpointId);
  const byPath = new Map(manifest.files.map((entry, index) => [entry.path, { entry, index }]));
  const plan: OrgRecoveryRestorePlanEntry[] = [];
  for (const relative of selectedPaths) {
    const selected = byPath.get(relative);
    if (!selected) throw new Error('Selected path is not in checkpoint');
    const { entry, index } = selected;
    const { data } = await readBounded(path.join(checkpoint, `${index}.blob`), entry.size);
    if (data.length !== entry.size || sha256(data) !== entry.sha256)
      throw new Error('Checkpoint blob integrity mismatch');
    let currentDigest: string | null = null;
    let conflictLine: number | undefined;
    try {
      const current = await readBounded(path.join(root, relative), MAX_BYTES);
      currentDigest = sha256(current.data);
      if (currentDigest !== entry.sha256) conflictLine = findConflictLine(data, current.data);
    } catch {
      currentDigest = null;
    }
    plan.push({
      path: relative,
      currentDigest,
      checkpointDigest: entry.sha256,
      size: entry.size,
      conflict: currentDigest !== entry.sha256,
      ...(conflictLine === undefined ? {} : { conflictLine }),
    });
  }
  return plan;
}
