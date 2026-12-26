/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { ipcBridge } from '@/common';
import { STORAGE_KEYS } from '@/common/config/storageKeys';
import {
  createDefaultOnboardingState,
  extractLegacyOnboardingHint,
  getActiveOnboardingSteps,
  getNextOnboardingStep,
  getOnboardingProgress,
  getPreviousOnboardingStep,
  mergeOnboardingState,
  normalizeStoredOnboardingState,
  type OnboardingLiveConnections,
  type OnboardingPillar,
  type OnboardingResetOptions,
  type OnboardingSnapshot,
  type OnboardingState,
  type OnboardingStatePatch,
  type OnboardingStepId,
  type UserPersonalizationProfile,
} from '@/common/ecosystem';
import { ONBOARDING_COMPLETED_KEY } from './OnboardingWizard';

export type OnboardingChatMessage = {
  id: string;
  role: 'assistant' | 'user';
  stepId: OnboardingStepId;
  /** Safe display text for user reply bubbles (redacted; never contains secrets). */
  text?: string;
  status?: 'completed' | 'skipped' | 'current';
};

export type OnboardingOpenDetail = {
  startStepId?: OnboardingStepId;
  rerun?: boolean;
};

type OnboardingStoreSnapshot = {
  snapshot: OnboardingSnapshot | null;
  loading: boolean;
  saving: boolean;
  error: string | null;
  drawerOpen: boolean;
  heroActive: boolean;
  ipcAvailable: boolean;
  /** Safe, redacted session summaries keyed by stepId (never stores raw secrets). */
  stepSummaries: Partial<Record<OnboardingStepId, string>>;
};

const EMPTY_LIVE_CONNECTIONS: OnboardingLiveConnections = {
  masterRootConfigured: false,
  masterRootPath: null,
  connectedConnectors: {},
  credentialCount: 0,
  credentials: [],
  socialChannelsCount: 0,
  sheetBindingsCount: 0,
  companionDevicesCount: 0,
};

function readLegacyHint() {
  try {
    return extractLegacyOnboardingHint(localStorage.getItem(ONBOARDING_COMPLETED_KEY));
  } catch {
    return null;
  }
}

