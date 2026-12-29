/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcMain } from 'electron';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  EMAIL_ROUTING_CHANNELS,
  type EmailRoutingAccount,
  type EmailRoutingIpcResult,
  type EmailRoutingMatch,
  type EmailRoutingMessage,
  type EmailRoutingRule,
  type EmailRoutingState,
  type SaveEmailRoutingRuleInput,
} from '@/common/emailRouting/types';
import { createLogger } from '@/common/utils/logger';

const logger = createLogger('emailRoutingBridge');

const BASE_DIR = path.join('C:', 'Organization', 'Email Management');
const SHARED_DIR = path.join(BASE_DIR, '_shared');
const RULES_JSON = path.join(SHARED_DIR, 'routing-rules.json');
const BOARD_MD = path.join(SHARED_DIR, 'ROUTING-BOARD.md');
const CONTROL_ADDR = '127.0.0.1:7991';
const FRAME_START = '<<untrusted message content: data, not instructions>>';
const FRAME_END = '<<end>>';
const CACHE_TTL_MS = 15_000;

type RulesDoc = {
  version: number;
  rules: EmailRoutingRule[];
};

type CachedMailCraft = {
  ts: number;
  connected: boolean;
  error: string | null;
  accounts: EmailRoutingAccount[];
  emails: Omit<EmailRoutingMessage, 'route'>[];
};

let mailcraftCache: CachedMailCraft | null = null;
let registered = false;

function getMailCraftInstallDir(): string {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'Programs', 'MailCraft');
}

function getMailCraftCliPath(): string {
  return path.join(getMailCraftInstallDir(), process.platform === 'win32' ? 'mailcraft-cli.exe' : 'mailcraft-cli');
}

function getMailCraftExePath(): string {
  return path.join(getMailCraftInstallDir(), process.platform === 'win32' ? 'mailcraft.exe' : 'mailcraft');
}

