/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Tag } from '@arco-design/web-react';
import { chatFileRefKey, chatFileRefPath, uploadFileRef, type ChatFileRef } from '@/common/types/chatFile';
import { usePreviewLauncher } from '@/renderer/hooks/file/usePreviewLauncher';
import { getFileTypeInfo } from '@/renderer/utils/file/fileType';
import { resolveChatFileLink } from '@/renderer/components/Markdown/markdownUtils';
import { useLocalFilePreview } from '@/renderer/pages/conversation/Preview/hooks/useLocalFilePreview';
import { usePasteService } from '@/renderer/hooks/file/usePasteService';
import { allSupportedExts, type FileMetadata } from '@/renderer/services/FileService';
import { Down, Right } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { ToolMessage } from '@/common/chat/normalizeToolCall';
import MessageToolGroupSummary from '@/renderer/pages/conversation/Messages/components/MessageToolGroupSummary';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Checkbox } from '@arco-design/web-react';
import styles from './TeamChat.module.css';
import { splitMessageActivity } from './messageActivity';

const noAttachments: ChatFileRef[] = [];

/** Keeps pasted files with the composer that received them. */
export function useOrgChatAttachments(threadId: string, backendConversationId?: string) {
  const [drafts, setDrafts] = useState<Record<string, ChatFileRef[]>>({});
  const [pending, setPending] = useState<Record<string, number>>({});
  const files = drafts[threadId] ?? noAttachments;
  const addFiles = useCallback(
    (items: FileMetadata[]) => {
      setDrafts((current) => ({
        ...current,
        [threadId]: [...(current[threadId] ?? noAttachments), ...items.map(({ path }) => uploadFileRef(path))],
      }));
    },
    [threadId]
  );
  const paste = usePasteService({
    supportedExts: allSupportedExts,
    onFilesAdded: addFiles,
    conversation_id: backendConversationId,
  });
  const onPaste = async (event: React.ClipboardEvent) => {
    if (!event.clipboardData.files.length) return paste.onPaste(event);
    setPending((current) => ({ ...current, [threadId]: (current[threadId] ?? 0) + 1 }));
    try {
      return await paste.onPaste(event);
    } finally {
      setPending((current) => {
        const next = { ...current };
        if (next[threadId] > 1) next[threadId]--;
        else delete next[threadId];
        return next;
      });
    }
  };

  return {
    files,
    paste: { ...paste, onPaste },
    isPasting: Boolean(pending[threadId]),
    clear: () => setDrafts((current) => ({ ...current, [threadId]: noAttachments })),
    remove: (index: number) =>
      setDrafts((current) => ({
        ...current,
        [threadId]: current[threadId]?.filter((_, i) => i !== index) ?? noAttachments,
      })),
  };
}

/** Shows attached file names in the composer and the sent message. */
export function OrgChatAttachments({
  files,
  onRemove,
  isPasting,
  workspacePath,
}: {
  files?: ChatFileRef[];
  onRemove?: (index: number) => void;
  isPasting?: boolean;
  workspacePath?: string | null;
}) {
  const { t } = useTranslation();
  const { launchPreview } = usePreviewLauncher(workspacePath);
  if (!files?.length && !isPasting) return null;
  return (
    <div className='flex flex-wrap gap-4px p-6px min-w-0'>
      {files?.map((file, index) => {
        const path = chatFileRefPath(file);
        const fileName = path.split(/[\\/]/).pop() || path;
        return (
          <Tag key={`${chatFileRefKey(file)}-${index}`} closable={Boolean(onRemove)} onClose={() => onRemove?.(index)}>
            <Button
              type='text'
              size='mini'
              className='!px-2px !h-auto'
              title={path}
              onClick={() => void launchPreview({ ...getFileTypeInfo(fileName), fileRef: file, file_name: fileName })}
            >
              {fileName}
            </Button>
          </Tag>
        );
      })}
      {isPasting && (
        <span role='status' className='text-xs text-t-secondary'>
          {t('common.fileAttach.uploading')}
        </span>
      )}
    </div>
  );
}

