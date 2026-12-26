/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** SQLite `org_state` key storing durable onboarding v2 state. */
export const ONBOARDING_STATE_STORAGE_KEY = 'ecosystem:onboarding_v2';

export type OnboardingStatus = 'not_started' | 'in_progress' | 'completed';

export type OnboardingChapterId = 'personalize' | 'ai_brain' | 'accounts';

export type OnboardingPillar = 'apps_dev' | 'youtube_social' | 'freelance' | 'life_health';

export const ALL_ONBOARDING_PILLARS: readonly OnboardingPillar[] = [
  'apps_dev',
  'youtube_social',
  'freelance',
  'life_health',
] as const;

export type OnboardingStepId =
  | 'profile_identity'
  | 'profile_rhythm'
  | 'master_workspace'
  | 'appearance_pillars'
  | 'model_provider'
  | 'mcp_servers'
  | 'google_workspace'
  | 'github_account'
  | 'youtube_account'
  | 'social_accounts'
  | 'companion_summary';

export type OnboardingStepDescriptor = {
  id: OnboardingStepId;
  chapter: OnboardingChapterId;
  /** If defined, step is active when ANY listed pillar is selected. Undefined = always active. */
  requiredPillars?: readonly OnboardingPillar[];
  skippable: boolean;
};

/** Canonical ordered list of all onboarding steps across the 3 chapters. */
export const ONBOARDING_STEPS: readonly OnboardingStepDescriptor[] = [
  { id: 'profile_identity', chapter: 'personalize', skippable: true },
  { id: 'profile_rhythm', chapter: 'personalize', skippable: true },
  { id: 'master_workspace', chapter: 'personalize', skippable: true },
  { id: 'appearance_pillars', chapter: 'personalize', skippable: true },
  { id: 'model_provider', chapter: 'ai_brain', skippable: true },
  { id: 'mcp_servers', chapter: 'ai_brain', skippable: true },
  { id: 'google_workspace', chapter: 'accounts', skippable: true },
  { id: 'github_account', chapter: 'accounts', requiredPillars: ['apps_dev', 'freelance'], skippable: true },
  { id: 'youtube_account', chapter: 'accounts', requiredPillars: ['youtube_social'], skippable: true },
  { id: 'social_accounts', chapter: 'accounts', requiredPillars: ['youtube_social', 'freelance'], skippable: true },
  { id: 'companion_summary', chapter: 'accounts', skippable: false },
] as const;

export const ONBOARDING_STEP_ORDER: readonly OnboardingStepId[] = ONBOARDING_STEPS.map((s) => s.id);

export type OnboardingThemePreference = 'light' | 'dark' | 'system';

export type UserPersonalizationProfile = {
  displayName: string;
  roleFocus: string;
  timezone: string;
  morningBriefingHour: number;
  sleepStartHour: number;
  sleepEndHour: number;
  overnightBudgetUsd: number;
  theme: OnboardingThemePreference;
};

export type OnboardingState = {
  schemaVersion: 2;
  status: OnboardingStatus;
  paused: boolean;
  currentStepId: OnboardingStepId;
  completedSteps: OnboardingStepId[];
  skippedSteps: OnboardingStepId[];
  selectedPillars: OnboardingPillar[];
  profile: UserPersonalizationProfile;
  startedAt: number | null;
  completedAt: number | null;
  updatedAt: number;
};

export type OnboardingStatePatch = {
  status?: OnboardingStatus;
  paused?: boolean;
  currentStepId?: OnboardingStepId;
  completedSteps?: OnboardingStepId[];
  skippedSteps?: OnboardingStepId[];
  /** Convenience: mark a single step completed and remove it from skippedSteps. */
  markStepCompleted?: OnboardingStepId;
  /** Convenience: mark a single step skipped and remove it from completedSteps. */
  markStepSkipped?: OnboardingStepId;
  selectedPillars?: OnboardingPillar[];
  profile?: Partial<UserPersonalizationProfile>;
};

