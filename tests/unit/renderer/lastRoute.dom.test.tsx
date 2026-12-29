/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Outlet, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PanelRoute from '@/renderer/components/layout/Router';
import {
  getSplitSession,
  openSplitPane,
  resetSplitPanesForTest,
  setFocusedSplitPane,
} from '@/renderer/pages/conversation/splitViewStore';
import {
  LAST_ROUTE_STORAGE_KEY,
  consumeStartupSession,
  isRestorableRoute,
  loadLastRoute,
  readStartupSession,
  reconcileStartupSession,
  resetLastRouteRestoreForTests,
  saveStartupSession,
  type StartupSession,
} from '@/renderer/utils/lastRoute';

const mocks = vi.hoisted(() => {
  const org = {
    isHydrated: true,
    orgViewMode: 'chat',
    selectedConversationId: null,
    organizationConversations: [{ id: 'org-chat' }],
    setActiveScope: vi.fn(),
    setOrgViewMode: vi.fn(),
    setSelectedConversationId: vi.fn(),
  };
  return { org, list: vi.fn(), getFullBundle: vi.fn() };
});

vi.mock('@/common', () => ({
  ipcBridge: {
    database: { getUserConversations: { invoke: mocks.list } },
    org: { getFullBundle: mocks.getFullBundle },
  },
}));
vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  getOrgStoreSnapshot: () => mocks.org,
  useOrgStore: () => mocks.org,
}));
vi.mock('@/renderer/hooks/context/AuthContext', () => ({
  useAuth: () => ({ status: 'authenticated' }),
}));
vi.mock('@/renderer/hooks/system/useCrossSessionRateLimitNotice', () => ({
  useCrossSessionRateLimitNotice: () => {},
}));
vi.mock('@/renderer/components/layout/DocumentTitle', () => ({ default: () => null }));
vi.mock('@/renderer/components/layout/AppLoader', () => ({ default: () => <div>Loading session</div> }));
vi.mock('@/renderer/utils/navigation', () => ({
  routeLoaders: new Proxy(
    {},
    {
      get: (_target, key) => async () => ({ default: () => <div>{String(key)}</div> }),
    }
  ),
  scheduleIdleRoutePreloads: () => {},
}));

const makeStorage = () => {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
};

