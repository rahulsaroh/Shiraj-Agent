/**
 * Phase W3: real-world stress fixtures.
 *
 * Captures deterministic (seeded) dense data in Dark / Light / Warm at
 * 1280 and 1920 px, sidebars 200/360 px, plus locale fixtures at the
 * smallest supported window (app minimum 400×600; 960×600 narrow probe)
 * and one custom CSS theme — the extension-theme arm of the matrix.
 *
 * Evidence lands beside the V0/V8 matrix under
 * `docs/design/screenshots/baseline/<theme>/<width>-sidebar<n>/stress/`.
 * The sidebar frame-time probe is recorded in test annotations and
 * asserted against a jank budget so scroll smoothness cannot silently
 * regress. Axe runs on the dense canvas and the custom theme.
 *
 * Run via `bun scripts/design/capture.ts` (sets DESIGN_CAPTURE_DIR).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expect, test, type Page } from '../../fixtures';
import { blockingViolations, runAxe, summarizeViolationNodes } from '../../helpers/axe';
import { buildDenseOrgFixture, buildDenseWorkplacePlan, MIN_WINDOW } from './fixtures/denseOrgFixture';
import { injectOrgFixture, injectWorkplaceFixture, measureSidebarScroll } from './fixtures/injectFixtures';

const outputDir = process.env.DESIGN_CAPTURE_DIR;
const THEMES = ['dark', 'light', 'notebook'] as const;
const SIDEBARS = [200, 360] as const;
/** Smallest supported window is the app minimum (400×600); 960×600 is the narrow probe. */
const NARROW = { width: 960, height: 600 } as const;
const LOCALES = ['de-DE', 'ja-JP', 'fa-IR'] as const;
const LOCALES_DIR = join(process.cwd(), 'packages/desktop/src/renderer/services/i18n/locales');

test.skip(!outputDir, 'Run scripts/design/capture.ts to collect the stress baseline');
test.use({ useIsolatedUserData: true });

async function navigate(page: Page, route: string): Promise<void> {
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, route);
  await expect.poll(() => new URL(page.url()).hash).toBe(route);
  await page.waitForTimeout(800);
}

async function dismissOnboarding(page: Page): Promise<void> {
  const skip = page.getByRole('button', { name: /skip setup/i }).first();
  if (await skip.isVisible().catch(() => false)) await skip.click().catch(() => undefined);
}

async function waitBackend(page: Page): Promise<void> {
  await page.waitForFunction(
    () => typeof (window as unknown as { __backendPort?: number }).__backendPort !== 'undefined',
    undefined,
    { timeout: 30_000 }
  );
}

/**
 * Apply a built-in theme the same way settings cards do (then assert the
 * `data-theme-id` landed) — config lives in the backend KV
 * (`/api/settings/client`), not localStorage, so no reload is needed.
 */
async function applyTheme(page: Page, theme: string): Promise<void> {
  await navigate(page, '#/settings/appearance');
  await page.getByTestId(`theme-card-${theme}`).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-id', theme);
  await page.waitForTimeout(500);
}

/**
 * Open the CEO chat in split mode so the sticky canvas mounts — without it
 * `#/organization` renders the chat header only and the dense graph never
 * appears (same path as `visual-regression.e2e.ts`).
 */
async function openCeoSplitCanvas(page: Page): Promise<void> {
  const clicked = await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => /skip for now/i.test(b.textContent ?? ''));
    if (!btn) return false;
    (btn as HTMLButtonElement).click();
    return true;
  });
  if (clicked) await page.waitForTimeout(600);

  const canvasText = page.getByText('2D Org Command Center', { exact: true });
  if (await canvasText.isVisible({ timeout: 2000 }).catch(() => false)) return;
  const clickedCeo = await page.evaluate(() => {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>('button, [role="button"]')).filter((el) => {
      const label = (el.getAttribute('aria-label') ?? '').trim();
      const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ');
      return label === 'Talk to Root CEO' || text === 'Talk to Root CEO';
    });
    const visible = candidates.find((el) => Boolean(el.offsetParent)) ?? candidates[0];
    if (!visible) return false;
    visible.scrollIntoView({ block: 'center', inline: 'center' });
    visible.click();
    visible.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    return true;
  });
  expect(clickedCeo, 'Talk to Root CEO button present').toBe(true);
  await expect(page.getByPlaceholder(/tell your root ceo/i)).toBeVisible({ timeout: 8000 });
  if (await canvasText.isVisible({ timeout: 2000 }).catch(() => false)) return;
  const clickedSplit = await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(
      (b) => (b.getAttribute('aria-label') ?? '').trim() === 'Open 2D Canvas side by side'
    ) as HTMLButtonElement | undefined;
    if (!btn) return false;
    btn.scrollIntoView({ block: 'center', inline: 'center' });
    btn.click();
    return true;
  });
  expect(clickedSplit, 'split-canvas toggle present').toBe(true);
  await expect(canvasText).toBeVisible({ timeout: 8000 });
}

