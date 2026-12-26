/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, Empty, Message, Spin, Typography } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import type { IPipelineRun } from '@/common/types/pipeline/pipelineTypes';
import { RunTimeline } from './RunTimeline';

const PipelineRunScreen: React.FC<{ runId?: string }> = ({ runId }) => {
  const { t } = useTranslation();
  const api = window.electronAPI;
  const { data, error, isLoading, mutate } = useSWR<IPipelineRun[] | IPipelineRun | null>(
    ['pipeline', runId ?? null],
    async () => {
      if (runId && api?.pipelineGetRun) return api.pipelineGetRun(runId);
      if (!runId && api?.pipelineListRuns) return api.pipelineListRuns();
      throw new Error('Pipeline bridge unavailable');
    },
    { shouldRetryOnError: false }
  );
  const updateRun = async (action: () => Promise<IPipelineRun | null | undefined>) => {
    try {
      const updated = await action();
      if (!updated || updated.id !== runId) throw new Error('Pipeline operation was not confirmed');
      await mutate(updated, { revalidate: false });
    } catch (err) {
      console.warn('[PipelineTimelinePage] Pipeline operation failed:', err);
      Message.error(t('settings.webui.operationFailed'));
    }
  };
  if (isLoading)
    return (
      <div className='flex justify-center p-48px'>
        <Spin size={32} />
      </div>
    );
  return (
    <div className='w-full h-full min-h-0 overflow-y-auto box-border p-16px md:p-24px'>
      {runId && <Link to='/pipeline'>{t('common.back')}</Link>}
      {error ? (
        <Empty
          description={
            <>
              {t('common.loadFailed')} <Button onClick={() => void mutate()}>{t('common.retry')}</Button>
            </>
          }
        />
      ) : Array.isArray(data) ? (
        <>
          <Typography.Title heading={4}>{t('team.pipelineRuns')}</Typography.Title>
          {data.length ? (
            <ul
              className='m-0 list-none p-0 grid gap-12px'
              style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(300px, 100%), 1fr))' }}
            >
              {data.map((run) => (
                <li key={run.id} className='rounded-10px border border-solid border-b-base bg-2 p-12px'>
                  <Link to={'/pipeline/' + encodeURIComponent(run.id)}>{run.name}</Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty description={t('team.pipelineEmpty')} />
          )}
        </>
      ) : data ? (
        <RunTimeline
          run={data}
          onResume={api?.pipelineResume && ((id) => updateRun(async () => (await api.pipelineResume?.(id))?.run))}
          onRerunStep={api?.pipelineRerun && ((id, step) => updateRun(async () => api.pipelineRerun?.(id, step)))}
        />
      ) : (
        <Empty description={t('team.pipelineNotFound')} />
      )}
    </div>
  );
};

export const PipelineTimelinePage: React.FC = () => {
  const { runId } = useParams<{ runId: string }>();
  return <PipelineRunScreen key={runId ?? ''} runId={runId} />;
};

export default PipelineTimelinePage;
