/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  ALL_ONBOARDING_PILLARS,
  ALLOWED_CONNECTOR_CREDENTIAL_TYPES,
  ONBOARDING_STEPS,
  createDefaultOnboardingState,
  extractLegacyOnboardingHint,
  getActiveOnboardingSteps,
  getNextOnboardingStep,
  getOnboardingProgress,
  getPillarSkippedSteps,
  getPreviousOnboardingStep,
  isAllowedConnectorCredentialType,
  isGoogleWorkspaceServiceId,
  isOnboardingStepId,
  mergeOnboardingState,
  normalizeStoredOnboardingState,
} from '@/common/ecosystem';

describe('onboardingTypes & pure rules', () => {
  it('always starts new and legacy-hinted users at status not_started (never auto-completes legacy users)', () => {
    const legacyRaw = JSON.stringify({
      completedAt: '2026-01-01T00:00:00.000Z',
      skippedSteps: ['provider'],
      theme: 'dark',
      defaultAgent: 'claude',
      masterFolder: '/Users/demo/Org',
      providerKeyProvided: false,
      webuiPasswordSet: false,
      ceoProposal: false,
    });

    const hint = extractLegacyOnboardingHint(legacyRaw);
    expect(hint).toEqual({
      theme: 'dark',
      masterFolder: '/Users/demo/Org',
      defaultAgent: 'claude',
    });

    const state = createDefaultOnboardingState(hint, 1_700_000_000_000);
    expect(state.schemaVersion).toBe(2);
    expect(state.status).toBe('not_started');
    expect(state.completedAt).toBeNull();
    expect(state.startedAt).toBeNull();
    expect(state.currentStepId).toBe('profile_identity');
    expect(state.profile.theme).toBe('dark');
    expect(state.selectedPillars).toEqual([...ALL_ONBOARDING_PILLARS]);
  });

  it('safely ignores invalid or corrupt legacy hint payloads', () => {
    expect(extractLegacyOnboardingHint(null)).toBeNull();
    expect(extractLegacyOnboardingHint('')).toBeNull();
    expect(extractLegacyOnboardingHint('{bad json')).toBeNull();
    expect(extractLegacyOnboardingHint({ theme: 'invalid_theme' })).toBeNull();
  });

  it('filters account steps dynamically based on selected pillars', () => {
    // All pillars -> all 11 steps active
    expect(getActiveOnboardingSteps(ALL_ONBOARDING_PILLARS)).toHaveLength(ONBOARDING_STEPS.length);
    expect(getPillarSkippedSteps(ALL_ONBOARDING_PILLARS)).toEqual([]);

    // Life & Health only -> skips github, youtube, social_accounts
    const lifeOnly = getActiveOnboardingSteps(['life_health']).map((s) => s.id);
    expect(lifeOnly).toEqual([
      'profile_identity',
      'profile_rhythm',
      'master_workspace',
      'appearance_pillars',
      'model_provider',
      'mcp_servers',
      'google_workspace',
      'companion_summary',
    ]);
    expect(getPillarSkippedSteps(['life_health'])).toEqual(['github_account', 'youtube_account', 'social_accounts']);

    // Apps & Dev only -> includes github_account, skips youtube + social_accounts
    expect(getPillarSkippedSteps(['apps_dev'])).toEqual(['youtube_account', 'social_accounts']);

    // YouTube & Social only -> includes youtube + social, skips github
    expect(getPillarSkippedSteps(['youtube_social'])).toEqual(['github_account']);

    // Freelance only -> includes github + social, skips youtube
    expect(getPillarSkippedSteps(['freelance'])).toEqual(['youtube_account']);
  });

  it('resolves next and previous active steps cleanly including pillar-filtered jumps', () => {
    expect(getPreviousOnboardingStep('profile_identity', ALL_ONBOARDING_PILLARS)).toBeNull();
    expect(getNextOnboardingStep('companion_summary', ALL_ONBOARDING_PILLARS)).toBeNull();

    // When life_health only is chosen, google_workspace advances straight to companion_summary
    expect(getNextOnboardingStep('google_workspace', ['life_health'])).toBe('companion_summary');
    expect(getPreviousOnboardingStep('companion_summary', ['life_health'])).toBe('google_workspace');

    // If current step was subsequently filtered out by pillar changes, still resolves canonically
    expect(getNextOnboardingStep('youtube_account', ['apps_dev'])).toBe('companion_summary');
    expect(getPreviousOnboardingStep('youtube_account', ['apps_dev'])).toBe('github_account');
  });

  it('merges state patches with deduplication, mutual exclusivity, and clamping', () => {
    const initial = createDefaultOnboardingState(null, 1000);
    const step1 = mergeOnboardingState(
      initial,
      {
        markStepCompleted: 'profile_identity',
        currentStepId: 'profile_rhythm',
        profile: {
          displayName: '  Rahul  ',
          morningBriefingHour: 29,
          sleepStartHour: -3,
          overnightBudgetUsd: -10,
          theme: 'light',
        },
      },
      2000
    );

    expect(step1.status).toBe('in_progress');
    expect(step1.startedAt).toBe(2000);
    expect(step1.completedSteps).toEqual(['profile_identity']);
    expect(step1.profile.displayName).toBe('Rahul');
    expect(step1.profile.morningBriefingHour).toBe(23);
    expect(step1.profile.sleepStartHour).toBe(0);
    expect(step1.profile.overnightBudgetUsd).toBe(0);
    expect(step1.profile.theme).toBe('light');

    // Marking a previously skipped step completed removes it from skippedSteps
    const skipped = mergeOnboardingState(step1, { markStepSkipped: 'github_account' }, 3000);
    expect(skipped.skippedSteps).toEqual(['github_account']);

    const connectedLater = mergeOnboardingState(skipped, { markStepCompleted: 'github_account' }, 4000);
    expect(connectedLater.completedSteps).toEqual(['profile_identity', 'github_account']);
    expect(connectedLater.skippedSteps).toEqual([]);

    // Completing sets completedAt and clears paused
    const paused = mergeOnboardingState(connectedLater, { paused: true }, 4500);
    expect(paused.paused).toBe(true);

    const finished = mergeOnboardingState(paused, { status: 'completed' }, 5000);
    expect(finished.status).toBe('completed');
    expect(finished.paused).toBe(false);
    expect(finished.completedAt).toBe(5000);
  });

  it('calculates progress accurately over active steps', () => {
    const progress = getOnboardingProgress({
      selectedPillars: ['life_health'], // 8 active steps
      completedSteps: ['profile_identity', 'profile_rhythm', 'youtube_account'], // youtube_account filtered out
      skippedSteps: ['master_workspace', 'mcp_servers'],
    });
    expect(progress).toEqual({
      completedCount: 2,
      skippedCount: 2,
      handledCount: 4,
      totalActiveSteps: 8,
      percent: 50,
    });
  });

  it('normalizes malformed stored state safely', () => {
    const normalized = normalizeStoredOnboardingState(
      {
        status: 'bogus_status',
        currentStepId: 'not_a_step',
        completedSteps: ['profile_identity', 'fake_step', 'profile_identity'],
        selectedPillars: ['apps_dev', 'not_a_pillar'],
        profile: { morningBriefingHour: Number.NaN, theme: 'neon' },
      },
      9000
    );
    expect(normalized.status).toBe('not_started');
    expect(normalized.currentStepId).toBe('profile_identity');
    expect(normalized.completedSteps).toEqual(['profile_identity']);
    expect(normalized.selectedPillars).toEqual(['apps_dev']);
    expect(normalized.profile.morningBriefingHour).toBe(8);
    expect(normalized.profile.theme).toBe('system');
  });

  it('enforces connector, step, and Google service type guards', () => {
    for (const t of ALLOWED_CONNECTOR_CREDENTIAL_TYPES) {
      expect(isAllowedConnectorCredentialType(t)).toBe(true);
    }
    expect(isAllowedConnectorCredentialType('arbitrary_shell')).toBe(false);
    expect(isAllowedConnectorCredentialType(null)).toBe(false);

    expect(isOnboardingStepId('google_workspace')).toBe(true);
    expect(isOnboardingStepId('unknown')).toBe(false);

    expect(isGoogleWorkspaceServiceId('gmail')).toBe(true);
    expect(isGoogleWorkspaceServiceId('calendar')).toBe(true);
    expect(isGoogleWorkspaceServiceId('drive')).toBe(true);
    expect(isGoogleWorkspaceServiceId('youtube')).toBe(true);
    expect(isGoogleWorkspaceServiceId('admin_root')).toBe(false);
  });
});
