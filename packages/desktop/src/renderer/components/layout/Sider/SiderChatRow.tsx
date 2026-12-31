/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Button, Dropdown, Input, Menu, Modal } from '@arco-design/web-react';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { ITeamRunEvent } from '@/common/types/team/teamTypes';
import { MessageOne, MoreOne, Peoples, Robot } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { OrgConversation } from '@/types/organization';
import { ORG_THEME_PALETTE } from '@/renderer/pages/organization/utils/orgTheme';
import { removeStack } from '@/renderer/utils/common';

/** Engine-status prefixes to strip from preview text (Step 1c). */
const ENGINE_STATUS_PREFIXES = [
  'Executive Directive Completed:',
  'Executive Directive',
  'Directive executed',
  'Halted:',
  'Response received',
];

export function getLastMessagePreview(conversation: OrgConversation): string {
  const msgs = conversation.messages;
  if (msgs.length === 0) return '';
  // Walk back from the end to find the last non-system message
  for (let i = msgs.length - 1; i >= 0; i--) {
    const msg = msgs[i];
    if (msg.role === 'system') continue;
    const text = msg.content.trim();
    // Skip engine-status text
    if (ENGINE_STATUS_PREFIXES.some((prefix) => text.startsWith(prefix))) continue;
    return text.replace(/\n/g, ' ');
  }
  return '';
}

type SiderChatRowProps = {
  conversation: OrgConversation;
  isSelected: boolean;
  isWorking?: boolean;
  inlinePreview?: boolean;
  badge?: string;
  iconKind?: 'ceo' | 'team' | 'chat';
  previewOverride?: string;
  relativeTime: string;
  onSelect: () => void;
  onOpenSideBySide?: () => void;
  onDelete?: () => void;
  onRename?: (title: string) => void;
};

