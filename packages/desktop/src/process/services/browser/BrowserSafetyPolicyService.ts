/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { BrowserProfileMode } from '@/common/browser/types';

export const BLOCKED_PASSWORD_MANAGER_DOMAINS: readonly string[] = [
  '1password.com',
  '1password.eu',
  '1password.ca',
  'bitwarden.com',
  'bitwarden.eu',
  'lastpass.com',
  'dashlane.com',
  'keepersecurity.com',
  'keepersecurity.eu',
  'nordpass.com',
  'pass.proton.me',
  'roboform.com',
  'enpass.io',
  'keepass.info',
  'keepassxc.org',
  'passwords.google.com',
];

export const BLOCKED_PASSWORD_MANAGER_PATHS: readonly { domain: string; pathPrefix: string }[] = [
  { domain: 'proton.me', pathPrefix: '/pass' },
  { domain: 'icloud.com', pathPrefix: '/passwords' },
];

const PASTE_MODIFIER_KEYS = new Set([
  'ctrl',
  'control',
  'cmd',
  'command',
  'meta',
  'super',
  'commandorcontrol',
  'controlormeta',
]);

function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.+$/, '');
}

function parseTargetUrl(targetUrl: string): { hostname: string; pathname: string } | null {
  const trimmed = (targetUrl || '').trim();
  if (!trimmed || trimmed === 'about:blank' || trimmed.startsWith('about:')) {
    return null;
  }

  let urlWithScheme = trimmed;
  if (!/^https?:\/\//i.test(urlWithScheme) && !/^file:\/\//i.test(urlWithScheme)) {
    urlWithScheme = `https://${urlWithScheme}`;
  }

  const parsed = new URL(urlWithScheme);
  if (parsed.protocol === 'file:') {
    return { hostname: '', pathname: parsed.pathname.toLowerCase() };
  }

  return {
    hostname: normalizeHostname(parsed.hostname),
    pathname: parsed.pathname.toLowerCase(),
  };
}

function matchesDomainPattern(hostname: string, pattern: string): boolean {
  const cleanPattern = normalizeHostname(pattern);
  if (!cleanPattern) return false;

  // Wildcard support: *.example.com or .example.com
  if (cleanPattern.startsWith('*.')) {
    const rootDomain = cleanPattern.slice(2);
    return Boolean(rootDomain) && (hostname === rootDomain || hostname.endsWith(`.${rootDomain}`));
  }
  if (cleanPattern.startsWith('.')) {
    const rootDomain = cleanPattern.slice(1);
    return Boolean(rootDomain) && (hostname === rootDomain || hostname.endsWith(`.${rootDomain}`));
  }
  // Exact match or subdomains
  return hostname === cleanPattern || hostname.endsWith(`.${cleanPattern}`);
}

export class BrowserSafetyPolicyService {
  /**
   * Check whether a URL targets a built-in password-manager vault domain or path.
   */
  public isPasswordManagerUrl(targetUrl: string): boolean {
    try {
      const parsed = parseTargetUrl(targetUrl);
      if (!parsed || !parsed.hostname) {
        return false;
      }

      if (BLOCKED_PASSWORD_MANAGER_DOMAINS.some((domain) => matchesDomainPattern(parsed.hostname, domain))) {
        return true;
      }

      return BLOCKED_PASSWORD_MANAGER_PATHS.some(
        ({ domain, pathPrefix }) =>
          matchesDomainPattern(parsed.hostname, domain) &&
          (parsed.pathname === pathPrefix || parsed.pathname.startsWith(`${pathPrefix}/`))
      );
    } catch {
      return false;
    }
  }

  /**
   * Check if a keyboard shortcut string represents a system paste chord
   * (Ctrl+V, Cmd+V, Meta+V, Shift+Insert, etc., including Shift/Alt variants).
   */
  public isPasteShortcut(key: string): boolean {
    const raw = (key || '').trim();
    if (!raw) return false;

    const tokens = raw
      .split('+')
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean);

    if (tokens.length < 2) {
      return false;
    }

    const hasPrimaryModifier = tokens.some((token) => PASTE_MODIFIER_KEYS.has(token));
    if (hasPrimaryModifier && tokens.includes('v')) {
      return true;
    }

    if (tokens.includes('shift') && (tokens.includes('insert') || tokens.includes('ins'))) {
      return true;
    }