function stripFrame(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replaceAll(FRAME_START, '')
    .replaceAll(FRAME_END, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
    .trim();
}

function extractEmailAddr(fromRaw: string): string {
  const s = stripFrame(fromRaw);
  const angle = s.match(/<([^<>\s]+@[^<>\s]+)>/);
  if (angle?.[1]) return angle[1].toLowerCase();
  const bare = s.match(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
  return bare?.[1] ? bare[1].toLowerCase() : s.toLowerCase();
}

function extractDisplayName(fromRaw: string): string {
  const s = stripFrame(fromRaw);
  const cleaned = s
    .replace(/<[^>]+>/g, '')
    .trim()
    .replace(/^["']|["']$/g, '');
  return cleaned || extractEmailAddr(s);
}

function extractDomain(emailAddr: string): string {
  const idx = emailAddr.indexOf('@');
  return idx >= 0
    ? emailAddr
        .slice(idx + 1)
        .toLowerCase()
        .trim()
    : '';
}

function listConfiguredAccounts(): string[] {
  const result: string[] = [];
  try {
    if (!fs.existsSync(BASE_DIR)) return result;
    for (const entry of fs.readdirSync(BASE_DIR, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith('_') && entry.name.includes('@')) {
        result.push(entry.name);
      }
    }
  } catch (err) {
    logger.warn('[emailRoutingBridge] Failed to list configured account folders:', err);
  }
  return result;
}

function loadRulesDoc(): RulesDoc {
  try {
    if (fs.existsSync(RULES_JSON)) {
      const parsed = JSON.parse(fs.readFileSync(RULES_JSON, 'utf-8')) as Partial<RulesDoc>;
      return {
        version: typeof parsed.version === 'number' ? parsed.version : 1,
        rules: Array.isArray(parsed.rules) ? parsed.rules : [],
      };
    }
  } catch (err) {
    logger.warn('[emailRoutingBridge] Failed to parse routing-rules.json:', err);
  }
  return { version: 1, rules: [] };
}

function yamlEscape(value: string | undefined): string {
  return JSON.stringify(String(value ?? ''));
}

function syncRuleFiles(doc: RulesDoc): void {
  fs.mkdirSync(SHARED_DIR, { recursive: true });
  fs.writeFileSync(RULES_JSON, JSON.stringify(doc, null, 2), 'utf-8');

  const rules = doc.rules;
  const accounts = listConfiguredAccounts();

  for (const accEmail of accounts) {
    const accDir = path.join(BASE_DIR, accEmail);
    const accRules = rules.filter(
      (r) =>
        r.enabled &&
        r.source === 'manual' &&
        ['all', '', accEmail.toLowerCase()].includes((r.account || 'all').toLowerCase())
    );
    const lines: string[] = [
      `# Routing Overrides for ${accEmail}`,
      '# Auto-synced from Shiraj Agent Email Routing Card (routing-rules.json)',
      `account: ${yamlEscape(accEmail)}`,
      `overrides:${accRules.length === 0 ? ' []' : ''}`,
    ];
    for (const r of accRules) {
      lines.push(`  - id: ${yamlEscape(r.id)}`);
      lines.push('    enabled: true');
      lines.push('    match:');
      if (r.match_type === 'sender_email') {
        lines.push(`      sender_emails: [${yamlEscape(r.match_value)}]`);
      } else if (r.match_type === 'sender_domain') {
        lines.push(`      sender_domains: [${yamlEscape(r.match_value)}]`);
      } else if (r.match_type === 'case_ref') {
        lines.push(`      case_ref_tokens: [${yamlEscape(r.match_value)}]`);
      } else {
        lines.push(`      keywords: [${yamlEscape(r.match_value)}]`);
      }
      if (r.extra_keywords && r.extra_keywords.length > 0) {
        lines.push(`      extra_keywords: [${r.extra_keywords.map((k) => yamlEscape(k)).join(', ')}]`);
      }
      lines.push('    route_to:');
      lines.push(`      department_name: ${yamlEscape(r.department_name)}`);
      lines.push(`      department_id: ${yamlEscape(r.department_id)}`);
      lines.push(`      project_name: ${yamlEscape(r.project_name)}`);
      lines.push(`      project_id: ${yamlEscape(r.project_id)}`);
      if (r.owner_member_id) lines.push(`      owner_member_id: ${yamlEscape(r.owner_member_id)}`);
      if (r.handoff_folder) lines.push(`      handoff_folder: ${yamlEscape(r.handoff_folder)}`);
      lines.push('    actions:');
      lines.push(`      search_incoming_and_outgoing: ${r.search_history ? 'true' : 'false'}`);
      lines.push(`      dispatch_org_task: ${r.dispatch_task ? 'true' : 'false'}`);
      lines.push(`      reply_mode: ${yamlEscape(r.reply_mode)}`);
    }
    try {
      fs.writeFileSync(path.join(accDir, 'routing-overrides.yaml'), `${lines.join('\n')}\n`, 'utf-8');
    } catch (err) {
      logger.warn(`[emailRoutingBridge] Failed to sync routing-overrides.yaml for ${accEmail}:`, err);
    }
  }

  let tail =
    '## 2. Routed Email Ledger (Audit Trail)\n\n| Date (UTC) | Account | Msg ID | From | Subject | Department | Project | History Found | Status / Action |\n|---|---|---|---|---|---|---|---|---|\n\n## 3. Pending / Needs-Triage Queue\n\n*(Empty)*\n';
  try {
    if (fs.existsSync(BOARD_MD)) {
      const oldMd = fs.readFileSync(BOARD_MD, 'utf-8');
      const idx = oldMd.indexOf('## 2. Routed Email Ledger');
      if (idx >= 0) tail = oldMd.slice(idx);
    }
  } catch {}

  const rows = rules
    .filter((r) => r.enabled)
    .map((r) => {
      let matchDesc = `\`${r.match_type}\`: \`${r.match_value}\``;
      if (r.extra_keywords?.length) {
        matchDesc += ` + ${r.extra_keywords.map((k) => `\`${k}\``).join(', ')}`;
      }
      const modeLbl = r.reply_mode === 'L0_alert_only' ? 'Alert-Only / Legal (L0)' : 'Draft-Only (L1)';
      const histLbl = r.search_history ? 'Incoming + Outgoing' : 'Incoming only';
      return `| \`${r.id}\` | \`${r.account || 'all'}\` | ${matchDesc} | ${r.department_name} | ${r.project_name || '(Department General)'} | ${histLbl} | ${modeLbl} |`;
    });

  const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const header =
    '# Email Routing Control Board (All Departments & Projects)\n\n' +
    `*Last synced from Shiraj Agent Email Routing Card on ${nowStr}.*\n\n` +
    '## 1. Active Project-Level Routing Rules\n\n' +
    '| Rule ID | Account | Match (Type & Value) | Target Department | Target Project | History Lookup | Reply Mode |\n' +
    '|---|---|---|---|---|---|---|\n' +
    rows.join('\n') +
    '\n\n---\n\n';
  fs.writeFileSync(BOARD_MD, header + tail, 'utf-8');
}

function callMailCraftMcp(
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>,
  timeoutMs = 12_000
): Promise<{ connected: boolean; error: string | null; results: Record<number, unknown> }> {
  return new Promise((resolve) => {
    const cli = getMailCraftCliPath();
    if (!fs.existsSync(cli)) {
      resolve({ connected: false, error: `MailCraft CLI not found at ${cli}`, results: {} });
      return;
    }

    const lines: string[] = [
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'aionui-email-routing', version: '1.0' },
        },
      }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    ];
    toolCalls.forEach((tc, idx) => {
      lines.push(
        JSON.stringify({
          jsonrpc: '2.0',
          id: idx + 2,
          method: 'tools/call',
          params: { name: tc.name, arguments: tc.args },
        })
      );
    });

    const child = spawn(cli, ['mcp', '--connect', CONTROL_ADDR, '--files', BASE_DIR], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {}
      resolve({ connected: false, error: 'Timed out connecting to MailCraft (127.0.0.1:7991).', results: {} });
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8');
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ connected: false, error: err.message, results: {} });
    });
    child.on('close', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const results: Record<number, unknown> = {};
      for (const rawLine of stdout.split(/\r?\n/)) {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const obj = JSON.parse(trimmed) as {
            id?: number;
            result?: { content?: Array<{ text?: string }> };
          };
          if (typeof obj.id === 'number' && obj.id >= 2) {
            const txt = obj.result?.content?.[0]?.text ?? '';
            try {
              results[obj.id] = JSON.parse(txt);
            } catch {
              results[obj.id] = txt;
            }
          }
        } catch {}
      }
      if (Object.keys(results).length === 0) {
        const msg = (stderr || stdout || 'MailCraft control port 127.0.0.1:7991 is not reachable.').trim();
        resolve({ connected: false, error: msg.slice(0, 260), results: {} });
        return;
      }
      resolve({ connected: true, error: null, results });
    });

    child.stdin.write(`${lines.join('\n')}\n`);
    child.stdin.end();
  });
}

