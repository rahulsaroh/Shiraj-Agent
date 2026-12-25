/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendHttpError } from '@/common/adapter/httpBridge';
import type { AcpConfigOptionDto } from '@/common/types/platform/acpTypes';

const { ensureRuntimeInvokeMock, setConfigOptionInvokeMock, swrMutateMock } = vi.hoisted(() => ({
  ensureRuntimeInvokeMock: vi.fn(),
  setConfigOptionInvokeMock: vi.fn(),
  swrMutateMock: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    conversation: {
      ensureRuntime: {
        invoke: ensureRuntimeInvokeMock,
      },
    },
    acpConversation: {
      setConfigOption: {
        invoke: setConfigOptionInvokeMock,
      },
    },
  },
}));

vi.mock('swr', () => ({
  default: vi.fn(),
  mutate: (...args: unknown[]) => swrMutateMock(...args),
}));

import {
  clearPendingInitialAcpModel,
  getInitialModelStorageKey,
  markPendingInitialAcpModel,
  readPendingInitialAcpModel,
  reconcileInitialAcpModel,
  resetInitialAcpModelStateForTests,
} from '@/renderer/pages/conversation/platforms/acp/reconcileInitialModel';
import { resetEnsureConversationRuntimeStateForTests } from '@/renderer/pages/conversation/utils/ensureConversationRuntime';

