/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { TEAM_MODE_ENABLED } from '@/common/config/constants';
import PwaPullToRefresh from '@/renderer/components/layout/PwaPullToRefresh';
import Titlebar from '@/renderer/components/layout/Titlebar';
import JarvisHome from '@/renderer/pages/jarvis';
import { isJarvisRouteAllowed } from '@/renderer/pages/jarvis/capabilities';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import { JarvisVoiceCaptureBlockedContext } from '@/renderer/components/chat/JarvisVoiceButton';
import { Layout as ArcoLayout, Button, Modal } from '@arco-design/web-react';
import classNames from 'classnames';
import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { setGlobalNavigate } from '@/renderer/utils/navigation';
import { usePreviewContext } from '@renderer/pages/conversation/Preview';
import { ProjectPanelHost } from '@renderer/components/layout/ProjectPanelHost';
import { ProjectPanelMobileOverlay } from '@renderer/components/layout/ProjectPanelMobileOverlay';
import { setCurrentProject, useCurrentProject } from '@renderer/pages/conversation/explorer/currentProjectStore';
import { setCurrentConversation } from '@renderer/pages/conversation/explorer/currentConversationStore';
import { useContainerWidth } from '@renderer/pages/conversation/hooks/useContainerWidth';
import { useProjectExplorerColumnWidth } from '@renderer/hooks/ui/useProjectExplorerColumnWidth';
import { useResizableSplit } from '@renderer/hooks/ui/useResizableSplit';
import { useProjectPreviewRegionWidth } from '@renderer/hooks/ui/useProjectPreviewRegionWidth';
import { useProjectPanelCollapse } from '@renderer/hooks/ui/useProjectPanelCollapse';
import { dispatchWorkspaceToggleEvent, WORKSPACE_STATE_EVENT } from '@renderer/utils/workspace/workspaceEvents';
import { MIN_PREVIEW_PANEL_PX } from '@renderer/pages/conversation/utils/layoutCalc';
import { PreviewPanel } from '@renderer/pages/conversation/Preview';
import SplitViewLayout from '@renderer/pages/conversation/components/SplitViewLayout';
import { setSplitSiderScopeOverride } from '@renderer/pages/conversation/splitViewStore';
import { LayoutContext } from '@renderer/hooks/context/LayoutContext';
import { NavigationHistoryProvider } from '@renderer/hooks/context/NavigationHistoryContext';
import { useDeepLink } from '@renderer/hooks/system/useDeepLink';
import { useOrgTelegramBridge } from '@renderer/hooks/system/useOrgTelegramBridge';
import { useTokenOptimizationSync } from '@renderer/hooks/agent/useAutoCompaction';
import { useNotificationClick } from '@renderer/hooks/system/notification/useNotificationClick';
import { useBrowserNotification } from '@renderer/hooks/system/notification/useBrowserNotification';
import { useDesktopTurnNotification } from '@renderer/hooks/system/notification/useDesktopTurnNotification';
import { cleanupSiderTooltips } from '@renderer/utils/ui/siderTooltip';
import { useConversationShortcuts } from '@renderer/hooks/ui/useConversationShortcuts';
import { useOptionalThemeContext } from '@renderer/hooks/context/ThemeContext';
import { isElectronDesktop } from '@renderer/utils/platform';
import { IS_DISCONTINUED_BUILD } from '@/renderer/utils/discontinuedBuild';
import UpdateMigrationDialog from '@/renderer/components/settings/UpdateMigrationDialog';
import { KeyboardShortcutMapModal } from '@renderer/components/layout/KeyboardShortcutMapModal';
import { DesktopControlApprovalModal } from '@renderer/components/desktopControl';
import {
  FloatingCardPopoutHost,
  initNativeOrgCardWindowBridge,
  MinimizedPopoutDock,
  parsePopoutQuery,
  performOrgCardWindowAction,
  PopoutCardProvider,
  PopoutCardWindowChrome,
  resolvePopoutCardDescriptor,
  setPopoutDockNavigateHandler,
} from '@/renderer/pages/organization/popout';
import '@renderer/styles/layout.css';
import { createLogger } from '@/common/utils/logger';
const logger = createLogger('Layout');

