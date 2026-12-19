/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  SelectiveShareCompareResult,
  SelectiveShareImportResult,
  SelectiveShareRollbackResult,
} from '@/renderer/pages/organization/selectiveShare/types';

const { mockExecuteStateTool } = vi.hoisted(() => ({
  mockExecuteStateTool: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      executeStateTool: mockExecuteStateTool,
    },
  },
}));

const mockT = vi.fn((key: string, opts?: { defaultValue?: string; [k: string]: unknown }) => {
  let val = opts?.defaultValue || key;
  if (opts) {
    for (const [k, v] of Object.entries(opts)) {
      if (k !== 'defaultValue') {
        val = val.replace(new RegExp(`{{${k}}}`, 'g'), String(v));
      }
    }
  }
  return val;
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: mockT,
  }),
}));

import OrgSelectiveShareModal from '@/renderer/pages/organization/selectiveShare/OrgSelectiveShareModal';

const baseFlags = {
  baselineAvailable: true,
  sourceChangedSinceBaseline: true,
  locallyEdited: false,
  inSyncWithSource: false,
  conflict: false,
};

const compareResult: SelectiveShareCompareResult = {
  memberId: 'member-2',
  memberName: 'Copied Lead',
  sourceMemberId: 'member-1',
  sourceMemberName: 'Source Lead',
  baselineRecorded: true,
  comparison: {
    rule: {
      channel: 'rule',
      baseline: { version: 3, ruleText: 'Baseline rule' },
      source: { version: 5, ruleText: 'Source rule v5' },
      hire: { version: 3, ruleText: 'Local rule' },
      importCandidate: true,
      flags: { ...baseFlags },
    },
    skills: {
      channel: 'skills',
      baseline: ['audit'],
      source: ['audit', 'typecheck'],
      hire: ['typecheck'],
      sourceAdditions: ['typecheck'],
      sourceRemovals: [],
      localRemovals: ['typecheck'],
      flags: { ...baseFlags, locallyEdited: true },
    },
  },
  review: { needsReview: true, notes: ['Source changed since baseline'] },
};

const importResult: SelectiveShareImportResult = {
  memberId: 'member-2',
  memberName: 'Copied Lead',
  sourceMemberId: 'member-1',
  applied: { rule: true, importedRuleVersion: 5, skills: ['typecheck'] },
  skipped: { rule: null, skills: [] },
  importId: 'imp-7',
  comparison: compareResult.comparison,
  review: compareResult.review,
};

const rollbackResult: SelectiveShareRollbackResult = {
  memberId: 'member-2',
  memberName: 'Copied Lead',
  importId: 'imp-7',
  rolledBack: true,
  rule: { restored: true, toVersion: 3, importedVersion: 5, currentVersion: 5 },
  skills: { removed: ['typecheck'] },
  review: compareResult.review,
};

function mockExecutor() {
  mockExecuteStateTool.mockImplementation((_tool: string, args: { action: string }) => {
    if (args.action === 'compare') return Promise.resolve(compareResult);
    if (args.action === 'import') return Promise.resolve(importResult);
    return Promise.resolve(rollbackResult);
  });
}

describe('OrgSelectiveShareModal selective-sharing workflow', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('loads the comparison, blocks import until local edits are acknowledged, then imports via rule_history', async () => {
    mockExecutor();
    render(<OrgSelectiveShareModal member={{ id: 'member-2', name: 'Copied Lead' }} onClose={vi.fn()} />);

    await waitFor(() => {
      expect(mockExecuteStateTool).toHaveBeenCalledWith('rule_history', { action: 'compare', member_id: 'member-2' });
    });

    expect(await screen.findByText('Import the source rule')).toBeTruthy();
    expect(screen.getByText('Source changed')).toBeTruthy();

    const importButton = screen.getByRole('button', { name: 'Import selected' });
    expect(importButton).toBeDisabled();

    fireEvent.click(screen.getByText('I understand this overwrites local edits'));
    await waitFor(() => expect(importButton).not.toBeDisabled());

    fireEvent.click(importButton);

    await waitFor(() => {
      expect(mockExecuteStateTool).toHaveBeenCalledWith('rule_history', {
        action: 'import',
        member_id: 'member-2',
        select_rule: true,
        select_skills: ['typecheck'],
        acknowledge_local_edits: true,
      });
    });

    expect(await screen.findByText('Import applied.')).toBeTruthy();
  });

  it('rolls back the latest import through the executor with the import id', async () => {
    mockExecutor();
    render(<OrgSelectiveShareModal member={{ id: 'member-2', name: 'Copied Lead' }} onClose={vi.fn()} />);

    await screen.findByText('Import the source rule');
    fireEvent.click(screen.getByText('I understand this overwrites local edits'));

    const importButton = screen.getByRole('button', { name: 'Import selected' });
    await waitFor(() => expect(importButton).not.toBeDisabled());
    fireEvent.click(importButton);
    await screen.findByText('Import applied.');

    fireEvent.click(screen.getByRole('button', { name: 'Roll back this import' }));

    const confirmButton = await waitFor(() => {
      const button = document.querySelector('.arco-popconfirm-btn .arco-btn-primary');
      if (!button) throw new Error('popconfirm confirm button not mounted');
      return button as HTMLElement;
    });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(mockExecuteStateTool).toHaveBeenCalledWith('rule_history', {
        action: 'rollback_import',
        member_id: 'member-2',
        import_id: 'imp-7',
      });
    });
  });

  it('surfaces executor failures instead of swallowing them', async () => {
    mockExecuteStateTool.mockRejectedValue(new Error('rule_history compare failed: no source member recorded'));

    render(<OrgSelectiveShareModal member={{ id: 'member-2', name: 'Copied Lead' }} onClose={vi.fn()} />);

    expect(await screen.findByText('rule_history compare failed: no source member recorded')).toBeTruthy();
    expect(mockExecuteStateTool).toHaveBeenCalledWith('rule_history', { action: 'compare', member_id: 'member-2' });
  });
});