const ANTIGRAVITY_MODEL_OPTIONS: AcpConfigOptionDto[] = [
  {
    id: 'model',
    category: 'model',
    type: 'select',
    current_value: 'gemini-4-neon-high',
    options: [
      { value: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
      { value: 'claude-opus-5-5-medium', name: 'Claude Opus 5.5 (Medium)' },
    ],
  },
];

describe('reconcileInitialAcpModel', () => {
  beforeEach(() => {
    sessionStorage.clear();
    resetInitialAcpModelStateForTests();
    resetEnsureConversationRuntimeStateForTests();
    vi.clearAllMocks();
    swrMutateMock.mockResolvedValue(undefined);
  });

  it('switches Antigravity runtime to the selected Claude Opus model and publishes confirmed config options', async () => {
    const confirmedOptions: AcpConfigOptionDto[] = [
      {
        ...ANTIGRAVITY_MODEL_OPTIONS[0],
        current_value: 'claude-opus-5-5-medium',
      },
    ];
    ensureRuntimeInvokeMock.mockResolvedValue({
      recovered: true,
      config_options: ANTIGRAVITY_MODEL_OPTIONS,
    });
    setConfigOptionInvokeMock.mockResolvedValue({
      confirmation: 'observed',
      config_options: confirmedOptions,
    });

    markPendingInitialAcpModel('conv-ag-1', 'claude-opus-5-5-medium');
    expect(readPendingInitialAcpModel('conv-ag-1')).toBe('claude-opus-5-5-medium');

    const changed = await reconcileInitialAcpModel({
      conversationId: 'conv-ag-1',
      backend: 'antigravity',
    });

    expect(changed).toBe(true);
    expect(ensureRuntimeInvokeMock).toHaveBeenCalledWith({ conversation_id: 'conv-ag-1' });
    expect(setConfigOptionInvokeMock).toHaveBeenCalledWith({
      conversation_id: 'conv-ag-1',
      option_id: 'model',
      value: 'claude-opus-5-5-medium',
    });
    expect(swrMutateMock).toHaveBeenCalledWith(['acp-config-options', 'conv-ag-1'], confirmedOptions, {
      revalidate: false,
    });
    expect(sessionStorage.getItem(getInitialModelStorageKey('conv-ag-1'))).toBeNull();
  });

  it('forces setConfigOption for Antigravity even when pre-bind ensureRuntime echoes the desired model', async () => {
    const preBindOptions: AcpConfigOptionDto[] = [
      {
        ...ANTIGRAVITY_MODEL_OPTIONS[0],
        current_value: 'claude-opus-5-5-medium',
      },
    ];
    ensureRuntimeInvokeMock.mockResolvedValue({
      recovered: true,
      config_options: preBindOptions,
    });
    setConfigOptionInvokeMock.mockResolvedValue({
      confirmation: 'observed',
      config_options: preBindOptions,
    });

    const changed = await reconcileInitialAcpModel({
      conversationId: 'conv-ag-2',
      backend: 'antigravity',
      desiredModelId: 'claude-opus-5-5-medium',
    });

    expect(changed).toBe(true);
    expect(setConfigOptionInvokeMock).toHaveBeenCalledTimes(1);
    expect(setConfigOptionInvokeMock).toHaveBeenCalledWith({
      conversation_id: 'conv-ag-2',
      option_id: 'model',
      value: 'claude-opus-5-5-medium',
    });
  });

  it('skips setConfigOption for non-Antigravity backends when ensureRuntime already confirms the model', async () => {
    ensureRuntimeInvokeMock.mockResolvedValue({
      recovered: true,
      config_options: [
        {
          id: 'model',
          category: 'model',
          type: 'select',
          current_value: 'claude-opus',
          options: [{ value: 'claude-opus', name: 'Claude Opus' }],
        },
      ],
    });

    const changed = await reconcileInitialAcpModel({
      conversationId: 'conv-claude-1',
      backend: 'claude',
      desiredModelId: 'claude-opus',
    });

    expect(changed).toBe(false);
    expect(setConfigOptionInvokeMock).not.toHaveBeenCalled();
  });

  it('retries transient config_update_in_progress errors and succeeds', async () => {
    ensureRuntimeInvokeMock.mockResolvedValue({
      recovered: true,
      config_options: ANTIGRAVITY_MODEL_OPTIONS,
    });
    setConfigOptionInvokeMock
      .mockRejectedValueOnce(
        new BackendHttpError({
          method: 'PUT',
          path: '/api/conversations/conv-ag-retry/config-options/model',
          status: 409,
          body: { success: false, code: 'config_update_in_progress', error: 'busy' },
        })
      )
      .mockResolvedValueOnce({
        confirmation: 'observed',
        config_options: [
          {
            ...ANTIGRAVITY_MODEL_OPTIONS[0],
            current_value: 'claude-opus-5-5-medium',
          },
        ],
      });

    const changed = await reconcileInitialAcpModel({
      conversationId: 'conv-ag-retry',
      backend: 'antigravity',
      desiredModelId: 'claude-opus-5-5-medium',
    });

    expect(changed).toBe(true);
    expect(setConfigOptionInvokeMock).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent reconciliation calls for the same conversation', async () => {
    let resolveSet!: (value: { confirmation: 'observed'; config_options: AcpConfigOptionDto[] }) => void;
    ensureRuntimeInvokeMock.mockResolvedValue({
      recovered: true,
      config_options: ANTIGRAVITY_MODEL_OPTIONS,
    });
    setConfigOptionInvokeMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSet = resolve;
        })
    );

    const first = reconcileInitialAcpModel({
      conversationId: 'conv-ag-dedup',
      backend: 'antigravity',
      desiredModelId: 'claude-opus-5-5-medium',
    });
    const second = reconcileInitialAcpModel({
      conversationId: 'conv-ag-dedup',
      backend: 'antigravity',
      desiredModelId: 'claude-opus-5-5-medium',
    });

    await vi.waitFor(() => expect(setConfigOptionInvokeMock).toHaveBeenCalledTimes(1));
    resolveSet({
      confirmation: 'observed',
      config_options: [{ ...ANTIGRAVITY_MODEL_OPTIONS[0], current_value: 'claude-opus-5-5-medium' }],
    });

    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(setConfigOptionInvokeMock).toHaveBeenCalledTimes(1);
  });

  it('ignores default placeholder models and supports manual clearing', async () => {
    markPendingInitialAcpModel('conv-ag-default', 'default');
    expect(readPendingInitialAcpModel('conv-ag-default')).toBeNull();

    markPendingInitialAcpModel('conv-ag-clear', 'claude-opus-5-5-medium');
    clearPendingInitialAcpModel('conv-ag-clear');
    expect(readPendingInitialAcpModel('conv-ag-clear')).toBeNull();

    const changed = await reconcileInitialAcpModel({
      conversationId: 'conv-ag-default',
      backend: 'antigravity',
      desiredModelId: 'default',
    });
    expect(changed).toBe(false);
    expect(ensureRuntimeInvokeMock).not.toHaveBeenCalled();
    expect(setConfigOptionInvokeMock).not.toHaveBeenCalled();
  });

  it('skips setConfigOption when the target model is absent from the runtime catalog', async () => {
    ensureRuntimeInvokeMock.mockResolvedValue({
      recovered: true,
      config_options: ANTIGRAVITY_MODEL_OPTIONS,
    });

    const changed = await reconcileInitialAcpModel({
      conversationId: 'conv-ag-missing',
      backend: 'antigravity',
      desiredModelId: 'non-existent-model',
    });

    expect(changed).toBe(false);
    expect(setConfigOptionInvokeMock).not.toHaveBeenCalled();
  });
});