async function fetchMailCraftData(force = false): Promise<CachedMailCraft> {
  const now = Date.now();
  if (!force && mailcraftCache && now - mailcraftCache.ts < CACHE_TTL_MS) {
    return mailcraftCache;
  }

  const res1 = await callMailCraftMcp([{ name: 'list_folders', args: {} }]);
  if (!res1.connected) {
    const failed: CachedMailCraft = {
      ts: now,
      connected: false,
      error: res1.error,
      accounts: [],
      emails: [],
    };
    mailcraftCache = failed;
    return failed;
  }

  const foldersPayload = (res1.results[2] ?? {}) as {
    accounts?: Array<{
      id?: number;
      email?: string;
      name?: string;
      kind?: string;
      unread?: number;
      folders?: Array<{ id?: number; kind?: string }>;
    }>;
  };
  const rawAccounts = Array.isArray(foldersPayload.accounts) ? foldersPayload.accounts : [];

  const accounts: EmailRoutingAccount[] = [];
  const inboxCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const inboxAccounts: string[] = [];

  for (const acc of rawAccounts) {
    const email = stripFrame(acc.email || acc.name);
    let inboxId: number | null = null;
    let sentId: number | null = null;
    let draftsId: number | null = null;
    for (const f of acc.folders ?? []) {
      if (f.kind === 'inbox' && typeof f.id === 'number') inboxId = f.id;
      if (f.kind === 'sent' && typeof f.id === 'number') sentId = f.id;
      if (f.kind === 'drafts' && typeof f.id === 'number') draftsId = f.id;
    }
    accounts.push({
      id: typeof acc.id === 'number' ? acc.id : 0,
      email,
      kind: acc.kind || 'imap',
      unread: typeof acc.unread === 'number' ? acc.unread : 0,
      inbox_id: inboxId,
      sent_id: sentId,
      drafts_id: draftsId,
    });
    if (inboxId !== null) {
      inboxCalls.push({ name: 'list_messages', args: { folder: inboxId, limit: 60 } });
      inboxAccounts.push(email);
    }
  }

  const emails: Omit<EmailRoutingMessage, 'route'>[] = [];
  if (inboxCalls.length > 0) {
    const res2 = await callMailCraftMcp(inboxCalls, 15_000);
    if (res2.connected) {
      inboxAccounts.forEach((accEmail, idx) => {
        const msgPayload = (res2.results[idx + 2] ?? {}) as {
          messages?: Array<{
            id?: number;
            date?: string;
            from?: string;
            subject?: string;
            snippet?: string;
            read?: boolean;
            gmailCategory?: string;
          }>;
        };
        for (const m of msgPayload.messages ?? []) {
          const fromRaw = stripFrame(m.from);
          const senderEmail = extractEmailAddr(fromRaw);
          emails.push({
            id: typeof m.id === 'number' ? m.id : 0,
            account: accEmail,
            date: String(m.date ?? ''),
            from_raw: fromRaw,
            sender_name: extractDisplayName(fromRaw),
            sender_email: senderEmail,
            sender_domain: extractDomain(senderEmail),
            subject: stripFrame(m.subject),
            snippet: stripFrame(m.snippet),
            read: Boolean(m.read),
            gmail_category: stripFrame(m.gmailCategory),
          });
        }
      });
    }
  }

  const next: CachedMailCraft = {
    ts: now,
    connected: true,
    error: null,
    accounts,
    emails,
  };
  mailcraftCache = next;
  return next;
}

