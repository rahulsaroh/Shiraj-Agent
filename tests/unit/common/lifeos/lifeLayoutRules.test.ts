/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  buildLifeLayoutPreset,
  createDefaultLifeLayout,
  createDefaultSidebarCards,
  LIFE_WIDGET_CATALOG,
  reconcileLifeLayout,
  reconcileSidebarCards,
  resolveLegacyTabToWidgetId,
  resolveLifeWidgetId,
  resolveSidebarCardId,
} from '@/common/lifeos/lifeLayoutRules';
import {
  applyLifeLayoutCommand,
  applySidebarCardCommand,
  formatActiveCardContextPrompt,
} from '@/common/lifeos/cardCommandProtocol';

describe('lifeLayoutRules & cardCommandProtocol', () => {
  it('creates a canonical default layout covering every registered widget', () => {
    const layout = createDefaultLifeLayout(1000);
    expect(layout.schemaVersion).toBe(1);
    expect(layout.widgets.map((w) => w.id)).toEqual(LIFE_WIDGET_CATALOG.map((w) => w.id));
    expect(layout.summaryStripVisible).toBe(false);
    expect(layout.focusFilter).toBe('all');
  });

  it('reconciles stale/missing widgets cleanly without losing valid order', () => {
    const reconciled = reconcileLifeLayout({
      widgets: [
        { id: 'goals_milestones', visible: true, span: 'full', density: 'compact' },
        { id: 'unknown_legacy_widget' as never, visible: true, span: 'half', density: 'expanded' },
        { id: 'health_readiness', visible: false, span: 'half', density: 'collapsed' },
      ],
      summaryStripVisible: false,
    });
    expect(reconciled.widgets[0]).toEqual({
      id: 'goals_milestones',
      visible: true,
      span: 'full',
      density: 'compact',
    });
    expect(reconciled.widgets[1]).toEqual({
      id: 'health_readiness',
      visible: false,
      span: 'half',
      density: 'collapsed',
    });
    expect(reconciled.widgets.length).toBe(LIFE_WIDGET_CATALOG.length);
    expect(reconciled.summaryStripVisible).toBe(false);
  });

  it('resolves natural-language aliases and legacy ?tab= values', () => {
    expect(resolveLifeWidgetId('health')).toBe('health_readiness');
    expect(resolveLifeWidgetId('YouTube')).toBe('youtube_social');
    expect(resolveLifeWidgetId('goals')).toBe('goals_milestones');
    expect(resolveLifeWidgetId('scheduled tasks')).toBe('scheduled_tasks');
    expect(resolveLifeWidgetId('cron')).toBe('scheduled_tasks');
    expect(resolveLifeWidgetId('nonexistent_xyz')).toBeNull();

    expect(resolveLegacyTabToWidgetId('planner')).toBe('planner_today');
    expect(resolveLegacyTabToWidgetId('life')).toBe('health_readiness');
    expect(resolveLegacyTabToWidgetId('growth')).toBe('youtube_social');
    expect(resolveLegacyTabToWidgetId('sync')).toBe('connectors_sync');
    expect(resolveLegacyTabToWidgetId('scheduled')).toBe('scheduled_tasks');

    expect(resolveSidebarCardId('org_chart')).toBe('canvas');
    expect(resolveSidebarCardId('automations')).toBe('automation');
  });

  it('executes move_before, set_visibility, set_span, set_bulk_density, presets, and undo', () => {
    const initial = createDefaultLifeLayout(1000);
    const moved = applyLifeLayoutCommand(
      initial,
      { op: 'move_before', widgetId: 'youtube_social', targetWidgetId: 'health_readiness' },
      { actor: 'agent', now: 2000 }
    );
    expect(moved.ok).toBe(true);
    expect(moved.layout.widgets[0].id).toBe('youtube_social');
    expect(moved.layout.widgets[1].id).toBe('health_readiness');
    expect(moved.summary).toContain('YouTube & Social Channels');

    const hidden = applyLifeLayoutCommand(
      moved.layout,
      { op: 'set_visibility', widgetId: 'youtube', visible: false },
      { actor: 'agent', now: 3000 }
    );
    expect(hidden.ok).toBe(true);
    expect(hidden.layout.widgets.find((w) => w.id === 'youtube_social')?.visible).toBe(false);

    const bulk = applyLifeLayoutCommand(
      hidden.layout,
      { op: 'set_bulk_density', keepExpanded: ['health', 'goals'], othersDensity: 'collapsed' },
      { actor: 'agent', now: 4000 }
    );
    expect(bulk.ok).toBe(true);
    expect(bulk.layout.widgets.find((w) => w.id === 'health_readiness')?.density).toBe('expanded');
    expect(bulk.layout.widgets.find((w) => w.id === 'goals_milestones')?.density).toBe('expanded');
    expect(bulk.layout.widgets.find((w) => w.id === 'apps_freelance')?.density).toBe('collapsed');

    const undone = applyLifeLayoutCommand(
      bulk.layout,
      { op: 'undo' },
      { actor: 'user', now: 5000, previousLayout: hidden.layout }
    );
    expect(undone.ok).toBe(true);
    expect(undone.layout.widgets.find((w) => w.id === 'apps_freelance')?.density).toBe('compact');

    const morningPreset = buildLifeLayoutPreset('morning_focus', 6000);
    expect(morningPreset.widgets[0].id).toBe('briefing_approvals');
    expect(morningPreset.widgets[1].id).toBe('health_readiness');
  });

  it('defaults health_readiness to full width and supports resize_widget colSpan and heightPx', () => {
    const initial = createDefaultLifeLayout(1000);
    expect(initial.widgets.find((w) => w.id === 'health_readiness')?.span).toBe('full');

    const resized = applyLifeLayoutCommand(
      initial,
      { op: 'resize_widget', widgetId: 'health_readiness', colSpan: 8, heightPx: 520 },
      { actor: 'user', now: 2000 }
    );
    expect(resized.ok).toBe(true);
    const widget = resized.layout.widgets.find((w) => w.id === 'health_readiness');
    expect(widget?.colSpan).toBe(8);
    expect(widget?.heightPx).toBe(520);
    expect(widget?.span).toBe('half');

    const clamped = applyLifeLayoutCommand(
      resized.layout,
      { op: 'resize_widget', widgetId: 'health_readiness', colSpan: 99, heightPx: 50 },
      { actor: 'user', now: 3000 }
    );
    const clampedWidget = clamped.layout.widgets.find((w) => w.id === 'health_readiness');
    expect(clampedWidget?.colSpan).toBe(12);
    expect(clampedWidget?.heightPx).toBe(220);
    expect(clampedWidget?.span).toBe('full');

    const cleared = applyLifeLayoutCommand(
      clamped.layout,
      { op: 'resize_widget', widgetId: 'health_readiness', colSpan: null, heightPx: null },
      { actor: 'user', now: 4000 }
    );
    const clearedWidget = cleared.layout.widgets.find((w) => w.id === 'health_readiness');
    expect(clearedWidget?.colSpan).toBeUndefined();
    expect(clearedWidget?.heightPx).toBeUndefined();
  });

  it('prevents hiding the primary Life sidebar card while allowing secondary card reordering', () => {
    const initial = createDefaultSidebarCards(1000);
    const hideLife = applySidebarCardCommand(
      initial,
      { op: 'set_visibility', cardId: 'life', visible: false },
      { actor: 'agent' }
    );
    expect(hideLife.ok).toBe(false);
    expect(hideLife.error).toContain('cannot be hidden');

    const reordered = applySidebarCardCommand(
      initial,
      { op: 'move_before', cardId: 'costs', targetCardId: 'canvas' },
      { actor: 'agent' }
    );
    expect(reordered.ok).toBe(true);
    const costsIdx = reordered.config.cards.findIndex((c) => c.id === 'costs');
    const canvasIdx = reordered.config.cards.findIndex((c) => c.id === 'canvas');
    expect(costsIdx).toBeLessThan(canvasIdx);

    const reconciled = reconcileSidebarCards({
      cards: [{ id: 'life', visible: false }],
    });
    expect(reconciled.cards.find((c) => c.id === 'life')?.visible).toBe(true);
  });

  it('formats a compact <active_org_card_context> prompt block', () => {
    const prompt = formatActiveCardContextPrompt({
      cardId: 'life',
      cardTitle: 'Life',
      routePath: '/organization',
      focusedWidgetId: 'health_readiness',
      lifeLayout: {
        visibleWidgets: [
          { id: 'health_readiness', title: 'Health & Readiness', order: 0, span: 'half', density: 'expanded' },
        ],
        hiddenWidgets: [{ id: 'youtube_social', title: 'YouTube & Social Channels' }],
        focusFilter: 'all',
        timeframe: '30d',
        summaryStripVisible: true,
      },
    });
    expect(prompt).toContain('<active_org_card_context>');
    expect(prompt).toContain('organize_org_card_layout');
    expect(prompt).toContain('health_readiness');
    expect(prompt).toContain('youtube_social');
  });

  it('supports summary focusFilter in set_focus_filter command and layout reconciliation', () => {
    const initial = createDefaultLifeLayout(1000);
    const switched = applyLifeLayoutCommand(
      initial,
      { op: 'set_focus_filter', focusFilter: 'summary' },
      { actor: 'user', now: 2000 }
    );
    expect(switched.ok).toBe(true);
    expect(switched.layout.focusFilter).toBe('summary');

    const reconciled = reconcileLifeLayout({ focusFilter: 'summary' });
    expect(reconciled.focusFilter).toBe('summary');
  });
});