describe('lastRoute persistence and startup restore', () => {
  beforeEach(() => {
    resetLastRouteRestoreForTests();
  });

  it('accepts valid chat, team, organization, and app routes', () => {
    expect(isRestorableRoute('/guid')).toBe(true);
    expect(isRestorableRoute('/conversation/abc-123')).toBe(true);
    expect(isRestorableRoute('/team/01a2bf31-c698-7052-be43-550de96eb01b')).toBe(true);
    expect(isRestorableRoute('/organization')).toBe(true);
    expect(isRestorableRoute('/organization?dept=eng#tab-ceo')).toBe(true);
    expect(isRestorableRoute('/settings/system')).toBe(true);
    expect(isRestorableRoute('/scheduled/job-1')).toBe(true);
  });

  it('rejects auth, root, mobile, test, open-redirect, and unknown routes', () => {
    expect(isRestorableRoute('')).toBe(false);
    expect(isRestorableRoute('/')).toBe(false);
    expect(isRestorableRoute('/login')).toBe(false);
    expect(isRestorableRoute('/jarvis')).toBe(false);
    expect(isRestorableRoute('/m')).toBe(false);
    expect(isRestorableRoute('/m/chat')).toBe(false);
    expect(isRestorableRoute('/test/components')).toBe(false);
    expect(isRestorableRoute('/organization?popout=1')).toBe(false);
    expect(isRestorableRoute('/organization#/organization?popout=true')).toBe(false);
    expect(isRestorableRoute('//evil.example/path')).toBe(false);
    expect(isRestorableRoute('/nonexistent-404-page')).toBe(false);
    expect(isRestorableRoute('conversation/no-leading-slash')).toBe(false);
  });

  it('migrates the legacy route with its search and hash', () => {
    const storage = makeStorage();
    storage.setItem(LAST_ROUTE_STORAGE_KEY, '/organization?scope=org#ceo');
    expect(consumeStartupSession('/guid', storage)?.route).toBe('/organization?scope=org#ceo');
  });

  it('returns null when storage contains a corrupt or disallowed value', () => {
    const storage = makeStorage();
    storage.setItem(LAST_ROUTE_STORAGE_KEY, '/login');
    expect(loadLastRoute(storage)).toBeNull();
  });

  it('falls back to the legacy route when the session JSON is corrupt', () => {
    const storage = makeStorage();
    storage.setItem(LAST_ROUTE_STORAGE_KEY, '/organization');
    storage.setItem('aionui:last-session', '{');
    expect(readStartupSession(storage)?.route).toBe('/organization');
  });

  it('does not override an explicit non-default deep link on startup', () => {
    const storage = makeStorage();
    storage.setItem(LAST_ROUTE_STORAGE_KEY, '/organization');
    expect(consumeStartupSession('/team/team-99', storage)).toBeNull();
  });

  const splitSession: StartupSession = {
    route: '/conversation/work-primary?view=chat',
    split: {
      panes: [
        { id: 'org-chat', status: 'filled', scope: 'organization', conversationId: 'org-chat' },
        { id: 'work-side', status: 'filled', scope: 'workplace', conversationId: 'work-side' },
      ],
      pinnedPrimary: null,
      siderScope: 'organization',
      focusedPane: 'work-side',
    },
  };

  it('restores the last route, pane order, sidebar board, and focused pane after restart', () => {
    const storage = makeStorage();
    saveStartupSession(splitSession, storage);
    const saved = consumeStartupSession('/', storage)!;
    expect(reconcileStartupSession(saved, new Set(['work-primary', 'work-side']), new Set(['org-chat']), true)).toEqual(
      splitSession
    );
    expect(consumeStartupSession('/guid', storage)).toBeNull();
  });

  it('keeps the valid primary chat and drops missing or archived side chats', () => {
    const restored = reconcileStartupSession(splitSession, new Set(['work-primary']), new Set(['org-chat']), true);
    expect(restored.route).toBe(splitSession.route);
    expect(restored.split.panes.map(({ conversationId }) => conversationId)).toEqual(['org-chat']);
    expect(restored.split.focusedPane).toBe('primary');
  });

  it('promotes the first surviving chat when the primary disappears', () => {
    const restored = reconcileStartupSession(splitSession, new Set(['work-side']), new Set(['org-chat']), true);
    expect(restored).toMatchObject({ route: '/organization', orgView: 'chat', orgConversationId: 'org-chat' });
    expect(restored.split.panes.map(({ conversationId }) => conversationId)).toEqual(['work-side']);
    expect(restored.split.focusedPane).toBe('work-side');
  });

  it('opens the default route when every saved conversation disappeared', () => {
    const restored = reconcileStartupSession(splitSession, new Set(), new Set(), true);
    expect(restored.route).toBe('/guid');
    expect(restored.split.panes).toEqual([]);
  });

  it('promotes a side chat when the displayed pinned primary disappears on New chat', () => {
    const restored = reconcileStartupSession(
      {
        ...splitSession,
        route: '/guid',
        split: { ...splitSession.split, pinnedPrimary: { scope: 'workplace', conversationId: 'removed-pin' } },
      },
      new Set(['work-side']),
      new Set(),
      true
    );
    expect(restored.route).toBe('/conversation/work-side');
    expect(restored.split).toMatchObject({ panes: [], pinnedPrimary: null, focusedPane: null });
  });

  it('preserves the selected Root CEO chat and Organization view on restart', () => {
    const storage = makeStorage();
    saveStartupSession(
      { ...splitSession, route: '/organization', orgView: 'chat', orgConversationId: 'root-ceo' },
      storage
    );
    const saved = consumeStartupSession('/guid', storage)!;
    expect(
      reconcileStartupSession(saved, new Set(['work-side']), new Set(['root-ceo', 'org-chat']), true)
    ).toMatchObject({
      route: '/organization',
      orgView: 'chat',
      orgConversationId: 'root-ceo',
    });
  });
});

