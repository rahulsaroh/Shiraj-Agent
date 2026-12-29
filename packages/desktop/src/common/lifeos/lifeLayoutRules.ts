/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type LifeWidgetId =
  | 'health_readiness'
  | 'planner_today'
  | 'goals_milestones'
  | 'youtube_social'
  | 'departments_projects'
  | 'scheduled_tasks'
  | 'briefing_approvals'
  | 'apps_freelance'
  | 'daily_inbox_digest'
  | 'org_ops_health'
  | 'connectors_sync';

export type LifeFocusFilter = 'summary' | 'all' | 'health' | 'plans' | 'social' | 'org';

export type LifeTimeframe = '7d' | '30d' | '90d' | '2027';

export type LifeWidgetSpan = 'half' | 'full';

export type LifeWidgetDensity = 'compact' | 'expanded' | 'collapsed';

export type LifeLayoutPresetId = 'default' | 'morning_focus' | 'creator_studio' | 'executive_org';

export type LifeWidgetPlacement = {
  id: LifeWidgetId;
  visible: boolean;
  span: LifeWidgetSpan;
  density: LifeWidgetDensity;
  /** Optional custom 12-column grid span (3–12) set via interactive widget resizing. */
  colSpan?: number;
  /** Optional custom body height in pixels (220–1400) set via vertical widget resizing. */
  heightPx?: number;
};

export type LifeLayoutConfig = {
  schemaVersion: 1;
  widgets: LifeWidgetPlacement[];
  summaryStripVisible: boolean;
  focusFilter: LifeFocusFilter;
  timeframe: LifeTimeframe;
  updatedAt: number;
  updatedBy: 'user' | 'agent';
};

export type SidebarCardId =
  | 'life'
  | 'home'
  | 'planner'
  | 'jarvis'
  | 'automation'
  | 'email_routing'
  | 'canvas'
  | 'digest'
  | 'costs'
  | 'health';

export type SidebarCardPlacement = {
  id: SidebarCardId;
  visible: boolean;
};

export type SidebarCardsConfig = {
  schemaVersion: 1;
  cards: SidebarCardPlacement[];
  moreViewsExpanded: boolean;
  updatedAt: number;
  updatedBy: 'user' | 'agent';
};

export type LifeWidgetMeta = {
  id: LifeWidgetId;
  defaultTitle: string;
  focusGroup: Exclude<LifeFocusFilter, 'all' | 'summary'>;
  defaultSpan: LifeWidgetSpan;
  defaultDensity: LifeWidgetDensity;
  /** Aliases matched by natural-language / agent layout commands. */
  aliases: readonly string[];
  /** Legacy `?tab=` value that maps to this widget. */
  legacyTab?: string;
};

export const LIFE_LAYOUT_STORAGE_KEY = 'aionui:org-life-layout-v1';
export const LIFE_LAYOUT_UNDO_STORAGE_KEY = 'aionui:org-life-layout-undo-v1';
export const SIDEBAR_CARDS_STORAGE_KEY = 'aionui:org-sidebar-cards-v1';
export const DOCKED_CHAT_PREFS_STORAGE_KEY = 'aionui:org-docked-chat-prefs-v1';

