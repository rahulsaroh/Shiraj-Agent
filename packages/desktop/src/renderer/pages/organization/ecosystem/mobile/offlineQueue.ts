/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type MobileQueuedEvent = {
  eventId: string;
  appId: string;
  entityType:
    | 'workout_set'
    | 'habit_log'
    | 'health_metric'
    | 'mood_log'
    | 'task_complete'
    | 'task_create'
    | 'jarvis_note';
  entityId: string;
  op: 'upsert' | 'delete';
  sourceDevice: string;
  updatedAt: string;
  payload: Record<string, unknown>;
};

export type OfflineQueueFlushResult = {
  flushed: number;
  remaining: number;
  error?: string;
};

const DB_NAME = 'aionui_mobile_companion_v1';
const STORE_NAME = 'offline_outbox';
const TOKEN_STORAGE_KEY = 'aionui:companion-token';
const DEVICE_STORAGE_KEY = 'aionui:companion-device-id';

function randomId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function getCompanionToken(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(TOKEN_STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

export function setCompanionToken(token: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getCompanionDeviceId(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(DEVICE_STORAGE_KEY);
      if (existing) return existing;
      const created = randomId('pwa');
      localStorage.setItem(DEVICE_STORAGE_KEY, created);
      return created;
    }
  } catch {
    // Fallback below
  }
  return 'pwa-device';
}

function openOutboxDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'eventId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export class MobileOfflineQueue {
  private memoryQueue: MobileQueuedEvent[] = [];
  private listeners = new Set<(count: number) => void>();
  private emitVersion = 0;

  subscribe(listener: (count: number) => void): () => void {
    this.listeners.add(listener);
    const snapshotVersion = this.emitVersion;
    void this.getPendingCount().then((c) => {
      if (this.emitVersion === snapshotVersion && this.listeners.has(listener)) {
        listener(c);
      }
    });
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(count: number): void {
    this.emitVersion += 1;
    for (const listener of this.listeners) {
      listener(count);
    }
  }

  async listPending(): Promise<MobileQueuedEvent[]> {
    const db = await openOutboxDb();
    if (!db) return [...this.memoryQueue];
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve((req.result as MobileQueuedEvent[]) ?? []);
        req.onerror = () => resolve([...this.memoryQueue]);
      } catch {
        resolve([...this.memoryQueue]);
      }
    });
  }

  async getPendingCount(): Promise<number> {
    const items = await this.listPending();
    return items.length;
  }

  async enqueue(
    input: Omit<MobileQueuedEvent, 'eventId' | 'updatedAt' | 'sourceDevice'> & {
      eventId?: string;
      updatedAt?: string;
      sourceDevice?: string;
    }
  ): Promise<MobileQueuedEvent> {
    const event: MobileQueuedEvent = {
      ...input,
      eventId: input.eventId ?? randomId('ev'),
      sourceDevice: input.sourceDevice ?? 'pwa',
      updatedAt: input.updatedAt ?? new Date().toISOString(),
    };

    const db = await openOutboxDb();
    if (!db) {
      this.memoryQueue = [...this.memoryQueue.filter((e) => e.eventId !== event.eventId), event];
      this.emit(this.memoryQueue.length);
      return event;
    }

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(event);
        tx.oncomplete = () => resolve();
        tx.onerror = () => {
          this.memoryQueue.push(event);
          resolve();
        };
      } catch {
        this.memoryQueue.push(event);
        resolve();
      }
    });

    const count = await this.getPendingCount();
    this.emit(count);
    return event;
  }

  async removeIds(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const db = await openOutboxDb();
    if (!db) {
      this.memoryQueue = this.memoryQueue.filter((e) => !idSet.has(e.eventId));
      this.emit(this.memoryQueue.length);
      return;
    }
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const id of ids) store.delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    const count = await this.getPendingCount();
    this.emit(count);
  }

  /**
   * Flushes queued offline events to `/api/org-remote/companion/v1/sync` (or `/events` for single items)
   * using the device's least-privilege `companion` Bearer token.
   */
  async flush(options?: { baseUrl?: string; fetchImpl?: typeof fetch }): Promise<OfflineQueueFlushResult> {
    const items = await this.listPending();
    if (items.length === 0) return { flushed: 0, remaining: 0 };

    const token = getCompanionToken();
    const fetchFn = options?.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
    if (!fetchFn || !token) {
      return { flushed: 0, remaining: items.length, error: !token ? 'No companion token paired yet.' : 'No fetch available.' };
    }

    const base = (options?.baseUrl ?? '').replace(/\/+$/, '');
    try {
      const response = await fetchFn(`${base}/api/org-remote/companion/v1/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          deviceId: getCompanionDeviceId(),
          appId: 'aionui_mobile_pwa',
          schemaVersion: 1,
          events: items,
        }),
      });
      if (!response.ok) {
        return { flushed: 0, remaining: items.length, error: `Sync HTTP ${response.status}` };
      }
      const data = (await response.json()) as { ackedEventIds?: string[]; dedupedEventIds?: string[] };
      const doneIds = [...(data.ackedEventIds ?? []), ...(data.dedupedEventIds ?? [])];
      const toRemove = doneIds.length > 0 ? doneIds : items.map((e) => e.eventId);
      await this.removeIds(toRemove);
      const remaining = await this.getPendingCount();
      return { flushed: toRemove.length, remaining };
    } catch (err) {
      return {
        flushed: 0,
        remaining: items.length,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export const mobileOfflineQueue = new MobileOfflineQueue();
