/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared AionCore HTTP access for main-process Organization services.
 * The backend port is published by the desktop bootstrap on `globalThis`.
 */

import { confinedRun, requestRun } from './confined/pipeClient';

type BackendPortProvider = () => number | undefined;

function defaultBackendPortProvider(): number | undefined {
  const holder = globalThis as { __backendPort?: number };
  return holder.__backendPort;
}

let backendPortProvider: BackendPortProvider = defaultBackendPortProvider;

/** Test seam: inject how the AionCore backend port is discovered. */
export function setOrgBackendPortProviderForTests(provider: BackendPortProvider | null): void {
  backendPortProvider = provider ?? defaultBackendPortProvider;
}

export function getOrgBackendPort(): number | undefined {
  return backendPortProvider();
}

export function orgBackendUrl(path: string): string {
  if (confinedRun.getStore()) throw new Error('No desktop backend URL in a confined run');
  const port = backendPortProvider();
  if (!port) throw new Error('Organization backend port is unavailable in the main process');
  return `http://127.0.0.1:${port}${path}`;
}

export const DEFAULT_BACKEND_FETCH_TIMEOUT_MS = 60_000;
const RETRYABLE_POST_STATUSES = new Set([502, 503, 504]);
const RETRY_POST_BACKOFF_MS = 250;

function withDefaultTimeout(init?: RequestInit): RequestInit | undefined {
  if (init?.signal) return init;
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return { ...init, signal: AbortSignal.timeout(DEFAULT_BACKEND_FETCH_TIMEOUT_MS) };
  }
  return init;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

export async function orgBackendFetch(path: string, init?: RequestInit): Promise<Response> {
  const run = confinedRun.getStore();
  if (run) return requestRun(run, path, init);
  return fetch(orgBackendUrl(path), withDefaultTimeout(init));
}

export async function orgBackendJson<T>(path: string, init?: RequestInit & { retryPost?: boolean }): Promise<T> {
  const shouldRetryPost = init?.method === 'POST' && Boolean(init.retryPost);
  let response: Response;
  try {
    response = await orgBackendFetch(path, init);
  } catch (err) {
    if (!shouldRetryPost || isAbortError(err)) throw err;
    await new Promise((resolve) => setTimeout(resolve, RETRY_POST_BACKOFF_MS));
    response = await orgBackendFetch(path, init);
  }
  if (!response.ok && shouldRetryPost && RETRYABLE_POST_STATUSES.has(response.status)) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_POST_BACKOFF_MS));
    response = await orgBackendFetch(path, init);
  }
  if (!response.ok) {
    const body = await response.text().catch((): string => '');
    throw new Error(`Organization backend ${init?.method ?? 'GET'} ${path} failed (${response.status}): ${body}`);
  }
  const json = (await response.json()) as T;
  // Backend wraps payloads in { success, data, ... } — unwrap when present
  // (parity with httpRequest in common/adapter/httpBridge).
  if (json && typeof json === 'object' && !Array.isArray(json) && 'data' in (json as Record<string, unknown>)) {
    return (json as unknown as { data: T }).data;
  }
  return json;
}
