/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type OrgCardWindowMode = 'popup' | 'fullscreen' | 'minimized';

export type KnownOrgCardWindowKey =
  | 'life'
  | 'home'
  | 'planner'
  | 'jarvis'
  | 'automation'
  | 'email_routing'
  | 'canvas'
  | 'command_center'
  | 'digest'
  | 'costs'
  | 'health'
  | 'social_browser'
  | 'approvals'
  | 'connected_accounts';

export type OrgCardWindowKey = KnownOrgCardWindowKey | (string & {});

export type OpenOrgCardWindowInput = {
  cardKey: OrgCardWindowKey;
  route: string;
  title?: string;
  mode?: OrgCardWindowMode;
  width?: number;
  height?: number;
};

export type OrgCardWindowAction =
  | 'minimize'
  | 'maximize'
  | 'restore'
  | 'fullscreen'
  | 'exit_fullscreen'
  | 'toggle_fullscreen'
  | 'toggle_always_on_top'
  | 'focus'
  | 'close'
  | 'dock_to_main';

export type OrgCardWindowBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type OrgCardWindowInfo = {
  cardKey: string;
  route: string;
  title: string;
  isMinimized: boolean;
  isMaximized: boolean;
  isFullScreen: boolean;
  isAlwaysOnTop: boolean;
  isFocused: boolean;
  bounds: OrgCardWindowBounds;
};

export type OrgCardWindowStateEvent = {
  type: 'opened' | 'updated' | 'closed' | 'docked_to_main';
  cardKey: string;
  window: OrgCardWindowInfo | null;
  route?: string;
  windows: OrgCardWindowInfo[];
};

export type OrgCardWindowDockNavigatePayload = {
  cardKey: string;
  route: string;
};

export type OrgCardWindowIpcResult<T> = { success: true; data: T } | { success: false; error: string };

export const ORG_CARD_WINDOW_CHANNELS = {
  OPEN: 'orgCardWindow:open',
  ACTION: 'orgCardWindow:action',
  LIST: 'orgCardWindow:list',
  GET: 'orgCardWindow:get',
  STATE_CHANGED: 'orgCardWindow:stateChanged',
  DOCK_NAVIGATE: 'orgCardWindow:dockNavigate',
} as const;

export const ALLOWED_ORG_CARD_ROUTES = [
  '/organization',
  '/today',
  '/org-health',
  '/automation',
  '/email-routing',
  '/costs',
  '/social-browser',
  '/approvals',
  '/settings/tools',
  '/jarvis',
] as const;

export type AllowedOrgCardRoutePath = (typeof ALLOWED_ORG_CARD_ROUTES)[number];

