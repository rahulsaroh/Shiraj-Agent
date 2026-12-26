/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import type {
  OrgTelegramAuthorizedUser,
  OrgTelegramConfigSnapshot,
  OrgTelegramPendingPairing,
  OrgTelegramTarget,
  OrgTelegramTurnRequest,
  OrgTelegramTurnResult,
} from '@/common/types/orgTelegram';
import { stripTriageSpokenBrackets } from '@/common/triage/triageDigestRules';
import type { OrgStorageBundle } from '@/types/organization';
import { orgStorageService } from './orgStorageService';
import { orgTaskService } from './orgTaskService';
import { connectorCredentialVault } from '../connectors/connectorCredentialVault';
import {
  companionSyncService,
  type CompanionEventInput,
  type CompanionSyncService,
} from '../ecosystem/companionSyncService';
import {
  personalDigestService,
  triageKillSwitchService,
  triageRepository,
  triageSendService,
  type PersonalDigestService,
  type TriageKillSwitchService,
  type TriageRepository,
  type TriageSendService,
} from '../triage';
import { getOrgAutomationPauseState, pauseAllOrgAutomation, resumeAllOrgAutomation } from './orgMainScheduler';

const STORAGE_KEY = 'aionui:org-telegram-config';
const TELEGRAM_VAULT_ID = 'telegram:org-bot';

export const WATCH_PUBLISH_BLOCK_MESSAGE = 'Open PC or Mobile App to review guardrails & approve publishing.';

export type WatchCommandDeps = {
  companionSync?: CompanionSyncService;
  taskService?: Pick<typeof orgTaskService, 'listTasks' | 'updateTask'>;
  pauseAll?: (reason: string, actor?: string) => Promise<{ paused: boolean; reason: string | null } | null>;
  resumeAll?: () => Promise<{ paused: boolean; reason: string | null } | null>;
  getPauseState?: () => Promise<{ paused: boolean; reason: string | null }>;
};

/** Strip bracketed words (including nested (), [], {}) for TTS / smartwatch glance readability. */
function stripBrackets(text: string): string {
  return stripTriageSpokenBrackets(text);
}

/** Parse wrist-friendly `/log` subcommands (`habit`, `mood`, `steps`, `workout`). */
export function parseWatchLogCommand(
  rawArgs: string,
  now = Date.now()
):
  | {
      ok: true;
      event: CompanionEventInput;
      confirmation: string;
    }
  | { ok: false; error: string } {
  const trimmed = rawArgs.trim();
  const spaceIdx = trimmed.indexOf(' ');
  const kind = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
  const rest = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();
  const date = new Date(now).toISOString().slice(0, 10);

  if (kind === 'habit') {
    if (!rest) return { ok: false, error: 'Usage: /log habit <name>' };
    const slug =
      rest
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'habit';
    return {
      ok: true,
      event: {
        eventId: `tg-habit-${slug}-${date}-${Math.floor(now / 1000)}`,
        entityType: 'habit_log',
        entityId: `habit:${slug}:${date}`,
        sourceDevice: 'watch',
        updatedAt: now,
        payload: { date, habitId: slug, habitName: rest, completed: true },
      },
      confirmation: `Logged habit "${rest}" as done for ${date}.`,
    };
  }

  if (kind === 'mood') {
    const match = /^([1-5])(?:\s+(.+))?$/.exec(rest);
    if (!match) return { ok: false, error: 'Usage: /log mood <1-5> [note]' };
    const score = Number(match[1]);
    const note = match[2]?.trim();
    return {
      ok: true,
      event: {
        eventId: `tg-mood-${date}-${score}-${Math.floor(now / 1000)}`,
        entityType: 'mood_log',
        entityId: `mood:${date}`,
        sourceDevice: 'watch',
        updatedAt: now,
        payload: { date, moodScore: score, ...(note ? { note } : {}) },
      },
      confirmation: note ? `Logged mood ${score}/5 for ${date}: ${note}` : `Logged mood ${score}/5 for ${date}.`,
    };
  }

  if (kind === 'steps') {
    const count = Number.parseInt(rest.replace(/,/g, ''), 10);
    if (!Number.isFinite(count) || count < 0) return { ok: false, error: 'Usage: /log steps <count>' };
    return {
      ok: true,
      event: {
        eventId: `tg-steps-${date}-${count}`,
        entityType: 'steps',
        entityId: `steps:${date}`,
        sourceDevice: 'watch',
        updatedAt: now,
        payload: { date, steps: count },
      },
      confirmation: `Logged ${count.toLocaleString()} steps for ${date}.`,
    };
  }

  if (kind === 'workout') {
    const match = /^(\d+(?:\.\d+)?)\s*(?:m|min|mins|minutes)?(?:\s+(.+))?$/i.exec(rest);
    if (!match) return { ok: false, error: 'Usage: /log workout <minutes> [title]' };
    const minutes = Number(match[1]);
    const title = match[2]?.trim() || 'Quick Workout';
    const syncId = `tg-workout-${date}-${Math.floor(now / 1000)}`;
    return {
      ok: true,
      event: {
        eventId: syncId,
        entityType: 'workout',
        entityId: syncId,
        sourceDevice: 'watch',
        updatedAt: now,
        payload: { date, workoutName: title, exerciseName: title, durationMin: minutes },
      },
      confirmation: `Logged ${minutes} min workout "${title}" for ${date}.`,
    };
  }

  return {
    ok: false,
    error: 'Usage: /log habit <name> | /log mood <1-5> [note] | /log steps <count> | /log workout <minutes> [title]',
  };
}

/**
 * Execute a Tier W1 Universal Smartwatch Telegram command (`/briefing`, `/log`, `/done`, `/pause`, `/resume`)
 * or return null if the text is not a watch quick command.
 */
