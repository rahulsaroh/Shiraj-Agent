/**
 * R4.9: visual regression scaffolding for core views.
 *
 * Baselines live next to this spec (`*-snapshots/`) and are generated with:
 *   bunx playwright test --config playwright.config.ts tests/e2e/cases/visual --update-snapshots
 *
 * Until a baseline has been generated and committed, the screenshot is
 * attached to the report and the comparison is skipped (instead of failing
 * CI on a missing snapshot). Once a baseline exists, pixel diffs above
 * `maxDiffPixelRatio` (configured in playwright.config.ts) fail the test.
 * Animations and caret are disabled for stability; views are captured at a
 * wide desktop size and a narrow size.
 */
import { test, expect, type Page } from '../../fixtures';
import fs from 'node:fs';

async function dismissOnboardingIfVisible(page: Page): Promise<void> {
  const clicked = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button'));
    const skip = buttons.find((btn) => /skip setup|跳过设置/i.test(btn.textContent || ''));
    if (skip) {
      skip.click();
      return true;
    }
    return false;
  });
  if (clicked) {
    await page.waitForTimeout(500);
  }
}

async function captureView(
  page: Page,
  label: string,
  hash: string,
  viewport: { width: number; height: number },
  testInfo: {
    snapshotPath: (name: string) => string;
    attach: (name: string, arg: { body: Buffer; contentType: string }) => Promise<void>;
  }
): Promise<void> {
  await page.evaluate((nextHash) => {
    window.location.hash = nextHash;
  }, hash);
  await page.waitForTimeout(1500);
  await dismissOnboardingIfVisible(page);
  await page.setViewportSize(viewport).catch(() => undefined);
  await page.waitForTimeout(500);

  const name = `${label}-${viewport.width}x${viewport.height}.png`;
  const snapshotPath = testInfo.snapshotPath(name);
  if (!fs.existsSync(snapshotPath)) {
    const shot = await page.screenshot({ animations: 'disabled', caret: 'hide' });
    await testInfo.attach(`baseline-missing-${name}`, { body: shot, contentType: 'image/png' });
    test.skip(true, `No visual baseline yet for ${name} — generate with --update-snapshots`);
    return;
  }
  await expect(page).toHaveScreenshot(name, {
    animations: 'disabled',
    caret: 'hide',
    maxDiffPixelRatio: 0.02,
  });
}

test.describe('Visual regression', () => {
  const views = [
    { label: 'guid', hash: '#/guid' },
    { label: 'organization', hash: '#/organization' },
    { label: 'approvals', hash: '#/approvals' },
    { label: 'settings-appearance', hash: '#/settings/appearance' },
  ];

  for (const view of views) {
    test(`${view.label} wide`, async ({ page }, testInfo) => {
      await captureView(page, view.label, view.hash, { width: 1400, height: 900 }, testInfo);
    });

    test(`${view.label} narrow`, async ({ page }, testInfo) => {
      await captureView(page, view.label, view.hash, { width: 480, height: 800 }, testInfo);
    });
  }
});
