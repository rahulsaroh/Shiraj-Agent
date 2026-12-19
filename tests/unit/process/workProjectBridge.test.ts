import { registerWorkProjectBridge } from '@process/bridge/workProjectBridge';
import { WorkProjectService } from '@process/services/workProject/workProjectService';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';

const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
}));
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) =>
      handlers.set(channel, handler),
  },
}));
vi.mock('@process/utils/utils', () => ({ getConfigPath: vi.fn() }));

it('dispatches work project CRUD by ID and rejects malformed IPC arguments', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'work-project-bridge-'));
  try {
    registerWorkProjectBridge(new WorkProjectService(dir));
    const invoke = async (name: string, ...args: unknown[]) => handlers.get(`work-project:${name}`)?.(null, ...args);
    await expect(invoke('create', { name: 'Invalid' })).rejects.toThrow();
    const project = (await invoke('create', {
      name: 'Example',
      roots: [{ id: 'root', path: dir }],
      backend: 'test',
      model: null,
      permissionMode: null,
    })) as { id: string };
    await expect(invoke('get', project.id)).resolves.toEqual(project);
    await expect(invoke('update', project.id, { instructions: ['Explicit'] })).resolves.toMatchObject({
      id: project.id,
    });
    await expect(invoke('compose', project.id)).resolves.toBe('Explicit');
    await expect(invoke('delete', project.id)).resolves.toBe(true);
    await expect(invoke('list')).resolves.toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
