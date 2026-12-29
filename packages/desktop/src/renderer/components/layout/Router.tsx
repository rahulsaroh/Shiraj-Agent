import React, { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AppLoader from '@renderer/components/layout/AppLoader';
import DocumentTitle from '@renderer/components/layout/DocumentTitle';
import { useCrossSessionRateLimitNotice } from '@/renderer/hooks/system/useCrossSessionRateLimitNotice';
import { useAuth } from '@renderer/hooks/context/AuthContext';
import { TEAM_MODE_ENABLED } from '@/common/config/constants';
import { routeLoaders, scheduleIdleRoutePreloads } from '@/renderer/utils/navigation';
import { ipcBridge } from '@/common';
import {
  consumeStartupSession,
  reconcileStartupSession,
  restoredRouteId,
  saveStartupSession,
  type StartupSession,
} from '@/renderer/utils/lastRoute';
import {
  getSplitSession,
  restoreSplitSession,
  subscribeToSplitSession,
} from '@/renderer/pages/conversation/splitViewStore';
import { getOrgStoreSnapshot, useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import { parsePopoutQuery } from '@/renderer/pages/organization/popout/popoutCardCatalog';
import { resetTeamViewMode } from '@/renderer/pages/team/hooks/useTeamViewMode';
const WorkProjects = React.lazy(routeLoaders.workProjects);
const RunsInbox = React.lazy(routeLoaders.runs);
const Conversation = React.lazy(routeLoaders.conversation);
const Guid = React.lazy(routeLoaders.guid);
const AgentSettings = React.lazy(routeLoaders.settingsAgent);
const AgentRepairPage = React.lazy(routeLoaders.settingsAgentRepair);
const AssistantSettings = React.lazy(routeLoaders.assistants);
const SkillsSettings = React.lazy(routeLoaders.settingsSkills);
const SkillDetailPage = React.lazy(routeLoaders.settingsSkillDetail);
const ExtensionsSettings = React.lazy(routeLoaders.settingsExtensions);
const ToolsSettings = React.lazy(routeLoaders.settingsTools);
const AppearanceSettings = React.lazy(routeLoaders.settingsAppearance);
const ModeSettings = React.lazy(routeLoaders.settingsModel);
const GatewaySettings = React.lazy(routeLoaders.settingsGateway);
const SystemSettings = React.lazy(routeLoaders.settingsSystem);
const WebuiSettings = React.lazy(routeLoaders.settingsWebui);
const PetSettings = React.lazy(routeLoaders.settingsPet);
const ArchivedSettings = React.lazy(routeLoaders.settingsArchived);
const ExtensionSettingsPage = React.lazy(routeLoaders.settingsExt);
const LoginPage = React.lazy(() => import('@renderer/pages/login'));
const ComponentsShowcase = React.lazy(() => import('@renderer/pages/TestShowcase'));
const ScheduledTasksPage = React.lazy(routeLoaders.scheduled);
const TaskDetailPage = React.lazy(routeLoaders.scheduledDetail);
const TeamIndex = React.lazy(routeLoaders.team);
const OrganizationCanvasView = React.lazy(routeLoaders.organization);
const ApprovalsInboxPage = React.lazy(routeLoaders.approvals);
const PipelineTimelinePage = React.lazy(routeLoaders.pipeline);
const CostsPage = React.lazy(routeLoaders.costs);
const TodayPage = React.lazy(routeLoaders.today);
const SocialBrowserPage = React.lazy(routeLoaders.socialBrowser);
const EmailRoutingPage = React.lazy(routeLoaders.emailRouting);
const AutomationDashboard = React.lazy(() => import('@renderer/pages/organization/AutomationDashboard'));
const OrgHealthDashboard = React.lazy(() => import('@renderer/pages/organization/OrgHealthDashboard'));
const MobileCompanionApp = React.lazy(() =>
  import('@renderer/pages/organization/ecosystem/mobile').then((m) => ({ default: m.MobileCompanionApp }))
);
const RememberedRulesSettings = React.lazy(routeLoaders.settingsRules);

import { Button } from '@arco-design/web-react';

type RouteErrorBoundaryProps = {
  children: React.ReactNode;
  retry?: { label: string; prepare: () => void };
};

class RouteErrorBoundary extends React.Component<RouteErrorBoundaryProps, { hasError: boolean; error: Error | null }> {
  constructor(props: RouteErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('[Router] Uncaught render error in route:', error.stack ?? error.message, errorInfo.componentStack);
  }

  render() {
    if (this.state.hasError) {
      const { retry } = this.props;
      return (
        <div className='flex flex-col items-center justify-center h-full p-24px text-center'>
          <div className='text-18px font-600 mb-8px text-t-primary'>Something went wrong loading this page</div>
          <div className='text-13px text-t-secondary max-w-500px mb-16px font-mono bg-fill-2 p-12px rounded-6px'>
            {this.state.error?.message || 'Unknown error'}
          </div>
          <div className='flex items-center gap-8px'>
            {retry && (
              <Button
                type='primary'
                onClick={() => {
                  retry.prepare();
                  this.setState({ hasError: false, error: null });
                }}
              >
                {retry.label}
              </Button>
            )}
            <Button
              type={retry ? 'secondary' : 'primary'}
              onClick={() => {
                this.setState({ hasError: false, error: null });
                window.location.hash = '#/guid';
              }}
            >
              Return to Home
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const withRouteFallback = (Component: React.LazyExoticComponent<React.ComponentType>) => (
  <RouteErrorBoundary>
    <Suspense fallback={<AppLoader />}>
      <Component />
    </Suspense>
  </RouteErrorBoundary>
);

const TeamRoute: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation();
  return (
    <RouteErrorBoundary
      key={id}
      retry={id ? { label: t('common.retry'), prepare: () => resetTeamViewMode(id) } : undefined}
    >
      <Suspense fallback={<AppLoader />}>
        <TeamIndex />
      </Suspense>
    </RouteErrorBoundary>
  );
};

/**
 * Legacy `/settings/capabilities?tab=tools` deep links now map to the standalone
 * Tools page; everything else (skills tab or no tab) lands on the Skills page.
 */
const CapabilitiesRedirect: React.FC = () => {
  const { search } = useLocation();
  const tab = new URLSearchParams(search).get('tab');
  return <Navigate to={tab === 'tools' ? '/settings/tools' : '/settings/skills'} replace />;
};

const STARTUP_VALIDATION_TIMEOUT_MS = 5_000;

async function readActiveWorkplaceIds(session: StartupSession, signal: AbortSignal): Promise<Set<string>> {
  const requested = new Set(
    [session.split.pinnedPrimary, ...session.split.panes].flatMap((pane) =>
      pane && pane.scope !== 'organization' && pane.conversationId ? [pane.conversationId] : []
    )
  );
  const routeId = restoredRouteId(session.route, 'conversation');
  if (routeId) requested.add(routeId);
  const found = new Set<string>();
  const visitedCursors = new Set<string>();
  let cursor: string | undefined;
  while (!signal.aborted && found.size < requested.size) {
    // Each page supplies the cursor for the next active-conversation page.
    // eslint-disable-next-line no-await-in-loop
    const page = await ipcBridge.database.getUserConversations.invoke({ limit: 100, cursor });
    for (const { id } of page.items) {
      if (requested.has(id)) found.add(id);
    }
    // The active list excludes archived conversations; detail lookup can still open them.
    const next = page.items.at(-1)?.id;
    if (!page.has_more) break;
    if (!next || visitedCursors.has(next)) throw new Error('Invalid conversation pagination');
    visitedCursors.add(next);
    cursor = next;
  }
  return found;
}

async function readActiveOrganizationIds(session: StartupSession): Promise<Set<string>> {
  const ids = new Set(getOrgStoreSnapshot().organizationConversations.map(({ id }) => id));
  const requested = [session.split.pinnedPrimary, ...session.split.panes].flatMap((pane) =>
    pane?.scope === 'organization' && pane.conversationId ? [pane.conversationId] : []
  );
  if (session.orgConversationId) requested.push(session.orgConversationId);
  const missing = requested.filter((id) => !ids.has(id));
  if (missing.length === 0) return ids;

  // Hydration also completes after an IPC failure. Confirm absence before pruning saved Organization chats.
  const bundle = (await ipcBridge.org.getFullBundle()) as { conversations?: { id: string }[] } | null;
  if (!Array.isArray(bundle?.conversations) || bundle.conversations.some(({ id }) => missing.includes(id))) {
    throw new Error('Organization conversations unavailable during startup');
  }
  return ids;
}

const StartupSessionGate: React.FC<{ layout: React.ReactElement; userId?: string }> = ({ layout, userId }) => {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const route = `${pathname}${search}${hash}`;
  const initialRoute = useRef(route);
  const snapshot = useRef<StartupSession | null | undefined>(undefined);
  const startupValidationFailed = useRef(false);
  const [pending, setPending] = useState(true);
  const [target, setTarget] = useState<string | null>(null);
  const { isHydrated, orgViewMode, selectedConversationId, setActiveScope, setOrgViewMode, setSelectedConversationId } =
    useOrgStore();

  useEffect(() => {
    if (!pending || target) return;
    const timeout = window.setTimeout(() => {
      startupValidationFailed.current = true;
      setPending(false);
    }, STARTUP_VALIDATION_TIMEOUT_MS);
    return () => window.clearTimeout(timeout);
  }, [pending, target]);

  useEffect(() => {
    if (!pending || target) return;
    if (snapshot.current === undefined) snapshot.current = consumeStartupSession(initialRoute.current);
    const session = snapshot.current;
    if (!session || route !== initialRoute.current) {
      setPending(false);
      return;
    }
    const needsOrg =
      session.route.split(/[?#]/, 1)[0] === '/organization' ||
      session.split.pinnedPrimary?.scope === 'organization' ||
      session.split.panes.some((pane) => pane.scope === 'organization');
    if (needsOrg && !isHydrated) return;

    const controller = new AbortController();
    const teamId = restoredRouteId(session.route, 'team');
    void Promise.all([
      readActiveWorkplaceIds(session, controller.signal),
      readActiveOrganizationIds(session),
      teamId && userId && TEAM_MODE_ENABLED
        ? ipcBridge.team.list.invoke({ user_id: userId }).then((teams) => teams.some(({ id }) => id === teamId))
        : Promise.resolve(!session.route.startsWith('/team/')),
    ])
      .then(([workplaceIds, organizationIds, teamExists]) => {
        if (controller.signal.aborted || startupValidationFailed.current) return;
        const restored = reconcileStartupSession(session, workplaceIds, organizationIds, teamExists);
        if (restored.route.split(/[?#]/, 1)[0] === '/organization') {
          setActiveScope('organization');
          if (
            restored.orgConversationId &&
            organizationIds.has(restored.orgConversationId) &&
            getOrgStoreSnapshot().selectedConversationId !== restored.orgConversationId
          ) {
            setSelectedConversationId(restored.orgConversationId);
          }
          if (restored.orgView) setOrgViewMode(restored.orgView);
        }
        restoreSplitSession(restored.split);
        if (restored.route === route) setPending(false);
        else setTarget(restored.route);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        startupValidationFailed.current = true;
        setPending(false);
      });
    return () => {
      controller.abort();
    };
  }, [isHydrated, pending, route, setActiveScope, setOrgViewMode, setSelectedConversationId, target, userId]);

  useEffect(() => {
    if (!target) return;
    if (route === target) {
      setPending(false);
      setTarget(null);
    } else if (route === initialRoute.current) {
      void navigate(target, { replace: true });
    } else {
      setTarget(null);
      setPending(false);
    }
  }, [navigate, route, target]);

  useLayoutEffect(() => {
    if (pending || (pathname === '/organization' && !isHydrated)) return;
    // A temporary backend error must not overwrite the prior snapshot with New chat.
    if (startupValidationFailed.current && (pathname === '/' || pathname === '/guid')) return;
    startupValidationFailed.current = false;
    const persist = () => {
      saveStartupSession({
        route,
        split: getSplitSession(),
        ...(pathname === '/organization'
          ? { orgView: orgViewMode, orgConversationId: selectedConversationId ?? undefined }
          : {}),
      });
    };
    persist();
    const unsubscribe = subscribeToSplitSession(persist);
    window.addEventListener('beforeunload', persist);
    return () => {
      unsubscribe();
      window.removeEventListener('beforeunload', persist);
    };
  }, [isHydrated, orgViewMode, pathname, pending, route, selectedConversationId]);

  return pending ? <AppLoader /> : React.cloneElement(layout);
};

const ProtectedLayout: React.FC<{ layout: React.ReactElement }> = ({ layout }) => {
  const { status, user } = useAuth();
  const { search, hash } = useLocation();
  // Mounted once for every authenticated route: the loop warning has to reach
  // the user even when they are looking at a THIRD conversation, which is the
  // whole reason it is a broadcast rather than an in-conversation banner.
  useCrossSessionRateLimitNotice(user?.id);

  useEffect(() => {
    if (status === 'authenticated') {
      scheduleIdleRoutePreloads();
    }
  }, [status]);

  if (status === 'checking') {
    return <AppLoader />;
  }

  if (status !== 'authenticated') {
    return <Navigate to='/login' replace />;
  }

  return parsePopoutQuery(search, hash).isPopout ? (
    React.cloneElement(layout)
  ) : (
    <StartupSessionGate layout={layout} userId={user?.id} />
  );
};

const PanelRoute: React.FC<{ layout: React.ReactElement }> = ({ layout }) => {
  const { status } = useAuth();

  return (
    <>
      <DocumentTitle />
      <Routes>
        <Route
          path='/login'
          element={status === 'authenticated' ? <Navigate to='/guid' replace /> : withRouteFallback(LoginPage)}
        />
        <Route path='/m' element={withRouteFallback(MobileCompanionApp)} />
        <Route path='/m/*' element={withRouteFallback(MobileCompanionApp)} />
        <Route element={<ProtectedLayout layout={layout} />}>
          <Route index element={<Navigate to='/guid' replace />} />
          <Route path='/guid' element={withRouteFallback(Guid)} />
          <Route path='/jarvis' element={null} />
          <Route path='/conversation/:id' element={withRouteFallback(Conversation)} />
          <Route path='/team/:id' element={TEAM_MODE_ENABLED ? <TeamRoute /> : <Navigate to='/guid' replace />} />
          <Route
            path='/organization'
            element={TEAM_MODE_ENABLED ? withRouteFallback(OrganizationCanvasView) : <Navigate to='/guid' replace />}
          />
          <Route path='/work-projects' element={withRouteFallback(WorkProjects)} />
          <Route path='/runs' element={withRouteFallback(RunsInbox)} />
          <Route path='/approvals' element={withRouteFallback(ApprovalsInboxPage)} />
          <Route path='/pipeline' element={withRouteFallback(PipelineTimelinePage)} />
          <Route path='/pipeline/:runId' element={withRouteFallback(PipelineTimelinePage)} />
          <Route path='/costs' element={withRouteFallback(CostsPage)} />
          <Route path='/today' element={withRouteFallback(TodayPage)} />
          <Route path='/social-browser' element={withRouteFallback(SocialBrowserPage)} />
          <Route path='/email-routing' element={withRouteFallback(EmailRoutingPage)} />
          <Route path='/automation' element={withRouteFallback(AutomationDashboard)} />
          <Route path='/org-health' element={withRouteFallback(OrgHealthDashboard)} />
          <Route path='/settings/rules' element={withRouteFallback(RememberedRulesSettings)} />
          <Route path='/settings/model' element={withRouteFallback(ModeSettings)} />
          <Route path='/settings/gemini' element={<Navigate to='/settings/agent' replace />} />
          <Route path='/settings/gateway' element={withRouteFallback(GatewaySettings)} />
          <Route path='/assistants' element={withRouteFallback(AssistantSettings)} />
          {/* Assistants moved out of Settings to a top-level entry; keep a redirect
              so old deep links / back-nav still land on the new page. */}
          <Route path='/settings/assistants' element={<Navigate to='/assistants' replace />} />
          <Route path='/settings/agent' element={withRouteFallback(AgentSettings)} />
          <Route path='/settings/agent/:id/repair' element={withRouteFallback(AgentRepairPage)} />
          {/* Skills and Tools are top-level settings entries. */}
          <Route path='/settings/skills' element={withRouteFallback(SkillsSettings)} />
          <Route path='/settings/skills/import-history' element={withRouteFallback(SkillsSettings)} />
          <Route path='/settings/skills/detail/:skillName' element={withRouteFallback(SkillDetailPage)} />
          <Route path='/settings/tools' element={withRouteFallback(ToolsSettings)} />
          <Route path='/settings/extensions' element={withRouteFallback(ExtensionsSettings)} />
          {/* Legacy routes — the previous combined "Capabilities" page is now two pages. */}
          <Route path='/settings/capabilities' element={<CapabilitiesRedirect />} />
          <Route
            path='/settings/capabilities/skills/import-history'
            element={<Navigate to='/settings/skills/import-history' replace />}
          />
          <Route path='/settings/skills-hub' element={<Navigate to='/settings/skills' replace />} />
          <Route path='/settings/appearance' element={withRouteFallback(AppearanceSettings)} />
          <Route path='/settings/display' element={<Navigate to='/settings/appearance' replace />} />
          <Route path='/settings/webui' element={withRouteFallback(WebuiSettings)} />
          <Route path='/settings/pet' element={withRouteFallback(PetSettings)} />
          <Route path='/settings/costs' element={withRouteFallback(SystemSettings)} />
          <Route path='/settings/archived' element={withRouteFallback(ArchivedSettings)} />
          <Route path='/settings/system' element={withRouteFallback(SystemSettings)} />
          <Route path='/settings/about' element={withRouteFallback(SystemSettings)} />
          <Route path='/settings/ext/:tabId' element={withRouteFallback(ExtensionSettingsPage)} />
          <Route path='/settings' element={<Navigate to='/settings/agent' replace />} />
          {import.meta.env.DEV && <Route path='/test/components' element={withRouteFallback(ComponentsShowcase)} />}
          <Route path='/scheduled' element={withRouteFallback(ScheduledTasksPage)} />
          <Route path='/scheduled/:job_id' element={withRouteFallback(TaskDetailPage)} />
        </Route>
        <Route path='*' element={<Navigate to={status === 'authenticated' ? '/guid' : '/login'} replace />} />
      </Routes>
    </>
  );
};

export default PanelRoute;
