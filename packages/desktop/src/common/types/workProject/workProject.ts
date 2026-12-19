import { z } from 'zod';

export const workProjectIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);
const pin = z.string().trim().min(1).nullable();

const rootSchema = z
  .object({
    id: workProjectIdSchema,
    path: z.string().min(1),
  })
  .strict();

export const workProjectFieldsSchema = z
  .object({
    name: z.string().trim().min(1),
    roots: z.array(rootSchema).min(1),
    instructions: z.array(z.string()).optional(),
    backend: z.string().trim().min(1),
    model: pin,
    permissionMode: pin,
  })
  .strict();

export type WorkProjectRoot = { id: string; path: string };
export type WorkProjectInput = {
  name: string;
  roots: WorkProjectRoot[];
  instructions?: string[];
  backend: string;
  model: string | null;
  permissionMode: string | null;
};
export type WorkProject = WorkProjectInput & { id: string; instructions: string[] };
export type WorkProjectBridgeAPI = {
  list(): Promise<WorkProject[]>;
  get(id: string): Promise<WorkProject | null>;
  create(input: WorkProjectInput): Promise<WorkProject>;
  update(id: string, input: Partial<WorkProjectInput>): Promise<WorkProject>;
  delete(id: string): Promise<boolean>;
  composeInstructions(id: string, layers?: WorkProjectInstructionLayers): Promise<string>;
};

const projectSchema = workProjectFieldsSchema.extend({ id: workProjectIdSchema });
const instructionLayersSchema = z
  .object({
    managed: z.array(z.string()).optional(),
    repository: z.array(z.string()).optional(),
    memory: z.array(z.object({ content: z.string(), visible: z.boolean() }).strict()).optional(),
  })
  .strict();

export type WorkProjectInstructionLayers = z.input<typeof instructionLayersSchema>;

/** Validate and copy the project value. The main service validates native path syntax. */
export function createWorkProject(input: unknown): WorkProject {
  const project = projectSchema.parse(input) as WorkProjectInput & { id: string };
  if (new Set(project.roots.map(({ id }) => id)).size !== project.roots.length) {
    throw new Error('Work project root IDs must be unique');
  }
  if (new Set(project.roots.map(({ path }) => path)).size !== project.roots.length) {
    throw new Error('Work project root paths must be unique');
  }
  return { ...project, instructions: project.instructions ?? [] };
}

/** Compose explicit text in managed, project, repository, then visible memory order. */
export function buildWorkProjectInstructions(project: WorkProject, layers: WorkProjectInstructionLayers = {}): string {
  const { instructions } = createWorkProject(project);
  const { managed = [], repository = [], memory = [] } = instructionLayersSchema.parse(layers);
  return [
    ...managed,
    ...instructions,
    ...repository,
    ...memory.filter(({ visible }) => visible).map(({ content }) => content),
  ]
    .map((instruction) => instruction.trim())
    .filter(Boolean)
    .join('\n\n');
}
