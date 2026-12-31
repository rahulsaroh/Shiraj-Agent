import classNames from 'classnames';
import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getStaticRouteMode, rememberWorkplaceRoute } from '@/renderer/utils/navigation';
import { useLocation, useNavigate } from 'react-router-dom';
import { usePreviewContext } from '@renderer/pages/conversation/Preview/context/PreviewContext';
import { cleanupSiderTooltips, getSiderTooltipProps } from '@renderer/utils/ui/siderTooltip';
import { useAuth } from '@renderer/hooks/context/AuthContext';
import { useLayoutContext } from '@renderer/hooks/context/LayoutContext';
import { blurActiveElement } from '@renderer/utils/ui/focus';
import { useThemeContext } from '@renderer/hooks/context/ThemeContext';
import { SiderToolbar, SiderSearchEntry, SiderScheduledEntry, SiderAssistantEntry } from './SiderNav';
import SiderFooter from './SiderFooter';
import SiderChatRow from './SiderChatRow';
import TeamSiderSection from './TeamSiderSection';
import OrganizationSiderContent from './OrganizationSiderContent';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import {
  prepareSplitViewForLeftNavigation,
  setSplitSiderScopeOverride,
  useSplitSiderScopeOverride,
} from '@/renderer/pages/conversation/splitViewStore';
import siderStyles from './Sider.module.css';

const WorkspaceGroupedHistory = React.lazy(() => import('@renderer/pages/conversation/GroupedHistory'));
const SettingsSider = React.lazy(() => import('@renderer/pages/settings/components/SettingsSider'));

interface SiderProps {
  onSessionClick?: () => void;
  collapsed?: boolean;
}

