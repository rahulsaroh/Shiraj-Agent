/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { renderHook, waitFor } from '@testing-library/react';
import { createElement, type PropsWithChildren } from 'react';
import { SWRConfig } from 'swr';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AcpConfigOptionDto } from '@/common/types/platform/acpTypes';
import {
  resetBackendConfigOptionsCacheForTests,
  useAcpConfigOptions,
} from '@/renderer/hooks/agent/useAcpConfigOptions';
import { useAcpModelInfo } from '@/renderer/hooks/agent/useAcpModelInfo';

vi.mock('@/common', () => ({
  ipcBridge: {
    acpConversation: {
      setConfigOption: { invoke: vi.fn() },
      responseStream: { on: vi.fn(() => () => {}) },
    },
  },
}));

const createSwrWrapper = () => {
  const cache = new Map();
  return function SwrWrapper({ children }: PropsWithChildren) {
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

const ANTIGRAVITY_OPTIONS: AcpConfigOptionDto[] = [
  {
    id: 'model',
    category: 'model',
    option_type: 'select',
    current_value: 'gemini-neon-low',
    options: [
      { value: 'gemini-neon-low', label: 'Gemini Neon (Low)' },
      { value: 'gemini-neon-high', label: 'Gemini Neon (High)' },
    ],
  },
  {
    id: 'mode',
    category: 'mode',
    option_type: 'select',
    current_value: 'yolo',
    options: [
      { value: 'default', label: 'Default' },
      { value: 'yolo', label: 'YOLO' },
    ],
  },
];

describe('Team sibling backend config_options fallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetBackendConfigOptionsCacheForTests();
  });

  it('shares leader observed Antigravity models and permissions with dormant teammate slots', async () => {
    const wrapper = createSwrWrapper();
    const port = {
      load: vi.fn(async (conversationId: string) => (conversationId === 'leader-conv' ? ANTIGRAVITY_OPTIONS : null)),
      setConfigOption: vi.fn(),
    };

    // Mount dormant teammate (Architect ECC) whose own config-options returns null
    const teammateConfig = renderHook(
      () =>
        useAcpConfigOptions({
          conversation_id: 'architect-conv',
          backend: 'antigravity',
          useBackendFallback: true,
          configOptionsPort: port,
        }),
      { wrapper }
    );
    const teammateModel = renderHook(
      () =>
        useAcpModelInfo({
          conversation_id: 'architect-conv',
          backend: 'antigravity',
          useBackendFallback: true,
          configOptionsPort: port,
        }),
      { wrapper }
    );

    // Mount leader (Gym Mentor) which receives live Antigravity config_options
    renderHook(
      () =>
        useAcpConfigOptions({
          conversation_id: 'leader-conv',
          backend: 'antigravity',
          useBackendFallback: true,
          configOptionsPort: port,
        }),
      { wrapper }
    );

    await waitFor(() => {
      expect(teammateConfig.result.current.mode?.options.map((o) => o.value)).toEqual(['default', 'yolo']);
      expect(teammateModel.result.current.canSwitch).toBe(true);
      expect(teammateModel.result.current.model_info?.available_models.map((m) => m.id)).toEqual([
        'gemini-neon-low',
        'gemini-neon-high',
      ]);
    });
  });
});
