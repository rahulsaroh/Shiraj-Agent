/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendHttpError } from '@/common/adapter/httpBridge';
import { useAcpInitialMessage } from '@/renderer/pages/conversation/platforms/acp/useAcpInitialMessage';

const { sendMessageInvokeMock, ensureRuntimeInvokeMock, setConfigOptionInvokeMock, emitterEmitMock } = vi.hoisted(
  () => ({
    sendMessageInvokeMock: vi.fn(),
    ensureRuntimeInvokeMock: vi.fn(),
    setConfigOptionInvokeMock: vi.fn(),
    emitterEmitMock: vi.fn(),
  })
);

vi.mock('@/common', () => ({
  ipcBridge: {
    conversation: {
      ensureRuntime: {
        invoke: ensureRuntimeInvokeMock,
      },
    },
    acpConversation: {
      sendMessage: {
        invoke: sendMessageInvokeMock,
      },
      setConfigOption: {
        invoke: setConfigOptionInvokeMock,
      },
    },
  },
}));

vi.mock('@/renderer/utils/emitter', () => ({
  emitter: {
    emit: emitterEmitMock,
  },
}));

vi.mock('@/renderer/utils/file/messageFiles', () => ({
  buildDisplayMessage: (input: string) => input,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
  }),
}));

describe('useAcpInitialMessage', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.clearAllMocks();
  });

  it('suppresses tips and reset when initial ACP send hits active-turn busy', async () => {
    sessionStorage.setItem('acp_initial_message_conv-1', JSON.stringify({ input: 'hello', files: [] }));
    sendMessageInvokeMock.mockRejectedValue(
      new BackendHttpError({
        method: 'POST',
        path: '/api/conversations/conv-1/messages',
        status: 409,
        body: { success: false, code: 'CONFLICT', error: 'conversation conv-1 is already running' },
      })
    );

    const markSendFailed = vi.fn();
    const addOrUpdateMessage = vi.fn();
    const resetState = vi.fn();
    const setAiProcessing = vi.fn();

    renderHook(() =>
      useAcpInitialMessage({
        conversation_id: 'conv-1',
        backend: 'codex',
        workspacePath: '/tmp/workspace',
        setAiProcessing,
        resetState,
        markSendStarted: vi.fn(),
        markSendAccepted: vi.fn(),
        markSendFailed,
        checkAndUpdateTitle: vi.fn(),
        addOrUpdateMessage,
      })
    );

    await waitFor(() => expect(sendMessageInvokeMock).toHaveBeenCalledTimes(1));
    expect(markSendFailed).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'busy_conflict', busyKind: 'active_turn' })
    );
    expect(addOrUpdateMessage).not.toHaveBeenCalled();
    expect(resetState).not.toHaveBeenCalled();
    expect(setAiProcessing).not.toHaveBeenCalledWith(false);
  });

  it('keeps ordinary initial ACP send failures visible and resets loading state', async () => {
    sessionStorage.setItem('acp_initial_message_conv-1', JSON.stringify({ input: 'hello', files: [] }));
    sendMessageInvokeMock.mockRejectedValue(new Error('boom'));

    const markSendFailed = vi.fn();
    const addOrUpdateMessage = vi.fn();
    const resetState = vi.fn();
    const setAiProcessing = vi.fn();

    renderHook(() =>
      useAcpInitialMessage({
        conversation_id: 'conv-1',
        backend: 'codex',
        workspacePath: '/tmp/workspace',
        setAiProcessing,
        resetState,
        markSendStarted: vi.fn(),
        markSendAccepted: vi.fn(),
        markSendFailed,
        checkAndUpdateTitle: vi.fn(),
        addOrUpdateMessage,
      })
    );

    await waitFor(() => expect(sendMessageInvokeMock).toHaveBeenCalledTimes(1));
    expect(markSendFailed).toHaveBeenCalledWith({ kind: 'ordinary', reason: 'boom' });
    expect(addOrUpdateMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'tips',
        content: expect.objectContaining({ type: 'error' }),
      }),
      true
    );
    expect(resetState).toHaveBeenCalledTimes(1);
    expect(setAiProcessing).toHaveBeenCalledWith(false);
  });

  it('enforces task breakdown instructions on initial ACP message while keeping raw title', async () => {
    sessionStorage.setItem('acp_initial_message_conv-1', JSON.stringify({ input: 'Build a login form', files: [] }));
    sendMessageInvokeMock.mockResolvedValue({ turn_id: 'turn-1', runtime: {}, msg_id: 'msg-1' });
    const checkAndUpdateTitle = vi.fn();

    renderHook(() =>
      useAcpInitialMessage({
        conversation_id: 'conv-1',
        backend: 'claude',
        setAiProcessing: vi.fn(),
        resetState: vi.fn(),
        checkAndUpdateTitle,
        addOrUpdateMessage: vi.fn(),
      })
    );

    await waitFor(() => expect(sendMessageInvokeMock).toHaveBeenCalledTimes(1));
    expect(checkAndUpdateTitle).toHaveBeenCalledWith('conv-1', 'Build a login form');
    expect(sendMessageInvokeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.stringContaining('Build a login form'),
      })
    );
    expect(sendMessageInvokeMock.mock.calls[0][0].input).toContain('one by one');
  });

  it('reconciles selected Antigravity model via setConfigOption before sending the initial message', async () => {
    const callOrder: string[] = [];
    sessionStorage.setItem(
      'acp_initial_message_conv-ag',
      JSON.stringify({ input: 'Fix this issue', files: [], model: 'claude-opus-5-5-medium' })
    );
    ensureRuntimeInvokeMock.mockImplementation(async () => {
      callOrder.push('ensureRuntime');
      return {
        recovered: true,
        config_options: [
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
        ],
      };
    });
    setConfigOptionInvokeMock.mockImplementation(async () => {
      callOrder.push('setConfigOption');
      return {
        confirmation: 'observed',
        config_options: [
          {
            id: 'model',
            category: 'model',
            type: 'select',
            current_value: 'claude-opus-5-5-medium',
            options: [
              { value: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
              { value: 'claude-opus-5-5-medium', name: 'Claude Opus 5.5 (Medium)' },
            ],
          },
        ],
      };
    });
    sendMessageInvokeMock.mockImplementation(async () => {
      callOrder.push('sendMessage');
      return { turn_id: 'turn-ag-1', runtime: {}, msg_id: 'msg-ag-1' };
    });

    renderHook(() =>
      useAcpInitialMessage({
        conversation_id: 'conv-ag',
        backend: 'antigravity',
        initialModelId: 'claude-opus-5-5-medium',
        setAiProcessing: vi.fn(),
        resetState: vi.fn(),
        checkAndUpdateTitle: vi.fn(),
        addOrUpdateMessage: vi.fn(),
      })
    );

    await waitFor(() => expect(sendMessageInvokeMock).toHaveBeenCalledTimes(1));
    expect(callOrder).toEqual(['ensureRuntime', 'setConfigOption', 'sendMessage']);
    expect(setConfigOptionInvokeMock).toHaveBeenCalledWith({
      conversation_id: 'conv-ag',
      option_id: 'model',
      value: 'claude-opus-5-5-medium',
    });
  });
});
