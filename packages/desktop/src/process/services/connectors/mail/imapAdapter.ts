/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import tls from 'node:tls';
import type { EcoInboxEvent } from '@/common/triage/types';
import { TriageRepository } from '../../triage/triageRepository';
import { connectorCredentialVault, type ConnectorCredentialVault } from '../connectorCredentialVault';
import { connectorRuntime, createConnectorHttpError, type ConnectorRuntime } from '../connectorRuntime';
import { mapRuntimeStatusToAccountStatus } from './gmailTokenResolver';
import {
  buildMailInboxEventInput,
  detectSocialMailMirrorSignal,
  extractDeterministicMailHeaders,
  parseMailAddressHeader,
} from './mailNotificationParser';
import type { AccountSyncResult, ImapAccountSecret, NormalizedMailRecord, ReadOnlyAccountSyncOptions } from './types';

const IMAP_QUOTA_POLICY = { dailyLimit: 500, softCeilingRatio: 0.9 };

export type ImapFetchSessionResult = {
  uidValidity: string;
  highestUid: number;
  messages: Array<{
    uid: number;
    flags: string[];
    from: string;
    subject: string;
    date: string;
    listUnsubscribe?: string;
    autoSubmitted?: string;
    precedence?: string;
    snippet: string;
  }>;
};

/** Injectable IMAP read-only transport so tests never require a live IMAP server. */
export type ImapReadOnlyFetcher = (params: {
  secret: ImapAccountSecret;
  lastUidValidity: string | null;
  lastUid: number;
  maxResults: number;
}) => Promise<ImapFetchSessionResult>;

