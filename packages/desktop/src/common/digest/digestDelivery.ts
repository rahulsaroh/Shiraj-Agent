/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { ipcBridge } from '@/common';
import type { DigestSummary } from './types';

export const LATEST_DIGEST_STORAGE_KEY = 'aionui:latest-digest';

type Listener = () => void;
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

let cachedLatestDigest: DigestSummary | null = null;

export function loadLatestDigest(): DigestSummary | null {
  if (cachedLatestDigest) return cachedLatestDigest;
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem(LATEST_DIGEST_STORAGE_KEY);
      if (stored) {
        cachedLatestDigest = JSON.parse(stored) as DigestSummary;
        return cachedLatestDigest;
      }
    }
  } catch (err) {
    console.warn('[DigestDelivery] Failed to read latest digest:', err);
  }
  return null;
}

export function saveLatestDigest(digest: DigestSummary): void {
  cachedLatestDigest = digest;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LATEST_DIGEST_STORAGE_KEY, JSON.stringify(digest));
    }
  } catch (err) {
    console.warn('[DigestDelivery] Failed to save latest digest:', err);
  }
  notify();
}

/**
 * Formats digest summary into a message suitable for Telegram or external channel delivery.
 */
export function formatChannelDigestMessage(digest: DigestSummary): {
  text: string;
  parse_mode: 'Markdown';
} {
  return {
    text: digest.markdown,
    parse_mode: 'Markdown',
  };
}

export type DigestDeliveryOptions = {
  /** Real transport callback for sending a formatted digest to an external channel (e.g. Telegram). */
  deliverToChannel?: (
    channel: string,
    payload: { text: string; parse_mode: 'Markdown' }
  ) => Promise<{ delivered: boolean; error?: string }>;
};

async function invokeMainTelegramDigest(text: string): Promise<{ delivered: boolean; error?: string }> {
  // 1. Electron renderer preload bridge (if available)
  const electronApi =
    typeof window !== 'undefined'
      ? (
          window as unknown as {
            electronAPI?: {
              orgTelegramSendDigest?: (params: { text: string }) => Promise<{ delivered: boolean; error?: string }>;
              invoke?: (channel: string, payload?: unknown) => Promise<{ delivered: boolean; error?: string }>;
            };
          }
        ).electronAPI
      : undefined;

  if (typeof electronApi?.orgTelegramSendDigest === 'function') {
    return electronApi.orgTelegramSendDigest({ text });
  }
  if (typeof electronApi?.invoke === 'function') {
    return electronApi.invoke('org:telegram:sendDigest', { text });
  }

  // 2. WebUI authenticated HTTP bridge fallback
  if (typeof fetch === 'function' && typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/org-remote/webui/telegram/send-digest', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (res.ok) {
        const json = (await res.json()) as { delivered?: boolean; error?: string };
        return { delivered: Boolean(json.delivered), error: json.error };
      }
      return { delivered: false, error: `HTTP ${res.status}` };
    } catch (err) {
      return { delivered: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  return { delivered: false, error: 'No main-process Telegram transport available.' };
}

/**
 * Delivers digest to the in-app Today panel and invokes real main-process
 * delivery for configured external channels (e.g. Telegram). Never reports an
 * external channel in `deliveredChannels` unless the send call actually succeeded.
 */
export async function deliverDigest(
  digest: DigestSummary,
  options?: DigestDeliveryOptions
): Promise<{
  deliveredToTodayPanel: boolean;
  deliveredChannels: string[];
  failedChannels: Array<{ channel: string; error: string }>;
}> {
  // 1. Deliver to in-app Today panel
  saveLatestDigest(digest);
  const deliveredChannels: string[] = ['today_panel'];
  const failedChannels: Array<{ channel: string; error: string }> = [];
  const formatted = formatChannelDigestMessage(digest);

  // 2. Deliver to Telegram via real main-process handler (never fake success on plugin status alone)
  if (options?.deliverToChannel) {
    try {
      const res = await options.deliverToChannel('telegram', formatted);
      if (res.delivered) {
        deliveredChannels.push('telegram');
      } else if (res.error) {
        failedChannels.push({ channel: 'telegram', error: res.error });
      }
    } catch (err) {
      failedChannels.push({ channel: 'telegram', error: err instanceof Error ? err.message : String(err) });
    }
  } else {
    try {
      const plugins = ipcBridge.channel?.getPluginStatus
        ? await ipcBridge.channel.getPluginStatus
            .invoke()
            .catch((): Array<{ enabled?: boolean; connected?: boolean; type?: string; id?: string }> => [])
        : [];
      const hasTelegramPlugin = plugins.some(
        (p) => p.enabled && p.connected && (p.type || p.id || '').toLowerCase().includes('telegram')
      );
      if (hasTelegramPlugin) {
        const sendRes = await invokeMainTelegramDigest(formatted.text);
        if (sendRes.delivered) {
          deliveredChannels.push('telegram');
        } else {
          failedChannels.push({
            channel: 'telegram',
            error: sendRes.error || 'Telegram digest delivery failed.',
          });
        }
      }
    } catch (err) {
      failedChannels.push({ channel: 'telegram', error: err instanceof Error ? err.message : String(err) });
    }
  }

  return {
    deliveredToTodayPanel: true,
    deliveredChannels,
    failedChannels,
  };
}

export function useLatestDigest(): {
  digest: DigestSummary | null;
  refresh: () => void;
} {
  const [digest, setDigest] = useState<DigestSummary | null>(() => loadLatestDigest());

  useEffect(() => {
    const listener = () => setDigest(loadLatestDigest());
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return {
    digest,
    refresh: () => setDigest(loadLatestDigest()),
  };
}
