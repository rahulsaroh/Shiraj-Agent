/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type SessionModeAgentHint = {
  assistant_backend?: string | null;
  backend?: string | null;
  yolo_id?: string | null;
  available_modes?: ReadonlyArray<string | { id?: string | null; value?: string | null }> | null;
};

const BACKEND_YOLO_MODE_MAP: Record<string, string> = {
  codex: 'full-access',
};

const extractModeIds = (
  modes?: ReadonlyArray<string | { id?: string | null; value?: string | null }> | null
): string[] => {
  if (!Array.isArray(modes)) return [];
  const ids: string[] = [];
  for (const mode of modes) {
    if (typeof mode === 'string' && mode.trim()) {
      ids.push(mode.trim());
    } else if (mode && typeof mode === 'object') {
      const candidate = typeof mode.id === 'string' ? mode.id : typeof mode.value === 'string' ? mode.value : '';
      if (candidate.trim()) ids.push(candidate.trim());
    }
  }
  return ids;
};

/**
 * Resolves a requested session/permission mode (e.g. legacy `'yolo'`) to a mode ID
 * accepted by the target agent backend, preferring `yolo_id`, then `available_modes`,
 * then known backend mappings (Codex CLI uses `'full-access'` instead of `'yolo'`).
 */
export function resolveSessionModeForAgent(requestedMode: string, agent?: SessionModeAgentHint | null): string {
  const mode = requestedMode.trim();
  if (!mode) return requestedMode;

  const isYoloAlias = mode === 'yolo' || mode === 'yoloNoSandbox' || mode === 'all';
  const availableIds = extractModeIds(agent?.available_modes);
  const backend = (agent?.assistant_backend ?? agent?.backend ?? '').trim().toLowerCase();

  // If the agent explicitly declares available_modes and already supports the requested mode, keep it.
  if (availableIds.length > 0 && availableIds.includes(mode)) {
    return mode;
  }

  if (isYoloAlias) {
    const explicitYoloId = agent?.yolo_id?.trim();
    if (explicitYoloId && (availableIds.length === 0 || availableIds.includes(explicitYoloId))) {
      return explicitYoloId;
    }

    const mapped = backend ? BACKEND_YOLO_MODE_MAP[backend] : undefined;
    if (mapped && (availableIds.length === 0 || availableIds.includes(mapped))) {
      return mapped;
    }

    if (availableIds.length > 0) {
      const fallback = ['full-access', 'bypassPermissions', 'yolo', 'auto'].find((id) => availableIds.includes(id));
      if (fallback) return fallback;
    }

    if (mapped) return mapped;
  }

  return mode;
}

/**
 * Resolves a team-level `session_mode` before calling `ipcBridge.team.setSessionMode`.
 * When all target members resolve `'yolo'` to the same backend mode ID (e.g. Codex-only
 * teams -> `'full-access'`), returns that mode ID instead of raw `'yolo'`.
 */
export function resolveTeamSessionMode(
  requestedMode: string,
  members?: ReadonlyArray<SessionModeAgentHint> | null
): string {
  const mode = requestedMode.trim();
  if (!mode) return requestedMode;
  if (!members || members.length === 0) return mode;

  const isYoloAlias = mode === 'yolo' || mode === 'yoloNoSandbox' || mode === 'all';
  if (!isYoloAlias) return mode;

  const resolved = members.map((member) => resolveSessionModeForAgent(mode, member));
  const unique = Array.from(new Set(resolved));
  if (unique.length === 1) {
    return unique[0];
  }
  return mode;
}
