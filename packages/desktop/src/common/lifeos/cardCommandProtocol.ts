/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  buildLifeLayoutPreset,
  createDefaultLifeLayout,
  createDefaultSidebarCards,
  getLifeWidgetDefaultTitle,
  LIFE_WIDGET_CATALOG,
  reconcileLifeLayout,
  reconcileSidebarCards,
  resolveLifeWidgetId,
  resolveSidebarCardId,
  type LifeFocusFilter,
  type LifeLayoutConfig,
  type LifeLayoutPresetId,
  type LifeTimeframe,
  type LifeWidgetDensity,
  type LifeWidgetId,
  type LifeWidgetSpan,
  type SidebarCardId,
  type SidebarCardsConfig,
} from './lifeLayoutRules';

export type OrgCardScreenId =
  | 'life'
  | 'home'
  | 'canvas'
  | 'command_center'
  | 'today'
  | 'health'
  | 'automation'
  | 'email_routing'
  | 'costs';

export type LifeDrilldownTarget =
  | { kind: 'department'; id: string; title?: string }
  | { kind: 'project'; departmentId: string; id: string; focusPanel?: string; title?: string }
  | { kind: 'goal'; id: string; title?: string }
  | { kind: 'widget'; id: LifeWidgetId; title?: string };

export type ActiveOrgCardContext = {
  cardId: OrgCardScreenId;
  cardTitle: string;
  routePath: string;
  drilldown?: {
    kind: 'department' | 'project' | 'goal' | 'widget';
    id: string;
    title: string;
  } | null;
  focusedWidgetId?: LifeWidgetId | null;
  lifeLayout?: {
    visibleWidgets: Array<{
      id: LifeWidgetId;
      title: string;
      order: number;
      span: LifeWidgetSpan;
      density: LifeWidgetDensity;
    }>;
    hiddenWidgets: Array<{ id: LifeWidgetId; title: string }>;
    focusFilter: LifeFocusFilter;
    timeframe: LifeTimeframe;
    summaryStripVisible: boolean;
  };
  sidebarCards?: Array<{ id: SidebarCardId; label: string; order: number; visible: boolean }>;
};

export type OrgCardLayoutCommand =
  | { op: 'move_before'; widgetId: string; targetWidgetId: string }
  | { op: 'move_after'; widgetId: string; targetWidgetId: string }
  | { op: 'move_to_index'; widgetId: string; index: number }
  | { op: 'set_visibility'; widgetId: string; visible: boolean }
  | { op: 'set_span'; widgetId: string; span: LifeWidgetSpan }
  | { op: 'resize_widget'; widgetId: string; colSpan?: number | null; heightPx?: number | null }
  | { op: 'set_density'; widgetId: string; density: LifeWidgetDensity }
  | { op: 'set_bulk_density'; keepExpanded: string[]; othersDensity: LifeWidgetDensity }
  | { op: 'apply_preset'; preset: LifeLayoutPresetId }
  | { op: 'set_focus_filter'; focusFilter: LifeFocusFilter }
  | { op: 'set_timeframe'; timeframe: LifeTimeframe }
  | { op: 'toggle_summary_strip'; visible: boolean }
  | { op: 'open_drilldown'; drilldown: LifeDrilldownTarget }
  | { op: 'close_drilldown' }
  | { op: 'undo' }
  | { op: 'reset' };

export type SidebarCardCommand =
  | { op: 'move_before'; cardId: string; targetCardId: string }
  | { op: 'move_after'; cardId: string; targetCardId: string }
  | { op: 'move_to_index'; cardId: string; index: number }
  | { op: 'set_visibility'; cardId: string; visible: boolean }
  | { op: 'toggle_more_views'; expanded: boolean }
  | { op: 'reset' };

export type LayoutCommandReceipt = {
  id: string;
  target: 'life' | 'sidebar';
  summary: string;
  affectedIds: string[];
  drilldownAction?: { type: 'open'; drilldown: LifeDrilldownTarget } | { type: 'close' } | null;
  undoable: boolean;
  timestamp: number;
  actor: 'user' | 'agent';
};

export type ApplyLifeLayoutResult = {
  ok: boolean;
  layout: LifeLayoutConfig;
  summary: string;
  error?: string;
  affectedWidgetIds: LifeWidgetId[];
  drilldownAction?: { type: 'open'; drilldown: LifeDrilldownTarget } | { type: 'close' } | null;
};

