import type { TeamAssistant, TTeam } from '@/common/types/team/teamTypes';
import type { ipcBridge } from '@/common';
import { familyQuota, recommendForTask, type CatalogEntry } from '@/common/team/teamAdmin';
import { loadPriceTable } from '@/common/costs/priceTable';

type Sample = { id: string; ok: boolean; at: number };
type Bridge = typeof ipcBridge;
const memory = new Map<string, Sample[]>();
const key = (cli: string, model: string) => 'team-health:v1:' + JSON.stringify([cli, model]);
function recent(k: string) {
  let rows = memory.get(k);
  try {
    if (!rows) rows = JSON.parse(localStorage.getItem(k) ?? '[]') as Sample[];
  } catch {
    /* Storage can be disabled. */
  }
  return Array.isArray(rows)
    ? rows.filter((r) => r && typeof r.ok === 'boolean' && r.at > Date.now() - 7 * 86400000).slice(-40)
    : [];
}

/** Deduplicate websocket replays and retain no prompts or tool output. */
export function observeOutcome(cli: string, model: string, id: string, ok: boolean) {
  if (!cli || !model || !id) return false;
  const k = key(cli, model);
  const rows = recent(k);
  if (rows.some((r) => r.id === id)) return false;
  const next = [...rows.slice(-39), { id, ok, at: Date.now() }];
  memory.set(k, next);
  try {
    localStorage.setItem(k, JSON.stringify(next));
  } catch {
    /* in-memory only */
  }
  return true;
}

/** Provider windows belong to this conversation. Missing quota is unknown, never zero. */
export async function quotaFor(bridge: Bridge, conversation_id: string) {
  try {
    const windows = await bridge.conversation.getProviderQuota.invoke({ conversation_id });
    const values = windows
      .filter(
        (w) =>
          w.windowMinutes > 0 &&
          Number.isFinite(w.remainingPercent) &&
          w.remainingPercent >= 0 &&
          w.remainingPercent <= 100
      )
      .map((w) => w.remainingPercent);
    return values.length ? Math.min(...values) : undefined;
  } catch {
    return undefined;
  }
}

export function withHealth(entry: CatalogEntry, cli: string, quota?: number): CatalogEntry {
  const samples = recent(key(cli, entry.value));
  const successes = samples.filter((s) => s.ok).length;
  const reliability = samples.length ? (successes + 2) / (samples.length + 3) : entry.reliability;
  return {
    ...entry,
    quotaRemaining: entry.quotaRemaining === undefined ? quota : Math.min(entry.quotaRemaining, quota ?? 100),
    reliability,
    reliable: entry.reliable !== false && !(samples.length >= 4 && successes / samples.length < 0.5),
  };
}

const promotions = new Map<string, { base: string; model: string }>();
const pending = new Set<string>();
/** Raise one idle runtime for its next turn without replaying work or rewriting the team assignment. */
export async function raiseForValidation(bridge: Bridge, teamId: string, member: TeamAssistant) {
  const params = { team_id: teamId, conversation_id: member.conversation_id };
  if (!member.conversation_id || pending.has(member.conversation_id)) return;
  pending.add(member.conversation_id);
  try {
    const [snapshot, quota, windows] = await Promise.all([
      bridge.team.getConfigOptions.invoke(params),
      quotaFor(bridge, member.conversation_id),
      member.assistant_backend === 'antigravity'
        ? bridge.application.antigravityQuota.invoke().catch((): [] => [])
        : Promise.resolve([]),
    ]);
    const option = snapshot.config_options.find((o) => o.category === 'model' || o.id === 'model');
    const current = option?.current_value;
    if (
      !option ||
      !current ||
      quota === 0 ||
      familyQuota(current, windows) === 0 ||
      !member.model ||
      member.model !== current
    )
      return;
    const prices = loadPriceTable();
    const catalog = option.options.map((o) =>
      withHealth(
        {
          value: o.value,
          quotaRemaining: familyQuota(o.value, windows),
          label: o.label ?? o.name ?? o.value,
          inputCost: prices[o.value]?.inputPricePerM,
          outputCost: prices[o.value]?.outputPricePerM,
        },
        member.assistant_backend,
        quota
      )
    );
    if (
      recommendForTask(
        member,
        catalog.filter((m) => m.value === current).map((m) => ({ ...m, reliable: true })),
        '',
        true
      ).matched
    )
      return;
    const best = recommendForTask(member, catalog, '', true);
    if (!best.matched || !best.suggestion || best.suggestion === current) return;
    const fresh = await bridge.team.get.invoke({ id: teamId });
    const slot = fresh.assistants.find(
      (m) => m.slot_id === member.slot_id && m.conversation_id === member.conversation_id
    );
    if (
      !slot ||
      slot.model !== current ||
      slot.status === 'active' ||
      slot.assistant_backend !== member.assistant_backend
    )
      return;
    const response = await bridge.acpConversation.setConfigOption.invoke({
      conversation_id: member.conversation_id,
      option_id: option.id,
      value: best.suggestion,
    });
    const after = response.config_options ?? (await bridge.team.getConfigOptions.invoke(params)).config_options;
    if (after.find((o) => o.id === option.id)?.current_value === best.suggestion) {
      promotions.set(member.conversation_id, { base: current, model: best.suggestion });
      return best.suggestion;
    }
  } finally {
    pending.delete(member.conversation_id);
  }
}

