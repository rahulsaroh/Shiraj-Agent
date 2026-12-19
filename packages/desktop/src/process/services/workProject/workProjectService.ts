import {
  buildWorkProjectInstructions,
  createWorkProject,
  workProjectFieldsSchema,
  workProjectIdSchema,
  type WorkProject,
  type WorkProjectInput,
  type WorkProjectInstructionLayers,
} from '@/common/types/workProject/workProject';
import { getConfigPath } from '@process/utils/utils';
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';

let pendingWrite = Promise.resolve();

function validateRoot(root: string): void {
  const windows = process.platform === 'win32';
  const segments = root.split(windows ? /[\\/]/ : '/');
  if (
    !path.isAbsolute(root) ||
    /\p{Cc}/u.test(root) ||
    segments.some((segment) => segment === '.' || segment === '..') ||
    (windows &&
      (!/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(root) ||
        segments.slice(/^[a-z]:/i.test(root) ? 1 : 2).some((segment) => /[<>:"|?*]|[. ]$/.test(segment))))
  ) {
    throw new Error('Work project root must be an explicit absolute path without traversal segments');
  }
}

function validateProject(input: unknown): WorkProject {
  // The shared parser validates the full shape, including persisted records.
  const project = createWorkProject(input);
  for (const root of project.roots) validateRoot(root.path);
  return project;
}

/** Main-process CRUD for explicitly authorized root metadata; not a filesystem sandbox. */
export class WorkProjectService {
  private readonly file: string;

  constructor(configDirectory = getConfigPath()) {
    validateRoot(configDirectory);
    this.file = path.join(configDirectory, 'work-projects.json');
  }

  private async load(): Promise<WorkProject[]> {
    let data: string;
    try {
      data = await readFile(this.file, 'utf8');
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    }
    const records: unknown = JSON.parse(data);
    if (!Array.isArray(records)) throw new Error('Invalid work project storage');
    const projects = records.map(validateProject);
    if (new Set(projects.map(({ id }) => id)).size !== projects.length) {
      throw new Error('Duplicate work project IDs in storage');
    }
    return projects;
  }

  private async save(projects: WorkProject[]): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    const handle = await open(temporary, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(JSON.stringify(projects), 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, this.file);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
  }

  private mutate<T>(apply: (projects: WorkProject[]) => T): Promise<T> {
    const operation = pendingWrite.then(async () => {
      const projects = await this.load();
      const result = apply(projects);
      await this.save(projects);
      return result;
    });
    pendingWrite = operation.then(
      () => {},
      () => {}
    );
    return operation;
  }

  /** List project snapshots in creation order. */
  async list(): Promise<WorkProject[]> {
    return this.load();
  }

  /** Get a project by ID, or null if it does not exist. */
  async get(id: string): Promise<WorkProject | null> {
    const key = workProjectIdSchema.parse(id);
    return (await this.load()).find((project) => project.id === key) ?? null;
  }

  /** Persist a new project with a generated ID and the exact supplied roots. */
  async create(input: WorkProjectInput): Promise<WorkProject> {
    const fields = workProjectFieldsSchema.parse(input);
    const project = validateProject({ ...fields, id: randomUUID() });
    return this.mutate((projects) => {
      projects.push(project);
      return project;
    });
  }

  /** Patch supplied fields by ID; supplying roots explicitly replaces the root list. */
  async update(id: string, patch: Partial<WorkProjectInput>): Promise<WorkProject> {
    const key = workProjectIdSchema.parse(id);
    const fields = workProjectFieldsSchema.partial().parse(patch);
    if (!Object.values(fields).length || Object.values(fields).includes(undefined)) {
      throw new Error('Work project update requires defined fields');
    }
    return this.mutate((projects) => {
      const index = projects.findIndex((project) => project.id === key);
      if (index < 0) throw new Error('Work project not found');
      const project = validateProject({ ...projects[index], ...fields });
      projects[index] = project;
      return project;
    });
  }

  /** Delete project metadata by ID; never remove root directories. */
  async delete(id: string): Promise<boolean> {
    const key = workProjectIdSchema.parse(id);
    return this.mutate((projects) => {
      const index = projects.findIndex((project) => project.id === key);
      if (index < 0) return false;
      projects.splice(index, 1);
      return true;
    });
  }

  /** Compose stored instructions with explicitly supplied text; never scan roots. */
  async composeInstructions(id: string, layers?: WorkProjectInstructionLayers): Promise<string> {
    const project = await this.get(id);
    if (!project) throw new Error('Work project not found');
    return buildWorkProjectInstructions(project, layers);
  }
}
