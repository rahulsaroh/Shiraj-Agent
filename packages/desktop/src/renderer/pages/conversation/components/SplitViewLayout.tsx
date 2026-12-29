/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { PaneActions, PaneHeaderProvider, PaneTitle } from '@renderer/pages/team/components/UnifiedTeamHeader';
import React, { Suspense } from 'react';
import useSWR from 'swr';
import { Button, Tooltip } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { Briefcase, Close, MessageOne, NetworkTree, Plus } from '@icon-park/react';
import { useConversationHistoryContext } from '@/renderer/hooks/context/ConversationHistoryContext';
import { getConversationOrNull } from '@/renderer/pages/conversation/utils/conversationCache';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import ChatConversation from './ChatConversation';
import {
  canOpenSplitPane,
  closeSplitPane,
  openBlankSplitPane,
  PRIMARY_SPLIT_PANE,
  setFocusedSplitPane,
  setPinnedPrimaryPane,
  takeRestoredSplitFocus,
  useHasBlankSplitPane,
  usePinnedPrimaryPane,
  useSplitPanes,
  type PinnedPrimaryPane,
  type SplitPane,
} from '../splitViewStore';
import type { TChatConversation } from '@/common/config/storage';

const LazyOrgSideBySideChatPane = React.lazy(() =>
  import('@/renderer/pages/organization').then((mod) => ({ default: mod.OrgSideBySideChatPane }))
);

const WorkplaceSplitPaneBody: React.FC<{ conversationId: string }> = ({ conversationId }) => {
  const { t } = useTranslation();
  const { conversations } = useConversationHistoryContext();
  const cached = conversations.find((item) => item.id === conversationId) as TChatConversation | undefined;
  const { data: fetched } = useSWR(
    !cached && conversationId ? `split-conversation/${conversationId}` : null,
    () => getConversationOrNull(conversationId),
    { revalidateOnFocus: false }
  );
  const conversation = cached ?? fetched ?? undefined;

  if (!conversation) {
    return (
      <div className='flex flex-1 items-center justify-center text-13px text-t-secondary'>
        {t('common.loading', { defaultValue: 'Loading…' })}
      </div>
    );
  }

  return <ChatConversation key={conversation.id} conversation={conversation} embedded />;
};

const BlankSplitPaneView: React.FC<{ pane: SplitPane }> = ({ pane }) => {
  const { t } = useTranslation();
  const slotId = pane.id ?? pane.conversationId;

  return (
    <section
      aria-label={t('conversation.splitView.blankCanvasTitle', { defaultValue: 'Blank split canvas' })}
      className='flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-1'
      data-testid='split-blank-canvas'
    >
      <header className='flex h-40px shrink-0 items-center gap-2 border-b border-[var(--color-border-2)] bg-fill-1 px-3'>
        <span className='min-w-0 flex-1 truncate text-13px font-medium text-t-secondary'>
          {t('conversation.splitView.blankCanvasHeader', { defaultValue: 'Side-by-side chat' })}
        </span>
        <Button
          type='text'
          size='mini'
          aria-label={t('conversation.splitView.closePane', { defaultValue: 'Close pane' })}
          icon={<Close size={14} />}
          onClick={() => closeSplitPane(slotId)}
        />
      </header>
      <div className='flex flex-1 flex-col items-center justify-center gap-12px p-24px text-center'>
        <div className='flex size-44px items-center justify-center rounded-12px border border-dashed border-[var(--color-border-3)] bg-fill-1 text-t-secondary'>
          <MessageOne theme='outline' size={20} />
        </div>
        <div className='text-15px font-500 text-t-primary'>
          {t('conversation.splitView.blankCanvasTitle', { defaultValue: 'Select a chat to open here' })}
        </div>
        <div className='max-w-280px text-13px leading-relaxed text-t-secondary'>
          {t('conversation.splitView.blankCanvasHint', {
            defaultValue:
              'Click any chat from Workplace or Organization in the sidebar to open it side by side with your current chat.',
          })}
        </div>
      </div>
    </section>
  );
};

/**
 * One secondary chat shown beside the primary (route) conversation.
 */
