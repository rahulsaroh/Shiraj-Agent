import { fetchManagedAgents } from '@renderer/utils/model/agentTypes';
import { buildAgentRuntimeModelInfo } from '@renderer/utils/model/agentRuntimeCatalog';
import { assistantRuntimeKey, type Assistant } from '@/common/types/agent/assistantTypes';
import React from 'react';
import { createRoot } from 'react-dom/client';
import enUS from '@arco-design/web-react/es/locale/en-US';
import jaJP from '@arco-design/web-react/es/locale/ja-JP';
import zhCN from '@arco-design/web-react/es/locale/zh-CN';
import zhTW from '@arco-design/web-react/es/locale/zh-TW';
import koKR from '@arco-design/web-react/es/locale/ko-KR';
import trTR from '@arco-design/web-react/es/locale/tr-TR';
import ruRU from '@arco-design/web-react/es/locale/ru-RU';
import ptBR from '@arco-design/web-react/es/locale/pt-BR';
import deDE from '@arco-design/web-react/es/locale/de-DE';
import esES from '@arco-design/web-react/es/locale/es-ES';
import frFR from '@arco-design/web-react/es/locale/fr-FR';
import { useTranslation } from 'react-i18next';
import { isRtlLanguage } from '@renderer/services/i18n/direction';
import { ConfigProvider, Modal, Message, Tag } from '@arco-design/web-react';
import type { TFunction } from 'i18next';
import { ipcBridge } from '@/common';
import { getCapacityTierColor } from '@/common/team/modelCapacity';
import { planCliAssignments, familyQuota, type AdminRequest, type TeamCliChange } from '@/common/team/teamAdmin';
import { syncTeamDefaults } from '@renderer/pages/organization/store/useOrgStore';
import { quotaFor } from './runtimeHealth';
import { executeAdmin } from './executeAdmin';

/** Apply one scoped roster request, then report the backend readback rather than the proposed settings. */
export async function applyCliPrompt(t: TFunction, request: AdminRequest, ids?: string[]): Promise<string> {
  const { assignments, teamName } = request;
  const review = t('team.configModal.capacity.review');
  if (!assignments?.length) return review;
  const teams = ids
    ? await Promise.all([...new Set(ids)].map((id) => ipcBridge.team.get.invoke({ id })))
    : await ipcBridge.team.list.invoke({ user_id: 'system_default_user' });
  const scope = teamName?.toLowerCase();
  const candidates = teams.filter(
    (team) =>
      team.mode === 'organization' &&
      (!scope || team.name.trim().toLowerCase() === scope || team.id === scope) &&
      planCliAssignments(team.assistants, assignments)?.length
  );
  if (candidates.length !== 1 || (!scope && !ids && assignments.every((a) => a.name === 'all teammates'))) {
    return [review, ...candidates.map((team) => team.name + ' · ' + team.id)].join('\n\n');
  }
  const team = candidates[0];
  const planned = planCliAssignments(team.assistants, assignments)!;
  const agents = await fetchManagedAgents();
  const changes: TeamCliChange[] = [];
  for (const {
    member,
    assignment: { cli, model },
  } of planned) {
    if (member.assistant_backend === cli && !model) continue;
    const agent = agents.find(
      (a) => a.backend === cli && a.enabled && a.installed && a.status !== 'offline' && a.status !== 'missing'
    );
    const info = agent && buildAgentRuntimeModelInfo(agent);
    const models = info?.available_models ?? [];
    const target = model
      ? models.find((m) => m.id === model)
      : (models.find((m) => m.id === info?.current_model_id) ??
        models.find((m) => m.id !== 'default' && m.id !== 'auto'));
    if (!target) return review + ' · ' + cli + ' ' + (model ?? '');
    if (member.assistant_backend !== cli || member.model !== target.id)
      changes.push({ slotId: member.slot_id, from: member.assistant_backend, cli, model: target.id });
  }
  if (!changes.length) return t('team.configModal.capacity.unchanged') + ' · ' + team.name;
  await ipcBridge.team.changeMemberClis.invoke({ id: team.id, changes });
  await ipcBridge.team.ensureSession.invoke({ team_id: team.id }).catch(() => {});
  const current = await ipcBridge.team.get.invoke({ id: team.id });
  const confirmed = current.assistants.filter((m) =>
    changes.some((c) => c.slotId === m.slot_id && c.cli === m.assistant_backend && c.model === m.model)
  );
  if (confirmed.length !== changes.length) throw new Error('readback');
  const saved = await syncTeamDefaults(team.id, confirmed).catch(() => new Set<string>());
  return [
    team.name,
    ...confirmed.map((m) =>
      [
        t('team.configModal.capacity.applied'),
        m.assistant_name,
        m.assistant_backend,
        m.model,
        saved.has(m.slot_id) ? '' : t('team.configModal.capacity.partial'),
      ]
        .filter(Boolean)
        .join(' · ')
    ),
  ].join('\n\n');
}

// main.tsx keeps its registry private. This detached root uses only Modal strings.
const modalLocales: Record<string, typeof enUS.Modal> = {
  'en-US': enUS.Modal,
  'ja-JP': jaJP.Modal,
  'zh-CN': zhCN.Modal,
  'zh-TW': zhTW.Modal,
  'ko-KR': koKR.Modal,
  'tr-TR': trTR.Modal,
  'ru-RU': ruRU.Modal,
  'pt-BR': ptBR.Modal,
  'de-DE': deDE.Modal,
  'es-ES': esES.Modal,
  'fr-FR': frFR.Modal,
};
function AdminProvider({ children }: React.PropsWithChildren) {
  const {
    i18n: { language },
  } = useTranslation();
  const locale = React.useMemo(() => ({ ...enUS, Modal: modalLocales[language] ?? enUS.Modal }), [language]);
  return (
    <ConfigProvider locale={locale} rtl={isRtlLanguage(language)}>
      {children}
    </ConfigProvider>
  );
}

/**
 * Render an informational Arco Modal using React 19's createRoot so callers
 * work even when Arco's global static react-19-adapter side effect hasn't run.
 */
function renderInfoModal(options: { title: string; content: React.ReactNode; style?: React.CSSProperties }) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const destroy = () => {
    root.unmount();
    host.remove();
  };
  const renderModal = (visible: boolean) => {
    const close = () => renderModal(false);
    root.render(
      <AdminProvider>
        <Modal
          visible={visible}
          title={options.title}
          style={options.style}
          cancelButtonProps={{ style: { display: 'none' } }}
          onOk={close}
          onCancel={close}
          afterClose={destroy}
        >
          {options.content}
        </Modal>
      </AdminProvider>
    );
  };
  renderModal(true);
}

/** Display an administration receipt locally, without starting a chat turn. */
export async function showAdmin(t: TFunction, ids: string[], request: AdminRequest, org: boolean, slot?: string) {
  if (request.assignments && org && !slot && ids.length) {
    const content = await applyCliPrompt(t, request, ids).catch(() => t('team.configModal.capacity.failed'));
    renderInfoModal({ title: t('team.configModal.capacity.title'), content });
    return;
  }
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
  renderInfoModal({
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
