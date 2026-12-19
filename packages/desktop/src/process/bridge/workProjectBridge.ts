import type {
  WorkProject,
  WorkProjectInput,
  WorkProjectInstructionLayers,
} from '@/common/types/workProject/workProject';
import { WorkProjectService } from '@process/services/workProject/workProjectService';
import { ipcMain } from 'electron';

export const WORK_PROJECT_CHANNELS = {
  list: 'work-project:list',
  get: 'work-project:get',
  create: 'work-project:create',
  update: 'work-project:update',
  delete: 'work-project:delete',
  compose: 'work-project:compose',
} as const;

export type { WorkProjectBridgeAPI } from '@/common/types/workProject/workProject';

/** Register raw IPC handlers. Errors propagate to the invoking preload caller. */
export function registerWorkProjectBridge(service = new WorkProjectService()): void {
  ipcMain.handle(WORK_PROJECT_CHANNELS.list, (): Promise<WorkProject[]> => service.list());
  ipcMain.handle(WORK_PROJECT_CHANNELS.get, (_event, id: string): Promise<WorkProject | null> => service.get(id));
  ipcMain.handle(
    WORK_PROJECT_CHANNELS.create,
    (_event, input: WorkProjectInput): Promise<WorkProject> => service.create(input)
  );
  ipcMain.handle(
    WORK_PROJECT_CHANNELS.update,
    (_event, id: string, input: Partial<WorkProjectInput>): Promise<WorkProject> => service.update(id, input)
  );
  ipcMain.handle(WORK_PROJECT_CHANNELS.delete, (_event, id: string): Promise<boolean> => service.delete(id));
  ipcMain.handle(
    WORK_PROJECT_CHANNELS.compose,
    (_event, id: string, layers?: WorkProjectInstructionLayers): Promise<string> =>
      service.composeInstructions(id, layers)
  );
}