const Sider: React.FC<SiderProps> = ({ onSessionClick, collapsed = false }) => {
  const layout = useLayoutContext();
  const isMobile = layout?.isMobile ?? false;
  const location = useLocation();
  const { pathname, search, hash } = location;

  const navigate = useNavigate();
  const { closePreview, clearPreviewForScope } = usePreviewContext();
  const { logout, status } = useAuth();
  const { theme, setTheme } = useThemeContext();
  const { t } = useTranslation();
  const {
    activeScope,
    setActiveScope,
    organizationConversations,
    conversations: scopedOrgConversations,
    workingConversationIds = [],
    setSelectedConversationId,
    setOrgViewMode,
  } = useOrgStore();
  const workingOrgConversations = useMemo(() => {
    if (!workingConversationIds.length) return [];
    const workingSet = new Set(workingConversationIds);
    const source = organizationConversations ?? scopedOrgConversations ?? [];
    return source
      .filter((conv) => conv?.id && workingSet.has(conv.id))
      .toSorted((a, b) => (b.updatedAt ?? b.timestamp ?? 0) - (a.updatedAt ?? a.timestamp ?? 0));
  }, [organizationConversations, scopedOrgConversations, workingConversationIds]);
  const splitSiderScopeOverride = useSplitSiderScopeOverride();
  const [isBatchMode, setIsBatchMode] = useState(false);
  const isSettings = pathname.startsWith('/settings');
  const routeScope = getStaticRouteMode(pathname);
  const isOrganizationRoute = (splitSiderScopeOverride ?? routeScope ?? activeScope) === 'organization';
  const lastNonSettingsPathRef = useRef(activeScope === 'organization' ? '/organization' : '/guid');
  const showLogout =
    typeof window !== 'undefined' && !(window as { electronAPI?: unknown }).electronAPI && status === 'authenticated';

  useLayoutEffect(() => {
    if (routeScope) setActiveScope(routeScope);
    if (routeScope === 'workplace') rememberWorkplaceRoute(pathname);
  }, [pathname, routeScope, setActiveScope]);

  // Clear a temporary sidebar override once navigation brings the actual route
  // onto the same scope so the override never lingers stale on future routes.
  useLayoutEffect(() => {
    const effectiveRouteScope = routeScope ?? activeScope;
    if (splitSiderScopeOverride && splitSiderScopeOverride === effectiveRouteScope) {
      setSplitSiderScopeOverride(null);
    }
  }, [routeScope, activeScope, splitSiderScopeOverride]);

  useEffect(() => {
    if (!pathname.startsWith('/settings')) {
      lastNonSettingsPathRef.current = `${pathname}${search}${hash}`;
    }
  }, [pathname, search, hash]);

  const handleNewChat = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    closePreview();
    setIsBatchMode(false);
    prepareSplitViewForLeftNavigation(pathname);
    Promise.resolve(navigate('/guid', { state: { resetAssistant: true } })).catch((error) => {
      console.error('Navigation failed:', error);
    });
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleSettingsClick = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    if (isSettings) {
      const defaultTarget = activeScope === 'organization' ? '/organization' : '/guid';
      const target = lastNonSettingsPathRef.current || defaultTarget;
      Promise.resolve(navigate(target)).catch((error) => {
        console.error('Navigation failed:', error);
      });
    } else {
      Promise.resolve(navigate('/settings/agent')).catch((error) => {
        console.error('Navigation failed:', error);
      });
    }
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleConversationSelect = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    // Do NOT call closePreview() here. conversation/index.tsx calls
    // closePreviewIfScopeChanged() once the conversation data loads, which
    // keeps the preview open when switching between conversations of the same
    // scope and closes it only when the scope (today = workspace) actually changes.
    setIsBatchMode(false);
  };

  const handleScheduledClick = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    closePreview();
    setIsBatchMode(false);
    Promise.resolve(navigate('/scheduled')).catch((error) => {
      console.error('Navigation failed:', error);
    });
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleAssistantClick = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    closePreview();
    setIsBatchMode(false);
    Promise.resolve(navigate('/assistants')).catch((error) => {
      console.error('Navigation failed:', error);
    });
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleQuickThemeToggle = () => {
    void setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  const handleLogout = useCallback(async () => {
    cleanupSiderTooltips();
    blurActiveElement();
    // Hide the panel now so the UI responds immediately; the tabs themselves are
    // discarded after logout resolves, below.
    closePreview();
    try {
      await logout();
    } catch (error) {
      console.error('Logout failed:', error);
      return; // logout 失败时不执行后续操作
    }
    // Discard this account's tabs from memory.
    //
    // `clearAuthCache` (inside logout) already deletes the stored `preview-ui:`
    // keys, but PreviewProvider is mounted at the app root and does not unmount on
    // logout, so its state survives. The persist effect depends on [tabs,
    // activeTabId, isOpen] and is still live — so the next change of any of those
    // would write this account's tabs straight back to disk, undoing the very
    // cleanup that ran moments earlier and showing them to whoever logs in next.
    //
    // Done after `await logout()` rather than before: discarding first would throw
    // the tabs away even on a path that left the user signed in. `logout()` handles
    // its own request failure and clears auth in a `finally`, so reaching this line
    // means the account really is signed out.
    clearPreviewForScope();
    if (onSessionClick) {
      onSessionClick();
    }
  }, [closePreview, clearPreviewForScope, logout, onSessionClick]);

  useEffect(() => {
    if (!showLogout) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        handleLogout();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleLogout, showLogout]);

  const tooltipEnabled = collapsed && !isMobile;
  const siderTooltipProps = getSiderTooltipProps(tooltipEnabled);

  const workspaceHistoryProps = {
    collapsed,
    tooltipEnabled,
    onSessionClick,
    batchMode: isBatchMode,
    onBatchModeChange: setIsBatchMode,
  };

  return (
    <div className='size-full flex flex-col'>
      {/* Main content area */}
      <div className='flex-1 min-h-0 overflow-hidden'>
        {isSettings ? (
          <Suspense fallback={<div className='size-full' />}>
            <SettingsSider collapsed={collapsed} tooltipEnabled={tooltipEnabled} />
          </Suspense>
        ) : (
          <div className='size-full flex flex-col gap-2px'>
            {isOrganizationRoute ? (
              <div className='flex-1 min-h-0 overflow-hidden'>
                <OrganizationSiderContent
                  collapsed={collapsed}
                  siderTooltipProps={siderTooltipProps}
                  onSessionClick={onSessionClick}
                />
              </div>
            ) : (
              <>
                <SiderToolbar
                  isMobile={isMobile}
                  isBatchMode={isBatchMode}
                  collapsed={collapsed}
                  siderTooltipProps={siderTooltipProps}
                  onNewChat={handleNewChat}
                  onToggleBatchMode={() => setIsBatchMode((prev) => !prev)}
                />
                {/* Search entry — desktop moves this into the titlebar toolbar;
                    mobile keeps it here in the sidebar. */}
                {isMobile && (
                  <SiderSearchEntry
                    isMobile={isMobile}
                    collapsed={collapsed}
                    siderTooltipProps={siderTooltipProps}
                    onConversationSelect={handleConversationSelect}
                    onSessionClick={onSessionClick}
                  />
                )}
                {/* Assistant nav entry - fixed above Scheduled */}
                <SiderAssistantEntry
                  isMobile={isMobile}
                  isActive={pathname.startsWith('/assistants')}
                  collapsed={collapsed}
                  siderTooltipProps={siderTooltipProps}
                  onClick={handleAssistantClick}
                />
                {/* Scheduled tasks nav entry - fixed above scroll */}
                <SiderScheduledEntry
                  isMobile={isMobile}
                  isActive={pathname === '/scheduled'}
                  collapsed={collapsed}
                  siderTooltipProps={siderTooltipProps}
                  onClick={handleScheduledClick}
                />
                {/* Divider between fixed top nav and scrollable content area */}
                <div
                  className={classNames(
                    'shrink-0 mt-6px mb-2px h-1px bg-[var(--color-border-2)]',
                    collapsed ? 'mx-6px' : 'mx-10px'
                  )}
                />
                {/* Scrollable content: pinned → team (slot) → projects → conversations */}
                <div className={classNames('flex-1 min-h-0 overflow-y-auto', siderStyles.scrollArea)}>
                  <Suspense fallback={<div className='min-h-200px' />}>
                    <WorkspaceGroupedHistory
                      {...workspaceHistoryProps}
                      afterPinnedContent={
                        <>
                          {!collapsed && workingOrgConversations.length > 0 && (
                            <div
                              data-testid='workplace-sider-working-org-chats'
                              className='flex flex-col gap-1 px-8px mb-6px [&>div]:px-6px [&>div]:py-3px'
                            >
                              <div className='px-4px text-11px font-semibold uppercase tracking-wider text-t-secondary'>
                                {t('org.recentChats.title', { defaultValue: 'Recent Chats' })}
                              </div>
                              {workingOrgConversations.map((conv) => (
                                <SiderChatRow
                                  key={conv.id}
                                  conversation={conv}
                                  isSelected={false}
                                  isWorking={true}
                                  relativeTime=''
                                  badge={
                                    conv.type === 'ceo_directive'
                                      ? t('org.recentChats.rootCeo', { defaultValue: 'Root CEO' })
                                      : conv.targetAgentName || undefined
                                  }
                                  onSelect={() => {
                                    cleanupSiderTooltips();
                                    blurActiveElement();
                                    setSplitSiderScopeOverride(null);
                                    setActiveScope('organization');
                                    setSelectedConversationId?.(conv.id);
                                    setOrgViewMode?.('chat');
                                    onSessionClick?.();
                                    void navigate('/organization');
                                  }}
                                />
                              ))}
                            </div>
                          )}
                          <TeamSiderSection
                            collapsed={collapsed}
                            pathname={pathname}
                            siderTooltipProps={siderTooltipProps}
                            onSessionClick={onSessionClick}
                          />
                        </>
                      }
                    />
                  </Suspense>
                </div>
              </>
            )}
          </div>
        )}
      </div>
      {/* Footer */}
      <SiderFooter
        isMobile={isMobile}
        isSettings={isSettings}
        collapsed={collapsed}
        theme={theme}
        siderTooltipProps={siderTooltipProps}
        onSettingsClick={handleSettingsClick}
        onThemeToggle={handleQuickThemeToggle}
        showLogout={showLogout}
        onLogoutClick={handleLogout}
      />
    </div>
  );
};

export default Sider;