export type OnboardingResetOptions = {
  /** Keep previously collected user profile values (default true). */
  preserveProfile?: boolean;
  /** Optional step to jump to on re-run (default 'profile_identity'). */
  startStepId?: OnboardingStepId;
};

export type LegacyOnboardingHint = {
  theme?: OnboardingThemePreference;
  masterFolder?: string | null;
  defaultAgent?: string | null;
};

/** Allowlisted connector types accepted by `ecosystem:saveConnectorCredential`. */
export const ALLOWED_CONNECTOR_CREDENTIAL_TYPES = [
  'google_drive',
  'google_sheets',
  'gmail',
  'outlook',
  'imap',
  'google_calendar',
  'github',
  'youtube',
  'instagram',
  'facebook',
  'facebook_page',
  'x',
  'linkedin',
  'freelancer',
  'plausible',
  'ga4',
  'fitbit',
  'oura',
] as const;

export type AllowedConnectorCredentialType = (typeof ALLOWED_CONNECTOR_CREDENTIAL_TYPES)[number];

export type SaveConnectorCredentialInput = {
  id: string;
  connectorType: AllowedConnectorCredentialType;
  accountLabel?: string;
  /** Plain string secret (e.g. PAT or bearer token). Provide either `secret` or `payload`. */
  secret?: string;
  /** Structured secret JSON object (e.g. `{ accessToken, refreshToken }`). */
  payload?: Record<string, unknown>;
  scopes?: string[];
  expiresAt?: number | null;
};

/** Metadata-only view of a vault entry. Never contains decrypted secrets. */
export type ConnectorCredentialSummary = {
  id: string;
  connectorType: string;
  accountLabel: string;
  scopes: string[];
  expiresAt: number | null;
  updatedAt: number;
  hasSecret: boolean;
  storageMode: 'safeStorage' | 'session_memory' | 'custom_cipher';
};

export type GoogleWorkspaceServiceId = 'gmail' | 'calendar' | 'drive' | 'youtube';

export const ALLOWED_GOOGLE_WORKSPACE_SERVICES: readonly GoogleWorkspaceServiceId[] = [
  'gmail',
  'calendar',
  'drive',
  'youtube',
] as const;

export type ConnectGoogleWorkspaceInput = {
  services: GoogleWorkspaceServiceId[];
};

export type ConnectGoogleWorkspaceResult = {
  email: string;
  name: string;
  grantedServices: GoogleWorkspaceServiceId[];
  credentialIds: string[];
};

export type OnboardingLiveConnections = {
  masterRootConfigured: boolean;
  masterRootPath: string | null;
  connectedConnectors: Record<string, boolean>;
  credentialCount: number;
  credentials: ConnectorCredentialSummary[];
  socialChannelsCount: number;
  sheetBindingsCount: number;
  companionDevicesCount: number;
};

export type OnboardingSnapshot = {
  state: OnboardingState;
  liveConnections: OnboardingLiveConnections;
};

const VALID_STEP_SET: ReadonlySet<string> = new Set(ONBOARDING_STEP_ORDER);
const VALID_PILLAR_SET: ReadonlySet<string> = new Set(ALL_ONBOARDING_PILLARS);
const VALID_CONNECTOR_TYPE_SET: ReadonlySet<string> = new Set(ALLOWED_CONNECTOR_CREDENTIAL_TYPES);
const VALID_GOOGLE_SERVICE_SET: ReadonlySet<string> = new Set(ALLOWED_GOOGLE_WORKSPACE_SERVICES);

/** Type guard for valid onboarding step IDs. */
export function isOnboardingStepId(value: unknown): value is OnboardingStepId {
  return typeof value === 'string' && VALID_STEP_SET.has(value);
}

/** Type guard for valid onboarding pillars. */
export function isOnboardingPillar(value: unknown): value is OnboardingPillar {
  return typeof value === 'string' && VALID_PILLAR_SET.has(value);
}

/** Type guard for allowlisted connector credential types. */
export function isAllowedConnectorCredentialType(value: unknown): value is AllowedConnectorCredentialType {
  return typeof value === 'string' && VALID_CONNECTOR_TYPE_SET.has(value);
}