const SplitPaneView: React.FC<{ pane: SplitPane; showAddPane: boolean }> = ({ pane, showAddPane }) => {
  const { t } = useTranslation();
  const { conversations: workplaceConversations } = useConversationHistoryContext();
  const { conversations: scopedOrgConversations, organizationConversations } = useOrgStore();
  const orgConversations = organizationConversations ?? scopedOrgConversations;

  if (pane.status === 'empty') {
    return <BlankSplitPaneView pane={pane} />;
  }

  const isOrg = pane.scope === 'organization';
  const orgChat = isOrg ? orgConversations.find((item) => item.id === pane.conversationId) : undefined;
  const resolvedName = isOrg
    ? orgChat?.targetAgentName || pane.name || orgChat?.title || pane.conversationId
    : (pane.name ??
      workplaceConversations.find((item) => item.id === pane.conversationId)?.name ??
      pane.conversationId);

  return (
    <section
      aria-label={resolvedName}
      className='flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-1'
      data-testid={`split-pane-${pane.scope ?? 'workplace'}`}
      data-chat-pane='true'
    >
      <PaneHeaderProvider>
        <header
          data-header-row
          className='flex h-40px shrink-0 items-center gap-2 border-b border-[var(--color-border-2)] bg-fill-1 px-3'
        >
          <span className='flex shrink-0 items-center text-t-secondary'>
            {isOrg ? <NetworkTree theme='outline' size={14} /> : <Briefcase theme='outline' size={14} />}
          </span>
          <PaneTitle className='min-w-0 flex-1 truncate text-13px font-medium text-t-primary' fallback={resolvedName} />
          <PaneActions />
          {showAddPane && (
            <Tooltip content={t('conversation.splitView.addBlankPane', { defaultValue: 'Add side-by-side pane' })}>
              <Button
                type='text'
                size='mini'
                aria-label={t('conversation.splitView.addBlankPane', { defaultValue: 'Add side-by-side pane' })}
                icon={<Plus size={14} />}
                onClick={() => openBlankSplitPane()}
              />
            </Tooltip>
          )}
          <Button
            type='text'
            size='mini'
            aria-label={t('conversation.splitView.closePane', { defaultValue: 'Close pane' })}
            icon={<Close size={14} />}
            onClick={() => closeSplitPane(pane.id ?? pane.conversationId)}
          />
        </header>
        <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
          {isOrg ? (
            <Suspense
              fallback={
                <div className='flex flex-1 items-center justify-center text-13px text-t-secondary'>
                  {t('common.loading', { defaultValue: 'Loading…' })}
                </div>
              }
            >
              <LazyOrgSideBySideChatPane key={pane.conversationId} conversationId={pane.conversationId} />
            </Suspense>
          ) : (
            <WorkplaceSplitPaneBody conversationId={pane.conversationId} />
          )}
        </div>
      </PaneHeaderProvider>
    </section>
  );
};

const PinnedPrimaryPaneView: React.FC<{ primary: PinnedPrimaryPane }> = ({ primary }) => {
  const { t } = useTranslation();
  const { conversations: workplaceConversations } = useConversationHistoryContext();
  const resolvedName =
    primary.name ??
    workplaceConversations.find((item) => item.id === primary.conversationId)?.name ??
    primary.conversationId;

  return (
    <section
      aria-label={resolvedName}
      className='flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-1'
      data-testid='split-pinned-primary'
    >
      <PaneHeaderProvider>
        <header
          data-header-row
          className='flex h-40px shrink-0 items-center gap-2 border-b border-[var(--color-border-2)] bg-fill-1 px-3'
        >
          <span className='flex shrink-0 items-center text-t-secondary'>
            <Briefcase theme='outline' size={14} />
          </span>
          <span className='min-w-0 flex-1 truncate text-13px font-medium text-t-primary' title={resolvedName}>
            {resolvedName}
          </span>
          <PaneActions />
          <Button
            type='text'
            size='mini'
            aria-label={t('conversation.splitView.closePane', { defaultValue: 'Close pane' })}
            icon={<Close size={14} />}
            onClick={() => setPinnedPrimaryPane(null)}
          />
        </header>
        <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
          <WorkplaceSplitPaneBody conversationId={primary.conversationId} />
        </div>
      </PaneHeaderProvider>
    </section>
  );
};

/**
 * Children laid out side by side: the primary (route or pinned) chat plus any
 * open side panes (total ≤ {@link MAX_SPLIT_PANES}). Renders children unchanged
 * when no side pane is open.
 */
const SplitViewLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const panes = useSplitPanes();
  const pinnedPrimary = usePinnedPrimaryPane();
  const blankOpen = useHasBlankSplitPane();
  const splitRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!splitRef.current) return;
    const slot = takeRestoredSplitFocus();
    if (!slot) return;
    const pane = Array.from(splitRef.current.querySelectorAll<HTMLElement>('[data-split-slot]')).find(
      (element) => element.dataset.splitSlot === slot
    );
    pane?.focus({ preventScroll: true });
  }, []);

  const trackPane = (target: EventTarget) => {
    if (!(target instanceof Element)) return;
    const slot = target.closest<HTMLElement>('[data-split-slot]')?.dataset.splitSlot;
    if (slot) setFocusedSplitPane(slot);
  };

  if (panes.length === 0) return <>{children}</>;

  const canAddAnother = canOpenSplitPane() && !blankOpen;

  return (
    <div
      ref={splitRef}
      className='flex h-full min-h-0 w-full flex-1 flex-row overflow-hidden'
      data-testid='split-view-layout'
      onFocusCapture={(event) => trackPane(event.target)}
      onPointerDownCapture={(event) => trackPane(event.target)}
    >
      <div
        data-split-slot={PRIMARY_SPLIT_PANE}
        tabIndex={-1}
        className='flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
      >
        {pinnedPrimary ? <PinnedPrimaryPaneView primary={pinnedPrimary} /> : children}
      </div>
      {panes.map((pane, index) => (
        <div
          key={pane.id ?? pane.conversationId}
          data-split-slot={pane.id ?? pane.conversationId}
          tabIndex={-1}
          className='flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-l border-[var(--color-border-2)]'
        >
          <SplitPaneView pane={pane} showAddPane={canAddAnother && index === panes.length - 1} />
        </div>
      ))}
    </div>
  );
};

export default SplitViewLayout;
