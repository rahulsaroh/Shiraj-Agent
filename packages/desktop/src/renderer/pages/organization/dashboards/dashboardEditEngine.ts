/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  DashboardEditCommand,
  DashboardEditHistoryEntry,
  DashboardEditResult,
  DashboardLayoutConfig,
  DashboardPanelId,
} from './types';

export const DEFAULT_PANEL_ORDER: DashboardPanelId[] = ['connections', 'workouts', 'habits', 'sync', 'cost', 'chats'];

const VALID_PANELS = new Set<DashboardPanelId>(DEFAULT_PANEL_ORDER);

export function createDefaultDashboardLayout(
  scopeKey: string,
  scopeType: 'personal' | 'shared_department' = 'personal'
): DashboardLayoutConfig {
  return {
    scopeKey,
    scopeType,
    panelOrder: [...DEFAULT_PANEL_ORDER],
    hiddenPanels: [],
    chartRange: '30d',
    chatFilter: '',
    updatedAt: Date.now(),
    updatedBy: 'user',
  };
}

/**
 * Reconciles a saved layout when panels are added/removed so a rename or
 * removed data source never breaks the rendered dashboard.
 */
export function reconcileDashboardLayout(layout: DashboardLayoutConfig): DashboardLayoutConfig {
  const seen = new Set<DashboardPanelId>();
  const validOrder: DashboardPanelId[] = [];
  for (const id of layout.panelOrder) {
    if (VALID_PANELS.has(id) && !seen.has(id)) {
      seen.add(id);
      validOrder.push(id);
    }
  }
  for (const id of DEFAULT_PANEL_ORDER) {
    if (!seen.has(id)) validOrder.push(id);
  }
  const hiddenPanels = layout.hiddenPanels.filter((id) => VALID_PANELS.has(id));
  return { ...layout, panelOrder: validOrder, hiddenPanels };
}

/**
 * Applies a structured dashboard edit command with scope & role validation.
 * Separates layout edits from connected record mutations.
 */
export function applyDashboardCommand(
  current: DashboardLayoutConfig,
  command: DashboardEditCommand,
  options: { actor: 'user' | 'department_head'; canEdit: boolean }
): DashboardEditResult {
  const timestamp = Date.now();
  const baseEntry = (summary: string, applied: boolean, reason?: string): DashboardEditHistoryEntry => ({
    id: `hist-${timestamp}-${Math.random().toString(36).slice(2, 7)}`,
    command,
    actor: options.actor,
    summary,
    timestamp,
    applied,
    reason,
  });

  if (!options.canEdit) {
    const entry = baseEntry('Edit rejected: insufficient permissions.', false, 'unauthorized');
    return { ok: false, layout: current, historyEntry: entry, error: entry.summary };
  }

  const safeCurrent = reconcileDashboardLayout(current);

  switch (command.type) {
    case 'reorder_panels': {
      const next = reconcileDashboardLayout({
        ...safeCurrent,
        panelOrder: command.panelOrder,
        updatedAt: timestamp,
        updatedBy: options.actor,
      });
      return {
        ok: true,
        layout: next,
        historyEntry: baseEntry(`Reordered panels: ${next.panelOrder.join(' → ')}`, true),
      };
    }

    case 'toggle_section': {
      if (!VALID_PANELS.has(command.panelId)) {
        const entry = baseEntry(`Unknown panel "${command.panelId}"`, false, 'invalid_panel');
        return { ok: false, layout: safeCurrent, historyEntry: entry, error: entry.summary };
      }
      const hidden = new Set(safeCurrent.hiddenPanels);
      if (command.visible) hidden.delete(command.panelId);
      else hidden.add(command.panelId);
      const next: DashboardLayoutConfig = {
        ...safeCurrent,
        hiddenPanels: Array.from(hidden),
        updatedAt: timestamp,
        updatedBy: options.actor,
      };
      return {
        ok: true,
        layout: next,
        historyEntry: baseEntry(`${command.visible ? 'Shown' : 'Hidden'} panel "${command.panelId}"`, true),
      };
    }

    case 'set_chart_range': {
      const next: DashboardLayoutConfig = {
        ...safeCurrent,
        chartRange: command.range,
        updatedAt: timestamp,
        updatedBy: options.actor,
      };
      return {
        ok: true,
        layout: next,
        historyEntry: baseEntry(`Changed chart range to ${command.range}`, true),
      };
    }

    case 'set_chat_filter': {
      const next: DashboardLayoutConfig = {
        ...safeCurrent,
        chatFilter: command.query.trim(),
        updatedAt: timestamp,
        updatedBy: options.actor,
      };
      return {
        ok: true,
        layout: next,
        historyEntry: baseEntry(
          next.chatFilter ? `Filtered chats by "${next.chatFilter}"` : 'Cleared chat filter',
          true
        ),
      };
    }
  }
}
