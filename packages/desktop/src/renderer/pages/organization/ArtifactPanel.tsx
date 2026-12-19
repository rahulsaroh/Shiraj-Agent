import { ipcBridge } from '@/common';
import type { WorkArtifact } from '@/common/types/run/artifact';
import { usePreviewLauncher } from '@renderer/hooks/file/usePreviewLauncher';
import { useOptionalPreviewContext } from '@renderer/pages/conversation/Preview/context/PreviewContext';
import { getContentTypeByExtension } from '@renderer/pages/conversation/Preview/fileUtils';
import { buildVscodeFileUrl } from '@renderer/utils/file/fileUrls';
import { Alert, Button, Empty, Spin, Tag, Typography } from '@arco-design/web-react';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';

type ArtifactScope = Pick<WorkArtifact, 'projectId' | 'runId'>;

type ArtifactPanelProps = ArtifactScope & {
  rootPath?: string | null;
  api: {
    listArtifacts: (scope: ArtifactScope) => Promise<WorkArtifact[]>;
    registerArtifact: (input: ArtifactScope & { kind: 'file'; path: string }) => Promise<WorkArtifact>;
    readArtifactPreview?: (input: ArtifactScope & { artifactId: string }) => Promise<string>;
  };
};

/** Show a run's artifact metadata and register files using the existing picker. */
export function ArtifactPanel(props: ArtifactPanelProps) {
  return <ArtifactPanelScope key={JSON.stringify([props.projectId, props.runId])} {...props} />;
}

