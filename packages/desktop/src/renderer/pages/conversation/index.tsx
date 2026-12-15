import { ipcBridge } from '@/common';
import { Button, Message } from '@arco-design/web-react';
import { SkeletonRows } from '@/renderer/components/org-states';
import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import useSWR from 'swr';
import ChatConversation from './components/ChatConversation';
import SplitViewLayout from './components/SplitViewLayout';
import { hasSplitPane } from './splitViewStore';
import { usePreviewContext } from '@/renderer/pages/conversation/Preview';
import { previewScopeKey } from '@/renderer/pages/conversation/Preview/context/previewScope';
import { setCurrentProject } from '@/renderer/pages/conversation/explorer/currentProjectStore';
import { setCurrentConversation } from '@/renderer/pages/conversation/explorer/currentConversationStore';
import { useAutoTitle } from '@/renderer/hooks/chat/useAutoTitle';
import { getConversationOrNull } from '@/renderer/pages/conversation/utils/conversationCache';
import {
  getOrganizationBackendTeamIds,
  isOrganizationBackendConversation,
  useOrgStore,
} from '@/renderer/pages/organization/store/useOrgStore';
import { rememberWorkplaceRoute } from '@/renderer/utils/navigation';
import {
  getSnapshotConversation,
  getSnapshotConversationProjectId,
} from '@/renderer/pages/conversation/GroupedHistory/hooks/useConversationListSync';