/** Frame the dense canvas deterministically (fit marker via transform). */
async function frameCanvas(page: Page): Promise<void> {
  await page.evaluate(() => {
    const el = document.querySelector('.react-flow__viewport') as HTMLElement | null;
    if (el) el.style.transform = 'translate(0px, 0px) scale(0.35)';
  });
  await page.waitForTimeout(400);
}

/** Remove timing-dependent UI (theme toasts, focus rings) before capture. */
async function normalizeTransientUi(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.querySelectorAll('.arco-message').forEach((el) => el.remove());
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
}

async function shoot(
  page: Page,
  theme: string,
  width: number | string,
  sidebar: number | string,
  screen: string
): Promise<void> {
  if (!outputDir) throw new Error('Missing DESIGN_CAPTURE_DIR');
  await page.screenshot({
    path: join(outputDir, theme, `${width}-sidebar${sidebar}`, 'stress', screen),
    animations: 'disabled',
    caret: 'hide',
    scale: 'css',
  });
}

async function noHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow, 'horizontal overflow px').toBeLessThanOrEqual(1);
}

async function expectSplitChatWithinPane(page: Page): Promise<void> {
  const pane = page.getByTestId('org-chat-pane');
  const composer = pane.getByPlaceholder(/tell your root ceo/i);
  await expect(composer).toBeVisible();
  const paneBounds = await pane.boundingBox();
  const composerBounds = await composer.boundingBox();
  if (!paneBounds || !composerBounds) throw new Error('Split chat or its composer is missing');
  expect(composerBounds.x).toBeGreaterThanOrEqual(paneBounds.x);
  expect(composerBounds.x + composerBounds.width).toBeLessThanOrEqual(paneBounds.x + paneBounds.width + 1);
}

/** Load + switch to a locale bundle via the test-only `__i18n` seam. */
async function switchLanguage(page: Page, language: string): Promise<void> {
  const bundle =
    language === 'en-US'
      ? null
      : (() => {
          const merged: Record<string, unknown> = {};
          for (const file of readdirSync(join(LOCALES_DIR, language)).filter((f) => f.endsWith('.json'))) {
            merged[basename(file, '.json')] = JSON.parse(readFileSync(join(LOCALES_DIR, language, file), 'utf8'));
          }
          return merged;
        })();
  await page.evaluate(
    async ({ lng, b }) => {
      const w = window as unknown as {
        __i18n?: {
          addResourceBundle: (lng: string, ns: string, res: unknown, deep?: boolean, overwrite?: boolean) => void;
          changeLanguage: (lng: string) => Promise<unknown>;
          options: { supportedLngs?: string[] | false };
        };
      };
      if (!w.__i18n) throw new Error('window.__i18n missing — test seam not active');
      const supported = w.__i18n.options.supportedLngs;
      if (supported && !supported.includes(lng)) supported.push(lng);
      if (b) w.__i18n.addResourceBundle(lng, 'translation', b, true, true);
      await w.__i18n.changeLanguage(lng);
    },
    { lng: language, b: bundle }
  );
  await page.waitForTimeout(800);
}

