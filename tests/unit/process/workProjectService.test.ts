import { WorkProjectService } from '@process/services/workProject/workProjectService';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@process/utils/utils', () => ({
  getConfigPath: () => {
    throw new Error('Use isolated storage');
  },
}));

let directory: string;
let service: WorkProjectService;

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'work-project-'));
  service = new WorkProjectService(directory);
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function input() {
  return {
    name: 'Shared name',
    roots: [
      { id: 'first', path: path.join(directory, 'One') + path.sep },
      { id: 'second', path: path.join(directory, 'Two') },
    ],
    backend: 'acp',
    model: null,
    permissionMode: 'ask',
  };
}

describe('WorkProjectService', () => {
  it('persists exact roots and isolates same-name projects during concurrent creates', async () => {
    const [first, second] = await Promise.all([
      service.create(input()),
      new WorkProjectService(directory).create(input()),
    ]);
    expect(first.id).not.toBe(second.id);
    expect(first.roots).toEqual(input().roots);
    expect(await new WorkProjectService(directory).list()).toEqual([first, second]);
  });

  it('updates metadata without changing root IDs and deletes only the selected record', async () => {
    const project = await service.create(input());
    const updated = await service.update(project.id, { name: 'Renamed', model: 'custom-model' });
    expect(updated).toEqual({ ...project, name: 'Renamed', model: 'custom-model' });
    await expect(service.delete(project.id)).resolves.toBe(true);
    await expect(new WorkProjectService(directory).get(project.id)).resolves.toBeNull();
  });

  it.each(['relative', `.${path.sep}repo`, `C:relative`, `${path.sep}relative\0root`])(
    'rejects invalid root %j',
    async (root) => {
      await expect(service.create({ ...input(), roots: [{ id: 'first', path: root }] })).rejects.toThrow(
        /absolute path/
      );
    }
  );

  it('rejects parent traversal, non-string pins, and attempts to overwrite the project ID', async () => {
    const project = await service.create(input());
    const roots = [{ id: 'first', path: `${directory}${path.sep}..${path.sep}outside` }];
    await expect(service.update(project.id, { roots })).rejects.toThrow(/traversal/);
    await expect(service.update(project.id, { model: 42 as unknown as string })).rejects.toThrow();
    await expect(service.update(project.id, { id: 'other' } as Partial<ReturnType<typeof input>>)).rejects.toThrow();
  });

  it('preserves invalid storage instead of overwriting it', async () => {
    const file = path.join(directory, 'work-projects.json');
    await writeFile(file, '{broken');
    await expect(service.create(input())).rejects.toThrow();
    await expect(readFile(file, 'utf8')).resolves.toBe('{broken');
  });

  it('does not discover repo instructions and includes only supplied visible memory', async () => {
    const project = await service.create({ ...input(), instructions: ['Project'] });
    await mkdir(project.roots[0].path);
    await writeFile(path.join(project.roots[0].path, 'AGENTS.md'), 'Not supplied');
    await expect(
      service.composeInstructions(project.id, {
        managed: ['Managed'],
        repository: ['Supplied'],
        memory: [
          { content: 'Private', visible: false },
          { content: 'Visible', visible: true },
        ],
      })
    ).resolves.toBe('Managed\n\nProject\n\nSupplied\n\nVisible');
  });
});