export const LIFE_WIDGET_CATALOG: readonly LifeWidgetMeta[] = [
  {
    id: 'health_readiness',
    defaultTitle: 'Health & Readiness',
    focusGroup: 'health',
    defaultSpan: 'full',
    defaultDensity: 'expanded',
    aliases: ['health', 'readiness', 'fitness', 'workout', 'workouts', 'gym', 'mood', 'sleep', 'steps', 'life_health'],
    legacyTab: 'life',
  },
  {
    id: 'planner_today',
    defaultTitle: 'Planners & Habits',
    focusGroup: 'plans',
    defaultSpan: 'half',
    defaultDensity: 'expanded',
    aliases: ['planner', 'planners', 'habits', 'today', 'schedule', 'planner_2027', 'home_planner', 'mountain_habits'],
    legacyTab: 'planner',
  },
  {
    id: 'goals_milestones',
    defaultTitle: 'Goals & Milestones',
    focusGroup: 'plans',
    defaultSpan: 'half',
    defaultDensity: 'expanded',
    aliases: ['goals', 'goal', 'milestones', 'okrs', 'targets'],
  },
  {
    id: 'youtube_social',
    defaultTitle: 'YouTube & Social Channels',
    focusGroup: 'social',
    defaultSpan: 'half',
    defaultDensity: 'expanded',
    aliases: ['youtube', 'yt', 'social', 'instagram', 'ig', 'channels', 'growth', 'content'],
    legacyTab: 'growth',
  },
  {
    id: 'departments_projects',
    defaultTitle: 'Departments & Projects',
    focusGroup: 'org',
    defaultSpan: 'full',
    defaultDensity: 'expanded',
    aliases: ['departments', 'department', 'projects', 'project', 'org', 'teams', 'pins', 'active'],
  },
  {
    id: 'scheduled_tasks',
    defaultTitle: 'Scheduled Tasks',
    focusGroup: 'org',
    defaultSpan: 'full',
    defaultDensity: 'expanded',
    aliases: [
      'scheduled_tasks',
      'scheduled_task',
      'scheduled',
      'schedules',
      'cron',
      'crons',
      'cron_jobs',
      'recurring_tasks',
    ],
    legacyTab: 'scheduled',
  },
  {
    id: 'briefing_approvals',
    defaultTitle: 'Morning Briefing & Approvals',
    focusGroup: 'plans',
    defaultSpan: 'half',
    defaultDensity: 'compact',
    aliases: ['briefing', 'morning', 'approvals', 'overnight', 'digest', 'morning_briefing'],
    legacyTab: 'briefing',
  },
  {
    id: 'apps_freelance',
    defaultTitle: 'Apps, Web & Freelance',
    focusGroup: 'org',
    defaultSpan: 'half',
    defaultDensity: 'compact',
    aliases: ['apps', 'app', 'web', 'freelance', 'crm', 'proposals', 'launch'],
    legacyTab: 'apps',
  },
  {
    id: 'daily_inbox_digest',
    defaultTitle: 'Daily Notifications & Triage',
    focusGroup: 'social',
    defaultSpan: 'half',
    defaultDensity: 'compact',
    aliases: ['inbox', 'notifications', 'triage', 'mail', 'whatsapp', 'facebook', 'personal_digest', 'messages'],
    legacyTab: 'inbox',
  },
  {
    id: 'org_ops_health',
    defaultTitle: 'System Health, Automation & Costs',
    focusGroup: 'org',
    defaultSpan: 'half',
    defaultDensity: 'compact',
    aliases: ['ops', 'system_health', 'automation', 'costs', 'budget', 'budgets', 'telemetry', 'org_health'],
  },
  {
    id: 'connectors_sync',
    defaultTitle: 'Connected Apps & Devices',
    focusGroup: 'health',
    defaultSpan: 'full',
    defaultDensity: 'collapsed',
    aliases: ['connectors', 'sync', 'devices', 'sheets', 'wearos', 'connected_apps', 'social_browser'],
    legacyTab: 'sync',
  },
] as const;

export const VALID_LIFE_WIDGET_IDS: ReadonlySet<LifeWidgetId> = new Set(LIFE_WIDGET_CATALOG.map((w) => w.id));

export const DEFAULT_SIDEBAR_CARD_ORDER: readonly SidebarCardId[] = [
  'life',
  'canvas',
  'jarvis',
  'automation',
  'email_routing',
  'costs',
  'health',
  'digest',
  'planner',
  'home',
] as const;

export const VALID_SIDEBAR_CARD_IDS: ReadonlySet<SidebarCardId> = new Set(DEFAULT_SIDEBAR_CARD_ORDER);

const SIDEBAR_CARD_ALIASES: Record<SidebarCardId, readonly string[]> = {
  life: ['life', 'life_card', 'ecosystem', '2027_os'],
  canvas: ['canvas', 'org_chart', 'chart', 'network'],
  jarvis: ['jarvis', 'voice'],
  automation: ['automation', 'automations', 'cron', 'jobs'],
  email_routing: ['email_routing', 'email', 'emails', 'mail', 'mailcraft', 'routing'],
  costs: ['costs', 'cost', 'budget', 'budgets'],
  health: ['health', 'org_health', 'system_health'],
  digest: ['digest', 'today', 'morning_digest'],
  planner: ['planner', 'planner_2027', 'home_planner'],
  home: ['home', 'org_home'],
};

/** Maps a legacy `?tab=<tab>` query value to its corresponding Life widget. */
export function resolveLegacyTabToWidgetId(tab: string | null | undefined): LifeWidgetId | null {
  if (!tab) return null;
  const norm = tab.trim().toLowerCase();
  if (norm === 'briefing') return 'briefing_approvals';
  if (norm === 'planner') return 'planner_today';
  if (norm === 'growth') return 'youtube_social';
  if (norm === 'apps') return 'apps_freelance';
  if (norm === 'freelance') return 'apps_freelance';
  if (norm === 'life') return 'health_readiness';
  if (norm === 'sync') return 'connectors_sync';
  if (norm === 'goals') return 'goals_milestones';
  if (norm === 'departments') return 'departments_projects';
  if (norm === 'scheduled' || norm === 'cron' || norm === 'schedules') return 'scheduled_tasks';
  if (norm === 'inbox') return 'daily_inbox_digest';
  if (norm === 'ops' || norm === 'health') return 'org_ops_health';
  return null;
}

