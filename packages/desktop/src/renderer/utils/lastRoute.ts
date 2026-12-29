/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Renderer last-route persistence for session restore on app restart.
 */

import { MAX_SPLIT_PANES, PRIMARY_SPLIT_PANE, type SplitSession } from '@/renderer/pages/conversation/splitViewStore';
import { parsePopoutQuery } from '@/renderer/pages/organization/popout/popoutCardCatalog';

export const LAST_ROUTE_STORAGE_KEY = 'aionui:last-route';
const LAST_SESSION_STORAGE_KEY = 'aionui:last-session';
const MAX_SESSION_LENGTH = 64 * 1024;

type RouteStorage = Pick<Storage, 'getItem' | 'setItem'>;
const ORG_VIEWS = ['life', 'home', 'chat', 'canvas', 'split', 'command_center'] as const;
type OrgView = (typeof ORG_VIEWS)[number];
export type StartupSession = {
  route: string;
  split: SplitSession;
  orgView?: OrgView;
  orgConversationId?: string;
};

const EXACT_RESTORABLE_PATHS = new Set([
  '/guid',
  '/organization',
  '/work-projects',
  '/runs',
  '/approvals',
  '/pipeline',
  '/costs',
  '/today',
  '/social-browser',
  '/email-routing',
  '/automation',
  '/org-health',
  '/assistants',
  '/scheduled',
]);

