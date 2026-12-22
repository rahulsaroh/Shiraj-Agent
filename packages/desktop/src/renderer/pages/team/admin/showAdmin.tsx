import { fetchManagedAgents } from '@renderer/utils/model/agentTypes';
import { buildAgentRuntimeModelInfo } from '@renderer/utils/model/agentRuntimeCatalog';
import { assistantRuntimeKey, type Assistant } from '@/common/types/agent/assistantTypes';
import React from 'react';
import { Modal, Message, Tag } from '@arco-design/web-react';
import type { TFunction } from 'i18next';
import { ipcBridge } from '@/common';
import { getCapacityTierColor } from '@/common/team/modelCapacity';
import { familyQuota, type AdminRequest } from '@/common/team/teamAdmin';
import { syncTeamDefaults } from '@renderer/pages/organization/store/useOrgStore';
import { quotaFor } from './runtimeHealth';
import { executeAdmin } from './executeAdmin';

/** Display an administration receipt locally, without starting a chat turn. */
export async function showAdmin(t: TFunction, ids: string[], request: AdminRequest, org: boolean, slot?: string) {
  if (!ids.length) {
    Message.warning(t('team.configModal.capacity.scope'));
    return;
  }
  const reports = [];
  const catalogs = new Map<string, { value: string; label: string }[]>();
  const agents = await fetchManagedAgents();
  for (const agent of agents) {
    if (!agent.enabled || !agent.installed || agent.status === 'offline' || agent.status === 'missing') continue;
    const cli = agent.backend || agent.id;
    const models = buildAgentRuntimeModelInfo(agent)?.available_models;
    if (models?.length && !catalogs.has(cli))
      catalogs.set(
        cli,
        models.map((m) => ({ value: m.id, label: m.label || m.id }))
      );
  }
  const windows = agents.some((a) => a.backend === 'antigravity' && a.enabled && a.installed)
    ? await ipcBridge.application.antigravityQuota.invoke().catch((): [] => [])
    : [];
  const assistant = request.nextCli
    ? ((await ipcBridge.assistants.list.invoke().catch((): Assistant[] => [])) as Assistant[]).find(
        (a) =>
          a.enabled !== false &&
          a.team_selectable !== false &&
          assistantRuntimeKey(a) === request.nextCli &&
          a.id.startsWith('bare:')
      )
    : undefined;
  for (const id of new Set(ids)) {
    try {
      const rows = await executeAdmin(
        ipcBridge.team,
        id,
        request,
        slot,
        org ? syncTeamDefaults : undefined,
        catalogs,
        assistant?.id,
        (conversation, cli) =>
          cli === 'antigravity' && windows.length ? Promise.resolve(undefined) : quotaFor(ipcBridge, conversation),
        (cli, model) => (cli === 'antigravity' ? familyQuota(model, windows) : undefined)
      );
      reports.push(
        <section key={id}>
          {ids.length > 1 && <strong>{id}</strong>}
          {rows.map(({ member, tier, status, suggestion, cli, quota }) => (
            <div key={member.slot_id} className='grid grid-cols-4 gap-2 py-2 items-center break-words'>
              <span>
                {member.assistant_name}
                <br />
                <Tag color={getCapacityTierColor(tier)}>{t(`team.configModal.capacity.${tier}`)}</Tag>
              </span>
              <span>
                {cli}
                <br />
                {member.model || '—'}
                {quota !== undefined && <Tag color={quota > 10 ? 'green' : 'orange'}>{quota}%</Tag>}
              </span>
              <span>{suggestion || '—'}</span>
              <span>
                {t(`team.configModal.capacity.${status}`)} {request.mode}
              </span>
            </div>
          ))}
        </section>
      );
    } catch {
      reports.push(
        <div key={id}>
          {id} — {t('team.configModal.applyFailed')}
        </div>
      );
    }
  }
  Modal.info({
    title: t('team.configModal.capacity.title'),
    style: { width: 'min(900px, 94vw)' },
    content: (
      <div>
        <div className='grid grid-cols-4 gap-2 font-bold'>
          {(['member', 'current', 'suggested', 'result'] as const).map((k) => (
            <span key={k}>{t(`team.configModal.capacity.${k}`)}</span>
          ))}
        </div>
        <div className='max-h-60vh overflow-auto'>{reports}</div>
      </div>
    ),
  });
}
