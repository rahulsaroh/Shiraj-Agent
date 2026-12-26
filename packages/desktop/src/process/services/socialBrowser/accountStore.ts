/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  buildSocialPartition,
  DEFAULT_AUTO_STOCK_REPLY_CONFIG,
  DEFAULT_BAN_RISK_CONSENT,
  DEFAULT_SOCIAL_BROWSER_SETTINGS,
  isSocialProvider,
  SOCIAL_PROVIDER_CONFIGS,
  type SocialAccount,
  type SocialAutoStockClass,
  type SocialBrowserSettings,
  type SocialSendMode,
} from '@/common/socialBrowser';
import { getDataPath } from '@process/utils';
import { createLogger } from '@/common/utils/logger';

const logger = createLogger('socialBrowserAccountStore');

export type PersistedSocialBrowserState = {
  version: 1;
  accounts: SocialAccount[];
  settings: SocialBrowserSettings;
};

export type SocialBrowserStorageAdapter = {
  load: () => PersistedSocialBrowserState;
  save: (state: PersistedSocialBrowserState) => void;
};

const EMPTY_STATE = (): PersistedSocialBrowserState => ({
  version: 1,
  accounts: [],
  settings: { ...DEFAULT_SOCIAL_BROWSER_SETTINGS },
});

function sanitizePersistedState(raw: unknown): PersistedSocialBrowserState {
  if (!raw || typeof raw !== 'object') {
    return EMPTY_STATE();
  }
  const obj = raw as Record<string, unknown>;
  const rawSettings = (obj.settings && typeof obj.settings === 'object' ? obj.settings : {}) as Record<string, unknown>;
  const settings: SocialBrowserSettings = {
    globalPaused: Boolean(rawSettings.globalPaused ?? DEFAULT_SOCIAL_BROWSER_SETTINGS.globalPaused),
    showNativeNotifications:
      typeof rawSettings.showNativeNotifications === 'boolean'
        ? rawSettings.showNativeNotifications
        : DEFAULT_SOCIAL_BROWSER_SETTINGS.showNativeNotifications,
    enableTitleUnreadFallback:
      typeof rawSettings.enableTitleUnreadFallback === 'boolean'
        ? rawSettings.enableTitleUnreadFallback
        : DEFAULT_SOCIAL_BROWSER_SETTINGS.enableTitleUnreadFallback,
  };

  const accounts: SocialAccount[] = [];
  const seenIds = new Set<string>();
  if (Array.isArray(obj.accounts)) {
    for (const item of obj.accounts) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === 'string' ? rec.id.trim() : '';
      const provider = rec.provider;
      if (!id || seenIds.has(id) || !isSocialProvider(provider)) continue;

      let partition: string;
      try {
        partition = buildSocialPartition(provider, id);
      } catch {
        continue;
      }

      seenIds.add(id);
      const defaults = SOCIAL_PROVIDER_CONFIGS[provider];
      const now = Date.now();
      const rawSendMode = rec.sendMode;
      const sendMode: SocialSendMode =
        rawSendMode === 'approved_send' || rawSendMode === 'approved_and_auto_stock' ? rawSendMode : 'prefill_only';
      const rawConsent = (
        rec.banRiskConsent && typeof rec.banRiskConsent === 'object' ? rec.banRiskConsent : {}
      ) as Record<string, unknown>;
      const rawAuto = (
        rec.autoStockReply && typeof rec.autoStockReply === 'object' ? rec.autoStockReply : {}
      ) as Record<string, unknown>;
      const allowedClasses = Array.isArray(rawAuto.allowedClasses)
        ? rawAuto.allowedClasses.filter((c): c is SocialAutoStockClass => c === 'noise' || c === 'low_value')
        : [...DEFAULT_AUTO_STOCK_REPLY_CONFIG.allowedClasses];
      const whitelistedContacts = Array.isArray(rawAuto.whitelistedContacts)
        ? rawAuto.whitelistedContacts.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
        : [];
      const consentAccepted = Boolean(rawConsent.accepted);

      accounts.push({
        id,
        provider,
        label: typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim().slice(0, 80) : defaults.displayName,
        partition,
        muted: Boolean(rec.muted),
        enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
        unreadCount:
          typeof rec.unreadCount === 'number' && Number.isFinite(rec.unreadCount)
            ? Math.max(0, Math.floor(rec.unreadCount))
            : 0,
        lastUrl: typeof rec.lastUrl === 'string' && rec.lastUrl.trim() ? rec.lastUrl.trim() : defaults.defaultUrl,
        lastTitle: typeof rec.lastTitle === 'string' ? rec.lastTitle.slice(0, 160) : defaults.displayName,
        lastNotificationAt:
          typeof rec.lastNotificationAt === 'number' && Number.isFinite(rec.lastNotificationAt)
            ? rec.lastNotificationAt
            : null,
        // Never allow elevated sendMode without recorded ban-risk consent
        sendMode: consentAccepted ? sendMode : 'prefill_only',
        sendKillSwitch: Boolean(rec.sendKillSwitch),
        consecutiveSendFailures:
          typeof rec.consecutiveSendFailures === 'number' && Number.isFinite(rec.consecutiveSendFailures)
            ? Math.max(0, Math.floor(rec.consecutiveSendFailures))
            : 0,
        autoTripReason: typeof rec.autoTripReason === 'string' ? rec.autoTripReason : null,
        banRiskConsent: consentAccepted
          ? {
              accepted: true,
              acceptedAt:
                typeof rawConsent.acceptedAt === 'number' && Number.isFinite(rawConsent.acceptedAt)
                  ? rawConsent.acceptedAt
                  : now,
              version: typeof rawConsent.version === 'string' ? rawConsent.version : null,
            }
          : { ...DEFAULT_BAN_RISK_CONSENT },
        autoStockReply: {
          enabled: consentAccepted && Boolean(rawAuto.enabled),
          template:
            typeof rawAuto.template === 'string' && rawAuto.template.trim()
              ? rawAuto.template.trim().slice(0, 500)
              : DEFAULT_AUTO_STOCK_REPLY_CONFIG.template,
          allowedClasses:
            allowedClasses.length > 0 ? allowedClasses : [...DEFAULT_AUTO_STOCK_REPLY_CONFIG.allowedClasses],
          whitelistedContacts,
        },
        createdAt: typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : now,
        updatedAt: typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : now,
      });
    }
  }

  return {
    version: 1,
    accounts,
    settings,
  };
}