export async function executeWatchTelegramCommand(
  text: string,
  actorName: string,
  deps?: WatchCommandDeps
): Promise<{ reply: string; handled: true } | { handled: false }> {
  const trimmed = text.trim();
  const sync = deps?.companionSync ?? companionSyncService;
  const tasks = deps?.taskService ?? orgTaskService;
  const pauseAllFn = deps?.pauseAll ?? pauseAllOrgAutomation;
  const resumeAllFn = deps?.resumeAll ?? resumeAllOrgAutomation;
  const getPauseFn = deps?.getPauseState ?? getOrgAutomationPauseState;

  if (trimmed === '/briefing') {
    const [summary, taskRes, pauseState] = await Promise.all([
      sync.getBriefingSummary().catch((): null => null),
      tasks
        .listTasks({ statuses: ['planned', 'in_progress'], limit: 3 })
        .catch((): { tasks: Array<{ id: string; title: string }>; total: number } => ({ tasks: [], total: 0 })),
      getPauseFn().catch((): { paused: boolean; reason: string | null } => ({ paused: false, reason: null })),
    ]);
    const topTitles = taskRes.tasks.map((t) => stripBrackets(t.title)).join(', ');
    const statusText = pauseState.paused ? 'Automation paused' : 'Automation active';
    const reply = summary
      ? stripBrackets(
          `Briefing ${summary.date}: ${summary.stepsToday} steps, ${summary.workoutsToday} workouts, ` +
            `${summary.habitsCompletedToday} of ${summary.habitsTrackedToday} habits done, ` +
            `${taskRes.total} active tasks. ${statusText}.` +
            (topTitles ? ` Next up: ${topTitles}.` : '')
        )
      : `Briefing: ${taskRes.total} active tasks. ${statusText}.`;
    return { handled: true, reply };
  }

  if (trimmed === '/pause' || trimmed.startsWith('/pause ')) {
    const reason = trimmed.slice('/pause'.length).trim() || 'Paused from Telegram/Watch';
    await pauseAllFn(reason, actorName);
    return { handled: true, reply: `Paused all overnight and scheduled automation. Reason: ${reason}` };
  }

  if (trimmed === '/resume') {
    await resumeAllFn();
    return { handled: true, reply: 'Resumed overnight and scheduled automation.' };
  }

  if (trimmed === '/log' || trimmed.startsWith('/log ')) {
    const parsed = parseWatchLogCommand(trimmed.slice('/log'.length));
    if (parsed.ok === false) {
      return { handled: true, reply: parsed.error };
    }
    const res = await sync.ingestEvents({
      deviceId: 'telegram-watch',
      appId: 'telegram_watch',
      events: [parsed.event],
    });
    if (res.rejectedEvents.length > 0) {
      return { handled: true, reply: `Could not log entry: ${res.rejectedEvents[0].reason}` };
    }
    return { handled: true, reply: parsed.confirmation };
  }

  if (trimmed === '/done' || trimmed.startsWith('/done ')) {
    const query = trimmed.slice('/done'.length).trim();
    if (!query) {
      return { handled: true, reply: 'Usage: /done <task-id-or-title>' };
    }
    const list = await tasks.listTasks({ statuses: ['planned', 'in_progress', 'ready_for_review'], limit: 100 });
    const needle = query.toLowerCase();
    const match =
      list.tasks.find((t) => t.id.toLowerCase() === needle) ??
      list.tasks.find((t) => t.title.toLowerCase() === needle) ??
      list.tasks.find((t) => t.title.toLowerCase().includes(needle));
    if (!match) {
      return { handled: true, reply: `No pending task matched "${query}".` };
    }
    await tasks.updateTask({
      id: match.id,
      status: 'completed',
      actorKind: 'user',
      actorName,
    });
    return { handled: true, reply: `Completed task: ${match.title}` };
  }

  return { handled: false };
}

export type TriageCommandDeps = {
  repo?: Pick<TriageRepository, 'listReplyOutbox' | 'getReplyOutbox'>;
  digestService?: Pick<PersonalDigestService, 'getCachedDailyDigest' | 'buildAndSaveDailyDigest'>;
  killSwitches?: Pick<TriageKillSwitchService, 'getSnapshot' | 'setAutoReplyKillSwitch'>;
  sendService?: Pick<TriageSendService, 'approveOutbox' | 'rejectOutbox'>;
};

/**
 * Execute Telegram `/triage` subcommands (`digest`, `pending`, `approve`, `reject`, `pause`, `resume`, `status`).
 * Strictly respects L1 (`globalPauseAll`) and L2 (`triageAutoReplyPaused`) kill-switch states.
 */
