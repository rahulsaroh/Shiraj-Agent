/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { getLifeWidgetDefaultTitle, VALID_LIFE_WIDGET_IDS, type LifeWidgetId } from '@/common/lifeos/lifeLayoutRules';
import type { OrgCardWindowKey } from '@/common/lifeos/orgCardWindowTypes';

export type OrgPopoutCardDescriptor = {
  cardKey: OrgCardWindowKey;
  route: string;
  titleKey: string;
  defaultTitle: string;
  defaultWidth: number;
  defaultHeight: number;
  /** Optional widget ID when popping out a single section from Life. */
  lifeWidgetId?: LifeWidgetId;
  /** Inline route in the main window when user chooses "Open inline" or "Dock back". */
  inlineRoute: string;
  /** Optional OrgViewMode to activate in the main window on inline open / dock back. */
  inlineOrgViewMode?: 'life' | 'home' | 'canvas' | 'command_center';
};

export type ParsedPopoutQuery = {
  isPopout: boolean;
  cardKey: string | null;
  widgetId: LifeWidgetId | null;
  viewMode: 'life' | 'home' | 'canvas' | 'command_center' | null;
};

const STATIC_POPOUT_CARDS: Record<string, OrgPopoutCardDescriptor> = {
  life: {
    cardKey: 'life',
    route: '/organization?view=life',
    titleKey: 'ecosystem.lifeCard.title',
    defaultTitle: 'Life',
    defaultWidth: 1280,
    defaultHeight: 840,
    inlineRoute: '/organization',
    inlineOrgViewMode: 'life',
  },
  home: {
    cardKey: 'home',
    route: '/organization?view=home',
    titleKey: 'team.organization.home.title',
    defaultTitle: 'Home',
    defaultWidth: 1200,
    defaultHeight: 800,
    inlineRoute: '/organization',
    inlineOrgViewMode: 'home',
  },
  planner: {
    cardKey: 'planner',
    route: '/organization?tab=planner',
    titleKey: 'ecosystem.nav.planner2027',
    defaultTitle: 'Planner 2027',
    defaultWidth: 1180,
    defaultHeight: 800,
    lifeWidgetId: 'planner_today',
    inlineRoute: '/organization?tab=planner',
    inlineOrgViewMode: 'life',
  },
  digest: {
    cardKey: 'digest',
    route: '/today',
    titleKey: 'today.navTitle',
    defaultTitle: 'Today — Morning Digest',
    defaultWidth: 1120,
    defaultHeight: 780,
    inlineRoute: '/today',
  },
  health: {
    cardKey: 'health',
    route: '/org-health',
    titleKey: 'team.organization.healthNavTitle',
    defaultTitle: 'Organization Health',
    defaultWidth: 1120,
    defaultHeight: 780,
    inlineRoute: '/org-health',
  },
  automation: {
    cardKey: 'automation',
    route: '/automation',
    titleKey: 'team.organization.automation',
    defaultTitle: 'Automation',
    defaultWidth: 1160,
    defaultHeight: 780,
    inlineRoute: '/automation',
  },
  email_routing: {
    cardKey: 'email_routing',
    route: '/email-routing',
    titleKey: 'team.organization.emailRouting',
    defaultTitle: 'Email Routing',
    defaultWidth: 1320,
    defaultHeight: 840,
    inlineRoute: '/email-routing',
  },
  costs: {
    cardKey: 'costs',
    route: '/costs',
    titleKey: 'costs.navTitle',
    defaultTitle: 'Costs & Budgets',
    defaultWidth: 1120,
    defaultHeight: 780,
    inlineRoute: '/costs',
  },
  command_center: {
    cardKey: 'command_center',
    route: '/organization?view=command_center',
    titleKey: 'org.popout.commandCenter',
    defaultTitle: 'Command Center',
    defaultWidth: 1240,
    defaultHeight: 820,
    inlineRoute: '/organization',
    inlineOrgViewMode: 'command_center',
  },
  canvas: {
    cardKey: 'canvas',
    route: '/organization?view=canvas',
    titleKey: 'team.organization.canvas',
    defaultTitle: 'Organization Canvas',
    defaultWidth: 1280,
    defaultHeight: 840,
    inlineRoute: '/organization',
    inlineOrgViewMode: 'canvas',
  },
  connected_accounts: {
    cardKey: 'connected_accounts',
    route: '/settings/tools?tab=accounts',
    titleKey: 'org.popout.connectedAccounts',
    defaultTitle: 'Connected Accounts',
    defaultWidth: 1120,
    defaultHeight: 780,
    inlineRoute: '/settings/tools?tab=accounts',
  },
  social_browser: {
    cardKey: 'social_browser',
    route: '/social-browser',
    titleKey: 'org.popout.socialBrowser',
    defaultTitle: 'Social Browser',
    defaultWidth: 1280,
    defaultHeight: 840,
    inlineRoute: '/social-browser',
  },
  jarvis: {
    cardKey: 'jarvis',
    route: '/jarvis',
    titleKey: 'conversation.chat.jarvis.mode',
    defaultTitle: 'Jarvis',
    defaultWidth: 1080,
    defaultHeight: 760,
    inlineRoute: '/jarvis',
  },
  approvals: {
    cardKey: 'approvals',
    route: '/approvals',
    titleKey: 'today.approvalsInbox',
    defaultTitle: 'Approvals',
    defaultWidth: 1080,
    defaultHeight: 760,
    inlineRoute: '/approvals',
  },
};