export const SiderChatRow: React.FC<SiderChatRowProps> = ({
  conversation,
  isSelected,
  isWorking = false,
  inlinePreview = false,
  badge,
  iconKind,
  previewOverride,
  relativeTime,
  onSelect,
  onOpenSideBySide,
  onDelete,
  onRename,
}) => {
  const { t } = useTranslation();
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(conversation.title);
  const [deleting, setDeleting] = useState(false);

  const backendId = conversation.backendTeamId;
  const { data: run, mutate } = useSWR(
    backendId ? ['org-chat-run', backendId] : null,
    ([, team_id]) => ipcBridge.team.getRunState.invoke({ team_id }),
    { refreshInterval: 5000 }
  );

  useEffect(() => {
    if (!backendId) return;
    const handleRunEvent = (event: ITeamRunEvent) => {
      if (event.team_id === backendId) {
        void mutate();
      }
    };
    return removeStack(
      ipcBridge.team.runAccepted.on(handleRunEvent),
      ipcBridge.team.runStarted.on(handleRunEvent),
      ipcBridge.team.runUpdated.on(handleRunEvent),
      ipcBridge.team.runCompleted.on(handleRunEvent),
      ipcBridge.team.runCancelled.on(handleRunEvent),
      ipcBridge.team.runFailed.on(handleRunEvent)
    );
  }, [backendId, mutate]);

  const slots = run?.slot_work ?? run?.active_run?.slot_work ?? [];
  const backendStatus =
    slots.some((slot) => slot.state === 'running' || slot.state === 'starting') || run?.active_run?.status === 'running'
      ? 'working'
      : slots.some((slot) => slot.state === 'queued' || slot.state === 'paused') || run?.active_run
        ? 'queued_next'
        : run
          ? 'idle'
          : undefined;
  const status = isWorking ? 'working' : backendStatus;
  const rowIsWorking = status === 'working';
  const workingColor = ORG_THEME_PALETTE.working.borderColor;

  // Step 1c: show last user/assistant message text, never engine status text
  const preview = useMemo(
    () => (previewOverride !== undefined ? previewOverride : getLastMessagePreview(conversation)),
    [conversation, previewOverride]
  );
  const resolvedIconKind = iconKind ?? (conversation.type === 'ceo_directive' ? 'ceo' : 'chat');
  const hasMenuActions = Boolean(onOpenSideBySide || onRename || onDelete);
  const previewLabel = preview && (
    <span
      className={classNames('text-xs text-t-secondary truncate leading-snug', inlinePreview && 'min-w-0 flex-1')}
      title={preview}
    >
      {preview}
    </span>
  );

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      className={classNames(
        'p-3px rounded-4px cursor-pointer transition-colors flex flex-col gap-1px text-xs border select-none',
        isSelected
          ? 'bg-[rgba(var(--primary-6),0.10)] border-[rgba(var(--primary-6),0.25)] text-t-primary'
          : rowIsWorking
            ? 'bg-[rgba(16,185,129,0.08)] border-[rgba(16,185,129,0.35)] text-t-primary hover:bg-[rgba(16,185,129,0.12)]'
            : 'border-transparent hover:bg-fill-2 text-t-secondary hover:text-t-primary hover:border-[var(--color-border-2)]'
      )}
    >
      <div className={classNames('flex items-center gap-4px', !inlinePreview && 'justify-between')}>
        <div className={classNames('flex items-center gap-6px min-w-0', inlinePreview && preview && 'max-w-1/2')}>
          {resolvedIconKind === 'ceo' ? (
            <Robot
              size={13}
              theme='outline'
              className={classNames('shrink-0', rowIsWorking ? 'animate-pulse' : 'text-warning')}
              style={rowIsWorking ? { color: workingColor, filter: `drop-shadow(0 0 6px ${workingColor})` } : undefined}
            />
          ) : resolvedIconKind === 'team' ? (
            <Peoples
              size={13}
              theme='outline'
              className={classNames('shrink-0', rowIsWorking ? 'animate-pulse' : 'text-t-secondary')}
              style={rowIsWorking ? { color: workingColor, filter: `drop-shadow(0 0 6px ${workingColor})` } : undefined}
            />
          ) : (
            <MessageOne
              size={13}
              theme='outline'
              className={classNames('shrink-0', rowIsWorking ? 'animate-pulse' : 'text-t-secondary')}
              style={rowIsWorking ? { color: workingColor, filter: `drop-shadow(0 0 6px ${workingColor})` } : undefined}
            />
          )}
          {rowIsWorking ? (
            <span
              data-testid={`chat-working-dot-${conversation.id}`}
              className='size-6px rounded-full shrink-0 animate-pulse'
              style={{
                backgroundColor: workingColor,
                boxShadow: `0 0 6px ${workingColor}`,
              }}
              title={t('team.organization.activity.working', { defaultValue: 'Working' })}
            />
          ) : (
            conversation.type === 'ceo_directive' && (
              <span
                data-testid={`chat-stopped-dot-${conversation.id}`}
                className='size-6px rounded-full shrink-0 bg-t-tertiary/50'
                title={t('team.organization.activity.idle', { defaultValue: 'Idle' })}
              />
            )
          )}
          <span className='font-medium truncate' title={conversation.title}>
            {conversation.title}
          </span>
        </div>
        <span
          className={classNames('text-xs shrink-0', rowIsWorking ? 'font-medium' : 'text-t-tertiary')}
          style={rowIsWorking ? { color: workingColor } : undefined}
          title={relativeTime}
        >
          {status ? t(`team.organization.activity.${status}`) : relativeTime}
        </span>
        {inlinePreview && previewLabel}
        {hasMenuActions && (
          <div className={inlinePreview ? 'ms-auto shrink-0' : undefined} onClick={(event) => event.stopPropagation()}>
            <Dropdown
              trigger='click'
              droplist={
                <Menu>
                  {onOpenSideBySide && (
                    <Menu.Item key='open-side-by-side' onClick={onOpenSideBySide}>
                      {t('team.organization.openSideBySide', { defaultValue: 'Open side by side' })}
                    </Menu.Item>
                  )}
                  {onRename && (
                    <Menu.Item
                      key='rename'
                      onClick={() => {
                        setTitle(conversation.title);
                        setRenaming(true);
                      }}
                    >
                      {t('team.sider.rename')}
                    </Menu.Item>
                  )}
                  {onDelete && (
                    <Menu.Item key='delete' onClick={() => setDeleting(true)}>
                      {t('common.delete')}
                    </Menu.Item>
                  )}
                </Menu>
              }
            >
              <Button type='text' size='mini' aria-label={t('team.organization.moreActions')}>
                <MoreOne size={13} />
              </Button>
            </Dropdown>
            {onDelete && (
              <Modal
                title={t('common.delete')}
                visible={deleting}
                onCancel={() => setDeleting(false)}
                onOk={() => {
                  setDeleting(false);
                  onDelete();
                }}
              >
                {t('team.organization.deleteChatConfirm', { name: conversation.title })}
              </Modal>
            )}
            {onRename && (
              <Modal
                title={t('team.sider.rename')}
                visible={renaming}
                onCancel={() => setRenaming(false)}
                onOk={() => {
                  if (title.trim()) onRename(title.trim());
                  setRenaming(false);
                }}
              >
                <Input value={title} onChange={setTitle} />
              </Modal>
            )}
          </div>
        )}
      </div>
      {!inlinePreview && previewLabel}
      {badge && <span className='text-xs text-t-tertiary shrink-0'>{badge}</span>}
    </div>
  );
};

export default React.memo(SiderChatRow);