/** Type guard for valid Google Workspace service IDs. */
export function isGoogleWorkspaceServiceId(value: unknown): value is GoogleWorkspaceServiceId {
  return typeof value === 'string' && VALID_GOOGLE_SERVICE_SET.has(value);
}

function clampHour(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(23, Math.round(value)));
}

function clampBudget(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.round(value * 100) / 100);
}

function sanitizeTheme(value: unknown, fallback: OnboardingThemePreference = 'system'): OnboardingThemePreference {
  if (value === 'light' || value === 'dark' || value === 'system') return value;
  return fallback;
}

function detectFallbackTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * Safely extract non-sensitive hints from legacy `localStorage['shiraj-onboarding-completed']`.
 * Legacy users NEVER auto-complete v2 onboarding; only safe profile hints (e.g. theme) are reused.
 */
export function extractLegacyOnboardingHint(raw: unknown): LegacyOnboardingHint | null {
  if (!raw) return null;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  const theme = obj.theme === 'light' || obj.theme === 'dark' || obj.theme === 'system' ? obj.theme : undefined;
  const masterFolder = typeof obj.masterFolder === 'string' && obj.masterFolder.trim() ? obj.masterFolder.trim() : null;
  const defaultAgent = typeof obj.defaultAgent === 'string' && obj.defaultAgent.trim() ? obj.defaultAgent.trim() : null;
  if (!theme && !masterFolder && !defaultAgent) return null;
  return { theme, masterFolder, defaultAgent };
}

/**
 * Create a fresh onboarding v2 state. Always starts at `status: 'not_started'`
 * even when optional legacy profile/theme hints are supplied.
 */
export function createDefaultOnboardingState(hints?: LegacyOnboardingHint | null, now = Date.now()): OnboardingState {
  return {
    schemaVersion: 2,
    status: 'not_started',
    paused: false,
    currentStepId: 'profile_identity',
    completedSteps: [],
    skippedSteps: [],
    selectedPillars: [...ALL_ONBOARDING_PILLARS],
    profile: {
      displayName: '',
      roleFocus: '',
      timezone: detectFallbackTimezone(),
      morningBriefingHour: 8,
      sleepStartHour: 23,
      sleepEndHour: 7,
      overnightBudgetUsd: 5,
      theme: sanitizeTheme(hints?.theme, 'system'),
    },
    startedAt: null,
    completedAt: null,
    updatedAt: now,
  };
}

/** Return active steps in canonical order filtered by the user's selected pillars. */
export function getActiveOnboardingSteps(selectedPillars: readonly OnboardingPillar[]): OnboardingStepDescriptor[] {
  const activePillars = new Set<OnboardingPillar>(selectedPillars);
  return ONBOARDING_STEPS.filter((step) => {
    if (!step.requiredPillars || step.requiredPillars.length === 0) return true;
    return step.requiredPillars.some((pillar) => activePillars.has(pillar));
  });
}

/** Return step IDs omitted by the current pillar selection. */
export function getPillarSkippedSteps(selectedPillars: readonly OnboardingPillar[]): OnboardingStepId[] {
  const activeIds = new Set(getActiveOnboardingSteps(selectedPillars).map((s) => s.id));
  return ONBOARDING_STEP_ORDER.filter((id) => !activeIds.has(id));
}

/** Resolve the next active step after `currentStepId`, or `null` at the end. */
export function getNextOnboardingStep(
  currentStepId: OnboardingStepId,
  selectedPillars: readonly OnboardingPillar[]
): OnboardingStepId | null {
  const active = getActiveOnboardingSteps(selectedPillars);
  const idx = active.findIndex((s) => s.id === currentStepId);
  if (idx >= 0) {
    return idx + 1 < active.length ? active[idx + 1].id : null;
  }
  // If currentStepId was filtered out by pillar changes, advance to the next active step in canonical order.
  const canonicalIdx = ONBOARDING_STEP_ORDER.indexOf(currentStepId);
  for (let i = canonicalIdx + 1; i < ONBOARDING_STEP_ORDER.length; i++) {
    const candidate = ONBOARDING_STEP_ORDER[i];
    if (active.some((s) => s.id === candidate)) return candidate;
  }
  return null;
}

