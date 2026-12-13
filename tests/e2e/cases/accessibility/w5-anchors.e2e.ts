/**
 * W5 anchors: missing assets, unresolved i18n, truncation without tooltip,
 * 200% zoom usability, forced-colors legibility.
 */
import { test, expect, type Page } from '../../fixtures';

async function navigateHash(page: Page, hash: string): Promise<void> {
  await page.evaluate((nextHash) => {
    window.location.hash = nextHash;
  }, hash);
  await page.waitForTimeout(1500);
}

async function dismissOnboardingIfVisible(page: Page): Promise<void> {
  const clicked = await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => /skip setup/i.test(b.textContent ?? '')) as
      | HTMLButtonElement
      | undefined;
    if (!btn) return false;
    btn.click();
    return true;
  });
  if (clicked) await page.waitForTimeout(500);
}

test.describe('W5 anchors', () => {
  test('no failed images or empty icons on home + settings', async ({ page }) => {
    await navigateHash(page, '#/guid');
    await dismissOnboardingIfVisible(page);
    const check = async () =>
      page.evaluate(() => {
        const brokenImgs = Array.from(document.querySelectorAll('img')).filter(
          (img) => img.complete && img.naturalWidth === 0
        ).length;
        const emptyIcons = Array.from(document.querySelectorAll('.i-icon')).filter(
          (el) => el.querySelector('svg') === null && (el.textContent ?? '').trim() === ''
        ).length;
        return { brokenImgs, emptyIcons };
      });
    expect(await check()).toEqual({ brokenImgs: 0, emptyIcons: 0 });
    await navigateHash(page, '#/settings/appearance');
    expect(await check()).toEqual({ brokenImgs: 0, emptyIcons: 0 });
  });

  test('no unresolved {{ }} i18n text rendered on home', async ({ page }) => {
    await navigateHash(page, '#/guid');
    await dismissOnboardingIfVisible(page);
    const hits = await page.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const out: string[] = [];
      let n: Node | null;
      while ((n = walker.nextNode())) {
        if (n.textContent && /\{\{/.test(n.textContent)) out.push(n.textContent.trim().slice(0, 80));
      }
      return out;
    });
    expect(hits).toEqual([]);
  });

  test('truncated sidebar text carries a full-text tooltip', async ({ page }) => {
    await navigateHash(page, '#/guid');
    await dismissOnboardingIfVisible(page);
    const result = await page.evaluate(() => {
      const els = Array.from(document.querySelectorAll('.layout-sider .truncate'));
      const overflowing = els.filter((el) => el.scrollWidth > el.clientWidth + 1);
      const withTitle = overflowing.filter((el) => Boolean(el.title)).length;
      return { overflowing: overflowing.length, withTitle };
    });
    expect(result.withTitle, 'every overflowing truncate must have title tooltip').toBe(result.overflowing);
  });

  test('usable at 200% zoom: primary controls stay reachable', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await navigateHash(page, '#/guid');
    await dismissOnboardingIfVisible(page);
    const session = await page.context().newCDPSession(page);
    // Electron renderer: page zoom via CDP Emulation (deviceScaleFactor 2).
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 900,
      deviceScaleFactor: 2,
      mobile: false,
    });
    const input = page.getByTestId('guid-input');
    await expect(input).toBeVisible({ timeout: 5000 });
    const box = await input.boundingBox();
    expect(box).not.toBeNull();
    await page.screenshot({
      path: 'tests/e2e/results/w5-zoom200-home.png',
      animations: 'disabled',
      caret: 'hide',
    });
    await session.send('Emulation.clearDeviceMetricsOverride');
  });

  test('forced-colors keeps text and focus outline legible', async ({ page }) => {
    await navigateHash(page, '#/guid');
    await dismissOnboardingIfVisible(page);
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'active' }],
    });
    const fc = await page.evaluate(() => {
      const el = document.querySelector('.layout-sider') as HTMLElement | null;
      return {
        active: window.matchMedia('(forced-colors: active)').matches,
        borderColor: el ? getComputedStyle(el).borderRightColor : '',
      };
    });
    expect(fc.active).toBe(true);
    const input = page.getByTestId('guid-input');
    await input.focus();
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle);
    // Focus ring must exist (non-none) under forced colors.
    expect(outline).not.toBe('none');
  });
});
