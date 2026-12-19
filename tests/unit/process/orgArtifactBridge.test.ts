import { initOrgArtifactBridge } from '@process/bridge/orgArtifactBridge';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { handlers, getRun, getProjects, getDataPath } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown) => Promise<unknown>>(),
  getRun: vi.fn(),
  getProjects: vi.fn(),
  getDataPath: vi.fn(),
}));
vi.mock('electron', () => ({ ipcMain: { handle: handlers.set.bind(handlers) } }));
vi.mock('@process/utils', () => ({ getDataPath }));
vi.mock('@process/services/org/orgRunManager', () => ({ orgRunManager: { getRun } }));
vi.mock('@process/services/org/orgStorageService', () => ({ orgStorageService: { getProjects } }));

let temp: string;
const scope = { projectId: 'p1', runId: 'r1' };

beforeEach(() => {
  temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'artifact-bridge-')));
  const workspacePath = path.join(temp, 'workspace');
  fs.mkdirSync(workspacePath);
  fs.writeFileSync(path.join(workspacePath, 'report.txt'), 'report');
  fs.writeFileSync(path.join(temp, 'outside.txt'), 'outside');
  getDataPath.mockReturnValue(path.join(temp, 'app'));
  getRun.mockResolvedValue({ projectId: scope.projectId });
  getProjects.mockResolvedValue([{ id: scope.projectId, workspacePath }]);
  initOrgArtifactBridge();
});

afterEach(() => fs.rmSync(temp, { recursive: true, force: true }));

it('registers and lists metadata for the stored project and run', async () => {
  const result = await handlers.get('org:registerArtifact')!(null, { ...scope, kind: 'file', path: 'report.txt' });
  await expect(handlers.get('org:listArtifacts')!(null, scope)).resolves.toEqual([result]);
});

it('does not trust renderer-provided roots', async () => {
  await expect(
    handlers.get('org:registerArtifact')!(null, {
      ...scope,
      rootPath: temp,
      kind: 'file',
      path: path.join(temp, 'outside.txt'),
    })
  ).rejects.toThrow(/authorized project root/);
});

it.each(['org:listArtifacts', 'org:registerArtifact'])('rejects mismatched run ownership for %s', async (channel) => {
  getRun.mockResolvedValue({ projectId: 'p2' });
  await expect(handlers.get(channel)!(null, scope)).rejects.toThrow(/does not belong/);
});