describe('authenticated startup routing', () => {
  beforeEach(() => {
    localStorage.clear();
    resetLastRouteRestoreForTests();
    resetSplitPanesForTest();
    mocks.list.mockReset();
    mocks.getFullBundle.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    mocks.org.isHydrated = true;
  });

  function renderAtRoot() {
    function Layout() {
      const { pathname } = useLocation();
      return (
        <>
          <output>{pathname}</output>
          <Outlet />
        </>
      );
    }
    return render(
      <React.StrictMode>
        <MemoryRouter initialEntries={['/']}>
          <PanelRoute layout={<Layout />} />
        </MemoryRouter>
      </React.StrictMode>
    );
  }

  const session: StartupSession = {
    route: '/conversation/primary-chat',
    split: {
      panes: [{ id: 'side-chat', conversationId: 'side-chat', status: 'filled', scope: 'workplace' }],
      pinnedPrimary: null,
      siderScope: null,
      focusedPane: 'side-chat',
    },
  };

  it('opens the validated chat and split pane before mounting the default page', async () => {
    saveStartupSession(session);
    const page = { items: [{ id: 'primary-chat' }, { id: 'side-chat' }], has_more: false };
    let finishValidation!: (value: typeof page) => void;
    mocks.list.mockReturnValue(
      new Promise<typeof page>((resolve) => {
        finishValidation = resolve;
      })
    );
    renderAtRoot();
    expect(await screen.findByText('Loading session')).toBeTruthy();
    expect(screen.queryByText('guid')).toBeNull();
    finishValidation(page);
    expect(await screen.findByText('/conversation/primary-chat')).toBeTruthy();
    expect(getSplitSession()).toMatchObject(session.split);
  });

  it('opens New chat without reading the conversation list when no session was saved', async () => {
    renderAtRoot();
    expect(await screen.findByText('guid')).toBeTruthy();
    expect(mocks.list).not.toHaveBeenCalled();
    expect(getSplitSession().panes).toEqual([]);
  });

  it('saves pane changes immediately for the next startup', async () => {
    renderAtRoot();
    await screen.findByText('guid');
    openSplitPane({ conversationId: 'side-chat' });
    setFocusedSplitPane('side-chat');
    expect(readStartupSession()).toMatchObject({
      route: '/guid',
      split: { panes: [{ conversationId: 'side-chat' }], focusedPane: 'side-chat' },
    });
  });

  it('preserves the previous snapshot if conversation validation is temporarily unavailable', async () => {
    saveStartupSession(session);
    mocks.list.mockRejectedValue(new Error('Backend unavailable'));
    renderAtRoot();
    await screen.findByText('guid');
    expect(readStartupSession()).toMatchObject({ route: session.route, split: session.split });
  });

  it('opens New chat after validation stalls and ignores a late conversation response', async () => {
    vi.useFakeTimers();
    saveStartupSession(session);
    let finishValidation!: (page: { items: { id: string }[]; has_more: boolean }) => void;
    mocks.list.mockReturnValue(
      new Promise((resolve) => {
        finishValidation = resolve;
      })
    );
    renderAtRoot();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await act(async () => finishValidation({ items: [{ id: 'primary-chat' }, { id: 'side-chat' }], has_more: false }));
    vi.useRealTimers();
    expect(await screen.findByText('guid')).toBeTruthy();
    expect(readStartupSession()).toMatchObject({ route: session.route, split: session.split });
    expect(getSplitSession().panes).toEqual([]);
  });

  it('opens New chat without discarding the Organization session when hydration stalls', async () => {
    vi.useFakeTimers();
    mocks.org.isHydrated = false;
    saveStartupSession({ ...session, route: '/organization', orgView: 'chat', orgConversationId: 'org-chat' });
    renderAtRoot();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    vi.useRealTimers();
    expect(await screen.findByText('guid')).toBeTruthy();
    expect(readStartupSession()).toMatchObject({ route: '/organization', orgConversationId: 'org-chat' });
  });

  it('keeps the saved Organization chat when hydration supplies no data and storage is unavailable', async () => {
    const orgSession: StartupSession = {
      route: '/organization',
      orgView: 'chat',
      orgConversationId: 'missing-org-chat',
      split: { panes: [], pinnedPrimary: null, siderScope: null, focusedPane: null },
    };
    saveStartupSession(orgSession);
    mocks.getFullBundle.mockResolvedValue(null);
    renderAtRoot();
    await screen.findByText('guid');
    expect(readStartupSession()).toEqual(orgSession);
  });

  it('discards a saved Organization chat when storage confirms it was removed', async () => {
    saveStartupSession({
      route: '/organization',
      orgView: 'chat',
      orgConversationId: 'deleted-org-chat',
      split: { panes: [], pinnedPrimary: null, siderScope: null, focusedPane: null },
    });
    mocks.getFullBundle.mockResolvedValue({ conversations: [] });
    renderAtRoot();
    await screen.findByText('guid');
    expect(readStartupSession()).toMatchObject({ route: '/guid' });
  });
});