export async function executeTriageTelegramCommand(
  text: string,
  actorName: string,
  deps?: TriageCommandDeps
): Promise<{ reply: string; handled: true } | { handled: false }> {
  const trimmed = text.trim();
  if (trimmed !== '/triage' && !trimmed.startsWith('/triage ')) {
    return { handled: false };
  }

  const repo = deps?.repo ?? triageRepository;
  const digestSvc = deps?.digestService ?? personalDigestService;
  const killSwitches = deps?.killSwitches ?? triageKillSwitchService;
  const sendSvc = deps?.sendService ?? triageSendService;

  const rest = trimmed.slice('/triage'.length).trim();
  const [subRaw = 'status', ...argParts] = rest ? rest.split(/\s+/) : ['status'];
  const sub = subRaw.toLowerCase();
  const ks = await killSwitches.getSnapshot();

  if (sub === 'pause') {
    const reason = argParts.join(' ').trim() || `Paused via Telegram by ${actorName}`;
    const res = await killSwitches.setAutoReplyKillSwitch({
      paused: true,
      reason,
      actor: `telegram:${actorName}`,
    });
    return {
      handled: true,
      reply: `Triage auto-reply paused. Cancelled ${res.cancelledAutoCount} queued auto-reply item(s). Read-only digest stays active.`,
    };
  }

  if (sub === 'resume') {
    await killSwitches.setAutoReplyKillSwitch({
      paused: false,
      actor: `telegram:${actorName}`,
    });
    return {
      handled: true,
      reply: ks.globalPauseAll
        ? 'Triage auto-reply switch cleared, but global PAUSE_ALL is still active. Run /resume to resume all automation.'
        : 'Triage auto-reply resumed.',
    };
  }

  if (sub === 'digest') {
    const today = new Date().toISOString().slice(0, 10);
    const digest =
      (await digestSvc.getCachedDailyDigest(today)) ??
      (await digestSvc.buildAndSaveDailyDigest({ dateKey: today, runClassifier: false, notifyIfFirstPush: false }));
    const pauseNote = ks.globalPauseAll
      ? 'Global pause is active.'
      : ks.triageAutoReplyPaused
        ? 'Auto-reply is paused.'
        : 'Auto-reply switch active.';
    const mailTotal = digest.mailSummary.totalMessages;
    const msgTotal = digest.messagingSummary.totalMessages;
    const socialTotal = digest.socialDigest.totalMessages + digest.socialDigest.totalNotifications;
    const pending = digest.approvalsSummary.pendingApprovalCount;
    const spoken = stripBrackets(digest.spokenBriefingSummary || '');
    return {
      handled: true,
      reply: stripBrackets(
        `Daily Triage Digest ${digest.dateKey}: Mail ${mailTotal}, Messaging ${msgTotal}, Social ${socialTotal}, Pending approvals ${pending}. ${pauseNote}` +
          (spoken ? ` ${spoken}` : '')
      ),
    };
  }

  if (sub === 'pending') {
    const pending = await repo.listReplyOutbox({ status: 'pending_approval', limit: 10 });
    const pauseBanner = ks.globalPauseAll
      ? 'Global PAUSE_ALL is active.\n'
      : ks.triageAutoReplyPaused
        ? 'Triage auto-reply is paused.\n'
        : '';
    if (pending.length === 0) {
      return { handled: true, reply: `${pauseBanner}No pending triage reply approvals.` };
    }
    const lines = pending.map(
      (item, idx) => `${idx + 1}. ${item.id} · ${item.channel} -> ${item.recipientId}: "${item.draftBody.slice(0, 80)}"`
    );
    return {
      handled: true,
      reply: `${pauseBanner}Pending Triage Approvals (${pending.length}):\n${lines.join('\n')}\n\nUse /triage approve <id> or /triage reject <id> [reason].`,
    };
  }

  if (sub === 'approve') {
    if (ks.globalPauseAll || ks.triageAutoReplyPaused) {
      return {
        handled: true,
        reply: ks.globalPauseAll
          ? 'Cannot approve/send while global PAUSE_ALL is active. Run /resume first.'
          : 'Cannot approve/send while triage auto-reply pause is active. Run /triage resume first.',
      };
    }
    const outboxId = argParts[0]?.trim();
    if (!outboxId) {
      return { handled: true, reply: 'Usage: /triage approve <outboxId>' };
    }
    const existing = await repo.getReplyOutbox(outboxId);
    if (!existing) {
      return { handled: true, reply: `Triage outbox item not found: ${outboxId}` };
    }
    const res = await sendSvc.approveOutbox({
      outboxId: existing.id,
      expectedBindingHash: existing.previewBindingHash,
      approvedBy: `telegram:${actorName}`,
      approvedChannel: 'telegram',
      dispatchNow: true,
    });
    if (!res.ok) {
      return {
        handled: true,
        reply: `Could not approve/send ${existing.id}: ${res.error || res.dispatchResult?.reason || 'blocked'}`,
      };
    }
    const statusLabel = res.dispatchResult?.status ?? res.outbox?.status ?? 'approved';
    return {
      handled: true,
      reply: `Approved ${existing.id} for ${existing.recipientId}. Status: ${statusLabel}.`,
    };
  }

  if (sub === 'reject') {
    const outboxId = argParts[0]?.trim();
    if (!outboxId) {
      return { handled: true, reply: 'Usage: /triage reject <outboxId> [reason]' };
    }
    const reason = argParts.slice(1).join(' ').trim() || `Rejected via Telegram by ${actorName}`;
    const res = await sendSvc.rejectOutbox({
      outboxId,
      reason,
      actor: `telegram:${actorName}`,
    });
    if (!res.ok) {
      return { handled: true, reply: `Could not reject ${outboxId}: ${res.error || 'failed'}` };
    }
    return {
      handled: true,
      reply: res.ruleAutoDisabled
        ? `Rejected ${outboxId}. Associated whitelist rule was auto-disabled after 3 consecutive rejections.`
        : `Rejected ${outboxId}.`,
    };
  }

  // status / help
  const pending = await repo.listReplyOutbox({ status: 'pending_approval', limit: 50 });
  const l1Text = ks.globalPauseAll ? 'PAUSED' : 'active';
  const l2Text = ks.triageAutoReplyPaused ? 'PAUSED' : 'active';
  return {
    handled: true,
    reply:
      `Triage Status: Global=${l1Text}, AutoReply=${l2Text}, PendingApprovals=${pending.length}, PausedAccounts=${ks.pausedAccountIds.length}.\n` +
      'Commands: /triage digest | /triage pending | /triage approve <id> | /triage reject <id> [reason] | /triage pause [reason] | /triage resume',
  };
}

/**
 * Safety gate for Telegram / Smartwatch inline callback actions.
 * NEVER permits 1-tap public social or YouTube publishing from a wrist/Telegram button.
 */
export function isBlockedWatchPublishCallback(callbackData: string): boolean {
  const normalized = (callbackData || '').trim().toLowerCase();
  return (
    normalized.startsWith('org:publish:') ||
    normalized.startsWith('publish:approve:') ||
    normalized.startsWith('eco:publish:') ||
    normalized.includes('public_publish')
  );
}
const PAIRING_TTL_MS = 10 * 60 * 1000;
const TURN_TIMEOUT_MS = 180_000;
const TELEGRAM_MAX_MESSAGE_LEN = 4000;

type PersistedOrgTelegramConfig = {
  enabled: boolean;
  botToken: string;
  botUsername?: string;
  autoRunTasks: boolean;
  defaultTarget: OrgTelegramTarget;
  authorizedUsers: OrgTelegramAuthorizedUser[];
};

type TelegramInlineButton = {
  text: string;
  callback_data: string;
};

type TelegramReplyMarkup = {
  inline_keyboard: TelegramInlineButton[][];
};

type TelegramApiUser = {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
};

type TelegramApiMessage = {
  message_id: number;
  from?: TelegramApiUser;
  chat: { id: number; type: string };
  text?: string;
};

type TelegramApiCallbackQuery = {
  id: string;
  from: TelegramApiUser;
  message?: TelegramApiMessage;
  data?: string;
};

type TelegramApiUpdate = {
  update_id: number;
  message?: TelegramApiMessage;
  callback_query?: TelegramApiCallbackQuery;
};

