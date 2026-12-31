/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Message, Spin, Tooltip } from '@arco-design/web-react';
import { ExpandLeft, ExpandRight, FullScreen, MessageOne, Plus, TransferData } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { formatActiveCardContextPrompt } from '@/common/lifeos/cardCommandProtocol';
import { useResizableSplit } from '@/renderer/hooks/ui/useResizableSplit';
import { globalNavigate } from '@/renderer/utils/navigation';
import { useOrgStore } from '../../store/useOrgStore';

const LazyOrgChatView = React.lazy(() =>
  import('../../components/OrgChatView').then((m) => ({ default: m.OrgChatView }))
);
import { useActiveOrgCardContext, useDockedOrgChatStore, useLifeLayoutStore } from '../../ecosystem/store';
import { useIsInsidePopoutCard } from '../../popout';
import { DockedContextChip } from './DockedContextChip';
import { buildDockedChatPersonOptions, DockedTargetPicker, type DockedChatPersonOption } from './DockedTargetPicker';
import { LayoutActionReceiptCard } from './LayoutActionReceiptCard';
import {
  ChatHistoryButton,
  filterOrgConversationsForEntity,
  toChatHistoryItems,
} from '../../components/teamChat/history';
import styles from './DockedOrgChat.module.css';

type DockedOrgChatPanelProps = {
  /** When rendered inside a mobile/narrow Arco Drawer instead of inline flex pane. */
  inDrawer?: boolean;
  onCloseDrawer?: () => void;
};

