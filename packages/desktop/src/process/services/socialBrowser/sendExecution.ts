/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import {
  AUTO_TRIP_FAILURE_THRESHOLD,
  detectSiteChallengeOrLoginWall,
  evaluateApprovedSendGate,
  isAllowedNotificationOrigin,
  matchesIntendedRecipient,
  sanitizeDraftText,
  SOCIAL_PROVIDER_CONFIGS,
  type SocialAccount,
  type SocialApprovedSendRequest,
  type SocialApprovedSendResult,
  type SocialBrowserSettings,
  type SocialChallengeDetection,
} from '@/common/socialBrowser';
import type { DraftPrefillWebContentsLike } from './draftPrefill';
import type { SocialTriageStore } from './triageStore';

export type PageInspectionSnapshot = {
  url: string;
  pageTitle: string;
  headerTitle: string;
  composerFound: boolean;
  bodySample: string;
};

/**
 * Inspect the currently loaded social page strictly for:
 * 1) login wall / checkpoint challenge / unexpected UI detection
 * 2) active conversation recipient header title verification
 *
 * Hard limits: zero stealth, zero fingerprint spoofing, zero CAPTCHA bypass.
 */
export function buildPageInspectionScript(
  headerSelectors: readonly string[],
  composerSelectors: readonly string[]
): string {
  const headersJson = JSON.stringify(headerSelectors);
  const composersJson = JSON.stringify(composerSelectors);

  return `(() => {
    const headerSelectors = ${headersJson};
    const composerSelectors = ${composersJson};

    const isVisible = (el) => {
      if (!el || typeof el.getBoundingClientRect !== 'function') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    let headerTitle = '';
    for (const sel of headerSelectors) {
      const el = document.querySelector(sel);
      if (el && isVisible(el)) {
        const titleAttr = el.getAttribute && el.getAttribute('title');
        const text = (titleAttr || el.textContent || '').trim();
        if (text) {
          headerTitle = text.slice(0, 160);
          break;
        }
      }
    }

    let composerFound = false;
    for (const sel of composerSelectors) {
      const candidates = document.querySelectorAll(sel);
      for (const el of candidates) {
        if (isVisible(el)) {
          composerFound = true;
          break;
        }
      }
      if (composerFound) break;
    }

    const bodySample = ((document.body && document.body.innerText) || '').slice(0, 600);
    return {
      url: String(window.location && window.location.href || ''),
      pageTitle: String(document.title || ''),
      headerTitle,
      composerFound,
      bodySample,
    };
  })();`;
}

/**
 * Type approved text into the composer and click the standard Send button.
 * Hard limits: zero stealth, zero anti-bot evasion, zero synthetic human-mimicry jitter.
 */
export function buildApprovedSendScript(
  composerSelectors: readonly string[],
  sendButtonSelectors: readonly string[],
  text: string
): string {
  const composersJson = JSON.stringify(composerSelectors);
  const sendButtonsJson = JSON.stringify(sendButtonSelectors);
  const textJson = JSON.stringify(text);

  return `(() => {
    const composerSelectors = ${composersJson};
    const sendButtonSelectors = ${sendButtonsJson};
    const text = ${textJson};

    const isVisible = (el) => {
      if (!el || typeof el.getBoundingClientRect !== 'function') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    let composer = null;
    for (const sel of composerSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (isVisible(el)) {
          composer = el;
          break;
        }
      }
      if (composer) break;
    }
    if (!composer) {
      return { sent: false, reason: 'composer_not_found' };
    }

    composer.focus();
    if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
      const proto = composer instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      if (descriptor && typeof descriptor.set === 'function') {
        descriptor.set.call(composer, text);
      } else {
        composer.value = text;
      }
      composer.dispatchEvent(new Event('input', { bubbles: true }));
      composer.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (composer.isContentEditable) {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(composer);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      const inserted = typeof document.execCommand === 'function' && document.execCommand('insertText', false, text);
      if (!inserted) {
        composer.textContent = text;
        composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      }
    } else {
      return { sent: false, reason: 'unsupported_composer_element' };
    }

    let sendBtn = null;
    for (const sel of sendButtonSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (isVisible(el) && !el.disabled) {
          sendBtn = el;
          break;
        }
      }
      if (sendBtn) break;
    }

    if (!sendBtn) {
      return { sent: false, reason: 'send_button_not_found' };
    }

    sendBtn.click();
    return { sent: true };
  })();`;
}

