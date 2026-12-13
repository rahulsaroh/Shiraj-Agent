/**
 * V7: visual regression baselines for core views.
 *
 * Matrix: 3 themes (light/dark/notebook) x 4 key screens x 2 widths
 * (1400x900 wide, 480x800 narrow) = 24 committed baselines in
 * `visual-regression.e2e.ts-snapshots/`.
 *
 * Pixel-diff gate: `maxDiffPixelRatio: 0.002` (<= 0.2%) in
 * playwright.config.ts. This suite never skips on a missing baseline —
 * a missing snapshot is a hard failure so CI cannot silently pass.
 *
 * Regenerate baselines (requires review + the `visual-baseline-update`
 * PR label, see .github/workflows/pr-checks.yml):
 *   bunx playwright test --config playwright.config.ts tests/e2e/cases/visual/visual-regression.e2e.ts --update-snapshots
 */
import { test, expect, type Page } from '../../fixtures';

const THEMES = ['light', 'dark', 'notebook'] as const;
const WIDTHS = [
  { label: 'wide', width: 1400, height: 900 },
  { label: 'narrow', width: 480, height: 800 },
] as const;

async function dismissOnboardingIfVisible(page: Page): Promise<void> {
  // Evaluate-click: modal overlays intercept real pointer clicks.
  const clicked = await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => /skip setup/i.test(b.textContent ?? '')) as
      | HTMLButtonElement
      | undefined;
    if (!btn) return false;
    btn.click();
    return true;
  });
  if (clicked) {
    await page
      .waitForFunction(() => document.querySelectorAll('.arco-modal').length === 0, undefined, {
        timeout: 5000,
      })
      .catch(() => undefined);
    await page.waitForTimeout(500);
  }
}

async function dismissMasterFolderIfVisible(page: Page): Promise<void> {
  const clicked = await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(
      (b) => (b.textContent ?? '').trim() === 'Skip for now'
    ) as HTMLButtonElement | undefined;
    if (!btn) return false;
    btn.click();
    return true;
  });
  if (clicked) await page.waitForTimeout(600);
}

async function clickByName(page: Page, name: string): Promise<void> {
  // Real pointer click first (synthetic clicks do not always trigger React
  // handlers); fall back to a dispatched click when overlays intercept the
  // pointer or the target sits outside the viewport (narrow widths).
  const role = page.getByRole('button', { name, exact: true });
  try {
    await role.first().click({ timeout: 3000 });
    return;
  } catch {
    await page.evaluate((targetName) => {
      const candidates = Array.from(document.querySelectorAll('[role="button"], button')).filter((el) => {
        const label = (el.getAttribute('aria-label') ?? '').trim();
        const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ');
        return label === targetName || text === targetName;
      }) as HTMLElement[];
      const visible = candidates.find((el) => Boolean(el.offsetParent)) ?? candidates[0];
      if (!visible) return;
      visible.scrollIntoView({ block: 'center', inline: 'center' });
      visible.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      visible.click?.();
    }, name);
  }
}

async function openCeoSplitCanvas(page: Page): Promise<void> {
  // A modal (folder picker) may be over the page: dismiss it via
  // evaluate-click first, since real clicks are intercepted by it.
  await dismissMasterFolderIfVisible(page);
  // Split mode persists across tests in the shared app: the canvas may
  // already be mounted (then 'Talk to Root CEO' matches the canvas root
  // node too) or the toggle may already read 'Close…'.
  const canvasText = page.getByText('2D Org Command Center', { exact: true });
  if (await canvasText.isVisible({ timeout: 2000 }).catch(() => false)) return;
  await clickByName(page, 'Talk to Root CEO');
  await expect(page.getByPlaceholder(/tell your root ceo/i)).toBeVisible({ timeout: 5000 });
  await dismissMasterFolderIfVisible(page);
  if (await canvasText.isVisible({ timeout: 2000 }).catch(() => false)) return;
  await clickByName(page, 'Open 2D Canvas side by side');
  await expect(canvasText).toBeVisible({ timeout: 5000 });
}

/** Remove timing-dependent UI (toasts, focus tooltips) that would make
 * baselines non-reproducible: theme-applied toasts and collapsed-sidebar
 * tooltips appear/disappear on timers and hover state. */
async function normalizeTransientUi(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.querySelectorAll('.arco-message').forEach((el) => el.remove());
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
}

async function navigateHash(page: Page, hash: string): Promise<void> {
  await page.evaluate((nextHash) => {
    window.location.hash = nextHash;
  }, hash);
  await expect.poll(() => new URL(page.url()).hash).toBe(hash);
  await page.waitForTimeout(1200);
  await dismissOnboardingIfVisible(page);
}

async function applyTheme(page: Page, theme: (typeof THEMES)[number]): Promise<void> {
  await navigateHash(page, '#/settings/appearance');
  await page.getByTestId(`theme-card-${theme}`).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-id', theme);
  await page.waitForTimeout(500);
}

const SCREENS: Array<{ label: string; hash: string; ready: (page: Page) => Promise<void> }> = [
  {
    label: 'home',
    hash: '#/guid',
    ready: async (page) => {
      await expect(page.getByTestId('guid-input')).toBeVisible({ timeout: 5000 });
    },
  },
  {
    label: 'organization',
    hash: '#/organization',
    ready: async (page) => {
      // Canvas toolbar mounts only in split/canvas mode; open split from the
      // CEO chat header toggle so the shot shows the full org canvas.
      await openCeoSplitCanvas(page);
    },
  },
  {
    label: 'approvals',
    hash: '#/approvals',
    ready: async () => undefined,
  },
  {
    label: 'settings-appearance',
    hash: '#/settings/appearance',
    ready: async (page) => {
      await expect(page.getByTestId('theme-card-light')).toBeVisible({ timeout: 5000 });
    },
  },
];

test.describe('Visual regression (V7)', () => {
  for (const theme of THEMES) {
    for (const viewport of WIDTHS) {
      for (const screen of SCREENS) {
        test(`${theme} ${screen.label} ${viewport.label}`, async ({ page }) => {
          await page.setViewportSize({ width: viewport.width, height: viewport.height }).catch(() => undefined);
          await applyTheme(page, theme);
          await navigateHash(page, screen.hash);
          await screen.ready(page);
          await normalizeTransientUi(page);
          await expect(page).toHaveScreenshot(`${theme}-${screen.label}-${viewport.width}x${viewport.height}.png`, {
            animations: 'disabled',
            caret: 'hide',
            maxDiffPixelRatio: 0.002,
          });
        });
      }
    }
  }
});