export type ApplySidebarCardsResult = {
  ok: boolean;
  config: SidebarCardsConfig;
  summary: string;
  error?: string;
  affectedCardIds: SidebarCardId[];
};

export type OrgLayoutChangedEventPayload = {
  target: 'life' | 'sidebar';
  layout?: LifeLayoutConfig;
  sidebarCards?: SidebarCardsConfig;
  receipt: LayoutCommandReceipt;
  timestamp: number;
};

/** Apply one structured layout command to the unified Life screen layout. */
export function applyLifeLayoutCommand(
  current: LifeLayoutConfig,
  command: OrgCardLayoutCommand,
  options: { actor: 'user' | 'agent'; now?: number; previousLayout?: LifeLayoutConfig | null }
): ApplyLifeLayoutResult {
  const safe = reconcileLifeLayout(current);
  const now = options.now ?? Date.now();
  const validWidgetListHint = LIFE_WIDGET_CATALOG.map((w) => `${w.id} (${w.defaultTitle})`).join(', ');

  switch (command.op) {
    case 'move_before':
    case 'move_after': {
      const sourceId = resolveLifeWidgetId(command.widgetId);
      const targetId = resolveLifeWidgetId(command.targetWidgetId);
      if (!sourceId) {
        return {
          ok: false,
          layout: safe,
          summary: '',
          error: `Unknown widget "${command.widgetId}". Valid widgets: ${validWidgetListHint}.`,
          affectedWidgetIds: [],
        };
      }
      if (!targetId) {
        return {
          ok: false,
          layout: safe,
          summary: '',
          error: `Unknown target widget "${command.targetWidgetId}". Valid widgets: ${validWidgetListHint}.`,
          affectedWidgetIds: [],
        };
      }
      if (sourceId === targetId) {
        return {
          ok: true,
          layout: { ...safe, updatedAt: now, updatedBy: options.actor },
          summary: `${getLifeWidgetDefaultTitle(sourceId)} is already in position.`,
          affectedWidgetIds: [sourceId],
        };
      }
      const remaining = safe.widgets.filter((w) => w.id !== sourceId);
      const moved = safe.widgets.find((w) => w.id === sourceId)!;
      const targetIdx = remaining.findIndex((w) => w.id === targetId);
      const insertAt = command.op === 'move_before' ? targetIdx : targetIdx + 1;
      remaining.splice(insertAt, 0, { ...moved, visible: true });
      const relation = command.op === 'move_before' ? 'above' : 'below';
      return {
        ok: true,
        layout: {
          ...safe,
          widgets: remaining,
          updatedAt: now,
          updatedBy: options.actor,
        },
        summary: `Moved ${getLifeWidgetDefaultTitle(sourceId)} ${relation} ${getLifeWidgetDefaultTitle(targetId)}.`,
        affectedWidgetIds: [sourceId],
      };
    }

    case 'move_to_index': {
      const sourceId = resolveLifeWidgetId(command.widgetId);
      if (!sourceId) {
        return {
          ok: false,
          layout: safe,
          summary: '',
          error: `Unknown widget "${command.widgetId}". Valid widgets: ${validWidgetListHint}.`,
          affectedWidgetIds: [],
        };
      }
      const remaining = safe.widgets.filter((w) => w.id !== sourceId);
      const moved = safe.widgets.find((w) => w.id === sourceId)!;
      const clampedIdx = Math.max(0, Math.min(remaining.length, Math.trunc(command.index)));
      remaining.splice(clampedIdx, 0, moved);
      return {
        ok: true,
        layout: { ...safe, widgets: remaining, updatedAt: now, updatedBy: options.actor },
        summary: `Moved ${getLifeWidgetDefaultTitle(sourceId)} to position ${clampedIdx + 1}.`,
        affectedWidgetIds: [sourceId],
      };
    }

    case 'set_visibility': {
      const widgetId = resolveLifeWidgetId(command.widgetId);
      if (!widgetId) {
        return {
          ok: false,
          layout: safe,
          summary: '',
          error: `Unknown widget "${command.widgetId}". Valid widgets: ${validWidgetListHint}.`,
          affectedWidgetIds: [],
        };
      }
      const widgets = safe.widgets.map((w) => (w.id === widgetId ? { ...w, visible: command.visible } : w));
      return {
        ok: true,
        layout: { ...safe, widgets, updatedAt: now, updatedBy: options.actor },
        summary: `${command.visible ? 'Shown' : 'Hidden'} ${getLifeWidgetDefaultTitle(widgetId)}.`,
        affectedWidgetIds: [widgetId],
      };
    }

    case 'set_span': {
      const widgetId = resolveLifeWidgetId(command.widgetId);
      if (!widgetId) {
        return {
          ok: false,
          layout: safe,
          summary: '',
          error: `Unknown widget "${command.widgetId}". Valid widgets: ${validWidgetListHint}.`,
          affectedWidgetIds: [],
        };
      }
      const widgets = safe.widgets.map((w) => {
        if (w.id !== widgetId) return w;
        const next = { ...w, span: command.span };
        delete next.colSpan;
        return next;
      });
      return {
        ok: true,
        layout: { ...safe, widgets, updatedAt: now, updatedBy: options.actor },
        summary: `Set ${getLifeWidgetDefaultTitle(widgetId)} to ${command.span === 'full' ? 'full width' : 'half width'}.`,
        affectedWidgetIds: [widgetId],
      };
    }

    case 'resize_widget': {
      const widgetId = resolveLifeWidgetId(command.widgetId);
      if (!widgetId) {
        return {
          ok: false,
          layout: safe,
          summary: '',
          error: `Unknown widget "${command.widgetId}". Valid widgets: ${validWidgetListHint}.`,
          affectedWidgetIds: [],
        };
      }
      const widgets = safe.widgets.map((w) => {
        if (w.id !== widgetId) return w;
        const next = { ...w };
        if (command.colSpan === null) {
          delete next.colSpan;
        } else if (typeof command.colSpan === 'number' && Number.isFinite(command.colSpan)) {
          const clamped = Math.max(3, Math.min(12, Math.round(command.colSpan)));
          next.colSpan = clamped;
          next.span = clamped >= 9 ? 'full' : 'half';
        }
        if (command.heightPx === null) {
          delete next.heightPx;
        } else if (typeof command.heightPx === 'number' && Number.isFinite(command.heightPx)) {
          next.heightPx = Math.max(220, Math.min(1400, Math.round(command.heightPx)));
        }
        return next;
      });
      return {
        ok: true,
        layout: { ...safe, widgets, updatedAt: now, updatedBy: options.actor },
        summary: `Resized ${getLifeWidgetDefaultTitle(widgetId)}.`,
        affectedWidgetIds: [widgetId],
      };
    }

    case 'set_density': {
      const widgetId = resolveLifeWidgetId(command.widgetId);
      if (!widgetId) {
        return {
          ok: false,
          layout: safe,
          summary: '',
          error: `Unknown widget "${command.widgetId}". Valid widgets: ${validWidgetListHint}.`,
          affectedWidgetIds: [],
        };
      }
      const widgets = safe.widgets.map((w) =>
        w.id === widgetId
          ? { ...w, density: command.density, visible: command.density === 'collapsed' ? w.visible : true }
          : w
      );
      return {
        ok: true,
        layout: { ...safe, widgets, updatedAt: now, updatedBy: options.actor },
        summary: `Set ${getLifeWidgetDefaultTitle(widgetId)} to ${command.density}.`,
        affectedWidgetIds: [widgetId],
      };
    }

    case 'set_bulk_density': {
      const keepSet = new Set<LifeWidgetId>();
      for (const rawId of command.keepExpanded) {
        const resolved = resolveLifeWidgetId(rawId);
        if (resolved) keepSet.add(resolved);
      }
      const widgets = safe.widgets.map((w) => ({
        ...w,
        density: keepSet.has(w.id) ? ('expanded' as const) : command.othersDensity,
        visible: keepSet.has(w.id) ? true : w.visible,
      }));
      return {
        ok: true,
        layout: { ...safe, widgets, updatedAt: now, updatedBy: options.actor },
        summary: `Expanded ${keepSet.size} widget(s) and set others to ${command.othersDensity}.`,
        affectedWidgetIds: Array.from(keepSet),
      };
    }

    case 'apply_preset': {
      const next = buildLifeLayoutPreset(command.preset, now);
      return {
        ok: true,
        layout: { ...next, updatedBy: options.actor },
        summary: `Applied "${command.preset.replace(/_/g, ' ')}" layout preset.`,
        affectedWidgetIds: next.widgets.map((w) => w.id),
      };
    }

    case 'set_focus_filter': {
      return {
        ok: true,
        layout: { ...safe, focusFilter: command.focusFilter, updatedAt: now, updatedBy: options.actor },
        summary: `Filtered Life focus to "${command.focusFilter}".`,
        affectedWidgetIds: [],
      };
    }

    case 'set_timeframe': {
      return {
        ok: true,
        layout: { ...safe, timeframe: command.timeframe, updatedAt: now, updatedBy: options.actor },
        summary: `Set Life timeframe to ${command.timeframe}.`,
        affectedWidgetIds: [],
      };
    }

    case 'toggle_summary_strip': {
      return {
        ok: true,
        layout: { ...safe, summaryStripVisible: command.visible, updatedAt: now, updatedBy: options.actor },
        summary: `${command.visible ? 'Shown' : 'Hidden'} summary strip.`,
        affectedWidgetIds: [],
      };
    }

    case 'open_drilldown': {
      return {
        ok: true,
        layout: safe,
        summary: `Opened ${command.drilldown.title || command.drilldown.id} in drill-down drawer.`,
        affectedWidgetIds: command.drilldown.kind === 'widget' ? [command.drilldown.id] : [],
        drilldownAction: { type: 'open', drilldown: command.drilldown },
      };
    }

    case 'close_drilldown': {
      return {
        ok: true,
        layout: safe,
        summary: 'Closed drill-down drawer.',
        affectedWidgetIds: [],
        drilldownAction: { type: 'close' },
      };
    }

    case 'undo': {
      if (!options.previousLayout) {
        return {
          ok: false,
          layout: safe,
          summary: '',
          error: 'Nothing to undo.',
          affectedWidgetIds: [],
        };
      }
      const restored = reconcileLifeLayout(options.previousLayout);
      return {
        ok: true,
        layout: { ...restored, updatedAt: now, updatedBy: options.actor },
        summary: 'Reverted to previous Life layout.',
        affectedWidgetIds: [],
      };
    }

    case 'reset': {
      const fresh = createDefaultLifeLayout(now);
      return {
        ok: true,
        layout: { ...fresh, updatedBy: options.actor },
        summary: 'Reset Life layout to default.',
        affectedWidgetIds: fresh.widgets.map((w) => w.id),
      };
    }
  }
}

