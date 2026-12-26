/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '@/common/config/storageKeys';
import {
  createDefaultOnboardingState,
  mergeOnboardingState,
  type OnboardingLiveConnections,
  type OnboardingSnapshot,
  type OnboardingState,
  type OnboardingStatePatch,
} from '@/common/ecosystem';

const {
  getOnboardingStateMock,
  saveOnboardingStateMock,
  resetOnboardingStateMock,
  saveConnectorCredentialMock,
  deleteConnectorCredentialMock,
  connectGoogleWorkspaceMock,
  upsertSocialChannelMock,
  listCompanionDevicesMock,
  pickMasterRootMock,
  listProvidersMock,
  createProviderMock,
  fetchModelListMock,
  batchImportServersMock,
  testMcpConnectionMock,
  setOrgViewModeMock,
  updateRootCeoMock,
  stateBox,
} = vi.hoisted(() => ({
  getOnboardingStateMock: vi.fn(),
  saveOnboardingStateMock: vi.fn(),
  resetOnboardingStateMock: vi.fn(),
  saveConnectorCredentialMock: vi.fn(),
  deleteConnectorCredentialMock: vi.fn(),
  connectGoogleWorkspaceMock: vi.fn(),
  upsertSocialChannelMock: vi.fn(),
  listCompanionDevicesMock: vi.fn(),
  pickMasterRootMock: vi.fn(),
  listProvidersMock: vi.fn(),
  createProviderMock: vi.fn(),
  fetchModelListMock: vi.fn(),
  batchImportServersMock: vi.fn(),
  testMcpConnectionMock: vi.fn(),
  setOrgViewModeMock: vi.fn(),
  updateRootCeoMock: vi.fn(),
  stateBox: {
    state: null as OnboardingState | null,
    live: null as OnboardingLiveConnections | null,
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (opts && typeof opts.defaultValue === 'string') return opts.defaultValue;
      if (opts && Object.keys(opts).length > 0) {
        return `${key}:${JSON.stringify(opts)}`;
      }
      return key;
    },
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    ecosystem: {
      getOnboardingState: (...args: unknown[]) => getOnboardingStateMock(...args),
      saveOnboardingState: (...args: unknown[]) => saveOnboardingStateMock(...args),
      resetOnboardingState: (...args: unknown[]) => resetOnboardingStateMock(...args),
      saveConnectorCredential: (...args: unknown[]) => saveConnectorCredentialMock(...args),
      deleteConnectorCredential: (...args: unknown[]) => deleteConnectorCredentialMock(...args),
      connectGoogleWorkspace: (...args: unknown[]) => connectGoogleWorkspaceMock(...args),
      upsertSocialChannel: (...args: unknown[]) => upsertSocialChannelMock(...args),
      listCompanionDevices: (...args: unknown[]) => listCompanionDevicesMock(...args),
    },
    org: {
      pickMasterRoot: (...args: unknown[]) => pickMasterRootMock(...args),
    },
    mode: {
      listProviders: { invoke: (...args: unknown[]) => listProvidersMock(...args) },
      createProvider: { invoke: (...args: unknown[]) => createProviderMock(...args) },
      fetchModelList: { invoke: (...args: unknown[]) => fetchModelListMock(...args) },
    },
    mcpService: {
      batchImportServers: { invoke: (...args: unknown[]) => batchImportServersMock(...args) },
      testMcpConnection: { invoke: (...args: unknown[]) => testMcpConnectionMock(...args) },
    },
  },
}));