const LIFE_WIDGET_KEY_PREFIX = 'life_';

export function buildLifeWidgetCardKey(widgetId: LifeWidgetId): string {
  return `${LIFE_WIDGET_KEY_PREFIX}${widgetId}`;
}

export function extractLifeWidgetIdFromCardKey(cardKey: string | null | undefined): LifeWidgetId | null {
  if (!cardKey || !cardKey.startsWith(LIFE_WIDGET_KEY_PREFIX)) return null;
  const candidate = cardKey.slice(LIFE_WIDGET_KEY_PREFIX.length) as LifeWidgetId;
  return VALID_LIFE_WIDGET_IDS.has(candidate) ? candidate : null;
}

export function resolvePopoutCardDescriptor(cardKey: string, fallbackTitle?: string): OrgPopoutCardDescriptor {
  const staticEntry = STATIC_POPOUT_CARDS[cardKey];
  if (staticEntry) {
    return fallbackTitle ? { ...staticEntry, defaultTitle: fallbackTitle } : staticEntry;
  }
  const widgetId = extractLifeWidgetIdFromCardKey(cardKey);
  if (widgetId) {
    const title = fallbackTitle || getLifeWidgetDefaultTitle(widgetId);
    return {
      cardKey,
      route: `/organization?view=life&widget=${encodeURIComponent(widgetId)}`,
      titleKey: 'ecosystem.lifeCard.title',
      defaultTitle: title,
      defaultWidth: 1180,
      defaultHeight: 800,
      lifeWidgetId: widgetId,
      inlineRoute: `/organization?view=life&widget=${encodeURIComponent(widgetId)}`,
      inlineOrgViewMode: 'life',
    };
  }
  return {
    cardKey,
    route: '/organization?view=life',
    titleKey: 'org.popout.title',
    defaultTitle: fallbackTitle || cardKey,
    defaultWidth: 1180,
    defaultHeight: 800,
    inlineRoute: '/organization',
    inlineOrgViewMode: 'life',
  };
}

/**
 * Parse pop-out query parameters from React Router `location.search` (with hash fallback).
 */
export function parsePopoutQuery(search: string, hash = ''): ParsedPopoutQuery {
  let rawQuery = search || '';
  if (!rawQuery && hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) rawQuery = hash.slice(qIdx);
  }
  const params = new URLSearchParams(rawQuery);
  const popoutFlag = params.get('popout');
  const isPopout = popoutFlag === '1' || popoutFlag === 'true';
  const cardKey = params.get('cardKey') || null;
  const widgetParam = params.get('widget');
  const widgetId: LifeWidgetId | null =
    widgetParam && VALID_LIFE_WIDGET_IDS.has(widgetParam as LifeWidgetId)
      ? (widgetParam as LifeWidgetId)
      : extractLifeWidgetIdFromCardKey(cardKey);

  const viewParam = params.get('view');
  const viewMode =
    viewParam === 'life' || viewParam === 'home' || viewParam === 'canvas' || viewParam === 'command_center'
      ? viewParam
      : null;

  return { isPopout, cardKey, widgetId, viewMode };
}
