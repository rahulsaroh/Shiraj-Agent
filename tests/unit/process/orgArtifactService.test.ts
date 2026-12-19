import { OrgArtifactService } from '@process/services/org/orgArtifactService';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let temp: string;
let root: string;
let outside: string;
let metadata: string;
let service: OrgArtifactService;
const scope = { projectId: 'project-1', runId: 'run-1' };

function openRegistry() {
  return new OrgArtifactService(metadata, (projectId) => (projectId === scope.projectId ? [root] : []));
}

beforeEach(() => {
  temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'org-artifacts-')));
  root = path.join(temp, 'project');
  outside = path.join(temp, 'project-other');
  metadata = path.join(temp, 'app', 'artifacts.json');
  for (const directory of [root, outside]) {
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, 'report.txt'), 'private file bytes');
  }
  service = openRegistry();
});

afterEach(() => fs.rmSync(temp, { recursive: true, force: true }));

describe('organization artifact registry', () => {
  it('persists metadata and distinct stable registration IDs without storing file bytes', () => {
    const input = {
      ...scope,
      kind: 'file' as const,
      path: 'report.txt',
      checkpointId: 'checkpoint-1',
      previewRoute: '/preview/report',
    };
    const first = service.register(input);
    const second = openRegistry().register(input);
    expect(first.id).not.toBe(second.id);
    expect(openRegistry().list(scope)).toEqual([first, second]);
    expect(fs.readFileSync(metadata, 'utf8')).not.toContain('private file bytes');
  });

  it('scopes external metadata to its authorized project and run', () => {
    const artifact = service.register({ ...scope, kind: 'external', url: 'https://example.org/report' });
    expect(openRegistry().list(scope)).toEqual([artifact]);
    expect(service.list({ ...scope, runId: 'run-2' })).toEqual([]);
    expect(service.list({ ...scope, projectId: 'project-2' })).toEqual([]);
  });

  it.each(['../project/report.txt', '../project-other/report.txt', 'missing.txt', '.'])(
    'rejects unsafe or non-file path %s',
    (file) => {
      expect(() => service.register({ ...scope, kind: 'file', path: file })).toThrow(/artifact path|authorized/);
    }
  );

  it('rejects an absolute sibling path despite the common root prefix', () => {
    expect(() => service.register({ ...scope, kind: 'file', path: path.join(outside, 'report.txt') })).toThrow();
  });

  it.each(['inside', 'outside'])('rejects a linked directory pointing %s the root', (destination) => {
    fs.symlinkSync(destination === 'inside' ? root : outside, path.join(root, 'link'), 'junction');
    expect(() => service.register({ ...scope, kind: 'file', path: 'link/report.txt' })).toThrow();
  });

  it('does not overwrite malformed persisted metadata', () => {
    fs.mkdirSync(path.dirname(metadata));
    fs.writeFileSync(metadata, '{}');
    expect(() => service.register({ ...scope, kind: 'file', path: 'report.txt' })).toThrow(/metadata store/);
    expect(fs.readFileSync(metadata, 'utf8')).toBe('{}');
  });
});