/**
 * Local-only JSON file storage under `<userData>/social-browser-state.json` using atomic temp-file rename.
 */
export class FileSocialBrowserStorage implements SocialBrowserStorageAdapter {
  private readonly filePath: string;

  constructor(filePath?: string) {
    this.filePath = filePath ?? path.join(getDataPath(), 'social-browser-state.json');
  }

  public load(): PersistedSocialBrowserState {
    try {
      if (!fs.existsSync(this.filePath)) {
        return EMPTY_STATE();
      }
      const text = fs.readFileSync(this.filePath, 'utf8');
      return sanitizePersistedState(JSON.parse(text));
    } catch (err) {
      logger.warn('[FileSocialBrowserStorage] Failed to load state; starting clean:', err);
      return EMPTY_STATE();
    }
  }

  public save(state: PersistedSocialBrowserState): void {
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(sanitizePersistedState(state), null, 2), 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch (err) {
      logger.warn('[FileSocialBrowserStorage] Failed to save state:', err);
    }
  }
}

export class MemorySocialBrowserStorage implements SocialBrowserStorageAdapter {
  private state: PersistedSocialBrowserState;

  constructor(initial?: Partial<PersistedSocialBrowserState>) {
    this.state = sanitizePersistedState(initial ?? EMPTY_STATE());
  }

  public load(): PersistedSocialBrowserState {
    return sanitizePersistedState(this.state);
  }

  public save(state: PersistedSocialBrowserState): void {
    this.state = sanitizePersistedState(state);
  }
}