/** Escape an IMAP quoted string, rejecting any CR/LF/NUL control characters to prevent command injection. */
export function escapeImapQuoted(value: string): string {
  if (value.includes('\r') || value.includes('\n') || value.includes('\0')) {
    throw createConnectorHttpError('Invalid IMAP parameter: CR/LF/NUL control characters are forbidden.', {
      httpStatus: 400,
    });
  }
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function parseHeaderField(block: string, fieldName: string): string {
  const re = new RegExp(`^${fieldName}:\\s*(.+)$`, 'im');
  const m = re.exec(block);
  return m ? m[1].trim() : '';
}

/**
 * Zero-dependency Node TLS IMAP4rev1 read-only fetcher.
 * Strictly uses `EXAMINE` (read-only) and `BODY.PEEK[...]` so the server never flips `\\Seen` flags.
 */
export async function fetchImapReadOnlyViaTls(params: {
  secret: ImapAccountSecret;
  lastUidValidity: string | null;
  lastUid: number;
  maxResults: number;
}): Promise<ImapFetchSessionResult> {
  const { secret } = params;
  const mailbox = secret.mailbox?.trim() || 'INBOX';

  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host: secret.host,
      port: secret.port || 993,
      servername: secret.host,
      rejectUnauthorized: true,
    });

    socket.setTimeout(15_000, () => {
      socket.destroy();
      reject(createConnectorHttpError(`IMAP timeout connecting to ${secret.host}`, { isOffline: true }));
    });

    let buffer = '';
    let tagCounter = 0;
    let pendingTag: string | null = null;
    let pendingIsLogin = false;
    let pendingResolve: ((resp: string) => void) | null = null;
    let pendingReject: ((err: Error) => void) | null = null;
    let greetingReceived = false;

    const sendCommand = (cmd: string): Promise<string> =>
      new Promise((res, rej) => {
        tagCounter += 1;
        pendingTag = `A${String(tagCounter).padStart(4, '0')}`;
        pendingIsLogin = /^LOGIN\b/i.test(cmd);
        pendingResolve = res;
        pendingReject = rej;
        socket.write(`${pendingTag} ${cmd}\r\n`);
      });

    socket.on('error', (err) => {
      const wrapped = createConnectorHttpError(`IMAP connection failed: ${err.message}`, { isOffline: true });
      if (pendingReject) pendingReject(wrapped);
      else reject(wrapped);
    });

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (!greetingReceived) {
        if (buffer.includes('\r\n')) {
          greetingReceived = true;
          buffer = buffer.slice(buffer.indexOf('\r\n') + 2);
          void runSession().then(resolve).catch(reject);
        }
        return;
      }

      if (pendingTag) {
        const taggedLineRe = new RegExp(`^${pendingTag} (OK|NO|BAD)(.*)$`, 'm');
        const m = taggedLineRe.exec(buffer);
        if (m) {
          const fullResp = buffer;
          buffer = '';
          const r = pendingResolve;
          const rej = pendingReject;
          const wasLogin = pendingIsLogin;
          pendingTag = null;
          pendingIsLogin = false;
          pendingResolve = null;
          pendingReject = null;
          if (m[1] === 'OK') {
            r?.(fullResp);
          } else {
            const status =
              wasLogin || m[2].toLowerCase().includes('auth') || m[2].toLowerCase().includes('login') ? 401 : 502;
            rej?.(createConnectorHttpError(`IMAP command rejected (${m[1]}): ${m[2].trim()}`, { httpStatus: status }));
          }
        }
      }
    });

    async function runSession(): Promise<ImapFetchSessionResult> {
      try {
        await sendCommand(`LOGIN ${escapeImapQuoted(secret.username)} ${escapeImapQuoted(secret.password)}`);
        const examineResp = await sendCommand(`EXAMINE ${escapeImapQuoted(mailbox)}`);
        const uvMatch = /UIDVALIDITY\s+(\d+)/i.exec(examineResp);
        const uidValidity = uvMatch ? uvMatch[1] : '0';

        const sameValidity = params.lastUidValidity === uidValidity && params.lastUid > 0;
        const searchCmd = sameValidity ? `UID SEARCH UID ${params.lastUid + 1}:*` : 'UID SEARCH ALL';
        const searchResp = await sendCommand(searchCmd);
        const searchLine = /^\* SEARCH(.*)$/m.exec(searchResp)?.[1]?.trim() ?? '';
        const allUids = searchLine
          .split(/\s+/)
          .map((n) => Number(n))
          .filter((n) => Number.isFinite(n) && n > (sameValidity ? params.lastUid : 0));
        // On incremental sync, process oldest unseen UIDs first so highestUid never skips unread middle messages.
        const selectedUids = sameValidity ? allUids.slice(0, params.maxResults) : allUids.slice(-params.maxResults);

        const messages: ImapFetchSessionResult['messages'] = [];
        for (const uid of selectedUids) {
          const fetchResp = await sendCommand(
            `UID FETCH ${uid} (FLAGS BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE LIST-UNSUBSCRIBE AUTO-SUBMITTED PRECEDENCE)] BODY.PEEK[TEXT]<0.280>)`
          );
          const flagsMatch = /FLAGS \(([^)]*)\)/i.exec(fetchResp);
          const flags = flagsMatch ? flagsMatch[1].split(/\s+/).filter(Boolean) : [];
          const from = parseHeaderField(fetchResp, 'From');
          const subject = parseHeaderField(fetchResp, 'Subject');
          const date = parseHeaderField(fetchResp, 'Date');
          const listUnsubscribe = parseHeaderField(fetchResp, 'List-Unsubscribe') || undefined;
          const autoSubmitted = parseHeaderField(fetchResp, 'Auto-Submitted') || undefined;
          const precedence = parseHeaderField(fetchResp, 'Precedence') || undefined;

          const textIdx = fetchResp.indexOf('BODY[TEXT]<0>');
          let snippet = '';
          if (textIdx >= 0) {
            const afterTag = fetchResp.slice(textIdx);
            const firstNewline = afterTag.indexOf('\r\n');
            if (firstNewline >= 0) {
              snippet = afterTag
                .slice(firstNewline + 2)
                .replace(/\r?\n\)\r?\nA\d{4} OK[\s\S]*$/m, '')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 280);
            }
          }

          messages.push({
            uid,
            flags,
            from,
            subject,
            date,
            listUnsubscribe,
            autoSubmitted,
            precedence,
            snippet,
          });
        }

        await sendCommand('LOGOUT').catch((): string => '');
        socket.end();

        const highestUid = selectedUids.length > 0 ? Math.max(...selectedUids) : sameValidity ? params.lastUid : 0;
        return { uidValidity, highestUid, messages };
      } catch (err) {
        socket.destroy();
        throw err;
      }
    }
  });
}

/**
 * Generic read-only IMAP4rev1 adapter (iCloud, Yahoo, Fastmail, Zoho, Proton Bridge, custom domains, Gmail App Password).
 * Tracks `UIDVALIDITY:HIGHEST_UID` in `eco_connected_accounts.sync_cursor` and never marks messages as read.
 */
export class ImapInboxAdapter {
  private readonly triageRepo: TriageRepository;
  private readonly runtime: ConnectorRuntime;
  private readonly vault: ConnectorCredentialVault;
  private readonly fetcher: ImapReadOnlyFetcher;

  constructor(options?: {
    triageRepo?: TriageRepository;
    runtime?: ConnectorRuntime;
    vault?: ConnectorCredentialVault;
    fetcher?: ImapReadOnlyFetcher;
  }) {
    this.triageRepo = options?.triageRepo ?? TriageRepository.getInstance();
    this.runtime = options?.runtime ?? connectorRuntime;
    this.vault = options?.vault ?? connectorCredentialVault;
    this.fetcher = options?.fetcher ?? fetchImapReadOnlyViaTls;
  }

