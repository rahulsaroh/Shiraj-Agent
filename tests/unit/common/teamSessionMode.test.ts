/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { resolveSessionModeForAgent, resolveTeamSessionMode } from '@/common/team/teamSessionMode';

describe('teamSessionMode', () => {
  it('maps yolo to full-access for Codex backend', () => {
    expect(resolveSessionModeForAgent('yolo', { assistant_backend: 'codex' })).toBe('full-access');
    expect(
      resolveSessionModeForAgent('yolo', {
        assistant_backend: 'codex',
        available_modes: ['read-only', 'auto', 'full-access'],
      })
    ).toBe('full-access');
  });

  it('prefers explicit yolo_id when supported by available_modes', () => {
    expect(
      resolveSessionModeForAgent('yolo', {
        assistant_backend: 'codex',
        yolo_id: 'danger-full',
        available_modes: [{ id: 'read-only' }, { id: 'danger-full' }],
      })
    ).toBe('danger-full');
  });

  it('keeps yolo when agent explicitly exposes yolo in available_modes', () => {
    expect(
      resolveSessionModeForAgent('yolo', {
        assistant_backend: 'antigravity',
        available_modes: ['default', 'yolo'],
      })
    ).toBe('yolo');
  });

  it('falls back to known permissive mode from available_modes for unknown backends', () => {
    expect(
      resolveSessionModeForAgent('yolo', {
        assistant_backend: 'custom',
        available_modes: ['plan', 'bypassPermissions'],
      })
    ).toBe('bypassPermissions');
  });

  it('maps team session_mode for Codex-only teams and preserves mixed teams', () => {
    expect(resolveTeamSessionMode('yolo', [{ assistant_backend: 'codex' }, { assistant_backend: 'codex' }])).toBe(
      'full-access'
    );
    expect(resolveTeamSessionMode('yolo', [{ assistant_backend: 'codex' }, { assistant_backend: 'claude' }])).toBe(
      'yolo'
    );
    expect(resolveTeamSessionMode('auto', [{ assistant_backend: 'codex' }])).toBe('auto');
  });
});
