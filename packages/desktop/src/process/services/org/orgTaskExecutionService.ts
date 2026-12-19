/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * OrgTaskExecutionService - Phase 3 durable task/run tracking
 * Implements state machine, concurrency limits, cancellation, folder boundary enforcement
 */

import { randomUUID } from 'crypto';
import type {
  OrgTaskRunState,
  OrgTaskCancellation,
  OrgTeamConcurrency,
  OrgTaskConcurrencySlot,
} from '@/types/organization';
import { orgFolderBoundaryService } from './orgFolderBoundaryService';
import { orgStorageService } from './orgStorageService';
import { hasTreeCapacity, readTreeConcurrency } from './orgTaskTree';
import { orgTeamService } from './orgTeamService';

const TASK_CONCURRENCY_KEY = 'aionui:org-task-concurrency';
const TASK_CANCELLATIONS_KEY = 'aionui:org-task-cancellations';
const TASK_CONCURRENCY_SLOTS_KEY = 'aionui:org-task-concurrency-slots';

/** Default max concurrent runs per team */
const DEFAULT_MAX_CONCURRENT = 3;

/** Concurrency management */
export class OrgTaskConcurrencyService {
  /** Get team concurrency config */
  async getConcurrency(teamId: string): Promise<OrgTeamConcurrency> {
    const data = await orgStorageService.loadData(TASK_CONCURRENCY_KEY);
    const all = data ? (JSON.parse(data) as OrgTeamConcurrency[]) : [];
    let config = all.find((c) => c.teamId === teamId);

    if (!config) {
      config = {
        teamId,
        maxConcurrent: DEFAULT_MAX_CONCURRENT,
        activeSlots: 0,
        updatedAt: Date.now(),
      };
      all.push(config);
      await orgStorageService.saveData(TASK_CONCURRENCY_KEY, JSON.stringify(all));
    }
    return config;
  }

  /** Set max concurrent runs for a team */
  async setMaxConcurrent(teamId: string, maxConcurrent: number): Promise<OrgTeamConcurrency> {
    const all = await this.getAllConcurrency();
    let config = all.find((c) => c.teamId === teamId);

    if (!config) {
      config = { teamId, maxConcurrent, activeSlots: 0, updatedAt: Date.now() };
      all.push(config);
    } else {
      config.maxConcurrent = maxConcurrent;
      config.updatedAt = Date.now();
    }

    await orgStorageService.saveData(TASK_CONCURRENCY_KEY, JSON.stringify(all));
    return config;
  }

  /** Acquire a concurrency slot for a task */
  async acquireSlot(teamId: string, taskId: string): Promise<number | null> {
    const config = await this.getConcurrency(teamId);
    if (config.activeSlots >= config.maxConcurrent) {
      return null; // No slots available
    }

    // Find available slot
    const slots = await this.getActiveSlots(teamId);
    const usedSlots = new Set(slots.map((s) => s.slot));
    let slot = 0;
    while (usedSlots.has(slot)) slot++;

    // Create slot assignment
    const slotAssignment: OrgTaskConcurrencySlot = {
      teamId,
      slot,
      taskId,
      assignedAt: Date.now(),
      releasedAt: null,
    };

    await this.addSlot(slotAssignment);

    // Update active count
    config.activeSlots++;
    config.updatedAt = Date.now();
    await this.saveAll([config]);

    return slot;
  }

  /** Release a concurrency slot */
  async releaseSlot(teamId: string, taskId: string): Promise<boolean> {
    const slots = await this.getActiveSlots(teamId);
    const slot = slots.find((s) => s.taskId === taskId);
    if (!slot) return false;

    slot.releasedAt = Date.now();
    await this.updateSlot(slot);

    const config = await this.getConcurrency(teamId);
    config.activeSlots = Math.max(0, config.activeSlots - 1);
    config.updatedAt = Date.now();
    await this.saveAll([config]);

    return true;
  }

  /** Check if team has available concurrency */
  async hasAvailableSlot(teamId: string): Promise<boolean> {
    const config = await this.getConcurrency(teamId);
    return config.activeSlots < config.maxConcurrent;
  }

  private async getAllConcurrency(): Promise<OrgTeamConcurrency[]> {
    const data = await orgStorageService.loadData(TASK_CONCURRENCY_KEY);
    return data ? (JSON.parse(data) as OrgTeamConcurrency[]) : [];
  }