function readLocalMirror(): OnboardingState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ONBOARDING_STATE);
    if (!raw) return null;
    return normalizeStoredOnboardingState(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Write ONLY non-sensitive progress flags to localStorage mirror (never secrets or tokens). */
function writeLocalMirror(state: OnboardingState): void {
  try {
    const safeMirror = {
      schemaVersion: state.schemaVersion,
      status: state.status,
      paused: state.paused,
      currentStepId: state.currentStepId,
      completedSteps: state.completedSteps,
      skippedSteps: state.skippedSteps,
      selectedPillars: state.selectedPillars,
      updatedAt: state.updatedAt,
    };
    localStorage.setItem(STORAGE_KEYS.ONBOARDING_STATE, JSON.stringify(safeMirror));
  } catch {
    // Non-fatal in restricted storage environments
  }
}

let storeState: OnboardingStoreSnapshot = {
  snapshot: null,
  loading: true,
  saving: false,
  error: null,
  drawerOpen: false,
  heroActive: false,
  ipcAvailable: false,
  stepSummaries: {},
};

let initPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function setStoreState(updater: (prev: OnboardingStoreSnapshot) => OnboardingStoreSnapshot): void {
  storeState = updater(storeState);
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getStoreSnapshot(): OnboardingStoreSnapshot {
  return storeState;
}

function getEffectiveState(snap: OnboardingStoreSnapshot): OnboardingState {
  if (snap.snapshot?.state) return snap.snapshot.state;
  const mirror = readLocalMirror();
  if (mirror) return mirror;
  return createDefaultOnboardingState(readLegacyHint());
}

/** Load or refresh onboarding snapshot from SQLite main-process service. */
export async function refreshOnboardingSnapshot(): Promise<OnboardingSnapshot | null> {
  const legacyHint = readLegacyHint();
  setStoreState((prev) => ({ ...prev, loading: prev.snapshot === null, error: null }));
  try {
    const res = await ipcBridge.ecosystem.getOnboardingState(legacyHint);
    if (res.success && res.data) {
      writeLocalMirror(res.data.state);
      setStoreState((prev) => ({
        ...prev,
        snapshot: res.data,
        loading: false,
        ipcAvailable: true,
        heroActive: prev.heroActive || (res.data.state.status === 'not_started' && !res.data.state.paused),
        error: null,
      }));
      return res.data;
    }
    const mirror = readLocalMirror();
    const fallbackState = mirror ?? createDefaultOnboardingState(legacyHint);
    const fallbackSnapshot: OnboardingSnapshot = {
      state: fallbackState,
      liveConnections: storeState.snapshot?.liveConnections ?? EMPTY_LIVE_CONNECTIONS,
    };
    setStoreState((prev) => ({
      ...prev,
      snapshot: prev.snapshot ?? fallbackSnapshot,
      loading: false,
      ipcAvailable: Boolean(mirror),
      heroActive: prev.heroActive,
      error: !res.success && 'error' in res ? res.error : null,
    }));
    return fallbackSnapshot;
  } catch (err) {
    const mirror = readLocalMirror();
    const fallbackState = mirror ?? createDefaultOnboardingState(legacyHint);
    const fallbackSnapshot: OnboardingSnapshot = {
      state: fallbackState,
      liveConnections: storeState.snapshot?.liveConnections ?? EMPTY_LIVE_CONNECTIONS,
    };
    setStoreState((prev) => ({
      ...prev,
      snapshot: prev.snapshot ?? fallbackSnapshot,
      loading: false,
      ipcAvailable: Boolean(mirror),
      heroActive: prev.heroActive,
      error: err instanceof Error ? err.message : String(err),
    }));
    return fallbackSnapshot;
  }
}

function ensureInitialized(): void {
  if (!initPromise) {
    initPromise = refreshOnboardingSnapshot().then((): void => undefined);
  }
}

/** Persist a partial patch via `ipcBridge.ecosystem.saveOnboardingState`, updating local mirror & state. */
export async function saveOnboardingPatch(
  patch: OnboardingStatePatch,
  options?: { summaryStepId?: OnboardingStepId; summaryText?: string; drawerOpen?: boolean; heroActive?: boolean }
): Promise<OnboardingSnapshot> {
  const currentState = getEffectiveState(storeState);
  const optimistic = mergeOnboardingState(currentState, patch);
  writeLocalMirror(optimistic);

  setStoreState((prev) => ({
    ...prev,
    saving: true,
    error: null,
    ipcAvailable: true,
    drawerOpen: options?.drawerOpen !== undefined ? options.drawerOpen : prev.drawerOpen,
    heroActive: options?.heroActive !== undefined ? options.heroActive : prev.heroActive,
    stepSummaries:
      options?.summaryStepId && options.summaryText
        ? { ...prev.stepSummaries, [options.summaryStepId]: options.summaryText }
        : prev.stepSummaries,
    snapshot: {
      state: optimistic,
      liveConnections: prev.snapshot?.liveConnections ?? EMPTY_LIVE_CONNECTIONS,
    },
  }));

  try {
    const res = await ipcBridge.ecosystem.saveOnboardingState(patch);
    if (res.success && res.data) {
      writeLocalMirror(res.data.state);
      setStoreState((prev) => ({
        ...prev,
        snapshot: res.data,
        saving: false,
        error: null,
      }));
      return res.data;
    }
    setStoreState((prev) => ({
      ...prev,
      saving: false,
      error: !res.success && 'error' in res ? res.error : null,
    }));
    return {
      state: optimistic,
      liveConnections: storeState.snapshot?.liveConnections ?? EMPTY_LIVE_CONNECTIONS,
    };
  } catch (err) {
    setStoreState((prev) => ({
      ...prev,
      saving: false,
      error: err instanceof Error ? err.message : String(err),
    }));
    return {
      state: optimistic,
      liveConnections: storeState.snapshot?.liveConnections ?? EMPTY_LIVE_CONNECTIONS,
    };
  }
}

/** Reset onboarding v2 state (preserving user profile by default) and open guided setup. */
export async function resetOnboardingFlow(options?: OnboardingResetOptions): Promise<OnboardingSnapshot> {
  const currentState = getEffectiveState(storeState);
  setStoreState((prev) => ({ ...prev, saving: true, error: null }));
  try {
    const res = await ipcBridge.ecosystem.resetOnboardingState(options);
    if (res.success && res.data) {
      writeLocalMirror(res.data.state);
      setStoreState((prev) => ({
        ...prev,
        snapshot: res.data,
        saving: false,
        error: null,
        ipcAvailable: true,
        heroActive: false,
        drawerOpen: true,
        stepSummaries: {},
      }));
      return res.data;
    }
  } catch {
    // Fallback below if IPC unavailable
  }

  const preserveProfile = options?.preserveProfile !== false;
  const fresh = createDefaultOnboardingState(null);
  const nextState: OnboardingState = {
    ...fresh,
    status: 'in_progress',
    paused: false,
    currentStepId: options?.startStepId ?? 'profile_identity',
    profile: preserveProfile ? currentState.profile : fresh.profile,
    selectedPillars: preserveProfile ? currentState.selectedPillars : fresh.selectedPillars,
  };
  writeLocalMirror(nextState);
  const fallbackSnap: OnboardingSnapshot = {
    state: nextState,
    liveConnections: storeState.snapshot?.liveConnections ?? EMPTY_LIVE_CONNECTIONS,
  };
  setStoreState((prev) => ({
    ...prev,
    snapshot: fallbackSnap,
    saving: false,
    ipcAvailable: true,
    heroActive: false,
    drawerOpen: true,
    stepSummaries: {},
  }));
  return fallbackSnap;
}

/** Open or resume guided setup (used by OnboardingController, OrgHomeView, ConnectorsHubView, and SystemSettings). */
export async function openOnboardingFlow(detail?: OnboardingOpenDetail): Promise<void> {
  if (!storeState.snapshot) {
    await refreshOnboardingSnapshot();
  }
  const current = getEffectiveState(storeState);

  if (detail?.rerun || current.status === 'completed') {
    await resetOnboardingFlow({
      preserveProfile: true,
      startStepId: detail?.startStepId ?? 'profile_identity',
    });
    // Ensure drawer is opened when re-running after completion or jumping to a step
    const after = getEffectiveState(storeState);
    if (after.status === 'not_started') {
      await saveOnboardingPatch(
        {
          status: 'in_progress',
          paused: false,
          currentStepId: detail?.startStepId ?? 'profile_identity',
        },
        { drawerOpen: true }
      );
    } else {
      setStoreState((prev) => ({ ...prev, drawerOpen: true }));
    }
    return;
  }

  if (current.status === 'not_started') {
    if (detail?.startStepId) {
      await saveOnboardingPatch(
        { status: 'in_progress', currentStepId: detail.startStepId, paused: false },
        { drawerOpen: true, heroActive: false }
      );
    } else {
      setStoreState((prev) => ({ ...prev, ipcAvailable: true, heroActive: true, drawerOpen: false }));
    }
    return;
  }

  // Status is in_progress (paused or active): resume in right-side drawer
  await saveOnboardingPatch(
    {
      status: 'in_progress',
      paused: false,
      ...(detail?.startStepId ? { currentStepId: detail.startStepId } : {}),
    },
    { drawerOpen: true, heroActive: false }
  );
}

/** Check whether onboarding UI is currently actively open (hero or open drawer). */
export function isOnboardingSurfaceActive(snap: OnboardingStoreSnapshot): boolean {
  if (snap.loading || !snap.ipcAvailable) return false;
  const state = getEffectiveState(snap);
  if (state.status === 'completed') return false;
  if (snap.heroActive && !state.paused) return true;
  if (state.status === 'not_started' && !state.paused) return true;
  if (state.status === 'in_progress' && snap.drawerOpen) return true;
  return false;
}

/** Reset module-level onboarding store (for deterministic unit tests). */
export function resetOnboardingStoreForTest(): void {
  initPromise = null;
  storeState = {
    snapshot: null,
    loading: true,
    saving: false,
    error: null,
    drawerOpen: false,
    heroActive: false,
    ipcAvailable: false,
    stepSummaries: {},
  };
  emit();
}

/** Build a safe redacted reply string for any completed step (used when reconstructing chat history). */
function deriveRedactedStepReply(
  stepId: OnboardingStepId,
  state: OnboardingState,
  live: OnboardingLiveConnections,
  sessionSummaries: Partial<Record<OnboardingStepId, string>>,
  redactedLabel: string
): string | undefined {
  const custom = sessionSummaries[stepId];
  if (custom) return custom;

  switch (stepId) {
    case 'profile_identity': {
      const parts = [state.profile.displayName, state.profile.roleFocus].filter(Boolean);
      return parts.length > 0 ? parts.join(' · ') : undefined;
    }
    case 'profile_rhythm':
      return `${state.profile.timezone} · ${String(state.profile.morningBriefingHour).padStart(2, '0')}:00 · $${state.profile.overnightBudgetUsd}/night`;
    case 'master_workspace':
      return live.masterRootPath ?? undefined;
    case 'appearance_pillars':
      return `${state.profile.theme} · ${state.selectedPillars.length} pillars`;
    case 'model_provider':
      return `Provider configured (${redactedLabel})`;
    case 'mcp_servers':
      return 'MCP starter servers configured';
    case 'google_workspace': {
      const cred = live.credentials.find(
        (c) =>
          c.connectorType === 'gmail' || c.connectorType === 'google_drive' || c.connectorType === 'google_calendar'
      );
      return cred?.accountLabel ? `Google Workspace (${cred.accountLabel})` : `Google Workspace (${redactedLabel})`;
    }
    case 'github_account': {
      const cred = live.credentials.find((c) => c.connectorType === 'github');
      return cred?.accountLabel ? `GitHub (${cred.accountLabel} · ${redactedLabel})` : `GitHub (${redactedLabel})`;
    }
    case 'youtube_account': {
      const cred = live.credentials.find((c) => c.connectorType === 'youtube');
      return cred?.accountLabel ? `YouTube (${cred.accountLabel})` : `YouTube (${redactedLabel})`;
    }
    case 'social_accounts':
      return `Social accounts updated (${redactedLabel})`;
    case 'companion_summary':
      return undefined;
  }
}

export function useOnboardingChat(options?: { skipLabel?: string; redactedLabel?: string }) {
  const snap = useSyncExternalStore(subscribe, getStoreSnapshot, getStoreSnapshot);

  useEffect(() => {
    ensureInitialized();
  }, []);

  const state = useMemo(() => getEffectiveState(snap), [snap]);
  const liveConnections = snap.snapshot?.liveConnections ?? EMPTY_LIVE_CONNECTIONS;
  const activeSteps = useMemo(() => getActiveOnboardingSteps(state.selectedPillars), [state.selectedPillars]);
  const currentStep = useMemo(
    () => activeSteps.find((s) => s.id === state.currentStepId) ?? activeSteps[0],
    [activeSteps, state.currentStepId]
  );
  const currentStepIndex = useMemo(
    () =>
      Math.max(
        0,
        activeSteps.findIndex((s) => s.id === currentStep.id)
      ),
    [activeSteps, currentStep.id]
  );
  const progress = useMemo(() => getOnboardingProgress(state), [state]);
  const previousStepId = useMemo(
    () => getPreviousOnboardingStep(currentStep.id, state.selectedPillars),
    [currentStep.id, state.selectedPillars]
  );

  const skipLabel = options?.skipLabel ?? 'Skipped for now';
  const redactedLabel = options?.redactedLabel ?? 'stored securely ••••••••';

  /** Deterministic thread: prior active steps (question + redacted reply/skip) + current active question ONLY. */
  const messages = useMemo<OnboardingChatMessage[]>(() => {
    const out: OnboardingChatMessage[] = [];
    const completedSet = new Set(state.completedSteps);
    const skippedSet = new Set(state.skippedSteps);

    for (let i = 0; i <= currentStepIndex; i++) {
      const step = activeSteps[i];
      if (!step) continue;
      const isCurrent = i === currentStepIndex;
      out.push({
        id: `assistant:${step.id}`,
        role: 'assistant',
        stepId: step.id,
        status: isCurrent ? 'current' : 'completed',
      });

      if (!isCurrent) {
        if (completedSet.has(step.id)) {
          const reply = deriveRedactedStepReply(step.id, state, liveConnections, snap.stepSummaries, redactedLabel);
          out.push({
            id: `user:${step.id}`,
            role: 'user',
            stepId: step.id,
            text: reply ?? 'Saved',
            status: 'completed',
          });
        } else if (skippedSet.has(step.id)) {
          out.push({
            id: `user:${step.id}`,
            role: 'user',
            stepId: step.id,
            text: skipLabel,
            status: 'skipped',
          });
        }
      }
    }
    return out;
  }, [activeSteps, currentStepIndex, liveConnections, redactedLabel, skipLabel, snap.stepSummaries, state]);

  const completeStep = useCallback(
    async (
      stepId: OnboardingStepId,
      params?: {
        profile?: Partial<UserPersonalizationProfile>;
        selectedPillars?: OnboardingPillar[];
        summaryText?: string;
        finishAll?: boolean;
      }
    ) => {
      const nextPillars = params?.selectedPillars ?? state.selectedPillars;
      const nextStepId = getNextOnboardingStep(stepId, nextPillars);
      const isFinishing = Boolean(params?.finishAll || stepId === 'companion_summary' || !nextStepId);
      const keepHero = !isFinishing && (snap.heroActive || state.status === 'not_started') && !snap.drawerOpen;

      await saveOnboardingPatch(
        {
          status: isFinishing ? 'completed' : 'in_progress',
          paused: false,
          markStepCompleted: stepId,
          ...(nextStepId && !isFinishing ? { currentStepId: nextStepId } : { currentStepId: stepId }),
          ...(params?.selectedPillars ? { selectedPillars: params.selectedPillars } : {}),
          ...(params?.profile ? { profile: params.profile } : {}),
        },
        {
          summaryStepId: stepId,
          summaryText: params?.summaryText,
          heroActive: keepHero,
          drawerOpen: isFinishing ? false : !keepHero,
        }
      );
    },
    [snap.drawerOpen, snap.heroActive, state.selectedPillars, state.status]
  );

  const skipStep = useCallback(
    async (stepId: OnboardingStepId) => {
      const nextStepId = getNextOnboardingStep(stepId, state.selectedPillars);
      const isFinishing = !nextStepId;
      const keepHero = !isFinishing && (snap.heroActive || state.status === 'not_started') && !snap.drawerOpen;
      await saveOnboardingPatch(
        {
          status: isFinishing ? 'completed' : 'in_progress',
          paused: false,
          markStepSkipped: stepId,
          ...(nextStepId ? { currentStepId: nextStepId } : { currentStepId: stepId }),
        },
        {
          heroActive: keepHero,
          drawerOpen: isFinishing ? false : !keepHero,
        }
      );
    },
    [snap.drawerOpen, snap.heroActive, state.selectedPillars, state.status]
  );

  const goBack = useCallback(async () => {
    if (!previousStepId) return;
    await saveOnboardingPatch({ currentStepId: previousStepId });
  }, [previousStepId]);

  const jumpToStep = useCallback(async (stepId: OnboardingStepId) => {
    await saveOnboardingPatch({ currentStepId: stepId, paused: false });
  }, []);

  const pauseAndExplore = useCallback(async () => {
    await saveOnboardingPatch(
      {
        status: 'in_progress',
        paused: true,
      },
      { drawerOpen: false, heroActive: false }
    );
  }, []);

  const openDrawer = useCallback(async (startStepId?: OnboardingStepId) => {
    await openOnboardingFlow({ startStepId });
  }, []);

  const closeDrawer = useCallback(async () => {
    if (state.status === 'in_progress') {
      await saveOnboardingPatch({ paused: true }, { drawerOpen: false, heroActive: false });
    } else {
      setStoreState((prev) => ({ ...prev, drawerOpen: false, heroActive: false }));
    }
  }, [state.status]);

  const isOnboardingOpen = useMemo(() => isOnboardingSurfaceActive(snap), [snap]);
  const showHero =
    !snap.loading &&
    snap.ipcAvailable &&
    state.status !== 'completed' &&
    !state.paused &&
    !snap.drawerOpen &&
    (snap.heroActive || state.status === 'not_started');
  const showResumeBanner =
    !snap.loading && snap.ipcAvailable && state.status === 'in_progress' && !snap.drawerOpen && !showHero;

  return {
    snapshot: snap.snapshot,
    state,
    liveConnections,
    loading: snap.loading,
    saving: snap.saving,
    error: snap.error,
    drawerOpen: snap.drawerOpen,
    isOnboardingOpen,
    showHero,
    showResumeBanner,
    activeSteps,
    currentStep,
    currentStepIndex,
    progress,
    canGoBack: previousStepId !== null,
    messages,
    refresh: refreshOnboardingSnapshot,
    completeStep,
    skipStep,
    goBack,
    jumpToStep,
    pauseAndExplore,
    openDrawer,
    closeDrawer,
    resetOnboarding: resetOnboardingFlow,
  };
}