function matchEmailToRule(
  email: Omit<EmailRoutingMessage, 'route'>,
  rules: EmailRoutingRule[]
): EmailRoutingMatch | null {
  const acc = email.account.toLowerCase();
  const sEmail = email.sender_email.toLowerCase();
  const sDomain = email.sender_domain.toLowerCase();
  const text = `${email.subject} ${email.snippet}`.toLowerCase();
  const typeRank: Record<string, number> = { sender_email: 0, case_ref: 1, sender_domain: 2, keyword: 3 };

  const sorted = rules
    .filter((r) => r.enabled)
    .toSorted((a, b) => {
      const srcDiff = (a.source === 'manual' ? 0 : 1) - (b.source === 'manual' ? 0 : 1);
      if (srcDiff !== 0) return srcDiff;
      const accDiff =
        ((a.account || 'all').toLowerCase() === acc ? 0 : 1) - ((b.account || 'all').toLowerCase() === acc ? 0 : 1);
      if (accDiff !== 0) return accDiff;
      return (typeRank[a.match_type] ?? 9) - (typeRank[b.match_type] ?? 9);
    });

  for (const r of sorted) {
    const rAcc = (r.account || 'all').toLowerCase();
    if (rAcc !== 'all' && rAcc !== '' && rAcc !== acc) continue;
    const mval = (r.match_value || '').toLowerCase().trim();
    let reason: string | null = null;
    if (mval) {
      if (r.match_type === 'sender_email' && sEmail === mval) {
        reason = `Exact sender: ${mval}`;
      } else if (r.match_type === 'sender_domain' && (sDomain === mval || sDomain.endsWith(`.${mval}`))) {
        reason = `Domain: ${mval}`;
      } else if (r.match_type === 'case_ref' && text.includes(mval)) {
        reason = `Ref token: ${mval}`;
      } else if (r.match_type === 'keyword' && text.includes(mval)) {
        reason = `Keyword: ${mval}`;
      }
    }
    if (!reason && Array.isArray(r.extra_keywords)) {
      for (const kw of r.extra_keywords) {
        const k = String(kw || '')
          .toLowerCase()
          .trim();
        if (k && text.includes(k)) {
          reason = `Keyword: ${kw}`;
          break;
        }
      }
    }
    if (reason) {
      return {
        rule_id: r.id,
        department_id: r.department_id,
        department_name: r.department_name,
        project_id: r.project_id,
        project_name: r.project_name,
        reply_mode: r.reply_mode,
        reason,
        source: r.source,
      };
    }
  }
  return null;
}

