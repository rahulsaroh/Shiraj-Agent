/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useProjectPanelCollapse } from '@/renderer/hooks/ui/useProjectPanelCollapse';
import {
  WORKSPACE_STATE_EVENT,
  WORKSPACE_TOGGLE_EVENT,
  type WorkspaceStateDetail,
} from '@/renderer/utils/workspace/workspaceEvents';

const fireToggle = () => {
  act(() => {
    window.dispatchEvent(new CustomEvent(WORKSPACE_TOGGLE_EVENT, { cancelable: true }));
  });
};

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('useProjectPanelCollapse (P3 host collapse)', () => {
  it('desktop defaults to collapsed and toggles + persists per project and last state', () => {
    const { result } = renderHook(() => useProjectPanelCollapse({ projectId: 'p1', isMobile: false, active: true }));
    expect(result.current.collapsed).toBe(true);
    fireToggle();
    expect(result.current.collapsed).toBe(false);
    expect(localStorage.getItem('project-panel-collapse:p1')).toBe('expanded');
    expect(localStorage.getItem('project-panel-collapse:last')).toBe('expanded');
    fireToggle();
    expect(result.current.collapsed).toBe(true);
    expect(localStorage.getItem('project-panel-collapse:p1')).toBe('collapsed');
    expect(localStorage.getItem('project-panel-collapse:last')).toBe('collapsed');
  });

  it('restores the persisted per-project preference on mount', () => {
    localStorage.setItem('project-panel-collapse:p2', 'expanded');
    const { result } = renderHook(() => useProjectPanelCollapse({ projectId: 'p2', isMobile: false, active: true }));
    expect(result.current.collapsed).toBe(false);
  });

  it('preserves the last open/closed state for a project without its own preference', () => {
    localStorage.setItem('project-panel-collapse:last', 'expanded');
    const { result } = renderHook(() => useProjectPanelCollapse({ projectId: 'pNew', isMobile: false, active: true }));
    expect(result.current.collapsed).toBe(false);

    localStorage.setItem('project-panel-collapse:last', 'collapsed');
    const { result: closedResult } = renderHook(() =>
      useProjectPanelCollapse({ projectId: 'pNew2', isMobile: false, active: true })
    );
    expect(closedResult.current.collapsed).toBe(true);
  });

  it('re-reads the preference when the project changes (switch away and back)', () => {
    localStorage.setItem('project-panel-collapse:pA', 'collapsed'); // pA collapsed
    // pB has no pref and no last state → stays collapsed
    const { result, rerender } = renderHook(
      ({ id }) => useProjectPanelCollapse({ projectId: id, isMobile: false, active: true }),
      {
        initialProps: { id: 'pA' },
      }
    );
    expect(result.current.collapsed).toBe(true); // pA restored collapsed
    rerender({ id: 'pB' });
    expect(result.current.collapsed).toBe(true); // pB defaults collapsed
    fireToggle(); // user keeps pB open
    expect(result.current.collapsed).toBe(false);
    rerender({ id: 'pC' }); // new project inherits last open state
    expect(result.current.collapsed).toBe(false);
    rerender({ id: 'pA' });
    expect(result.current.collapsed).toBe(true); // pA explicit collapsed restored
  });

  it('mobile starts collapsed and does not persist', () => {
    const { result } = renderHook(() => useProjectPanelCollapse({ projectId: 'p3', isMobile: true, active: true }));
    expect(result.current.collapsed).toBe(true);
    fireToggle(); // open the overlay
    expect(result.current.collapsed).toBe(false);
    expect(localStorage.getItem('project-panel-collapse:p3')).toBeNull(); // mobile is ephemeral
    expect(localStorage.getItem('project-panel-collapse:last')).toBeNull();
  });

  it('ignores the toggle when not active (non-project conversation → ChatLayout owns it)', () => {
    const { result } = renderHook(() => useProjectPanelCollapse({ projectId: null, isMobile: false, active: false }));
    fireToggle();
    expect(result.current.collapsed).toBe(true); // unchanged
  });

  it('broadcasts WORKSPACE_STATE_EVENT so the mac Titlebar icon syncs', () => {
    const states: boolean[] = [];
    const listener = (e: Event) => states.push((e as CustomEvent<WorkspaceStateDetail>).detail.collapsed);
    window.addEventListener(WORKSPACE_STATE_EVENT, listener);
    const { unmount } = renderHook(() => useProjectPanelCollapse({ projectId: 'p4', isMobile: false, active: true }));
    fireToggle();
    window.removeEventListener(WORKSPACE_STATE_EVENT, listener);
    unmount();
    // Initial broadcast (collapsed=true) + after toggle (expanded=false).
    expect(states).toContain(true);
    expect(states).toContain(false);
  });
});