/** Resolve the previous active step before `currentStepId`, or `null` at the start. */
export function getPreviousOnboardingStep(
  currentStepId: OnboardingStepId,
  selectedPillars: readonly OnboardingPillar[]
): OnboardingStepId | null {
  const active = getActiveOnboardingSteps(selectedPillars);
  const idx = active.findIndex((s) => s.id === currentStepId);
  if (idx > 0) {
    return active[idx - 1].id;
  }
  if (idx === 0) return null;
  const canonicalIdx = ONBOARDING_STEP_ORDER.indexOf(currentStepId);
  for (let i = canonicalIdx - 1; i >= 0; i--) {
    const candidate = ONBOARDING_STEP_ORDER[i];
    if (active.some((s) => s.id === candidate)) return candidate;
  }
  return null;
}

/** Compute completion progress over active steps (excluding the final summary step when counting progress). */
export function getOnboardingProgress(
  state: Pick<OnboardingState, 'completedSteps' | 'skippedSteps' | 'selectedPillars'>
): {
  completedCount: number;
  skippedCount: number;
  handledCount: number;
  totalActiveSteps: number;
  percent: number;
} {
  const active = getActiveOnboardingSteps(state.selectedPillars);
  const activeSet = new Set(active.map((s) => s.id));
  const completedCount = state.completedSteps.filter((id) => activeSet.has(id)).length;
  const skippedCount = state.skippedSteps.filter((id) => activeSet.has(id)).length;
  const handledCount = Math.min(active.length, completedCount + skippedCount);
  const totalActiveSteps = active.length;
  const percent = totalActiveSteps > 0 ? Math.min(100, Math.round((handledCount / totalActiveSteps) * 100)) : 100;
  return { completedCount, skippedCount, handledCount, totalActiveSteps, percent };
}

function dedupeValidSteps(steps: readonly unknown[]): OnboardingStepId[] {
  const seen = new Set<OnboardingStepId>();
  for (const s of steps) {
    if (isOnboardingStepId(s)) seen.add(s);
  }
  return Array.from(seen);
}

function dedupeValidPillars(pillars: readonly unknown[]): OnboardingPillar[] {
  const seen = new Set<OnboardingPillar>();
  for (const p of pillars) {
    if (isOnboardingPillar(p)) seen.add(p);
  }
  return Array.from(seen);
}

