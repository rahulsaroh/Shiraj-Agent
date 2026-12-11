/**
 * Organization Command Center – live-app end-to-end verification.
 *
 * Exercises the real Electron app, SQLite persistence (org_goals, org_milestones,
 * org_tasks, org_task_events), Command Center UI tabs, and reload persistence.
 */
import { test, expect } from '../fixtures';
import { createErrorCollector, waitForSettle } from '../helpers';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

test('Organization shell commands can be allowed once or rejected from the app', async ({
  electronApp,
  page,
}, testInfo) => {
  const workspace = testInfo.outputPath('workspace');
  await mkdir(workspace, { recursive: true });
  await waitForSettle(page);
  await electronApp.evaluate(({ dialog }, target) => {
    const showOpenDialog = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = showOpenDialog;
      return { canceled: false, filePaths: [target] };
    };
  }, workspace);
  const root = await page.evaluate(() => window.electronAPI?.orgPickMasterRoot?.());
  expect(root).toMatchObject({ success: true });

  const session = await page.evaluate(async (deptWorkspacePath) => {
    return (await window.electronAPI?.orgGetSessionMcpServer?.({
      role: 'project_head',
      deptWorkspacePath,
      approvalPolicy: 'auto_edit',
    })) as { transport: { env: Record<string, string> } } | undefined;
  }, workspace);
  if (!session) throw new Error('Organization MCP server was unavailable');
  const { AIONUI_ORG_BRIDGE_PORT: port, AIONUI_ORG_BRIDGE_TOKEN: token } = session.transport.env;

  const runShell = async (command: string) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/org-tool`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        tool: 'run_shell',
        args: { command },
        role: 'project_head',
        projectFolder: workspace,
        approvalPolicy: 'auto_edit',
      }),
      signal: AbortSignal.timeout(20000),
    });
    return response.json();
  };

  const dialog = page.getByRole('dialog', { name: 'Command Execution Permission' });
  const allowed = runShell('echo approved-shell');
  await expect(dialog.getByText('echo approved-shell', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Allow Once' }).click();
  await expect(allowed).resolves.toMatchObject({
    success: true,
    result: { stdout: expect.stringContaining('approved-shell') },
  });

  const rejected = runShell('echo rejected-shell');
  await expect(dialog.getByText('echo rejected-shell', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Reject Once' }).click();
  await expect(rejected).resolves.toMatchObject({
    success: false,
    error: expect.stringContaining('Command requires approval'),
  });
});

test.describe('Organization Command Center', () => {
  test('creates goal, tasks, verifies daily/weekly counts, and persists across reload', async ({ page }) => {
    const collector = createErrorCollector(page);
    await waitForSettle(page);

    // Verify IPC bridge methods are wired in the live Electron preload
    const hasOrgTasksApi = await page.evaluate(() => {
      const api = (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI;
      return Boolean(
        api &&
        typeof api.orgTasksCreate === 'function' &&
        typeof api.orgTasksList === 'function' &&
        typeof api.orgTasksGetReport === 'function' &&
        typeof api.orgGoalsCreate === 'function' &&
        typeof api.orgGoalsList === 'function'
      );
    });
    expect(hasOrgTasksApi).toBe(true);

    // Create a goal, milestone, and tasks through the real Electron IPC -> SQLite -> UI
    const seedResult = await page.evaluate(async () => {
      const api = (window as unknown as { electronAPI: Record<string, (...args: unknown[]) => Promise<any>> })
        .electronAPI;

      const goal = await api.orgGoalsCreate({
        name: 'Weekly Video Launch',
        outcome: 'Publish weekly product video',
      });
      const milestone = await api.orgMilestonesCreate({
        goalId: goal.id,
        title: 'Script & Recording Complete',
      });

      const completedTask = await api.orgTasksCreate({
        title: 'Finalize script',
        goalId: goal.id,
        milestoneId: milestone.id,
        priority: 'high',
        status: 'in_progress',
      });
      await api.orgTasksUpdate({
        id: completedTask.id,
        status: 'completed',
      });

      const blockedTask = await api.orgTasksCreate({
        title: 'Export final render',
        goalId: goal.id,
        priority: 'urgent',
        status: 'blocked',
        blockerReason: 'Waiting on B-roll assets',
      });

      const reviewTask = await api.orgTasksCreate({
        title: 'Review thumbnail design',
        goalId: goal.id,
        priority: 'normal',
        status: 'ready_for_review',
      });

      const todayReport = await api.orgTasksGetReport({ period: 'today' });
      const weekReport = await api.orgTasksGetReport({ period: 'week' });

      return {
        goalId: goal.id,
        completedTaskId: completedTask.id,
        blockedTaskId: blockedTask.id,
        reviewTaskId: reviewTask.id,
        todayReport,
        weekReport,
      };
    });

    expect(seedResult.todayReport.completedInPeriod).toBeGreaterThanOrEqual(1);
    expect(seedResult.weekReport.completedInPeriod).toBeGreaterThanOrEqual(1);
    expect(seedResult.todayReport.currentlyBlocked).toBeGreaterThanOrEqual(1);
    expect(seedResult.todayReport.needsReviewCount).toBeGreaterThanOrEqual(1);

    // Navigate to Organization Command Center UI
    await page.evaluate(() => {
      window.location.hash = '#/organization';
    });
    await waitForSettle(page);

    // Dismiss master root modal if present
    const workspaceDialog = page.getByRole('dialog', { name: 'Organization Master Workspace Folder' });
    if (await workspaceDialog.isVisible()) {
      await workspaceDialog.getByRole('button', { name: /^(Skip for now|Cancel)$/ }).click();
    }

    // Open Command Center from sidebar or toolbar
    const cmdCenterBtn = page.getByText('Command Center').first();
    if (await cmdCenterBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await cmdCenterBtn.click();
      await waitForSettle(page);
    }

    // Reload window and verify SQLite persistence
    await page.reload();
    await waitForSettle(page);

    const afterReload = await page.evaluate(async (ids) => {
      const api = (window as unknown as { electronAPI: Record<string, (...args: unknown[]) => Promise<any>> })
        .electronAPI;
      const goals = await api.orgGoalsList();
      const tasksRes = await api.orgTasksList({ limit: 100 });
      const events = await api.orgTasksGetEvents(ids.completedTaskId);
      return {
        hasGoal: goals.some((g: { id: string }) => g.id === ids.goalId),
        taskCount: tasksRes.total,
        hasCompleted: tasksRes.tasks.some(
          (t: { id: string; status: string }) => t.id === ids.completedTaskId && t.status === 'completed'
        ),
        hasBlocked: tasksRes.tasks.some(
          (t: { id: string; status: string }) => t.id === ids.blockedTaskId && t.status === 'blocked'
        ),
        hasReview: tasksRes.tasks.some(
          (t: { id: string; status: string }) => t.id === ids.reviewTaskId && t.status === 'ready_for_review'
        ),
        eventTypes: events.map((e: { type: string }) => e.type),
      };
    }, seedResult);

    expect(afterReload.hasGoal).toBe(true);
    expect(afterReload.taskCount).toBeGreaterThanOrEqual(3);
    expect(afterReload.hasCompleted).toBe(true);
    expect(afterReload.hasBlocked).toBe(true);
    expect(afterReload.hasReview).toBe(true);
    expect(afterReload.eventTypes).toContain('completed');

    expect(collector.critical()).toHaveLength(0);
  });
});

test('Electron main completes background work after its last window is destroyed', async ({ electronApp, page }) => {
  await waitForSettle(page);
  const connected = await electronApp.evaluate(async () => {
    const port = (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort;
    if (!port) throw new Error('AionCore port is unavailable');
    const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('AionCore health request failed');
    return new Promise<boolean>((resolve) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const timer = setTimeout(() => {
        socket.close();
        resolve(false);
      }, 5000);
      socket.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          socket.close();
          resolve(true);
        },
        { once: true }
      );
      socket.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          resolve(false);
        },
        { once: true }
      );
    });
  });
  expect(connected).toBe(true);
  const remainingWindows = await electronApp.evaluate(async ({ BrowserWindow }) => {
    const backgroundWork = new Promise<number>((resolve) => {
      setTimeout(() => resolve(BrowserWindow.getAllWindows().length), 250);
    });
    for (const window of BrowserWindow.getAllWindows()) window.destroy();
    return backgroundWork;
  });
  expect(remainingWindows).toBe(0);
  await expect(electronApp.evaluate(() => process.pid)).resolves.toBeGreaterThan(0);
});

test.describe('Legacy Organization profile', () => {
  test.use({ useIsolatedUserData: true });

  test('finishes an Organization directive after the requesting window is destroyed', async ({
    electronApp,
    page,
  }, testInfo) => {
    const workspace = testInfo.outputPath('background-workspace');
    await mkdir(workspace, { recursive: true });
    await electronApp.evaluate(({ dialog }, directory) => {
      const original = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => {
        dialog.showOpenDialog = original;
        return { canceled: false, filePaths: [directory] };
      };
    }, workspace);
    const seeded = await page.evaluate(async (directory) => {
      const api = window.electronAPI;
      if (!(await api?.orgPickMasterRoot?.())?.success) return false;
      return api.orgSaveFullBundle?.({
        hierarchy: { rootCeo: { id: 'root-ceo', name: 'Test Organization' }, departments: [], lastUpdated: 1 },
        projects: [
          {
            id: 'background-project',
            name: 'Background project',
            departmentId: 'department',
            workspacePath: directory,
            leadAssistantId: 'test-assistant',
            status: 'active',
            teamIds: [],
          },
        ],
        members: [],
        cronJobs: [],
        conversations: [],
      });
    }, workspace);
    expect(seeded).toBe(true);

    await electronApp.evaluate(() => {
      const state = globalThis as typeof globalThis & {
        backgroundFixture?: { deliveries: number; finish: () => void };
      };
      const originalFetch = globalThis.fetch;
      const originalSocket = globalThis.WebSocket;
      const socket = Object.assign(new EventTarget(), { close: () => {} });
      const emit = (payload: object) =>
        socket.dispatchEvent(
          new MessageEvent('message', {
            data: JSON.stringify({
              event: 'message.stream',
              data: { ...payload, conversation_id: 'background-conversation' },
            }),
          })
        );
      const fixture = {
        deliveries: 0,
        finish: () => {
          globalThis.fetch = originalFetch;
          globalThis.WebSocket = originalSocket;
          emit({ type: 'text', msg_id: 'answer', data: 'Completed while the window was closed' });
          emit({ type: 'finish' });
        },
      };
      state.backgroundFixture = fixture;
      globalThis.fetch = async (input, init) => {
        const pathname = typeof input === 'string' ? new URL(input).pathname : '';
        if (init?.method === 'POST' && pathname === '/api/conversations') {
          return Response.json({ data: { id: 'background-conversation' } });
        }
        if (init?.method === 'POST' && pathname === '/api/conversations/background-conversation/messages') {
          fixture.deliveries += 1;
          return Response.json({ data: { turn_id: 'background-turn' } });
        }
        return originalFetch(input, init);
      };
      globalThis.WebSocket = function () {
        queueMicrotask(() => socket.dispatchEvent(new Event('open')));
        return socket;
      } as unknown as typeof WebSocket;
    });
    await page.evaluate(() => {
      const api = window.electronAPI as unknown as {
        orgRunDirective: (request: object) => Promise<unknown>;
      };
      void api
        .orgRunDirective({
          fromNodeId: 'root-ceo',
          toNodeId: 'background-project',
          projectId: 'background-project',
          directive: 'Return the fixture result',
          depth: 0,
          idempotencyKey: 'windowless-fixture',
        })
        .catch(() => {});
    });
    await expect
      .poll(() =>
        electronApp.evaluate(
          () =>
            (globalThis as typeof globalThis & { backgroundFixture?: { deliveries: number } }).backgroundFixture
              ?.deliveries
        )
      )
      .toBe(1);
    await electronApp.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) window.destroy();
    });
    const count = await electronApp.evaluate(({ BrowserWindow }) => {
      (globalThis as typeof globalThis & { backgroundFixture?: { finish: () => void } }).backgroundFixture?.finish();
      return BrowserWindow.getAllWindows().length;
    });
    expect(count).toBe(0);
    const userData = await electronApp.evaluate(({ app }) => app.getPath('userData'));
    const db = new DatabaseSync(join(userData, 'shiraj agent', 'aionui.db'), { readOnly: true });
    try {
      const run = db.prepare('SELECT status FROM org_run_state WHERE run_id = ?');
      await expect.poll(() => run.get('run-windowless-fixture')).toMatchObject({ status: 'completed' });
    } finally {
      db.close();
    }

    const windowOpened = electronApp.waitForEvent('window');
    await electronApp.evaluate(({ app }) => {
      app.emit('activate');
    });
    const newPage = await windowOpened;
    await newPage.waitForLoadState('domcontentloaded');
    await expect
      .poll(() =>
        newPage.evaluate(async () => {
          const api = window.electronAPI as unknown as {
            orgResumeRun: (request: { runId: string }) => Promise<unknown>;
          };
          return api.orgResumeRun({ runId: 'run-windowless-fixture' });
        })
      )
      .toMatchObject({
        ok: true,
        data: { status: 'completed', summary: 'Completed while the window was closed' },
      });
  });

  for (const populated of [false, true])
    test(`imports legacy browser state when Organization opens (populated: ${populated})`, async ({ page }) => {
      const importWarnings: string[] = [];
      page.on('console', (message) => {
        if (message.text().includes('Legacy SQLite import deferred')) importWarnings.push(message.text());
      });
      const bundle = {
        hierarchy: {
          rootCeo: {
            id: 'root-ceo',
            name: 'Migration fixture CEO',
            parentId: null,
            ceoAgent: {
              id: 'agent-root-ceo',
              canonicalAgentId: 'canonical-root-ceo',
              name: 'Migration fixture CEO',
              role: 'ceo',
              assignedTeamIds: [],
              status: 'idle',
              lastActiveAt: null,
            },
            status: 'idle',
            lastActiveAt: null,
          },
          departments: [],
          lastUpdated: 1,
        },
        projects: [
          { id: 'shared-project', name: 'Legacy duplicate', departmentId: 'department', status: 'active', teamIds: [] },
          { id: 'legacy-only', name: 'Legacy project', departmentId: 'department', status: 'active', teamIds: [] },
        ],
        members: [],
        cronJobs: [],
        conversations: [],
      };
      if (populated) {
        const seeded = await page.evaluate(
          (legacy) =>
            window.electronAPI?.orgSaveFullBundle?.({
              ...legacy,
              projects: [{ ...legacy.projects[0], name: 'Current SQLite project' }],
            }),
          bundle
        );
        expect(seeded).toBe(true);
      }
      await page.evaluate((legacy) => {
        localStorage.setItem('aionui:org-storage-version', '9');
        localStorage.setItem('aionui:org-hierarchy', JSON.stringify(legacy.hierarchy));
        localStorage.setItem('aionui:org-projects', JSON.stringify(legacy.projects));
        localStorage.setItem('aionui:org-members', JSON.stringify(legacy.members));
        localStorage.setItem('aionui:org-cron-jobs', JSON.stringify(legacy.cronJobs));
        localStorage.setItem('aionui:org-conversations', JSON.stringify(legacy.conversations));
      }, bundle);
      await page.reload();
      await page.evaluate(() => {
        window.location.hash = '#/organization';
      });
      await expect
        .poll(() => page.evaluate(() => window.electronAPI?.orgGetFullBundle?.()), {
          timeout: 15_000,
        })
        .toMatchObject({
          hierarchy: { rootCeo: { name: 'Migration fixture CEO' } },
          projects: expect.arrayContaining([
            expect.objectContaining({ id: 'legacy-only', name: 'Legacy project' }),
            expect.objectContaining({
              id: 'shared-project',
              name: populated ? 'Current SQLite project' : 'Legacy duplicate',
            }),
          ]),
        })
        .catch((error: unknown) => {
          throw new Error(`Legacy import failed at ${page.url()}\n${importWarnings.join('\n')}`, { cause: error });
        });

      const retry = await page.evaluate(async (legacy) => {
        const api = window.electronAPI as unknown as {
          orgExportLocalStorage: (params: { bundle: unknown }) => Promise<{ ok: boolean; error?: string }>;
        };
        return api.orgExportLocalStorage({ bundle: legacy });
      }, bundle);
      expect(retry).toMatchObject({ ok: true });
    });
});