const ChatConversationIndex: React.FC = () => {
  const { id } = useParams();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { activeScope, setActiveScope } = useOrgStore();
  const { closePreviewIfScopeChanged } = usePreviewContext();
  const { syncTitleFromHistory } = useAutoTitle();
  const notFoundHandledIdRef = useRef<string | undefined>(undefined);
  const defaultConversationTitle = t('conversation.welcome.newConversation');

  const snapshotConversation = id ? getSnapshotConversation(id) : undefined;
  const {
    data: record,
    isLoading,
    mutate,
  } = useSWR(
    id ? `conversation/${id}` : null,
    () => {
      return getConversationOrNull(id!);
    },
    {
      fallbackData: snapshotConversation,
    }
  );
  const extra = record?.extra as { mode?: 'workplace' | 'organization'; team_id?: string; teamId?: string } | undefined;
  const teamId = extra?.team_id || extra?.teamId;
  const {
    data: owningTeam,
    error: ownerError,
    mutate: retryOwner,
  } = useSWR(teamId ? `team/${teamId}` : null, () => ipcBridge.team.get.invoke({ id: teamId! }), {
    shouldRetryOnError: false,
  });
  const waitingForOwner = Boolean(teamId && owningTeam === undefined);
  const linkedToOrganization = Boolean(
    (teamId && getOrganizationBackendTeamIds().has(teamId)) || (id && isOrganizationBackendConversation(id))
  );
  const mode =
    record && !waitingForOwner
      ? (owningTeam?.mode ?? extra?.mode ?? (linkedToOrganization ? 'organization' : 'workplace'))
      : undefined;
  const wrongReturn = mode === 'organization' && location.state?.requestedMode === 'workplace';
  const data = mode === activeScope && !wrongReturn ? record : undefined;

  useLayoutEffect(() => {
    if (!mode || wrongReturn) return;
    setActiveScope(mode);
    if (mode === 'workplace') rememberWorkplaceRoute(`${location.pathname}${location.search}${location.hash}`);
  }, [mode, wrongReturn, location.pathname, location.search, location.hash, setActiveScope]);

  // Close preview only when the isolation scope changes, not on every
  // conversation switch. Same-scope conversations keep the preview open. The
  // scope is `previewScopeKey` = project (falling back to workspace until the
  // backend populates project_id). The ref lives in PreviewContext (app-root
  // level) so it survives remounts.
  useEffect(() => {
    if (!data) return;
    const workspace = (data.extra as { workspace?: string } | undefined)?.workspace ?? null;
    closePreviewIfScopeChanged(previewScopeKey(data.project_id ?? null, workspace));
  }, [data, closePreviewIfScopeChanged]);

  // Publish the active project SYNCHRONOUSLY on conversation switch, from the
  // in-memory list snapshot (every row carries project_id) — before the async
  // `conversation.get` resolves. Without this the module store held the previous
  // conversation's project until the fetch landed (~120-280ms, seconds when the
  // conversation is cold / mid-backfill), so the Explorer painted the old
  // project's tree. A known conversation publishes its project id immediately
  // (covers never-opened rows — the snapshot is the full list); an unknown one
  // (brand-new / not yet in the snapshot) publishes null — an empty placeholder,
  // never a stale project. Runs before paint (layout effect) so no stale frame.
  useLayoutEffect(() => {
    setCurrentProject(data && id ? (getSnapshotConversationProjectId(id) ?? data.project_id ?? null) : null);
  }, [id, data]);

  // Post-resolve authoritative correction: once `conversation.get` lands, publish
  // its project_id (also the backfill path — a workspace conversation's
  // project_id flips None→Some server-side and re-flows here via the refetch
  // below). `setCurrentProject` dedups, so when the sync effect already set the
  // right value this is a no-op.
  useEffect(() => {
    if (data) setCurrentProject(data.project_id ?? null);
  }, [data]);

  // Publish the active conversation id so the Layout-level Explorer's "add to
  // chat" can target this conversation's send box. Cleared when leaving the
  // conversation route (id falsy) so a stale target can't leak.
  useEffect(() => {
    setCurrentConversation(data?.id ?? null);
  }, [data]);

  // Refetch this conversation when the backend reports it changed. This is also
  // the project_id backfill path: opening a workspace conversation lazily
  // backfills its project_id server-side (project_id None→Some), and the first
  // GET can land on the pre-backfill row (project_id null). The backend emits a
  // `conversation.listChanged` (action 'updated') once when the backfill lands;
  // this listener refetches → the now-populated project_id flows to
  // `setCurrentProject` above → the Explorer host appears. Responsive, no poll.
  useEffect(() => {
    if (!id) return;

    return ipcBridge.conversation.listChanged.on((event) => {
      if (event.conversation_id !== id || (event.action !== 'updated' && event.action !== 'created')) {
        return;
      }

      void mutate();
    });
  }, [id, mutate]);

  useEffect(() => {
    if (!data || data.name !== defaultConversationTitle) {
      return;
    }

    void syncTitleFromHistory(data.id);
  }, [data, defaultConversationTitle, syncTitleFromHistory]);

  // 会话不存在（例如从历史栈回到已删除会话）时，提示并替换路由到首页，
  // 避免渲染空骨架。每个 id 只触发一次。
  // Conversation does not exist (e.g. navigating back to a deleted one via
  // browser history): show a toast and replace the route with home, so we
  // don't render an empty skeleton. Fire at most once per id.
  useEffect(() => {
    if (!id || isLoading || record || notFoundHandledIdRef.current === id) return;
    notFoundHandledIdRef.current = id;
    Message.warning(t('conversation.notFound'));
    navigate('/', { replace: true });
  }, [id, isLoading, record, navigate, t]);

  if (wrongReturn) return <Navigate to='/guid' replace />;
  if (waitingForOwner && ownerError) return <Button onClick={() => void retryOwner()}>{t('common.retry')}</Button>;
  if (record && !data) return <SkeletonRows rows={5} />;
  if (isLoading && !data) return <SkeletonRows rows={5} />;
  // The primary (route) chat is pane 1 of MAX_SPLIT_PANES; side panes render
  // beside it inside SplitViewLayout. Never let the route id duplicate a pane.
  const primaryOpenAsPane = Boolean(id && hasSplitPane(id));
  return (
    <SplitViewLayout>
      <ChatConversation conversation={data ?? undefined} hideSendBox={primaryOpenAsPane} />
    </SplitViewLayout>
  );
};

export default ChatConversationIndex;
