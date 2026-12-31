/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, test } from 'vitest';
import { resetTeamViewMode, useTeamViewMode } from '@/renderer/pages/team/hooks/useTeamViewMode';

beforeEach(() => localStorage.clear());

test('defaults a new team chat to active-only view mode', () => {
  const { result } = renderHook(() => useTeamViewMode('new-team'));
  expect(result.current[0]).toBe('active');
});

test('migrates legacy "flow" stored value to "board"', () => {
  localStorage.setItem('team-view-mode-t1', 'flow');
  const { result } = renderHook(() => useTeamViewMode('t1'));
  expect(result.current[0]).toBe('board');
});

test('persists board selection', () => {
  const { result } = renderHook(() => useTeamViewMode('t1'));
  act(() => result.current[1]('board'));
  expect(localStorage.getItem('team-view-mode-t1')).toBe('board');
});

test('allows toggling to parallel while new teams still start in active-only view', () => {
  const { result } = renderHook(() => useTeamViewMode('t1'));
  act(() => result.current[1]('parallel'));
  expect(localStorage.getItem('team-view-mode-t1')).toBe('parallel');

  const { result: reloaded } = renderHook(() => useTeamViewMode('t1'));
  expect(reloaded.current[0]).toBe('parallel');

  const { result: newTeam } = renderHook(() => useTeamViewMode('t2'));
  expect(newTeam.current[0]).toBe('active');
});

test('persists and restores active-only view selection', () => {
  const { result } = renderHook(() => useTeamViewMode('t1'));
  act(() => result.current[1]('active'));
  expect(localStorage.getItem('team-view-mode-t1')).toBe('active');

  const { result: reloaded } = renderHook(() => useTeamViewMode('t1'));
  expect(reloaded.current[0]).toBe('active');
});

test('reopens only the failed team in default active-only mode after a retry', () => {
  localStorage.setItem('team-view-mode-t1', 'single');
  localStorage.setItem('team-view-mode-t2', 'board');

  resetTeamViewMode('t1');

  const { result } = renderHook(() => useTeamViewMode('t1'));
  expect(result.current[0]).toBe('active');
  expect(localStorage.getItem('team-view-mode-t2')).toBe('board');
});