const ALLOWED_ROUTE_SET: ReadonlySet<string> = new Set<string>(ALLOWED_ORG_CARD_ROUTES);
const CARD_KEY_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const QUERY_KEY_RE = /^[a-zA-Z0-9_-]{1,40}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const FORBIDDEN_SCHEME_RE = /(?:^|[\s#])(?:[a-z][a-z0-9+.-]*:)/i;
const TRAVERSAL_RE = /(?:^|\/)\.\.(?:\/|$)|%2e%2e|%2f|%5c/i;

export type RouteValidationResult =
  | { ok: true; normalizedRoute: string; pathname: AllowedOrgCardRoutePath }
  | { ok: false; error: string };

/**
 * Validate and normalize a pop-out card key.
 * Only alphanumeric, underscore, and hyphen characters (1–64 chars) are permitted.
 */
export function normalizeOrgCardWindowKey(rawKey: string): string | null {
  if (typeof rawKey !== 'string') return null;
  const trimmed = rawKey.trim();
  if (!CARD_KEY_RE.test(trimmed)) return null;
  return trimmed;
}

/**
 * Strict internal hash-route allowlist validator for pop-out Organization card windows.
 * Rejects external URLs, protocol schemes (javascript:, data:, file:, http:, https:),
 * backslashes, double slashes, control characters, and path traversal sequences.
 */
export function validateOrgCardRoute(rawRoute: string): RouteValidationResult {
  if (typeof rawRoute !== 'string') {
    return { ok: false, error: 'Route must be a string.' };
  }
  const trimmed = rawRoute.trim();
  if (!trimmed || trimmed.length > 512) {
    return { ok: false, error: 'Route is empty or exceeds maximum length.' };
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return { ok: false, error: 'Route contains forbidden control characters.' };
  }
  if (trimmed.includes('\\')) {
    return { ok: false, error: 'Route contains forbidden backslash characters.' };
  }

  const withoutHash = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (!withoutHash.startsWith('/') || withoutHash.startsWith('//')) {
    return { ok: false, error: 'Route must be an internal path starting with "/".' };
  }
  if (FORBIDDEN_SCHEME_RE.test(withoutHash) || withoutHash.includes('://')) {
    return { ok: false, error: 'External URLs and URI schemes are not allowed.' };
  }
  if (TRAVERSAL_RE.test(withoutHash)) {
    return { ok: false, error: 'Path traversal sequences are not allowed.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(`https://aionui.local${withoutHash}`);
  } catch {
    return { ok: false, error: 'Route is not a valid internal path.' };
  }

  if (parsed.origin !== 'https://aionui.local' || parsed.hash) {
    return { ok: false, error: 'Invalid internal route origin or nested hash.' };
  }

  const normalizedPathname =
    parsed.pathname.length > 1 && parsed.pathname.endsWith('/') ? parsed.pathname.slice(0, -1) : parsed.pathname;

  if (!ALLOWED_ROUTE_SET.has(normalizedPathname)) {
    return { ok: false, error: `Route "${normalizedPathname}" is not in the pop-out card allowlist.` };
  }

  const safeParams = new URLSearchParams();
  for (const [k, v] of parsed.searchParams.entries()) {
    if (k === 'popout' || k === 'cardKey') continue;
    if (!QUERY_KEY_RE.test(k)) {
      return { ok: false, error: `Invalid query parameter key "${k}".` };
    }
    const trimmedVal = v.trim();
    if (
      v.length > 160 ||
      CONTROL_CHAR_RE.test(v) ||
      v.includes('<') ||
      v.includes('>') ||
      FORBIDDEN_SCHEME_RE.test(trimmedVal) ||
      trimmedVal.includes('://')
    ) {
      return { ok: false, error: `Invalid query parameter value for "${k}".` };
    }
    safeParams.append(k, v);
  }

  const queryString = safeParams.toString();
  const normalizedRoute = queryString ? `${normalizedPathname}?${queryString}` : normalizedPathname;
  return {
    ok: true,
    normalizedRoute,
    pathname: normalizedPathname as AllowedOrgCardRoutePath,
  };
}

/**
 * Build the pop-out hash route loaded inside a dedicated card `BrowserWindow`,
 * appending `?popout=1&cardKey=<cardKey>` while preserving allowlisted query params.
 */
export function buildOrgCardPopoutHash(
  rawRoute: string,
  rawCardKey: string
): { ok: true; hashRoute: string; normalizedRoute: string; cardKey: string } | { ok: false; error: string } {
  const cardKey = normalizeOrgCardWindowKey(rawCardKey);
  if (!cardKey) {
    return { ok: false, error: 'Invalid cardKey.' };
  }
  const routeCheck = validateOrgCardRoute(rawRoute);
  if ('error' in routeCheck) {
    return { ok: false, error: routeCheck.error };
  }

  const parsed = new URL(`https://aionui.local${routeCheck.normalizedRoute}`);
  parsed.searchParams.set('popout', '1');
  parsed.searchParams.set('cardKey', cardKey);

  return {
    ok: true,
    hashRoute: `${parsed.pathname}?${parsed.searchParams.toString()}`,
    normalizedRoute: routeCheck.normalizedRoute,
    cardKey,
  };
}
