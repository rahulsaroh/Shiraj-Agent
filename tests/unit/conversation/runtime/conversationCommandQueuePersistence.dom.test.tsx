/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type PropsWithChildren } from 'react';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationCommandQueueRuntimeGate } from '@/renderer/pages/conversation/platforms/useConversationCommandQueue';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
  }),
}));

vi.mock('@arco-design/web-react', () => ({
  Message: {
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

const createSwrWrapper = () => {
  const cache = new Map();
  return function SwrTestWrapper({ children }: PropsWithChildren) {
    return createElement(
      SWRConfig,
      {
        value: {
          provider: () => cache,
          dedupingInterval: 0,
          revalidateOnFocus: false,
          revalidateOnReconnect: false,
        },
      },
      children
    );
  };
};

const processingGate: ConversationCommandQueueRuntimeGate = {
  hydrated: true,
  canSendMessage: true,
  isProcessing: true,
};

const idleGate: ConversationCommandQueueRuntimeGate = {
  hydrated: true,
  canSendMessage: true,
  isProcessing: false,
};

const storageKey = (conversationId: string) => `conversation-command-queue/${conversationId}`;

const loadFreshQueueHook = async () => {
  vi.resetModules();
  const mod = await import('@/renderer/pages/conversation/platforms/useConversationCommandQueue');
  return mod.useConversationCommandQueue;
};

const spyLocalStorageSetItemThrows = (error: Error) => {
  // Node 26 without --localstorage-file uses the plain-object mock in vitest.dom.setup.ts,
  // whereas Node 22/jsdom uses a Storage instance whose setItem lives on Storage.prototype.
  const target = Object.hasOwn(window.localStorage, 'setItem') ? window.localStorage : Storage.prototype;
  const originalSetItem = target.setItem;
  return vi.spyOn(target, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (this === window.sessionStorage) {
      return originalSetItem.call(this, key, value);
    }
    throw error;
  });
};

describe('useConversationCommandQueue localStorage persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('persists queued commands in localStorage across simulated app restarts without auto-resending', async () => {
    const convId = 'conv-restart-persist';
    const onExecuteFirst = vi.fn().mockResolvedValue(undefined);
    const useQueueFirst = await loadFreshQueueHook();

    const first = renderHook(
      () =>
        useQueueFirst({
          conversation_id: convId,
          enabled: true,
          isBusy: false,
          runtimeGate: processingGate,
          onExecute: onExecuteFirst,
        }),
      { wrapper: createSwrWrapper() }
    );

    act(() => {
      first.result.current.enqueue({ input: 'first prompt', files: [] });
      first.result.current.enqueue({ input: 'second prompt', files: [] });
    });

    await waitFor(() => expect(first.result.current.items).toHaveLength(2));
    expect(sessionStorage.getItem(storageKey(convId))).toBeNull();
    expect(JSON.parse(localStorage.getItem(storageKey(convId)) ?? '{}')).toMatchObject({
      mode: 'manual',
      items: [expect.objectContaining({ input: 'first prompt' }), expect.objectContaining({ input: 'second prompt' })],
    });

    first.unmount();
    // Simulate full restart: clear sessionStorage and reload a fresh module instance
    sessionStorage.clear();

    const onExecuteAfterRestart = vi.fn().mockResolvedValue(undefined);
    const useQueueSecond = await loadFreshQueueHook();
    const second = renderHook(
      () =>
        useQueueSecond({
          conversation_id: convId,
          enabled: true,
          isBusy: false,
          runtimeGate: idleGate,
          onExecute: onExecuteAfterRestart,
        }),
      { wrapper: createSwrWrapper() }
    );

    await waitFor(() => expect(second.result.current.items).toHaveLength(2));
    expect(second.result.current.items.map((item) => item.input)).toEqual(['first prompt', 'second prompt']);
    expect(second.result.current.mode).toBe('manual');
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(onExecuteAfterRestart).not.toHaveBeenCalled();
    second.unmount();
  });

  it('migrates legacy sessionStorage entry to localStorage once and clears the legacy key', async () => {
    const convId = 'conv-legacy-migrate';
    sessionStorage.setItem(
      storageKey(convId),
      JSON.stringify({
        items: [{ id: 'legacy-1', input: 'migrated prompt', files: [], created_at: 100 }],
        isPaused: false,
        mode: 'manual',
      })
    );

    const useQueue = await loadFreshQueueHook();
    const { result, unmount } = renderHook(
      () =>
        useQueue({
          conversation_id: convId,
          enabled: true,
          isBusy: false,
          runtimeGate: processingGate,
          onExecute: vi.fn().mockResolvedValue(undefined),
        }),
      { wrapper: createSwrWrapper() }
    );

    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(result.current.items[0].input).toBe('migrated prompt');
    expect(sessionStorage.getItem(storageKey(convId))).toBeNull();
    expect(JSON.parse(localStorage.getItem(storageKey(convId)) ?? '{}')).toMatchObject({
      mode: 'manual',
      items: [expect.objectContaining({ id: 'legacy-1', input: 'migrated prompt' })],
    });
    unmount();
  });

  it('prefers localStorage over a stale legacy sessionStorage entry', async () => {
    const convId = 'conv-prefer-local';
    localStorage.setItem(
      storageKey(convId),
      JSON.stringify({
        items: [{ id: 'local-1', input: 'local wins', files: [], created_at: 200 }],
        isPaused: false,
        mode: 'manual',
      })
    );
    sessionStorage.setItem(
      storageKey(convId),
      JSON.stringify({
        items: [{ id: 'legacy-1', input: 'stale legacy', files: [], created_at: 100 }],
        isPaused: false,
        mode: 'manual',
      })
    );

    const useQueue = await loadFreshQueueHook();
    const { result, unmount } = renderHook(
      () =>
        useQueue({
          conversation_id: convId,
          enabled: true,
          isBusy: false,
          runtimeGate: processingGate,
          onExecute: vi.fn().mockResolvedValue(undefined),
        }),
      { wrapper: createSwrWrapper() }
    );

    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(result.current.items[0].input).toBe('local wins');
    unmount();
  });

  it('recovers gracefully from corrupt JSON in localStorage and clears the corrupt key', async () => {
    const convId = 'conv-corrupt-local';
    localStorage.setItem(storageKey(convId), '{not valid json');

    const useQueue = await loadFreshQueueHook();
    const { result, unmount } = renderHook(
      () =>
        useQueue({
          conversation_id: convId,
          enabled: true,
          isBusy: false,
          runtimeGate: processingGate,
          onExecute: vi.fn().mockResolvedValue(undefined),
        }),
      { wrapper: createSwrWrapper() }
    );

    expect(result.current.items).toEqual([]);
    expect(result.current.mode).toBe('manual');
    expect(localStorage.getItem(storageKey(convId))).toBeNull();
    unmount();
  });

  it('recovers gracefully from corrupt JSON in legacy sessionStorage and clears it', async () => {
    const convId = 'conv-corrupt-legacy';
    sessionStorage.setItem(storageKey(convId), '{bad legacy');

    const useQueue = await loadFreshQueueHook();
    const { result, unmount } = renderHook(
      () =>
        useQueue({
          conversation_id: convId,
          enabled: true,
          isBusy: false,
          runtimeGate: processingGate,
          onExecute: vi.fn().mockResolvedValue(undefined),
        }),
      { wrapper: createSwrWrapper() }
    );

    expect(result.current.items).toEqual([]);
    expect(sessionStorage.getItem(storageKey(convId))).toBeNull();
    unmount();
  });

  it('fails safely on QuotaExceededError without throwing or losing in-memory queue state', async () => {
    const convId = 'conv-quota-error';
    const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError');
    spyLocalStorageSetItemThrows(quotaError);

    const useQueue = await loadFreshQueueHook();
    const { result, unmount } = renderHook(
      () =>
        useQueue({
          conversation_id: convId,
          enabled: true,
          isBusy: false,
          runtimeGate: processingGate,
          onExecute: vi.fn().mockResolvedValue(undefined),
        }),
      { wrapper: createSwrWrapper() }
    );

    expect(() => {
      act(() => {
        result.current.enqueue({ input: 'kept in memory', files: [] });
      });
    }).not.toThrow();

    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(result.current.items[0].input).toBe('kept in memory');
    expect(console.warn).toHaveBeenCalled();
    unmount();
  });

  it('keeps legacy sessionStorage entry intact if migrating to localStorage fails with QuotaExceededError', async () => {
    const convId = 'conv-migrate-quota';
    const legacyPayload = JSON.stringify({
      items: [{ id: 'legacy-q', input: 'keep legacy on quota error', files: [], created_at: 10 }],
      isPaused: false,
      mode: 'manual',
    });
    sessionStorage.setItem(storageKey(convId), legacyPayload);

    spyLocalStorageSetItemThrows(new DOMException('Quota exceeded', 'QuotaExceededError'));

    const useQueue = await loadFreshQueueHook();
    const { result, unmount } = renderHook(
      () =>
        useQueue({
          conversation_id: convId,
          enabled: true,
          isBusy: false,
          runtimeGate: processingGate,
          onExecute: vi.fn().mockResolvedValue(undefined),
        }),
      { wrapper: createSwrWrapper() }
    );

    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(result.current.items[0].input).toBe('keep legacy on quota error');
    expect(sessionStorage.getItem(storageKey(convId))).toBe(legacyPayload);
    unmount();
  });
});