export const DockedOrgChatPanel: React.FC<DockedOrgChatPanelProps> = ({ inDrawer = false, onCloseDrawer }) => {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = Message.useMessage();
  const isInsidePopout = useIsInsidePopoutCard();
  const {
    hierarchy,
    members = [],
    conversations: scopedConversations,
    organizationConversations,
    workingConversationIds = [],
    isHydrated = true,
    openChat,
    setSelectedConversationId,
    setOrgViewMode,
  } = useOrgStore();
  const conversations = organizationConversations ?? scopedConversations;

  const activeCardContext = useActiveOrgCardContext();
  const {
    prefs,
    pinnedWidgetId,
    unreadWhileCollapsed,
    toggleSide,
    toggleCollapsed,
    setCollapsed,
    setWidthPx,
    setShareCardContext,
    setSelectedTarget,
    setTargetConversation,
    setPinnedWidgetId,
  } = useDockedOrgChatStore();
  const { recentReceipts, undo, undoSidebar, dismissReceipt } = useLifeLayoutStore();

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 1440
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const maxWidthPx = Math.max(300, Math.round(viewportWidth * 0.5));

  const { splitRatio: resizableWidth, createDragHandle } = useResizableSplit({
    unit: 'px',
    defaultWidth: prefs.widthPx,
    minWidth: 300,
    maxWidth: maxWidthPx,
    measureStartWidth: true,
    storageKey: 'org:docked-chat-width',
  });

  const effectiveWidthPx = Math.max(300, Math.min(maxWidthPx, resizableWidth));

  useEffect(() => {
    if (!inDrawer && effectiveWidthPx !== prefs.widthPx) {
      setWidthPx(effectiveWidthPx);
    }
  }, [inDrawer, effectiveWidthPx, prefs.widthPx, setWidthPx]);

  const personOptions = useMemo(
    () => buildDockedChatPersonOptions(hierarchy, members, activeCardContext),
    [hierarchy, members, activeCardContext]
  );

  const selectedPerson = useMemo<DockedChatPersonOption | undefined>(() => {
    if (prefs.lastTargetKey) {
      const found = personOptions.find((o) => o.key === prefs.lastTargetKey);
      if (found) return found;
    }
    return personOptions[0];
  }, [personOptions, prefs.lastTargetKey]);

  // Keep the active docked conversation pinned per target while it is working so
  // background refreshes can never yank the card back to an older idle chat.
  const pinnedConvByTargetRef = useRef<Record<string, string>>({});

  const activeConversationId = useMemo(() => {
    if (!selectedPerson) return undefined;
    const targetKey = selectedPerson.key;
    const savedId = prefs.lastConversationByTarget[targetKey];
    const hasConv = (id: string | undefined): id is string =>
      Boolean(id && conversations.some((c) => c.id === id && !c.backendTeamId));

    if (hasConv(savedId)) {
      pinnedConvByTargetRef.current[targetKey] = savedId;
      return savedId;
    }
    // If savedId is actively working, keep it pinned during transient store syncs.
    if (savedId && workingConversationIds.includes(savedId)) {
      pinnedConvByTargetRef.current[targetKey] = savedId;
      return savedId;
    }

    const pinnedId = pinnedConvByTargetRef.current[targetKey];
    if (pinnedId && (hasConv(pinnedId) || workingConversationIds.includes(pinnedId))) {
      return pinnedId;
    }

    // Look for an existing 1:1 conversation with this person
    const matching = conversations.filter((c) => {
      if (c.backendTeamId) return false;
      if (selectedPerson.targetType === 'ceo') {
        return c.type === 'ceo_directive' || c.targetNodeId === 'root-ceo';
      }
      return c.targetAgentId === selectedPerson.agent.id;
    });
    // Prefer any actively working conversation for this target over an older idle chat
    const workingMatch = matching
      .filter((c) => workingConversationIds.includes(c.id))
      .toSorted((a, b) => (b.updatedAt ?? b.timestamp) - (a.updatedAt ?? a.timestamp))[0];
    if (workingMatch) {
      pinnedConvByTargetRef.current[targetKey] = workingMatch.id;
      return workingMatch.id;
    }
    const existing = matching.toSorted((a, b) => (b.updatedAt ?? b.timestamp) - (a.updatedAt ?? a.timestamp))[0];
    if (existing) {
      pinnedConvByTargetRef.current[targetKey] = existing.id;
    }
    return existing?.id;
  }, [selectedPerson, prefs.lastConversationByTarget, conversations, workingConversationIds]);

  const ensureConversationForPerson = useCallback(
    (person: DockedChatPersonOption, createNew = false) => {
      const res = openChat(
        {
          type: person.targetType,
          id: person.targetId,
          createNew,
        },
        { scope: 'organization', select: false }
      );
      if (!res.ok) {
        if (res.error) messageApi.error?.(res.error);
        return;
      }
      if (res.conversationId) {
        pinnedConvByTargetRef.current[person.key] = res.conversationId;
        setSelectedTarget(person.key, res.conversationId);
      } else {
        setSelectedTarget(person.key);
      }
    },
    [openChat, setSelectedTarget, messageApi]
  );

  // Lazily bootstrap a 1:1 conversation once persistent store hydration finishes so a freshly
  // opened pop-out window never creates/saves a duplicate Root CEO chat over unhydrated state.
  useEffect(() => {
    if (prefs.collapsed && !inDrawer) return;
    if (!isHydrated || !selectedPerson || activeConversationId) return;
    const res = openChat(
      {
        type: selectedPerson.targetType,
        id: selectedPerson.targetId,
        createNew: false,
      },
      { scope: 'organization', select: false }
    );
    if (res.ok && res.conversationId) {
      setTargetConversation(selectedPerson.key, res.conversationId);
    }
  }, [prefs.collapsed, inDrawer, isHydrated, selectedPerson, activeConversationId, openChat, setTargetConversation]);

  // Keyboard shortcuts: Ctrl/Cmd+Shift+L toggle collapse, Ctrl/Cmd+Shift+\ flip side
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey) return;
      const lower = event.key.toLowerCase();
      if (lower === 'l') {
        event.preventDefault();
        toggleCollapsed();
      } else if (event.key === '\\') {
        event.preventDefault();
        toggleSide();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleCollapsed, toggleSide]);

  const extraSystemContext = useMemo(() => {
    if (!prefs.shareCardContext || !activeCardContext) return undefined;
    const enriched = pinnedWidgetId ? { ...activeCardContext, focusedWidgetId: pinnedWidgetId } : activeCardContext;
    return formatActiveCardContextPrompt(enriched);
  }, [prefs.shareCardContext, activeCardContext, pinnedWidgetId]);

  const isWorking = Boolean(activeConversationId && workingConversationIds.includes(activeConversationId));
  const latestReceipt = recentReceipts[0] ?? null;

  const workingConversationIdSet = useMemo(() => new Set(workingConversationIds), [workingConversationIds]);
  const selectedTargetHistoryItems = useMemo(() => {
    if (!selectedPerson) return [];
    const entity =
      selectedPerson.targetType === 'ceo'
        ? { kind: 'ceo' as const, agentId: hierarchy?.rootCeo?.ceoAgent?.id }
        : selectedPerson.targetType === 'department_head'
          ? {
              kind: 'department' as const,
              departmentId: selectedPerson.targetId,
              headAgentId: selectedPerson.agent.id,
            }
          : {
              kind: 'member' as const,
              agentId: selectedPerson.agent.id,
              canonicalAgentId: selectedPerson.agent.canonicalAgentId,
            };
    const filtered = filterOrgConversationsForEntity(
      conversations.filter((c) => !c.backendTeamId),
      entity
    );
    return toChatHistoryItems(filtered, {
      activeConversationId,
      workingConversationIds: workingConversationIdSet,
      untitledLabel: t('team.history.untitled', { defaultValue: 'Untitled chat' }),
    });
  }, [
    selectedPerson,
    hierarchy?.rootCeo?.ceoAgent?.id,
    conversations,
    activeConversationId,
    workingConversationIdSet,
    t,
  ]);

  const handleSelectDockedHistory = useCallback(
    (convId: string) => {
      if (!selectedPerson) return;
      pinnedConvByTargetRef.current[selectedPerson.key] = convId;
      setTargetConversation(selectedPerson.key, convId);
    },
    [selectedPerson, setTargetConversation]
  );

  const handlePopOut = () => {
    if (isInsidePopout) return;
    if (activeConversationId) {
      setSelectedConversationId(activeConversationId);
    }
    setOrgViewMode('chat');
    globalNavigate('/organization');
  };

  const isCollapsedRail = !inDrawer && prefs.collapsed;

  return (
    <aside
      data-testid={isCollapsedRail ? 'docked-org-chat-rail' : 'docked-org-chat-panel'}
      data-dock-side={prefs.side}
      aria-label={t('org.dockedChat.title', { defaultValue: 'Docked Chat' })}
      className={
        isCollapsedRail
          ? classNames(
              styles.collapsedRail,
              prefs.side === 'left' ? styles.collapsedRailLeft : styles.collapsedRailRight
            )
          : classNames(
              styles.dockedPane,
              !inDrawer && (prefs.side === 'left' ? styles.dockedPaneLeft : styles.dockedPaneRight),
              inDrawer && '!w-full !max-w-full !border-none'
            )
      }
      style={isCollapsedRail || inDrawer ? undefined : { width: effectiveWidthPx }}
    >
      {messageContextHolder}
      {isCollapsedRail && (
        <>
          <Tooltip
            position={prefs.side === 'left' ? 'right' : 'left'}
            content={t('org.dockedChat.expand', { defaultValue: 'Expand docked chat (Ctrl+Shift+L)' })}
          >
            <Button
              type='text'
              size='mini'
              data-testid='docked-chat-expand-btn'
              aria-label={t('org.dockedChat.expand', { defaultValue: 'Expand docked chat' })}
              icon={prefs.side === 'left' ? <ExpandRight size={15} /> : <ExpandLeft size={15} />}
              onClick={() => setCollapsed(false)}
            />
          </Tooltip>

          <Tooltip
            position={prefs.side === 'left' ? 'right' : 'left'}
            content={
              selectedPerson
                ? `${selectedPerson.name} · ${selectedPerson.roleLabel}`
                : t('org.dockedChat.title', { defaultValue: 'Docked Chat' })
            }
          >
            <Button
              type='text'
              size='mini'
              className='!p-0 !size-26px'
              aria-label={t('org.dockedChat.openWithPerson', {
                defaultValue: 'Open chat with {{name}}',
                name: selectedPerson?.name ?? 'Teammate',
              })}
              onClick={() => setCollapsed(false)}
            >
              <span
                className={classNames(styles.avatarBadge, 'bg-fill-2 text-t-primary')}
                style={{ border: `1.5px solid ${selectedPerson?.color ?? 'var(--primary)'}` }}
              >
                {selectedPerson ? selectedPerson.name.slice(0, 1).toUpperCase() : <MessageOne size={12} />}
                {(isWorking || unreadWhileCollapsed) && (
                  <span
                    className={classNames(styles.statusDot, isWorking ? 'bg-primary animate-pulse' : 'bg-success')}
                  />
                )}
              </span>
            </Button>
          </Tooltip>

          <Tooltip
            position={prefs.side === 'left' ? 'right' : 'left'}
            content={
              prefs.side === 'left'
                ? t('org.dockedChat.dockRight', { defaultValue: 'Move chat to right side' })
                : t('org.dockedChat.dockLeft', { defaultValue: 'Move chat to left side' })
            }
          >
            <Button
              type='text'
              size='mini'
              data-testid='docked-chat-flip-side-btn'
              aria-label={
                prefs.side === 'left'
                  ? t('org.dockedChat.dockRight', { defaultValue: 'Move chat to right side' })
                  : t('org.dockedChat.dockLeft', { defaultValue: 'Move chat to left side' })
              }
              icon={<TransferData size={13} />}
              onClick={toggleSide}
            />
          </Tooltip>
        </>
      )}

      {!isCollapsedRail && (
        <>
          {!inDrawer &&
            createDragHandle({
              className: prefs.side === 'left' ? 'end-0' : 'start-0',
              reverse: prefs.side === 'right',
              label: t('org.dockedChat.resize', { defaultValue: 'Resize docked chat' }),
            })}

          {/* Compact Target Picker + Dock Controls Header */}
          <div className={styles.header}>
            <DockedTargetPicker
              hierarchy={hierarchy}
              members={members}
              activeCardContext={activeCardContext}
              selectedKey={selectedPerson?.key ?? null}
              onSelect={(opt) => ensureConversationForPerson(opt, false)}
            />

            <div className='flex items-center gap-2px shrink-0'>
              <ChatHistoryButton
                items={selectedTargetHistoryItems}
                activeId={activeConversationId}
                onSelect={handleSelectDockedHistory}
                onNewChat={selectedPerson ? () => ensureConversationForPerson(selectedPerson, true) : undefined}
                size='mini'
                disabled={!selectedPerson}
                title={t('team.history.entityTitle', {
                  defaultValue: '{{name}} history',
                  name: selectedPerson?.name ?? t('org.dockedChat.title', { defaultValue: 'Docked Chat' }),
                })}
                testId='docked-chat-history-btn'
              />
              <Tooltip content={t('org.dockedChat.newChat', { defaultValue: 'New 1:1 chat' })}>
                <Button
                  type='text'
                  size='mini'
                  data-testid='docked-chat-new-btn'
                  aria-label={t('org.dockedChat.newChat', { defaultValue: 'New 1:1 chat' })}
                  icon={<Plus size={13} />}
                  disabled={!selectedPerson}
                  onClick={() => selectedPerson && ensureConversationForPerson(selectedPerson, true)}
                />
              </Tooltip>

              {!isInsidePopout && (
                <Tooltip content={t('org.dockedChat.popOut', { defaultValue: 'Open in full chat' })}>
                  <Button
                    type='text'
                    size='mini'
                    data-testid='docked-chat-popout-btn'
                    aria-label={t('org.dockedChat.popOut', { defaultValue: 'Open in full chat' })}
                    icon={<FullScreen size={13} />}
                    onClick={handlePopOut}
                  />
                </Tooltip>
              )}

              <Tooltip
                content={
                  prefs.side === 'left'
                    ? t('org.dockedChat.dockRight', { defaultValue: 'Dock on right' })
                    : t('org.dockedChat.dockLeft', { defaultValue: 'Dock on left' })
                }
              >
                <Button
                  type='text'
                  size='mini'
                  data-testid='docked-chat-flip-side-btn'
                  aria-label={
                    prefs.side === 'left'
                      ? t('org.dockedChat.dockRight', { defaultValue: 'Dock on right' })
                      : t('org.dockedChat.dockLeft', { defaultValue: 'Dock on left' })
                  }
                  icon={<TransferData size={13} />}
                  onClick={toggleSide}
                />
              </Tooltip>

              <Tooltip content={t('org.dockedChat.collapse', { defaultValue: 'Collapse chat' })}>
                <Button
                  type='text'
                  size='mini'
                  data-testid='docked-chat-collapse-btn'
                  aria-label={t('org.dockedChat.collapse', { defaultValue: 'Collapse chat' })}
                  icon={prefs.side === 'left' ? <ExpandLeft size={14} /> : <ExpandRight size={14} />}
                  onClick={() => {
                    if (inDrawer && onCloseDrawer) onCloseDrawer();
                    else setCollapsed(true);
                  }}
                />
              </Tooltip>
            </div>
          </div>

          {/* Live Card Context Chip */}
          <DockedContextChip
            context={activeCardContext}
            pinnedWidgetId={pinnedWidgetId}
            shareCardContext={prefs.shareCardContext}
            onToggleShare={setShareCardContext}
            onClearPinnedWidget={() => setPinnedWidgetId(null)}
          />

          {/* Latest Chat-Driven Layout Receipt with 1-Click Undo */}
          {latestReceipt && (
            <div className={styles.receiptStrip}>
              <LayoutActionReceiptCard
                receipt={latestReceipt}
                onUndo={
                  latestReceipt.undoable
                    ? () => {
                        const reverted = latestReceipt.target === 'sidebar' ? undoSidebar() : undo();
                        if (reverted) {
                          dismissReceipt(latestReceipt.id);
                          messageApi.info?.(
                            t('org.dockedChat.undoSuccess', { defaultValue: 'Reverted layout change.' })
                          );
                        }
                      }
                    : undefined
                }
                onDismiss={() => dismissReceipt(latestReceipt.id)}
              />
            </div>
          )}
        </>
      )}

      {/* Embedded 1:1 OrgChatView stays mounted when collapsed or flipped so active streams never drop */}
      <div className={classNames(styles.chatBody, isCollapsedRail && styles.hiddenKeepMounted)}>
        {activeConversationId ? (
          <Suspense
            fallback={
              <div className='flex-1 flex items-center justify-center p-16px'>
                <Spin />
              </div>
            }
          >
            <LazyOrgChatView
              key={activeConversationId}
              conversationId={activeConversationId}
              variant='docked'
              extraSystemContext={extraSystemContext}
              onConversationCreated={(convId) => {
                if (selectedPerson) {
                  setTargetConversation(selectedPerson.key, convId);
                }
              }}
            />
          </Suspense>
        ) : (
          <div className='flex-1 flex flex-col items-center justify-center p-16px text-center gap-8px'>
            <MessageOne size={22} className='text-t-tertiary' />
            <span className='text-xs text-t-secondary'>
              {t('org.dockedChat.emptyTarget', {
                defaultValue: 'Select any teammate or person above to start a focused 1:1 chat.',
              })}
            </span>
          </div>
        )}
      </div>
    </aside>
  );
};
