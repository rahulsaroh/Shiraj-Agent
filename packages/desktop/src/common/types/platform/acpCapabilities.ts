/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AcpConfigOptionDto, AcpSessionModes } from '@/common/types/platform/acpTypes';

/**
 * Versioned snapshot of what a backend advertises for one session.
 *
 * Built from `config_options` and session modes only — never from assumed
 * Claude enums. Unknown backend values are preserved as data (never
 * coerced); controls derived from unsupported categories render as
 * unavailable, not as actionable defaults.
 *
 * Classification follows the existing confirmation semantics:
 * `observed` (backend reports current value after set),
 * `pending_next_turn` (takes effect next turn),
 * `command_ack` (accepted, not confirmed), `unavailable` (unknown).
 */
export const ACP_CAPABILITIES_SNAPSHOT_VERSION = 1 as const;

export type AcpCapabilitySupport = 'observed' | 'pending_next_turn' | 'command_ack' | 'unavailable';

export type AcpCapabilityEntry = {
  /** Backend category, e.g. `model`, `mode`, `thought_level`. */
  category: string;
  /** Option id as reported by the backend; `''` when only session modes exist. */
  optionId: string;
  support: AcpCapabilitySupport;
  /** Values the backend offers; empty when unsupported or unknown. */
  values: readonly string[];
  currentValue: string | null;
};

export type AcpCapabilitiesSnapshot = {
  version: typeof ACP_CAPABILITIES_SNAPSHOT_VERSION;
  /** Backend agent identity when known (`claude-code`, `codex`, …); never guessed. */
  backend: string | null;
  sessionModes: AcpSessionModes | null;
  capabilities: readonly AcpCapabilityEntry[];
  /** Raw categories seen, preserved for diagnostics; safe to ignore. */
  unknownCategories: readonly string[];
};

const KNOWN_CATEGORIES = new Set(['model', 'mode', 'thought_level']);

/**
 * Build a capability snapshot from backend `config_options` and optional
 * session modes. Category/id matching is case-insensitive on the wire
 * values the backend reports; unknown categories are collected, not dropped.
 */
export function buildAcpCapabilitiesSnapshot(
  configOptions: readonly AcpConfigOptionDto[] | null | undefined,
  opts: { backend?: string | null; sessionModes?: AcpSessionModes | null } = {}
): AcpCapabilitiesSnapshot {
  const capabilities: AcpCapabilityEntry[] = [];
  const unknownCategories: string[] = [];

  for (const option of configOptions ?? []) {
    const category = (option.category ?? '').toLowerCase();
    const optionType = option.option_type ?? option.type;
    const values =
      optionType === 'select' && Array.isArray(option.options)
        ? option.options.flatMap((choice) => (typeof choice?.value === 'string' && choice.value ? [choice.value] : []))
        : [];
    const currentValue = typeof option.current_value === 'string' ? option.current_value : null;
    const support: AcpCapabilitySupport = optionType === 'select' && values.length > 0 ? 'observed' : 'unavailable';

    capabilities.push({ category, optionId: option.id, support, values, currentValue });
    if (!KNOWN_CATEGORIES.has(category)) unknownCategories.push(category);
  }

  const sessionModes = opts.sessionModes ?? null;
  if (sessionModes?.available_modes?.length) {
    capabilities.push({
      category: 'mode',
      optionId: '',
      support: 'observed',
      values: sessionModes.available_modes.map((mode) => mode.id),
      currentValue: sessionModes.current_mode_id ?? null,
    });
  }

  return {
    version: ACP_CAPABILITIES_SNAPSHOT_VERSION,
    backend: opts.backend ?? null,
    sessionModes,
    capabilities,
    unknownCategories,
  };
}

/** Look up a capability by category; `unavailable` when absent or unsupported. */
export function getCapability(
  snapshot: AcpCapabilitiesSnapshot | null | undefined,
  category: string
): AcpCapabilityEntry {
  const found = snapshot?.capabilities.find(
    (entry) => entry.category === category.toLowerCase() && entry.support !== 'unavailable'
  );
  return (
    found ?? {
      category: category.toLowerCase(),
      optionId: '',
      support: 'unavailable',
      values: [],
      currentValue: null,
    }
  );
}

/** True only when the backend reported selectable values for the category. */
export function isCapabilityAvailable(snapshot: AcpCapabilitiesSnapshot | null | undefined, category: string): boolean {
  const capability = getCapability(snapshot, category);
  return capability.support !== 'unavailable' && capability.values.length > 0;
}
