/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TeamConfigModal, type TeamConfigMemberEntry } from '@/renderer/components/TeamConfigModal';

vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return {
    ...actual,
    Message: {
      success: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
    },
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string; count?: number; name?: string }) =>
      (options?.defaultValue ?? _key)
        .replace('{{count}}', String(options?.count ?? ''))
        .replace('{{name}}', options?.name ?? ''),
    i18n: { language: 'en' },
  }),
}));

describe('TeamConfigModal CLI selector', () => {
  it('lets the user switch a teammate CLI, updates options, marks Modified, and applies the change', async () => {
    const onApply = vi.fn(async () => ({}));
    const onCancel = vi.fn();
    const members: TeamConfigMemberEntry[] = [
      {
        id: 'slot-1',
        name: 'Frontend Engineer',
        isLeader: false,
        backendKey: 'claude',
        backendLabel: 'Claude Code',
        cliOptions: [
          {
            value: 'claude',
            label: 'Claude Code',
            assistantId: 'asst-claude',
            models: [{ value: 'claude-sonnet-4-5', modelId: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' }],
            modes: [{ value: 'default', label: 'Default' }],
          },
          {
            value: 'codex',
            label: 'Codex',
            assistantId: 'asst-codex',
            models: [{ value: 'gpt-5-codex', modelId: 'gpt-5-codex', label: 'GPT-5 Codex' }],
            modes: [{ value: 'yolo', label: 'YOLO' }],
          },
        ],
        models: [{ value: 'claude-sonnet-4-5', modelId: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' }],
        currentModel: 'claude-sonnet-4-5',
        modes: [{ value: 'default', label: 'Default' }],
        currentMode: 'default',
      },
    ];

    render(<TeamConfigModal visible teamName='Shiraj Agent' members={members} onCancel={onCancel} onApply={onApply} />);

    const cliSelect = screen.getByTestId('team-config-cli-select-slot-1');
    expect(cliSelect).toBeInTheDocument();

    fireEvent.click(cliSelect.querySelector('.arco-select-view') ?? cliSelect);
    const codexOption = await screen.findByText('Codex', { selector: '.arco-select-option' });
    fireEvent.click(codexOption);

    const row = screen.getByTestId('team-config-row-slot-1');
    expect(within(row).getByText('Modified')).toBeInTheDocument();

    const applyBtn = screen.getByTestId('team-config-modal-apply-btn');
    expect(applyBtn).not.toBeDisabled();
    fireEvent.click(applyBtn);

    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
    expect(onApply).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'slot-1',
        backendKey: 'codex',
        previousBackendKey: 'claude',
        cliChanged: true,
        modelChanged: true,
        modeChanged: true,
        rawModelValue: 'gpt-5-codex',
        mode: 'yolo',
      }),
    ]);
    await waitFor(() => expect(onCancel).toHaveBeenCalledTimes(1));
  });
});
