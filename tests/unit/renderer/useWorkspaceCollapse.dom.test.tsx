/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useWorkspaceCollapse } from '@/renderer/pages/conversation/hooks/useWorkspaceCollapse';
import {
  WORKSPACE_HAS_FILES_EVENT,
  WORKSPACE_TOGGLE_EVENT,
  type WorkspaceHasFilesDetail,
} from '@/renderer/utils/workspace/workspaceEvents';

const fireToggle = () => {
  act(() => {
    window.dispatchEvent(new CustomEvent(WORKSPACE_TOGGLE_EVENT, { cancelable: true }));
  });
};

const fireHasFiles = (hasFiles: boolean, isInitial = false) => {
  act(() => {
    window.dispatchEvent(
      new CustomEvent<WorkspaceHasFilesDetail>(WORKSPACE_HAS_FILES_EVENT, {
        detail: { hasFiles, isInitial },
      })
    );
  });
};

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('useWorkspaceCollapse', () => {
  it('defaults to collapsed and persists manual toggle for conversation and last state', () => {
    const { result } = renderHook(() =>
      useWorkspaceCollapse({
        workspaceEnabled: true,
        isMobile: false,
        conversation_id: 'c1',
        preferenceKey: 'c1',
      })
    );

    expect(result.current.rightSiderCollapsed).toBe(true);
    fireToggle();
    expect(result.current.rightSiderCollapsed).toBe(false);
    expect(localStorage.getItem('workspace-preference-c1')).toBe('expanded');
    expect(localStorage.getItem('workspace-preference-last')).toBe('expanded');

    fireToggle();
    expect(result.current.rightSiderCollapsed).toBe(true);
    expect(localStorage.getItem('workspace-preference-c1')).toBe('collapsed');
    expect(localStorage.getItem('workspace-preference-last')).toBe('collapsed');
  });

  it('does not auto-expand on WORKSPACE_HAS_FILES_EVENT when not kept open', () => {
    const { result } = renderHook(() =>
      useWorkspaceCollapse({
        workspaceEnabled: true,
        isMobile: false,
        conversation_id: 'c2',
        preferenceKey: 'c2',
        isTemporaryWorkspace: false,
      })
    );

    expect(result.current.rightSiderCollapsed).toBe(true);
    fireHasFiles(true, true);
    expect(result.current.rightSiderCollapsed).toBe(true);
    fireHasFiles(true, false);
    expect(result.current.rightSiderCollapsed).toBe(true);
  });

  it('preserves open state across new chat and hasFiles events when previously kept open', () => {
    localStorage.setItem('workspace-preference-last', 'expanded');
    const { result } = renderHook(() =>
      useWorkspaceCollapse({
        workspaceEnabled: true,
        isMobile: false,
        conversation_id: 'new-chat-1',
        preferenceKey: 'new-chat-1',
      })
    );

    expect(result.current.rightSiderCollapsed).toBe(false);
    fireHasFiles(true, false);
    expect(result.current.rightSiderCollapsed).toBe(false);
  });

  it('respects explicit per-conversation preference over last state on switch', () => {
    localStorage.setItem('workspace-preference-cA', 'collapsed');
    localStorage.setItem('workspace-preference-last', 'expanded');
    const { result, rerender } = renderHook(
      ({ key }) =>
        useWorkspaceCollapse({
          workspaceEnabled: true,
          isMobile: false,
          conversation_id: key,
          preferenceKey: key,
        }),
      { initialProps: { key: 'cA' } }
    );

    expect(result.current.rightSiderCollapsed).toBe(true);
    rerender({ key: 'cNew' });
    expect(result.current.rightSiderCollapsed).toBe(false);
    rerender({ key: 'cA' });
    expect(result.current.rightSiderCollapsed).toBe(true);
  });

  it('stays collapsed on mobile even when last state is expanded', () => {
    localStorage.setItem('workspace-preference-last', 'expanded');
    const { result } = renderHook(() =>
      useWorkspaceCollapse({
        workspaceEnabled: true,
        isMobile: true,
        conversation_id: 'c3',
        preferenceKey: 'c3',
      })
    );

    expect(result.current.rightSiderCollapsed).toBe(true);
    fireHasFiles(true, false);
    expect(result.current.rightSiderCollapsed).toBe(true);
  });
});