/** Keeps Organization execution details available without crowding the reply. */
export const OrgMessageContent: React.FC<{
  content: string;
  workspacePath?: string | null;
  toolMessages?: ToolMessage[];
  durationMs?: number;
  activityText?: string | null;
  activityHeader?: React.ReactNode;
  streaming?: boolean;
}> = ({ content, workspacePath, toolMessages, durationMs, activityText, activityHeader, streaming = false }) => {
  const { t } = useTranslation();
  const openLocalFile = useLocalFilePreview(workspacePath ?? undefined);
  const [expanded, setExpanded] = useState(streaming);
  const detailsId = useId();
  const viewportRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const followScroll = useRef(true);
  const { reply, activity } = useMemo(() => splitMessageActivity(content), [content]);
  const liveActivity = streaming ? activityText : undefined;
  const activityDetails = [activity, streaming ? undefined : activityText].filter(Boolean).join('\n');
  const hasActivity = Boolean(activityDetails || toolMessages?.length);
  const hasViewport = streaming || hasActivity;

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const body = bodyRef.current;
    if (!streaming || !viewport || !body) return;

    const scrollToLatest = () => {
      if (followScroll.current) viewport.scrollTop = viewport.scrollHeight;
    };
    scrollToLatest();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(scrollToLatest);
    observer.observe(body);
    return () => observer.disconnect();
  }, [streaming, activityDetails, activityText, toolMessages?.length]);

  return (
    <>
      {hasViewport && (
        <div className={streaming ? styles.liveCard + ' group' : undefined}>
          {activityHeader}
          <div
            ref={viewportRef}
            className={streaming ? styles.liveReplyViewport : styles.replyViewport}
            tabIndex={streaming || expanded ? 0 : undefined}
            role='region'
            aria-label={t('messages.activity.usedTools', { defaultValue: 'Used tools' })}
            onScroll={(event) => {
              const viewport = event.currentTarget;
              followScroll.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 24;
            }}
          >
            <div ref={bodyRef}>
              {liveActivity && (
                <div
                  role='status'
                  className='mb-8px whitespace-pre-wrap break-words font-mono text-xs text-t-secondary leading-relaxed'
                >
                  {liveActivity}
                </div>
              )}
              {hasActivity && (
                <div className='w-full whitespace-normal'>
                  <Button
                    type='text'
                    size='mini'
                    className='!text-xs !font-medium !text-t-secondary hover:!text-t-primary !px-6px !py-2px !h-24px rounded-6px hover:!bg-fill-2'
                    icon={expanded ? <Down size={12} aria-hidden /> : <Right size={12} aria-hidden />}
                    aria-expanded={expanded}
                    aria-controls={detailsId}
                    onClick={() => setExpanded((value) => !value)}
                  >
                    {t('messages.activity.usedTools', { defaultValue: 'Used tools' })}
                  </Button>
                </div>
              )}
              {hasActivity && (
                <div id={detailsId} hidden={!expanded}>
                  {expanded && (
                    <div
                      className={
                        streaming
                          ? styles.activityDetails
                          : 'mt-6px mb-10px p-10px rounded-8px bg-[var(--bg-1)] border border-[var(--color-border-2)]/70 text-xs flex flex-col gap-6px'
                      }
                    >
                      {toolMessages && toolMessages.length > 0 && (
                        <MessageToolGroupSummary
                          manualExpansion={streaming}
                          messages={toolMessages}
                          durationMs={durationMs}
                          workspacePath={workspacePath}
                        />
                      )}
                      {activityDetails && (
                        <div className='whitespace-pre-wrap break-words text-t-secondary font-mono text-xs leading-relaxed'>
                          {activityDetails}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {reply && (
        <div className={styles.reply}>
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            urlTransform={(url) => (resolveChatFileLink(url, workspacePath) ? url : defaultUrlTransform(url))}
            components={{
              input: ({ checked }) => <Checkbox checked={checked} disabled />,
              a: ({ href, children }) => {
                const reference = href && resolveChatFileLink(href, workspacePath);
                return reference ? (
                  <Button
                    type='text'
                    size='mini'
                    className={styles.fileLink}
                    title={reference.rawReference}
                    onClick={() => void openLocalFile(reference.filePath, reference)}
                  >
                    {children}
                  </Button>
                ) : (
                  <a href={href} target='_blank' rel='noreferrer'>
                    {children}
                  </a>
                );
              },
              code: ({ className, children }) => {
                const reference =
                  !className && typeof children === 'string' && !children.includes('\n')
                    ? resolveChatFileLink(children, workspacePath)
                    : null;
                const code = <code className={className}>{children}</code>;
                return reference ? (
                  <Button
                    type='text'
                    size='mini'
                    className={styles.fileLink}
                    title={reference.rawReference}
                    onClick={() => void openLocalFile(reference.filePath, reference)}
                  >
                    {code}
                  </Button>
                ) : (
                  code
                );
              },
            }}
          >
            {reply}
          </ReactMarkdown>
        </div>
      )}
    </>
  );
};
