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

let registered = false;

export function registerOrgTaskBridge(): void {
  if (registered) return;
  registered = true;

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
}
