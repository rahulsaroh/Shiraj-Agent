/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_REPLY_EXECUTION_POLICY,
  DEFAULT_SOCIAL_BROWSER_SETTINGS,
  type AddSocialAccountInput,
  type CapturedSocialNotification,
  type NavigateSocialAccountInput,
  type RecordBanRiskConsentInput,
  type RenameSocialAccountInput,
  type SetSocialAccountMutedInput,
  type SetSocialSendKillSwitchInput,
  type SocialAccount,
  type SocialApprovedSendRequest,
  type SocialApprovedSendResult,
  type SocialBrowserBounds,
  type SocialBrowserIpcResult,
  type SocialBrowserSettings,
  type SocialBrowserStateSnapshot,
  type SocialChallengeDetection,
  type SocialDraftPrefillRequest,
  type SocialDraftPrefillResult,
  type UpdateSocialSendPolicyInput,
} from '@/common/socialBrowser';

const EMPTY_SNAPSHOT: SocialBrowserStateSnapshot = {
  accounts: [],
  activeAccountId: null,
  settings: { ...DEFAULT_SOCIAL_BROWSER_SETTINGS },
  recentEvents: [],
  auditLog: [],
  viewVisible: false,
  replyPolicy: { ...DEFAULT_REPLY_EXECUTION_POLICY },
};

const UNAVAILABLE_RESULT: SocialBrowserIpcResult<never> = {
  ok: false,
  error: 'Social Browser requires the desktop Electron app',
};

export type SocialChallengeBanner = {
  accountId: string;
  label: string;
  challenge: SocialChallengeDetection;
};