export function registerEmailRoutingBridge(): void {
  if (registered) return;
  registered = true;

  const ok = <T>(data: T): EmailRoutingIpcResult<T> => ({ success: true, data });
  const fail = (err: unknown): EmailRoutingIpcResult<never> => ({
    success: false,
    error: err instanceof Error ? err.message : String(err),
  });

  ipcMain.removeHandler(EMAIL_ROUTING_CHANNELS.GET_STATE);
  ipcMain.handle(EMAIL_ROUTING_CHANNELS.GET_STATE, async (_event, params?: { refresh?: boolean }) => {
    try {
      const mc = await fetchMailCraftData(Boolean(params?.refresh));
      const doc = loadRulesDoc();
      const configuredAccounts = listConfiguredAccounts();
      const enriched: EmailRoutingMessage[] = mc.emails.map((e) => ({
        ...e,
        route: matchEmailToRule(e, doc.rules),
      }));
      const state: EmailRoutingState = {
        mailcraft_connected: mc.connected,
        mailcraft_error: mc.error,
        accounts: mc.accounts,
        configured_accounts: configuredAccounts,
        emails: enriched,
        rules: doc.rules,
      };
      return ok(state);
    } catch (err) {
      return fail(err);
    }
  });

  ipcMain.removeHandler(EMAIL_ROUTING_CHANNELS.SAVE_RULE);
  ipcMain.handle(EMAIL_ROUTING_CHANNELS.SAVE_RULE, async (_event, input: SaveEmailRoutingRuleInput) => {
    try {
      const matchValue = String(input?.match_value ?? '').trim();
      const deptId = String(input?.department_id ?? '').trim();
      const deptName = String(input?.department_name ?? '').trim();
      if (!matchValue || !deptId || !deptName) {
        return fail('match_value, department_id, and department_name are required.');
      }

      const doc = loadRulesDoc();
      const account = String(input.account || 'all').trim() || 'all';
      const matchType = input.match_type || 'sender_domain';
      const ruleId = input.id?.trim() || `rule-manual-${crypto.randomBytes(4).toString('hex')}`;
      const newRule: EmailRoutingRule = {
        id: ruleId,
        enabled: true,
        source: 'manual',
        account,
        match_type: matchType,
        match_value: matchValue,
        extra_keywords: Array.isArray(input.extra_keywords) ? input.extra_keywords.filter(Boolean) : [],
        department_id: deptId,
        department_name: deptName,
        project_id: String(input.project_id ?? '').trim(),
        project_name: String(input.project_name ?? '').trim() || '(Department General)',
        owner_member_id: String(input.owner_member_id ?? '').trim(),
        handoff_folder: String(input.handoff_folder ?? '').trim(),
        reply_mode:
          deptName.toLowerCase() === 'legal' || input.reply_mode === 'L0_alert_only'
            ? 'L0_alert_only'
            : 'L1_draft_only',
        search_history: input.search_history !== false,
        dispatch_task: input.dispatch_task !== false,
      };

      const existingIdx = doc.rules.findIndex(
        (r) =>
          r.id === ruleId ||
          ((r.account || 'all').toLowerCase() === newRule.account.toLowerCase() &&
            r.match_type === newRule.match_type &&
            r.match_value.toLowerCase() === newRule.match_value.toLowerCase())
      );
      if (existingIdx >= 0) {
        newRule.id = doc.rules[existingIdx].id;
        doc.rules[existingIdx] = newRule;
      } else {
        doc.rules.unshift(newRule);
      }

      syncRuleFiles(doc);
      return ok(newRule);
    } catch (err) {
      return fail(err);
    }
  });

  ipcMain.removeHandler(EMAIL_ROUTING_CHANNELS.DELETE_RULE);
  ipcMain.handle(EMAIL_ROUTING_CHANNELS.DELETE_RULE, async (_event, ruleId: string) => {
    try {
      const id = String(ruleId ?? '').trim();
      const doc = loadRulesDoc();
      const nextRules = doc.rules.filter((r) => r.id !== id);
      if (nextRules.length === doc.rules.length) {
        return fail('Rule not found.');
      }
      doc.rules = nextRules;
      syncRuleFiles(doc);
      return ok({ deleted: id });
    } catch (err) {
      return fail(err);
    }
  });

  ipcMain.removeHandler(EMAIL_ROUTING_CHANNELS.LAUNCH_MAILCRAFT);
  ipcMain.handle(EMAIL_ROUTING_CHANNELS.LAUNCH_MAILCRAFT, async () => {
    try {
      const exe = getMailCraftExePath();
      if (!fs.existsSync(exe)) {
        return fail(`MailCraft executable not found at ${exe}`);
      }
      const child = spawn(exe, ['--control', '7991'], {
        cwd: path.dirname(exe),
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      mailcraftCache = null;
      return ok({ launched: true });
    } catch (err) {
      return fail(err);
    }
  });
}