    return false;
  }

  /**
   * Blocks agent-driven keyboard actions from invoking system paste shortcuts
   * to prevent accidental clipboard secret exfiltration.
   */
  public assertKeyboardActionAllowed(key: string, profileName?: string): void {
    if (this.isPasteShortcut(key)) {
      throw new Error(
        `Action blocked: Paste shortcut "${key}" is prohibited for automated browser actions on profile "${profileName || 'active'}" to prevent clipboard secret exfiltration.`
      );
    }
  }

  /**
   * Check if a URL hostname matches the profile's allowed domains.
   * When no explicit allowedDomains policy is configured, built-in
   * password-manager vault domains are blocked fail-closed.
   */
  public isDomainAllowed(targetUrl: string, allowedDomains?: string[]): boolean {
    const trimmed = (targetUrl || '').trim();
    if (!trimmed || trimmed === 'about:blank' || trimmed.startsWith('about:')) {
      return true;
    }

    const hasExplicitPolicy = Boolean(allowedDomains && allowedDomains.some((p) => p.trim().length > 0));
    if (!hasExplicitPolicy) {
      return !this.isPasswordManagerUrl(trimmed);
    }

    try {
      const parsed = parseTargetUrl(trimmed);
      if (!parsed) {
        return true;
      }

      for (const pattern of allowedDomains || []) {
        if (matchesDomainPattern(parsed.hostname, pattern)) {
          return true;
        }
      }

      return false;
    } catch {
      return false;
    }
  }

  /**
   * Throws an error if the URL domain is blocked by the default password-manager
   * vault blocklist or outside the profile's explicit allowlist.
   */
  public assertDomainAllowed(targetUrl: string, allowedDomains?: string[], profileName?: string): void {
    if (!this.isDomainAllowed(targetUrl, allowedDomains)) {
      let hostname = targetUrl;
      try {
        const parsed = parseTargetUrl(targetUrl);
        if (parsed?.hostname) {
          hostname = parsed.hostname;
        }
      } catch {
        // Ignored
      }

      const hasExplicitPolicy = Boolean(allowedDomains && allowedDomains.some((p) => p.trim().length > 0));
      if (!hasExplicitPolicy && this.isPasswordManagerUrl(targetUrl)) {
        throw new Error(
          `Navigation blocked: Password-manager vault domain "${hostname}" is blocked by default safety policy for profile "${profileName || 'active'}". Configure an explicit allowlist policy to permit access.`
        );
      }

      throw new Error(
        `Navigation blocked: Domain "${hostname}" is not in the allowlist for profile "${profileName || 'active'}". Navigation is prohibited.`
      );
    }
  }

  /**
   * Enforces Research vs Act mode restrictions.
   * In Research mode, no form submissions, uploads, or state-changing actions are permitted.
   */
  public assertModePermitsAction(
    action: string,
    mode?: BrowserProfileMode,
    profileName?: string,
    params?: Record<string, unknown>
  ): void {
    if (mode !== 'research') {
      return;
    }

    // Always disallowed in Research mode
    const strictlyDisallowedActions = ['uploadFile', 'type', 'select'];
    if (strictlyDisallowedActions.includes(action)) {
      throw new Error(
        `Action blocked: Profile "${profileName || 'active'}" is in Research mode (read-only). State-changing action "${action}" is prohibited.`
      );
    }

    // Check click targets for state-changing forms/buttons
    if (action === 'click' && params) {
      const locatorStr = JSON.stringify(params).toLowerCase();
      const stateChangingKeywords = [
        'type="submit"',
        'submit',
        'post',
        'publish',
        'delete',
        'remove',
        'save',
        'checkout',
        'buy',
        'pay',
        'confirm',
        'update',
      ];

      for (const kw of stateChangingKeywords) {
        if (locatorStr.includes(kw)) {
          throw new Error(
            `Action blocked: Profile "${profileName || 'active'}" is in Research mode (read-only). State-changing click on "${kw}" is prohibited.`
          );
        }
      }
    }

    // Check evaluate script for mutations
    if (action === 'evaluate' && params && typeof params.script === 'string') {
      const script = params.script.toLowerCase();
      if (
        script.includes('.submit(') ||
        script.includes('fetch(') ||
        script.includes('xmlhttprequest') ||
        script.includes('.click(') ||
        script.includes('.value =')
      ) {
        throw new Error(
          `Action blocked: Profile "${profileName || 'active'}" is in Research mode (read-only). Mutating script execution is prohibited.`
        );
      }
    }
  }
}

let browserSafetyPolicyServiceInstance: BrowserSafetyPolicyService | null = null;

export function getBrowserSafetyPolicyService(): BrowserSafetyPolicyService {
  if (!browserSafetyPolicyServiceInstance) {
    browserSafetyPolicyServiceInstance = new BrowserSafetyPolicyService();
  }
  return browserSafetyPolicyServiceInstance;
}
