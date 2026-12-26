/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { renderHook, act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listHabits: vi.fn(),
  listHabitLogs: vi.fn(),
  listSocialChannels: vi.fn(),
  listSocialMetrics: vi.fn(),
  listFreelanceLeads: vi.fn(),
  listWorkouts: vi.fn(),
  upsertHabit: vi.fn(),
  logHabitCompletion: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      loadData: vi.fn(async () => null),
      saveData: vi.fn(async () => true),
    },
    ecosystem: {
      listHabits: (...args: unknown[]) => mocks.listHabits(...args),
      listHabitLogs: (...args: unknown[]) => mocks.listHabitLogs(...args),
      listSocialChannels: (...args: unknown[]) => mocks.listSocialChannels(...args),
      listSocialMetrics: (...args: unknown[]) => mocks.listSocialMetrics(...args),
      listFreelanceLeads: (...args: unknown[]) => mocks.listFreelanceLeads(...args),
      listWorkouts: (...args: unknown[]) => mocks.listWorkouts(...args),
      upsertHabit: (...args: unknown[]) => mocks.upsertHabit(...args),
      logHabitCompletion: (...args: unknown[]) => mocks.logHabitCompletion(...args),
    },
  },
}));

import {
  resetDashboardsStoreForTest,
  useDashboardsStore,
} from '@renderer/pages/organization/dashboards/useDashboardsStore';

describe('useDashboardsStore canonical ecosystemBridge IPC alignment', () => {
  beforeEach(() => {
    resetDashboardsStoreForTest();
    localStorage.clear();
    mocks.listHabits.mockResolvedValue({
      success: true,
      data: [
        {
          id: 'h1',
          departmentId: null,
          projectId: null,
          goalId: null,
          appId: null,
          externalSheetId: null,
          name: 'Morning Walk',
          category: 'fitness',
          cadence: 'daily',
          targetValue: null,
          targetUnit: null,
          targetPerWeek: 7,
          active: true,
          colorToken: null,
          createdAt: 1_760_000_000_000,
          updatedAt: 1_760_000_000_000,
        },
      ],
    });
    mocks.listHabitLogs.mockResolvedValue({
      success: true,
      data: [
        {
          id: 'hl1',
          habitId: 'h1',
          dateKey: '2026-12-26',
          completed: true,
          value: null,
          unit: null,
          notes: null,
          source: 'aionui',
          syncId: 'sync-hl1',
          updatedAt: 1_760_000_000_000,
        },
      ],
    });
    mocks.listSocialChannels.mockResolvedValue({
      success: true,
      data: [
        {
          id: 'fb:main',
          departmentId: null,
          projectId: null,
          platform: 'facebook',
          accountId: 'page_1',
          handle: 'MainPage',
          displayName: 'Main FB Page',
          status: 'live',
          autonomyPolicy: 'approval_required',
          lastSyncedAt: 1_760_000_000_000,
          createdAt: 1_760_000_000_000,
          updatedAt: 1_760_000_000_000,
        },
      ],
    });
    mocks.listSocialMetrics.mockResolvedValue({
      success: true,
      data: [
        {
          id: 'sm1',
          channelId: 'fb:main',
          dateKey: '2026-12-26',
          windowDays: 30,
          videosPosted: 4,
          views: 12_500,
          watchHours: 0,
          likes: 340,
          comments: 42,
          shares: 19,
          subscribersTotal: 2_100,
          subscriberDelta: 65,
          velocityScore: 78,
          topContentTitle: 'Launch Reel',
          topContentViews: 5_000,
          analyticsAsOf: '2026-12-26',
          recordedAt: 1_760_000_000_000,
        },
      ],
    });
    mocks.listFreelanceLeads.mockResolvedValue({
      success: true,
      data: [
        {
          id: 'lead1',
          contactId: null,
          projectId: null,
          platform: 'upwork',
          title: 'Build Electron App',
          budgetMin: 1000,
          budgetMax: 2500,
          currency: 'USD',
          stage: 'lead',
          matchScore: 92,
          sourceUrl: 'https://upwork.com/jobs/1',
          unreadMessagesCount: 2,
          nextFollowupAt: null,
          dedupeKey: 'upwork:1',
          updatedAt: 1_760_000_000_000,
        },
      ],
    });
    mocks.listWorkouts.mockResolvedValue({
      success: true,
      data: [
        {
          id: 'w1',
          syncId: 'ws1',
          workoutSyncId: 'w-session-1',
          dateKey: '2026-12-26',
          startTime: '07:00',
          workoutName: 'Push Day',
          kind: 'strength',
          durationMinutes: 50,
          exerciseName: 'Bench Press',
          setNumber: 1,
          setType: 'working',
          weight: 80,
          unit: 'kg',
          reps: 8,
          rpe: null,
          rir: null,
          isPr: true,
          distanceKm: null,
          calories: 320,
          avgHr: null,
          peakHr: null,
          notes: null,
          source: 'gym_mentor',
          updatedAt: 1_760_000_000_000,
        },
      ],
    });
    mocks.upsertHabit.mockResolvedValue({ success: true });
    mocks.logHabitCompletion.mockResolvedValue({ success: true });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('hydrates habits, social snapshots (incl. facebook), freelance leads, and workouts via canonical ecosystemBridge methods', async () => {
    const { result } = renderHook(() => useDashboardsStore());

    await waitFor(() => {
      expect(result.current.habits).toHaveLength(1);
      expect(result.current.socialSnapshots).toHaveLength(1);
      expect(result.current.freelanceMessages).toHaveLength(1);
      expect(result.current.importedGymRows).toHaveLength(1);
    });

    expect(result.current.habits[0].completedDates).toEqual(['2026-12-26']);
    expect(result.current.socialSnapshots[0].platform).toBe('facebook');
    expect(result.current.socialSnapshots[0].views).toBe(12_500);
    expect(result.current.freelanceMessages[0].subject).toBe('Build Electron App');
    expect(result.current.freelanceMessages[0].read).toBe(false);
    expect(result.current.importedGymRows[0].exerciseName).toBe('Bench Press');

    act(() => {
      result.current.toggleHabitCheckIn('h1', '2026-12-26');
    });
    expect(mocks.logHabitCompletion).toHaveBeenCalledWith({
      habitId: 'h1',
      dateKey: '2026-12-26',
      completed: false,
      source: 'aionui',
    });
  });
});