  private async saveAll(configs: OrgTeamConcurrency[]): Promise<void> {
    const all = await this.getAllConcurrency();
    for (const c of configs) {
      const idx = all.findIndex((x) => x.teamId === c.teamId);
      if (idx >= 0) all[idx] = c;
      else all.push(c);
    }
    await orgStorageService.saveData(TASK_CONCURRENCY_KEY, JSON.stringify(all));
  }

  private async getActiveSlots(teamId: string): Promise<OrgTaskConcurrencySlot[]> {
    const data = await orgStorageService.loadData(TASK_CONCURRENCY_SLOTS_KEY);
    const all = data ? (JSON.parse(data) as OrgTaskConcurrencySlot[]) : [];
    return all.filter((s) => s.teamId === teamId && s.releasedAt === null);
  }

  private async addSlot(slot: OrgTaskConcurrencySlot): Promise<void> {
    const data = await orgStorageService.loadData(TASK_CONCURRENCY_SLOTS_KEY);
    const all = data ? (JSON.parse(data) as OrgTaskConcurrencySlot[]) : [];
    all.push(slot);
    await orgStorageService.saveData(TASK_CONCURRENCY_SLOTS_KEY, JSON.stringify(all));
  }

  private async updateSlot(slot: OrgTaskConcurrencySlot): Promise<void> {
    const data = await orgStorageService.loadData(TASK_CONCURRENCY_SLOTS_KEY);
    const all = data ? (JSON.parse(data) as OrgTaskConcurrencySlot[]) : [];
    const idx = all.findIndex((s) => s.teamId === slot.teamId && s.taskId === slot.taskId && s.slot === slot.slot);
    if (idx >= 0) {
      all[idx] = slot;
      await orgStorageService.saveData(TASK_CONCURRENCY_SLOTS_KEY, JSON.stringify(all));
    }
  }
}

/** Cancellation management */
export class OrgTaskCancellationService {
  /** Request task cancellation */
  async requestCancellation(taskId: string, requestedBy: string, reason?: string): Promise<OrgTaskCancellation> {
    const cancellation: OrgTaskCancellation = {
      id: randomUUID(),
      taskId,
      requestedBy,
      requestedAt: Date.now(),
      reason: reason ?? null,
      processedAt: null,
    };

    const data = await orgStorageService.loadData(TASK_CANCELLATIONS_KEY);
    const all = data ? (JSON.parse(data) as OrgTaskCancellation[]) : [];
    all.push(cancellation);
    await orgStorageService.saveData(TASK_CANCELLATIONS_KEY, JSON.stringify(all));

    return cancellation;
  }

  /** Check if task has pending cancellation */
  async hasPendingCancellation(taskId: string): Promise<boolean> {
    const data = await orgStorageService.loadData(TASK_CANCELLATIONS_KEY);
    const all = data ? (JSON.parse(data) as OrgTaskCancellation[]) : [];
    return all.some((c) => c.taskId === taskId && c.processedAt === null);
  }

  /** Mark cancellation as processed */
  async processCancellation(cancellationId: string): Promise<OrgTaskCancellation | null> {
    const data = await orgStorageService.loadData(TASK_CANCELLATIONS_KEY);
    const all = data ? (JSON.parse(data) as OrgTaskCancellation[]) : [];
    const idx = all.findIndex((c) => c.id === cancellationId);
    if (idx === -1) return null;

    all[idx].processedAt = Date.now();
    await orgStorageService.saveData(TASK_CANCELLATIONS_KEY, JSON.stringify(all));
    return all[idx];
  }

  /** Get cancellations for a task */
  async getCancellationsForTask(taskId: string): Promise<OrgTaskCancellation[]> {
    const data = await orgStorageService.loadData(TASK_CANCELLATIONS_KEY);
    const all = data ? (JSON.parse(data) as OrgTaskCancellation[]) : [];
    return all.filter((c) => c.taskId === taskId);
  }
}

/** Durable task state machine */
export class OrgTaskStateMachine {
  private concurrencyService = new OrgTaskConcurrencyService();
  private cancellationService = new OrgTaskCancellationService();
  private folderBoundaryService = orgFolderBoundaryService;