  public async syncAccount(options: ReadOnlyAccountSyncOptions): Promise<AccountSyncResult> {
    const nowMs = options.nowMs ?? Date.now();
    const { account } = options;
    const vaultId = account.credentialVaultId || account.id;
    const maxResults = Math.max(1, Math.min(50, options.maxResults ?? 25));

    const [cursorUv, cursorUidRaw] = (account.syncCursor ?? '').split(':');
    const lastUidValidity = cursorUv?.trim() || null;
    const lastUid = Number(cursorUidRaw ?? 0) || 0;

    const exec = await this.runtime.executeWithCache<{
      records: NormalizedMailRecord[];
      nextCursor: string | null;
    }>(
      {
        connectorId: account.connectorId,
        connectorType: 'imap',
        label: account.displayName,
        entityKey: 'inbox_delta',
        quotaCost: 1,
        isBackground: options.isBackground !== false,
        quotaPolicy: IMAP_QUOTA_POLICY,
        now: nowMs,
      },
      async () => {
        const secret = await this.vault.getJsonSecret<ImapAccountSecret>(vaultId);
        if (!secret?.host || !secret?.username || !secret?.password) {
          throw createConnectorHttpError(`IMAP credentials missing for ${vaultId}.`, { httpStatus: 401 });
        }

        const session = await this.fetcher({
          secret,
          lastUidValidity,
          lastUid,
          maxResults,
        });

        const records: NormalizedMailRecord[] = session.messages.map((m): NormalizedMailRecord => {
          const { senderName, senderHandle } = parseMailAddressHeader(m.from);
          const parsedTs = m.date ? Date.parse(m.date) : nowMs;
          const isUnread = !m.flags.some((f) => f.toLowerCase() === '\\seen');
          const hdrMap: Record<string, string | undefined> = {
            from: m.from,
            'list-unsubscribe': m.listUnsubscribe,
            'auto-submitted': m.autoSubmitted,
            precedence: m.precedence,
          };

          return {
            externalId: `imap:${session.uidValidity}:${m.uid}`,
            threadId: null,
            senderId: senderHandle,
            senderName,
            senderHandle,
            subject: m.subject || null,
            bodySnippet: m.snippet,
            receivedAt: Number.isFinite(parsedTs) ? parsedTs : nowMs,
            isUnread,
            deepLinkUrl: null,
            headers: extractDeterministicMailHeaders((k) => hdrMap[k.toLowerCase()], senderHandle),
          };
        });

        return {
          records,
          nextCursor: `${session.uidValidity}:${session.highestUid}`,
        };
      }
    );

    const events: EcoInboxEvent[] = [];
    let ingestedCount = 0;
    let dedupedCount = 0;

    if (!exec.fromCache && exec.data) {
      for (const record of exec.data.records) {
        const res = await this.triageRepo.insertInboxEvent(
          buildMailInboxEventInput({
            accountId: account.id,
            provider: 'imap',
            source: 'imap',
            record,
          })
        );
        events.push(res.event);
        if (res.inserted) ingestedCount += 1;
        else dedupedCount += 1;

        const socialSignal = detectSocialMailMirrorSignal(record);
        if (socialSignal) {
          await this.triageRepo.insertInboxEvent({
            accountId: `${socialSignal.provider}:${account.externalAccountId}`,
            domain: 'social',
            channel: socialSignal.channel,
            provider: socialSignal.provider,
            source: 'mail_mirror',
            itemKind: socialSignal.itemKind,
            externalId: `mailmirror:${record.externalId}`,
            senderName: socialSignal.senderName,
            senderHandle: record.senderHandle,
            subject: socialSignal.subject,
            bodySnippet: socialSignal.bodySnippet,
            receivedAt: record.receivedAt,
            isUnread: record.isUnread,
            deepLinkUrl: null,
            autoEnsureAccount: {
              externalAccountId: account.externalAccountId,
              accountHandle: `${account.accountHandle} (${socialSignal.channel} alerts)`,
              displayName: `${socialSignal.channel === 'instagram' ? 'Instagram' : 'Facebook'} Mail Alerts (${account.accountHandle})`,
            },
          });
        }
      }

      await this.triageRepo.updateAccountSyncState(account.id, {
        status: 'live',
        syncCursor: exec.data.nextCursor,
        lastSyncedAt: nowMs,
        lastError: null,
      });
    } else if (exec.lastError) {
      await this.triageRepo.updateAccountSyncState(account.id, {
        status: mapRuntimeStatusToAccountStatus(exec.sourceStatus, exec.lastError),
        lastError: exec.lastError,
      });
    }

    return {
      accountId: account.id,
      provider: 'imap',
      ingestedCount,
      dedupedCount,
      nextCursor: exec.data?.nextCursor ?? account.syncCursor,
      sourceStatus: exec.sourceStatus,
      fromCache: exec.fromCache,
      lastError: exec.lastError,
      events,
    };
  }
}