type OrgApprovalRequest = Parameters<Parameters<typeof ipcBridge.org.onApprovalRequest>[0]>[0] & { expiresAt: number };

const orgApprovalTitles = {
  shell: 'codex.permissions.titles.command_execution',
  file_write: 'codex.permissions.titles.file_write',
  file_read: 'codex.permissions.titles.file_read',
} as const;

export const OrganizationApprovalModal = () => {
  const { t } = useTranslation();
  const [requests, setRequests] = useState<OrgApprovalRequest[]>([]);
  const active = requests[0];

  useEffect(
    () =>
      ipcBridge.org.onApprovalRequest((request) => {
        const expiresAt = request.expiresAt ?? Date.now() + 120_000;
        setRequests((queue) => [...queue, { ...request, expiresAt }]);
      }),
    []
  );

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(
      () => setRequests((queue) => queue.filter((request) => request.expiresAt > Date.now())),
      Math.max(0, active.expiresAt - Date.now())
    );
    return () => window.clearTimeout(timer);
  }, [active]);

  const respond = (decision: 'allow' | 'allow_always' | 'deny') => {
    if (!active) return;
    setRequests((queue) => queue.filter((request) => request.requestId !== active.requestId));
    if (active.expiresAt > Date.now()) {
      ipcBridge.org.sendApprovalDecision({ requestId: active.requestId, decision });
    }
  };

  return (
    <Modal
      visible={Boolean(active)}
      title={active && t(orgApprovalTitles[active.kind])}
      onCancel={() => respond('deny')}
      maskClosable={false}
      autoFocus={false}
      footer={
        <div className='flex items-center justify-end gap-8px'>
          <Button onClick={() => respond('deny')}>{t('codex.permissions.reject_once')}</Button>
          <Button onClick={() => respond('allow_always')}>{t('codex.permissions.allow_always')}</Button>
          <Button type='primary' onClick={() => respond('allow')}>
            {t('codex.permissions.allow_once')}
          </Button>
        </div>
      }
    >
      {active && (
        <div className='flex flex-col gap-12px'>
          <div>{active.reason}</div>
          {active.command && (
            <div>
              <div>{t('codex.permissions.labels.command')}</div>
              <pre className='m-0 whitespace-pre-wrap break-all'>{active.command}</pre>
            </div>
          )}
          {active.cwd && (
            <div>
              <div>{t('codex.permissions.labels.directory')}</div>
              <div className='break-all'>{active.cwd}</div>
            </div>
          )}
          {active.filePath && <div className='break-all'>{active.filePath}</div>}
        </div>
      )}
    </Modal>
  );
};

const SidebarIcon: React.FC<{ size?: number; strokeWidth?: number }> = ({ size = 18, strokeWidth = 4 }) => (
  <svg
    width={size}
    height={size}
    viewBox='0 0 48 48'
    fill='none'
    stroke='currentColor'
    strokeWidth={strokeWidth}
    strokeLinecap='round'
    strokeLinejoin='round'
    aria-hidden='true'
    focusable='false'
    style={{ display: 'inline-block', verticalAlign: 'middle' }}
  >
    <rect x='6' y='10' width='36' height='28' rx='5' />
    <line x1='18' y1='10' x2='18' y2='38' />
  </svg>
);

const useDebug = () => {
  const [count, setCount] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onClick = () => {
    const open = () => {
      ipcBridge.application.openDevTools.invoke().catch((error) => {
        console.error('Failed to open dev tools:', error);
      });
      setCount(0);
    };
    if (count >= 3) {
      return open();
    }
    setCount((prev) => {
      if (prev >= 2) {
        open();
        return 0;
      }
      return prev + 1;
    });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      clearTimeout(timer.current);
      setCount(0);
    }, 1000);
  };

  return { onClick };
};

const UpdateModal = React.lazy(() => import('@/renderer/components/settings/UpdateModal'));

