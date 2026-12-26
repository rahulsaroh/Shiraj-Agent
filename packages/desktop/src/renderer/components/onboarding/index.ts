/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export {
  OnboardingWizard,
  ONBOARDING_COMPLETED_KEY,
  OPEN_ONBOARDING_EVENT,
  hasCompletedOnboarding,
} from './OnboardingWizard';
export type { OnboardingRecord } from './OnboardingWizard';

export { OnboardingChatPanel } from './OnboardingChatPanel';
export type { OnboardingChatPanelProps } from './OnboardingChatPanel';
export { OnboardingStepComposer } from './OnboardingStepComposer';
export type { OnboardingStepComposerProps } from './OnboardingStepComposer';
export { OnboardingAccountActions } from './OnboardingAccountActions';
export type { OnboardingAccountActionsProps } from './OnboardingAccountActions';
export { OnboardingResumeBanner } from './OnboardingResumeBanner';
export type { OnboardingResumeBannerProps } from './OnboardingResumeBanner';
export { OnboardingController } from './OnboardingController';
export {
  useOnboardingChat,
  openOnboardingFlow,
  refreshOnboardingSnapshot,
  resetOnboardingFlow,
  saveOnboardingPatch,
  isOnboardingSurfaceActive,
  resetOnboardingStoreForTest,
} from './useOnboardingChat';
export type { OnboardingChatMessage, OnboardingOpenDetail } from './useOnboardingChat';
