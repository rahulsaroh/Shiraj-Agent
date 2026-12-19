/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OrgArtifactService } from '@process/services/org/orgArtifactService';
import { createManifestCheckpoint, planManifestRestore } from '@process/services/org/orgManifestCheckpointService';

let root: string;
let metaPath: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aion-artifact-'));
  metaPath = path.join(root, 'artifacts.json');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('OrgArtifactService.readPreview', () => {
  it('reads a registered file inside the project root', () => {
    fs.writeFileSync(path.join(root, 'report.md'), '# Hello');
    const service = new OrgArtifactService(metaPath, () => [root]);
    const artifact = service.register({ projectId: 'p1', runId: 'r1', kind: 'file', path: 'report.md' });
    expect(service.readPreview({ projectId: 'p1', runId: 'r1', artifactId: artifact.id })).toContain('Hello');
  });

  it('refuses sensitive targets even when registered', () => {
    fs.writeFileSync(path.join(root, '.env'), 'SECRET=1');
    const service = new OrgArtifactService(metaPath, () => [root]);
    const artifact = service.register({ projectId: 'p1', runId: 'r1', kind: 'file', path: '.env' });
    expect(() => service.readPreview({ projectId: 'p1', runId: 'r1', artifactId: artifact.id })).toThrow(/Sensitive/);
  });

  it('rejects unknown artifact ids without reading', () => {
    const service = new OrgArtifactService(metaPath, () => [root]);
    expect(() => service.readPreview({ projectId: 'p1', runId: 'r1', artifactId: 'nope' })).toThrow(/not found/);
  });
});

describe('planManifestRestore', () => {
  it('flags dirty files as conflicts and clean files as not', async () => {
    fs.writeFileSync(path.join(root, 'clean.txt'), 'clean');
    fs.writeFileSync(path.join(root, 'dirty.txt'), 'orig');
    const checkpoint = await createManifestCheckpoint(root, ['clean.txt', 'dirty.txt']);
    fs.writeFileSync(path.join(root, 'dirty.txt'), 'edited after checkpoint');
    const plan = await planManifestRestore(root, checkpoint.checkpointId, ['clean.txt', 'dirty.txt']);
    const byPath = new Map(plan.map((entry) => [entry.path, entry]));
    expect(byPath.get('clean.txt')?.conflict).toBe(false);
    expect(byPath.get('dirty.txt')?.conflict).toBe(true);
    expect(byPath.get('dirty.txt')?.currentDigest).not.toBeNull();
  });

  it('fails closed for paths outside the checkpoint', async () => {
    fs.writeFileSync(path.join(root, 'a.txt'), 'a');
    const checkpoint = await createManifestCheckpoint(root, ['a.txt']);
    await expect(planManifestRestore(root, checkpoint.checkpointId, ['missing.txt'])).rejects.toThrow(
      /not in checkpoint/
    );
  });
});
