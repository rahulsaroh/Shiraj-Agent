import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ipcBridge } from '@/common';
import { Alert, Button, Empty, Spin, Tag, Typography } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ArtifactPanel } from './ArtifactPanel';
import useSWR from 'swr';
import type { DurableRun, DurableRunStatus } from '@/common/types/run/durableRun';
import {
  buildRunTree,
  projectConversationRun,
  sortRunsForInbox,
  type RunTreeNode,
} from '@/common/types/run/durableRun';
import { useNavigate, useSearchParams } from 'react-router-dom';

const statusKeys = {
  queued: 'automation.status.queued',
  running: 'automation.status.running',
  waiting: 'automation.status.needsReview',
  interrupted: 'automation.status.interrupted',
  completed: 'automation.status.completed',
  failed: 'automation.status.failed',
  cancelled: 'automation.status.cancelled',
} as const satisfies Record<DurableRunStatus, string>;

export default function RunsInbox() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const targetRunId = searchParams.get('runId');
  const targetRunRef = useRef<HTMLLIElement | null>(null);
  const canListOrg = Boolean(window.electronAPI?.orgListRuns);
  const { data, error, isLoading, isValidating, mutate } = useSWR(
    'durable:listRuns',
    async () => {
      const [org, conversations] = await Promise.allSettled([
        canListOrg ? window.electronAPI.orgListRuns() : Promise.resolve([]),
        ipcBridge.database.getUserConversations.invoke({ limit: 100 }),
      ]);
      if ((!canListOrg || org.status === 'rejected') && conversations.status === 'rejected') throw conversations.reason;
      return {
        partialError: org.status === 'rejected' || conversations.status === 'rejected',
        runs: sortRunsForInbox([
          ...(org.status === 'fulfilled' ? org.value : []),
          ...(conversations.status === 'fulfilled'
            ? conversations.value.items.map(projectConversationRun).filter((run) => run !== null)
            : []),
        ]),
      };
    },
    { refreshInterval: 5000, shouldRetryOnError: false }
  );
  useEffect(() => {
    if (!canListOrg) return;
    return ipcBridge.org.onRunProgress((event) => {
      if (event.type !== 'progress') void mutate();
    });
  }, [canListOrg, mutate]);
  const [resumingId, setResumingId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const runAction = async (runId: string, kind: 'resume' | 'cancel', turnId?: string) => {
    if (cancellingId !== null || (kind === 'resume' && resumingId !== null)) return;
    const setPendingId = kind === 'resume' ? setResumingId : setCancellingId;
    setPendingId(runId);
    setActionError('');
    try {
      if (kind === 'cancel' && turnId) {
        await ipcBridge.conversation.stop.invoke({ conversation_id: runId, turn_id: turnId });
      } else {
        await ipcBridge.org[kind]({ runId });
      }
      await mutate();
    } catch {
      setActionError(t('common.loadFailed'));
    } finally {
      setPendingId(null);
    }
  };
  const dates = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const trees = useMemo(() => buildRunTree(data?.runs ?? []), [data?.runs]);

  useEffect(() => {
    if (!targetRunId || !targetRunRef.current) return;
    targetRunRef.current.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [targetRunId, data?.runs]);

  const renderNode = (node: RunTreeNode): React.ReactNode => {
    const run: DurableRun = node.run;
    const isTargetRun = Boolean(targetRunId && run.runId === targetRunId);
    return (
      <li
        key={`${run.source}:${run.runId}`}
        ref={isTargetRun ? targetRunRef : undefined}
        data-highlighted={isTargetRun ? 'true' : undefined}
        className={isTargetRun ? 'bg-fill-2 rd-8px p-8px' : undefined}
        style={{ marginInlineStart: node.level * 24 }}
      >
        <div className='flex flex-wrap items-center gap-12px'>
          <Typography.Text className='break-all'>{run.label}</Typography.Text>
          <Tag>{t(statusKeys[run.status])}</Tag>
          <time className='text-t-secondary'>{dates.format(run.updatedAt)}</time>
          {run.depth !== undefined && (
            <Tag>
              {t('automation.delegationDepth')}: {run.depth}
            </Tag>
          )}
          {run.targetNodeId && <Tag>{run.targetNodeId}</Tag>}
          {run.source === 'conversation' && (
            <Button size='small' onClick={() => void navigate(`/conversation/${encodeURIComponent(run.runId)}`)}>
              {t('common.open')}
            </Button>
          )}
          {run.status === 'interrupted' && run.source === 'org' && (
            <Button
              size='small'
              loading={resumingId === run.runId}
              disabled={resumingId !== null || cancellingId !== null}
              onClick={() => void runAction(run.runId, 'resume')}
            >
              {t('pipeline.resume')}
            </Button>
          )}
          {run.status === 'running' && (run.source === 'org' || run.turnId) && (
            <Button
              size='small'
              status='danger'
              disabled={cancellingId !== null}
              onClick={() => void runAction(run.runId, 'cancel', run.turnId)}
            >
              {t('common.cancel')}
            </Button>
          )}
        </div>
        {(run.pendingPermission || (run.planSummary && run.planSummary.length > 0)) && (
          <div className='flex flex-wrap items-center gap-8px mt-4px text-12px text-t-secondary'>
            {run.pendingPermission && (
              <span>
                <Tag color='orange'>{t('automation.pendingPermission')}</Tag>{' '}
                {[run.pendingPermission.tool, run.pendingPermission.description].filter(Boolean).join(': ')}
              </span>
            )}
            {run.planSummary && run.planSummary.length > 0 && (
              <span>
                {t('automation.planSummary')}: {run.planSummary.join(' · ')}
              </span>
            )}
          </div>
        )}
        {run.source === 'org' && run.projectId && window.electronAPI?.orgArtifacts && (
          <details open={isTargetRun}>
            <summary>{t('common.open')}</summary>
            <ArtifactPanel projectId={run.projectId} runId={run.runId} api={window.electronAPI.orgArtifacts} />
          </details>
        )}
        {node.children.length > 0 && <ul>{node.children.map(renderNode)}</ul>}
      </li>
    );
  };

  return (
    <main className='h-full overflow-auto p-20px'>
      {!canListOrg && <Alert type='info' content={t('automation.runsDesktopOnly')} />}
      <header className='flex flex-wrap items-center justify-between gap-12px'>
        <Typography.Title heading={4}>{t('automation.runHistory')}</Typography.Title>
        <Button loading={isValidating} onClick={() => void mutate()}>
          {t('common.refresh')}
        </Button>
      </header>
      {(error || data?.partialError) && <Alert type='error' content={t('common.loadFailed')} />}
      {actionError && <Alert type='error' content={actionError} />}
      {isLoading && <Spin />}
      {data?.runs.length === 0 && <Empty description={t('automation.noData')} />}
      {!!data?.runs.length && <ul>{trees.map(renderNode)}</ul>}
    </main>
  );
}