export function useSocialBrowser() {
  const [state, setState] = useState<SocialBrowserStateSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState<boolean>(true);
  const [desktopSupported, setDesktopSupported] = useState<boolean>(true);
  const [challengeBanner, setChallengeBanner] = useState<SocialChallengeBanner | null>(null);

  const refresh = useCallback(async () => {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
    if (!api?.socialBrowserGetState) {
      setDesktopSupported(false);
      setLoading(false);
      return;
    }
    setDesktopSupported(true);
    try {
      const res = await api.socialBrowserGetState();
      if (res.ok && res.data) {
        setState(res.data);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
    const unsubState = api?.onSocialBrowserStateChanged?.((snapshot) => {
      setState(snapshot);
    });
    const unsubNotif = api?.onSocialBrowserNotificationCaptured?.((event: CapturedSocialNotification) => {
      setState((prev) => ({
        ...prev,
        recentEvents: [event, ...prev.recentEvents.filter((e) => e.id !== event.id)].slice(0, 50),
      }));
    });
    const unsubChallenge = api?.onSocialBrowserChallengeDetected?.((payload) => {
      setChallengeBanner(payload);
    });
    return () => {
      unsubState?.();
      unsubNotif?.();
      unsubChallenge?.();
    };
  }, [refresh]);

  const addAccount = useCallback(
    async (input: AddSocialAccountInput): Promise<SocialBrowserIpcResult<SocialAccount>> => {
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
      if (!api?.socialBrowserAddAccount) return UNAVAILABLE_RESULT;
      return api.socialBrowserAddAccount(input);
    },
    []
  );

  const removeAccount = useCallback(
    async (accountId: string, clearSessionData = false): Promise<SocialBrowserIpcResult<boolean>> => {
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
      if (!api?.socialBrowserRemoveAccount) return UNAVAILABLE_RESULT;
      return api.socialBrowserRemoveAccount({ accountId, clearSessionData });
    },
    []
  );

  const renameAccount = useCallback(
    async (input: RenameSocialAccountInput): Promise<SocialBrowserIpcResult<SocialAccount>> => {
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
      if (!api?.socialBrowserRenameAccount) return UNAVAILABLE_RESULT;
      return api.socialBrowserRenameAccount(input);
    },
    []
  );

  const setAccountMuted = useCallback(
    async (input: SetSocialAccountMutedInput): Promise<SocialBrowserIpcResult<SocialAccount>> => {
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
      if (!api?.socialBrowserSetAccountMuted) return UNAVAILABLE_RESULT;
      return api.socialBrowserSetAccountMuted(input);
    },
    []
  );

  const updateSettings = useCallback(
    async (patch: Partial<SocialBrowserSettings>): Promise<SocialBrowserIpcResult<SocialBrowserSettings>> => {
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
      if (!api?.socialBrowserUpdateSettings) return UNAVAILABLE_RESULT;
      return api.socialBrowserUpdateSettings(patch);
    },
    []
  );

  const selectAccount = useCallback(async (accountId: string): Promise<SocialBrowserIpcResult<SocialAccount>> => {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
    if (!api?.socialBrowserSelectAccount) return UNAVAILABLE_RESULT;
    return api.socialBrowserSelectAccount(accountId);
  }, []);

  const reloadAccount = useCallback(async (accountId: string): Promise<SocialBrowserIpcResult<boolean>> => {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
    if (!api?.socialBrowserReloadAccount) return UNAVAILABLE_RESULT;
    return api.socialBrowserReloadAccount(accountId);
  }, []);

  const navigateAccount = useCallback(
    async (input: NavigateSocialAccountInput): Promise<SocialBrowserIpcResult<boolean>> => {
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
      if (!api?.socialBrowserNavigateAccount) return UNAVAILABLE_RESULT;
      return api.socialBrowserNavigateAccount(input);
    },
    []
  );

  const setBounds = useCallback(async (bounds: SocialBrowserBounds): Promise<void> => {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
    await api?.socialBrowserSetBounds?.(bounds);
  }, []);

  const setVisible = useCallback(async (visible: boolean): Promise<void> => {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
    await api?.socialBrowserSetVisible?.(visible);
  }, []);

  const prefillDraft = useCallback(
    async (request: SocialDraftPrefillRequest): Promise<SocialBrowserIpcResult<SocialDraftPrefillResult>> => {
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
      if (!api?.socialBrowserPrefillDraft) return UNAVAILABLE_RESULT;
      return api.socialBrowserPrefillDraft(request);
    },
    []
  );

  const recordConsent = useCallback(
    async (input: RecordBanRiskConsentInput): Promise<SocialBrowserIpcResult<SocialAccount>> => {
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
      if (!api?.socialBrowserRecordConsent) return UNAVAILABLE_RESULT;
      return api.socialBrowserRecordConsent(input);
    },
    []
  );

  const updateSendPolicy = useCallback(
    async (input: UpdateSocialSendPolicyInput): Promise<SocialBrowserIpcResult<SocialAccount>> => {
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
      if (!api?.socialBrowserUpdateSendPolicy) return UNAVAILABLE_RESULT;
      return api.socialBrowserUpdateSendPolicy(input);
    },
    []
  );

  const setSendKillSwitch = useCallback(
    async (input: SetSocialSendKillSwitchInput): Promise<SocialBrowserIpcResult<SocialAccount>> => {
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
      if (!api?.socialBrowserSetSendKillSwitch) return UNAVAILABLE_RESULT;
      return api.socialBrowserSetSendKillSwitch(input);
    },
    []
  );

  const executeApprovedSend = useCallback(
    async (request: SocialApprovedSendRequest): Promise<SocialBrowserIpcResult<SocialApprovedSendResult>> => {
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
      if (!api?.socialBrowserExecuteApprovedSend) return UNAVAILABLE_RESULT;
      return api.socialBrowserExecuteApprovedSend(request);
    },
    []
  );

  return {
    state,
    loading,
    desktopSupported,
    challengeBanner,
    dismissChallengeBanner: () => setChallengeBanner(null),
    refresh,
    addAccount,
    removeAccount,
    renameAccount,
    setAccountMuted,
    updateSettings,
    selectAccount,
    reloadAccount,
    navigateAccount,
    setBounds,
    setVisible,
    prefillDraft,
    recordConsent,
    updateSendPolicy,
    setSendKillSwitch,
    executeApprovedSend,
  };
}