type TurnDispatcher = (req: OrgTelegramTurnRequest) => Promise<void>;
type StateListener = (snapshot: OrgTelegramConfigSnapshot) => void;

const DEFAULT_TARGET: OrgTelegramTarget = { kind: 'ceo', name: 'Root CEO' };

function createDefaultPersistedConfig(): PersistedOrgTelegramConfig {
  return {
    enabled: false,
    botToken: '',
    autoRunTasks: false,
    defaultTarget: DEFAULT_TARGET,
    authorizedUsers: [],
  };
}

function formatDisplayName(user?: TelegramApiUser): string {
  if (!user) return 'Telegram User';
  const full = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  if (full && user.username) return `${full} (@${user.username})`;
  if (full) return full;
  if (user.username) return `@${user.username}`;
  return `User ${user.id}`;
}

export function splitTelegramMessage(text: string, maxLen = TELEGRAM_MAX_MESSAGE_LEN): string[] {
  const normalized = text.trim();
  if (!normalized) return ['(empty response)'];
  if (normalized.length <= maxLen) return [normalized];

  const chunks: string[] = [];
  let remaining = normalized;
  while (remaining.length > maxLen) {
    let splitIdx = remaining.lastIndexOf('\n', maxLen);
    if (splitIdx < maxLen * 0.4) {
      splitIdx = remaining.lastIndexOf(' ', maxLen);
    }
    if (splitIdx < maxLen * 0.4) {
      splitIdx = maxLen;
    }
    chunks.push(remaining.slice(0, splitIdx).trimEnd());
    remaining = remaining.slice(splitIdx).trimStart();
  }
  if (remaining.length > 0) {
    chunks.push(remaining);
  }
  return chunks;
}

export function parseTaskCommandArgs(
  rawArgs: string,
  bundle: OrgStorageBundle | null,
  fallbackTarget: OrgTelegramTarget
): { title: string; target: OrgTelegramTarget } {
  const trimmed = rawArgs.trim();
  if (!trimmed.startsWith('@')) {
    return { title: trimmed, target: fallbackTarget };
  }

  const spaceIdx = trimmed.indexOf(' ');
  if (spaceIdx === -1) {
    return { title: '', target: fallbackTarget };
  }

  const mention = trimmed.slice(1, spaceIdx).trim().toLowerCase();
  const title = trimmed.slice(spaceIdx + 1).trim();

  if (mention === 'ceo' || mention === 'root' || mention === 'rootceo') {
    return { title, target: DEFAULT_TARGET };
  }

  if (bundle) {
    const member = bundle.members.find(
      (m) => m.name.toLowerCase() === mention || m.role.toLowerCase() === mention || m.id.toLowerCase() === mention
    );
    if (member) {
      return {
        title,
        target: {
          kind: 'member',
          id: member.id,
          name: member.name,
          departmentId: member.departmentId,
          teamId: member.assignedTeamIds?.[0],
        },
      };
    }

    const dept = bundle.hierarchy.departments.find(
      (d) => d.name.toLowerCase() === mention || d.id.toLowerCase() === mention
    );
    if (dept) {
      return {
        title,
        target: { kind: 'department', id: dept.id, name: dept.name, departmentId: dept.id },
      };
    }
  }

  return { title, target: fallbackTarget };
}

class OrgTelegramService {
  private config: PersistedOrgTelegramConfig = createDefaultPersistedConfig();
  private loaded = false;
  private connected = false;
  private lastError: string | undefined;
  private pollingAbort: AbortController | null = null;
  private pollingPromise: Promise<void> | null = null;
  private updateOffset = 0;

  private pendingPairings: OrgTelegramPendingPairing[] = [];
  private awaitingTaskChatIds = new Set<string>();
  private pendingTurns = new Map<
    string,
    { resolve: (res: OrgTelegramTurnResult) => void; timer: ReturnType<typeof setTimeout> }
  >();

  private turnDispatcher: TurnDispatcher | null = null;
  private stateListeners = new Set<StateListener>();

  public setTurnDispatcher(dispatcher: TurnDispatcher | null): void {
    this.turnDispatcher = dispatcher;
  }

  public onStateChanged(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private emitState(): void {
    const snapshot = this.getSnapshotSync();
    for (const listener of this.stateListeners) {
      try {
        listener(snapshot);
      } catch (err) {
        console.error('[OrgTelegramService] state listener error:', err);
      }
    }
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = await orgStorageService.loadData(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedOrgTelegramConfig>;
        const legacyPlaintextToken = typeof parsed.botToken === 'string' ? parsed.botToken.trim() : '';
        this.config = {
          enabled: Boolean(parsed.enabled),
          botToken: '',
          botUsername: typeof parsed.botUsername === 'string' ? parsed.botUsername : undefined,
          autoRunTasks: Boolean(parsed.autoRunTasks),
          defaultTarget: parsed.defaultTarget?.name ? parsed.defaultTarget : DEFAULT_TARGET,
          authorizedUsers: Array.isArray(parsed.authorizedUsers) ? parsed.authorizedUsers : [],
        };

        // Transparent one-time migration: move legacy plaintext botToken into ConnectorCredentialVault
        if (legacyPlaintextToken) {
          this.config.botToken = legacyPlaintextToken;
          try {
            await connectorCredentialVault.setCredential({
              id: TELEGRAM_VAULT_ID,
              connectorType: 'telegram',
              accountLabel: this.config.botUsername || 'org-bot',
              secret: legacyPlaintextToken,
            });
            await this.persist();
          } catch (migErr) {
            console.error('[OrgTelegramService] Failed to migrate plaintext botToken to vault:', migErr);
          }
        }
      }

      // Load encrypted token from ConnectorCredentialVault when not already hydrated
      if (!this.config.botToken) {
        const stored = await connectorCredentialVault.getCredential(TELEGRAM_VAULT_ID).catch((): null => null);
        if (stored?.secret) {
          this.config.botToken = stored.secret;
        }
      }
    } catch (err) {
      console.error('[OrgTelegramService] Failed to load config:', err);
    }
  }

