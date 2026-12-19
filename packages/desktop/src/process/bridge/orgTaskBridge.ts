/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcMain } from 'electron';
import {
  orgTaskService,
  type CreateOrgGoalInput,
  type CreateOrgMilestoneInput,
  type CreateOrgTaskInput,
  type SyncBackendTasksInput,
  type UpdateOrgGoalInput,
  type UpdateOrgMilestoneInput,
  type UpdateOrgTaskInput,
} from '../services/org/orgTaskService';
import type { OrgReportPeriod, OrgTaskDeliverable, OrgTaskFilter } from '@/types/orgTasks';
import { getOrgTaskExecutionServiceV2, type ExecutionContext } from '../services/org/orgTaskExecutionServiceV2';
import { orgStorageService } from '../services/org/orgStorageService';

let registered = false;

export function registerOrgTaskBridge(): void {
  if (registered) return;
  registered = true;

  // Lazy initialization of execution service
  let executionService: ReturnType<typeof getOrgTaskExecutionServiceV2> | null = null;
  async function getExecutionService() {
    if (!executionService) {
      const db = await orgStorageService.getDriver();
      executionService = getOrgTaskExecutionServiceV2(db);
    }
    return executionService;
  }

  ipcMain.handle('orgTasks:list', async (_event, filter?: OrgTaskFilter) => {
    return orgTaskService.listTasks(filter || {});
  });

  ipcMain.handle('orgTasks:get', async (_event, id: string) => {
    if (!id || typeof id !== 'string') throw new Error('Invalid task id');
    return orgTaskService.getTask(id);
  });

  ipcMain.handle('orgTasks:getEvents', async (_event, taskId: string) => {
    if (!taskId || typeof taskId !== 'string') throw new Error('Invalid task id');
    return orgTaskService.getTaskEvents(taskId);
  });

  ipcMain.handle('orgTasks:create', async (_event, input: CreateOrgTaskInput) => {
    return orgTaskService.createTask(input);
  });

  ipcMain.handle('orgTasks:update', async (_event, input: UpdateOrgTaskInput) => {
    return orgTaskService.updateTask(input);
  });

  ipcMain.handle('orgTasks:delete', async (_event, id: string) => {
    if (!id || typeof id !== 'string') throw new Error('Invalid task id');
    return orgTaskService.deleteTask(id);
  });

  ipcMain.handle('orgTasks:syncBackend', async (_event, input: SyncBackendTasksInput) => {
    return orgTaskService.syncBackendTasks(input);
  });

  ipcMain.handle(
    'orgTasks:validateDeliverables',
    async (_event, params: { deliverables: OrgTaskDeliverable[]; allowedWorkspaces?: string[] }) => {
      return orgTaskService.validateDeliverables(params.deliverables || [], params.allowedWorkspaces || []);
    }
  );

  ipcMain.handle(
    'orgTasks:getReport',
    async (
      _event,
      params: {
        period: OrgReportPeriod;
        customStart?: number;
        customEnd?: number;
        departmentId?: string;
        projectId?: string;
        teamId?: string;
        departmentNames?: Record<string, string>;
        projectNames?: Record<string, string>;
        memberNames?: Record<string, string>;
      }
    ) => {
      return orgTaskService.getDashboardReport(params);
    }
  );

  ipcMain.handle('orgGoals:list', async () => {
    return orgTaskService.listGoals();
  });

  ipcMain.handle('orgGoals:create', async (_event, input: CreateOrgGoalInput) => {
    return orgTaskService.createGoal(input);
  });

  ipcMain.handle('orgGoals:update', async (_event, input: UpdateOrgGoalInput) => {
    return orgTaskService.updateGoal(input);
  });

  ipcMain.handle('orgGoals:delete', async (_event, id: string) => {
    if (!id || typeof id !== 'string') throw new Error('Invalid goal id');
    return orgTaskService.deleteGoal(id);
  });

  ipcMain.handle('orgMilestones:create', async (_event, input: CreateOrgMilestoneInput) => {
    return orgTaskService.createMilestone(input);
  });

  ipcMain.handle('orgMilestones:update', async (_event, input: UpdateOrgMilestoneInput) => {
    return orgTaskService.updateMilestone(input);
  });

  ipcMain.handle('orgMilestones:delete', async (_event, id: string) => {
    if (!id || typeof id !== 'string') throw new Error('Invalid milestone id');
    return orgTaskService.deleteMilestone(id);
  });

  // --- Task Execution Handlers (Phase 3) ---

  ipcMain.handle('orgTasks:execute:prepare', async (_event, params: ExecutionContext) => {
    const { taskId, teamId, folderPath, routingContract, actorId } = params;
    if (!taskId || !teamId) throw new Error('taskId and teamId are required');
    const exec = await getExecutionService();
    return exec.prepareExecution({ taskId, teamId, folderPath, routingContract, actorId });
  });

  ipcMain.handle(
    'orgTasks:execute:complete',
    async (_event, params: { taskId: string; teamId: string; actorId?: string }) => {
      const { taskId, teamId, actorId } = params;
      if (!taskId || !teamId) throw new Error('taskId and teamId are required');
      const exec = await getExecutionService();
      return exec.completeExecution(taskId, teamId, actorId);
    }
  );

  ipcMain.handle(
    'orgTasks:execute:fail',
    async (_event, params: { taskId: string; teamId: string; error: string; actorId?: string }) => {
      const { taskId, teamId, error, actorId } = params;
      if (!taskId || !teamId || !error) throw new Error('taskId, teamId, and error are required');
      const exec = await getExecutionService();
      return exec.failExecution(taskId, teamId, error, actorId);
    }
  );

  ipcMain.handle(
    'orgTasks:execute:cancel',
    async (_event, params: { taskId: string; teamId: string; reason: string; actorId?: string }) => {
      const { taskId, teamId, reason, actorId } = params;
      if (!taskId || !teamId || !reason) throw new Error('taskId, teamId, and reason are required');
      const exec = await getExecutionService();
      return exec.cancelExecution(taskId, teamId, reason, actorId);
    }
  );

  ipcMain.handle(
    'orgTasks:execute:block',
    async (_event, params: { taskId: string; teamId: string; reason: string; actorId?: string }) => {
      const { taskId, teamId, reason, actorId } = params;
      if (!taskId || !teamId || !reason) throw new Error('taskId, teamId, and reason are required');
      const exec = await getExecutionService();
      return exec.blockExecution(taskId, teamId, reason, actorId);
    }
  );

  ipcMain.handle(
    'orgTasks:execute:unblock',
    async (_event, params: { taskId: string; teamId: string; actorId?: string }) => {
      const { taskId, teamId, actorId } = params;
      if (!taskId || !teamId) throw new Error('taskId and teamId are required');
      const exec = await getExecutionService();
      return exec.unblockExecution(taskId, teamId, actorId);
    }
  );

  ipcMain.handle('orgTasks:execute:status', async (_event, taskId: string) => {
    if (!taskId) throw new Error('taskId is required');
    const exec = await getExecutionService();
    return exec.getExecutionStatus(taskId);
  });

  ipcMain.handle('orgTasks:execute:boundaryStatus', async (_event, params: { teamId: string; backendId: string }) => {
    const { teamId, backendId } = params;
    if (!teamId || !backendId) throw new Error('teamId and backendId are required');
    const exec = await getExecutionService();
    return exec.getBackendBoundaryStatus(teamId, backendId);
  });

  ipcMain.handle(
    'orgTasks:execute:setBoundary',
    async (_event, params: { teamId: string; path: string; allowed: boolean }) => {
      const { teamId, path, allowed } = params;
      if (!teamId || !path) throw new Error('teamId and path are required');
      const exec = await getExecutionService();
      await exec.setTeamFolderBoundary(teamId, path, allowed);
      return { success: true };
    }
  );

  ipcMain.handle(
    'orgTasks:execute:setConcurrency',
    async (_event, params: { teamId: string; maxConcurrency: number }) => {
      const { teamId, maxConcurrency } = params;
      if (!teamId || typeof maxConcurrency !== 'number') throw new Error('teamId and maxConcurrency are required');
      const exec = await getExecutionService();
      exec.setTeamMaxConcurrency(teamId, maxConcurrency);
      return { success: true };
    }
  );

  ipcMain.handle('orgTasks:execute:concurrencyStatus', async (_event, teamId: string) => {
    if (!teamId) throw new Error('teamId is required');
    const exec = await getExecutionService();
    return exec.getTeamConcurrencyStatus(teamId);
  });

  ipcMain.handle('orgTasks:execute:cancellationHistory', async (_event, taskId: string) => {
    if (!taskId) throw new Error('taskId is required');
    const exec = await getExecutionService();
    return exec.getCancellationHistory(taskId);
  });
}