/** Listen only to structured backend outcomes, never free-form assistant messages. */
export function listenForQuality(bridge: Bridge, team: TTeam, onChange: () => void) {
  const promote = (member: TeamAssistant) => {
    void raiseForValidation(bridge, team.id, member)
      .then((model) => {
        if (model) onChange();
      })
      .catch((error) => console.warn('Team model escalation unavailable', error));
  };
  const ready = bridge.team.agentRuntimeStatusChanged?.on?.((event) => {
    if (event.team_id !== team.id || event.status !== 'ready') return;
    void reconcileRuntime(bridge, team.id, event.slot_id, event.conversation_id)
      .then((changed) => {
        if (changed) onChange();
      })
      .catch((error) => console.warn('Could not verify assigned runtime', error));
  });
  const off = bridge.conversation?.turnCompleted?.on?.((e) => {
    const m = team.assistants.find((a) => a.conversation_id === e.session_id);
    if (!m || !e.turn_id || e.status !== 'finished' || !['ai_waiting_input', 'error'].includes(e.state)) return;
    const model = e.model?.use_model || m.model;
    if (!model) return;
    const invalid =
      e.state === 'error' &&
      /^(validation_failed|quality_gate_failed|failed_validation|tests_failed)\b/i.test(e.detail);
    if (
      observeOutcome(m.assistant_backend, model, e.session_id + ':' + e.turn_id, e.state !== 'error') &&
      invalid &&
      model === m.model
    )
      promote(m);
  });
  const tasks = bridge.team.taskChanged?.on?.((e) => {
    if (
      e.team_id !== team.id ||
      !e.task?.owner ||
      !['validation_failed', 'failed_validation', 'failed', 'rejected', 'quality_gate_failed'].includes(e.task.status)
    )
      return;
    const matches = team.assistants.filter((a) => a.slot_id === e.task?.owner || a.assistant_name === e.task?.owner);
    const m = matches[0];
    if (matches.length !== 1 || !m?.model) return;
    if (
      observeOutcome(m.assistant_backend, m.model, 'task:' + team.id + ':' + e.task.id, false) &&
      e.task.status !== 'failed'
    )
      promote(m);
  });
  return () => {
    ready?.();
    off?.();
    tasks?.();
  };
}

/** A dormant CLI can wake on a vendor default even when the roster and snapshot agree. */
export async function reconcileRuntime(
  bridge: Bridge,
  team_id: string,
  slot_id: string,
  conversation_id: string,
  beforeSend = false
) {
  const team = await bridge.team.get.invoke({ id: team_id });
  const slot = team.assistants.find((s) => s.slot_id === slot_id && s.conversation_id === conversation_id);
  if (!slot) throw new Error('Missing runtime assignment');
  if (!slot.model || slot.model === 'default' || slot.assistant_backend === 'aionrs') return false;
  const params = { team_id, conversation_id };
  const snapshot = await bridge.team.getConfigOptions.invoke(params).catch(async (error: unknown) => {
    if (!beforeSend || !(error instanceof Error && 'code' in error && error.code === 'TEAM_RUNTIME_NOT_READY'))
      throw error;
    await bridge.team.attachAgent.invoke({ team_id, slot_id });
    return bridge.team.getConfigOptions.invoke(params);
  });
  const option = snapshot.config_options.find((o) => o.category === 'model' || o.id === 'model');
  const raised = promotions.get(conversation_id);
  if (raised && raised.base === slot.model && raised.model === option?.current_value) return false;
  promotions.delete(conversation_id);
  if (option?.current_value === slot.model) return false;
  if (!option || !option.options.some((o) => o.value === slot.model)) throw new Error('Assigned model unavailable');
  const response = await bridge.team.setConfigOption.invoke({ ...params, option_id: option.id, value: slot.model });
  const live = response.config_options ?? (await bridge.team.getConfigOptions.invoke(params)).config_options;
  if (live.find((o) => o.id === option.id)?.current_value !== slot.model)
    throw new Error('Assigned runtime model did not match');
  return true;
}