/** Apply one structured command to Organization sidebar cards. */
export function applySidebarCardCommand(
  current: SidebarCardsConfig,
  command: SidebarCardCommand,
  options: { actor: 'user' | 'agent'; now?: number }
): ApplySidebarCardsResult {
  const safe = reconcileSidebarCards(current);
  const now = options.now ?? Date.now();

  switch (command.op) {
    case 'move_before':
    case 'move_after': {
      const sourceId = resolveSidebarCardId(command.cardId);
      const targetId = resolveSidebarCardId(command.targetCardId);
      if (!sourceId) {
        return {
          ok: false,
          config: safe,
          summary: '',
          error: `Unknown sidebar card "${command.cardId}".`,
          affectedCardIds: [],
        };
      }
      if (!targetId) {
        return {
          ok: false,
          config: safe,
          summary: '',
          error: `Unknown target sidebar card "${command.targetCardId}".`,
          affectedCardIds: [],
        };
      }
      if (sourceId === targetId) {
        return {
          ok: true,
          config: { ...safe, updatedAt: now, updatedBy: options.actor },
          summary: `Card "${sourceId}" unchanged.`,
          affectedCardIds: [sourceId],
        };
      }
      const remaining = safe.cards.filter((c) => c.id !== sourceId);
      const moved = safe.cards.find((c) => c.id === sourceId)!;
      const targetIdx = remaining.findIndex((c) => c.id === targetId);
      const insertAt = command.op === 'move_before' ? targetIdx : targetIdx + 1;
      remaining.splice(insertAt, 0, moved);
      return {
        ok: true,
        config: { ...safe, cards: remaining, updatedAt: now, updatedBy: options.actor },
        summary: `Moved sidebar card "${sourceId}" ${command.op === 'move_before' ? 'before' : 'after'} "${targetId}".`,
        affectedCardIds: [sourceId],
      };
    }

    case 'move_to_index': {
      const sourceId = resolveSidebarCardId(command.cardId);
      if (!sourceId) {
        return {
          ok: false,
          config: safe,
          summary: '',
          error: `Unknown sidebar card "${command.cardId}".`,
          affectedCardIds: [],
        };
      }
      const remaining = safe.cards.filter((c) => c.id !== sourceId);
      const moved = safe.cards.find((c) => c.id === sourceId)!;
      const clampedIdx = Math.max(0, Math.min(remaining.length, Math.trunc(command.index)));
      remaining.splice(clampedIdx, 0, moved);
      return {
        ok: true,
        config: { ...safe, cards: remaining, updatedAt: now, updatedBy: options.actor },
        summary: `Moved sidebar card "${sourceId}" to position ${clampedIdx + 1}.`,
        affectedCardIds: [sourceId],
      };
    }

    case 'set_visibility': {
      const cardId = resolveSidebarCardId(command.cardId);
      if (!cardId) {
        return {
          ok: false,
          config: safe,
          summary: '',
          error: `Unknown sidebar card "${command.cardId}".`,
          affectedCardIds: [],
        };
      }
      if (cardId === 'life' && !command.visible) {
        return {
          ok: false,
          config: safe,
          summary: '',
          error: 'The Life card is the primary Organization entry point and cannot be hidden.',
          affectedCardIds: [],
        };
      }
      const cards = safe.cards.map((c) => (c.id === cardId ? { ...c, visible: command.visible } : c));
      return {
        ok: true,
        config: {
          ...safe,
          cards,
          moreViewsExpanded: command.visible && cardId !== 'life' ? true : safe.moreViewsExpanded,
          updatedAt: now,
          updatedBy: options.actor,
        },
        summary: `${command.visible ? 'Shown' : 'Hidden'} sidebar card "${cardId}".`,
        affectedCardIds: [cardId],
      };
    }

    case 'toggle_more_views': {
      return {
        ok: true,
        config: { ...safe, moreViewsExpanded: command.expanded, updatedAt: now, updatedBy: options.actor },
        summary: `${command.expanded ? 'Expanded' : 'Collapsed'} secondary sidebar views.`,
        affectedCardIds: [],
      };
    }

    case 'reset': {
      const fresh = createDefaultSidebarCards(now);
      return {
        ok: true,
        config: { ...fresh, updatedBy: options.actor },
        summary: 'Reset Organization sidebar cards to default.',
        affectedCardIds: fresh.cards.map((c) => c.id),
      };
    }
  }
}

