/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { FreelanceMessageItem, HabitRecord, SocialChannelSnapshot, SyncRecord } from './types';

/**
 * Sanitized sample Habits data until the actual Habits app checkout/export is located.
 */
export const SANITIZED_HABITS_FIXTURE: HabitRecord[] = [
  {
    habitId: 'h-morning-walk',
    name: 'Morning Sunlight Walk',
    category: 'Health',
    completedDates: ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-20', '2026-12-21', '2026-12-22'],
    targetPerWeek: 7,
    updatedAt: '2026-12-22T00:30:00Z',
  },
  {
    habitId: 'h-deep-work',
    name: '90m Deep Work Block',
    category: 'Focus',
    completedDates: ['2026-12-16', '2026-12-18', '2026-12-19', '2026-12-21', '2026-12-22'],
    targetPerWeek: 6,
    updatedAt: '2026-12-22T00:30:00Z',
  },
  {
    habitId: 'h-hydration',
    name: '3L Hydration Goal',
    category: 'Health',
    completedDates: ['2026-12-16', '2026-12-17', '2026-12-19', '2026-12-20', '2026-12-21'],
    targetPerWeek: 7,
    updatedAt: '2026-12-21T20:00:00Z',
  },
  {
    habitId: 'h-reading',
    name: 'Read 20 Pages',
    category: 'Growth',
    completedDates: ['2026-12-17', '2026-12-18', '2026-12-20', '2026-12-22'],
    targetPerWeek: 5,
    updatedAt: '2026-12-22T00:30:00Z',
  },
];

/**
 * Sanitized two-channel YouTube comparison fixture (equal 7d / 30d windows).
 */
export const SANITIZED_SOCIAL_FIXTURE: SocialChannelSnapshot[] = [
  {
    channelId: 'yt-ch-dev',
    accountId: 'google-demo-1',
    platform: 'youtube',
    channelName: 'Dev Builds Lab',
    windowDays: 30,
    views: 48200,
    watchHours: 2340.5,
    subscriberDelta: 620,
    topContentTitle: 'Building Local AI Dashboards with Electron',
    topContentViews: 19400,
    lastRefreshedAt: Date.now() - 3600 * 1000,
  },
  {
    channelId: 'yt-ch-fitness',
    accountId: 'google-demo-2',
    platform: 'youtube',
    channelName: 'Strength Notes',
    windowDays: 30,
    views: 31900,
    watchHours: 1412.2,
    subscriberDelta: 410,
    topContentTitle: 'Progressive Overload Tracking in 5 Minutes',
    topContentViews: 11800,
    lastRefreshedAt: Date.now() - 3600 * 1000,
  },
  {
    channelId: 'yt-ch-dev',
    accountId: 'google-demo-1',
    platform: 'youtube',
    channelName: 'Dev Builds Lab',
    windowDays: 7,
    views: 11200,
    watchHours: 540.0,
    subscriberDelta: 145,
    topContentTitle: 'Building Local AI Dashboards with Electron',
    topContentViews: 4800,
    lastRefreshedAt: Date.now() - 3600 * 1000,
  },
  {
    channelId: 'yt-ch-fitness',
    accountId: 'google-demo-2',
    platform: 'youtube',
    channelName: 'Strength Notes',
    windowDays: 7,
    views: 8400,
    watchHours: 390.5,
    subscriberDelta: 96,
    topContentTitle: 'Progressive Overload Tracking in 5 Minutes',
    topContentViews: 3100,
    lastRefreshedAt: Date.now() - 3600 * 1000,
  },
];

/**
 * Sanitized Freelancing inbox notifications grouped by thread.
 */
export const SANITIZED_FREELANCE_FIXTURE: FreelanceMessageItem[] = [
  {
    id: 'msg-101',
    threadId: 'thread-upwork-dashboard',
    platform: 'upwork',
    accountLabel: 'Main Upwork',
    senderName: 'Product Studio Co.',
    subject: 'Flutter + Electron Analytics Dashboard Scope',
    snippet: 'Are you available this week to review our architecture brief?',
    kind: 'inquiry',
    sourceUrl: 'https://www.upwork.com/messages',
    timestamp: Date.now() - 2 * 3600 * 1000,
    read: false,
    dismissed: false,
    dedupeKey: 'upwork:thread-upwork-dashboard:msg-101',
  },
  {
    id: 'msg-102',
    threadId: 'thread-upwork-dashboard',
    platform: 'upwork',
    accountLabel: 'Main Upwork',
    senderName: 'Product Studio Co.',
    subject: 'Re: Flutter + Electron Analytics Dashboard Scope',
    snippet: 'Shared the sample CSV schema for reference.',
    kind: 'reply',
    sourceUrl: 'https://www.upwork.com/messages',
    timestamp: Date.now() - 45 * 60 * 1000,
    read: false,
    dismissed: false,
    dedupeKey: 'upwork:thread-upwork-dashboard:msg-102',
  },
  {
    id: 'msg-201',
    threadId: 'thread-fiverr-sync',
    platform: 'fiverr',
    accountLabel: 'Fiverr Seller',
    senderName: 'Alex M.',
    subject: 'Google Sheets Sync Automation Fix',
    snippet: 'Looking for someone to fix duplicate rows on mobile reconnect.',
    kind: 'inquiry',
    sourceUrl: 'https://www.fiverr.com/inbox',
    timestamp: Date.now() - 8 * 3600 * 1000,
    read: true,
    dismissed: false,
    dedupeKey: 'fiverr:thread-fiverr-sync:msg-201',
  },
];

/**
 * Sample local/remote workout records demonstrating Phase 3C conflict detection.
 */
export const SANITIZED_SYNC_LOCAL_FIXTURE: SyncRecord[] = [
  {
    syncId: 'w-2026-12-21-upper',
    payloadHash: 'hash-phone-v2',
    updatedAt: Date.parse('2026-12-21T08:21:00Z'),
    deviceId: 'android-phone',
    summary: 'Upper Strength (3 sets · 82.5 kg bench)',
  },
  {
    syncId: 'w-2026-12-19-legs',
    payloadHash: 'hash-legs-same',
    updatedAt: Date.parse('2026-12-19T18:34:00Z'),
    deviceId: 'android-phone',
    summary: 'Legs & Core (2 sets · 110 kg squat)',
  },
];

export const SANITIZED_SYNC_REMOTE_FIXTURE: SyncRecord[] = [
  {
    syncId: 'w-2026-12-21-upper',
    payloadHash: 'hash-windows-edit-v2',
    updatedAt: Date.parse('2026-12-21T08:21:30Z'),
    deviceId: 'windows-desktop',
    summary: 'Upper Strength (edited notes on Windows)',
  },
  {
    syncId: 'w-2026-12-19-legs',
    payloadHash: 'hash-legs-same',
    updatedAt: Date.parse('2026-12-19T18:34:00Z'),
    deviceId: 'android-phone',
    summary: 'Legs & Core (2 sets · 110 kg squat)',
  },
  {
    syncId: 'w-2026-12-22-conditioning',
    payloadHash: 'hash-cond-win',
    updatedAt: Date.parse('2026-12-22T00:10:00Z'),
    deviceId: 'windows-desktop',
    summary: 'Conditioning Circuit (added on Windows)',
  },
];