/** Resolve a canonical widget ID from an exact ID, title, or alias. */
export function resolveLifeWidgetId(input: string): LifeWidgetId | null {
  const norm = input
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!norm) return null;
  if (VALID_LIFE_WIDGET_IDS.has(norm as LifeWidgetId)) {
    return norm as LifeWidgetId;
  }
  const plain = input.trim().toLowerCase();
  for (const meta of LIFE_WIDGET_CATALOG) {
    if (meta.defaultTitle.toLowerCase() === plain) return meta.id;
    if (meta.aliases.some((alias) => alias === norm || alias === plain)) return meta.id;
  }
  // Substring fallback only when unambiguous
  const matches = LIFE_WIDGET_CATALOG.filter(
    (meta) =>
      meta.defaultTitle.toLowerCase().includes(plain) ||
      meta.aliases.some((alias) => alias.includes(norm) || norm.includes(alias))
  );
  if (matches.length === 1) return matches[0].id;
  return null;
}

/** Resolve a canonical sidebar card ID from an exact ID or alias. */
export function resolveSidebarCardId(input: string): SidebarCardId | null {
  const norm = input
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!norm) return null;
  if (VALID_SIDEBAR_CARD_IDS.has(norm as SidebarCardId)) {
    return norm as SidebarCardId;
  }
  for (const [id, aliases] of Object.entries(SIDEBAR_CARD_ALIASES) as Array<[SidebarCardId, readonly string[]]>) {
    if (aliases.includes(norm)) return id;
  }
  return null;
}

/** Create the canonical default Life screen layout. */
export function createDefaultLifeLayout(now = Date.now()): LifeLayoutConfig {
  return {
    schemaVersion: 1,
    widgets: LIFE_WIDGET_CATALOG.map((meta) => ({
      id: meta.id,
      visible: true,
      span: meta.defaultSpan,
      density: meta.defaultDensity,
    })),
    summaryStripVisible: false,
    focusFilter: 'all',
    timeframe: '30d',
    updatedAt: now,
    updatedBy: 'user',
  };
}

/** Build a built-in layout preset while preserving every registered widget. */
export function buildLifeLayoutPreset(preset: LifeLayoutPresetId, now = Date.now()): LifeLayoutConfig {
  const base = createDefaultLifeLayout(now);
  if (preset === 'default') return base;

  const orderByPreset: Record<Exclude<LifeLayoutPresetId, 'default'>, LifeWidgetId[]> = {
    morning_focus: [
      'briefing_approvals',
      'health_readiness',
      'planner_today',
      'scheduled_tasks',
      'goals_milestones',
      'daily_inbox_digest',
      'departments_projects',
      'youtube_social',
      'apps_freelance',
      'org_ops_health',
      'connectors_sync',
    ],
    creator_studio: [
      'youtube_social',
      'scheduled_tasks',
      'daily_inbox_digest',
      'planner_today',
      'goals_milestones',
      'apps_freelance',
      'health_readiness',
      'departments_projects',
      'briefing_approvals',
      'org_ops_health',
      'connectors_sync',
    ],
    executive_org: [
      'departments_projects',
      'scheduled_tasks',
      'goals_milestones',
      'briefing_approvals',
      'org_ops_health',
      'apps_freelance',
      'planner_today',
      'daily_inbox_digest',
      'youtube_social',
      'health_readiness',
      'connectors_sync',
    ],
  };

  const expandedTopCount = 4;
  const order = orderByPreset[preset];
  const catalogMap = new Map(LIFE_WIDGET_CATALOG.map((m) => [m.id, m]));
  return {
    ...base,
    widgets: order.map((id, idx) => {
      const meta = catalogMap.get(id)!;
      return {
        id,
        visible: true,
        span: idx === 0 && id === 'departments_projects' ? 'full' : meta.defaultSpan,
        density: idx < expandedTopCount ? 'expanded' : 'collapsed',
      };
    }),
    updatedAt: now,
  };
}

