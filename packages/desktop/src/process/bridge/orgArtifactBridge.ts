import { isArtifactIdentifier } from '@/common/types/run/artifact';
import { getDataPath } from '@process/utils';
import { ipcMain } from 'electron';
import path from 'node:path';
import { OrgArtifactService } from '../services/org/orgArtifactService';
import { orgRunManager } from '../services/org/orgRunManager';
import { orgStorageService } from '../services/org/orgStorageService';

async function authorize(input: unknown) {
  if (!input || typeof input !== 'object') throw new Error('Invalid artifact request');
  const { projectId, runId } = input as Record<string, unknown>;
  if (!isArtifactIdentifier(projectId) || !isArtifactIdentifier(runId)) throw new Error('Invalid artifact scope');
  const run = await orgRunManager.getRun(runId);
  if (run?.projectId !== projectId) throw new Error('Artifact run does not belong to project');
  const project = (await orgStorageService.getProjects()).find(({ id }) => id === projectId);
  if (!project) throw new Error('Artifact project not found');
  const roots = [project.workspacePath, ...(project.workspacePaths ?? [])].filter(
    (root): root is string => typeof root === 'string' && path.isAbsolute(root)
  );
  return {
    scope: { projectId, runId },
    service: new OrgArtifactService(path.join(getDataPath(), 'org-artifacts.json'), () => roots),
  };
}

/** Register the metadata-only artifact IPC handlers. */
export function initOrgArtifactBridge(): void {
  ipcMain.handle('org:listArtifacts', async (_event, input: unknown) => {
    const { scope, service } = await authorize(input);
    return service.list(scope);
  });
  ipcMain.handle('org:registerArtifact', async (_event, input: unknown) => {
    const { scope, service } = await authorize(input);
    const { kind, path: file, url, name } = input as Record<string, unknown>;
    if (name !== undefined && typeof name !== 'string') throw new Error('Invalid artifact name');
    const metadata = { ...scope, ...(typeof name === 'string' ? { name } : {}) };
    if (kind === 'file' && typeof file === 'string' && url === undefined) {
      return service.register({ ...metadata, kind, path: file });
    }
    if (kind === 'external' && typeof url === 'string' && file === undefined) {
      return service.register({ ...metadata, kind, url });
    }
    throw new Error('Invalid artifact location');
  });

  ipcMain.handle('org:readArtifactPreview', async (_event, input: unknown) => {
    const { scope, service } = await authorize(input);
    if (!input || typeof input !== 'object') throw new Error('Invalid artifact request');
    const { artifactId } = input as Record<string, unknown>;
    if (typeof artifactId !== 'string') throw new Error('Invalid artifact id');
    return service.readPreview({ ...scope, artifactId });
  });
}