const DEFAULT_SIDER_WIDTH = 288;
const DESKTOP_COLLAPSED_WIDTH = 0;
// 桌面侧栏连续可调：下限 200；低于此值拖拽即吸附收起（消灭旧 130 死区）。
// 上限 = 窗口宽 50%（动态随窗口）。
const SIDER_MIN_WIDTH = 200;
const MOBILE_SIDER_WIDTH_RATIO = 0.67;
const MOBILE_SIDER_MIN_WIDTH = 260;
const MOBILE_SIDER_MAX_WIDTH = 420;

const detectMobileViewportOrTouch = (): boolean => {
  if (typeof window === 'undefined') return false;
  if (isElectronDesktop()) {
    return window.innerWidth < 768;
  }
  const width = window.innerWidth;
  const byWidth = width < 768;
  // 仅在小屏时才将 coarse/touch 视为移动端，避免触控笔记本被误判
  // Treat touch/coarse pointer as mobile only on smaller viewports
  const smallScreen = width < 1024;
  const byMedia = window.matchMedia('(hover: none)').matches || window.matchMedia('(pointer: coarse)').matches;
  const byTouchPoints = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
  return byWidth || (smallScreen && (byMedia || byTouchPoints));
};

const MainWindowRuntimeEffects: React.FC = () => {
  useDeepLink();
  useOrgTelegramBridge();
  useTokenOptimizationSync();
  useNotificationClick();
  useBrowserNotification();
  useDesktopTurnNotification();
  return null;
};

const SIDER_COLLAPSED_STORAGE_KEY = 'aionui-sider-collapsed';