const PREFIX_RESTORABLE_PATTERNS = [
  /^\/conversation\/[^/?#]+$/,
  /^\/team\/[^/?#]+$/,
  /^\/pipeline\/[^/?#]+$/,
  /^\/scheduled\/[^/?#]+$/,
  /^\/settings(?:\/[^?#]*)?$/,
];

const getDefaultStorage = (): RouteStorage | undefined => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined;
  }
};

/** Returns true when a route string is safe and eligible to restore on app startup. */
export const isRestorableRoute = (route: string | null | undefined): route is string => {
  if (!route || typeof route !== 'string' || route.length > MAX_SESSION_LENGTH) return false;
  const trimmed = route.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) return false;
  const hashIndex = trimmed.indexOf('#');
  const hash = hashIndex < 0 ? '' : trimmed.slice(hashIndex);
  const pathAndSearch = hashIndex < 0 ? trimmed : trimmed.slice(0, hashIndex);
  const queryIndex = pathAndSearch.indexOf('?');
  const search = queryIndex < 0 ? '' : pathAndSearch.slice(queryIndex);
  if (parsePopoutQuery(search, hash).isPopout) return false;

  const pathname = trimmed.split(/[?#]/, 1)[0] || '/';
  if (pathname === '/' || pathname === '/login' || pathname === '/jarvis') return false;
  if (pathname === '/m' || pathname.startsWith('/m/') || pathname.startsWith('/test/')) return false;

  if (EXACT_RESTORABLE_PATHS.has(pathname)) return true;
  return PREFIX_RESTORABLE_PATTERNS.some((pattern) => pattern.test(pathname));
};

/** Read the persisted last route from storage, returning null when absent or invalid. */
export const loadLastRoute = (storage: RouteStorage | undefined = getDefaultStorage()): string | null => {
  if (!storage) return null;
  try {
    const raw = storage.getItem(LAST_ROUTE_STORAGE_KEY);
    return isRestorableRoute(raw) ? raw.trim() : null;
  } catch {
    return null;
  }
};

let hasAttemptedRestore = false;

/** Reset the single-shot startup guard (for unit tests only). */
export const resetLastRouteRestoreForTests = (): void => {
  hasAttemptedRestore = false;
};

export function saveStartupSession(session: StartupSession, storage = getDefaultStorage()): void {
  if (!isRestorableRoute(session.route)) return;
  try {
    const serialized = JSON.stringify(session);
    if (serialized.length <= MAX_SESSION_LENGTH) storage?.setItem(LAST_SESSION_STORAGE_KEY, serialized);
  } catch {
    // An unavailable store must not prevent the current session from working.
  }
}

const splitScope = (scope: unknown) => (scope === 'organization' || scope === 'workplace' ? scope : null);
const isId = (value: unknown): value is string => typeof value === 'string' && /^[\w.-]+$/.test(value);

function readSessionData(storage: RouteStorage | undefined): Partial<StartupSession> | null {
  try {
    const serialized = storage?.getItem(LAST_SESSION_STORAGE_KEY);
    return serialized && serialized.length <= MAX_SESSION_LENGTH
      ? (JSON.parse(serialized) as Partial<StartupSession> | null)
      : null;
  } catch {
    return null;
  }
}

export function restoredRouteId(route: string, kind: 'conversation' | 'team'): string | undefined {
  const id = route.split(/[?#]/, 1)[0].split('/')[2];
  if (route.startsWith(`/${kind}/`) && isId(id)) return id;
  return undefined;
}

export function readStartupSession(storage = getDefaultStorage()): StartupSession | null {
  try {
    const raw = readSessionData(storage);
    const route = isRestorableRoute(raw?.route) ? raw.route.trim() : loadLastRoute(storage);
    if (!isRestorableRoute(route)) return null;
    const split = raw?.split;
    const panes: SplitSession['panes'] = [];
    const seen = new Set<string>();
    for (const pane of Array.isArray(split?.panes) ? split.panes : []) {
      if (panes.length >= MAX_SPLIT_PANES - 1) break;
      const blank = pane?.status === 'empty';
      const id = blank ? pane.id : pane?.conversationId;
      if (!isId(id) || seen.has(id)) continue;
      if (blank && (!/^blank-\d+$/.test(id) || !Number.isSafeInteger(Number(id.slice(6)) + MAX_SPLIT_PANES))) continue;
      seen.add(id);
      panes.push({
        id,
        status: blank ? 'empty' : 'filled',
        conversationId: blank ? '' : id,
        scope: splitScope(pane.scope) ?? 'workplace',
        name: typeof pane.name === 'string' ? pane.name : undefined,
        projectId: isId(pane.projectId) ? pane.projectId : undefined,
      });
    }
    const pin = split?.pinnedPrimary;
    const pinScope = splitScope(pin?.scope);
    return {
      route,
      split: {
        panes,
        pinnedPrimary:
          pin && pinScope && isId(pin.conversationId)
            ? {
                scope: pinScope,
                conversationId: pin.conversationId,
                name: typeof pin.name === 'string' ? pin.name : undefined,
              }
            : null,
        siderScope: splitScope(split?.siderScope),
        focusedPane: isId(split?.focusedPane) ? split.focusedPane : null,
      },
      orgView: raw?.orgView && ORG_VIEWS.includes(raw.orgView) ? raw.orgView : undefined,
      orgConversationId: isId(raw?.orgConversationId) ? raw.orgConversationId : undefined,
    };
  } catch {
    return null;
  }
}

/** Drop unavailable panes and promote a surviving chat if the primary disappeared. */
export function reconcileStartupSession(
  session: StartupSession,
  workplaceIds: ReadonlySet<string>,
  organizationIds: ReadonlySet<string>,
  teamExists: boolean
): StartupSession {
  let { route, orgView, orgConversationId } = session;
  let { pinnedPrimary, focusedPane } = session.split;
  const exists = (pane: { conversationId: string; scope?: 'workplace' | 'organization' }) =>
    (pane.scope === 'organization' ? organizationIds : workplaceIds).has(pane.conversationId);
  let panes = session.split.panes.filter((pane) => pane.status === 'empty' || exists(pane));
  const missingPinnedPrimary = pinnedPrimary !== null && !exists(pinnedPrimary);
  if (missingPinnedPrimary) pinnedPrimary = null;
  const workplaceId = restoredRouteId(route, 'conversation');
  const orgRoute = route.split(/[?#]/, 1)[0] === '/organization';
  const missingOrgChat =
    orgRoute &&
    (orgView === 'chat' || orgView === 'split') &&
    orgConversationId &&
    !organizationIds.has(orgConversationId);
  if (
    (route.startsWith('/conversation/') && (!workplaceId || !workplaceIds.has(workplaceId))) ||
    !teamExists ||
    missingOrgChat ||
    missingPinnedPrimary ||
    (pinnedPrimary && panes.length === 0)
  ) {
    const promoted = pinnedPrimary ?? panes.find((pane) => pane.status !== 'empty');
    if (promoted?.scope === 'organization') {
      route = '/organization';
      orgView = 'chat';
      orgConversationId = promoted.conversationId;
    } else {
      route = promoted ? `/conversation/${promoted.conversationId}` : '/guid';
      orgConversationId = undefined;
    }
    pinnedPrimary = null;
    panes = promoted ? panes.filter((pane) => pane.conversationId !== promoted.conversationId) : [];
    if (focusedPane === promoted?.conversationId) focusedPane = PRIMARY_SPLIT_PANE;
  }
  if (!panes.some((pane) => pane.id === focusedPane)) focusedPane = panes.length ? PRIMARY_SPLIT_PANE : null;
  return { route, orgView, orgConversationId, split: { ...session.split, panes, pinnedPrimary, focusedPane } };
}

/** A default startup route can only consume the snapshot once per renderer boot. */
export function consumeStartupSession(currentRoute: string, storage = getDefaultStorage()): StartupSession | null {
  if (hasAttemptedRestore) return null;
  hasAttemptedRestore = true;
  if (currentRoute !== '/' && currentRoute !== '/guid') return null;
  return readStartupSession(storage);
}