test.describe('Phase W3 stress fixtures', () => {
  test.setTimeout(600_000);

  for (const theme of THEMES) {
    for (const sidebar of SIDEBARS) {
      test(`dense org ${theme} sidebar${sidebar}`, async ({ page }, testInfo) => {
        const fixture = buildDenseOrgFixture();
        testInfo.annotations.push({
          type: 'dense-org',
          description: `${fixture.departmentCount} depts, ${fixture.teamCount} teams, ${fixture.memberCount} members, ${fixture.projectCount} projects`,
        });

        await page.setViewportSize({ width: 1280, height: 900 });
        await dismissOnboarding(page);
        await page.evaluate((width) => localStorage.setItem('sider-width-px', String(width)), sidebar);
        await injectOrgFixture(page, {
          hierarchyJson: fixture.hierarchy,
          projectsJson: fixture.projects,
          conversationsJson: fixture.conversations,
          selectedConversationId: fixture.chatConversationId,
        });
        await applyTheme(page, theme);
        await dismissOnboarding(page);

        await navigate(page, '#/organization');
        await openCeoSplitCanvas(page);
        await frameCanvas(page);
        const sider = page.locator('.layout-sider');
        await expect(sider).toHaveCSS('width', `${sidebar}px`);
        await expectSplitChatWithinPane(page);
        await normalizeTransientUi(page);
        await shoot(page, theme, 1280, sidebar, 'dense-org-canvas.png');
        await noHorizontalOverflow(page);
        await page.setViewportSize({ width: 1920, height: 900 });
        await frameCanvas(page);
        await expect(sider).toHaveCSS('width', `${sidebar}px`);
        await expectSplitChatWithinPane(page);
        await noHorizontalOverflow(page);
        await shoot(page, theme, 1920, sidebar, 'dense-org-canvas.png');
        await page.setViewportSize({ width: 1280, height: 900 });

        const violations = await runAxe(page);
        const blocking = blockingViolations(violations);
        await testInfo.attach(`${theme}-sidebar${sidebar} dense-org axe violations`, {
          body: summarizeViolationNodes(violations, 10) || '(none)',
          contentType: 'text/plain',
        });
        // Compare the SET of rule ids (deduplicated) against the app's existing
        // axe-views baseline, which already carries color-contrast + landmark
        // serious/critical findings on every theme. Dense org must not introduce
        // a NEW rule type beyond the baseline set; individual violation counts
        // scale with element count and are not themselves a regression signal.
        const baselineRuleIds = new Set(['color-contrast']);
        const blockingRuleIds = new Set(blocking.map((v) => v.id));
        const newRuleIds = [...blockingRuleIds].filter((id) => !baselineRuleIds.has(id));
        expect(
          newRuleIds,
          `dense org axe rule set stays within baseline ${Array.from(baselineRuleIds).join(', ')}`
        ).toEqual([]);
      });
    }
  }

  for (const theme of THEMES) {
    test(`dense workplace + chat content ${theme}`, async ({ page }, testInfo) => {
      const plan = buildDenseWorkplacePlan();
      const org = buildDenseOrgFixture();

      await page.setViewportSize({ width: 1920, height: 900 });
      await dismissOnboarding(page);
      await page.evaluate(() => localStorage.setItem('sider-width-px', '360'));
      await injectOrgFixture(page, {
        hierarchyJson: org.hierarchy,
        projectsJson: org.projects,
        conversationsJson: org.conversations,
        selectedConversationId: org.chatConversationId,
      });
      await applyTheme(page, theme);
      await dismissOnboarding(page);

      const ids = await injectWorkplaceFixture(page, plan.createBodies, plan.archiveIndices);
      expect(ids).toHaveLength(plan.count);
      testInfo.annotations.push({ type: 'workplace', description: `${ids.length} conversations seeded` });

      await page.reload();
      await waitBackend(page);
      await navigate(page, '#/guid');
      await expect(page.getByText('Stress conversation').first()).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('.layout-sider')).toHaveCSS('width', '360px');
      await shoot(page, theme, 1920, 360, 'dense-workplace-sidebar.png');

      const probe = await measureSidebarScroll(page);
      testInfo.annotations.push({ type: 'scroll-probe', description: JSON.stringify(probe) });
      expect(probe.meanMs, 'mean frame time ms').toBeLessThan(50);
      expect(probe.jank, 'jank frames (>50ms)').toBeLessThan(Math.max(1, Math.floor(probe.frames / 4)));

      // Chat content stress via the seeded org chat transcript seam.
      await page.evaluate((id) => {
        localStorage.setItem('sider-width-px', '200');
        localStorage.setItem('aionui:org-selected-conversation', JSON.stringify(id));
      }, org.chatConversationId);
      await page.reload();
      await waitBackend(page);
      await navigate(page, '#/organization');
      await expect(page.locator('.layout-sider')).toHaveCSS('width', '200px');
      await expect(page.getByText(/Paragraph 1 of the stress transcript/).first()).toBeVisible({ timeout: 15_000 });
      await shoot(page, theme, 1920, 200, 'chat-content-stress.png');
    });

    test(`interrupted chat ${theme}`, async ({ page }, testInfo) => {
      const org = buildDenseOrgFixture();
      await page.setViewportSize({ width: 1920, height: 900 });
      await dismissOnboarding(page);
      await applyTheme(page, theme);
      await page.evaluate((id) => {
        localStorage.setItem('sider-width-px', '200');
        localStorage.setItem('aionui:org-selected-conversation', JSON.stringify(id));
      }, org.interruptedConversationId);
      await injectOrgFixture(page, {
        hierarchyJson: org.hierarchy,
        projectsJson: org.projects,
        conversationsJson: org.conversations.filter((chat) => chat.id === org.interruptedConversationId),
        selectedConversationId: org.interruptedConversationId,
      });
      await dismissOnboarding(page);
      await navigate(page, '#/organization');
      const skipWorkspace = page.getByRole('button', { name: 'Skip for now', exact: true });
      if (await skipWorkspace.isVisible()) await skipWorkspace.click();
      await testInfo.attach('interrupted-render', { body: await page.screenshot(), contentType: 'image/png' });
      await expect(page.locator('.layout-sider')).toHaveCSS('width', '200px');
      await expect(page.getByText('Run the long task', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
      await expect(page.locator('.arco-message-content')).toHaveCount(0);
      await shoot(page, theme, 1920, 200, 'chat-interrupted.png');
    });
  }

  for (const locale of LOCALES) {
    test(`locale ${locale} at narrow window`, async ({ page }) => {
      const org = buildDenseOrgFixture();
      await page.setViewportSize({ width: NARROW.width, height: NARROW.height });
      await dismissOnboarding(page);
      await injectOrgFixture(page, {
        hierarchyJson: org.hierarchy,
        projectsJson: org.projects,
        conversationsJson: org.conversations,
        selectedConversationId: org.chatConversationId,
      });
      await switchLanguage(page, locale);
      const { promptExamplesHint } = JSON.parse(readFileSync(join(LOCALES_DIR, locale, 'guid.json'), 'utf8')) as {
        promptExamplesHint: string;
      };

      const attrs = await page.evaluate(() => ({
        dir: document.documentElement.dir,
        lang: document.documentElement.lang,
      }));
      if (locale === 'fa-IR') expect(attrs.dir, 'RTL direction for fa-IR').toBe('rtl');
      else expect(attrs.dir, `LTR direction for ${locale}`).toBe('ltr');
      expect(attrs.lang).toBe(locale);

      for (const theme of THEMES) {
        await applyTheme(page, theme);
        await navigate(page, '#/guid');
        await expect(page.getByTestId('guid-input')).toBeVisible({ timeout: 15_000 });
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(page.getByText(promptExamplesHint, { exact: true })).toBeVisible();
        await noHorizontalOverflow(page);
        await normalizeTransientUi(page);
        await shoot(page, theme, `${NARROW.width}x${NARROW.height}`, 'min', `locale-${locale}-min.png`);
      }
    });
  }

  test('localized organization sidebar keeps translated copy', async ({ page }) => {
    const org = buildDenseOrgFixture();
    await page.setViewportSize({ width: 1280, height: 900 });
    await dismissOnboarding(page);
    await page.evaluate(() => localStorage.setItem('sider-width-px', '360'));
    await injectOrgFixture(page, {
      hierarchyJson: org.hierarchy,
      projectsJson: org.projects,
      conversationsJson: org.conversations,
      selectedConversationId: org.chatConversationId,
    });
    await switchLanguage(page, 'fa-IR');

    await navigate(page, '#/organization');
    const skipWorkspace = page.getByRole('button', { name: 'Skip for now', exact: true });
    if (await skipWorkspace.isVisible()) await skipWorkspace.click();
    const duplicate = page.getByTestId('duplicate-badge').first();
    await expect(duplicate).toBeVisible({ timeout: 15_000 });
    // The badge label must be Persian. A mixed-script string (English word inside
    // a translated sentence) is a translation defect, not a styling one.
    const label = await duplicate.getAttribute('aria-label');
    expect(label).toBeTruthy();
    expect(label).not.toMatch(/Possibly|Duplicate/i);
    expect(label).toMatch(/[؀-ۿ]/);
  });

  test('custom CSS theme + axe', async ({ page }) => {
    const org = buildDenseOrgFixture();
    await page.setViewportSize({ width: 1280, height: 900 });
    await dismissOnboarding(page);
    await page.evaluate(() => localStorage.setItem('sider-width-px', '360'));
    await injectOrgFixture(page, {
      hierarchyJson: org.hierarchy,
      projectsJson: org.projects,
      conversationsJson: org.conversations,
      selectedConversationId: org.chatConversationId,
    });

    // User theme: persisted through the same REST seam the config service
    // uses (`PUT /api/settings/client`), then activated + reloaded.
    await page.evaluate(
      async (customTheme) => {
        const port = (window as unknown as { __backendPort?: number }).__backendPort;
        if (!port) throw new Error('backend port unavailable');
        const base = `http://127.0.0.1:${port}`;
        const getRes = await fetch(`${base}/api/settings/client`);
        const current = (await getRes.json().catch(() => ({}))) as Record<string, unknown>;
        const existing = (current['theme.userThemes'] as unknown[] | undefined) ?? [];
        const putRes = await fetch(`${base}/api/settings/client`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            'theme.userThemes': [...existing, customTheme],
            'theme.activeId': customTheme.id,
          }),
        });
        if (!putRes.ok) throw new Error(`theme persist failed HTTP ${putRes.status}`);
      },
      {
        id: 'w3-stress-theme',
        name: 'W3 Stress Theme',
        appearance: 'light',
        builtin: false,
        created_at: Date.now(),
        updated_at: Date.now(),
        css: '#main-content { --color-text-3: var(--text-secondary); }',
        tokens: {
          light: {
            '--bg-base': '#fdf6ec',
            '--bg-1': '#f7ecd9',
            '--text-primary': '#1d1508',
            '--text-secondary': '#5c4a2f',
            '--primary': '#0b5cad',
          },
        },
      }
    );
    await page.reload();
    await waitBackend(page);

    await navigate(page, '#/guid');
    await expect(page.getByTestId('guid-input')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('html')).toHaveAttribute('data-theme-id', 'w3-stress-theme');
    await expect(page.locator('.layout-sider')).toHaveCSS('width', '360px');
    await shoot(page, 'custom', 1280, 360, 'custom-theme-home.png');
    const violations = await runAxe(page);
    expect(blockingViolations(violations), 'custom theme axe blocking violations').toEqual([]);
  });

  test('canvas empty state (dark 1280 sidebar200)', async ({ page }) => {
    const theme = 'dark';
    await page.setViewportSize({ width: 1280, height: 900 });
    await dismissOnboarding(page);
    // An org with a root CEO but no departments is the empty canvas: the CEO
    // is always present, so departments are what make the canvas non-empty.
    const emptyHierarchy = { ...buildDenseOrgFixture().hierarchy, departments: [] };
    await injectOrgFixture(page, {
      hierarchyJson: emptyHierarchy,
      projectsJson: [],
      conversationsJson: [],
      selectedConversationId: '',
    });
    await applyTheme(page, theme);
    await dismissOnboarding(page);
    await navigate(page, '#/organization');
    await openCeoSplitCanvas(page);
    await frameCanvas(page);
    await expect(page.getByText(/canvas is empty/i).first()).toBeVisible({ timeout: 10_000 });
    await normalizeTransientUi(page);
    await shoot(page, theme, 1280, 200, 'canvas-empty.png');
  });

  test('canvas populated state (dark 1280 sidebar200)', async ({ page }) => {
    const theme = 'dark';
    const fixture = buildDenseOrgFixture();
    await page.setViewportSize({ width: 1280, height: 900 });
    await dismissOnboarding(page);
    await injectOrgFixture(page, {
      hierarchyJson: fixture.hierarchy,
      projectsJson: fixture.projects,
      conversationsJson: fixture.conversations,
      selectedConversationId: fixture.chatConversationId,
    });
    await applyTheme(page, theme);
    await dismissOnboarding(page);
    await navigate(page, '#/organization');
    await openCeoSplitCanvas(page);
    await frameCanvas(page);
    await expect(page.locator('.org-canvas-container .react-flow__node-rootCeo')).toBeVisible({
      timeout: 15_000,
    });
    await normalizeTransientUi(page);
    await shoot(page, theme, 1280, 200, 'canvas-populated.png');
  });

  test('reopening the 2D Canvas restores the last Tree or Network view', async ({ page }) => {
    const fixture = buildDenseOrgFixture();
    await page.setViewportSize({ width: 1920, height: 1080 });
    await dismissOnboarding(page);
    await injectOrgFixture(page, {
      hierarchyJson: {
        ...fixture.hierarchy,
        rootCeo: { ...fixture.hierarchy.rootCeo, workspacePath: process.cwd() },
        departments: fixture.hierarchy.departments.slice(0, 1),
      },
      projectsJson: [],
      conversationsJson: fixture.conversations,
      selectedConversationId: fixture.chatConversationId,
    });
    await navigate(page, '#/organization');
    await openCeoSplitCanvas(page);

    const canvas = page.locator('.org-canvas-container');
    const tree = canvas.locator('.react-flow__node-rootCeo');
    const network = canvas.locator('canvas[data-network-node-count]');
    await expect(tree).toBeVisible();
    await canvas.getByText('Network', { exact: true }).click();
    await expect(network).toBeVisible();

    await page.reload();
    await openCeoSplitCanvas(page);
    await expect(network).toBeVisible();
    await canvas.getByText('Tree', { exact: true }).click();
    await expect(tree).toBeVisible();

    await page.reload();
    await openCeoSplitCanvas(page);
    await expect(tree).toBeVisible();
  });

  test('dense Network overview fits and preserves the viewport when reporting lines change', async ({
    page,
    electronApp,
  }, testInfo) => {
    const fixture = buildDenseOrgFixture();
    const department = fixture.hierarchy.departments[0];
    const [parentTeam, subteam] = department.teams;
    department.teams = [parentTeam];
    parentTeam.subTeams = [subteam];
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await dismissOnboarding(page);
    await injectOrgFixture(page, {
      hierarchyJson: fixture.hierarchy,
      projectsJson: fixture.projects,
      conversationsJson: fixture.conversations,
      selectedConversationId: fixture.chatConversationId,
    });
    await applyTheme(page, 'dark');
    await navigate(page, '#/organization');
    await openCeoSplitCanvas(page);

    const canvas = page.locator('.org-canvas-container');
    const viewport = canvas.locator('.react-flow__viewport');
    const graph = canvas.locator('canvas[data-network-node-count]');
    const earlyRun = { runId: 'before-network-open', entityId: fixture.hierarchy.rootCeo.ceoAgent.id };
    const emitWork = async (payload: {
      runId: string;
      entityId: string;
      status: string;
      departmentId?: string;
      teamId?: string;
    }) =>
      electronApp.evaluate(({ BrowserWindow }, work) => {
        for (const window of BrowserWindow.getAllWindows()) {
          window.webContents.send('org:event', { type: 'org.networkWork', payload: work });
        }
      }, payload);
    const earlyOverlay = canvas.locator('canvas[data-network-activity]');
    const nodeCount = async () => Number(await graph.getAttribute('data-network-node-count'));
    const treeTransform = await viewport.getAttribute('style');
    await emitWork({ ...earlyRun, status: 'working' });
    await canvas.getByText('Network', { exact: true }).click();
    await expect.poll(nodeCount).toBeGreaterThan(1_300);
    await expect(earlyOverlay).toHaveAttribute('data-running-count', '1');
    await emitWork({ ...earlyRun, status: 'idle' });
    await expect(earlyOverlay).toHaveCount(0);
    await expect.poll(async () => viewport.getAttribute('style')).not.toBe(treeTransform);
    await expect
      .poll(async () =>
        graph.evaluate((element: HTMLCanvasElement) => {
          const { width, height } = element;
          const context = element.getContext('2d');
          if (!context) return false;
          const pixels = context.getImageData(0, 0, width, height).data;
          let painted = 0;
          for (let i = 3; i < pixels.length; i += 4) {
            if (pixels[i]) painted++;
          }
          return painted > Number(element.dataset.networkNodeCount);
        })
      )
      .toBe(true);
    await canvas.screenshot({ path: testInfo.outputPath('organization-network-dense.png') });

    const graphBounds = await graph.boundingBox();
    if (!graphBounds) throw new Error('Missing Network canvas');
    const pixelsNearCeo = (offset: number) =>
      graph.evaluate((element: HTMLCanvasElement, offset) => {
        const ctx = element.getContext('2d');
        if (!ctx) return 0;
        const scale = element.width / element.clientWidth;
        const pixels = ctx.getImageData(
          Math.floor(element.width / 2 - 40 * scale),
          Math.floor(element.height / 2 + offset * scale),
          Math.round(80 * scale),
          Math.round(28 * scale)
        ).data;
        let opaque = 0;
        for (let index = 3; index < pixels.length; index += 4) {
          if (pixels[index] === 255) opaque++;
        }
        return opaque;
      }, offset);
    expect(await pixelsNearCeo(15)).toBeLessThan(100);
    const pixelsAboveCeo = () => pixelsNearCeo(-45);
    const beforeHover = await pixelsAboveCeo();
    await page.mouse.move(graphBounds.x + graphBounds.width / 2, graphBounds.y + graphBounds.height / 2);
    await expect.poll(pixelsAboveCeo).toBeGreaterThan(beforeHover + 100);
    await page.mouse.move(graphBounds.x + 5, graphBounds.y + 5);
    await expect.poll(pixelsAboveCeo).toBe(beforeHover);

    const pane = canvas.locator('.react-flow__pane');
    const bounds = await pane.boundingBox();
    if (!bounds) throw new Error('Missing Network viewport');
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    const fitted = await viewport.getAttribute('style');
    await page.mouse.wheel(0, -240);
    await expect.poll(async () => viewport.getAttribute('style')).not.toBe(fitted);
    const measureWheelFrames = () =>
      pane.evaluate(
        (element) =>
          new Promise<number>((resolve) => {
            const frame = element.getBoundingClientRect();
            const intervals: number[] = [];
            let previous = 0;
            const tick = (now: number) => {
              if (previous) intervals.push(now - previous);
              previous = now;
              if (intervals.length >= 36) {
                intervals.sort((a, b) => a - b);
                resolve(intervals[Math.floor(intervals.length * 0.95)]);
                return;
              }
              element.dispatchEvent(
                new WheelEvent('wheel', {
                  bubbles: true,
                  cancelable: true,
                  view: window,
                  clientX: frame.left + frame.width / 2,
                  clientY: frame.top + frame.height / 2,
                  deltaY: intervals.length % 12 < 6 ? -14 : 14,
                })
              );
              requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          })
      );
    const frameP95 = await measureWheelFrames();
    testInfo.annotations.push({ type: 'network-wheel-frame-p95-ms', description: frameP95.toFixed(1) });
    console.log(`Dense Network wheel interaction p95 frame time: ${frameP95.toFixed(1)} ms`);
    expect(frameP95).toBeLessThan(50);
    await canvas.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(viewport).toHaveAttribute('style', fitted ?? '');
    const initialZoom = await viewport.getAttribute('style');
    const overlay = canvas.locator('canvas[data-network-activity]');
    const ceo = { runId: 'test-ceo', entityId: fixture.hierarchy.rootCeo.ceoAgent.id };
    const child = {
      runId: 'test-child',
      entityId: subteam.teamLeadAgent.id,
      departmentId: department.id,
      teamId: subteam.id,
    };
    await emitWork({ ...ceo, status: 'working' });
    await expect(overlay).toHaveAttribute('data-running-count', '1');
    await canvas.screenshot({ path: testInfo.outputPath('network-activity-ceo.png') });
    await emitWork({ ...child, status: 'queued_next' });
    await expect(overlay).toHaveAttribute('data-queued-count', '1');
    await expect(overlay).toHaveAttribute('data-running-count', '1');
    await emitWork({ ...child, status: 'working' });
    await expect(overlay).toHaveAttribute('data-running-count', '2');
    await emitWork({ ...ceo, status: 'idle' });
    await expect(overlay).toHaveAttribute('data-running-count', '1');
    await expect(viewport).toHaveAttribute('style', initialZoom ?? '');
    await canvas.screenshot({ path: testInfo.outputPath('network-activity-delegated.png') });
    await emitWork({ ...child, status: 'idle' });
    await expect(overlay).toHaveCount(0);
    await canvas.screenshot({ path: testInfo.outputPath('network-activity-finished.png') });

    const parallel = fixture.hierarchy.departments.slice(1, 4).map(({ id, teams }, index) => ({
      runId: `test-parallel-${index}`,
      entityId: teams[0].teamLeadAgent.id,
      departmentId: id,
      teamId: teams[0].id,
    }));
    for (const run of [...parallel, child]) await emitWork({ ...run, status: 'working' });
    await expect(overlay).toHaveAttribute('data-running-count', '4');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const workingP95 = await measureWheelFrames();
    console.log(`Dense Network with four working branches p95 frame time: ${workingP95.toFixed(1)} ms`);
    expect(workingP95).toBeLessThan(50);
    await canvas.getByText('Tree', { exact: true }).click();
    await expect(overlay).toHaveCount(0);
    await canvas.getByText('Network', { exact: true }).click();
    await expect(overlay).toHaveAttribute('data-running-count', '4');
    for (const run of [...parallel, child]) await emitWork({ ...run, status: 'idle' });
    await expect(overlay).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const zoomed = await viewport.getAttribute('style');
    await canvas.getByText('Show reporting lines', { exact: true }).click();
    await expect(viewport).toHaveAttribute('style', zoomed ?? '');

    await canvas.getByPlaceholder('Search organization').fill('no matching network entity');
    await expect(graph).toHaveAttribute('data-network-node-count', '0');
    await canvas.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect.poll(nodeCount).toBeGreaterThan(1_300);
    await graph.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.locator('.arco-drawer').last()).toBeVisible();
    await page.keyboard.press('Escape');
    await canvas.getByText('Tree', { exact: true }).click();
    await expect(canvas.locator('.react-flow__node-rootCeo')).toBeVisible();
  });

  test('motion layout-stability pairs (dark 1280 sidebar200)', async ({ page }) => {
    const theme = 'dark';
    await page.setViewportSize({ width: 1280, height: 900 });
    await dismissOnboarding(page);
    await page.evaluate(() => localStorage.setItem('sider-width-px', '360'));
    await page.reload();
    await dismissOnboarding(page);
    await navigate(page, '#/guid');
    await expect(page.getByTestId('guid-input')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.layout-sider')).toHaveCSS('width', '360px');
    await shoot(page, theme, 1280, 360, 'motion-sidebar-before.png');

    await page.evaluate(() => localStorage.setItem('sider-width-px', '200'));
    await page.reload();
    await dismissOnboarding(page);
    await navigate(page, '#/guid');
    await expect(page.getByTestId('guid-input')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.layout-sider')).toHaveCSS('width', '200px');
    await shoot(page, theme, 1280, 200, 'motion-sidebar-after.png');
  });

  test('smallest supported window probe (app minimum)', async ({ page }) => {
    await page.setViewportSize({ width: MIN_WINDOW.width, height: MIN_WINDOW.height });
    await dismissOnboarding(page);
    for (const theme of THEMES) {
      await applyTheme(page, theme);
      await navigate(page, '#/guid');
      await expect(page.getByTestId('guid-input')).toBeVisible({ timeout: 15_000 });
      await noHorizontalOverflow(page);
      await normalizeTransientUi(page);
      await shoot(page, theme, `${MIN_WINDOW.width}x${MIN_WINDOW.height}`, 'min', 'min-window-home.png');
    }
  });
});
