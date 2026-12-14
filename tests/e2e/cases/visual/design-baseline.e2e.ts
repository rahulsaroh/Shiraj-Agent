/* oxlint-disable no-await-in-loop */
import { join } from 'node:path';
import { expect, test, type Page } from '../../fixtures';

const output = process.env.DESIGN_CAPTURE_DIR;
const themes = ['dark', 'light', 'notebook'] as const;
const widths = [1280, 1920] as const;
const sidebarWidths = [200, 360] as const;

async function navigate(page: Page, route: string): Promise<void> {
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, route);
  await expect.poll(() => new URL(page.url()).hash).toBe(route);
}

test.skip(!output, 'Run scripts/design/capture.ts to collect the design baseline');

test.use({ useIsolatedUserData: true });

test.afterEach(async ({ electronApp }) => {
  // Exit the disposable instance before the fixture removes its profile.
  await electronApp.evaluate(({ app }) => app.exit(0)).catch(() => {});
});

test('capture design baseline', async ({ page }) => {
  if (!output) throw new Error('Missing screenshot output directory');
  test.setTimeout(480_000);

  const onboarding = page.getByRole('dialog').filter({ hasText: /skip setup/i });
  const skipSetup = onboarding.getByRole('button', { name: /skip setup/i });
  if (await skipSetup.isVisible()) await skipSetup.click();

  await navigate(page, '#/guid');
  await expect(page.getByTestId('guid-input')).toBeVisible();
  await page.waitForFunction(() => Boolean((window as Window & { __backendPort?: number }).__backendPort));
  const conversationId = await page
    .evaluate(async () => {
      const port = (window as Window & { __backendPort?: number }).__backendPort;
      const response = await fetch(`http://127.0.0.1:${port}/api/conversations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'acp', name: 'Baseline conversation', extra: {} }),
      });
      if (!response.ok) throw new Error(`Conversation seed returned HTTP ${response.status}`);
      const { data } = (await response.json()) as { data?: { id?: string } };
      if (!data?.id) throw new Error('Conversation seed did not return an ID');
      return data.id;
    })
    .catch((error: unknown) => {
      console.error('Conversation seed failed:', error);
      return undefined;
    });
  const teamId = await (async () => {
    await page.getByTestId('team-create-btn').first().click({ timeout: 3000 });
    const modal = page.locator('.team-create-modal');
    await modal.getByTestId('team-create-name-input').fill('Baseline team');
    await modal
      .locator('[data-testid^="team-create-agent-option-"]:not([class*="cursor-not-allowed"])')
      .first()
      .click({ timeout: 3000 });
    await modal.locator('.arco-btn-primary').click({ timeout: 3000 });
    await page.waitForURL(/#\/team\/[^/?#]+/, { timeout: 5000 });
    return new URL(page.url()).hash.split('/').at(-1);
  })().catch(async (error: unknown) => {
    await page.keyboard.press('Escape');
    console.error('Team seed failed:', error);
    return undefined;
  });

  const failures: string[] = [];
  // The same Electron page is used for every matrix entry, so navigation must be sequential.
  for (const sidebar of sidebarWidths) {
    await page.evaluate((width) => localStorage.setItem('sider-width-px', String(width)), sidebar);
    await page.reload();
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of themes) {
        await navigate(page, '#/settings/appearance');
        await page.getByTestId(`theme-card-${theme}`).click();
        await expect(page.locator('html')).toHaveAttribute('data-theme-id', theme);
        // Wait out any transient theme-apply toast so it is never captured in a
        // baseline screenshot (V8 issue #8). The toast may not be in the DOM yet
        // when the theme is applied, so wait for it to appear and then disappear.
        const themeToast = page.getByText(/applied theme:/i);
        await expect(themeToast)
          .toBeVisible({ timeout: 2500 })
          .catch(() => {});
        await expect(themeToast).toBeHidden();
        await expect(page.locator('.layout-sider')).toHaveCSS('width', `${sidebar}px`);

        const screenshot = async (
          section: 'app' | 'organization' | 'workplace',
          screen: string,
          show: () => Promise<unknown>
        ) => {
          const name = `${theme}-${screen}-${width}-sidebar${sidebar}`;
          try {
            await show();
            await page.screenshot({
              path: join(output, theme, `${width}-sidebar${sidebar}`, section, `${screen}.png`),
              animations: 'disabled',
              caret: 'hide',
              scale: 'css',
            });
          } catch (error) {
            const failure = `${name}: ${error instanceof Error ? error.message : String(error)}`;
            console.error(failure);
            failures.push(failure);
          } finally {
            await page.keyboard.press('Escape');
            await page.mouse.move(width - 5, 45);
          }
        };

        await screenshot('app', 'settings', () => expect(page.getByTestId('theme-card-dark')).toBeVisible());
        await navigate(page, '#/guid');
        await screenshot('workplace', 'workplace-home', async () => {
          await expect(page.getByTestId('guid-input')).toBeVisible();
          await expect(page.getByTestId('guid-input')).toHaveAttribute('placeholder', /type \/ for commands/i);
        });
        await screenshot('app', 'empty', async () => {
          await navigate(page, '#/scheduled');
          await expect(page.getByText('No scheduled tasks', { exact: true })).toBeVisible({ timeout: 3000 });
        });
        await navigate(page, '#/guid');
        await screenshot('app', 'command-palette', async () => {
          await page.evaluate(() => {
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            const mac = /mac/i.test(navigator.platform);
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: !mac, metaKey: mac }));
          });
          await expect(page.getByPlaceholder(/search commands/i)).toBeVisible({ timeout: 3000 });
        });
        await screenshot('app', 'onboarding', async () => {
          await page.evaluate(() => window.dispatchEvent(new CustomEvent('open-onboarding-wizard')));
          await expect(onboarding).toBeVisible({ timeout: 3000 });
        });
        if (await skipSetup.isVisible()) await skipSetup.click();

        await screenshot('workplace', 'conversation', async () => {
          if (!conversationId) throw new Error('Conversation could not be seeded');
          await navigate(page, `#/conversation/${conversationId}`);
          await expect(page.getByTestId('single-chat-empty-state')).toBeVisible();
        });
        await screenshot('workplace', 'team', async () => {
          if (!teamId) throw new Error('Team could not be seeded');
          await navigate(page, `#/team/${teamId}`);
          await expect(page.getByText('Baseline team', { exact: true }).last()).toBeVisible({ timeout: 3000 });
        });
        await screenshot('organization', 'organization-ceo-chat', async () => {
          await navigate(page, '#/organization');
          const skipFolder = page.getByRole('button', { name: 'Skip for now', exact: true });
          const ceoInput = page.getByPlaceholder(/tell your root ceo/i);
          if (await skipFolder.isVisible()) await skipFolder.click();
          const ceoCard = page.getByRole('button', { name: 'Talk to Root CEO', exact: true });
          try {
            await ceoCard.click({ timeout: 3000 });
          } catch (error) {
            if (!(await skipFolder.isVisible())) throw error;
            await skipFolder.click();
            await ceoCard.click({ timeout: 3000 });
          }
          await expect(ceoInput).toBeVisible({ timeout: 3000 });
          if (await skipFolder.isVisible()) await skipFolder.click();
          await expect(page.locator('button[title^="All members ("]')).toHaveText(/^All members\s+\d+$/);
          await expect(skipFolder).toBeHidden();
          await expect(page.locator('.arco-message-content')).toHaveCount(0);
        });
        await screenshot('app', 'error', async () => {
          await expect(page.locator('.arco-message-content')).toHaveCount(0);
          await page.evaluate(() => {
            for (let attempt = 0; attempt < 3; attempt++) {
              window.dispatchEvent(
                new CustomEvent('aionui:organization-error', {
                  detail: {
                    payload: '503 Service Unavailable',
                    occurredAt: Date.now(),
                    onRetry: () => {
                      document.body.dataset.captureRetried = 'true';
                    },
                  },
                })
              );
            }
          });
          const error = page.getByRole('alert').filter({ hasText: 'Occurrences: 3' });
          await expect(error).toHaveCount(1);
          await expect(error.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
        });
        const retry = page.getByRole('alert').getByRole('button', { name: 'Retry', exact: true });
        if (await retry.isVisible()) {
          await retry.click();
          await expect(page.locator('body')).toHaveAttribute('data-capture-retried', 'true');
          await expect(retry).toBeHidden();
          await page.evaluate(() => {
            delete document.body.dataset.captureRetried;
          });
        }
        await screenshot('organization', 'organization-canvas', async () => {
          await page.getByText('Organization Canvas', { exact: true }).first().click({ timeout: 3000 });
          await expect(page.getByText('2D Org Command Center', { exact: true })).toBeVisible({ timeout: 3000 });
          await expect(page.locator('.org-canvas-container .react-flow__node-rootCeo')).toBeVisible();
          await expect(page.getByText('Your organization canvas is empty', { exact: true })).toHaveCount(0);
        });
        await screenshot('organization', 'command-center', async () => {
          await page.getByText('Command Center', { exact: true }).click({ timeout: 3000 });
          await expect(page.getByText('No tasks yet', { exact: true })).toBeVisible({ timeout: 3000 });
        });

        const surfaces = [
          ['workplace', 'scheduled-tasks', '#/scheduled', /scheduled tasks/i],
          ['organization', 'automation', '#/automation', /^automation dashboard$/i],
          ['organization', 'digest', '#/today', /morning digest/i],
          ['organization', 'costs', '#/costs', /costs? (?:&|tracking)/i],
        ] as const;
        for (const [section, screen, route, label] of surfaces) {
          await screenshot(section, screen, async () => {
            await navigate(page, route);
            await expect(page.getByText(label).first()).toBeVisible({ timeout: 3000 });
          });
        }
      }
    }
  }
  expect(failures, 'Every baseline surface must render before capture').toEqual([]);
});