  private async persist(): Promise<void> {
    try {
      // Never write botToken plaintext into org_state; secret lives strictly in ConnectorCredentialVault.
      const sanitized: PersistedOrgTelegramConfig = {
        ...this.config,
        botToken: '',
      };
      await orgStorageService.saveData(STORAGE_KEY, JSON.stringify(sanitized));
    } catch (err) {
      console.error('[OrgTelegramService] Failed to persist config:', err);
    }
  }

  private pruneExpiredPairings(): void {
    const now = Date.now();
    this.pendingPairings = this.pendingPairings.filter((p) => p.expiresAt > now);
  }

  public getSnapshotSync(): OrgTelegramConfigSnapshot {
    this.pruneExpiredPairings();
    return {
      enabled: this.config.enabled,
      hasToken: Boolean(this.config.botToken),
      botUsername: this.config.botUsername,
      connected: this.connected,
      lastError: this.lastError,
      autoRunTasks: this.config.autoRunTasks,
      defaultTarget: this.config.defaultTarget,
      authorizedUsers: [...this.config.authorizedUsers],
      pendingPairings: [...this.pendingPairings],
    };
  }

  public async getConfig(): Promise<OrgTelegramConfigSnapshot> {
    await this.ensureLoaded();
    return this.getSnapshotSync();
  }

  public async initialize(): Promise<void> {
    await this.ensureLoaded();
    if (this.config.enabled && this.config.botToken) {
      this.startPolling();
    }
  }

