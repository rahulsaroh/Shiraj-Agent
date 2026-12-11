/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * R4.5: onboarding wizard is skippable, records completion without ever
 * persisting the provider API key, and can be re-opened via event.
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  ONBOARDING_COMPLETED_KEY,
  OPEN_ONBOARDING_EVENT,
  OnboardingWizard,
  hasCompletedOnboarding,
} from '@/renderer/components/onboarding/OnboardingWizard';

const { changePasswordInvoke } = vi.hoisted(() => ({
  changePasswordInvoke: vi.fn(async () => undefined),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      pickMasterRoot: vi.fn(async () => ({ cancelled: true, success: false, masterRoot: '' })),
    },
  },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  webui: {
    changePassword: { invoke: changePasswordInvoke },
  },
}));

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => ({ updateRootCeo: vi.fn() }),
}));

vi.mock('@/renderer/components/workspace/recentWorkspaces', () => ({
  addRecentWorkspace: vi.fn(),
}));

function renderWizard(): void {
  render(
    <MemoryRouter>
      <OnboardingWizard />
    </MemoryRouter>
  );
}

describe('OnboardingWizard', () => {
  beforeEach(() => {
    localStorage.clear();
    changePasswordInvoke.mockClear();
  });

  it('shows on first run and skipping records completion with remaining steps skipped', async () => {
    expect(hasCompletedOnboarding()).toBe(false);
    renderWizard();
    expect(screen.getAllByText('common.onboarding.title').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'common.onboarding.skip' }));

    await waitFor(() => expect(hasCompletedOnboarding()).toBe(true));
    const record = JSON.parse(localStorage.getItem(ONBOARDING_COMPLETED_KEY) || '{}') as {
      skippedSteps: string[];
    };
    expect(record.skippedSteps).toContain('ceo');
    expect(record.skippedSteps).toContain('masterFolder');
    expect(screen.queryByRole('button', { name: 'common.onboarding.skip' })).toBeNull();
  });

  it('does not persist the provider API key when advancing past the provider step', async () => {
    renderWizard();
    const secretInput = document.querySelector('input[type="password"]') as HTMLInputElement | null;
    expect(secretInput).not.toBeNull();
    fireEvent.change(secretInput!, { target: { value: 'sk-secret-do-not-store' } });

    fireEvent.click(screen.getByRole('button', { name: 'common.onboarding.next' }));
    fireEvent.click(screen.getByRole('button', { name: 'common.onboarding.skip' }));

    await waitFor(() => expect(hasCompletedOnboarding()).toBe(true));
    const stored = localStorage.getItem(ONBOARDING_COMPLETED_KEY) || '';
    expect(stored).not.toContain('sk-secret-do-not-store');
    const record = JSON.parse(stored) as { providerKeyProvided: boolean };
    expect(record.providerKeyProvided).toBe(true);
  });

  it('re-opens when the rerun event fires after completion', async () => {
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: 'common.onboarding.skip' }));
    await waitFor(() => expect(hasCompletedOnboarding()).toBe(true));

    fireEvent(window, new CustomEvent(OPEN_ONBOARDING_EVENT));

    await waitFor(() => expect(screen.getAllByText('common.onboarding.title').length).toBeGreaterThan(0));
  });
});