export type GuardedSendCallbacks = {
  onFailureIncrement: (account: SocialAccount, reason: string) => { autoTripped: boolean };
  onSendSuccess: (account: SocialAccount) => void;
  onChallengeDetected: (account: SocialAccount, challenge: SocialChallengeDetection) => Promise<void> | void;
  /** Optional unified L1-L3 kill-switch check (e.g. TriageKillSwitchService). */
  checkExternalKillSwitch?: (params: {
    accountId: string;
    isAutoSend: boolean;
  }) => Promise<{ allowed: boolean; reason?: string }>;
};

/**
 * Execute a guarded outbound send (either human-approved send or eligible low-value auto stock reply):
 * - Enforces global pause, per-account kill switch, one-time ban-risk consent, loop cap, and persistent rate limits.
 * - Detects login walls / checkpoints / unexpected UI and halts sending for the account.
 * - Verifies the active conversation title matches `intendedRecipient` before typing or pressing Send; aborts on mismatch.
 * - Writes every send attempt and block to `triage_audit_log` (and transitions `triage_reply_outbox` when linked).
 * - Auto-trips the account's kill switch after 3 consecutive failures.
 */
export async function executeGuardedSocialSend(params: {
  account: SocialAccount;
  settings: SocialBrowserSettings;
  webContents: DraftPrefillWebContentsLike;
  request: SocialApprovedSendRequest;
  triageStore: SocialTriageStore;
  callbacks: GuardedSendCallbacks;
  now?: number;
}): Promise<SocialApprovedSendResult> {
  const { account, settings, webContents, request, triageStore, callbacks } = params;
  const now = params.now ?? Date.now();
  const mode: SocialApprovedSendResult['mode'] = request.isAutoStockReply ? 'auto_stock_reply' : 'approved_send';
  const actor = request.isAutoStockReply ? 'auto_stock_reply' : 'user_approved';
  let outboxId = request.outboxId || `sout_${crypto.randomUUID()}`;
  let itemId: string | undefined = request.itemId;

  // 1. Gate check: global pause, per-account kill switch, ban-risk consent, sendMode, approvalId, loop cap
  const gate = evaluateApprovedSendGate({
    account,
    settings,
    approvalId: request.approvalId,
    replyingToAutoReply: request.replyingToAutoReply,
  });
  if (!gate.allowed) {
    const audit = await triageStore.appendAuditLog({
      eventType: 'send_failed',
      accountId: account.id,
      itemId: request.itemId,
      outboxId,
      actor,
      decision: 'blocked',
      reason: gate.reasons.join(','),
      meta: { mode, intendedRecipient: request.intendedRecipient },
      timestamp: now,
    });
    return {
      ok: false,
      mode,
      status: 'blocked',
      navigated: false,
      reason: gate.reasons[0],
      auditEntryId: audit.id,
    };
  }

  // Defense-in-depth: unified L1/L2/L3 kill switch check (global PAUSE_ALL + triage auto-reply pause)
  if (callbacks.checkExternalKillSwitch) {
    const extKs = await callbacks.checkExternalKillSwitch({
      accountId: account.id,
      isAutoSend: Boolean(request.isAutoStockReply),
    });
    if (!extKs.allowed) {
      const reason = extKs.reason || 'global_kill_switch_active';
      const audit = await triageStore.appendAuditLog({
        eventType: 'send_failed',
        accountId: account.id,
        itemId: request.itemId,
        outboxId,
        actor,
        decision: 'blocked',
        reason,
        meta: { mode, intendedRecipient: request.intendedRecipient },
        timestamp: now,
      });
      return {
        ok: false,
        mode,
        status: 'blocked',
        navigated: false,
        reason,
        auditEntryId: audit.id,
      };
    }
  }

  // Defense-in-depth: auto stock replies require approved_and_auto_stock mode with autoStockReply enabled
  if (request.isAutoStockReply && (account.sendMode !== 'approved_and_auto_stock' || !account.autoStockReply.enabled)) {
    const reason = 'auto_stock_reply_disabled';
    const audit = await triageStore.appendAuditLog({
      eventType: 'send_failed',
      accountId: account.id,
      itemId: request.itemId,
      outboxId,
      actor,
      decision: 'blocked',
      reason,
      meta: { mode, intendedRecipient: request.intendedRecipient },
      timestamp: now,
    });
    return {
      ok: false,
      mode,
      status: 'blocked',
      navigated: false,
      reason,
      auditEntryId: audit.id,
    };
  }

  const text = sanitizeDraftText(request.text);
  if (!text) {
    const audit = await triageStore.appendAuditLog({
      eventType: 'send_failed',
      accountId: account.id,
      itemId: request.itemId,
      outboxId,
      actor,
      decision: 'aborted',
      reason: 'empty_message_text',
      timestamp: now,
    });
    return {
      ok: false,
      mode,
      status: 'aborted',
      navigated: false,
      reason: 'empty_message_text',
      auditEntryId: audit.id,
    };
  }

  const contactKey = request.contactId?.trim() || request.intendedRecipient.trim();

  // 1b. Server-side approval verification for human-approved sends (fail closed against fabricated/replayed/tampered approvalIds)
  if (!request.isAutoStockReply && typeof triageStore.verifyApprovedOutbox === 'function') {
    const verification = await triageStore.verifyApprovedOutbox({
      approvalId: request.approvalId,
      outboxId: request.outboxId,
      accountId: account.id,
      intendedRecipient: request.intendedRecipient,
      contactId: request.contactId,
      text,
    });
    if (!verification.valid) {
      const reason = verification.reason || 'approval_verification_failed';
      const audit = await triageStore.appendAuditLog({
        eventType: 'send_failed',
        accountId: account.id,
        itemId,
        outboxId,
        actor,
        decision: 'blocked',
        reason,
        meta: { mode, approvalId: request.approvalId, intendedRecipient: request.intendedRecipient },
        timestamp: now,
      });
      return {
        ok: false,
        mode,
        status: 'blocked',
        navigated: false,
        reason,
        auditEntryId: audit.id,
      };
    }
    if (verification.outboxId) {
      outboxId = verification.outboxId;
    }
    if (!itemId && verification.itemId) {
      itemId = verification.itemId;
    }
  }

  // 2. Optional navigation (strictly allowlisted origin for this provider)
  let navigated = false;
  if (request.targetUrl && request.targetUrl.trim()) {
    const targetUrl = request.targetUrl.trim();
    if (!isAllowedNotificationOrigin(targetUrl, account.provider)) {
      const audit = await triageStore.appendAuditLog({
        eventType: 'send_failed',
        accountId: account.id,
        itemId: request.itemId,
        outboxId,
        actor,
        decision: 'aborted',
        reason: 'disallowed_target_origin',
        meta: { targetUrl },
        timestamp: now,
      });
      return {
        ok: false,
        mode,
        status: 'aborted',
        navigated: false,
        reason: 'disallowed_target_origin',
        auditEntryId: audit.id,
      };
    }
    if (webContents.getURL() !== targetUrl) {
      await webContents.loadURL(targetUrl);
      navigated = true;
    }
  }

  const config = SOCIAL_PROVIDER_CONFIGS[account.provider];
  const idempotencyKey = crypto
    .createHash('sha256')
    .update(JSON.stringify([account.id, request.approvalId, contactKey, text]))
    .digest('hex');

  // 3. Inspect page for login wall / checkpoint / unexpected UI & verify recipient title BEFORE reserving send quota
  // so an aborted pre-send check never burns a persistent rate-limit slot.
  let inspection: PageInspectionSnapshot;
  try {
    inspection = (await webContents.executeJavaScript<PageInspectionSnapshot>(
      buildPageInspectionScript(config.headerTitleSelectors, config.composerSelectors)
    )) ?? {
      url: webContents.getURL(),
      pageTitle: '',
      headerTitle: '',
      composerFound: false,
      bodySample: '',
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'page_inspection_failed';
    const { autoTripped } = callbacks.onFailureIncrement(account, reason);
    await triageStore.recordOutboxTransition({
      id: outboxId,
      itemId,
      accountId: account.id,
      provider: account.provider,
      recipientId: contactKey,
      idempotencyKey,
      body: text,
      policyTier: request.isAutoStockReply ? 'auto_send' : 'needs_approval',
      status: 'failed_permanent',
      lastError: reason,
      now,
    });
    const audit = await triageStore.appendAuditLog({
      eventType: 'send_failed',
      accountId: account.id,
      itemId,
      outboxId,
      actor,
      decision: 'failed',
      reason,
      meta: { mode, autoTripped },
      timestamp: now,
    });
    return {
      ok: false,
      mode,
      status: 'failed',
      navigated,
      reason,
      autoTripped,
      auditEntryId: audit.id,
    };
  }

  const challenge = detectSiteChallengeOrLoginWall({
    url: inspection.url || webContents.getURL(),
    pageTitle: inspection.pageTitle,
    bodySample: inspection.bodySample,
    composerFound: inspection.composerFound,
  });

  if (challenge.blocked) {
    await callbacks.onChallengeDetected(account, challenge);
    await triageStore.recordOutboxTransition({
      id: outboxId,
      itemId,
      accountId: account.id,
      provider: account.provider,
      recipientId: contactKey,
      idempotencyKey,
      body: text,
      policyTier: request.isAutoStockReply ? 'auto_send' : 'needs_approval',
      status: 'cancelled',
      lastError: challenge.kind ?? 'challenge_detected',
      now,
    });
    const audit = await triageStore.appendAuditLog({
      eventType: 'circuit_opened',
      accountId: account.id,
      itemId,
      outboxId,
      actor,
      decision: 'aborted',
      reason: challenge.kind ?? 'challenge_detected',
      meta: { mode, detail: challenge.detail },
      timestamp: now,
    });
    return {
      ok: false,
      mode,
      status: 'aborted',
      navigated,
      reason: challenge.kind ?? 'challenge_detected',
      challenge,
      autoTripped: true,
      auditEntryId: audit.id,
    };
  }

  // 4. Recipient verification: require active conversation header title (never fall back to generic pageTitle)
  const observedTitle = (inspection.headerTitle || '').trim();
  if (!matchesIntendedRecipient(observedTitle, request.intendedRecipient)) {
    const reason = 'recipient_mismatch';
    const { autoTripped } = callbacks.onFailureIncrement(account, reason);
    await triageStore.recordOutboxTransition({
      id: outboxId,
      itemId,
      accountId: account.id,
      provider: account.provider,
      recipientId: contactKey,
      idempotencyKey,
      body: text,
      policyTier: request.isAutoStockReply ? 'auto_send' : 'needs_approval',
      status: 'cancelled',
      lastError: reason,
      now,
    });
    const audit = await triageStore.appendAuditLog({
      eventType: 'send_failed',
      accountId: account.id,
      itemId,
      outboxId,
      actor,
      decision: 'aborted',
      reason,
      meta: {
        mode,
        intendedRecipient: request.intendedRecipient,
        observedTitle,
        autoTripped,
      },
      timestamp: now,
    });
    return {
      ok: false,
      mode,
      status: 'aborted',
      navigated,
      matchedRecipientTitle: observedTitle,
      reason,
      autoTripped,
      auditEntryId: audit.id,
    };
  }

  // 5. Atomic persistent rate-limit reservation AFTER challenge & recipient checks pass
  // so pre-send aborts never consume a quota slot.
  const quota = await triageStore.checkAndReserveSendQuota({
    accountId: account.id,
    contactId: contactKey,
    isAutoStockReply: Boolean(request.isAutoStockReply),
    now,
  });
  if (!quota.allowed) {
    const audit = await triageStore.appendAuditLog({
      eventType: 'rate_limited',
      accountId: account.id,
      itemId: request.itemId,
      outboxId,
      actor,
      decision: 'blocked',
      reason: quota.reason ?? 'rate_limited',
      meta: {
        mode,
        contactAutoCount24h: quota.contactAutoCount24h,
        accountSendCount1h: quota.accountSendCount1h,
      },
      timestamp: now,
    });
    return {
      ok: false,
      mode,
      status: 'blocked',
      navigated,
      matchedRecipientTitle: observedTitle,
      reason: quota.reason ?? 'rate_limited',
      auditEntryId: audit.id,
    };
  }

  await triageStore.recordOutboxTransition({
    id: outboxId,
    itemId,
    accountId: account.id,
    provider: account.provider,
    recipientId: contactKey,
    idempotencyKey,
    body: text,
    policyTier: request.isAutoStockReply ? 'auto_send' : 'needs_approval',
    status: 'sending',
    approvedBy: actor,
    now,
  });

  await triageStore.appendAuditLog({
    eventType: 'send_started',
    accountId: account.id,
    itemId,
    outboxId,
    actor,
    meta: { mode, intendedRecipient: request.intendedRecipient, navigated },
    timestamp: now,
  });

  // 6. Type text and press Send
  let sendOutcome: { sent?: boolean; reason?: string } = {};
  try {
    sendOutcome =
      (await webContents.executeJavaScript<{ sent?: boolean; reason?: string }>(
        buildApprovedSendScript(config.composerSelectors, config.sendButtonSelectors, text)
      )) ?? {};
  } catch (err) {
    sendOutcome = { sent: false, reason: err instanceof Error ? err.message : 'send_execution_error' };
  }

  if (!sendOutcome.sent) {
    const reason = sendOutcome.reason || 'send_failed';
    const { autoTripped } = callbacks.onFailureIncrement(account, reason);
    await triageStore.recordOutboxTransition({
      id: outboxId,
      itemId,
      accountId: account.id,
      provider: account.provider,
      recipientId: contactKey,
      idempotencyKey,
      body: text,
      policyTier: request.isAutoStockReply ? 'auto_send' : 'needs_approval',
      status: 'failed_permanent',
      lastError: reason,
      now,
    });
    const audit = await triageStore.appendAuditLog({
      eventType: autoTripped ? 'circuit_opened' : 'send_failed',
      accountId: account.id,
      itemId,
      outboxId,
      actor,
      decision: 'failed',
      reason,
      meta: {
        mode,
        intendedRecipient: request.intendedRecipient,
        consecutiveFailures: account.consecutiveSendFailures,
        autoTripThreshold: AUTO_TRIP_FAILURE_THRESHOLD,
        autoTripped,
      },
      timestamp: now,
    });
    return {
      ok: false,
      mode,
      status: 'failed',
      navigated,
      matchedRecipientTitle: observedTitle,
      reason,
      autoTripped,
      auditEntryId: audit.id,
    };
  }

  // 7. Success
  callbacks.onSendSuccess(account);
  await triageStore.recordOutboxTransition({
    id: outboxId,
    itemId,
    accountId: account.id,
    provider: account.provider,
    recipientId: contactKey,
    idempotencyKey,
    body: text,
    policyTier: request.isAutoStockReply ? 'auto_send' : 'needs_approval',
    status: 'sent',
    approvedBy: actor,
    sentAt: now,
    now,
  });
  const audit = await triageStore.appendAuditLog({
    eventType: 'send_succeeded',
    accountId: account.id,
    itemId,
    outboxId,
    actor,
    decision: 'sent',
    meta: {
      mode,
      intendedRecipient: request.intendedRecipient,
      matchedRecipientTitle: observedTitle,
      approvalId: request.approvalId,
      textLength: text.length,
    },
    timestamp: now,
  });

  return {
    ok: true,
    mode,
    status: 'sent',
    navigated,
    matchedRecipientTitle: observedTitle,
    auditEntryId: audit.id,
  };
}