/** Pure, immutable state reducer that validates and merges an `OnboardingStatePatch`. */
export function mergeOnboardingState(
  current: OnboardingState,
  patch: OnboardingStatePatch,
  now = Date.now()
): OnboardingState {
  const completedSet = new Set<OnboardingStepId>(
    patch.completedSteps !== undefined ? dedupeValidSteps(patch.completedSteps) : current.completedSteps
  );
  const skippedSet = new Set<OnboardingStepId>(
    patch.skippedSteps !== undefined ? dedupeValidSteps(patch.skippedSteps) : current.skippedSteps
  );

  if (patch.markStepCompleted && isOnboardingStepId(patch.markStepCompleted)) {
    completedSet.add(patch.markStepCompleted);
    skippedSet.delete(patch.markStepCompleted);
  }
  if (patch.markStepSkipped && isOnboardingStepId(patch.markStepSkipped)) {
    skippedSet.add(patch.markStepSkipped);
    completedSet.delete(patch.markStepSkipped);
  }

  // Ensure mutual exclusivity: completed wins over skipped.
  for (const id of completedSet) {
    skippedSet.delete(id);
  }

  const nextPillars =
    patch.selectedPillars !== undefined ? dedupeValidPillars(patch.selectedPillars) : current.selectedPillars;

  const nextStepId: OnboardingStepId =
    patch.currentStepId && isOnboardingStepId(patch.currentStepId) ? patch.currentStepId : current.currentStepId;

  let nextStatus: OnboardingStatus = current.status;
  if (patch.status === 'not_started' || patch.status === 'in_progress' || patch.status === 'completed') {
    nextStatus = patch.status;
  } else if (
    current.status === 'not_started' &&
    (completedSet.size > 0 || skippedSet.size > 0 || patch.paused === true || patch.profile !== undefined)
  ) {
    nextStatus = 'in_progress';
  }

  const nextPaused =
    patch.paused !== undefined ? Boolean(patch.paused) : nextStatus === 'completed' ? false : current.paused;

  const profilePatch = patch.profile ?? {};
  const nextProfile: UserPersonalizationProfile = {
    displayName:
      typeof profilePatch.displayName === 'string'
        ? profilePatch.displayName.trim().slice(0, 120)
        : current.profile.displayName,
    roleFocus:
      typeof profilePatch.roleFocus === 'string'
        ? profilePatch.roleFocus.trim().slice(0, 160)
        : current.profile.roleFocus,
    timezone:
      typeof profilePatch.timezone === 'string' && profilePatch.timezone.trim()
        ? profilePatch.timezone.trim().slice(0, 80)
        : current.profile.timezone,
    morningBriefingHour: clampHour(profilePatch.morningBriefingHour, current.profile.morningBriefingHour),
    sleepStartHour: clampHour(profilePatch.sleepStartHour, current.profile.sleepStartHour),
    sleepEndHour: clampHour(profilePatch.sleepEndHour, current.profile.sleepEndHour),
    overnightBudgetUsd: clampBudget(profilePatch.overnightBudgetUsd, current.profile.overnightBudgetUsd),
    theme: sanitizeTheme(profilePatch.theme, current.profile.theme),
  };

  const startedAt = nextStatus === 'not_started' ? null : (current.startedAt ?? now);
  const completedAt = nextStatus === 'completed' ? (current.completedAt ?? now) : null;

  return {
    schemaVersion: 2,
    status: nextStatus,
    paused: nextPaused,
    currentStepId: nextStepId,
    completedSteps: Array.from(completedSet),
    skippedSteps: Array.from(skippedSet),
    selectedPillars: nextPillars,
    profile: nextProfile,
    startedAt,
    completedAt,
    updatedAt: now,
  };
}

/** Safely deserialize a stored JSON object into a valid `OnboardingState`, falling back to defaults. */
export function normalizeStoredOnboardingState(raw: unknown, now = Date.now()): OnboardingState {
  const base = createDefaultOnboardingState(null, now);
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;
  const status: OnboardingStatus =
    obj.status === 'not_started' || obj.status === 'in_progress' || obj.status === 'completed'
      ? obj.status
      : 'not_started';
  const merged = mergeOnboardingState(
    base,
    {
      status,
      paused: typeof obj.paused === 'boolean' ? obj.paused : false,
      currentStepId: isOnboardingStepId(obj.currentStepId) ? obj.currentStepId : base.currentStepId,
      completedSteps: Array.isArray(obj.completedSteps) ? (obj.completedSteps as OnboardingStepId[]) : [],
      skippedSteps: Array.isArray(obj.skippedSteps) ? (obj.skippedSteps as OnboardingStepId[]) : [],
      selectedPillars: Array.isArray(obj.selectedPillars)
        ? (obj.selectedPillars as OnboardingPillar[])
        : base.selectedPillars,
      profile:
        obj.profile && typeof obj.profile === 'object'
          ? (obj.profile as Partial<UserPersonalizationProfile>)
          : undefined,
    },
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : now
  );
  return {
    ...merged,
    startedAt: typeof obj.startedAt === 'number' && Number.isFinite(obj.startedAt) ? obj.startedAt : merged.startedAt,
    completedAt:
      status === 'completed'
        ? typeof obj.completedAt === 'number' && Number.isFinite(obj.completedAt)
          ? obj.completedAt
          : merged.completedAt
        : null,
  };
}
