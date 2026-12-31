/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import * as fs from 'fs';
import * as path from 'path';
import { isValidLifeCockpitState, type LifeCockpitState } from '@/common/lifeos/lifeCockpitTypes';
import type {
  LifeOsAppEntry,
  LifeOsContentItem,
  LifeOsDepartmentSummary,
  LifeOsHabitDefinition,
  LifeOsHabitLog,
  LifeOsMetricSnapshot,
  LifeOsOkr,
  LifeOsRoiEntry,
  LifeOsStoreData,
  LifeOsSyncConflict,
  LifeOsSyncQueueItem,
  LifeOsSyncRecord,
} from '@/common/lifeos/types';

function resolveDefaultStorePath(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app?: { getPath?: (name: string) => string } };
    if (electron.app?.getPath) {
      return path.join(electron.app.getPath('userData'), 'lifeos-store.json');
    }
  } catch {
    // Headless or Vitest environment
  }
  return path.join(process.cwd(), '.lifeos-store.json');
}

export function createEmptyLifeOsStore(): LifeOsStoreData {
  return {
    version: 1,
    apps: [],
    habits: [],
    habitLogs: [],
    metrics: [],
    syncRecords: [],
    conflicts: [],
    offlineQueue: [],
    departments: [],
    okrs: [],
    contentPipeline: [],
    roiLedger: [],
  };
}

/**
 * Local JSON-backed store for LifeOS (app registry, habits, logs, sync records,
 * conflicts, offline queue, departments, 2027 OKRs, content pipeline, ROI ledger).
 */
export class LifeOsStore {
  private readonly filePath: string;
  private data: LifeOsStoreData;

  constructor(filePath?: string) {
    this.filePath = filePath ?? resolveDefaultStorePath();
    this.data = this.load();
  }

  private load(): LifeOsStoreData {
    try {
      if (!fs.existsSync(this.filePath)) {
        return createEmptyLifeOsStore();
      }
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<LifeOsStoreData>;
      const validCockpit = isValidLifeCockpitState(parsed.cockpitState) ? parsed.cockpitState : undefined;
      return {
        ...createEmptyLifeOsStore(),
        ...parsed,
        cockpitState: validCockpit,
        version: 1,
      };
    } catch {
      return createEmptyLifeOsStore();
    }
  }

  private save(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf-8');
  }

  getData(): LifeOsStoreData {
    return this.data;
  }

  getFilePath(): string {
    return this.filePath;
  }

  update(mutator: (draft: LifeOsStoreData) => void): LifeOsStoreData {
    mutator(this.data);
    this.save();
    return this.data;
  }

  upsertApp(app: LifeOsAppEntry): LifeOsAppEntry {
    this.update((draft) => {
      const idx = draft.apps.findIndex((item) => item.appId === app.appId);
      if (idx >= 0) draft.apps[idx] = app;
      else draft.apps.push(app);
    });
    return app;
  }

  removeApp(appId: string): boolean {
    let removed = false;
    this.update((draft) => {
      const before = draft.apps.length;
      draft.apps = draft.apps.filter((item) => item.appId !== appId);
      removed = draft.apps.length < before;
    });
    return removed;
  }

  upsertHabit(habit: LifeOsHabitDefinition): LifeOsHabitDefinition {
    this.update((draft) => {
      const idx = draft.habits.findIndex((item) => item.habitId === habit.habitId);
      if (idx >= 0) draft.habits[idx] = habit;
      else draft.habits.push(habit);
    });
    return habit;
  }

  upsertHabitLog(log: LifeOsHabitLog): LifeOsHabitLog {
    this.update((draft) => {
      const idx = draft.habitLogs.findIndex(
        (item) => item.syncId === log.syncId || (item.habitId === log.habitId && item.date === log.date)
      );
      if (idx >= 0) draft.habitLogs[idx] = log;
      else draft.habitLogs.push(log);
    });
    return log;
  }

  upsertMetric(metric: LifeOsMetricSnapshot): LifeOsMetricSnapshot {
    this.update((draft) => {
      const idx = draft.metrics.findIndex(
        (item) => item.appId === metric.appId && item.date === metric.date && item.label === metric.label
      );
      if (idx >= 0) draft.metrics[idx] = metric;
      else draft.metrics.push(metric);
    });
    return metric;
  }

  setDepartments(departments: LifeOsDepartmentSummary[]): LifeOsDepartmentSummary[] {
    this.update((draft) => {
      draft.departments = departments;
    });
    return departments;
  }

  upsertOkr(okr: LifeOsOkr): LifeOsOkr {
    this.update((draft) => {
      const idx = draft.okrs.findIndex((item) => item.id === okr.id);
      if (idx >= 0) draft.okrs[idx] = okr;
      else draft.okrs.push(okr);
    });
    return okr;
  }

  upsertContentItem(item: LifeOsContentItem): LifeOsContentItem {
    this.update((draft) => {
      const idx = draft.contentPipeline.findIndex((existing) => existing.id === item.id);
      if (idx >= 0) draft.contentPipeline[idx] = item;
      else draft.contentPipeline.push(item);
    });
    return item;
  }

  addRoiEntry(entry: LifeOsRoiEntry): LifeOsRoiEntry {
    this.update((draft) => {
      const idx = draft.roiLedger.findIndex((existing) => existing.id === entry.id);
      if (idx >= 0) draft.roiLedger[idx] = entry;
      else draft.roiLedger.push(entry);
    });
    return entry;
  }

  setSyncState(records: LifeOsSyncRecord[], conflicts: LifeOsSyncConflict[], lastSyncedAt: string): void {
    this.update((draft) => {
      draft.syncRecords = records;
      draft.conflicts = conflicts;
      draft.lastSyncedAt = lastSyncedAt;
    });
  }

  enqueueWrite(item: LifeOsSyncQueueItem): void {
    this.update((draft) => {
      draft.offlineQueue.push(item);
    });
  }

  clearQueueItem(id: string): void {
    this.update((draft) => {
      draft.offlineQueue = draft.offlineQueue.filter((item) => item.id !== id);
    });
  }

  /** Retrieve persisted Life OS v2 cockpit state, if saved. */
  getCockpitState(): LifeCockpitState | null {
    return this.data.cockpitState ?? null;
  }

  /** Persist the Life OS v2 cockpit state durably to disk. */
  setCockpitState(cockpitState: LifeCockpitState): LifeCockpitState {
    this.update((draft) => {
      draft.cockpitState = cockpitState;
    });
    return cockpitState;
  }
}