const readStoredSiderCollapsed = (): boolean => {
  if (typeof localStorage === 'undefined') {
    return false;
  }
  try {
    return localStorage.getItem(SIDER_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
};

const writeStoredSiderCollapsed = (collapsed: boolean): void => {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    if (collapsed) {
      localStorage.setItem(SIDER_COLLAPSED_STORAGE_KEY, 'true');
    } else {
      localStorage.removeItem(SIDER_COLLAPSED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota/availability errors
  }
};

const Layout: React.FC<{
  sider: React.ReactNode;
  onSessionClick?: () => void;
}> = ({ sider, onSessionClick: _onSessionClick }) => {
  const [collapsed, setCollapsed] = useState<boolean>(() => readStoredSiderCollapsed());
  const [isMobile, setIsMobile] = useState(false);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window === 'undefined' ? 390 : window.innerWidth
  );
  useDebug();
  const navigate = useNavigate();
  const location = useLocation();
  const popoutQuery = parsePopoutQuery(location.search, location.hash);
  const isPopoutWindow = popoutQuery.isPopout;
  const isJarvisHome = location.pathname === '/jarvis';
  const { activeScope, setOrgViewMode } = useOrgStore();
  const jarvisAllowed = isJarvisHome || isJarvisRouteAllowed(location.pathname, activeScope);
  const [jarvisOpen, setJarvisOpen] = useState(isJarvisHome);

  useEffect(() => {
    if (!isPopoutWindow) {
      setPopoutDockNavigateHandler(({ cardKey, route }) => {
        const descriptor = resolvePopoutCardDescriptor(cardKey);
        if (descriptor.inlineOrgViewMode) {
          setOrgViewMode(descriptor.inlineOrgViewMode);
        }
        void navigate(route || descriptor.inlineRoute);
      });
    }
    const unsub = initNativeOrgCardWindowBridge();
    return () => {
      unsub();
      if (!isPopoutWindow) {
        setPopoutDockNavigateHandler(null);
      }
    };
  }, [isPopoutWindow, navigate, setOrgViewMode]);
  useEffect(() => {
    if (isJarvisHome) {
      setSplitSiderScopeOverride(null);
      setJarvisOpen(true);
    } else if (!jarvisAllowed) setJarvisOpen(false);
  }, [isJarvisHome, jarvisAllowed]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'j') {
        event.preventDefault();
        if (isJarvisHome) {
          void navigate(-1);
        } else {
          setJarvisOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isJarvisHome, navigate]);
  const currentProject = useCurrentProject();
  const isOrganizationRoute = location.pathname.startsWith('/organization');
  const isConversationRoute =
    location.pathname.startsWith('/conversation/') || (TEAM_MODE_ENABLED && location.pathname.startsWith('/team/'));
  const workspaceAvailable = isConversationRoute || isOrganizationRoute;
  const toggleSider = useCallback(() => {
    setCollapsed((previous) => !previous);
  }, []);
  const themeContext = useOptionalThemeContext();
  const toggleTheme = useCallback(() => {
    if (themeContext) {
      themeContext.setTheme(themeContext.theme === 'dark' ? 'light' : 'dark');
    }
  }, [themeContext]);
  useConversationShortcuts({ navigate, toggleSider, toggleTheme });
  // Expose navigate to code running outside the Router tree (e.g. the globally
  // mounted FeedbackReportModal's "via chat" action).
  useEffect(() => {
    setGlobalNavigate(navigate);
    return () => setGlobalNavigate(null);
  }, [navigate]);
  const { t } = useTranslation();
  // Close preview whenever the user leaves the conversation route entirely
  // (e.g. switches to a team, /guid, or settings). Within /conversation/:id
  // the finer-grained closePreviewIfScopeChanged in conversation/index.tsx
  // handles scope changes, so we only need to act here on route-type changes.
  // Use closePreview directly — closePreviewIfScopeChanged skips the call
  // when lastScopeRef is already null (e.g. on team routes where it was
  // never updated), which would leave the panel open.
  const {
    closePreview: closePreviewOnRouteChange,
    closePreviewIfScopeChanged,
    isOpen: isPreviewOpen,
    isMaximized: isPreviewMaximized,
  } = usePreviewContext();
  // Layout-level explorer column width engine (stage3 FULL / P2): measure the
  // [content | explorer] row, clamp the explorer width so chat (+ preview) keep
  // their reserve. Active only when a project is bound and on desktop.
  const { containerRef: mainRowRef, containerWidth: mainRowWidth } = useContainerWidth();
  const explorerActive = Boolean(currentProject) && !isMobile;
  const { widthPx: explorerWidthPx, createDragHandle: createExplorerDragHandle } = useProjectExplorerColumnWidth(
    mainRowWidth,
    isPreviewOpen,
    explorerActive
  );
  // P3: host-level collapse (project-scoped on desktop; overlay on mobile). The
  // explorer stays mounted (width 0) on collapse, so it is not remounted.
  const { collapsed: explorerCollapsed, setCollapsed: setExplorerCollapsed } = useProjectPanelCollapse({
    projectId: currentProject,
    isMobile,
    active: Boolean(currentProject),
  });
  const [nonProjectRightSiderCollapsed, setNonProjectRightSiderCollapsed] = useState(true);
  useEffect(() => {
    const handleWorkspaceState = (event: Event) => {
      const detail = (event as CustomEvent<{ collapsed?: boolean }>).detail;
      if (typeof detail?.collapsed === 'boolean') {
        setNonProjectRightSiderCollapsed(detail.collapsed);
      }
    };
    window.addEventListener(WORKSPACE_STATE_EVENT, handleWorkspaceState);
    return () => window.removeEventListener(WORKSPACE_STATE_EVENT, handleWorkspaceState);
  }, []);
  const rightSiderCollapsed = currentProject ? explorerCollapsed : nonProjectRightSiderCollapsed;
  const setRightSiderCollapsed = useCallback(
    (nextCollapsed: boolean) => {
      if (currentProject) {
        setExplorerCollapsed(nextCollapsed);
      } else {
        setNonProjectRightSiderCollapsed(nextCollapsed);
      }
    },
    [currentProject, setExplorerCollapsed]
  );
  const toggleExplorer = useCallback(() => {
    dispatchWorkspaceToggleEvent();
  }, []);
  // Mobile overlay width: most of the viewport, capped.
  const explorerMobileWidthPx = Math.min(420, Math.max(280, Math.round(viewportWidth * 0.85)));
  // P4 (②B): hoist the preview region to the Layout host for project
  // conversations so it is structurally persistent (no remount on same-project
  // switches). ChatLayout renders chat only in that case (previewHosted).
  const previewRegionActive = isPreviewOpen && (isOrganizationRoute || (Boolean(currentProject) && !isMobile));
  // 最大化：隐藏聊天区、让预览铺满它腾出的空间；左侧边栏与右侧资源管理器列均不动。
  // Maximized: hide the chat area and let the preview fill the space it vacated;
  // the left sidebar and the right explorer column are both left untouched.
  const previewMaximized = previewRegionActive && isPreviewMaximized;
  const { widthPx: previewWidthPx, createDragHandle: createPreviewRegionDragHandle } = useProjectPreviewRegionWidth(
    mainRowWidth,
    explorerCollapsed ? 0 : explorerWidthPx,
    previewRegionActive
  );
  useEffect(() => {
    if (isOrganizationRoute) closePreviewIfScopeChanged('organization');
  }, [isOrganizationRoute, closePreviewIfScopeChanged]);

  const routeLayoutMountedRef = useRef(false);
  useEffect(() => {
    if (!routeLayoutMountedRef.current) {
      routeLayoutMountedRef.current = true;
      return; // skip initial mount — preview starts closed, don't wipe persisted tabs
    }
    if (!workspaceAvailable) closePreviewOnRouteChange();
    if (!workspaceAvailable) {
      // Leaving every project-bearing route (conversation + team) → no active
      // project → hide the Explorer host. Within /conversation/* and /team/* the
      // route itself publishes project_id, so we only clear when leaving both.
      setCurrentProject(null);
    }
    // The active-conversation target is published by the conversation route
    // (mounted conversation) and the team route (active member column). Clear it
    // only when leaving both, so a stale target can't leak to a non-chat route.
    if (!workspaceAvailable) {
      setCurrentConversation(null);
    }
  }, [location.pathname, workspaceAvailable, closePreviewOnRouteChange]);

  const collapsedRef = useRef(collapsed);

  // 桌面侧栏连续可调宽 + 记忆宽度 + 收起吸附。复用 useResizableSplit
  // 的 pointer/rAF 拖拽管线：拖到 <200 吸附收起（onCollapsedChange→collapsed），
  // ≥200 跟手且写盘，双击分隔线恢复 260。上限动态跟随窗口 50%。移动端不使用。
  const { splitRatio: desktopSiderWidth, createDragHandle: createSiderDragHandle } = useResizableSplit({
    unit: 'px',
    defaultWidth: DEFAULT_SIDER_WIDTH,
    minWidth: SIDER_MIN_WIDTH,
    maxWidth: Math.max(SIDER_MIN_WIDTH, Math.round(viewportWidth * 0.5)),
    storageKey: 'sider-width-px',
    collapseThreshold: SIDER_MIN_WIDTH,
    collapsedWidth: DESKTOP_COLLAPSED_WIDTH,
    collapsed,
    onCollapsedChange: setCollapsed,
  });

  // 检测移动端并响应窗口大小变化
  useEffect(() => {
    const checkMobile = () => {
      const mobile = detectMobileViewportOrTouch();
      setIsMobile(mobile);
      setViewportWidth(window.innerWidth);
    };

    // 初始检测
    checkMobile();

    // 监听窗口大小变化
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // 进入移动端后立即折叠 / Collapse immediately when switching to mobile
  useEffect(() => {
    if (!isMobile || collapsedRef.current) {
      return;
    }
    setCollapsed(true);
  }, [isMobile]);

  // 持久化桌面端左侧边栏折叠状态 / Persist desktop left sidebar collapsed state across reloads
  useEffect(() => {
    if (isMobile) {
      return;
    }
    writeStoredSiderCollapsed(collapsed);
  }, [collapsed, isMobile]);

  // 清理侧栏 Tooltip 残留节点，避免移动端路由切换后浮层卡在左上角
  useEffect(() => {
    cleanupSiderTooltips();
  }, [isMobile, collapsed, location.pathname, location.search, location.hash]);

  // Bridge Main Process logs to F12 Console
  useEffect(() => {
    const unsubscribe = ipcBridge.application.logStream.on((entry) => {
      const prefix = `%c[Main:${entry.tag}]%c ${entry.message}`;
      const style = 'color:var(--aou-6);font-weight:bold';
      if (entry.level === 'error') {
        console.error(prefix, style, 'color:inherit', ...(entry.data !== undefined ? [entry.data] : []));
      } else if (entry.level === 'warn') {
        console.warn(prefix, style, 'color:inherit', ...(entry.data !== undefined ? [entry.data] : []));
      } else {
        logger.info(prefix, style, 'color:inherit', ...(entry.data !== undefined ? [entry.data] : []));
      }
    });
    return () => unsubscribe();
  }, []);

  // Handle tray events from main process / 处理来自主进程的托盘事件
  useEffect(() => {
    if (!isElectronDesktop()) return;

    // Navigate to guid page when requested from tray / 托盘请求导航到 guid 页面
    const handleNavigateToGuid = () => {
      void navigate('/guid');
    };

    // Navigate to conversation when requested from tray / 托盘请求导航到对话页面
    const handleNavigateToConversation = (event: CustomEvent<{ conversation_id: string }>) => {
      void navigate(`/conversation/${event.detail.conversation_id}`);
    };

    // Open about dialog when requested from tray / 托盘请求打开关于对话框
    const handleOpenAbout = () => {
      // Navigate to settings/about page / 导航到设置/关于页面
      void navigate('/settings/about');
    };

    // Handle pause all tasks request from tray / 托盘请求暂停所有任务
    const handlePauseAllTasks = async () => {
      const result = await ipcBridge.task.stopAll.invoke();
      if (result?.success) {
        // Navigate to settings page to show task status
        void navigate('/settings/system');
      }
    };

    // Handle check update request from tray / 托盘请求检查更新
    const handleCheckUpdate = () => {
      window.dispatchEvent(new CustomEvent('aionui-open-update-modal', { detail: { source: 'tray' } }));
    };

    // Listen for tray events / 监听托盘事件
    window.addEventListener('tray:navigate-to-guid', handleNavigateToGuid as EventListener);
    window.addEventListener('tray:navigate-to-conversation', handleNavigateToConversation as EventListener);
    window.addEventListener('tray:open-about', handleOpenAbout as EventListener);
    window.addEventListener('tray:pause-all-tasks', handlePauseAllTasks as EventListener);
    window.addEventListener('tray:check-update', handleCheckUpdate as EventListener);

    return () => {
      window.removeEventListener('tray:navigate-to-guid', handleNavigateToGuid as EventListener);
      window.removeEventListener('tray:navigate-to-conversation', handleNavigateToConversation as EventListener);
      window.removeEventListener('tray:open-about', handleOpenAbout as EventListener);
      window.removeEventListener('tray:pause-all-tasks', handlePauseAllTasks as EventListener);
      window.removeEventListener('tray:check-update', handleCheckUpdate as EventListener);
    };
  }, [navigate]);

  const siderWidth = isMobile
    ? Math.max(
        MOBILE_SIDER_MIN_WIDTH,
        Math.min(MOBILE_SIDER_MAX_WIDTH, Math.round(viewportWidth * MOBILE_SIDER_WIDTH_RATIO))
      )
    : desktopSiderWidth;
  useEffect(() => {
    collapsedRef.current = collapsed;
  }, [collapsed]);

  const siderStyle = isMobile
    ? {
        position: 'fixed' as const,
        left: 0,
        zIndex: 100,
        transform: collapsed ? 'translateX(-100%)' : 'translateX(0)',
        transition: 'none',
        pointerEvents: collapsed ? ('none' as const) : ('auto' as const),
      }
    : {
        position: 'relative' as const,
        overflow: 'visible' as const,
      };

  return (
    <LayoutContext.Provider
      value={{
        isMobile,
        organizationPreviewHosted: isOrganizationRoute,
        siderCollapsed: collapsed,
        setSiderCollapsed: setCollapsed,
        rightSiderCollapsed,
        setRightSiderCollapsed,
      }}
    >
      <NavigationHistoryProvider>
        <div className='app-shell flex flex-col size-full min-h-0' data-popout-mode={isPopoutWindow ? 'true' : 'false'}>
          <a href='#main-content' className='skip-link'>
            {t('common.a11y.skipToMain')}
          </a>
          {isPopoutWindow ? (
            <PopoutCardWindowChrome cardKey={popoutQuery.cardKey || 'life'} />
          ) : (
            <Titlebar workspaceAvailable={workspaceAvailable} />
          )}
          {/* 移动端左侧边栏蒙板 / Mobile left sider backdrop */}
          {!isPopoutWindow && isMobile && !collapsed && (
            <div className='fixed inset-0 bg-black/30 z-90' onClick={() => setCollapsed(true)} aria-hidden='true' />
          )}

          <ArcoLayout className={'size-full layout flex-1 min-h-0'}>
            {!isPopoutWindow && (
              <ArcoLayout.Sider
                collapsedWidth={isMobile ? 0 : 0}
                collapsed={collapsed}
                width={siderWidth}
                className={classNames('!bg-2 layout-sider', {
                  collapsed: collapsed,
                })}
                style={siderStyle}
              >
                {/* Arco Sider rejects role/aria-* props; wrapper div provides the navigation landmark (W5). */}
                <div
                  role='navigation'
                  aria-label={t('common.a11y.sidebarNav')}
                  className='flex min-h-0 flex-1 flex-col'
                >
                  <ArcoLayout.Header
                    className={classNames(
                      'flex items-center justify-start layout-sider-header',
                      isMobile
                        ? 'pt-8px pb-8px ps-18px pe-16px gap-12px layout-sider-header--mobile'
                        : 'pt-6px pb-0 px-8px min-h-0',
                      {
                        'cursor-pointer group ': collapsed,
                      }
                    )}
                  >
                    {isMobile && !collapsed && (
                      <button
                        type='button'
                        className='app-titlebar__button app-titlebar__button--mobile'
                        onClick={() => setCollapsed(true)}
                        title='Collapse sidebar'
                        aria-label='Collapse sidebar'
                      >
                        <SidebarIcon size={18} strokeWidth={2.5} />
                      </button>
                    )}
                    {/* 侧栏折叠改由标题栏统一控制 / Sidebar folding handled by Titlebar toggle */}
                  </ArcoLayout.Header>
                  <ArcoLayout.Content className='pt-0 px-8px pb-0 layout-sider-content'>
                    {React.isValidElement(sider)
                      ? React.cloneElement(
                          sider as React.ReactElement<{ onSessionClick?: () => void; collapsed?: boolean }>,
                          {
                            onSessionClick: () => {
                              cleanupSiderTooltips();
                              if (isMobile) setCollapsed(true);
                            },
                            collapsed,
                          }
                        )
                      : sider}
                  </ArcoLayout.Content>
                </div>
                {!isMobile &&
                  createSiderDragHandle({
                    className: 'z-20',
                    style: { right: '-4px', width: '8px' },
                    linePlacement: 'start',
                  })}
              </ArcoLayout.Sider>
            )}

            {/* Content + project Explorer share one measured flex row (stage3
                FULL / P2). `mainRowRef` gives the [content|explorer] width for the
                explorer clamp (independent of the split → non-circular). The
                explorer column is a sibling of the route content, above the
                per-conversation subtree → persists across same-project switches. */}
            <div ref={mainRowRef} className='relative flex flex-1 min-h-0 overflow-hidden'>
              {/* Arco Content already renders <main>; id/tabIndex only —
                  role='main' here produced duplicate-main axe findings. */}
              <ArcoLayout.Content
                id='main-content'
                aria-label={t('common.a11y.mainContent')}
                tabIndex={-1}
                className={'bg-1 layout-content flex flex-col min-h-0 flex-1'}
                onClick={() => {
                  if (isMobile && !collapsed) setCollapsed(true);
                }}
                style={
                  isMobile
                    ? {
                        width: '100%',
                      }
                    : previewMaximized
                      ? // 最大化时聊天区隐藏（保持挂载不卸载，还原后即刻恢复）
                        // Hidden while maximized (kept mounted so restoring is instant)
                        { display: 'none' }
                      : undefined
                }
              >
                <PopoutCardProvider active={isPopoutWindow}>
                  <JarvisVoiceCaptureBlockedContext.Provider value={!jarvisAllowed || jarvisOpen || isJarvisHome}>
                    {!isJarvisHome && (
                      <SplitViewLayout>
                        <Outlet />
                      </SplitViewLayout>
                    )}
                    {jarvisAllowed && (jarvisOpen || isJarvisHome) && (
                      <JarvisHome
                        home={isJarvisHome}
                        onClose={() => {
                          if (isPopoutWindow) {
                            void performOrgCardWindowAction(popoutQuery.cardKey || 'jarvis', 'close');
                          } else {
                            setJarvisOpen(false);
                          }
                        }}
                      />
                    )}
                  </JarvisVoiceCaptureBlockedContext.Provider>
                </PopoutCardProvider>
                <PwaPullToRefresh />
                <Suspense fallback={null}>
                  <UpdateModal />
                </Suspense>
                {IS_DISCONTINUED_BUILD && <UpdateMigrationDialog />}
              </ArcoLayout.Content>
              {/* Hoisted preview region (project conversations only). Structurally
                  persistent: lives above the per-conversation subtree, so a
                  same-project conversation switch does not remount it. */}
              {previewRegionActive && (
                <div
                  data-project-preview-region
                  className='preview-panel flex flex-col relative overflow-visible'
                  style={{
                    // 最大化时铺满聊天区腾出的空间（explorer 列仍占其固定宽度）；
                    // 否则用拖拽得到的固定宽度。还原后自动回到该宽度。
                    // Maximized: fill the space the chat vacated (the explorer column
                    // keeps its own fixed width); otherwise the dragged fixed width,
                    // which restoring returns to automatically.
                    ...(isOrganizationRoute && isMobile
                      ? { position: 'absolute', inset: 0, zIndex: 30 }
                      : previewMaximized
                        ? { flexGrow: 1, flexShrink: 1, flexBasis: 0 }
                        : { width: `${Math.round(previewWidthPx)}px`, flexGrow: 0, flexShrink: 0 }),
                    // 只保留左边框作为与会话区的分界；上/右/下不留边距，
                    // 否则窗口底色会从缝隙里透出来（深色模式下尤其突兀）。
                    // Left border only, as the divider from the chat area. No outer
                    // margins: any gap would expose the window's own background,
                    // which is jarring in dark mode.
                    borderLeft: '1px solid var(--bg-3)',
                    minWidth: isMobile ? 0 : MIN_PREVIEW_PANEL_PX,
                    boxSizing: 'border-box',
                  }}
                >
                  {/* 最大化时聊天区已隐藏，拖拽把手无处可拖，隐藏之。
                      While maximized the chat is hidden, so the resize handle has
                      nothing to drag against — hide it. */}
                  {!previewMaximized &&
                    !isMobile &&
                    createPreviewRegionDragHandle({
                      className: 'absolute top-0 bottom-0 z-30',
                      style: { width: '20px', left: '-20px' },
                      reverse: true,
                      linePlacement: 'end',
                      lineClassName: 'opacity-30 group-hover:opacity-100 group-active:opacity-100',
                      lineStyle: { width: '2px' },
                    })}
                  <div className='h-full w-full overflow-hidden'>
                    <PreviewPanel />
                  </div>
                </div>
              )}
              {!isMobile && (
                <ProjectPanelHost
                  widthPx={explorerWidthPx}
                  collapsed={explorerCollapsed}
                  dragHandle={createExplorerDragHandle({
                    className: 'absolute start-0 top-0 bottom-0 z-20',
                    reverse: true,
                  })}
                />
              )}
            </div>

            {/* Mobile overlay: backdrop + fixed panel + floating collapse handle. */}
            {isMobile && Boolean(currentProject) && (
              <ProjectPanelMobileOverlay
                projectId={currentProject as string}
                collapsed={explorerCollapsed}
                onCollapse={toggleExplorer}
                widthPx={explorerMobileWidthPx}
              />
            )}
          </ArcoLayout>
        </div>
        {!isPopoutWindow && <MainWindowRuntimeEffects />}
        <KeyboardShortcutMapModal />
        {!isPopoutWindow && <DesktopControlApprovalModal />}
        {!isPopoutWindow && <OrganizationApprovalModal />}
        {!isPopoutWindow && <FloatingCardPopoutHost />}
        {!isPopoutWindow && <MinimizedPopoutDock />}
      </NavigationHistoryProvider>
    </LayoutContext.Provider>
  );
};

export default Layout;
