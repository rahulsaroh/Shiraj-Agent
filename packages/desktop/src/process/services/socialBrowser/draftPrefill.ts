/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  isAllowedNotificationOrigin,
  SAFE_REPLY_EXECUTION_POLICY,
  sanitizeDraftText,
  SOCIAL_PROVIDER_CONFIGS,
  type SocialAccount,
  type SocialDraftPrefillRequest,
  type SocialDraftPrefillResult,
  type SocialReplyExecutionPolicy,
} from '@/common/socialBrowser';

/**
 * Extension seam for a future per-message approved-send policy with explicit approval & rate limiting.
 * Currently strictly locked to `safe_prefill_only` — unattended sending is never permitted here.
 */
export type ApprovedSendGuardHook = {
  getPolicy: () => SocialReplyExecutionPolicy;
  checkPerMessageApproval?: (approvalId: string) => Promise<{ approved: boolean; reason?: string }>;
  checkAccountRateLimit?: (accountId: string) => Promise<{ allowed: boolean; reason?: string }>;
};

export const DEFAULT_SOCIAL_REPLY_GUARD: ApprovedSendGuardHook = {
  getPolicy: () => SAFE_REPLY_EXECUTION_POLICY,
};

export type DraftPrefillWebContentsLike = {
  getURL: () => string;
  loadURL: (url: string) => Promise<void>;
  executeJavaScript: <T = unknown>(code: string) => Promise<T>;
};

/**
 * Build a safe DOM script that locates the provider's message composer and inserts draft text ONLY.
 * Strictly NEVER clicks Send, NEVER dispatches Enter/Return keys, and NEVER submits forms.
 */
export function buildSafeDraftPrefillScript(selectors: readonly string[], draftText: string): string {
  const selectorsJson = JSON.stringify(selectors);
  const textJson = JSON.stringify(draftText);

  return `(() => {
    const selectors = ${selectorsJson};
    const draft = ${textJson};

    const isVisible = (el) => {
      if (!el || typeof el.getBoundingClientRect !== 'function') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    let target = null;
    for (const sel of selectors) {
      const candidates = document.querySelectorAll(sel);
      for (const el of candidates) {
        if (isVisible(el)) {
          target = el;
          break;
        }
      }
      if (target) break;
    }

    if (!target) {
      return { prefilled: false, reason: 'composer_not_found' };
    }

    target.focus();

    if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
      const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      if (descriptor && typeof descriptor.set === 'function') {
        descriptor.set.call(target, draft);
      } else {
        target.value = draft;
      }
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
      return { prefilled: true };
    }

    if (target.isContentEditable) {
      try {
        const selection = window.getSelection();
        if (selection) {
          const range = document.createRange();
          range.selectNodeContents(target);
          selection.removeAllRanges();
          selection.addRange(range);
        }
        const inserted = typeof document.execCommand === 'function' && document.execCommand('insertText', false, draft);
        if (!inserted) {
          target.textContent = draft;
          target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: draft }));
        }
        return { prefilled: true };
      } catch {
        target.textContent = draft;
        target.dispatchEvent(new Event('input', { bubbles: true }));
        return { prefilled: true };
      }
    }

    return { prefilled: false, reason: 'unsupported_composer_element' };
  })();`;
}

/**
 * SAFE MODE ONLY: Navigate the account's WebContentsView (if `targetUrl` is supplied and allowlisted)
 * and prefill the sanitized draft text in the composer so the USER reviews and presses Send manually.
 */
export async function executeSafeDraftPrefill(
  account: SocialAccount,
  webContents: DraftPrefillWebContentsLike,
  request: SocialDraftPrefillRequest,
  guard: ApprovedSendGuardHook = DEFAULT_SOCIAL_REPLY_GUARD
): Promise<SocialDraftPrefillResult> {
  // Safe draft prefill never performs unattended send regardless of account sendMode
  void guard.getPolicy();

  const sanitizedDraft = sanitizeDraftText(request.draftText);
  if (!sanitizedDraft) {
    return {
      ok: false,
      mode: 'prefill_only',
      navigated: false,
      prefilled: false,
      reason: 'empty_draft_text',
    };
  }

  let navigated = false;
  if (request.targetUrl && request.targetUrl.trim()) {
    const targetUrl = request.targetUrl.trim();
    if (!isAllowedNotificationOrigin(targetUrl, account.provider)) {
      return {
        ok: false,
        mode: 'prefill_only',
        navigated: false,
        prefilled: false,
        reason: 'disallowed_target_origin',
      };
    }
    if (webContents.getURL() !== targetUrl) {
      await webContents.loadURL(targetUrl);
      navigated = true;
    }
  }

  const config = SOCIAL_PROVIDER_CONFIGS[account.provider];
  const script = buildSafeDraftPrefillScript(config.composerSelectors, sanitizedDraft);
  const result = (await webContents.executeJavaScript<{ prefilled?: boolean; reason?: string }>(script)) ?? {};

  return {
    ok: Boolean(result.prefilled),
    mode: 'prefill_only',
    navigated,
    prefilled: Boolean(result.prefilled),
    ...(result.reason ? { reason: result.reason } : {}),
  };
}
