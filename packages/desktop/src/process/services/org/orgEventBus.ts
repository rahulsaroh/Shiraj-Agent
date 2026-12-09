/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * In-process org event bus.
 *
 * The main process is the sole source of org truth. It emits typed events here;
 * a broadcast function (wired by the IPC bridge to the renderer webContents)
 * relays them to the renderer read-model. In-process consumers (e.g. the
 * execution engine) subscribe directly.
 */
import { createLogger } from '@/common/utils/logger';
const logger = createLogger('orgEventBus');

export interface OrgEvent<Type extends string = string, Payload = unknown> {
  type: Type;
  payload: Payload;
  timestamp: number;
  seq: number;
}

export type OrgEventHandler = (event: OrgEvent) => void;

let seq = 0;
const handlers = new Set<OrgEventHandler>();
let broadcast: (event: OrgEvent) => void = () => {
  // No-op until a renderer relay is wired by the IPC bridge.
};

let handlerCount = 0;

/** Subscribe to org events. Returns an unsubscribe function. */
export function onOrgEvent(handler: OrgEventHandler): () => void {
  handlers.add(handler);
  handlerCount += 1;
  return () => {
    const removed = handlers.delete(handler);
    if (removed) handlerCount -= 1;
  };
}

/** Emit an org event to in-process subscribers and to the renderer relay. */
export function emitOrgEvent<Type extends string, Payload>(type: Type, payload: Payload): OrgEvent<Type, Payload> {
  const event: OrgEvent<Type, Payload> = { type, payload, timestamp: Date.now(), seq: (seq += 1) };
  if (handlerCount > 0) {
    for (const handler of handlers) {
      try {
        handler(event);
      } catch (err) {
        logger.error('[orgEventBus] Event handler threw:', err);
      }
    }
  }
  broadcast(event);
  return event;
}

/** Wire a broadcast function that relays events to renderer webContents. */
export function setOrgEventBroadcast(fn: (event: OrgEvent) => void): void {
  broadcast = fn;
}

/** Number of current subscribers (useful for health checks). */
export function orgEventSubscriberCount(): number {
  return handlerCount;
}
