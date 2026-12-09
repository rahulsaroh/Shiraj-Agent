/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/aionui-test' },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));

import {
  parseTaskCommandArgs,
  splitTelegramMessage,
} from '../../../packages/desktop/src/process/services/org/orgTelegramService';
import type { OrgTelegramTarget } from '../../../packages/desktop/src/common/types/orgTelegram';
import type { OrgStorageBundle } from '../../../packages/desktop/src/types/organization';

describe('orgTelegramService helpers', () => {
  it('splits long Telegram messages cleanly under maxLen', () => {
    const short = splitTelegramMessage('Hello CEO');
    expect(short).toEqual(['Hello CEO']);

    const longText = 'word '.repeat(30); // 150 chars
    const chunks = splitTelegramMessage(longText, 50);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(50);
    }
  });

  it('parses /task args with @ceo, @member, @department, or fallback target', () => {
    const fallback: OrgTelegramTarget = { kind: 'ceo', name: 'Root CEO' };
    const bundle = {
      hierarchy: {
        rootCeo: { id: 'root-ceo', name: 'Root CEO' },
        departments: [{ id: 'dept-eng', name: 'Engineering', teams: [] }],
      },
      members: [
        {
          id: 'mem-1',
          name: 'Alice',
          role: 'Lead Engineer',
          departmentId: 'dept-eng',
          assignedTeamIds: ['team-1'],
        },
      ],
      projects: [],
    } as unknown as OrgStorageBundle;

    expect(parseTaskCommandArgs('Fix login bug', bundle, fallback)).toEqual({
      title: 'Fix login bug',
      target: fallback,
    });

    expect(parseTaskCommandArgs('@ceo Review Q4 roadmap', bundle, fallback)).toEqual({
      title: 'Review Q4 roadmap',
      target: { kind: 'ceo', name: 'Root CEO' },
    });

    expect(parseTaskCommandArgs('@Alice Deploy staging', bundle, fallback)).toEqual({
      title: 'Deploy staging',
      target: {
        kind: 'member',
        id: 'mem-1',
        name: 'Alice',
        departmentId: 'dept-eng',
        teamId: 'team-1',
      },
    });

    expect(parseTaskCommandArgs('@Engineering Refactor API', bundle, fallback)).toEqual({
      title: 'Refactor API',
      target: {
        kind: 'department',
        id: 'dept-eng',
        name: 'Engineering',
        departmentId: 'dept-eng',
      },
    });
  });
});
