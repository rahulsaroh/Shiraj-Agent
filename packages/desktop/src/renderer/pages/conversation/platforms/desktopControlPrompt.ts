/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  enforceDesktopControlPrompt,
  isExplicitDesktopControlRequest,
  shouldInjectDesktopControlPrompt,
} from '@/common/desktopControl';

/**
 * Checks Desktop Control availability when a message mentions screen/desktop
 * control or capabilities, auto-enables it when the user explicitly asks to
 * invoke the desktop MCP, and prepends the appropriate MCP instruction block.
 */
export async function applyDesktopControlPrompt(input: string): Promise<string> {
  if (!shouldInjectDesktopControlPrompt(input)) {
    return input;
  }

  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  let enabled = true;

  if (api?.desktopControlGetStatus) {
    try {
      const statusRes = await api.desktopControlGetStatus();
      const status = statusRes?.data;
      if (status) {
        if (!status.supported) {
          return input;
        }
        if (isExplicitDesktopControlRequest(input)) {
          if (!status.enabled && api.desktopControlUpdateConfig) {
            const updateRes = await api.desktopControlUpdateConfig({ enabled: true });
            enabled = Boolean(updateRes?.data?.enabled ?? updateRes?.success);
          } else {
            enabled = status.enabled;
          }
          if (enabled && status.emergencyAborted && api.desktopControlResume) {
            await api.desktopControlResume();
          }
        } else {
          enabled = status.enabled && !status.emergencyAborted;
        }
      }
    } catch {
      // Keep default enabled=true fallback if status check fails transiently
    }
  }

  return enforceDesktopControlPrompt(input, { enabled });
}