/** Reconcile a persisted Life layout against the current widget catalog. */
export function reconcileLifeLayout(raw: Partial<LifeLayoutConfig> | null | undefined): LifeLayoutConfig {
  const fallback = createDefaultLifeLayout();
  if (!raw || typeof raw !== 'object') return fallback;

  const catalogMap = new Map(LIFE_WIDGET_CATALOG.map((m) => [m.id, m]));
  const seen = new Set<LifeWidgetId>();
  const validWidgets: LifeWidgetPlacement[] = [];

  if (Array.isArray(raw.widgets)) {
    for (const item of raw.widgets) {
      if (!item || typeof item !== 'object') continue;
      if (!VALID_LIFE_WIDGET_IDS.has(item.id) || seen.has(item.id)) continue;
      seen.add(item.id);
      const meta = catalogMap.get(item.id)!;
      const placement: LifeWidgetPlacement = {
        id: item.id,
        visible: typeof item.visible === 'boolean' ? item.visible : true,
        span: item.span === 'full' || item.span === 'half' ? item.span : meta.defaultSpan,
        density:
          item.density === 'compact' || item.density === 'expanded' || item.density === 'collapsed'
            ? item.density
            : meta.defaultDensity,
      };
      if (typeof item.colSpan === 'number' && Number.isFinite(item.colSpan)) {
        placement.colSpan = Math.max(3, Math.min(12, Math.round(item.colSpan)));
      }
      if (typeof item.heightPx === 'number' && Number.isFinite(item.heightPx)) {
        placement.heightPx = Math.max(220, Math.min(1400, Math.round(item.heightPx)));
      }
      validWidgets.push(placement);
    }
  }

  for (const meta of LIFE_WIDGET_CATALOG) {
    if (!seen.has(meta.id)) {
      validWidgets.push({
        id: meta.id,
        visible: true,
        span: meta.defaultSpan,
        density: meta.defaultDensity,
      });
    }
  }

  const validFocus: readonly LifeFocusFilter[] = ['summary', 'all', 'health', 'plans', 'social', 'org'];
  const validTimeframes: readonly LifeTimeframe[] = ['7d', '30d', '90d', '2027'];

  return {
    schemaVersion: 1,
    widgets: validWidgets,
    summaryStripVisible: typeof raw.summaryStripVisible === 'boolean' ? raw.summaryStripVisible : false,
    focusFilter: validFocus.includes(raw.focusFilter as LifeFocusFilter) ? (raw.focusFilter as LifeFocusFilter) : 'all',
    timeframe: validTimeframes.includes(raw.timeframe as LifeTimeframe) ? (raw.timeframe as LifeTimeframe) : '30d',
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : fallback.updatedAt,
    updatedBy: raw.updatedBy === 'agent' ? 'agent' : 'user',
  };
}

/** Create the default Organization sidebar card ordering (primary Life card + compact secondary views). */
export function createDefaultSidebarCards(now = Date.now()): SidebarCardsConfig {
  return {
    schemaVersion: 1,
    cards: DEFAULT_SIDEBAR_CARD_ORDER.map((id) => ({
      id,
      // Life is always primary; legacy duplicates (home, planner, digest) default hidden in the secondary strip
      // since they are unified inside Life, while still toggleable back on at any time.
      visible: id !== 'home' && id !== 'planner' && id !== 'digest',
    })),
    moreViewsExpanded: false,
    updatedAt: now,
    updatedBy: 'user',
  };
}

/** Reconcile persisted sidebar card preferences while enforcing that `life` always stays visible. */
export function reconcileSidebarCards(raw: Partial<SidebarCardsConfig> | null | undefined): SidebarCardsConfig {
  const fallback = createDefaultSidebarCards();
  if (!raw || typeof raw !== 'object') return fallback;

  const seen = new Set<SidebarCardId>();
  const cards: SidebarCardPlacement[] = [];

  if (Array.isArray(raw.cards)) {
    for (const entry of raw.cards) {
      if (!entry || typeof entry !== 'object') continue;
      if (!VALID_SIDEBAR_CARD_IDS.has(entry.id) || seen.has(entry.id)) continue;
      seen.add(entry.id);
      cards.push({
        id: entry.id,
        visible: entry.id === 'life' ? true : typeof entry.visible === 'boolean' ? entry.visible : true,
      });
    }
  }

  for (const defaultCard of fallback.cards) {
    if (!seen.has(defaultCard.id)) {
      cards.push({ ...defaultCard });
    }
  }

  return {
    schemaVersion: 1,
    cards,
    moreViewsExpanded: typeof raw.moreViewsExpanded === 'boolean' ? raw.moreViewsExpanded : false,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : fallback.updatedAt,
    updatedBy: raw.updatedBy === 'agent' ? 'agent' : 'user',
  };
}

/** Get the default human-readable title for a widget ID. */
export function getLifeWidgetDefaultTitle(id: LifeWidgetId): string {
  return LIFE_WIDGET_CATALOG.find((item) => item.id === id)?.defaultTitle ?? id;
}

/** Get the focus group (`health` | `plans` | `social` | `org`) a widget belongs to. */
export function getLifeWidgetFocusGroup(id: LifeWidgetId): Exclude<LifeFocusFilter, 'all' | 'summary'> | undefined {
  return LIFE_WIDGET_CATALOG.find((item) => item.id === id)?.focusGroup;
}

/** Single source of truth for whether a widget (or its summary KPI card) belongs to the active focus filter. */
export function matchesLifeFocusFilter(id: LifeWidgetId, focusFilter: LifeFocusFilter): boolean {
  if (focusFilter === 'all' || focusFilter === 'summary') return true;
  return getLifeWidgetFocusGroup(id) === focusFilter;
}