/**
 * Formats active Organization card screen state as a compact prompt block (< 350 tokens)
 * injected into docked 1:1 chat sessions.
 */
export function formatActiveCardContextPrompt(ctx: ActiveOrgCardContext): string {
  const lines: string[] = [
    '<active_org_card_context>',
    `Active card screen: ${ctx.cardTitle} (id=${ctx.cardId}, route=${ctx.routePath})`,
  ];

  if (ctx.drilldown) {
    lines.push(`Open drill-down: ${ctx.drilldown.kind} "${ctx.drilldown.title}" (id=${ctx.drilldown.id})`);
  }
  if (ctx.focusedWidgetId) {
    lines.push(`User focused widget: ${ctx.focusedWidgetId} (${getLifeWidgetDefaultTitle(ctx.focusedWidgetId)})`);
  }
  if (ctx.lifeLayout) {
    const visibleList = ctx.lifeLayout.visibleWidgets
      .map((w) => `${w.order + 1}.${w.id}[${w.span},${w.density}]`)
      .join(', ');
    const hiddenList = ctx.lifeLayout.hiddenWidgets.map((w) => w.id).join(', ');
    lines.push(
      `Life layout (focus=${ctx.lifeLayout.focusFilter}, timeframe=${ctx.lifeLayout.timeframe}, summaryStrip=${ctx.lifeLayout.summaryStripVisible ? 'shown' : 'hidden'}):`
    );
    lines.push(`  Visible widgets: ${visibleList || 'none'}`);
    if (hiddenList) lines.push(`  Hidden widgets: ${hiddenList}`);
  }
  if (ctx.sidebarCards?.length) {
    const sb = ctx.sidebarCards.map((c) => `${c.id}:${c.visible ? 'shown' : 'hidden'}`).join(', ');
    lines.push(`Sidebar cards: ${sb}`);
  }
  lines.push(
    'You can reorganize the open Life card using the `organize_org_card_layout` tool (move_before, move_after, move_to_index, set_visibility, set_span, set_density, set_bulk_density, apply_preset, set_focus_filter, set_timeframe, toggle_summary_strip, open_drilldown, close_drilldown, undo, reset) or reorganize sidebar cards using `organize_sidebar_cards`.',
    '</active_org_card_context>'
  );
  return lines.join('\n');
}