vi.mock('@/renderer/hooks/context/ThemeContext', () => ({
  useOptionalThemeContext: () => ({
    setTheme: vi.fn().mockResolvedValue(undefined),
    selectTheme: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => ({
    hierarchy: {
      rootCeo: { id: 'root-ceo', name: 'Root CEO', workspacePath: '' },
      departments: [],
    },
    projects: [],
    conversations: [],
    nodeStatuses: {},
    setOrgViewMode: setOrgViewModeMock,
    setSelectedConversationId: vi.fn(),
    openChat: vi.fn().mockReturnValue({ ok: true }),
    updateRootCeo: updateRootCeoMock,
  }),
}));

vi.mock('@/renderer/pages/organization/ecosystem/connectors/DeviceQrPairingModal', () => ({
  DeviceQrPairingModal: ({ visible }: { visible: boolean }) =>
    visible ? <div data-testid='mock-qr-modal'>QR Pairing Modal</div> : null,
}));

vi.mock('@/renderer/pages/organization/ecosystem', () => ({
  EcosystemCommandHub: () => <div data-testid='mock-ecosystem-hub'>2027 OS Hub</div>,
  resolveEcosystemTabFromLocation: () => null,
}));

vi.mock('@/renderer/pages/organization/dashboards/useDashboardsStore', () => ({
  useDashboardsStore: () => ({
    socialSnapshots: [],
    freelanceMessages: [],
    markMessageRead: vi.fn(),
    dismissMessage: vi.fn(),
    reprocessFreelanceFixture: () => 0,
  }),
}));

import {
  ONBOARDING_COMPLETED_KEY,
  OPEN_ONBOARDING_EVENT,
  OnboardingChatPanel,
  OnboardingController,
  resetOnboardingStoreForTest,
} from '@/renderer/components/onboarding';
import { OrgHomeView } from '@/renderer/pages/organization/home/OrgHomeView';

function makeSnapshot(): OnboardingSnapshot {
  return {
    state: stateBox.state!,
    liveConnections: stateBox.live!,
  };
}

describe('Onboarding v2 — chat-style OnboardingChatPanel & lifecycle', () => {
  beforeEach(() => {
    localStorage.clear();
    resetOnboardingStoreForTest();
    vi.clearAllMocks();

    stateBox.state = createDefaultOnboardingState(null);
    stateBox.live = {
      masterRootConfigured: false,
      masterRootPath: null,
      connectedConnectors: {},
      credentialCount: 0,
      credentials: [],
      socialChannelsCount: 0,
      sheetBindingsCount: 0,
      companionDevicesCount: 0,
    };

    getOnboardingStateMock.mockImplementation(async () => ({
      success: true,
      data: makeSnapshot(),
    }));

    saveOnboardingStateMock.mockImplementation(async (patch: OnboardingStatePatch) => {
      stateBox.state = mergeOnboardingState(stateBox.state!, patch);
      return { success: true, data: makeSnapshot() };
    });

    resetOnboardingStateMock.mockImplementation(
      async (options?: { startStepId?: OnboardingState['currentStepId'] }) => {
        const fresh = createDefaultOnboardingState(null);
        stateBox.state = {
          ...fresh,
          status: 'in_progress',
          paused: false,
          currentStepId: options?.startStepId ?? 'profile_identity',
        };
        return { success: true, data: makeSnapshot() };
      }
    );

    saveConnectorCredentialMock.mockImplementation(
      async (input: { id: string; connectorType: string; accountLabel?: string }) => {
        const summary = {
          id: input.id,
          connectorType: input.connectorType,
          accountLabel: input.accountLabel || input.connectorType,
          scopes: [],
          expiresAt: null,
          updatedAt: Date.now(),
          hasSecret: true,
          storageMode: 'safeStorage' as const,
        };
        stateBox.live = {
          ...stateBox.live!,
          credentialCount: stateBox.live!.credentialCount + 1,
          connectedConnectors: { ...stateBox.live!.connectedConnectors, [input.connectorType]: true },
          credentials: [...stateBox.live!.credentials, summary],
        };
        return { success: true, data: summary };
      }
    );

    deleteConnectorCredentialMock.mockResolvedValue({ success: true, data: true });
    connectGoogleWorkspaceMock.mockResolvedValue({
      success: true,
      data: {
        email: 'alex@example.com',
        name: 'Alex',
        grantedServices: ['gmail', 'calendar', 'drive'],
        credentialIds: ['google:gmail'],
      },
    });
    upsertSocialChannelMock.mockResolvedValue({ success: true, data: { id: 'yt:demo' } });
    listCompanionDevicesMock.mockResolvedValue({ success: true, data: [] });
    pickMasterRootMock.mockResolvedValue({ success: true, masterRoot: 'C:/Workspace/MyOrg' });
    listProvidersMock.mockResolvedValue([]);
    createProviderMock.mockResolvedValue({ id: 'prov-1' });
    fetchModelListMock.mockResolvedValue({ models: ['gpt-4o-mini'] });
    batchImportServersMock.mockResolvedValue([{ id: 'm1', name: 'filesystem' }]);
    testMcpConnectionMock.mockResolvedValue({ success: true });
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('asks one question at a time, advances with redacted reply bubbles, and supports Skip / Back', async () => {
    render(
      <MemoryRouter>
        <OnboardingChatPanel variant='hero' />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('onboarding-current-question').textContent).toContain(
        'common.onboarding.steps.profile_identity.question'
      );
    });

    // Only 1 assistant question visible initially
    expect(screen.queryByTestId('onboarding-question-profile_rhythm')).toBeNull();

    // Fill identity & submit
    fireEvent.change(screen.getByLabelText('common.onboarding.steps.profile_identity.nameLabel'), {
      target: { value: 'Alex' },
    });
    fireEvent.change(screen.getByLabelText('common.onboarding.steps.profile_identity.roleLabel'), {
      target: { value: 'Solo Builder' },
    });
    fireEvent.click(screen.getByText('common.onboarding.next'));

    await waitFor(() => {
      expect(screen.getByTestId('onboarding-current-question').textContent).toContain(
        'common.onboarding.steps.profile_rhythm.question'
      );
    });
    expect(screen.getByTestId('onboarding-reply-profile_identity').textContent).toContain('Alex · Solo Builder');

    // Skip profile_rhythm -> advances to master_workspace
    fireEvent.click(screen.getByText('common.onboarding.skipStep'));
    await waitFor(() => {
      expect(screen.getByTestId('onboarding-current-question').textContent).toContain(
        'common.onboarding.steps.master_workspace.question'
      );
    });
    expect(screen.getByTestId('onboarding-reply-profile_rhythm').textContent).toContain(
      'common.onboarding.stepSkippedBubble'
    );

    // Pick master folder via ipcBridge.org.pickMasterRoot
    fireEvent.click(screen.getByText('common.onboarding.masterFolder.browse'));
    await waitFor(() => {
      expect(pickMasterRootMock).toHaveBeenCalledTimes(1);
      expect(updateRootCeoMock).toHaveBeenCalledWith({ workspacePath: 'C:/Workspace/MyOrg' });
    });

    // Go back returns to profile_rhythm
    fireEvent.click(screen.getByText('common.onboarding.back'));
    await waitFor(() => {
      expect(screen.getByTestId('onboarding-current-question').textContent).toContain(
        'common.onboarding.steps.profile_rhythm.question'
      );
    });
  });

  it('never leaks secrets into user reply bubbles or localStorage mirror when saving GitHub PAT or API key', async () => {
    stateBox.state = mergeOnboardingState(createDefaultOnboardingState(null), {
      status: 'in_progress',
      paused: false,
      currentStepId: 'github_account',
      completedSteps: ['profile_identity', 'profile_rhythm', 'master_workspace', 'appearance_pillars'],
    });

    const rawSecret = 'ghp_SUPER_SECRET_TOKEN_987654321';

    render(
      <MemoryRouter>
        <OnboardingChatPanel variant='drawer' />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('onboarding-current-question').textContent).toContain(
        'common.onboarding.steps.github_account.question'
      );
    });

    fireEvent.change(screen.getByPlaceholderText('common.onboarding.steps.github_account.labelPlaceholder'), {
      target: { value: '@alexdev' },
    });
    const tokenInput = screen.getByLabelText(
      'common.onboarding.steps.github_account.tokenPlaceholder'
    ) as HTMLInputElement;
    fireEvent.change(tokenInput, { target: { value: rawSecret } });

    fireEvent.click(screen.getByText('common.onboarding.steps.github_account.saveVault'));

    await waitFor(() => {
      expect(saveConnectorCredentialMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'github:default',
          connectorType: 'github',
          accountLabel: '@alexdev',
          secret: rawSecret,
        })
      );
    });

    // Secret input scrubbed immediately
    expect(tokenInput.value).toBe('');

    // Continue to next step so reply bubble renders
    fireEvent.click(screen.getByText('common.onboarding.next'));
    await waitFor(() => {
      expect(screen.getByTestId('onboarding-reply-github_account')).toBeTruthy();
    });

    // Raw secret must NEVER appear in DOM or localStorage mirror
    expect(document.body.textContent).not.toContain(rawSecret);
    const mirrorRaw = localStorage.getItem(STORAGE_KEYS.ONBOARDING_STATE) || '';
    expect(mirrorRaw).not.toContain(rawSecret);
    expect(mirrorRaw).toContain('"schemaVersion":2');
  });

  it('shows full-width hero in OrgHomeView for not_started, switches to Resume Banner on Pause, and shows Guided setup after completion', async () => {
    render(
      <MemoryRouter>
        <OrgHomeView />
      </MemoryRouter>
    );

    // 1. not_started -> Hero panel rendered inside OrgHomeView
    await waitFor(() => {
      expect(screen.getByTestId('onboarding-hero-panel')).toBeTruthy();
    });

    // 2. Click "Pause & explore OS" -> transitions to normal tabs + Resume banner
    const pauseButtons = screen.getAllByText('common.onboarding.pauseAndExplore');
    fireEvent.click(pauseButtons[0]);

    await waitFor(() => {
      expect(screen.queryByTestId('onboarding-hero-panel')).toBeNull();
      expect(screen.getByTestId('onboarding-resume-banner')).toBeTruthy();
    });

    // 3. Click Resume -> opens right-side Drawer with OnboardingChatPanel
    fireEvent.click(screen.getByText('common.onboarding.resumeSetup'));
    await waitFor(() => {
      expect(screen.getByTestId('onboarding-chat-panel')).toBeTruthy();
    });
  });

  it('completes onboarding on companion_summary and renders Guided setup button in OrgHomeView header', async () => {
    stateBox.state = mergeOnboardingState(createDefaultOnboardingState(null), {
      status: 'not_started',
      paused: false,
      currentStepId: 'companion_summary',
    });

    render(
      <MemoryRouter>
        <OrgHomeView />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('onboarding-hero-panel')).toBeTruthy();
      expect(screen.getByText('common.onboarding.enterOs')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('common.onboarding.enterOs'));

    await waitFor(() => {
      expect(screen.queryByTestId('onboarding-hero-panel')).toBeNull();
      expect(screen.getByTestId('org-home-guided-setup-btn')).toBeTruthy();
    });
  });

  it('handles OPEN_ONBOARDING_EVENT in headless OnboardingController by navigating to /organization home', async () => {
    stateBox.state = mergeOnboardingState(createDefaultOnboardingState(null), {
      status: 'completed',
      paused: false,
    });

    const PathProbe: React.FC = () => {
      const loc = useLocation();
      return <div data-testid='current-path'>{loc.pathname}</div>;
    };

    render(
      <MemoryRouter initialEntries={['/settings/system']}>
        <OnboardingController />
        <PathProbe />
      </MemoryRouter>
    );

    expect(screen.getByTestId('current-path').textContent).toBe('/settings/system');

    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_ONBOARDING_EVENT, { detail: { rerun: true } }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('current-path').textContent).toBe('/organization');
      expect(setOrgViewModeMock).toHaveBeenCalledWith('home');
      expect(resetOnboardingStateMock).toHaveBeenCalledWith({
        preserveProfile: true,
        startStepId: 'profile_identity',
      });
    });
  });

  it('uses only semantic color tokens and container queries with zero hardcoded hex colors in OnboardingChat.module.css', () => {
    const css = readFileSync(
      resolve(__dirname, '../../../../packages/desktop/src/renderer/components/onboarding/OnboardingChat.module.css'),
      'utf8'
    );
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).toContain('var(--color-bg-2)');
    expect(css).toContain('var(--color-border-2)');
    expect(css).toContain('@container (max-width: 900px)');
    expect(css).not.toContain('@media');
  });

  it('still shows full-width hero for legacy shiraj-onboarding-completed users and pauses cleanly when clicking a header tab', async () => {
    localStorage.setItem(
      ONBOARDING_COMPLETED_KEY,
      JSON.stringify({ completedAt: '2026-01-01T00:00:00.000Z', theme: 'dark' })
    );

    render(
      <MemoryRouter>
        <OrgHomeView />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('onboarding-hero-panel')).toBeTruthy();
      expect(getOnboardingStateMock).toHaveBeenCalledWith(expect.objectContaining({ theme: 'dark' }));
    });

    // Clicking a header tab while hero is open pauses into Resume Banner and switches to the tab
    fireEvent.click(screen.getByText('2027 OS'));
    await waitFor(() => {
      expect(screen.queryByTestId('onboarding-hero-panel')).toBeNull();
      expect(screen.getByTestId('onboarding-resume-banner')).toBeTruthy();
      expect(screen.getByTestId('mock-ecosystem-hub')).toBeTruthy();
    });
  });

  it('auto-skips pillar-filtered account steps and scrubs Model Provider API keys from DOM and localStorage', async () => {
    stateBox.state = mergeOnboardingState(createDefaultOnboardingState(null), {
      status: 'in_progress',
      paused: false,
      currentStepId: 'model_provider',
      selectedPillars: ['life_health'],
      completedSteps: ['profile_identity', 'profile_rhythm', 'master_workspace', 'appearance_pillars'],
    });

    const rawApiKey = 'sk-test-SUPER-SECRET-KEY-99999';

    render(
      <MemoryRouter>
        <OnboardingChatPanel variant='drawer' />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('onboarding-current-question').textContent).toContain(
        'common.onboarding.steps.model_provider.question'
      );
    });

    const keyInput = screen.getByLabelText('common.onboarding.provider.apiKeyLabel') as HTMLInputElement;
    fireEvent.change(keyInput, { target: { value: rawApiKey } });
    fireEvent.click(screen.getByText('common.onboarding.steps.model_provider.saveProvider'));

    await waitFor(() => {
      expect(createProviderMock).toHaveBeenCalledWith(expect.objectContaining({ api_key: rawApiKey }));
    });
    expect(keyInput.value).toBe('');

    // Advance model_provider -> mcp_servers -> google_workspace -> companion_summary (skipping github/youtube/social)
    fireEvent.click(screen.getByText('common.onboarding.next'));
    await waitFor(() => {
      expect(screen.getByTestId('onboarding-current-question').textContent).toContain(
        'common.onboarding.steps.mcp_servers.question'
      );
    });

    fireEvent.click(screen.getByText('common.onboarding.skipStep'));
    await waitFor(() => {
      expect(screen.getByTestId('onboarding-current-question').textContent).toContain(
        'common.onboarding.steps.google_workspace.question'
      );
    });

    fireEvent.click(screen.getByText('common.onboarding.skipStep'));
    await waitFor(() => {
      expect(screen.getByTestId('onboarding-current-question').textContent).toContain(
        'common.onboarding.steps.companion_summary.question'
      );
    });

    // Secret must never appear in rendered chat thread or localStorage mirror
    expect(document.body.textContent).not.toContain(rawApiKey);
    expect(localStorage.getItem(STORAGE_KEYS.ONBOARDING_STATE) || '').not.toContain(rawApiKey);
  });
});
