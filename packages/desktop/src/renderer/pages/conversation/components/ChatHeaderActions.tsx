/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Dropdown, Menu, Message, Tooltip } from '@arco-design/web-react';
import { ApplicationOne, Browser, Contrast, Download, ListCheckbox, MagicWand, OffScreenTwo } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ipcBridge } from '@/common';
import type { TChatConversation } from '@/common/config/storage';
import {
  dispatchWorkspaceToggleEvent,
  WORKSPACE_STATE_EVENT,
  type WorkspaceStateDetail,
} from '@/renderer/utils/workspace/workspaceEvents';
import { buildConversationMarkdown } from '../GroupedHistory/utils/exportHelpers';
import { ArtifactGalleryModal } from './ArtifactGalleryModal';
import { ModelComparisonModal } from './ModelComparisonModal';
import { WorkspacePresetModal } from './WorkspacePresetModal';

type ChatHeaderActionsProps = {
  conversation?: TChatConversation;
  isBrowserOpen: boolean;
  onToggleBrowser: () => void;
};

export const ChatHeaderActions: React.FC<ChatHeaderActionsProps> = ({
  conversation,
  isBrowserOpen,
  onToggleBrowser,
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [isArtifactsOpen, setIsArtifactsOpen] = useState(false);
  const [isPresetOpen, setIsPresetOpen] = useState(false);
  const [isCompareOpen, setIsCompareOpen] = useState(false);
  const [isWorkspaceOpen, setIsWorkspaceOpen] = useState(false);
  const workspacePath = (conversation?.extra as { workspace?: string } | undefined)?.workspace;

  useEffect(() => {
    const handleState = (e: Event) => {
      const customEvent = e as CustomEvent<WorkspaceStateDetail>;
      if (customEvent.detail) {
        setIsWorkspaceOpen(!customEvent.detail.collapsed);
      }
    };
    window.addEventListener(WORKSPACE_STATE_EVENT, handleState);
    return () => {
      window.removeEventListener(WORKSPACE_STATE_EVENT, handleState);
    };
  }, []);

  const handleExport = async (format: 'md' | 'json') => {
    if (!conversation?.id) return;
    try {
      const convBridge = ipcBridge.conversation as unknown as {
        getMessages?: {
          invoke?: (params: { conversation_id: string; page: number; page_size: number }) => Promise<unknown>;
        };
      };
      const messagesRes = await convBridge.getMessages?.invoke?.({
        conversation_id: conversation.id,
        page: 1,
        page_size: 1000,
      });
      const messages = Array.isArray(messagesRes) ? messagesRes : (messagesRes as { list?: unknown[] })?.list || [];

      let content = '';
      const ext = format === 'json' ? 'json' : 'md';
      const mime = format === 'json' ? 'application/json' : 'text/markdown';

      if (format === 'json') {
        content = JSON.stringify({ conversation, messages }, null, 2);
      } else {
        content = buildConversationMarkdown(conversation, messages as never[]);
      }

      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${conversation.name || 'conversation'}.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
      Message.success(`Exported as ${format.toUpperCase()}`);
    } catch {
      Message.error('Failed to export conversation');
    }
  };

  const handlePopOut = () => {
    if (!conversation?.id) return;
    const url = `${window.location.origin}${window.location.pathname}#/conversation/${conversation.id}?detached=true`;
    window.open(url, `chat-${conversation.id}`, 'width=1100,height=800,menubar=no,status=no,toolbar=no');
  };

  const exportMenu = (
    <Menu onClickMenuItem={(key) => handleExport(key as 'md' | 'json')}>
      <Menu.Item key='md'>Export as Markdown (.md)</Menu.Item>
      <Menu.Item key='json'>Export as JSON (.json)</Menu.Item>
    </Menu>
  );

  return (
    <div className='flex items-center gap-6px'>
      <Tooltip content='Artifact Gallery'>
        <Button
          icon={<ApplicationOne theme='outline' size='16' />}
          onClick={() => setIsArtifactsOpen(true)}
          shape='circle'
          size='small'
          aria-label='Artifact Gallery'
        />
      </Tooltip>

      <Dropdown droplist={exportMenu} trigger='click' position='bottom'>
        <Tooltip content='Export Conversation'>
          <Button
            icon={<Download theme='outline' size='16' />}
            shape='circle'
            size='small'
            aria-label='Export Conversation'
          />
        </Tooltip>
      </Dropdown>

      <Tooltip content={t('conversation.workspacePresetTitle', { defaultValue: 'Workspace Output Preset' })}>
        <Button
          icon={<MagicWand theme='outline' size='16' />}
          onClick={() => setIsPresetOpen(true)}
          shape='circle'
          size='small'
          aria-label={t('conversation.workspacePresetTitle', { defaultValue: 'Workspace Output Preset' })}
        />
      </Tooltip>

      <Tooltip content={t('conversation.compareTitle', { defaultValue: 'Compare Models' })}>
        <Button
          icon={<Contrast theme='outline' size='16' />}
          onClick={() => setIsCompareOpen(true)}
          shape='circle'
          size='small'
          aria-label={t('conversation.compareTitle', { defaultValue: 'Compare Models' })}
        />
      </Tooltip>

      <Tooltip content='Pop out into new window'>
        <Button
          icon={<OffScreenTwo theme='outline' size='16' />}
          onClick={handlePopOut}
          shape='circle'
          size='small'
          aria-label='Pop out into new window'
        />
      </Tooltip>

      <div className='shrink-0'>
        <Tooltip content={t('conversation.browser.title')}>
          <Button
            icon={<Browser theme='outline' size='16' />}
            onClick={onToggleBrowser}
            shape='circle'
            size='small'
            type={isBrowserOpen ? 'primary' : 'secondary'}
            aria-label={t('conversation.browser.title')}
          />
        </Tooltip>
      </div>

      <div className='shrink-0'>
        <Tooltip content={t('conversation.antigravityWorkspace.toggleCard', { defaultValue: 'Execution & Tasks' })}>
          <Button
            icon={<ListCheckbox theme='outline' size='16' />}
            onClick={() => dispatchWorkspaceToggleEvent()}
            shape='circle'
            size='small'
            type={isWorkspaceOpen ? 'primary' : 'secondary'}
            aria-label={t('conversation.antigravityWorkspace.toggleCard', { defaultValue: 'Execution & Tasks' })}
          />
        </Tooltip>
      </div>

      {conversation?.id && (
        <ArtifactGalleryModal
          visible={isArtifactsOpen}
          onClose={() => setIsArtifactsOpen(false)}
          conversationId={conversation.id}
        />
      )}

      <WorkspacePresetModal visible={isPresetOpen} workspace={workspacePath} onClose={() => setIsPresetOpen(false)} />

      <ModelComparisonModal
        visible={isCompareOpen}
        workspace={workspacePath}
        onClose={() => setIsCompareOpen(false)}
        onOpenConversation={(id) => void navigate(`/conversation/${id}`)}
      />
    </div>
  );
};