function ArtifactPanelScope({ projectId, runId, rootPath, api }: ArtifactPanelProps) {
  const { t, i18n } = useTranslation();
  const [picking, setPicking] = useState(false);
  const [registrationFailed, setRegistrationFailed] = useState(false);
  const [openingId, setOpeningId] = useState<string>();
  const [openFailed, setOpenFailed] = useState(false);
  const [previewId, setPreviewId] = useState<string>();
  const [previewText, setPreviewText] = useState<string>();
  const [previewFailed, setPreviewFailed] = useState(false);
  const { launchPreview } = usePreviewLauncher();
  const hasPreviewContext = useOptionalPreviewContext() !== null;
  const scope = { projectId, runId };
  const { data, error, isValidating, mutate } = useSWR(['org:artifacts', projectId, runId], () =>
    api.listArtifacts(scope)
  );

  async function registerFile() {
    setPicking(true);
    setRegistrationFailed(false);
    try {
      const files = await ipcBridge.dialog.showOpen.invoke({
        properties: ['openFile'],
        defaultPath: rootPath ?? undefined,
      });
      if (files?.[0]) {
        await api.registerArtifact({ ...scope, kind: 'file', path: files[0] });
        await mutate();
      }
    } catch {
      setRegistrationFailed(true);
    } finally {
      setPicking(false);
    }
  }

  async function openArtifact(artifact: WorkArtifact) {
    setOpeningId(artifact.id);
    setOpenFailed(false);
    try {
      if (artifact.kind === 'file') {
        await ipcBridge.shell.openFile.invoke(artifact.path);
      } else {
        await ipcBridge.shell.openExternal.invoke(artifact.url);
      }
    } catch {
      setOpenFailed(true);
    } finally {
      setOpeningId(undefined);
    }
  }

  // Inline-readable kinds stay on the main-side text read; everything else
  // is rich/binary and goes through the conversation Preview stack (or
  // OS-open, labelled `openExternally`, when no conversation context exists).
  const isInlinePreviewType = (path: string) =>
    ['code', 'diff', 'csv', 'markdown'].includes(getContentTypeByExtension(path));

  async function togglePreview(artifact: WorkArtifact) {
    if (artifact.kind === 'file' && !isInlinePreviewType(artifact.path) && hasPreviewContext) {
      await launchPreview({
        originalPath: artifact.path,
        contentType: getContentTypeByExtension(artifact.path),
        editable: false,
      });
      return;
    }
    if (previewId === artifact.id) {
      setPreviewId(undefined);
      setPreviewText(undefined);
      return;
    }
    setPreviewId(artifact.id);
    setPreviewFailed(false);
    setPreviewText(undefined);
    try {
      const text = await api.readArtifactPreview?.({ ...scope, artifactId: artifact.id });
      setPreviewText(text ?? '');
    } catch {
      setPreviewFailed(true);
    }
  }

  return (
    <section aria-label={t('pipeline.artifacts')} className='flex flex-col gap-2'>
      <div className='flex flex-wrap items-center gap-2'>
        <h3 className='m-0'>{t('pipeline.artifacts')}</h3>
        <Button size='small' loading={picking} onClick={() => void registerFile()}>
          {t('fileSelection.selectFile')}
        </Button>
        <Button size='small' loading={isValidating} onClick={() => void mutate()}>
          {t('common.refresh')}
        </Button>
      </div>
      {(error || registrationFailed || openFailed || previewFailed) && (
        <Alert type='error' content={t('common.error')} />
      )}
      {!data && isValidating && <Spin />}
      {data?.length === 0 && <Empty />}
      {!!data?.length && (
        <ul className='m-0 list-none p-0'>
          {data.map((artifact) => (
            <li key={artifact.id} className='flex flex-col gap-1 break-all py-2'>
              <div className='flex flex-wrap items-center gap-2'>
                <strong>{artifact.name}</strong>
                {artifact.kind === 'file' && <Tag>{t('common.file')}</Tag>}
                <time dateTime={new Date(artifact.updatedAt).toISOString()}>
                  {new Date(artifact.updatedAt).toLocaleString(i18n.language)}
                </time>
              </div>
              <span>{artifact.kind === 'file' ? artifact.path : artifact.url}</span>
              <div className='flex items-center gap-2'>
                <Button
                  size='mini'
                  loading={openingId === artifact.id}
                  disabled={openingId !== undefined && openingId !== artifact.id}
                  onClick={() => void openArtifact(artifact)}
                >
                  {t('common.open')}
                </Button>
                {artifact.kind === 'file' &&
                  api.readArtifactPreview &&
                  (() => {
                    if (isInlinePreviewType(artifact.path) || hasPreviewContext) {
                      return (
                        <Button size='mini' onClick={() => void togglePreview(artifact)}>
                          {t('preview.preview')}
                        </Button>
                      );
                    }
                    return (
                      <Button size='mini' onClick={() => void openArtifact(artifact)}>
                        {t('automation.automation.openExternally')}
                      </Button>
                    );
                  })()}
                {artifact.kind === 'file' && (
                  <Button
                    size='mini'
                    onClick={() =>
                      void ipcBridge.shell.openExternal
                        .invoke(buildVscodeFileUrl(artifact.path))
                        .catch(() => setOpenFailed(true))
                    }
                  >
                    {t('automation.automation.openInVscode')}
                  </Button>
                )}
              </div>
              {previewId === artifact.id && previewText !== undefined && (
                <pre className='m-0 max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs'>
                  {previewText.split('\n').map((lineText, index) => (
                    <span key={index} className='flex items-baseline gap-2'>
                      <span className='shrink-0 text-t-tertiary'>{index + 1}</span>
                      <Button
                        size='mini'
                        type='text'
                        className='min-w-0 flex-1 justify-start whitespace-pre-wrap break-words text-left text-xs'
                        title={t('automation.openInVscodeAtLine', {
                          defaultValue: 'Open in VS Code at line {{line}}',
                          line: index + 1,
                        })}
                        onClick={() =>
                          void ipcBridge.shell.openExternal
                            .invoke(buildVscodeFileUrl(artifact.path, { line: index + 1 }))
                            .catch(() => setOpenFailed(true))
                        }
                      >
                        {lineText || ' '}
                      </Button>
                    </span>
                  ))}
                </pre>
              )}
              {artifact.checkpointId && (
                <Typography.Text type='secondary'>
                  {t('automation.checkpoint')}: {artifact.checkpointId}
                </Typography.Text>
              )}
              {artifact.previewRoute && (
                <span>
                  {t('preview.preview')}: {artifact.previewRoute}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