  /**
   * Whether the run may start under its task tree's budget, counted in the
   * authoritative task table. A capacity control must not stop the whole
   * Organization when its own bookkeeping cannot be read, so an unreadable table
   * warns and lets the run through; the team slot still applies.
   */
  private async treeCapacityError(runId: string): Promise<string | undefined> {
    const taskId = runId.startsWith('run-') ? runId.slice('run-'.length) : '';
    if (!taskId) return undefined;
    try {
      const db = await orgStorageService.getDriver();
      if (!db.prepare('SELECT 1 FROM org_tasks WHERE id = ?').get(taskId)) return undefined;
      if (hasTreeCapacity(db, taskId)) return undefined;
      return `Task tree is at its concurrency limit (${readTreeConcurrency(db)} running)`;
    } catch (error) {
      console.warn('[OrgTaskStateMachine] Task tree capacity could not be checked:', error);
      return undefined;
    }
  }

  /** Transition task to running state (acquires concurrency slot) */
  async transitionToRunning(
    taskId: string,
    teamId: string,
    folderPath?: string,
    backendBlocker?: string
  ): Promise<{ success: boolean; slot?: number; error?: string }> {
    // Check for pending cancellation
    if (await this.cancellationService.hasPendingCancellation(taskId)) {
      return { success: false, error: 'Task has pending cancellation request' };
    }

    const candidate = folderPath ?? (await this.folderBoundaryService.getBoundary(teamId))?.rootPath;
    if (!candidate) return { success: false, error: 'No folder boundary is configured for this team.' };
    const validation = await this.folderBoundaryService.validatePath(teamId, candidate);
    if (!validation.valid) return { success: false, error: validation.reason };
    if (backendBlocker) return { success: false, error: backendBlocker };

    // The run's own tree budget, on top of the team's slots: a tree spanning
    // several teams must not be able to fill all of them.
    const treeBlock = await this.treeCapacityError(taskId);
    if (treeBlock) return { success: false, error: treeBlock };

    // Acquire concurrency slot
    const slot = await this.concurrencyService.acquireSlot(teamId, taskId);
    if (slot === null) {
      return { success: false, error: 'No concurrency slots available' };
    }

    // Update task state to running
    await orgTeamService.updateTeam(teamId, { updatedAt: Date.now() }); // trigger update

    return { success: true, slot };
  }

  /** Transition task to completed state */
  async transitionToCompleted(taskId: string, teamId: string): Promise<void> {
    await this.concurrencyService.releaseSlot(teamId, taskId);
    await this.cancellationService.processCancellation(taskId); // Clean up any pending
  }

  /** Transition task to failed state */
  async transitionToFailed(taskId: string, teamId: string, _error: string): Promise<void> {
    await this.concurrencyService.releaseSlot(teamId, taskId);
  }

  /** Transition task to cancelled state */
  async transitionToCancelled(taskId: string, teamId: string): Promise<void> {
    await this.concurrencyService.releaseSlot(teamId, taskId);
    await this.cancellationService.processCancellation(taskId);
  }

  /** Get current run state for a task */
  async getRunState(_taskId: string): Promise<OrgTaskRunState> {
    // This would be stored on the task itself
    return 'queued';
  }

  /** Check if task can be started */
  async canStart(taskId: string, teamId: string, folderPath?: string): Promise<{ canStart: boolean; reason?: string }> {
    // Check cancellation
    if (await this.cancellationService.hasPendingCancellation(taskId)) {
      return { canStart: false, reason: 'Task has pending cancellation' };
    }

    // A team task always needs a persisted authorized folder, even if the
    // caller does not request a narrower subfolder.
    const boundary = await this.folderBoundaryService.getBoundary(teamId);
    const candidate = folderPath ?? boundary?.rootPath;
    if (!candidate) {
      return { canStart: false, reason: 'No folder boundary is configured for this team.' };
    }
    const validation = await this.folderBoundaryService.validatePath(teamId, candidate);
    if (!validation.valid) {
      return { canStart: false, reason: validation.reason };
    }

    // Check concurrency
    if (!(await this.concurrencyService.hasAvailableSlot(teamId))) {
      return { canStart: false, reason: 'No concurrency slots available' };
    }

    return { canStart: true };
  }
}

// Singleton instances
export const orgTaskConcurrencyService = new OrgTaskConcurrencyService();
export const orgTaskCancellationService = new OrgTaskCancellationService();
export const orgTaskStateMachine = new OrgTaskStateMachine();
