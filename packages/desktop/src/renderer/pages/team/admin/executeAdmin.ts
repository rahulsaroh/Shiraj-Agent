import { withHealth } from './runtimeHealth';
import { loadPriceTable } from '@/common/costs/priceTable';
import { recommendForTask, resolveTeamModel, type AdminRequest, type CatalogEntry } from '@/common/team/teamAdmin';
import { resolveTeamSessionMode } from '@/common/team/teamSessionMode';
import type { TeamAssistant } from '@/common/types/team/teamTypes';
import type { ipcBridge } from '@/common';

type TeamApi = Pick<
  typeof ipcBridge.team,
  'get' | 'getConfigOptions' | 'setConfigOption' | 'updateAgentModel' | 'setSessionMode'
>;
export type SyncDefaults = (id: string, changes: TeamAssistant[]) => Promise<Set<string>>;

/** This adapter deliberately has no access to a chat sender, provider, shell or knowledge loader. */
export async function executeAdmin(
  api: TeamApi,
  id: string,
  request: AdminRequest,
  slot?: string,
  sync?: SyncDefaults,
  catalogs = new Map<string, CatalogEntry[]>(),
  nextAssistant?: string,
  readQuota?: (id: string, cli: string) => Promise<number | undefined>,
  quotaByModel?: (cli: string, model: string) => number | undefined
) {
  const read = async () => (await api.get.invoke({ id })).assistants;
  const members = (await read()).filter((m) => !slot || m.slot_id === slot);
  if (!members.length || (request.self && !slot) || (slot && !request.self && (request.model || request.mode)))
    throw new Error('scope');
  if (request.persist && (slot || !sync)) throw new Error('scope');
  const prices = loadPriceTable();
  const rows = await Promise.all(
    members.map(async (member) => {
      const cli = member.assistant_backend?.trim().toLowerCase();
      const params = { team_id: id, conversation_id: member.conversation_id };
      const account = member.conversation_id ? await readQuota?.(member.conversation_id, cli) : undefined;
      const quota = quotaByModel?.(cli, member.model ?? '') ?? account;
      const options = member.conversation_id
        ? await api.getConfigOptions.invoke(params).catch((): undefined => undefined)
        : undefined;
      const option = options?.config_options?.find((o) => o.category === 'model' || o.id === 'model');
      const live = (option?.options ?? []).map((o) => ({ value: o.value, label: o.label ?? o.name ?? o.value }));
      const catalog: CatalogEntry[] = (live.length ? live : (catalogs.get(cli) ?? [])).map((o) =>
        withHealth(
          {
            ...o,
            quotaRemaining: quotaByModel?.(cli, o.value),
            inputCost: prices[o.value]?.inputPricePerM,
            outputCost: prices[o.value]?.outputPricePerM,
          },
          cli,
          account
        )
      );
      const recommendation = recommendForTask(
        member,
        catalog,
        request.task,
        member.status === 'failed' && /validation|failed checks/i.test(request.task ?? '')
      );
      const targeted = !!request.model && (request.self || request.cli === '*' || cli === request.cli);
      const choices = request.nextCli ? (catalogs.get(request.nextCli) ?? []) : catalog;
      const target =
        targeted && request.model && (!request.nextCli || nextAssistant)
          ? resolveTeamModel(request.nextCli ?? cli, request.model, choices)
          : undefined;
      if (target && quota !== 0 && !catalog.length && !request.nextCli) recommendation.suggestion = target;
      return Object.assign({ member, cli, params, option, target, quota }, recommendation, {
        status: (targeted && !target) || request.review ? `review` : `unchanged`,
      });
    })
  );
  if (request.persist && sync) {
    const current = await read();
    const confirmed = members.filter(
      (m) =>
        m.model &&
        m.model !== 'default' &&
        current.some(
          (c) =>
            c.slot_id === m.slot_id &&
            c.model === m.model &&
            c.assistant_id === m.assistant_id &&
            c.assistant_backend === m.assistant_backend
        )
    );
    const saved = await sync(id, confirmed);
    for (const row of rows) row.status = saved.has(row.member.slot_id) ? 'applied' : 'review';
    return rows;
  }
  if (request.mode) {
    const sessionMode = resolveTeamSessionMode(request.mode, members);
    await api.setSessionMode.invoke({ team_id: id, session_mode: sessionMode });
    if ((await api.get.invoke({ id })).session_mode !== sessionMode) throw new Error('mode');
    for (const row of rows) row.status = 'applied';
  }
  const targets = rows.filter((r) => r.target);
  if (request.nextCli) {
    // Runtime changes must preserve the current conversation. Stage a verified employee preference for the next launch.
    const staged = targets.map((r) => ({
      ...r.member,
      assistant_backend: request.nextCli!,
      assistant_id: nextAssistant,
      model: r.target,
    }));
    const saved = sync && staged.length ? await sync(id, staged).catch(() => new Set<string>()) : new Set<string>();
    for (const row of targets) {
      row.status = saved.has(row.member.slot_id) ? 'staged' : 'review';
      row.suggestion = request.nextCli + ' / ' + row.target;
    }
    return rows;
  }
  if (targets.length) {
    for (const row of targets) {
      const { member, target, params, option } = row;
      if (!target) continue;
      try {
        if (member.model !== target)
          await api.updateAgentModel.invoke({ team_id: id, slot_id: member.slot_id, model_id: target });
        if (option && option.current_value !== target) {
          const result = await api.setConfigOption.invoke({ ...params, option_id: option.id, value: target });
          const live = result.config_options ?? (await api.getConfigOptions.invoke(params)).config_options;
          if (live.find((o) => o.id === option.id)?.current_value !== target) row.status = 'review';
        } else if (!option && member.status === 'active') row.status = 'review';
      } catch {
        row.status = 'failed';
      }
    }
    const saved = await read();
    const confirmed: TeamAssistant[] = [];
    for (const row of targets) {
      const current = saved.find(
        (m) => m.slot_id === row.member.slot_id && m.assistant_backend === row.member.assistant_backend
      );
      if (current) row.member = current;
      if (!current || current.model !== row.target || row.status === 'failed') {
        row.status = 'failed';
        continue;
      }
      if (row.status !== 'review') row.status = 'applied';
      confirmed.push(current);
    }
    if (sync && confirmed.length) {
      const synced = await sync(id, confirmed).catch(() => new Set<string>());
      for (const row of targets)
        if (row.status === 'applied' && !synced.has(row.member.slot_id)) row.status = 'partial';
    }
  }
  return rows;
}