  public async testToken(token: string): Promise<{ success: boolean; botUsername?: string; error?: string }> {
    const trimmed = token.trim();
    if (!trimmed) {
      return { success: false, error: 'Bot token is required.' };
    }
    try {
      const res = await fetch(`https://api.telegram.org/bot${trimmed}/getMe`);
      const data = (await res.json()) as { ok: boolean; result?: { username?: string }; description?: string };
      if (!res.ok || !data.ok) {
        return { success: false, error: data.description || `HTTP ${res.status}` };
      }
      return { success: true, botUsername: data.result?.username };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  public async saveConfig(patch: {
    botToken?: string;
    enabled?: boolean;
    autoRunTasks?: boolean;
    defaultTarget?: OrgTelegramTarget;
  }): Promise<OrgTelegramConfigSnapshot> {
    await this.ensureLoaded();

    if (typeof patch.botToken === 'string' && patch.botToken.trim()) {
      const test = await this.testToken(patch.botToken);
      if (!test.success) {
        this.lastError = test.error;
        this.emitState();
        throw new Error(test.error || 'Telegram getMe failed');
      }
      this.config.botToken = patch.botToken.trim();
      this.config.botUsername = test.botUsername;
      this.lastError = undefined;
      await connectorCredentialVault.setCredential({
        id: TELEGRAM_VAULT_ID,
        connectorType: 'telegram',
        accountLabel: test.botUsername || 'org-bot',
        secret: this.config.botToken,
      });
    }

    if (typeof patch.autoRunTasks === 'boolean') {
      this.config.autoRunTasks = patch.autoRunTasks;
    }
    if (patch.defaultTarget) {
      this.config.defaultTarget = patch.defaultTarget;
    }
    if (typeof patch.enabled === 'boolean') {
      this.config.enabled = patch.enabled;
    }

    await this.persist();

    if (this.config.enabled && this.config.botToken) {
      this.startPolling();
    } else {
      await this.stopPolling();
    }

    this.emitState();
    return this.getSnapshotSync();
  }

  public async approvePairing(code: string): Promise<OrgTelegramConfigSnapshot> {
    await this.ensureLoaded();
    this.pruneExpiredPairings();
    const idx = this.pendingPairings.findIndex((p) => p.code === code);
    if (idx === -1) {
      throw new Error('Pairing request not found or expired.');
    }
    const [pairing] = this.pendingPairings.splice(idx, 1);

    const existing = this.config.authorizedUsers.find((u) => u.chatId === pairing.chatId);
    if (!existing) {
      this.config.authorizedUsers.unshift({
        chatId: pairing.chatId,
        username: pairing.username,
        displayName: pairing.displayName,
        authorizedAt: Date.now(),
        activeTarget: this.config.defaultTarget,
      });
    }

    await this.persist();
    this.emitState();

    void this.sendMainMenu(
      pairing.chatId,
      `✅ Approved! You are now connected to AionUi Organization Mode.\nActive target: *${this.config.defaultTarget.name}*`
    );

    return this.getSnapshotSync();
  }

  public async rejectPairing(code: string): Promise<OrgTelegramConfigSnapshot> {
    await this.ensureLoaded();
    this.pendingPairings = this.pendingPairings.filter((p) => p.code !== code);
    this.emitState();
    return this.getSnapshotSync();
  }

  public async revokeUser(chatId: string): Promise<OrgTelegramConfigSnapshot> {
    await this.ensureLoaded();
    this.config.authorizedUsers = this.config.authorizedUsers.filter((u) => u.chatId !== chatId);
    await this.persist();
    this.emitState();
    return this.getSnapshotSync();
  }

  public resolveTurnResult(result: OrgTelegramTurnResult): void {
    const pending = this.pendingTurns.get(result.requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingTurns.delete(result.requestId);
    pending.resolve(result);
  }

  public startPolling(): void {
    if (this.pollingPromise || !this.config.botToken || !this.config.enabled) return;

    const controller = new AbortController();
    this.pollingAbort = controller;
    this.lastError = undefined;
    this.connected = true;
    this.emitState();

    this.pollingPromise = this.pollLoop(controller.signal).finally((): void => {
      this.pollingPromise = null;
      this.pollingAbort = null;
      this.connected = false;
      this.emitState();
    });
  }

  public async stopPolling(): Promise<void> {
    if (this.pollingAbort) {
      this.pollingAbort.abort();
      this.pollingAbort = null;
    }
    if (this.pollingPromise) {
      await this.pollingPromise.catch(() => {});
    }
    this.connected = false;
  }

  private async pollLoop(signal: AbortSignal): Promise<void> {
    while (!signal.aborted && this.config.enabled && this.config.botToken) {
      try {
        const url = `https://api.telegram.org/bot${this.config.botToken}/getUpdates?offset=${this.updateOffset}&timeout=25`;
        const res = await fetch(url, { signal });
        const data = (await res.json()) as {
          ok: boolean;
          result?: TelegramApiUpdate[];
          error_code?: number;
          description?: string;
        };

        if (!res.ok || !data.ok) {
          if (data.error_code === 409) {
            this.lastError =
              'Conflict (409): Another Telegram bot is already polling this token. Disable Assistant Mode or stop the other instance.';
            this.config.enabled = false;
            await this.persist();
            this.emitState();
            return;
          }
          this.lastError = data.description || `HTTP ${res.status}`;
          this.emitState();
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }

        if (this.lastError) {
          this.lastError = undefined;
          this.emitState();
        }

        for (const update of data.result ?? []) {
          this.updateOffset = Math.max(this.updateOffset, update.update_id + 1);
          void this.handleUpdate(update).catch((err): void => {
            console.error('[OrgTelegramService] handleUpdate error:', err);
          });
        }
      } catch (err) {
        if (signal.aborted) return;
        this.lastError = err instanceof Error ? err.message : String(err);
        this.emitState();
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  private async telegramCall(method: string, body: Record<string, unknown>): Promise<boolean> {
    if (!this.config.botToken) return false;
    try {
      const res = await fetch(`https://api.telegram.org/bot${this.config.botToken}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) return false;
      const data = (await res.json().catch(() => ({ ok: true }))) as { ok?: boolean };
      return data.ok !== false;
    } catch (err) {
      console.error(`[OrgTelegramService] ${method} failed:`, err);
      return false;
    }
  }

  private async sendMessage(chatId: string, text: string, replyMarkup?: TelegramReplyMarkup): Promise<boolean> {
    const chunks = splitTelegramMessage(text);
    let allOk = true;
    for (let i = 0; i < chunks.length; i++) {
      const isLast = i === chunks.length - 1;
      const ok = await this.telegramCall('sendMessage', {
        chat_id: chatId,
        text: chunks[i],
        ...(isLast && replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
      if (!ok) allOk = false;
    }
    return allOk;
  }

  /**
   * Broadcast a notification or digest message to all authorized Telegram users.
   * Returns true only when Telegram is enabled, configured, and at least one
   * delivery succeeded via the Telegram Bot API.
   */
  public async sendNotification(text: string): Promise<boolean> {
    await this.ensureLoaded();
    if (!this.config.enabled || !this.config.botToken || this.config.authorizedUsers.length === 0) {
      return false;
    }
    let delivered = false;
    for (const user of this.config.authorizedUsers) {
      const ok = await this.sendMessage(user.chatId, text);
      if (ok) delivered = true;
    }
    return delivered;
  }

  private async sendMainMenu(chatId: string, headerText?: string): Promise<void> {
    const user = this.config.authorizedUsers.find((u) => u.chatId === chatId);
    const activeName = user?.activeTarget?.name || this.config.defaultTarget.name;
    const text =
      headerText ||
      `🏢 AionUi Organization Mode\nActive target: ${activeName}\n\nCommands:\n• /ceo — Switch to Root CEO\n• /who — Pick Department, Team, or Member\n• /task <title> — Assign a new task\n• /tasks — View & manage tasks\n• /status — Organization overview\n• Or just send any message to talk to ${activeName}.`;

    await this.sendMessage(chatId, text, {
      inline_keyboard: [
        [
          { text: '👔 Chat with Root CEO', callback_data: 'org:target:ceo' },
          { text: '🏢 Switch Target', callback_data: 'org:pick_target' },
        ],
        [
          { text: '📋 Assign Task', callback_data: 'org:prompt_task' },
          { text: '📊 View Tasks', callback_data: 'org:list_tasks' },
        ],
        [{ text: '📈 Org Status', callback_data: 'org:status' }],
      ],
    });
  }

  private isAuthorized(chatId: string): OrgTelegramAuthorizedUser | undefined {
    return this.config.authorizedUsers.find((u) => u.chatId === chatId);
  }

  private async handleUnauthorized(chatId: string, from?: TelegramApiUser): Promise<void> {
    this.pruneExpiredPairings();
    let pairing = this.pendingPairings.find((p) => p.chatId === chatId);
    if (!pairing) {
      const code = crypto.randomBytes(3).toString('hex').toUpperCase();
      pairing = {
        code,
        chatId,
        username: from?.username,
        displayName: formatDisplayName(from),
        requestedAt: Date.now(),
        expiresAt: Date.now() + PAIRING_TTL_MS,
      };
      this.pendingPairings.unshift(pairing);
      this.emitState();
    }
    await this.sendMessage(
      chatId,
      `🔐 Pairing required for AionUi Organization Mode.\n\nCode: ${pairing.code}\nApprove this request in AionUi → Settings → Channels → Telegram.`
    );
  }

  private async handleUpdate(update: TelegramApiUpdate): Promise<void> {
    if (update.callback_query) {
      await this.handleCallbackQuery(update.callback_query);
      return;
    }

    const msg = update.message;
    if (!msg?.text) return;
    const chatId = String(msg.chat.id);
    const user = this.isAuthorized(chatId);
    if (!user) {
      await this.handleUnauthorized(chatId, msg.from);
      return;
    }

    user.lastActive = Date.now();
    const text = msg.text.trim();

    if (text === '/start' || text === '/menu' || text === '/help') {
      this.awaitingTaskChatIds.delete(chatId);
      await this.sendMainMenu(chatId);
      return;
    }

    if (text === '/ceo') {
      this.awaitingTaskChatIds.delete(chatId);
      await this.setUserTarget(user, DEFAULT_TARGET);
      await this.sendMessage(chatId, '👔 Active target switched to Root CEO. Send your message!');
      return;
    }

    if (text === '/who') {
      this.awaitingTaskChatIds.delete(chatId);
      await this.sendTargetPicker(chatId);
      return;
    }

    if (text === '/status') {
      this.awaitingTaskChatIds.delete(chatId);
      await this.sendOrgStatus(chatId);
      return;
    }

    if (text === '/tasks') {
      this.awaitingTaskChatIds.delete(chatId);
      await this.sendTaskList(chatId);
      return;
    }

    const triageCmd = await executeTriageTelegramCommand(text, user.displayName);
    if (triageCmd.handled) {
      this.awaitingTaskChatIds.delete(chatId);
      await this.sendMessage(chatId, triageCmd.reply);
      return;
    }

    const watchCmd = await executeWatchTelegramCommand(text, user.displayName);
    if (watchCmd.handled) {
      this.awaitingTaskChatIds.delete(chatId);
      await this.sendMessage(chatId, watchCmd.reply);
      return;
    }

    if (text.startsWith('/task')) {
      this.awaitingTaskChatIds.delete(chatId);
      const rawArgs = text.slice('/task'.length).trim();
      if (!rawArgs) {
        this.awaitingTaskChatIds.add(chatId);
        await this.sendMessage(
          chatId,
          '📋 Send the task title (optionally prefix with @ceo or @MemberName, e.g. "@ceo Audit Q4 metrics").'
        );
        return;
      }
      await this.createTaskFromTelegram(user, rawArgs);
      return;
    }

    if (this.awaitingTaskChatIds.has(chatId)) {
      this.awaitingTaskChatIds.delete(chatId);
      await this.createTaskFromTelegram(user, text);
      return;
    }

    // Route regular chat message to active target (defaults to Root CEO)
    const target = user.activeTarget || this.config.defaultTarget || DEFAULT_TARGET;
    await this.dispatchChatTurn(chatId, text, target);
  }

  private async handleCallbackQuery(query: TelegramApiCallbackQuery): Promise<void> {
    const chatId = String(query.message?.chat.id ?? query.from.id);
    const user = this.isAuthorized(chatId);
    await this.telegramCall('answerCallbackQuery', { callback_query_id: query.id });

    if (!user) {
      await this.handleUnauthorized(chatId, query.from);
      return;
    }

    const data = query.data || '';
    if (isBlockedWatchPublishCallback(data)) {
      await this.sendMessage(chatId, WATCH_PUBLISH_BLOCK_MESSAGE);
      return;
    }

    if (data === 'org:pause_all') {
      await pauseAllOrgAutomation('Paused from Telegram/Watch button', user.displayName);
      await this.sendMessage(chatId, '⏸️ Paused all overnight and scheduled automation.');
      return;
    }

    if (data === 'org:resume_all') {
      await resumeAllOrgAutomation();
      await this.sendMessage(chatId, '▶️ Resumed overnight and scheduled automation.');
      return;
    }

    if (data === 'org:briefing') {
      const res = await executeWatchTelegramCommand('/briefing', user.displayName);
      if (res.handled) await this.sendMessage(chatId, res.reply);
      return;
    }

    if (data === 'org:target:ceo') {
      await this.setUserTarget(user, DEFAULT_TARGET);
      await this.sendMessage(chatId, '👔 Active target: Root CEO. Send a message to chat with the CEO.');
      return;
    }

    if (data === 'org:pick_target') {
      await this.sendTargetPicker(chatId);
      return;
    }

    if (data === 'org:prompt_task') {
      this.awaitingTaskChatIds.add(chatId);
      await this.sendMessage(
        chatId,
        '📋 Reply with the task title (you can prefix with @ceo or @MemberName to assign to a specific person).'
      );
      return;
    }

    if (data === 'org:list_tasks') {
      await this.sendTaskList(chatId);
      return;
    }

    if (data === 'org:status') {
      await this.sendOrgStatus(chatId);
      return;
    }

    if (data.startsWith('org:set_target:')) {
      const [, , kind, id] = data.split(':');
      const bundle = await orgStorageService.getFullBundle().catch((): null => null);
      const target = this.resolveTargetById(bundle, kind as OrgTelegramTarget['kind'], id);
      await this.setUserTarget(user, target);
      await this.sendMessage(chatId, `✅ Active target switched to ${target.name}. Send your message!`);
      return;
    }

    if (data.startsWith('org:task_done:')) {
      const taskId = data.slice('org:task_done:'.length);
      const updated = await orgTaskService.updateTask({
        id: taskId,
        status: 'completed',
        actorKind: 'user',
        actorName: user.displayName,
      });
      await this.sendMessage(chatId, updated ? `✅ Task completed: ${updated.title}` : 'Task not found.');
      return;
    }

    if (data.startsWith('org:run_task:')) {
      const taskId = data.slice('org:run_task:'.length);
      const task = await orgTaskService.getTask(taskId);
      if (!task) {
        await this.sendMessage(chatId, 'Task not found.');
        return;
      }
      const target: OrgTelegramTarget = task.ownerMemberId
        ? {
            kind: 'member',
            id: task.ownerMemberId,
            name: task.ownerName || 'Assigned Member',
            departmentId: task.departmentId || undefined,
            teamId: task.teamId || undefined,
          }
        : task.departmentId
          ? {
              kind: 'department',
              id: task.departmentId,
              name: task.ownerName || 'Department',
              departmentId: task.departmentId,
            }
          : DEFAULT_TARGET;

      await orgTaskService.updateTask({
        id: task.id,
        status: 'in_progress',
        actorKind: 'user',
        actorName: user.displayName,
      });

      const prompt = `Execute this assigned organization task (ID: ${task.id}):\nTitle: ${task.title}${task.description ? `\nDescription: ${task.description}` : ''}`;
      await this.dispatchChatTurn(chatId, prompt, target, task.id);
    }
  }

  private async setUserTarget(user: OrgTelegramAuthorizedUser, target: OrgTelegramTarget): Promise<void> {
    user.activeTarget = target;
    await this.persist();
    this.emitState();
  }

  private resolveTargetById(
    bundle: OrgStorageBundle | null,
    kind: OrgTelegramTarget['kind'],
    id?: string
  ): OrgTelegramTarget {
    if (!bundle || !id || kind === 'ceo') return DEFAULT_TARGET;
    if (kind === 'department') {
      const dept = bundle.hierarchy.departments.find((d) => d.id === id);
      if (dept) return { kind: 'department', id: dept.id, name: dept.name, departmentId: dept.id };
    }
    if (kind === 'member') {
      const member = bundle.members.find((m) => m.id === id);
      if (member) {
        return {
          kind: 'member',
          id: member.id,
          name: `${member.name} (${member.role})`,
          departmentId: member.departmentId,
          teamId: member.assignedTeamIds?.[0],
        };
      }
    }
    return DEFAULT_TARGET;
  }

  private async sendTargetPicker(chatId: string): Promise<void> {
    const bundle = await orgStorageService.getFullBundle().catch((): null => null);
    const rows: TelegramInlineButton[][] = [[{ text: '👔 Root CEO', callback_data: 'org:target:ceo' }]];

    if (bundle) {
      for (const dept of bundle.hierarchy.departments.slice(0, 8)) {
        rows.push([{ text: `🏢 Dept: ${dept.name}`, callback_data: `org:set_target:department:${dept.id}` }]);
      }
      for (const member of bundle.members.slice(0, 10)) {
        rows.push([
          {
            text: `👤 ${member.name} (${member.role})`,
            callback_data: `org:set_target:member:${member.id}`,
          },
        ]);
      }
    }

    await this.sendMessage(chatId, 'Select who you want to chat with or assign tasks to:', {
      inline_keyboard: rows,
    });
  }

  private async createTaskFromTelegram(user: OrgTelegramAuthorizedUser, rawArgs: string): Promise<void> {
    const bundle = await orgStorageService.getFullBundle().catch((): null => null);
    const fallback = user.activeTarget || this.config.defaultTarget || DEFAULT_TARGET;
    const { title, target } = parseTaskCommandArgs(rawArgs, bundle, fallback);

    if (!title) {
      await this.sendMessage(user.chatId, 'Please provide a task title, e.g. /task Prepare weekly report');
      return;
    }

    const task = await orgTaskService.createTask({
      title,
      departmentId: target.departmentId ?? (target.kind === 'department' ? target.id : null),
      teamId: target.teamId ?? (target.kind === 'team' ? target.id : null),
      ownerMemberId: target.kind === 'member' ? (target.id ?? null) : null,
      ownerName: target.name,
      priority: 'normal',
      status: this.config.autoRunTasks ? 'in_progress' : 'planned',
      actorKind: 'user',
      actorName: user.displayName,
    });

    await this.sendMessage(
      user.chatId,
      `📋 Task Created\n• Title: ${task.title}\n• Assigned to: ${target.name}\n• Status: ${task.status}`,
      {
        inline_keyboard: [
          [
            { text: '🚀 Run Now', callback_data: `org:run_task:${task.id}` },
            { text: '✅ Mark Done', callback_data: `org:task_done:${task.id}` },
          ],
          [{ text: '📊 All Tasks', callback_data: 'org:list_tasks' }],
        ],
      }
    );

    if (this.config.autoRunTasks) {
      const prompt = `Execute this newly assigned organization task (ID: ${task.id}):\nTitle: ${task.title}`;
      await this.dispatchChatTurn(user.chatId, prompt, target, task.id);
    }
  }

  private async sendTaskList(chatId: string): Promise<void> {
    const result = await orgTaskService.listTasks({
      statuses: ['planned', 'in_progress', 'blocked'],
      limit: 10,
    });

    if (!result.tasks.length) {
      await this.sendMessage(chatId, '📊 No active tasks. Use /task <title> to create one.', {
        inline_keyboard: [[{ text: '📋 Assign Task', callback_data: 'org:prompt_task' }]],
      });
      return;
    }

    const lines = result.tasks.map(
      (t, i) => `${i + 1}. [${t.status}] ${t.title}${t.ownerName ? ` (${t.ownerName})` : ''}`
    );
    const buttons: TelegramInlineButton[][] = result.tasks.slice(0, 5).map((t) => [
      { text: `🚀 Run: ${t.title.slice(0, 18)}`, callback_data: `org:run_task:${t.id}` },
      { text: '✅ Done', callback_data: `org:task_done:${t.id}` },
    ]);

    await this.sendMessage(chatId, `📊 Active Organization Tasks (${result.total}):\n\n${lines.join('\n')}`, {
      inline_keyboard: buttons,
    });
  }

  private async sendOrgStatus(chatId: string): Promise<void> {
    const [bundle, tasks] = await Promise.all([
      orgStorageService.getFullBundle().catch((): null => null),
      orgTaskService.listTasks({ limit: 200 }),
    ]);

    const depts = bundle?.hierarchy.departments.length ?? 0;
    const members = bundle?.members.length ?? 0;
    const projects = bundle?.projects.length ?? 0;
    const ceoName = bundle?.hierarchy.rootCeo?.name || 'Root CEO';
    const plannedCount = tasks.tasks.filter((t) => t.status === 'planned').length;
    const activeCount = tasks.tasks.filter((t) => t.status === 'in_progress').length;
    const completedCount = tasks.tasks.filter((t) => t.status === 'completed').length;

    await this.sendMessage(
      chatId,
      `📈 Organization Status\n• CEO: ${ceoName}\n• Departments: ${depts}\n• Members: ${members}\n• Projects: ${projects}\n• Tasks: ${activeCount} in progress, ${plannedCount} planned, ${completedCount} completed`,
      {
        inline_keyboard: [
          [
            { text: '👔 Chat with CEO', callback_data: 'org:target:ceo' },
            { text: '📊 View Tasks', callback_data: 'org:list_tasks' },
          ],
        ],
      }
    );
  }

  private async dispatchChatTurn(
    chatId: string,
    userText: string,
    target: OrgTelegramTarget,
    taskId?: string
  ): Promise<void> {
    if (!this.turnDispatcher) {
      await this.sendMessage(
        chatId,
        '⚠️ AionUi Organization UI is not ready to process agent turns yet. Please ensure the AionUi window is open.'
      );
      return;
    }

    await this.telegramCall('sendChatAction', { chat_id: chatId, action: 'typing' });

    const requestId = crypto.randomUUID();
    const result = await new Promise<OrgTelegramTurnResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingTurns.delete(requestId);
        resolve({ requestId, success: false, error: 'Agent turn timed out after 3 minutes.' });
      }, TURN_TIMEOUT_MS);

      this.pendingTurns.set(requestId, { resolve, timer });
      this.turnDispatcher!({ requestId, chatId, userText, target, taskId }).catch((err) => {
        clearTimeout(timer);
        this.pendingTurns.delete(requestId);
        resolve({
          requestId,
          success: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    });

    if (result.success && result.replyText) {
      await this.sendMessage(chatId, result.replyText);
    } else {
      await this.sendMessage(chatId, `❌ ${result.error || 'Failed to get response from agent.'}`);
    }
  }
}

export const orgTelegramService = new OrgTelegramService();
